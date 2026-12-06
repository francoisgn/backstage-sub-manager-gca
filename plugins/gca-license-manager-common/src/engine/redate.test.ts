import { DAY_MS, HOUR_MS } from './domain';
import {
  checkRedateApply,
  planRedate,
  purgeProjection,
  REDATE_PROJECTION_DAYS,
  REDATE_SCOPE,
  REDATE_STALE,
  RedateLicense,
} from './redate';
import { ExternalGrant } from './backport';

const now = new Date('2030-03-10T09:00:00Z');
const UNUSED = 7 * DAY_MS;
const plus = (ms: number) => new Date(now.getTime() + ms);
const far = plus(365 * DAY_MS);
const recent = plus(-60_000);

const base = (over: Partial<RedateLicense>): RedateLicense => ({
  id: 1,
  userEmail: 'u@example.com',
  assignedAt: recent,
  expiresAt: far,
  duration: '1M',
  adminReserved: false,
  backportedAt: null,
  ...over,
});

// oracle: internal/service/redate_internal_test.go:13-74 (TestPurgeProjectionDays); the oracle's nanosecond is a millisecond here
describe('purgeProjection', () => {
  it.each<
    [string, Partial<RedateLicense>, number, 'EXPIRED' | 'UNUSED' | null]
  >([
    ['expiry reached exactly now: next run', { expiresAt: now }, 0, 'EXPIRED'],
    [
      'expiry passed for long: next run, once',
      { expiresAt: plus(-90 * DAY_MS) },
      0,
      'EXPIRED',
    ],
    ['expires just after now: first day', { expiresAt: plus(1) }, 1, 'EXPIRED'],
    [
      'expires exactly at the end of day 1',
      { expiresAt: plus(DAY_MS) },
      1,
      'EXPIRED',
    ],
    [
      'expires just after the end of day 1',
      { expiresAt: plus(DAY_MS + 1) },
      2,
      'EXPIRED',
    ],
    [
      'expires exactly at the end of the last day',
      { lastUsageAt: plus(8 * DAY_MS), expiresAt: plus(14 * DAY_MS) },
      14,
      'EXPIRED',
    ],
    [
      'expires just after the last day: outside',
      { lastUsageAt: plus(8 * DAY_MS), expiresAt: plus(14 * DAY_MS + 1) },
      -1,
      null,
    ],
    [
      'unused for exactly 7 days now: next run',
      { assignedAt: plus(-UNUSED) },
      0,
      'UNUSED',
    ],
    [
      'unused for 7 days just after now: first day',
      { assignedAt: plus(-UNUSED + 1) },
      1,
      'UNUSED',
    ],
    [
      'unused counter from the stored usage',
      { assignedAt: plus(-90 * DAY_MS), lastUsageAt: plus(-4 * DAY_MS) },
      3,
      'UNUSED',
    ],
    [
      'unused counter from the order switch',
      {
        assignedAt: plus(-90 * DAY_MS),
        lastUsageAt: plus(-30 * DAY_MS),
        migratedAt: plus(-5 * DAY_MS + HOUR_MS),
      },
      3,
      'UNUSED',
    ],
    [
      'unused 4 hours before the expiry',
      {
        assignedAt: plus(-UNUSED + 26 * HOUR_MS),
        expiresAt: plus(30 * HOUR_MS),
      },
      2,
      'UNUSED',
    ],
    [
      'expiry 4 hours before unused',
      {
        assignedAt: plus(-UNUSED + 30 * HOUR_MS),
        expiresAt: plus(26 * HOUR_MS),
      },
      2,
      'EXPIRED',
    ],
    [
      'both reached at the same run: expired, as the purge',
      {
        assignedAt: plus(-UNUSED + 26 * HOUR_MS),
        expiresAt: plus(26 * HOUR_MS),
      },
      2,
      'EXPIRED',
    ],
    [
      'reservation: never unused',
      { assignedAt: plus(-90 * DAY_MS), adminReserved: true },
      -1,
      null,
    ],
    [
      'reservation: its expiry applies',
      {
        assignedAt: plus(-90 * DAY_MS),
        adminReserved: true,
        expiresAt: plus(9 * DAY_MS + 60_000),
      },
      10,
      'EXPIRED',
    ],
  ])('%s', (_name, over, wantDay, reason) => {
    const days = purgeProjection([base(over)], now, UNUSED);
    expect(days).toHaveLength(REDATE_PROJECTION_DAYS + 1);
    days.forEach((count, d) => {
      const want = { expired: 0, unused: 0 };
      if (d === wantDay && reason === 'EXPIRED') want.expired = 1;
      else if (d === wantDay) want.unused = 1;
      expect({ day: d, ...count }).toEqual({ day: d, ...want });
    });
  });
});

