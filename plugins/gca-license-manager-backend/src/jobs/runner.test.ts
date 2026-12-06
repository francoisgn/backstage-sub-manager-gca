import { mockServices } from '@backstage/backend-test-utils';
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
});
