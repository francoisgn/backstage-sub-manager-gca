/**
 * Directory providers (spec §8.1): the gcp-core directory adapter (`directory.mode: gcp-core`, SUITE.md §4: catalog,
 * http... are gcp-core modes) and the deterministic simulator with the e-mail markers of spec §11.2. A technical
 * error (timeout, 5xx, network) is a `DirectoryUnavailableError`: the request stops and is never buffered (§4.2).
 */
import type {
  DirectoryAccount,
  DirectoryField,
} from '@belayline/backstage-plugin-gca-license-manager-common';
import type { GcaDirectoryProvider } from '@belayline/backstage-plugin-gca-license-manager-node';
import type { DirectoryProvider } from '@belayline/backstage-plugin-gcp-core-node';

export class DirectoryUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DirectoryUnavailableError';
  }
}

const local = (email: string) => email.split('@')[0];
const marker = (email: string, m: string) => local(email).endsWith(`.${m}`);

function simulatedCode(email: string, code: string): string | undefined {
  if (marker(email, 'nocode')) return undefined;
  if (marker(email, 'badcode')) return 'BADCODE9';
  return code;
}

/** spec §11.2: `.ko` inactive, `.nocode` no code, `.badcode` code not allowed, `.ghost` unknown, `.edslow` timeout,
 * `.ederr` HTTP 503, `.ext` external account. */
export function createSimulatedDirectory(opts: {
  eligibilityCode: string;
  status: string;
}): GcaDirectoryProvider {
  return {
    id: 'simulated',
    async lookupUser(raw, signal) {
      const email = raw.trim().toLowerCase();
      if (marker(email, 'edslow')) {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, 60_000);
          signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new DirectoryUnavailableError('directory timeout'));
          });
        });
      }
      if (marker(email, 'ederr'))
        throw new DirectoryUnavailableError('directory HTTP 503');
      if (marker(email, 'ghost')) return null;
      return {
        email,
        status: marker(email, 'ko') ? 'INACTIVE' : opts.status,
        isExternal: marker(email, 'ext'),
        eligibilityCode: simulatedCode(email, opts.eligibilityCode),
        businessUnit: 'Simulated unit',
        site: 'Simulated site',
      };
    },
  };
}

const str = (v: unknown) =>
  v === undefined || v === null || v === '' ? undefined : String(v);

/** Adapts gcp-core's `DirectoryProvider` (SUITE.md §4) with the configured attribute names. */
export function fromGcpCoreDirectory(
  provider: DirectoryProvider,
  mapping: Record<DirectoryField, string>,
): GcaDirectoryProvider {
  return {
    id: `gcp-core:${provider.id}`,
    async lookupUser(raw) {
      const email = raw.trim().toLowerCase();
      let account;
      try {
        account = await provider.getAccount(email);
      } catch (e) {
        throw new DirectoryUnavailableError(
          e instanceof Error ? e.message : String(e),
        );
      }
      if (!account) return null;
      const a = account.attributes ?? {};
      const out: DirectoryAccount = {
        email,
        status:
          str(a[mapping.status]) ?? (account.active ? 'ACTIVE' : 'INACTIVE'),
        isExternal: ['true', 'yes', '1'].includes(
          String(a[mapping.isExternal] ?? '').toLowerCase(),
        ),
        eligibilityCode: str(a[mapping.eligibilityCode]),
        businessUnit: str(a[mapping.businessUnit]),
        division: str(a[mapping.division]),
        site: str(a[mapping.site]),
        country: str(a[mapping.country]),
        jobTitle: str(a[mapping.jobTitle]),
        managerName: str(a[mapping.managerName]),
        costCenter: str(a[mapping.costCenter]),
      };
      return out;
    },
  };
}

/** Lookup with the UX budget of spec §4.5 (5 s); a timeout is a technical KO. */
export async function lookupWithTimeout(
  provider: GcaDirectoryProvider,
  email: string,
  timeoutMs: number,
): Promise<DirectoryAccount | null> {
  const ctrl = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new DirectoryUnavailableError('directory timeout'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      provider.lookupUser(email, ctrl.signal),
      timeout,
    ]);
  } catch (e) {
    if (e instanceof DirectoryUnavailableError) throw e;
    throw new DirectoryUnavailableError(
      e instanceof Error ? e.message : String(e),
    );
  } finally {
    clearTimeout(timer);
  }
}
