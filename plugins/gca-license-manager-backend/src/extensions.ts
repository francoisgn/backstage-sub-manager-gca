import type {
  GcaApprovalHook,
  GcaCredentialsProvider,
  GcaDirectoryProvider,
  GcaEligibilityRule,
  GcaExternalGrantsSource,
  GcaNotificationProvider,
  GcaUsageProvider,
} from '@gcp-backstage/backstage-plugin-gca-license-manager-node';

/** What the adopter's modules registered through the extension points (spec §8). */
export class GcaExtensions {
  directory?: GcaDirectoryProvider;
  credentials?: GcaCredentialsProvider;
  usage?: GcaUsageProvider;
  notifications?: GcaNotificationProvider;
  externalGrants?: GcaExternalGrantsSource;
  readonly rules: GcaEligibilityRule[] = [];
  readonly hooks: GcaApprovalHook[] = [];

  /** Sets a single-valued provider; a second module for the same slot is a configuration error. */
  set<
    K extends
      | 'directory'
      | 'credentials'
      | 'usage'
      | 'notifications'
      | 'externalGrants',
  >(slot: K, label: string, value: NonNullable<GcaExtensions[K]>): void {
    const current = this[slot] as { id: string } | undefined;
    if (current) {
      throw new Error(
        `gca-license-manager: the ${label} is already set by '${
          current.id
        }'; '${(value as { id: string }).id}' cannot replace it`,
      );
    }
    (this as Record<K, unknown>)[slot] = value;
  }

  /** The custom eligibility rules in evaluation order (ascending `order`, then id). */
  orderedRules(): GcaEligibilityRule[] {
    return [...this.rules].sort(
      (a, b) => a.order - b.order || a.id.localeCompare(b.id),
    );
  }
}
