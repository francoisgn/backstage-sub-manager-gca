import { mockServices } from '@backstage/backend-test-utils';
import knexFactory from 'knex';
import { withAdvisoryLock } from '@belayline/backstage-plugin-gcp-core-node';
import {
  createTestDatabase,
  describeWithDatabase,
  TestDatabase,
} from '../__testUtils__/testDatabase';
import { applyMigrations } from '../database/migrations';
import { jobLockName, JobRunner } from './runner';

// Behavioural oracle: internal/jobs/jobs.go:83-124 at 1cb8855 (one advisory lock per job, a job_runs row per run).
// Departure (issue #19): a run that finds the lock busy is recorded SKIPPED_LOCKED instead of only logged.
describeWithDatabase('JobRunner (PostgreSQL 16)', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
    await applyMigrations(db.knex);
  });
  afterEach(async () => {
    await db.drop();
  });

  function runner() {
    return new JobRunner({
      knex: db.knex,
      logger: mockServices.logger.mock(),
    });
  }

  it('records a successful run with its summary and trigger', async () => {
    const r = runner();
    r.register('housekeeping', async () => ({ deleted: 3 }));
    const res = await r.run('housekeeping', {
      trigger: 'MANUAL',
      actor: 'admin@example.com',
    });
    expect(res.status).toBe('OK');
    const rows = await db.knex('job_runs').select();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      job_name: 'housekeeping',
      trigger: 'MANUAL',
      actor: 'admin@example.com',
      status: 'OK',
      summary_json: { deleted: 3 },
      error: null,
    });
    expect(rows[0].finished_at).not.toBeNull();
    expect(res.runId).toBe(Number(rows[0].id));
  });

  it('records a throwing job as FAILED with its message and does not throw', async () => {
    const r = runner();
    r.register('purge', async () => {
      throw new Error('upstream unavailable');
    });
    const res = await r.run('purge', { trigger: 'SCHEDULER' });
    expect(res).toMatchObject({
      status: 'FAILED',
      error: 'upstream unavailable',
    });
    const [row] = await db.knex('job_runs').select();
    expect(row).toMatchObject({
      status: 'FAILED',
      error: 'upstream unavailable',
    });
    expect(row.finished_at).not.toBeNull();
    // The next run still runs.
    r.register('queue', async () => ({ served: 0 }));
    expect((await r.run('queue', { trigger: 'SCHEDULER' })).status).toBe('OK');
  });

  it('runs a job once when two runs start at the same time; the other is SKIPPED_LOCKED', async () => {
    const r = runner();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    r.register('queue', async () => {
      calls += 1;
      await gate;
      return { served: 1 };
    });
    const first = r.run('queue', { trigger: 'SCHEDULER' });
    // Wait until the first run holds the lock and has written its row.
    for (let i = 0; i < 100; i += 1) {
      const n = await db.knex('job_runs').where({ status: 'RUNNING' }).count();
      if (Number(n[0].count) === 1) break;
      await new Promise(res => setTimeout(res, 10));
    }
    const second = await r.run('queue', {
      trigger: 'MANUAL',
      actor: 'admin@example.com',
    });
    expect(second.status).toBe('SKIPPED_LOCKED');
    release();
    expect((await first).status).toBe('OK');
    expect(calls).toBe(1);
    const rows = await db
      .knex('job_runs')
      .orderBy('id')
      .select('status', 'trigger');
    expect(rows).toEqual([
      { status: 'OK', trigger: 'SCHEDULER' },
      { status: 'SKIPPED_LOCKED', trigger: 'MANUAL' },
    ]);
  });

  it('skips when another replica holds the job lock', async () => {
    const r = runner();
    const fn = jest.fn(async () => ({}));
    r.register('purge', fn);
    let res: Awaited<ReturnType<JobRunner['run']>> | undefined;
    await withAdvisoryLock(db.knex, jobLockName('purge'), async () => {
      res = await r.run('purge', { trigger: 'SCHEDULER' });
    });
    expect(res?.status).toBe('SKIPPED_LOCKED');
    expect(fn).not.toHaveBeenCalled();
  });

  it('locks each job separately', async () => {
    const r = runner();
    r.register('queue', async () => ({}));
    let res: Awaited<ReturnType<JobRunner['run']>> | undefined;
    await withAdvisoryLock(db.knex, jobLockName('purge'), async () => {
      res = await r.run('queue', { trigger: 'SCHEDULER' });
    });
    expect(res?.status).toBe('OK');
  });

  // Review LOT-002 finding 6: the job lock is a transaction left idle while the job runs; a database
  // idle_in_transaction_session_timeout ends it, and with it the lock. The runner warns at start and reports the run.
  describe('a lock transaction ended by the database', () => {
    async function withTimeout(ms: number) {
      const connection = (db.knex.client as any).config.connection;
      const knex = knexFactory({
        client: 'pg',
        connection,
        pool: {
          min: 0,
          max: 4,
          afterCreate: (conn: any, done: (e: unknown, c: unknown) => void) =>
            conn.query(
              `SET idle_in_transaction_session_timeout = '${ms}ms'`,
              (e: unknown) => done(e, conn),
            ),
        },
      });
      return knex;
    }

    it('warns at start when the database ends idle transactions, says nothing when it does not', async () => {
      const short = await withTimeout(300);
      try {
        const logger = mockServices.logger.mock();
        await new JobRunner({ knex: short, logger }).checkLockSettings();
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('idle_in_transaction_session_timeout'),
        );
      } finally {
        await short.destroy();
      }
      const logger = mockServices.logger.mock();
      await new JobRunner({ knex: db.knex, logger }).checkLockSettings();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('records the run FAILED with the lost lock instead of OK, and does not throw', async () => {
      const short = await withTimeout(300);
      try {
        const r = new JobRunner({
          knex: short,
          logger: mockServices.logger.mock(),
        });
        r.register('purge', async () => {
          await new Promise(res => setTimeout(res, 1200));
          return { expired: 1 };
        });
        const res = await r.run('purge', { trigger: 'SCHEDULER' });
        expect(res).toMatchObject({ job: 'purge', status: 'FAILED' });
        expect(res.error).toMatch(/lock was lost/);
        const [row] = await db.knex('job_runs').select();
        expect(row).toMatchObject({ status: 'FAILED' });
        expect(row.error).toMatch(/lock was lost/);
        expect(row.summary_json).toEqual({ expired: 1 });
      } finally {
        await short.destroy();
      }
    });
  });

  // Review LOT-002 (smaller observation): a process that died during a run left its row RUNNING for ever. The next
  // run of that job holds the lock, so no other run of it is alive: it closes such rows as FAILED (interrupted).
  it('closes the rows a dead process left RUNNING at the next run of that job, and only that job', async () => {
    await db.knex('job_runs').insert([
      { job_name: 'purge', trigger: 'SCHEDULER', status: 'RUNNING' },
      { job_name: 'queue', trigger: 'SCHEDULER', status: 'RUNNING' },
    ]);
    const r = runner();
    r.register('purge', async () => ({}));
    expect(await r.run('purge', { trigger: 'SCHEDULER' })).toMatchObject({
      status: 'OK',
    });
    const rows = await db
      .knex('job_runs')
      .orderBy('id')
      .select('job_name', 'status', 'error', 'finished_at');
    expect(rows.map(x => [x.job_name, x.status])).toEqual([
      ['purge', 'FAILED'],
      ['queue', 'RUNNING'],
      ['purge', 'OK'],
    ]);
    expect(rows[0].error).toMatch(/interrupted/);
    expect(rows[0].finished_at).not.toBeNull();
  });

  it('refuses an unknown job and a second registration of a name', async () => {
    const r = runner();
    r.register('queue', async () => ({}));
    expect(() => r.register('queue', async () => ({}))).toThrow(
      'job queue is already registered',
    );
    await expect(r.run('nope', { trigger: 'MANUAL' })).rejects.toThrow(
      'unknown job nope',
    );
    expect(r.names()).toEqual(['queue']);
  });

  it('truncates a long error message', async () => {
    const r = runner();
    r.register('purge', async () => {
      throw new Error('x'.repeat(5000));
    });
    const res = await r.run('purge', { trigger: 'SCHEDULER' });
    expect(res.error?.length).toBeLessThanOrEqual(1000);
  });

  // Each run holds a pool connection for its job lock (gcp-core withAdvisoryLock is a transaction): without a bound,
  // as many jobs as connections starting together (the scheduler at start) left none for their own work.
  it('bounds the concurrent runs so the job locks never take every pool connection (pool of 4, five jobs)', async () => {
    const r = runner();
    const names = ['a', 'b', 'c', 'd', 'e'];
    const started = { count: 0 };
    let release!: () => void;
    const allStarted = new Promise<void>(resolve => {
      release = resolve;
    });
    const { knex } = db;
    const job = async () => {
      started.count += 1;
      if (started.count === 2) release();
      // Work that needs a second connection while the lock connection is held.
      await knex.transaction(async trx => {
        await allStarted;
        await trx.raw('select 1');
      });
      return {};
    };
    for (const name of names) r.register(name, job);
    const results = await Promise.all(
      names.map(n => r.run(n, { trigger: 'SCHEDULER' })),
    );
    expect(results.map(x => x.status)).toEqual(names.map(() => 'OK'));
  }, 15_000);

  it('skips a second run of a job already running in this process without waiting for a slot', async () => {
    const r = new JobRunner({
      knex: db.knex,
      logger: mockServices.logger.mock(),
      maxConcurrent: 1,
    });
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    r.register('purge', async () => {
      await gate;
      return {};
    });
    const first = r.run('purge', { trigger: 'SCHEDULER' });
    const second = await r.run('purge', { trigger: 'MANUAL' });
    expect(second.status).toBe('SKIPPED_LOCKED');
    release();
    expect((await first).status).toBe('OK');
  }, 15_000);

  it('runs the waiting jobs in turn once a slot frees', async () => {
    const r = new JobRunner({
      knex: db.knex,
      logger: mockServices.logger.mock(),
      maxConcurrent: 1,
    });
    const order: string[] = [];
    for (const name of ['one', 'two', 'three'])
      r.register(name, async () => {
        order.push(`start ${name}`);
        await new Promise(res => setTimeout(res, 20));
        order.push(`end ${name}`);
        return {};
      });
    await Promise.all(
      ['one', 'two', 'three'].map(n => r.run(n, { trigger: 'SCHEDULER' })),
    );
    expect(order).toEqual([
      'start one',
      'end one',
      'start two',
      'end two',
      'start three',
      'end three',
    ]);
  }, 15_000);
});
