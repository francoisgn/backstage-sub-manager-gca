/**
 * Notices of the purge job before a removal (spec §7.4, §10): expiry reminders (`policy.expiryReminderDays`, e.g. 30
 * and 7 days before the planned end) and the idle warning (`policy.idleWarningDays`, e.g. day 5 of inactivity before
 * the removal on day `unusedDays`). The behavioural oracle sends neither (internal/service/purge.go:22-97 at
 * 1cb8855): these rules come from the specification. Each notice is sent once; the date of the last one sent comes
 * from the notifications journal.
 */
import { DAY_MS } from './domain';

/**
 * The reminder whose window the license is in (the smallest threshold not yet passed), unless one was already sent
 * inside that window, or the window was already open when the license was assigned (`assignedAt`: a 1-month license
 * gets no 30-day reminder, the licenseAssigned e-mail gives its end date). A renewal moves the planned end, so the
 * windows, and the reminders, start again.
 */
export function expiryReminderDue(
  expiresAt: Date,
  now: Date,
  reminderDays: readonly number[],
  lastSentAt: Date | null,
  assignedAt: Date,
): { reminderDays: number; daysLeft: number } | null {
  const left = expiresAt.getTime() - now.getTime();
  if (left <= 0) return null;
  const threshold = [...reminderDays]
    .filter(d => d > 0 && left <= d * DAY_MS)
    .sort((a, b) => a - b)[0];
  if (threshold === undefined) return null;
  const windowStart = expiresAt.getTime() - threshold * DAY_MS;
  if (windowStart <= assignedAt.getTime()) return null;
  if (lastSentAt && lastSentAt.getTime() >= windowStart) return null;
  return { reminderDays: threshold, daysLeft: Math.ceil(left / DAY_MS) };
}

export interface IdleWarningInput {
  /** Start of the unused counter (engine `lastActivity`). */
  lastActivity: Date;
  idleWarningDays: number;
  unusedDays: number;
  adminReserved: boolean;
  /** Last idle warning sent to the holder. */
  lastWarnedAt: Date | null;
}

/**
 * Due from `idleWarningDays` of inactivity until the removal, once per idle period (a new activity starts a new
 * one); never for an admin reservation (it is never removed for inactivity), never when 0 or not before the removal.
 */
export function idleWarningDue(
  input: IdleWarningInput,
  now: Date,
): { removalAt: Date } | null {
  const { idleWarningDays, unusedDays } = input;
  if (input.adminReserved) return null;
  if (idleWarningDays <= 0 || idleWarningDays >= unusedDays) return null;
  const idle = now.getTime() - input.lastActivity.getTime();
  if (idle < idleWarningDays * DAY_MS || idle >= unusedDays * DAY_MS)
    return null;
  if (
    input.lastWarnedAt &&
    input.lastWarnedAt.getTime() >= input.lastActivity.getTime()
  )
    return null;
  return {
    removalAt: new Date(input.lastActivity.getTime() + unusedDays * DAY_MS),
  };
}
