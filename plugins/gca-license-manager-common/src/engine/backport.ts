/**
 * Dates of a back-ported (adopted) license, from the best known source (fork-lessons-brief §1, ADR 0004).
 *
 * Behavioural oracle (ADR 0003): internal/service/backport.go:110-147 at 1cb8855. From the back-port on, the database
 * dates are the reference of the purge: they are never read from Google again.
 */
import { DAY_MS } from './domain';

/** A row of `external_grants`: the dates of a license granted outside the plugin (e.g. a previous tool). */
export interface ExternalGrant {
  userEmail: string;
  assignedAt: Date;
  expiresAt: Date;
  /** Duration code of `gcaLicenseManager.policy.durations`. */
  duration: string;
}

/** A duration of `gcaLicenseManager.policy.durations` (spec §10). */
export interface DurationOption {
  code: string;
  days: number;
}

/** Audit detail `dates_source` (oracle: internal/service/backport.go:111-115). */
export type DatesSource = 'external' | 'google' | 'default';

export interface LicenseDates {
  assignedAt: Date;
  expiresAt: Date;
  duration: string;
  source: DatesSource;
}

/**
 * 1. the external grant, taken as it is, even when already expired (the next purge then removes the license);
 * 2. Google's `assignTime`, with the default duration counted from the back-port (Google resets this time at
 *    every order switch, so it may be more recent than the real grant);
 * 3. the back-port time, when Google reports no usable assignment time (missing, zero or in the future).
 *
 * Durations are counted in days (spec §10 `durations[].days`), where the oracle adds calendar months.
 */
export function backportDates(
  grant: ExternalGrant | null,
  googleAssignTime: Date | null,
  defaultDuration: DurationOption,
  now: Date,
): LicenseDates {
  if (grant) {
    return {
      assignedAt: grant.assignedAt,
      expiresAt: grant.expiresAt,
      duration: grant.duration,
      source: 'external',
    };
  }
  const expiresAt = new Date(now.getTime() + defaultDuration.days * DAY_MS);
  const usable =
    googleAssignTime !== null &&
    googleAssignTime.getTime() > 0 &&
    googleAssignTime.getTime() <= now.getTime();
  return {
    assignedAt: usable ? googleAssignTime : now,
    expiresAt,
    duration: defaultDuration.code,
    source: usable ? 'google' : 'default',
  };
}
