/**
 * Re-date: give the active adopted licenses the dates of their external grant, with a dry run and a 14-day purge
 * projection (fork-lessons-brief §10, ADR 0004).
 *
 * Behavioural oracle (ADR 0003): internal/service/redate.go at 1cb8855 (pure part: planRedate, purgeProjection).
 *
 * Scope ("eligible"): active licenses created by a back-port (`backportedAt` set) and not reserved by an
 * administrator. A reservation carries an expiry chosen by an administrator, never shortened.
 */
import { ExternalGrant } from './backport';
import { DAY_MS, HOUR_MS } from './domain';
import { purgeReason, PurgeLicense } from './purge';

// oracle: internal/service/redate.go:41-65
export const REDATE_PROJECTION_DAYS = 14;
export const REDATE_SAMPLE = 50;
export const REDATE_AUDIT_CHUNK = 500;
export const AUDIT_REDATE = 'license.redate';
export const REDATE_STALE =
  'The licenses or the external grants changed since the dry run: nothing was changed. Run the dry run again.';
export const REDATE_SCOPE =
  'Eligible: active licenses adopted by a back-port and not reserved by an administrator. ' +
  'Changed: the user has an external grant and the assignment date, the expiry date or the duration of the license differs from it. ' +
  'Unchanged: the license already carries the dates and the duration of its grant. ' +
  'Without grant: the user has no external grant; the license keeps its dates.';

export interface RedateLicense extends PurgeLicense {
  id: number;
  userEmail: string;
  duration: string;
  backportedAt: Date | null;
}

export interface PurgeCount {
  expired: number;
  unused: number;
}

export interface RedateDay {
  /** 0: the next purge run; d >= 1: the runs in (from, to]. */
  day: number;
  from: Date;
  to: Date;
  current: PurgeCount;
  new: PurgeCount;
}

export interface RedateChange {
  id: number;
  userEmail: string;
  assignedAt: Date;
  expiresAt: Date;
  duration: string;
  newAssignedAt: Date;
  newExpiresAt: Date;
  newDuration: string;
  /** The next purge run removes the license with the new dates while it keeps it with the current ones. */
  removedAtOnce?: 'EXPIRED' | 'UNUSED';
}

export interface RedateReport {
  applied: boolean;
  at: Date;
  scope: string;
  /** Rows of `external_grants`; 0: nothing to re-date. */
  grants: number;
  eligible: number;
  changed: number;
  unchanged: number;
  withoutGrant: number;
  reserved: number;
  removedAtOnce: PurgeCount;
  active: number;
  unusedDays: number;
  projection: RedateDay[];
  /** The first REDATE_SAMPLE changes; `changed` is the real number. */
  changes: RedateChange[];
}

export interface RedatePlan {
  report: RedateReport;
  /** Every change, in report order. */
  changes: RedateChange[];
}

const zero = (): PurgeCount => ({ expired: 0, unused: 0 });
const same = (a: Date, b: Date) => a.getTime() === b.getTime();

/**
 * Simulates the purge on the active licenses from `now`, worst case (nobody uses their license meanwhile; Google
 * usage is not asked). The purge runs at `now` then every `purgeEveryMs` for REDATE_PROJECTION_DAYS days; a license
 * is counted once, at the first run that removes it. Day 0 is the run at `now`; day d holds the runs in
 * (now + (d-1) days, now + d days] (oracle: internal/service/redate.go:290-324).
 */
export function purgeProjection(
  active: readonly PurgeLicense[],
  now: Date,
  unusedMs: number,
  purgeEveryMs: number = HOUR_MS,
): PurgeCount[] {
  const days = Array.from({ length: REDATE_PROJECTION_DAYS + 1 }, zero);
  const horizon = REDATE_PROJECTION_DAYS * DAY_MS;
  for (const license of active) {
    for (let offset = 0; offset <= horizon; offset += purgeEveryMs) {
      const reason = purgeReason(
        license,
        null,
        new Date(now.getTime() + offset),
        unusedMs,
      );
      if (!reason) continue;
      const day = Math.ceil(offset / DAY_MS);
      if (reason === 'EXPIRED') days[day].expired++;
      else days[day].unused++;
      break;
    }
  }
  return days;
}

