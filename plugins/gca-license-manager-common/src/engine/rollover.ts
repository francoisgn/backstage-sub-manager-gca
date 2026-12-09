/**
 * Subscription rollover: which licenses keep a seat when the current order is replaced by a smaller one.
 *
 * Behavioural oracle (ADR 0003) at 1cb8855: internal/service/subscription.go:153-320 (migrate,
 * adminReservedBefore, requeueAfterRollover).
 */
import { PRIORITY_ADMIN_RESERVATION, PRIORITY_ROLLOVER } from './domain';

export interface RolloverLicense {
  id: number;
  userEmail: string;
  assignedAt: Date;
  lastUsageAt?: Date | null;
  adminReserved: boolean;
  adminReservedAt?: Date | null;
}

function reservedBefore(a: RolloverLicense, b: RolloverLicense): number {
  const at = (x: RolloverLicense) =>
    (x.adminReservedAt ?? x.assignedAt).getTime();
  return (
    at(a) - at(b) ||
    a.assignedAt.getTime() - b.assignedAt.getTime() ||
    a.id - b.id
  );
}

/**
 * Keep order: admin reservations first (oldest reservation first), then used licenses by most recent usage (the
 * freshest of the stored usage and Google's usage on the old pool), then never-used licenses, newest first.
 */
export function rolloverOrder<T extends RolloverLicense>(
  licenses: readonly T[],
  googleUsage: ReadonlyMap<string, Date>,
): T[] {
  const usage = (l: RolloverLicense) => {
    const g = googleUsage.get(l.userEmail)?.getTime() ?? 0;
    const s = l.lastUsageAt?.getTime() ?? 0;
    return Math.max(g, s);
  };
  return [...licenses].sort((a, b) => {
    if (a.adminReserved !== b.adminReserved) return a.adminReserved ? -1 : 1;
    if (a.adminReserved) return reservedBefore(a, b);
    const ua = usage(a);
    const ub = usage(b);
    if ((ua === 0) !== (ub === 0)) return ua === 0 ? 1 : -1;
    if (ua !== ub) return ub - ua;
    return b.assignedAt.getTime() - a.assignedAt.getTime();
  });
}

export interface RolloverPlan<T extends RolloverLicense> {
  /** Records moved to the new order without a Google call (already in the new pool, or shadow mode). */
  keep: T[];
  /** To assign in the new pool, then move. */
  toAssign: T[];
  /** Ended (SUBSCRIPTION_ENDED) and queued with this priority. */
  requeue: Array<{ license: T; priority: number }>;
  /** Users of admin reservations requeued because reservations alone exceed the pool (audit detail). */
  requeuedAdminReserved: string[];
  /** Shadow mode: users the other tool still has to move (audit `shadow_skip`). */
  shadowPending: string[];
}

/**
 * Users already in the new pool keep their place; the others take the available seats in keep order; the overflow
 * is requeued with priority 10, or 15 for an admin reservation. In shadow mode every record moves with its dates and
 * nobody is assigned or requeued.
 */
export function planRollover<T extends RolloverLicense>(
  licenses: readonly T[],
  googleUsage: ReadonlyMap<string, Date>,
  newPool: { available: number; alreadyInNewPool: ReadonlySet<string> },
  shadowMode: boolean,
): RolloverPlan<T> {
  let available = newPool.available;
  const keep: T[] = [];
  const toAssign: T[] = [];
  const overflow: T[] = [];
  for (const l of rolloverOrder(licenses, googleUsage)) {
    if (newPool.alreadyInNewPool.has(l.userEmail)) keep.push(l);
    else if (available > 0) {
      toAssign.push(l);
      available--;
    } else overflow.push(l);
  }
  if (shadowMode && toAssign.length + overflow.length > 0) {
    const pending = [...toAssign, ...overflow];
    return {
      keep: [...keep, ...pending],
      toAssign: [],
      requeue: [],
      requeuedAdminReserved: [],
      shadowPending: pending.map(l => l.userEmail),
    };
  }
  return {
    keep,
    toAssign,
    requeue: overflow.map(license => ({
      license,
      priority: license.adminReserved
        ? PRIORITY_ADMIN_RESERVATION
        : PRIORITY_ROLLOVER,
    })),
    requeuedAdminReserved: overflow
      .filter(l => l.adminReserved)
      .map(l => l.userEmail),
    shadowPending: [],
  };
}
