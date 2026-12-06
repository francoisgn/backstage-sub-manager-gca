export interface Config {
  /**
   * Configuration of the GCA license manager (docs/spec §10, templates/app-config.example.yaml). Read and validated
   * at start by `readGcaConfig` (-common): a wrong value is logged by its key and replaced by its default; a
   * placeholder link in production stops the start.
   */
  gcaLicenseManager?: {
    /**
     * Shadow mode (SUITE.md §5): every external write (license assign / unassign, group add / remove, e-mail) is
     * logged and audited as `shadow_skip` instead of being sent. Absent = true (fail safe); `true` or `false` only (also as strings), anything else stops the start.
     * @visibility backend
     */
    shadowMode?: boolean;
    /** @visibility backend */
    gcp?: {
      mode?: 'live' | 'simulated';
      billingAccountId?: string;
      quotaProject?: string;
      offerServices?: string[];
      orderMatchPattern?: string;
      orderIds?: string[];
      unitPricePerSeatMonthly?: number;
      currency?: string;
    };
    /** @visibility backend */
    policy?: {
      durations?: Array<{ code: string; label: string; days: number }>;
      defaultDuration?: string;
      renewalWindowDays?: number;
      unusedDays?: number;
      idleWarningDays?: number;
      expiryReminderDays?: number[];
      escalationTimeoutDays?: number;
      bufferMaxAttempts?: number;
      accounts?: { externalEmailSuffix?: string };
      eligibility?: {
        codeLabel?: string;
        codePattern?: string;
        allowedAccountStatuses?: string[];
        allowedBusinessUnits?: string[];
        requireTrainingAttestation?: boolean;
      };
      directoryRecheck?: {
        enabled?: boolean;
        maxPerRun?: number;
        concurrency?: number;
        autoRevokeLeavers?: boolean;
      };
      questions?: Array<{
        id: string;
        label: string;
        type: 'select' | 'text' | 'textarea';
        required?: boolean;
        options?: string[];
        minLength?: number;
        maxLength?: number;
      }>;
    };
    /**
     * Scheduled jobs (spec §7.4). Each job is enabled by default on its built-in schedule; `cron` (5 or 6 fields)
     * replaces that schedule.
     */
    jobs?: {
      [name in
        | 'buffer-retry'
        | 'queue'
        | 'subscription-refresh'
        | 'purge'
        | 'directory-recheck'
        | 'housekeeping']?: { enabled?: boolean; cron?: string };
    };
    /** Days kept by the housekeeping job (defaults 10, 30, 90). */
    retention?: {
      apiCallsDays?: number;
      jobRunsDays?: number;
      notificationsDays?: number;
    };
    /** Absolute https URLs; empty = hidden. @visibility backend */
    links?: {
      userGuide?: string;
      adminGuide?: string;
      training?: string;
      ideSetupGuide?: string;
      usagePolicy?: string;
      help?: string;
      support?: string;
    };
  };
}
