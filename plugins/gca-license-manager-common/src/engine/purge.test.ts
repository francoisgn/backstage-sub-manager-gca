import { DAY_MS } from './domain';
import { lastActivity, PurgeLicense, purgeReason } from './purge';

const now = new Date('2030-03-10T09:00:00Z');
const UNUSED = 7 * DAY_MS;
const ago = (ms: number) => new Date(now.getTime() - ms);
const later = (ms: number) => new Date(now.getTime() + ms);
const lic = (over: Partial<PurgeLicense> = {}): PurgeLicense => ({
  assignedAt: ago(DAY_MS),
  expiresAt: later(365 * DAY_MS),
  adminReserved: false,
  ...over,
});

// oracle: internal/service/purge.go:108-116
describe('purgeReason', () => {
  it('keeps a recent, unexpired license', () => {
    expect(purgeReason(lic(), null, now, UNUSED)).toBeNull();
  });
  it('removes a license whose expiry is reached exactly now (EXPIRED)', () => {
    expect(purgeReason(lic({ expiresAt: now }), null, now, UNUSED)).toBe(
      'EXPIRED',
    );
  });
  it('keeps a license expiring one millisecond later', () => {
    expect(
      purgeReason(lic({ expiresAt: later(1) }), null, now, UNUSED),
    ).toBeNull();
  });
  it('removes after exactly `unusedDays` without activity (UNUSED)', () => {
    expect(
      purgeReason(lic({ assignedAt: ago(UNUSED) }), null, now, UNUSED),
    ).toBe('UNUSED');
    expect(
      purgeReason(lic({ assignedAt: ago(UNUSED - 1) }), null, now, UNUSED),
    ).toBeNull();
  });
  it('reports EXPIRED when both rules match', () => {
    expect(
      purgeReason(
        lic({ assignedAt: ago(90 * DAY_MS), expiresAt: ago(1) }),
        null,
        now,
        UNUSED,
      ),
    ).toBe('EXPIRED');
  });
  it('never removes an admin reservation as unused, but applies its expiry', () => {
    const reserved = lic({ assignedAt: ago(90 * DAY_MS), adminReserved: true });
    expect(purgeReason(reserved, null, now, UNUSED)).toBeNull();
    expect(
      purgeReason({ ...reserved, expiresAt: now }, null, now, UNUSED),
    ).toBe('EXPIRED');
  });
  it('counts Google usage as activity', () => {
    expect(
      purgeReason(
        lic({ assignedAt: ago(30 * DAY_MS) }),
        ago(DAY_MS),
        now,
        UNUSED,
      ),
    ).toBeNull();
  });
  // fork-lessons-brief §1 accepted edge case; oracle: internal/service/purge.go:118-127
  it('restarts the unused counter at an order switch (migratedAt)', () => {
    const switched = lic({
      assignedAt: ago(90 * DAY_MS),
      lastUsageAt: ago(30 * DAY_MS),
      migratedAt: ago(5 * DAY_MS),
    });
    expect(purgeReason(switched, null, now, UNUSED)).toBeNull();
    expect(purgeReason(switched, null, later(2 * DAY_MS), UNUSED)).toBe(
      'UNUSED',
    );
  });
});

// oracle: internal/service/purge.go:128-136
describe('lastActivity', () => {
  it('is the most recent of assignment, order switch, stored usage, Google usage and provider usage', () => {
    const a = lic({
      assignedAt: ago(10 * DAY_MS),
      migratedAt: ago(8 * DAY_MS),
      lastUsageAt: ago(6 * DAY_MS),
    });
    expect(lastActivity(a, null)).toEqual(ago(6 * DAY_MS));
    expect(lastActivity(a, ago(2 * DAY_MS))).toEqual(ago(2 * DAY_MS));
    expect(lastActivity(a, ago(2 * DAY_MS), ago(DAY_MS))).toEqual(ago(DAY_MS));
  });
  it('never moves backwards with an older or empty usage', () => {
    const a = lic({ assignedAt: ago(DAY_MS) });
    expect(lastActivity(a, ago(30 * DAY_MS), null)).toEqual(ago(DAY_MS));
    expect(lastActivity(a, undefined, undefined)).toEqual(ago(DAY_MS));
  });
});
