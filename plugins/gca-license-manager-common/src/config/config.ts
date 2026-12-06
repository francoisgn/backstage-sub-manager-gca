/**
 * Reader of the `gcaLicenseManager` configuration (spec §10, templates/app-config.example.yaml).
 *
 * A wrong value is reported by its key, never by its value, and replaced by its default so that the rest of the
 * plugin still starts; a placeholder link in production is fatal (SUITE.md §5). Link rules ported from the oracle
 * (ADR 0003): internal/policy/policy.go:100-134 at 1cb8855.
 */
import { z } from 'zod';

const ROOT = 'gcaLicenseManager';
const PLACEHOLDER_DOMAINS = ['example.com', 'example.org', 'example.net'];

export const LINK_KEYS = [
  'userGuide',
  'adminGuide',
  'training',
  'ideSetupGuide',
  'usagePolicy',
  'help',
  'support',
] as const;
export type LinkKey = (typeof LINK_KEYS)[number];

/** Checks one link: empty (hidden) or an absolute https URL, outside the placeholder domains in production. */
export function validateLink(
  key: string,
  raw: string,
  opts: { production: boolean },
): { value: string; issue?: string } {
  const value = raw.trim();
  if (value === '') return { value };
  const path = `${ROOT}.links.${key}`;
  let url: URL | undefined;
  try {
    url = /^https:\/\/[^/?#]/i.test(value) ? new URL(value) : undefined;
  } catch {
    url = undefined;
  }
  const host = url?.hostname.toLowerCase().replace(/\.$/, '') ?? '';
  if (!url || url.protocol !== 'https:' || host === '') {
    return { value: '', issue: `${path}: not an absolute https URL` };
  }
  const placeholder = PLACEHOLDER_DOMAINS.find(
    d => host === d || host.endsWith(`.${d}`),
  );
  if (placeholder && opts.production) {
    return {
      value: '',
      issue: `${path}: points to the placeholder domain ${placeholder}; set the real URL or leave the link empty`,
    };
  }
  return { value };
}

const regex = z.string().refine(
  s => {
    try {
      return RegExp(s) instanceof RegExp;
    } catch {
      return false;
    }
  },
  { message: 'not a valid regular expression' },
);
const days = z.number().int().nonnegative();

const durationSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  days: z.number().int().positive(),
});
const questionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(['select', 'text', 'textarea']),
  required: z.boolean().default(false),
  options: z.array(z.string()).optional(),
  minLength: z.number().int().nonnegative().optional(),
  maxLength: z.number().int().positive().optional(),
});

/** Every key with its default (absent key = default; backward compatible). */
/** The scheduled jobs of spec §7.4; their default schedules live in the backend. */
export const GCA_JOB_NAMES = [
  'buffer-retry',
  'queue',
  'subscription-refresh',
  'purge',
  'directory-recheck',
  'housekeeping',
] as const;
export type GcaJobName = (typeof GCA_JOB_NAMES)[number];

// A crontab line of 5 fields (6 with seconds), as the Backstage scheduler takes it.
const jobSchema = z
  .object({
    enabled: z.boolean().default(true),
    cron: z
      .string()
      .regex(/^\S+(\s+\S+){4,5}$/, 'not a cron expression of 5 or 6 fields')
      .optional(),
  })
  .prefault({});

