import { mockServices } from '@backstage/backend-test-utils';
import { GCA_EVENTS } from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import { createSimulatedNotificationProvider } from '@gcp-backstage/backstage-plugin-gcp-core-node';
import {
  createTestDatabase,
  describeWithDatabase,
  TestDatabase,
} from '../__testUtils__/testDatabase';
import { applyMigrations } from '../database/migrations';
import { Notifier, sendThroughExtension, sendThroughGcpCore } from './notifier';

const at = new Date('2030-03-10T09:00:00Z');
const allOn = Object.fromEntries(GCA_EVENTS.map(e => [e, true])) as Record<
  (typeof GCA_EVENTS)[number],
  boolean
>;

// Issue #25; oracle: internal/service/notify.go:132-167
describeWithDatabase('Notifier (PostgreSQL 16)', () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
    await applyMigrations(db.knex);
  });
  afterEach(async () => {
    await db.drop();
  });
  const journal = () =>
    db
      .knex('notifications')
      .orderBy('id')
      .select('event_type', 'recipient', 'status', 'error', 'request_id');

  it('sends through gcp-core, journals SENT with the user guide footer', async () => {
    const outbox = createSimulatedNotificationProvider();
    const n = new Notifier({
      knex: db.knex,
      send: sendThroughGcpCore(outbox),
      logger: mockServices.logger.mock(),
      shadowMode: false,
      events: allOn,
      links: { userGuide: 'https://docs.portal.test/g' },
    });
    expect(
      await n.notify(
        'queued',
        { email: 'a@example.com', at, queuePosition: 2 },
        7,
      ),
    ).toBe('SENT');
    expect(outbox.outbox[0]).toMatchObject({
      to: ['a@example.com'],
      topic: 'gca.queued',
    });
    expect(outbox.outbox[0].text).toContain(
      'User guide: https://docs.portal.test/g',
    );
    expect(await journal()).toEqual([
      {
        event_type: 'queued',
        recipient: 'a@example.com',
        status: 'SENT',
        error: null,
        request_id: '7',
      },
    ]);
  });

  // gcp-core pin 11f268d: a provider that sends nothing (gcp-core shadow mode, log mode, no reachable recipient)
  // answers `skipped`. It is not a delivery: journalled SHADOW_SKIPPED with the reason, never SENT, never retried.
  it('journals a gcp-core `skipped` answer SHADOW_SKIPPED, not SENT', async () => {
    const logger = mockServices.logger.mock();
    const n = new Notifier({
      knex: db.knex,
      send: sendThroughGcpCore({
        id: 'log',
        send: async () => ({ status: 'skipped', provider: 'log' }),
      }),
      logger,
      shadowMode: false,
      events: allOn,
      links: { userGuide: '' },
    });
    expect(await n.notify('queued', { email: 'a@example.com', at })).toBe(
      'SHADOW_SKIPPED',
    );
    expect((await journal())[0]).toMatchObject({
      status: 'SHADOW_SKIPPED',
      error: 'not sent: skipped by the notification provider log',
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('journals a provider error FAILED and does not throw', async () => {
    const n = new Notifier({
      knex: db.knex,
      send: sendThroughExtension({
        id: 'x',
        send: async () => {
          throw new Error('smtp down');
        },
      }),
      logger: mockServices.logger.mock(),
      shadowMode: false,
      events: allOn,
      links: { userGuide: '' },
    });
    expect(
      await n.notify('licenseAssigned', { email: 'a@example.com', at }),
    ).toBe('FAILED');
    expect((await journal())[0]).toMatchObject({
      status: 'FAILED',
      error: 'smtp down',
    });
  });

  it('sends nothing for a disabled event or in shadow mode, and says so', async () => {
    const send = jest.fn(async () => undefined);
    const off = new Notifier({
      knex: db.knex,
      send,
      logger: mockServices.logger.mock(),
      shadowMode: false,
      events: { ...allOn, queued: false },
      links: { userGuide: '' },
    });
    expect(await off.notify('queued', { email: 'a@example.com', at })).toBe(
      'DISABLED',
    );
    const shadow = new Notifier({
      knex: db.knex,
      send,
      logger: mockServices.logger.mock(),
      shadowMode: true,
      events: allOn,
      links: { userGuide: '' },
    });
    expect(await shadow.notify('queued', { email: 'a@example.com', at })).toBe(
      'SHADOW_SKIPPED',
    );
    expect(send).not.toHaveBeenCalled();
    expect((await journal()).map(j => j.status)).toEqual([
      'DISABLED',
      'SHADOW_SKIPPED',
    ]);
  });
});
