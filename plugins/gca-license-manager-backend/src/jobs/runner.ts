/**
 * Jobs framework (spec §7.4, issue #19): every run takes a PostgreSQL advisory lock dedicated to its job, so a job
 * never runs twice at once across replicas or with a *Run now*, and every run leaves a `job_runs` row.
 *
 * Behavioural oracle (ADR 0003): internal/jobs/jobs.go:83-124 at 1cb8855. Departure: a run that finds the lock busy
 * is recorded `SKIPPED_LOCKED` (the oracle only logs it), so the Scheduled jobs panel shows it.
 */
import type { LoggerService } from '@backstage/backend-plugin-api';
import { withAdvisoryLock } from '@belayline/backstage-plugin-gcp-core-node';
import { Knex } from 'knex';

export type JobTrigger = 'SCHEDULER' | 'MANUAL';
export type JobStatus = 'OK' | 'FAILED' | 'SKIPPED_LOCKED';
export type JobSummary = Record<string, unknown>;

export interface JobContext {
  trigger: JobTrigger;
  actor?: string;
  logger: LoggerService;
}

export type JobFn = (ctx: JobContext) => Promise<JobSummary>;

export interface JobRunResult {
  job: string;
  runId: number;
  status: JobStatus;
  summary?: JobSummary;
  error?: string;
}

const MAX_ERROR_LENGTH = 1000;

export function jobLockName(job: string): string {
  return `gca-license-manager:job:${job}`;
}

export class JobRunner {
  private readonly jobs = new Map<string, JobFn>();
  private readonly knex: Knex;
  private readonly logger: LoggerService;

  constructor(opts: { knex: Knex; logger: LoggerService }) {
    this.knex = opts.knex;
    this.logger = opts.logger;
  }

  register(name: string, fn: JobFn): void {
    if (this.jobs.has(name)) {
      throw new Error(`job ${name} is already registered`);
    }
    this.jobs.set(name, fn);
  }

  names(): string[] {
    return [...this.jobs.keys()];
  }

  has(name: string): boolean {
    return this.jobs.has(name);
  }

  async run(
    name: string,
    opts: { trigger: JobTrigger; actor?: string },
  ): Promise<JobRunResult> {
    const fn = this.jobs.get(name);
    if (!fn) throw new Error(`unknown job ${name}`);
    const base = {
      job_name: name,
      trigger: opts.trigger,
      actor: opts.actor ?? null,
    };
    const lock = await withAdvisoryLock(
      this.knex,
      jobLockName(name),
      async () => {
        const [row] = await this.knex('job_runs')
          .insert({ ...base, status: 'RUNNING' })
          .returning('id');
        const runId = Number(row.id);
        const started = Date.now();
        let result: JobRunResult;
        try {
          const summary = await fn({
            trigger: opts.trigger,
            actor: opts.actor,
            logger: this.logger.child({ job: name }),
          });
          result = { job: name, runId, status: 'OK', summary };
        } catch (e) {
          const error = (e instanceof Error ? e.message : String(e)).slice(
            0,
            MAX_ERROR_LENGTH,
          );
          result = { job: name, runId, status: 'FAILED', error };
        }
        await this.knex('job_runs')
          .where({ id: runId })
          .update({
            status: result.status,
            finished_at: this.knex.fn.now(),
            summary_json: result.summary
              ? JSON.stringify(result.summary)
              : null,
            error: result.error ?? null,
          });
        this.logger.info(
          `job ${name} ${result.status} (${opts.trigger}, ${
            Date.now() - started
          } ms)`,
        );
        return result;
      },
    );
    if (lock.acquired) return lock.result;
    const [row] = await this.knex('job_runs')
      .insert({
        ...base,
        status: 'SKIPPED_LOCKED',
        finished_at: this.knex.fn.now(),
      })
      .returning('id');
    this.logger.info(`job ${name} skipped: already running`);
    return { job: name, runId: Number(row.id), status: 'SKIPPED_LOCKED' };
  }
}
