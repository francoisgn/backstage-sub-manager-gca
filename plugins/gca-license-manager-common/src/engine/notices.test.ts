import { DAY_MS } from './domain';
import { expiryReminderDue, idleWarningDue } from './notices';

const now = new Date('2030-03-10T09:00:00Z');
const at = (days: number) => new Date(now.getTime() + days * DAY_MS);
const LONG_AGO = at(-365);

// spec §7.4 (purge: expiry reminders, idle warnings), §10 (`expiryReminderDays`, `idleWarningDays`). The oracle sends
// neither (internal/service/purge.go:22-97 at 1cb8855): these rules come from the specification only.
describe('expiryReminderDue', () => {
  it('names the reminder whose window the license entered: 30 days, then 7 days', () => {
    expect(expiryReminderDue(at(31), now, [30, 7], null, LONG_AGO)).toBeNull();
    expect(expiryReminderDue(at(30), now, [30, 7], null, LONG_AGO)).toEqual({
      reminderDays: 30,
      daysLeft: 30,
    });
    expect(expiryReminderDue(at(12.5), now, [7, 30], null, LONG_AGO)).toEqual({
      reminderDays: 30,
      daysLeft: 13,
    });
    expect(expiryReminderDue(at(6), now, [30, 7], null, LONG_AGO)).toEqual({
      reminderDays: 7,
      daysLeft: 6,
    });
  });

  it('sends each reminder once: a reminder sent inside the current window counts', () => {
    // The 30-day reminder went 20 days ago; the 7-day window is not reached yet.
    expect(
      expiryReminderDue(at(10), now, [30, 7], at(-20), LONG_AGO),
    ).toBeNull();
    // Inside the 7-day window, the 30-day reminder sent before it does not count.
    expect(expiryReminderDue(at(5), now, [30, 7], at(-20), LONG_AGO)).toEqual({
      reminderDays: 7,
      daysLeft: 5,
    });
    expect(expiryReminderDue(at(5), now, [30, 7], at(-1), LONG_AGO)).toBeNull();
  });

  it('starts again after a renewal moved the planned end', () => {
    // A reminder was sent for the old end; the new end is 40 days away, then in the 30-day window again.
    expect(
      expiryReminderDue(at(40), now, [30, 7], at(-3), LONG_AGO),
    ).toBeNull();
    expect(expiryReminderDue(at(29), now, [30, 7], at(-3), LONG_AGO)).toEqual({
      reminderDays: 30,
      daysLeft: 29,
    });
  });

  // Issue #49 (review LOT-002 round 2): probe of the review. A 3-month license got its 30-day reminder; renewed with
  // `7d` at 20 days left, it ends in 27 days and never left the 30-day window: no second 30-day reminder.
  it('does not repeat a reminder after a renewal that kept the license inside its window', () => {
    // Day 0 = now - 70 days: assigned for 90 days; reminder at day 60 (30 left); renewed at day 70 (20 left) by 7d.
    const assignedAt = at(-70);
    const sentAt = at(-10);
    const renewal = { at: now, from: at(20), to: at(27) };
    expect(
      expiryReminderDue(at(27), now, [30, 7], sentAt, assignedAt, [renewal]),
    ).toBeNull();
    // Five days later, still inside the 30-day window: still nothing.
    const later = at(5);
    expect(
      expiryReminderDue(at(27), later, [30, 7], sentAt, assignedAt, [renewal]),
    ).toBeNull();
    // The 7-day window of the new end opens: its reminder is due.
    expect(
      expiryReminderDue(at(27), at(20), [30, 7], sentAt, assignedAt, [renewal]),
    ).toEqual({ reminderDays: 7, daysLeft: 7 });
  });

  it('starts the windows again after a renewal that left the window, even if a later renewal comes back in it', () => {
    const assignedAt = at(-70);
    const sentAt = at(-10); // 30-day reminder, old end at(20)
    // Renewed by 3 months: 110 days left, out of every window.
    const long = { at: now, from: at(20), to: at(110) };
    expect(
      expiryReminderDue(at(110), at(81), [30, 7], sentAt, assignedAt, [long]),
    ).toEqual({ reminderDays: 30, daysLeft: 29 });
    // Two renewals: the first left the window (35 days left), the second brought the end back inside it.
    const out = { at: at(-5), from: at(20), to: at(30) };
    const back = { at: at(5), from: at(30), to: at(32) };
    expect(
      expiryReminderDue(at(32), at(5), [30, 7], sentAt, assignedAt, [
        out,
        back,
      ]),
    ).toEqual({ reminderDays: 30, daysLeft: 27 });
    // A renewal landing exactly on the threshold stays inside the window (`left <= threshold`).
    const edge = { at: now, from: at(20), to: at(30) };
    expect(
      expiryReminderDue(at(30), at(1), [30, 7], sentAt, assignedAt, [edge]),
    ).toBeNull();
  });

  it('counts the renewals made after the reminder only, and a reminder of this assignment only', () => {
    // The renewal came before the reminder: the reminder already used the new end, the usual rule applies.
    const before = { at: at(-12), from: at(15), to: at(20) };
    expect(
      expiryReminderDue(at(20), now, [30, 7], at(-9), at(-70), [before]),
    ).toBeNull();
    expect(
      expiryReminderDue(at(20), at(14), [30, 7], at(-9), at(-70), [before]),
    ).toEqual({ reminderDays: 7, daysLeft: 6 });
    // The job passes every renewal since the oldest reminder of all licenses, so earlier ones come too: a long
    // renewal before the reminder, then a `7d` renewal inside its window, does not repeat the 30-day reminder.
    const earlier = { at: at(-75), from: at(-70), to: at(20) };
    const week = { at: now, from: at(20), to: at(27) };
    expect(
      expiryReminderDue(at(27), now, [30, 7], at(-10), at(-100), [
        earlier,
        week,
      ]),
    ).toBeNull();
    // The reminder went to a previous license (sent before this assignment): it does not count.
    const renewal = { at: at(-1), from: at(9), to: at(25) };
    expect(
      expiryReminderDue(at(25), now, [30, 7], at(-21), at(-20), [renewal]),
    ).toEqual({ reminderDays: 30, daysLeft: 25 });
    // The reminder was a 30-day one sent outside the 7-day window: a renewal inside the 7-day window does not hide
    // the 7-day reminder.
    const small = { at: at(-1), from: at(3), to: at(6) };
    expect(
      expiryReminderDue(at(6), now, [30, 7], at(-20), at(-70), [small]),
    ).toEqual({ reminderDays: 7, daysLeft: 6 });
  });

  // Review LOT-002 finding 3: a window already open when the license was assigned is not a reminder (a new 1M or 7d
  // license got the 30-day reminder at the first purge run, right after the licenseAssigned e-mail).
  it('sends no reminder for a window already open at assignment, but the later ones', () => {
    // A 1-month license assigned an hour ago: the 30-day window opened with it.
    expect(
      expiryReminderDue(at(30 - 1 / 24), now, [30, 7], null, at(-1 / 24)),
    ).toBeNull();
    // A 7-day license: both windows were open at assignment.
    expect(expiryReminderDue(at(7), now, [30, 7], null, now)).toBeNull();
    expect(expiryReminderDue(at(2), now, [30, 7], null, at(-5))).toBeNull();
    // The 1-month license later enters the 7-day window, which opened after the assignment.
    expect(expiryReminderDue(at(6), now, [30, 7], null, at(-24))).toEqual({
      reminderDays: 7,
      daysLeft: 6,
    });
    // A window that opens one second after the assignment is a reminder.
    expect(
      expiryReminderDue(at(29), now, [30, 7], null, at(-1 - 1 / 86400)),
    ).toEqual({ reminderDays: 30, daysLeft: 29 });
  });

  it('sends nothing once expired, without thresholds, or for a threshold of 0', () => {
    expect(expiryReminderDue(at(0), now, [30, 7], null, LONG_AGO)).toBeNull();
    expect(expiryReminderDue(at(-1), now, [30, 7], null, LONG_AGO)).toBeNull();
    expect(expiryReminderDue(at(5), now, [], null, LONG_AGO)).toBeNull();
    expect(expiryReminderDue(at(0.5), now, [0], null, LONG_AGO)).toBeNull();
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