// oracle: internal/service/redate_internal_test.go:78-148 (TestPlanRedate)
describe('planRedate', () => {
  const adopted = plus(-2 * DAY_MS);
  const usage = plus(-DAY_MS);
  const lic = (
    id: number,
    userEmail: string,
    over: Partial<RedateLicense> = {},
  ): RedateLicense =>
    base({
      id,
      userEmail,
      assignedAt: adopted,
      expiresAt: plus(30 * DAY_MS),
      backportedAt: adopted,
      lastUsageAt: usage,
      ...over,
    });
  const grant = (
    userEmail: string,
    assigned: number,
    expires: number,
  ): ExternalGrant => ({
    userEmail,
    assignedAt: plus(assigned * DAY_MS),
    expiresAt: plus(expires * DAY_MS),
    duration: '6M',
  });
  const active = [
    lic(1, 'portal@example.com', { backportedAt: null }),
    lic(2, 'reserved@example.com', { adminReserved: true }),
    lic(3, 'same@example.com', {
      assignedAt: plus(-100 * DAY_MS),
      expiresAt: plus(80 * DAY_MS),
      duration: '6M',
    }),
    lic(4, 'duration@example.com'),
    lic(5, 'zoe@example.com'),
    lic(6, 'nogrant@example.com'),
    lic(7, 'Lapsed@example.com'),
    lic(8, 'stale@example.com', {
      lastUsageAt: null,
      assignedAt: plus(-20 * DAY_MS),
    }),
    lic(9, 'nousage@example.com', { lastUsageAt: null }),
  ];
  const grants = [
    grant('portal@example.com', -100, -1),
    grant('reserved@example.com', -100, -1),
    grant('same@example.com', -100, 80),
    grant('duration@example.com', -2, 30),
    grant('zoe@example.com', -100, 3),
    grant('lapsed@example.com', -100, -1),
    grant('stale@example.com', -100, -1),
    grant('nousage@example.com', -100, 80),
    grant('gone@example.com', -100, 80),
  ];

  it('classifies the eligible licenses and counts the reservations apart', () => {
    const { report } = planRedate(active, grants, now, UNUSED, 7);
    expect(report).toMatchObject({
      applied: false,
      scope: REDATE_SCOPE,
      grants: 9,
      active: 9,
      eligible: 7,
      changed: 5,
      unchanged: 1,
      withoutGrant: 1,
      reserved: 1,
      unusedDays: 7,
      removedAtOnce: { expired: 1, unused: 1 },
    });
  });

  it('lists the removed-at-once changes first, then by e-mail', () => {
    const { changes } = planRedate(active, grants, now, UNUSED, 7);
    expect(changes.map(c => `${c.userEmail}:${c.removedAtOnce ?? ''}`)).toEqual(
      [
        'Lapsed@example.com:EXPIRED',
        'nousage@example.com:UNUSED',
        'duration@example.com:',
        'stale@example.com:',
        'zoe@example.com:',
      ],
    );
    const zoe = changes.find(c => c.id === 5)!;
    expect(zoe).toMatchObject({
      assignedAt: adopted,
      expiresAt: plus(30 * DAY_MS),
      duration: '1M',
      newAssignedAt: plus(-100 * DAY_MS),
      newExpiresAt: plus(3 * DAY_MS),
      newDuration: '6M',
    });
  });

  it('projects day 0 and the day windows with the current and the new dates', () => {
    const { report } = planRedate(active, grants, now, UNUSED, 7);
    expect(report.projection).toHaveLength(REDATE_PROJECTION_DAYS + 1);
    expect(report.projection[0]).toMatchObject({
      day: 0,
      from: now,
      to: now,
      current: { expired: 0, unused: 1 },
      new: { expired: 2, unused: 1 },
    });
    expect(report.projection[3]).toMatchObject({
      from: plus(2 * DAY_MS),
      to: plus(3 * DAY_MS),
      new: { expired: 1, unused: 0 },
    });
  });

  it('caps the sample of changes and keeps the real count', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      lic(100 + i, `user${String(i).padStart(2, '0')}@example.com`),
    );
    const g = many.map(l => grant(l.userEmail, -10, 10));
    const { report, changes } = planRedate(many, g, now, UNUSED, 7);
    expect(report.changed).toBe(60);
    expect(changes).toHaveLength(60);
    expect(report.changes).toHaveLength(50);
  });

  it('changes nothing without any grant: both projections are the same', () => {
    const { report } = planRedate(active, [], now, UNUSED, 7);
    expect(report).toMatchObject({
      grants: 0,
      changed: 0,
      unchanged: 0,
      withoutGrant: 7,
      changes: [],
    });
    for (const d of report.projection) expect(d.new).toEqual(d.current);
  });
});

// oracle: internal/service/redate.go:151-163 (expected count of the confirmed dry run)
describe('checkRedateApply', () => {
  it('refuses an apply whose confirmed count differs from the current plan', () => {
    expect(checkRedateApply(3, 2)).toEqual({
      ok: false,
      message: REDATE_STALE,
    });
    expect(checkRedateApply(3, 3)).toEqual({ ok: true });
  });
});
