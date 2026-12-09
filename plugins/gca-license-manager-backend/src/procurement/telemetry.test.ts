import { mockServices } from '@backstage/backend-test-utils';
import {
  createTestDatabase,
  describeWithDatabase,
  TestDatabase,
} from '../__testUtils__/testDatabase';
import { applyMigrations } from '../database/migrations';
import { ProcurementError } from './client';
import { SimulatedProcurement } from './simulator';
import { createApiCallRecorder, instrumentProcurement } from './telemetry';

// Review LOT-001 finding 8, issue #15: every outbound call is recorded in api_calls (SUITE.md §5 telemetry).
describeWithDatabase('api_calls telemetry (PostgreSQL 16)', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
    await applyMigrations(db.knex);
  });
  afterEach(async () => {
    await db.drop();
  });

  it('records each call of an instrumented client with its outcome, never the e-mails', async () => {
    const record = createApiCallRecorder(db.knex, mockServices.logger.mock());
    const sim = new SimulatedProcurement({ billingAccountId: 'X', seats: 1 });
    const client = instrumentProcurement(sim, record);
    const [order] = await client.listOrders('JOB');
    await client.assign(order.name, ['a.user@example.com'], 'UX');
    await expect(
      client.assign(order.name, ['b.slow@example.com'], 'UX'),
    ).rejects.toBeInstanceOf(ProcurementError);
    await record.flush();
    // The recorder writes fire-and-forget on a pool of connections: the insert order (ids) is not the call order.
    const rows = await db
      .knex('api_calls')
      .orderBy(['operation', 'outcome'])
      .select('target', 'operation', 'origin', 'outcome', 'detail');
    expect(rows).toEqual([
      {
        target: 'GOOGLE_PROCUREMENT',
        operation: 'licensePool.assign',
        origin: 'UX',
        outcome: 'OK',
        detail: null,
      },
      {
        target: 'GOOGLE_PROCUREMENT',
        operation: 'licensePool.assign',
        origin: 'UX',
        outcome: 'TIMEOUT',
        detail: null,
      },
      {
        target: 'GOOGLE_PROCUREMENT',
        operation: 'orders.list',
        origin: 'JOB',
        outcome: 'OK',
        detail: null,
      },
    ]);
  });

  it('never fails the business call when the telemetry insert fails', async () => {
    const logger = mockServices.logger.mock();
    const record = createApiCallRecorder(db.knex, logger);
    await db.knex.schema.dropTable('api_calls');
    record({
      target: 'GOOGLE_PROCUREMENT',
      operation: 'x',
      origin: 'JOB',
      durationMs: 1,
      outcome: 'OK',
    });
    await record.flush();
    expect(logger.warn).toHaveBeenCalled();
  });
});