/** Classification, changes and purge projection at `now` (oracle: internal/service/redate.go:227-288). */
export function planRedate(
  active: readonly RedateLicense[],
  grants: readonly ExternalGrant[],
  now: Date,
  unusedMs: number,
  unusedDays: number,
  purgeEveryMs: number = HOUR_MS,
): RedatePlan {
  const byEmail = new Map(grants.map(g => [g.userEmail.toLowerCase(), g]));
  const report: RedateReport = {
    applied: false,
    at: now,
    scope: REDATE_SCOPE,
    grants: grants.length,
    eligible: 0,
    changed: 0,
    unchanged: 0,
    withoutGrant: 0,
    reserved: 0,
    removedAtOnce: zero(),
    active: active.length,
    unusedDays,
    projection: [],
    changes: [],
  };
  const redated = active.map(a => ({ ...a }));
  const changes: RedateChange[] = [];
  active.forEach((a, i) => {
    if (a.backportedAt === null) return;
    if (a.adminReserved) {
      report.reserved++;
      return;
    }
    report.eligible++;
    const g = byEmail.get(a.userEmail.toLowerCase());
    if (!g) {
      report.withoutGrant++;
      return;
    }
    if (
      same(a.assignedAt, g.assignedAt) &&
      same(a.expiresAt, g.expiresAt) &&
      a.duration === g.duration
    ) {
      report.unchanged++;
      return;
    }
    report.changed++;
    Object.assign(redated[i], {
      assignedAt: g.assignedAt,
      expiresAt: g.expiresAt,
      duration: g.duration,
    });
    const change: RedateChange = {
      id: a.id,
      userEmail: a.userEmail,
      assignedAt: a.assignedAt,
      expiresAt: a.expiresAt,
      duration: a.duration,
      newAssignedAt: g.assignedAt,
      newExpiresAt: g.expiresAt,
      newDuration: g.duration,
    };
    if (!purgeReason(a, null, now, unusedMs)) {
      const reason = purgeReason(redated[i], null, now, unusedMs);
      if (reason) {
        change.removedAtOnce = reason;
        if (reason === 'EXPIRED') report.removedAtOnce.expired++;
        else report.removedAtOnce.unused++;
      }
    }
    changes.push(change);
  });
  changes.sort((x, y) => {
    const ax = x.removedAtOnce !== undefined;
    const ay = y.removedAtOnce !== undefined;
    if (ax !== ay) return ax ? -1 : 1;
    if (x.userEmail === y.userEmail) return 0;
    return x.userEmail < y.userEmail ? -1 : 1; // byte order, as the oracle
  });
  report.changes = changes.slice(0, REDATE_SAMPLE);

  const current = purgeProjection(active, now, unusedMs, purgeEveryMs);
  const next = purgeProjection(redated, now, unusedMs, purgeEveryMs);
  report.projection = current.map((c, d) => ({
    day: d,
    from: d === 0 ? now : new Date(now.getTime() + (d - 1) * DAY_MS),
    to: d === 0 ? now : new Date(now.getTime() + d * DAY_MS),
    current: c,
    new: next[d],
  }));
  return { report, changes };
}

/**
 * The apply re-plans from current data and refuses when the number of changes differs from the dry run the
 * administrator confirmed (oracle: internal/service/redate.go:151-163).
 */
export function checkRedateApply(
  currentChanges: number,
  expected: number,
): { ok: true } | { ok: false; message: string } {
  return currentChanges === expected
    ? { ok: true }
    : { ok: false, message: REDATE_STALE };
}
