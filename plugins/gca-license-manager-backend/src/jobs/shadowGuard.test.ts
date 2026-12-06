import { mockServices } from '@backstage/backend-test-utils';
import { readGcaConfig } from '@belayline/backstage-plugin-gca-license-manager-common';
import { createSimulatedCloudIdentityGroupsClient } from '@belayline/backstage-plugin-gcp-core-node';
import {
  createTestDatabase,
  describeWithDatabase,
  TestDatabase,
} from '../__testUtils__/testDatabase';
import { applyMigrations } from '../database/migrations';
import { GcaExtensions } from '../extensions';
import { AUDIT_TABLE, createGcaServices, seedSimulation } from '../wiring';
import { registerGcaJobs } from './registry';
import { JobRunner } from './runner';

const DAY = 24 * 60 * 60 * 1000;
const GROUP = 'gca-users@example.com';
const GOOGLE_WRITES = ['licensePool.assign', 'licensePool.unassign'];
const GROUP_WRITES = new Set(['addMember', 'removeMember']);
const body = { trainingAck: false, duration: '1M', answers: {} };

/** The simulated groups client, with every write it receives recorded. */
function recordingGroups(members: Record<string, string[]>) {
  const client = createSimulatedCloudIdentityGroupsClient(members);
  const writes: string[] = [];
  const recording = new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (GROUP_WRITES.has(String(prop)))
          writes.push(`${String(prop)} ${String(args[1])}`);
        return value.apply(target, args);
      };
    },
  });
  return { client, recording, writes };
}

// Issue #24 (fork-lessons-brief §9, SUITE.md §4): with shadow mode on, no path of the plugin writes to Google or to
// the groups, and no e-mail leaves; the same scenario with shadow mode off makes every one of these writes, so the
// guard is not vacuous. The jobs are the plugin's own wiring (`registerGcaJobs`).
describeWithDatabase('shadow mode guard (PostgreSQL 16 + simulators)', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
    await applyMigrations(db.knex);
  });
  afterEach(async () => {
    await db.drop();
  });

  async function scenario(shadowMode: boolean) {
    const { config } = readGcaConfig(
      {
        shadowMode,
        gcp: { simulatedSeats: 3 },
        credentials: { mode: 'cloud-identity-groups', groups: [GROUP] },
      },
      { production: false },
    );
    // A member of the credentials group without a license: the reconciliation revokes it.
    const groups = recordingGroups({
      [GROUP]: ['stranger.user@example.com'],
    });
    const send = jest.fn(async () => ({ status: 'sent' as const }));
    const logger = mockServices.logger.mock();
    const services = createGcaServices({
      knex: db.knex,
      config,
      extensions: new GcaExtensions(),
      gcpCore: {
        auth: { getAccessToken: async () => 't' } as any,
        clients: { cloudIdentityGroups: groups.recording } as any,
        directory: {} as any,
        notifications: { id: 'test', send } as any,
      },
      logger,
    });
    await seedSimulation(db.knex, config, services.procurement);
    const [order] = await services.procurement.listOrders('JOB');

    // State left by a live run: a license past its end, in Google and in the group.
    await services.procurement.assign(
      order.name,
      ['old.user@example.com'],
      'JOB',
    );
    await groups.client.addMember(GROUP, 'old.user@example.com');
    await db.knex('license_assignments').insert({
      user_email: 'old.user@example.com',
      subscription_id: order.name,
      source: 'AUTO',
      duration_code: '1M',
      assigned_at: new Date(Date.now() - 31 * DAY),
      expires_at: new Date(Date.now() - DAY),
    });
    await services.recordCall.flush();
    await db.knex('api_calls').del();

    // Every write path: a new request (assignment and credentials), then every job.
    const runner = new JobRunner({ knex: db.knex, logger });
    const jobs = registerGcaJobs({
      runner,
      knex: db.knex,
      config,
      services,
      extensions: new GcaExtensions(),
      logger,
    });
    const r = await services.requests.directoryCheck(
      'new.user@example.com',
      body,
    );
    const submitted = await services.requests.submit(
      'new.user@example.com',
      r.requestId,
    );
    for (const job of [
      'purge',
      'queue',
      'buffer-retry',
      'subscription-refresh',
      'directory-recheck',
      'housekeeping',
    ]) {
      expect(
        await runner.run(job, { trigger: 'MANUAL', actor: 'test' }),
      ).toMatchObject({ status: 'OK' });
      // A freed seat starts a queue run in the background: it ends before the next job.
      await jobs.settled();
    }
    await services.recordCall.flush();

    const googleWrites = (
      await db
        .knex('api_calls')
        .whereIn('operation', GOOGLE_WRITES)
        .select('operation')
    ).map(c => c.operation);
    const shadowAudits = await db
      .knex(AUDIT_TABLE)
      .where({ dry_run: true })
      .whereRaw(`details_json->>'outcome' = 'shadow_skip'`)
      .count({ n: '*' });
    return {
      submitted,
      googleWrites,
      groupWrites: groups.writes,
      sent: send.mock.calls.length,
      shadowAudits: Number(shadowAudits[0].n),
      oldLicense: await db
        .knex('license_assignments')
        .where({ user_email: 'old.user@example.com' })
        .first(),
      notifications: await db.knex('notifications').pluck('status'),
    };
  }

  it('with shadow mode on, writes nothing to Google or the groups, sends nothing, and says so', async () => {
    const r = await scenario(true);
    expect(r.googleWrites).toEqual([]);
    expect(r.groupWrites).toEqual([]);
    expect(r.sent).toBe(0);
    // A skipped write is never recorded as done.
    expect(r.submitted.outcome).toBe('FAILED');
    expect(r.oldLicense.ended_at).toBeNull();
    expect(r.shadowAudits).toBeGreaterThan(0);
    expect(r.notifications.length).toBeGreaterThan(0);
    expect(new Set(r.notifications)).toEqual(new Set(['SHADOW_SKIPPED']));
  });

  it('with shadow mode off, the same scenario makes every one of these writes', async () => {
    const r = await scenario(false);
    expect(new Set(r.googleWrites)).toEqual(new Set(GOOGLE_WRITES));
    expect(r.groupWrites).toEqual(
      expect.arrayContaining([
        `addMember new.user@example.com`,
        `removeMember old.user@example.com`,
        `removeMember stranger.user@example.com`,
      ]),
    );
    expect(r.sent).toBeGreaterThan(0);
    expect(r.submitted.outcome).toBe('ASSIGNED');
    expect(r.oldLicense.ended_at).not.toBeNull();
    expect(r.shadowAudits).toBe(0);
  });
});
