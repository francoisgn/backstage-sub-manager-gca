/**
 * Job `queue` (spec §4.6, issue #22): serves the waiting list in the order of the queue engine while seats are free.
 * Shadow mode serves nobody (serving writes to Google): the list is kept as it is.
 * oracle: internal/service/jobs.go:17-67 at 1cb8855 (ProcessQueue, batch of 50).
 */
import { sortQueue } from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import { Knex } from 'knex';
import type { FulfilmentService } from '../service/fulfilment';
import { RequestClaimError } from '../service/fulfilment';
import type { RequestService } from '../service/requests';
import type { JobFn } from './runner';

export const QUEUE_BATCH = 50;

export function createQueueJob(opts: {
  knex: Knex;
  fulfilment: Pick<FulfilmentService, 'submit'>;
  requests: Pick<RequestService, 'afterFulfilment'>;
  shadowMode: boolean;
}): JobFn {
  return async () => {
    const { knex } = opts;
    const waiting = async () =>
      knex('queue_entries')
        .where({ status: 'WAITING' })
        .select('id', 'request_id', 'user_email', 'priority', 'enqueued_at');
    if (opts.shadowMode) {
      return { served: 0, waiting: (await waiting()).length, shadowKept: true };
    }
    let served = 0;
    let buffered = 0;
    let failed = 0;
    let cancelled = 0;
    for (let i = 0; i < QUEUE_BATCH; i++) {
      const rows = await waiting();
      const [head] = sortQueue(
        rows.map(r => ({
          id: Number(r.id),
          requestId: Number(r.request_id),
          userEmail: r.user_email,
          priority: r.priority,
          enqueuedAt: new Date(r.enqueued_at),
        })),
      );
      if (!head) break;
      const req = await knex('license_requests')
        .where({ id: head.requestId })
        .first('status');
      if (req?.status !== 'QUEUED') {
        // Inconsistent entry (request closed meanwhile): dropped (oracle: jobs.go:42-48).
        await knex('queue_entries')
          .where({ id: head.id, status: 'WAITING' })
          .update({ status: 'CANCELLED', left_at: new Date() });
        cancelled++;
        continue;
      }
      let res;
      try {
        res = await opts.fulfilment.submit(head.requestId, {
          priority: head.priority,
        });
      } catch (e) {
        // Being processed by another worker: the next run serves it.
        if (e instanceof RequestClaimError) break;
        throw e;
      }
      if (res.outcome === 'QUEUED') {
        // No seat left: stop here, the order is kept (oracle: jobs.go:54-56).
        return { served, buffered, failed, cancelled, waiting: rows.length };
      }
      await opts.requests.afterFulfilment(head.userEmail, res, {});
      if (res.outcome === 'ASSIGNED') served++;
      else if (res.outcome === 'BUFFERED') buffered++;
      else failed++;
    }
    return { served, buffered, failed, cancelled };
  };
}
