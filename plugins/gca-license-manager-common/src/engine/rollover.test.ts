import {
  DAY_MS,
  PRIORITY_ADMIN_RESERVATION,
  PRIORITY_ROLLOVER,
} from './domain';
import { planRollover, RolloverLicense, rolloverOrder } from './rollover';

const now = new Date('2030-03-10T09:00:00Z');
const ago = (d: number) => new Date(now.getTime() - d * DAY_MS);
const lic = (
  id: number,
  over: Partial<RolloverLicense> = {},
): RolloverLicense => ({
  id,
  userEmail: `u${id}@example.com`,
  assignedAt: ago(30),
  adminReserved: false,
  ...over,
});

// oracle: internal/service/subscription.go:175-192 and 273-289 (keep order)
describe('rolloverOrder', () => {
  it('puts reservations first (oldest reservation, then oldest license, then id), then used by recency, never-used newest first', () => {
    const licenses = [
      lic(1, { lastUsageAt: ago(5) }),
      lic(2),
      lic(3, {
        adminReserved: true,
        adminReservedAt: ago(2),
        assignedAt: ago(40),
      }),
      lic(4, { lastUsageAt: ago(1) }),
      lic(5, { assignedAt: ago(2) }),
      lic(6, { adminReserved: true, assignedAt: ago(10) }),
      lic(7, {
        adminReserved: true,
        adminReservedAt: ago(10),
        assignedAt: ago(9),
      }),
    ];
    const order = rolloverOrder(
      licenses,
      new Map([['u2@example.com', ago(3)]]),
    );
    // 6 and 7 both reserved 10 days ago (6 by its license date): 6 is the older license
    expect(order.map(l => l.id)).toEqual([6, 7, 3, 4, 2, 1, 5]);
  });
  it('uses the freshest of the stored usage and the Google usage of the old pool', () => {
    const order = rolloverOrder(
      [lic(1, { lastUsageAt: ago(9) }), lic(2, { lastUsageAt: ago(5) })],
      new Map([['u1@example.com', ago(1)]]),
    );
    expect(order.map(l => l.id)).toEqual([1, 2]);
  });
});

// oracle: internal/service/subscription.go:193-262
describe('planRollover', () => {
  const licenses = [
    lic(1, { lastUsageAt: ago(1) }),
    lic(2, { lastUsageAt: ago(2) }),
    lic(3),
    lic(4, { adminReserved: true, adminReservedAt: ago(1) }),
  ];
  it('keeps users already in the new pool, fills the available seats in keep order, requeues the rest', () => {
    const plan = planRollover(
      licenses,
      new Map(),
      { available: 1, alreadyInNewPool: new Set(['u3@example.com']) },
      false,
    );
    expect(plan.keep.map(l => l.id)).toEqual([3]);
    expect(plan.toAssign.map(l => l.id)).toEqual([4]);
    expect(plan.requeue).toEqual([
      {
        license: expect.objectContaining({ id: 1 }),
        priority: PRIORITY_ROLLOVER,
      },
      {
        license: expect.objectContaining({ id: 2 }),
        priority: PRIORITY_ROLLOVER,
      },
    ]);
    expect(plan.requeuedAdminReserved).toEqual([]);
  });
  it('requeues the newest reservations with priority 15 when they alone exceed the pool', () => {
    const r = [
      lic(1, { adminReserved: true, adminReservedAt: ago(5) }),
      lic(2, { adminReserved: true, adminReservedAt: ago(1) }),
    ];
    const plan = planRollover(
      r,
      new Map(),
      { available: 1, alreadyInNewPool: new Set() },
      false,
    );
    expect(plan.toAssign.map(l => l.id)).toEqual([1]);
    expect(plan.requeue).toEqual([
      {
        license: expect.objectContaining({ id: 2 }),
        priority: PRIORITY_ADMIN_RESERVATION,
      },
    ]);
    expect(plan.requeuedAdminReserved).toEqual(['u2@example.com']);
  });
  // oracle: internal/service/subscription.go:217-229 (shadow mode)
  it('in shadow mode moves every record with its dates and assigns or requeues nobody', () => {
    const plan = planRollover(
      licenses,
      new Map(),
      { available: 0, alreadyInNewPool: new Set() },
      true,
    );
    expect(plan.keep).toHaveLength(4);
    expect(plan.toAssign).toEqual([]);
    expect(plan.requeue).toEqual([]);
    expect(plan.shadowPending.sort()).toEqual([
      'u1@example.com',
      'u2@example.com',
      'u3@example.com',
      'u4@example.com',
    ]);
  });
});
