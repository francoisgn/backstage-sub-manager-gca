/**
 * Registers the jobs with the Backstage scheduler (spec §7.4). `scope: 'global'` lets the scheduler pick one replica;
 * the per-job advisory lock of `JobRunner` still guards a *Run now* or an overlap.
 */
import type {
  SchedulerService,
  SchedulerServiceTaskScheduleDefinition,
} from '@backstage/backend-plugin-api';
import type {
  GcaConfig,
  GcaJobName,
} from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import type { JobRunner } from './runner';

type Schedule = Pick<
  SchedulerServiceTaskScheduleDefinition,
  'frequency' | 'timeout' | 'initialDelay'
>;

/** Defaults of spec §7.4 (`docs/spec/gca-license-manager-spec.md`, table "Scheduled Jobs"). */
export const DEFAULT_JOB_SCHEDULES: Record<GcaJobName, Schedule> = {
  'buffer-retry': { frequency: { minutes: 7 }, timeout: { minutes: 6 } },
  // "Every 7 min (offset)": 3 minutes after the buffer retry.
  queue: {
    frequency: { minutes: 7 },
    timeout: { minutes: 6 },
    initialDelay: { minutes: 3 },
  },
  'subscription-refresh': {
    frequency: { hours: 3 },
    timeout: { minutes: 30 },
  },
  purge: { frequency: { hours: 1 }, timeout: { minutes: 30 } },
  'directory-recheck': {
    frequency: { cron: '0 2 * * *' },
    timeout: { hours: 2 },
  },
  housekeeping: { frequency: { cron: '30 3 * * *' }, timeout: { minutes: 30 } },
};

export function jobTaskId(job: string): string {
  return `gca-license-manager:${job}`;
}

export async function scheduleJobs(opts: {
  scheduler: SchedulerService;
  runner: Pick<JobRunner, 'names' | 'run'>;
  jobs: GcaConfig['jobs'];
}): Promise<void> {
  for (const name of opts.runner.names()) {
    const job = name as GcaJobName;
    const settings = opts.jobs[job];
    const defaults = DEFAULT_JOB_SCHEDULES[job];
    if (!settings || !defaults || !settings.enabled) continue;
    await opts.scheduler.scheduleTask({
      id: jobTaskId(job),
      scope: 'global',
      ...defaults,
      ...(settings.cron ? { frequency: { cron: settings.cron } } : {}),
      fn: async () => {
        await opts.runner.run(job, { trigger: 'SCHEDULER' });
      },
    });
  }
}
