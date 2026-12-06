/**
 * `purge` job (spec §7.4, hourly): removes the licenses whose duration elapsed (EXPIRED) and those without usage for
 * `policy.unusedDays` (UNUSED, never an admin reservation). The dates come from the database only; Google (and the
 * optional usage provider) only give the last usage. Freed seats serve the queue.
 *
 * Behavioural oracle (ADR 0003): internal/service/purge.go:22-98 at 1cb8855. The reminders and idle warnings of
 * spec §7.4 are sent by the notifications (#25).
 */
import {
  DAY_MS,
  purgeReason,
} from '@belayline/backstage-plugin-gca-license-manager-common';
import type { GcaUsageProvider } from '@belayline/backstage-plugin-gca-license-manager-node';
import { Knex } from 'knex';
import type { ProcurementClient } from '../procurement/client';
import type { LicenseRemoval, RemovableLicense } from '../service/removal';
import type { JobFn } from './runner';

export const PURGE_ACTOR = 'system:purge';

export function createPurgeJob(opts: {
  knex: Knex;
  procurement: ProcurementClient;
  removal: LicenseRemoval;
  unusedDays: number;
  /** Share of the active licenses one run may reclaim for inactivity (`policy.reclaimMaxShare`). */
  reclaimMaxShare?: number;
  shadowMode: boolean;
  usageProvider?: GcaUsageProvider;
  now?: () => Date;
  onSeatsFreed?: () => void;
}): JobFn {
  const now = opts.now ?? (() => new Date());
  return async () => {
    const { knex } = opts;
    const current = await knex('subscriptions')
      .where({ is_current: true })
      .first('id');
    if (!current) return { skipped: 'no current subscription' };
    const users = await opts.procurement.enumerateLicensedUsers(
      current.id,
      'JOB',
    );
    const usage = new Map(users.map(u => [u.email, u.recentUsageTime]));
    const active = await knex('license_assignments')
      .whereNull('ended_at')
      .orderBy('id')
      .select(
        'id',
        'user_email',
        'subscription_id',
        'assigned_at',
        'expires_at',
        'migrated_at',
        'last_usage_at',
        'admin_reserved',
      );
    const providerUsage = opts.usageProvider
      ? await opts.usageProvider.getLastUsageByUser(
          active.map(a => a.user_email),
        )
      : new Map<string, Date>();
    const at = now();
    const due: Record<'EXPIRED' | 'UNUSED', RemovableLicense[]> = {
      EXPIRED: [],
      UNUSED: [],
    };
    for (const a of active) {
      const reason = purgeReason(
        {
          assignedAt: new Date(a.assigned_at),
          expiresAt: new Date(a.expires_at),
          migratedAt: a.migrated_at ? new Date(a.migrated_at) : null,
          lastUsageAt: a.last_usage_at ? new Date(a.last_usage_at) : null,
          adminReserved: a.admin_reserved,
        },
        usage.get(a.user_email),
        at,
        opts.unusedDays * DAY_MS,
        providerUsage.get(a.user_email),
      );
      if (reason) {
        due[reason].push({
          id: Number(a.id),
          userEmail: a.user_email,
          subscriptionId: a.subscription_id,
        });
      }
    }
    // Defect class 1: mass inactivity is more likely an outage than a fact; above the ceiling nothing is reclaimed.
    const ceiling = Math.max(
      1,
      Math.ceil((opts.reclaimMaxShare ?? 0.25) * active.length),
    );
    let reclaimAborted: { due: number; ceiling: number } | undefined;
    if (due.UNUSED.length > ceiling) {
      reclaimAborted = { due: due.UNUSED.length, ceiling };
      due.UNUSED = [];
    }
    let failed = 0;
    let shadowSkipped = 0;
    const removed = { EXPIRED: 0, UNUSED: 0 };
    for (const reason of ['EXPIRED', 'UNUSED'] as const) {
      if (due[reason].length === 0) continue;
      const r = await opts.removal.remove(
        due[reason],
        reason,
        PURGE_ACTOR,
        'JOB',
      );
      removed[reason] = r.removed.length;
      failed += r.failed.length;
      shadowSkipped += r.shadowSkipped.length;
    }
    if (removed.EXPIRED + removed.UNUSED > 0) opts.onSeatsFreed?.();
    return {
      expired: removed.EXPIRED,
      unused: removed.UNUSED,
      failed,
      // What the purge would have removed: the number to compare with the tool that still owns the removals.
      ...(opts.shadowMode ? { shadowSkipped } : {}),
      ...(reclaimAborted ? { reclaimAborted } : {}),
    };
  };
}
