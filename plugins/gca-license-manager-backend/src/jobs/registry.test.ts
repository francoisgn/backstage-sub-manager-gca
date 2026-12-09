import { mockServices } from '@backstage/backend-test-utils';
import { readGcaConfig } from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import { createSimulatedCloudIdentityGroupsClient } from '@gcp-backstage/backstage-plugin-gcp-core-node';
import {
  createTestDatabase,
  describeWithDatabase,
  TestDatabase,
} from '../__testUtils__/testDatabase';
import { applyMigrations } from '../database/migrations';
import { GcaExtensions } from '../extensions';
import { createGcaServices, seedSimulation } from '../wiring';
import { registerGcaJobs } from './registry';
import { JobRunner } from './runner';

const DAY = 24 * 60 * 60 * 1000;

// Review LOT-002 finding 8: a freed seat starts a queue run at once ("kick"), unless the operator switched the queue
// job off (`jobs.queue.enabled: false`): then nobody is served outside an explicit Run now.
describeWithDatabase('job registry (PostgreSQL 16 + simulators)', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
    await applyMigrations(db.knex);
  });
  afterEach(async () => {
    await db.drop();
  });

  async function freeASeat(queueEnabled: boolean) {
    const { config } = readGcaConfig(
      {
        shadowMode: false,
        gcp: { simulatedSeats: 2 },
        jobs: { queue: { enabled: queueEnabled } },
      },
      { production: false },
    );
    const logger = mockServices.logger.mock();
    const services = createGcaServices({
      knex: db.knex,
      config,
      extensions: new GcaExtensions(),
      gcpCore: {
        auth: { getAccessToken: async () => 't' } as any,
        clients: {
          cloudIdentityGroups: createSimulatedCloudIdentityGroupsClient({}),
        } as any,
        directory: {} as any,
        notifications: { id: 'test', send: async () => undefined } as any,
      },
      logger,
    });
    await seedSimulation(db.knex, config, services.procurement);
    const [order] = await services.procurement.listOrders('JOB');
    await services.procurement.assign(
      order.name,
      ['old.user@example.com'],
      'JOB',
    );
    await db.knex('license_assignments').insert({
      user_email: 'old.user@example.com',
      subscription_id: order.name,
      source: 'AUTO',
      duration_code: '1M',
      assigned_at: new Date(Date.now() - 31 * DAY),
      expires_at: new Date(Date.now() - DAY),
    });
    const runner = new JobRunner({ knex: db.knex, logger });
    const jobs = registerGcaJobs({
      runner,
      knex: db.knex,
      config,
      services,
      extensions: new GcaExtensions(),
      logger,
    });
    expect(
      await runner.run('purge', { trigger: 'MANUAL', actor: 'test' }),
    ).toMatchObject({ status: 'OK', summary: { expired: 1 } });
    await jobs.settled();
    return db.knex('job_runs').orderBy('id').pluck('job_name');
  }

  it('serves the waiting list at once when a seat is freed', async () => {
    expect(await freeASeat(true)).toEqual(['purge', 'queue']);
  });

  it('starts no queue run when the queue job is switched off', async () => {
    expect(await freeASeat(false)).toEqual(['purge']);
  });
});
