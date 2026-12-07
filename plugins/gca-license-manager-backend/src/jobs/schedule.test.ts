import { mockServices } from '@backstage/backend-test-utils';
import { readGcaConfig } from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import { DEFAULT_JOB_SCHEDULES, scheduleJobs } from './schedule';
import type { JobRunner } from './runner';

function fakeRunner(names: string[]) {
  return {
    names: () => names,
    run: jest.fn(async (job: string) => ({ job, runId: 1, status: 'OK' })),
  } as unknown as JobRunner & { run: jest.Mock };
}

describe('scheduleJobs', () => {
  it('schedules each registered job on its default schedule of spec §7.4', async () => {
    const scheduler = mockServices.scheduler.mock();
    const runner = fakeRunner(['purge', 'buffer-retry']);
    const { config } = readGcaConfig(undefined, { production: false });
    await scheduleJobs({ scheduler, runner, jobs: config.jobs });
    expect(scheduler.scheduleTask).toHaveBeenCalledTimes(2);
    expect(scheduler.scheduleTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'gca-license-manager:purge',
        frequency: { hours: 1 },
        scope: 'global',
      }),
    );
    expect(scheduler.scheduleTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'gca-license-manager:buffer-retry',
        frequency: { minutes: 7 },
      }),
    );
  });

  it('applies a cron override and leaves a disabled job unscheduled', async () => {
    const scheduler = mockServices.scheduler.mock();
    const runner = fakeRunner(['purge', 'housekeeping']);
    const { config } = readGcaConfig(
      {
        jobs: {
          purge: { cron: '15 * * * *' },
          housekeeping: { enabled: false },
        },
      },
      { production: false },
    );
    await scheduleJobs({ scheduler, runner, jobs: config.jobs });
    expect(scheduler.scheduleTask).toHaveBeenCalledTimes(1);
    expect(scheduler.scheduleTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'gca-license-manager:purge',
        frequency: { cron: '15 * * * *' },
      }),
    );
  });

  it('runs the job through the runner with the SCHEDULER trigger', async () => {
    const scheduler = mockServices.scheduler.mock();
    const runner = fakeRunner(['queue']);
    const { config } = readGcaConfig(undefined, { production: false });
    await scheduleJobs({ scheduler, runner, jobs: config.jobs });
    const task = scheduler.scheduleTask.mock.calls[0][0];
    await task.fn(new AbortController().signal);
    expect(runner.run).toHaveBeenCalledWith('queue', {
      trigger: 'SCHEDULER',
    });
  });

  it('offsets the queue from the buffer retry, both every 7 minutes', () => {
    expect(DEFAULT_JOB_SCHEDULES.queue.frequency).toEqual({ minutes: 7 });
    expect(DEFAULT_JOB_SCHEDULES.queue.initialDelay).toEqual({ minutes: 3 });
  });
});
