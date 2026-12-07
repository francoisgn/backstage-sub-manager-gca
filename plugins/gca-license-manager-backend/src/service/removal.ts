/**
 * Removal of licenses (Google unassign, credentials revocation, end of the database record), shared by the purge,
 * the admin removals and the directory recheck.
 *
 * Behavioural oracle (ADR 0003): internal/service/admin.go:346-418 at 1cb8855. Google is removed first, by order and
 * in chunks of 100; only the licenses Google released are ended in the database, so a refused or shadow-skipped
 * removal leaves the license active and the next run tries again. The credentials revocation is best effort.
 */
import type { LoggerService } from '@backstage/backend-plugin-api';
import type { EndReason } from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import type { GcaCredentialsProvider } from '@gcp-backstage/backstage-plugin-gca-license-manager-node';
import { AuditLog } from '@gcp-backstage/backstage-plugin-gcp-core-node';
import { Knex } from 'knex';
import type { CallOrigin, ProcurementClient } from '../procurement/client';
import { lockPool } from './pool';
import { auditIn, guardedShadowWrite } from './writes';

// oracle: internal/service/admin.go:21
export const UNASSIGN_CHUNK = 100;

export interface RemovableLicense {
  id: number;
  userEmail: string;
  subscriptionId: string;
}

export interface RemovalResult {
  removed: RemovableLicense[];
  failed: Array<{ license: RemovableLicense; error: string }>;
  shadowSkipped: RemovableLicense[];
}

export class LicenseRemoval {
  private readonly now: () => Date;

  constructor(
    private readonly options: {
      knex: Knex;
      procurement: ProcurementClient;
      credentials: GcaCredentialsProvider;
      audit: AuditLog;
      logger: LoggerService;
      shadowMode: boolean;
      now?: () => Date;
    },
  ) {
    this.now = options.now ?? (() => new Date());
  }

  /** Whether removals are only audited (shadow mode): the purge reports from it, it has no setting of its own. */
  get shadowMode(): boolean {
    return this.options.shadowMode;
  }

  async remove(
    licenses: RemovableLicense[],
    reason: EndReason,
    actor: string,
    origin: CallOrigin,
  ): Promise<RemovalResult> {
    const { procurement, logger, audit, shadowMode, knex } = this.options;
    const result: RemovalResult = {
      removed: [],
      failed: [],
      shadowSkipped: [],
    };
    const bySubscription = new Map<string, RemovableLicense[]>();
    for (const l of licenses) {
      const list = bySubscription.get(l.subscriptionId) ?? [];
      list.push(l);
      bySubscription.set(l.subscriptionId, list);
    }
    for (const [subscription, list] of bySubscription) {
      for (let i = 0; i < list.length; i += UNASSIGN_CHUNK) {
        const chunk = list.slice(i, i + UNASSIGN_CHUNK);
        const emails = chunk.map(l => l.userEmail);
        try {
          const r = await guardedShadowWrite({
            shadowMode,
            logger,
            audit,
            action: 'license.unassign',
            target: subscription,
            actor,
            reason,
            details: { users: emails.length },
            write: () => procurement.unassign(subscription, emails, origin),
          });
          if (r.executed) result.removed.push(...chunk);
          else result.shadowSkipped.push(...chunk);
        } catch (e) {
          const error = e instanceof Error ? e.message : String(e);
          logger.warn(
            `license removal refused by Google for ${chunk.length} user(s): ${error}`,
          );
          for (const license of chunk) result.failed.push({ license, error });
        }
      }
    }
    for (const l of result.removed) {
      await this.revoke(l.userEmail, actor);
    }
    if (result.removed.length > 0) {
      const endedAt = this.now();
      // The end of the assignments and their audit rows commit together (defect class 2).
      await knex.transaction(async trx => {
        await lockPool(trx);
        await trx('license_assignments')
          .whereIn(
            'id',
            result.removed.map(l => l.id),
          )
          .whereNull('ended_at')
          .update({ ended_at: endedAt, end_reason: reason, ended_by: actor });
        const trxAudit = auditIn(trx);
        for (const l of result.removed) {
          await trxAudit.append({
            actor,
            action: 'license.remove',
            target: l.userEmail,
            reason,
            dryRun: false,
            details: { assignmentId: l.id, subscription: l.subscriptionId },
          });
        }
      });
    }
    return result;
  }

  /** Best effort: a failure is logged (and visible in the credentials provider's telemetry), never fatal. */
  private async revoke(email: string, actor: string) {
    const { credentials, logger, audit, shadowMode } = this.options;
    try {
      await guardedShadowWrite({
        shadowMode,
        logger,
        audit,
        action: 'credentials.revoke',
        target: email,
        actor,
        write: () => credentials.revokeAccess(email),
      });
    } catch (e) {
      logger.warn(
        `credentials revocation failed for a removed license: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }
}
