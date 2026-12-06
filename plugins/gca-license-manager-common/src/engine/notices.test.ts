import { DAY_MS } from './domain';
import { expiryReminderDue, idleWarningDue } from './notices';

const now = new Date('2030-03-10T09:00:00Z');
const at = (days: number) => new Date(now.getTime() + days * DAY_MS);

// spec §7.4 (purge: expiry reminders, idle warnings), §10 (`expiryReminderDays`, `idleWarningDays`). The oracle sends
// neither (internal/service/purge.go:22-97 at 1cb8855): these rules come from the specification only.
describe('expiryReminderDue', () => {
  it('names the reminder whose window the license entered: 30 days, then 7 days', () => {
    expect(expiryReminderDue(at(31), now, [30, 7], null)).toBeNull();
    expect(expiryReminderDue(at(30), now, [30, 7], null)).toEqual({
      reminderDays: 30,
      daysLeft: 30,
    });
    expect(expiryReminderDue(at(12.5), now, [7, 30], null)).toEqual({
      reminderDays: 30,
      daysLeft: 13,
    });
    expect(expiryReminderDue(at(6), now, [30, 7], null)).toEqual({
      reminderDays: 7,
      daysLeft: 6,
    });
  });

  it('sends each reminder once: a reminder sent inside the current window counts', () => {
    // The 30-day reminder went 20 days ago; the 7-day window is not reached yet.
    expect(expiryReminderDue(at(10), now, [30, 7], at(-20))).toBeNull();
    // Inside the 7-day window, the 30-day reminder sent before it does not count.
    expect(expiryReminderDue(at(5), now, [30, 7], at(-20))).toEqual({
      reminderDays: 7,
      daysLeft: 5,
    });
    expect(expiryReminderDue(at(5), now, [30, 7], at(-1))).toBeNull();
  });

  it('starts again after a renewal moved the planned end', () => {
    // A reminder was sent for the old end; the new end is 40 days away, then in the 30-day window again.
    expect(expiryReminderDue(at(40), now, [30, 7], at(-3))).toBeNull();
    expect(expiryReminderDue(at(29), now, [30, 7], at(-3))).toEqual({
      reminderDays: 30,
      daysLeft: 29,
    });
  });

  it('sends nothing once expired, without thresholds, or for a threshold of 0', () => {
    expect(expiryReminderDue(at(0), now, [30, 7], null)).toBeNull();
    expect(expiryReminderDue(at(-1), now, [30, 7], null)).toBeNull();
    expect(expiryReminderDue(at(5), now, [], null)).toBeNull();
    expect(expiryReminderDue(at(0.5), now, [0], null)).toBeNull();
  });
});

describe('idleWarningDue', () => {
  const base = {
    idleWarningDays: 5,
    unusedDays: 7,
    adminReserved: false,
    lastWarnedAt: null,
  };

  it('warns from day 5 of inactivity with the removal date, until the purge removes it on day 7', () => {
    expect(idleWarningDue({ ...base, lastActivity: at(-4.9) }, now)).toBeNull();
    expect(idleWarningDue({ ...base, lastActivity: at(-5) }, now)).toEqual({
      removalAt: at(2),
    });
    expect(idleWarningDue({ ...base, lastActivity: at(-7) }, now)).toBeNull();
  });

  it('warns once per idle period: a new activity starts a new period', () => {
    expect(
      idleWarningDue(
        { ...base, lastActivity: at(-6), lastWarnedAt: at(-1) },
        now,
      ),
    ).toBeNull();
    expect(
      idleWarningDue(
        { ...base, lastActivity: at(-6), lastWarnedAt: at(-6.5) },
        now,
      ),
    ).toEqual({ removalAt: at(1) });
  });

  it('never warns an admin reservation, nor when switched off (0) or not before the removal', () => {
    expect(
      idleWarningDue(
        { ...base, adminReserved: true, lastActivity: at(-6) },
        now,
      ),
    ).toBeNull();
    expect(
      idleWarningDue(
        { ...base, idleWarningDays: 0, lastActivity: at(-6) },
        now,
      ),
    ).toBeNull();
    expect(
      idleWarningDue(
        { ...base, idleWarningDays: 7, lastActivity: at(-6.5) },
        now,
      ),
    ).toBeNull();
  });
});
