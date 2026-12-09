/**
 * The one lock of the license pool (coordinator defect class 3): every transaction that changes a seat or a request
 * status takes the PostgreSQL transaction-level advisory lock `gca-license-manager:pool`
 * (`pg_advisory_xact_lock(int, int)`, https://www.postgresql.org/docs/16/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS),
 * the same key as gcp-core `withAdvisoryLock` (`advisoryLockKeys`). It is released at commit or rollback. A waiter
 * gives up after `lock_timeout` (https://www.postgresql.org/docs/16/runtime-config-client.html#GUC-LOCK-TIMEOUT).
 */
import { advisoryLockKeys } from '@gcp-backstage/backstage-plugin-gcp-core-node';
import type { Knex } from 'knex';

export const POOL_LOCK = 'gca-license-manager:pool';
/** Default wait for the lock before the caller's own fallback (buffer, 409). */
export const POOL_LOCK_WAIT_MS = 10_000;

/** Thrown when the lock stays busy past the wait; retryable (the request is buffered). */
export class PoolLockTimeoutError extends Error {
  constructor() {
    super('the license pool lock stays busy');
    this.name = 'TimeoutError';
  }
}

export async function lockPool(
  trx: Knex.Transaction,
  waitMs: number = POOL_LOCK_WAIT_MS,
): Promise<void> {
  const [k1, k2] = advisoryLockKeys(POOL_LOCK);
  await trx.raw(`set local lock_timeout = ${Math.max(1, Math.floor(waitMs))}`);
  try {
    await trx.raw('select pg_advisory_xact_lock(?, ?)', [k1, k2]);
  } catch (e) {
    // 55P03 lock_not_available (https://www.postgresql.org/docs/16/errcodes-appendix.html)
    if ((e as { code?: string }).code === '55P03')
      throw new PoolLockTimeoutError();
    throw e;
  }
}

/** Runs `fn` in a transaction that holds the pool lock. */
export function inPool<T>(
  knex: Knex,
  fn: (trx: Knex.Transaction) => Promise<T>,
  waitMs?: number,
): Promise<T> {
  return knex.transaction(async trx => {
    await lockPool(trx, waitMs);
    return fn(trx);
  });
}
