/**
 * Outbound call telemetry in `api_calls` (spec §6.3, SUITE.md §5: target, operation, origin, duration, outcome; 10-day
 * retention by the housekeeping job). No e-mail, no payload is recorded. A failed insert is logged, never thrown.
 */
import type { LoggerService } from '@backstage/backend-plugin-api';
import { Knex } from 'knex';
import {
  CallOrigin,
  CallOutcome,
  ProcurementCall,
  ProcurementClient,
  ProcurementError,
} from './client';

export type ApiCallRecorder = ((call: ProcurementCall) => void) & {
  /** Waits for the pending inserts (tests, shutdown). */
  flush(): Promise<void>;
};

export function createApiCallRecorder(
  knex: Knex,
  logger: LoggerService,
): ApiCallRecorder {
  const pending = new Set<Promise<void>>();
  const record = ((call: ProcurementCall) => {
    const p: Promise<void> = knex('api_calls')
      .insert({
        target: call.target,
        operation: call.operation,
        origin: call.origin,
        duration_ms: Math.max(0, Math.round(call.durationMs)),
        outcome: call.outcome,
      })
      .then(
        () => undefined,
        e =>
          logger.warn(
            `api_calls telemetry not recorded: ${
              e instanceof Error ? e.message : String(e)
            }`,
          ),
      )
      .finally(() => pending.delete(p));
    pending.add(p);
  }) as ApiCallRecorder;
  record.flush = async () => {
    await Promise.all([...pending]);
  };
  return record;
}

/** Wraps a client (the simulator) so that each call is reported once, as the live client does through `onCall`. */
export function instrumentProcurement(
  client: ProcurementClient,
  onCall: (call: ProcurementCall) => void,
): ProcurementClient {
  const wrap =
    <A extends unknown[], R>(
      operation: string,
      fn: (...args: A) => Promise<R>,
      origin: (...args: A) => CallOrigin,
    ) =>
    async (...args: A): Promise<R> => {
      const started = Date.now();
      let outcome: CallOutcome = 'OK';
      try {
        return await fn(...args);
      } catch (e) {
        outcome = e instanceof ProcurementError ? e.outcome : 'NETWORK';
        throw e;
      } finally {
        onCall({
          target: 'GOOGLE_PROCUREMENT',
          operation,
          origin: origin(...args),
          durationMs: Date.now() - started,
          outcome,
        });
      }
    };
  return {
    listOrders: wrap(
      'orders.list',
      o => client.listOrders(o),
      o => o,
    ),
    getLicensePool: wrap(
      'orders.getLicensePool',
      (order: string, o: CallOrigin) => client.getLicensePool(order, o),
      (_order, o) => o,
    ),
    assign: wrap(
      'licensePool.assign',
      (order: string, emails: string[], o: CallOrigin) =>
        client.assign(order, emails, o),
      (_order, _emails, o) => o,
    ),
    unassign: wrap(
      'licensePool.unassign',
      (order: string, emails: string[], o: CallOrigin) =>
        client.unassign(order, emails, o),
      (_order, _emails, o) => o,
    ),
    enumerateLicensedUsers: wrap(
      'licensePool.enumerateLicensedUsers',
      (order: string, o: CallOrigin) => client.enumerateLicensedUsers(order, o),
      (_order, o) => o,
    ),
  };
}