const schema = z.object({
  shadowMode: z.boolean().default(false),
  gcp: z
    .object({
      mode: z.enum(['live', 'simulated']).default('simulated'),
      billingAccountId: z.string().default(''),
      quotaProject: z.string().default(''),
      offerServices: z.array(z.string().min(1)).default([]),
      orderMatchPattern: regex.default('gemini.*code.*assist'),
      orderIds: z.array(z.string().min(1)).default([]),
      unitPricePerSeatMonthly: z.number().nonnegative().default(0),
      currency: z.string().default('USD'),
    })
    .prefault({}),
  policy: z
    .object({
      durations: z
        .array(durationSchema)
        .min(1)
        .default([
          { code: '7d', label: '7 days', days: 7 },
          { code: '1M', label: '1 month', days: 30 },
          { code: '3M', label: '3 months', days: 90 },
          { code: '6M', label: '6 months', days: 180 },
          { code: '1Y', label: '1 year', days: 365 },
        ]),
      defaultDuration: z.string().default('3M'),
      renewalWindowDays: days.default(30),
      unusedDays: z.number().int().positive().default(7),
      idleWarningDays: days.default(5),
      expiryReminderDays: z.array(days).default([30, 7]),
      escalationTimeoutDays: days.default(15),
      bufferMaxAttempts: z.number().int().positive().default(30),
      accounts: z
        .object({ externalEmailSuffix: z.string().default('') })
        .prefault({}),
      eligibility: z
        .object({
          codeLabel: z.string().default('Eligibility code'),
          codePattern: regex.optional(),
          allowedAccountStatuses: z.array(z.string()).default(['ACTIVE']),
          allowedBusinessUnits: z.array(z.string()).default([]),
          requireTrainingAttestation: z.boolean().default(false),
        })
        .prefault({}),
      directoryRecheck: z
        .object({
          enabled: z.boolean().default(true),
          maxPerRun: z.number().int().positive().default(2000),
          concurrency: z.number().int().positive().default(4),
          autoRevokeLeavers: z.boolean().default(false),
        })
        .prefault({}),
      questions: z.array(questionSchema).default([]),
    })
    .prefault({}),
  jobs: z
    .object(
      Object.fromEntries(GCA_JOB_NAMES.map(n => [n, jobSchema])) as Record<
        GcaJobName,
        typeof jobSchema
      >,
    )
    .prefault({}),
  retention: z
    .object({
      apiCallsDays: z.number().int().positive().default(10),
      jobRunsDays: z.number().int().positive().default(30),
      notificationsDays: z.number().int().positive().default(90),
    })
    .prefault({}),
  links: z
    .object(
      Object.fromEntries(
        LINK_KEYS.map(k => [k, z.string().default('')]),
      ) as Record<LinkKey, z.ZodDefault<z.ZodString>>,
    )
    .prefault({}),
});

export type GcaConfig = z.output<typeof schema>;

export interface ConfigIssue {
  /** Full key, e.g. `gcaLicenseManager.policy.unusedDays`. */
  path: string;
  message: string;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Removes the value at `path` so that the default applies. */
function drop(obj: unknown, path: PropertyKey[]): boolean {
  let cur: unknown = obj;
  for (const key of path.slice(0, -1)) {
    if (!isObject(cur) && !Array.isArray(cur)) return false;
    cur = (cur as Record<PropertyKey, unknown>)[key];
  }
  const last = path[path.length - 1];
  if (Array.isArray(cur) || isObject(cur)) {
    if (typeof last === 'number' || !Array.isArray(cur)) {
      delete (cur as Record<PropertyKey, unknown>)[last];
      return true;
    }
  }
  return false;
}

/**
 * Reads the raw `gcaLicenseManager` block (`config.getOptional('gcaLicenseManager')`). Never throws: wrong values are
 * listed in `issues` and replaced by their default; `fatal` is set when the plugin must not start.
 */
export function readGcaConfig(
  raw: unknown,
  opts: { production: boolean },
): { config: GcaConfig; issues: ConfigIssue[]; fatal: boolean } {
  const input: unknown =
    raw === undefined || raw === null ? {} : structuredClone(raw);
  const issues: ConfigIssue[] = [];
  let parsed = schema.safeParse(input);
  for (let round = 0; !parsed.success && round < 50; round++) {
    let progressed = false;
    for (const issue of parsed.error.issues) {
      // An issue on an array item drops the whole array: a partial list is never a correct default.
      const cut = issue.path.findIndex(p => typeof p === 'number');
      const path = cut >= 0 ? issue.path.slice(0, cut) : issue.path;
      const key = [ROOT, ...path.map(String)].join('.');
      if (!issues.some(i => i.path === key))
        issues.push({ path: key, message: issue.message });
      progressed =
        path.length > 0 ? drop(input, path) || progressed : progressed;
    }
    if (!progressed) break;
    parsed = schema.safeParse(input);
  }
  const config = parsed.success ? parsed.data : schema.parse({});
  let fatal = !parsed.success;

  if (
    !config.policy.durations.some(d => d.code === config.policy.defaultDuration)
  ) {
    issues.push({
      path: `${ROOT}.policy.defaultDuration`,
      message: 'not one of policy.durations',
    });
    config.policy.defaultDuration = config.policy.durations[0].code;
  }
  for (const key of LINK_KEYS) {
    const r = validateLink(key, config.links[key], opts);
    config.links[key] = r.value;
    if (r.issue) {
      issues.push({ path: `${ROOT}.links.${key}`, message: r.issue });
      if (opts.production) fatal = true;
    }
  }
  return { config, issues, fatal };
}
