/**
 * Notification engine (spec §8.5, issue #25): renders the templates of `-common`, sends through the adopter's provider
 * (extension point) or gcp-core's, and journals every attempt in `notifications` (SENT, FAILED, DISABLED,
 * SHADOW_SKIPPED). A delivery failure never rolls back the business action (oracle: internal/service/notify.go:132-167
 * at 1cb8855). In shadow mode nothing is sent (spec §7.4: no outbound e-mail) and the journal says so.
 */
import type { LoggerService } from '@backstage/backend-plugin-api';
import {
  GcaEvent,
  NotificationVars,
  renderNotification,
} from '@belayline/backstage-plugin-gca-license-manager-common';
import type { GcaNotificationProvider } from '@belayline/backstage-plugin-gca-license-manager-node';
import type { NotificationProvider } from '@belayline/backstage-plugin-gcp-core-node';
import { Knex } from 'knex';

export type NotificationStatus =
  | 'SENT'
  | 'FAILED'
  | 'DISABLED'
  | 'SHADOW_SKIPPED';

/** One send function for both provider shapes: resolves `undefined` when sent, else the error message. */
export type SendFn = (msg: {
  event: GcaEvent;
  to: string;
  subject: string;
  text: string;
}) => Promise<string | undefined>;

export function sendThroughExtension(p: GcaNotificationProvider): SendFn {
  return async m => {
    try {
      await p.send({
        event: m.event,
        to: [m.to],
        subject: m.subject,
        text: m.text,
      });
      return undefined;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
}

export function sendThroughGcpCore(p: NotificationProvider): SendFn {
  return async m => {
    try {
      const r = await p.send({
        to: [m.to],
        subject: m.subject,
        text: m.text,
        topic: `gca.${m.event}`,
      });
      return r.status === 'failed' ? r.error ?? 'delivery failed' : undefined;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
}

const MAX_ERROR = 500;

export class Notifier {
  constructor(
    private readonly options: {
      knex: Knex;
      send: SendFn;
      logger: LoggerService;
      shadowMode: boolean;
      events: Record<GcaEvent, boolean>;
      links: { userGuide: string };
      /** Clock of the journal rows (the purge reads them back to send each reminder once). */
      now?: () => Date;
    },
  ) {}

  async notify(
    event: GcaEvent,
    vars: NotificationVars,
    requestId?: number,
  ): Promise<NotificationStatus> {
    const { knex, logger } = this.options;
    const { subject, text } = renderNotification(
      event,
      vars,
      this.options.links,
    );
    let status: NotificationStatus;
    let error: string | undefined;
    if (!this.options.events[event]) status = 'DISABLED';
    else if (this.options.shadowMode) status = 'SHADOW_SKIPPED';
    else {
      error = await this.options.send({ event, to: vars.email, subject, text });
      status = error === undefined ? 'SENT' : 'FAILED';
      if (error !== undefined)
        logger.warn(
          `notification ${event} not delivered: ${error.slice(0, MAX_ERROR)}`,
        );
    }
    try {
      await knex('notifications').insert({
        ...(this.options.now ? { created_at: this.options.now() } : {}),
        event_type: event,
        recipient: vars.email,
        subject,
        body_text: status === 'DISABLED' ? '' : text,
        status,
        error: error?.slice(0, MAX_ERROR) ?? null,
        request_id: requestId ?? null,
      });
    } catch (e) {
      logger.error(
        `notification journal not written: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
    return status;
  }
}
