/**
 * The purge rule, on the dates the plugin owns (fork-lessons-brief §1, ADR 0004).
 *
 * Behavioural oracle (ADR 0003): internal/service/purge.go:99-136 at 1cb8855. One definition, shared by the purge
 * job, the inventory "unused" filter and the re-date projection.
 */
import { EndReason } from './domain';

/** The fields of an active license the rule reads (database values). */
export interface PurgeLicense {
  assignedAt: Date;
  expiresAt: Date;
  /** Set when an order switch moved the license (subscription rollover). */
  migratedAt?: Date | null;
  /** Last usage stored in the database. */
  lastUsageAt?: Date | null;
  adminReserved: boolean;
}

type Usage = Date | null | undefined;

/**
 * Start of the "unused" counter: the most recent of the assignment date, the order switch date, the stored usage,
 * the usage reported by Google (`recentUsageTime`) and the usage provider's (spec §8.4).
 *
 * The order switch date counts as activity on purpose: Google resets usage in the new order, and without it users
 * would be removed in bulk right after a switch. Accepted consequence: a switch restarts every unused counter
 * (oracle: internal/service/purge.go:118-127).
 */
export function lastActivity(
  license: PurgeLicense,
  googleUsage?: Usage,
  providerUsage?: Usage,
): Date {
  let last = license.assignedAt;
  for (const t of [
    license.migratedAt,
    license.lastUsageAt,
    googleUsage,
    providerUsage,
  ]) {
    if (t && t.getTime() > last.getTime()) last = t;
  }
  return last;
}

/**
 * Whether an active license must be removed at `now`, and why; `null` keeps it.
 * EXPIRED when the expiry is reached (it wins); UNUSED after `unusedMs` without activity, never for an admin
 * reservation (oracle: internal/service/purge.go:108-116).
 */
export function purgeReason(
  license: PurgeLicense,
  googleUsage: Usage,
  now: Date,
  unusedMs: number,
  providerUsage?: Usage,
): Extract<EndReason, 'EXPIRED' | 'UNUSED'> | null {
  if (license.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  if (
    !license.adminReserved &&
    now.getTime() -
      lastActivity(license, googleUsage, providerUsage).getTime() >=
      unusedMs
  ) {
    return 'UNUSED';
  }
  return null;
}
