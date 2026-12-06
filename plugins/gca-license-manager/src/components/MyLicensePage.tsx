/**
 * *My License* (spec §4.1-4.3, issue #18): the header with the pool counters and the shadow mode badge, the 9-step
 * progress tracker and the center frame of the seven user states. Everything renders from `GET /v1/me/status`: the
 * backend computes the steps and the state, the page holds no rule. A backend error shows its code and a retry.
 */
import { useApi } from '@backstage/core-plugin-api';
import type {
  EndReason,
  MeStatus,
  RequestResult,
  Step,
} from '@belayline/backstage-plugin-gca-license-manager-common';
import {
  RagStatus,
  ShadowModeBadge,
  StatusChip,
} from '@belayline/backstage-plugin-gcp-core-react';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import {
  GcaApiError,
  GcaLicenseManagerApi,
  gcaLicenseManagerApiRef,
} from '../api';

const DAY_MS = 24 * 60 * 60 * 1000;

const STEP_STATES: Record<Step['state'], [RagStatus, string]> = {
  todo: ['grey', 'To do'],
  active: ['grey', 'In progress'],
  ok: ['green', 'Done'],
  warn: ['amber', 'Retrying'],
  ko: ['red', 'Blocked'],
  skipped: ['grey', 'Skipped'],
};

const CREDENTIALS: Record<string, [RagStatus, string]> = {
  OK: ['green', 'Present'],
  MISSING: ['red', 'Missing'],
  UNKNOWN: ['grey', 'Unknown'],
};

const STAGES: Record<string, string> = {
  CREDENTIALS: 'Target credentials',
  LICENSE: 'License assignment',
  NOTIFICATION: 'Confirmation notification',
};

// spec §4.3, "Previous Licenses".
const END_REASONS: Record<EndReason, string> = {
  UNUSED: 'Unused',
  EXPIRED: 'Expired',
  ADMIN_REMOVAL: 'Admin removal',
  EXTERNAL_REMOVAL: 'Removed outside portal',
  SUBSCRIPTION_ENDED: 'Subscription ended',
  USER_RELEASE: 'Released by you',
};

const LINK_LABELS: Record<string, string> = {
  userGuide: 'User guide',
  adminGuide: 'Admin guide',
  training: 'Training',
  ideSetupGuide: 'IDE setup guide',
  usagePolicy: 'Usage policy',
  help: 'Help',
  support: 'Support',
};

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function errorText(e: unknown): { code: string; message: string } {
  if (e instanceof GcaApiError) return { code: e.code, message: e.message };
  return {
    code: 'UNKNOWN',
    message: e instanceof Error ? e.message : String(e),
  };
}

/** The configured links among `keys`; an empty one is hidden. */
function Links(props: { links: Record<string, string>; keys: string[] }) {
  const shown = props.keys.filter(k => props.links[k]);
  if (shown.length === 0) return null;
  return (
    <ul>
      {shown.map(k => (
        <li key={k}>
          <a href={props.links[k]} target="_blank" rel="noopener noreferrer">
            {LINK_LABELS[k] ?? k}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Facts(props: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl>
      {props.rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function StepTracker(props: { steps: Step[] }) {
  return (
    <ol aria-label="Request progress">
      {props.steps.map(s => {
        const [rag, label] = STEP_STATES[s.state];
        return (
          <li
            key={s.id}
            aria-current={s.state === 'active' ? 'step' : undefined}
          >
            <span>{s.label}</span> <StatusChip status={rag} label={label} />
            {s.hint ? <div>{s.hint}</div> : null}
          </li>
        );
      })}
    </ol>
  );
}

type Act = (run: () => Promise<RequestResult>) => void;

function ActiveFrame(props: {
  status: MeStatus;
  now: Date;
  act: Act;
  api: Actions;
}) {
  const { status, now, act, api } = props;
  const l = status.activeLicense!;
  const [duration, setDuration] = useState(l.durationCode);
  const left = Math.ceil((Date.parse(l.expiresAt) - now.getTime()) / DAY_MS);
  const [credRag, credLabel] =
    CREDENTIALS[l.credentials] ?? CREDENTIALS.UNKNOWN;
  return (
    <section aria-labelledby="gca-frame">
      <h2 id="gca-frame">Your license is active</h2>
      <Facts
        rows={[
          ['Start date', day(l.assignedAt)],
          [
            'Planned end date',
            `${day(l.expiresAt)} (${
              left > 0 ? `in ${plural(left, 'day')}` : 'ends today'
            })`,
          ],
          [
            'Last recorded usage',
            l.lastUsageAt ? day(l.lastUsageAt) : 'No usage recorded yet',
          ],
          [
            'Removal if unused',
            l.adminReserved || !l.idleRemovalAt
              ? 'Reserved by an administrator: never removed for inactivity'
              : day(l.idleRemovalAt),
          ],
          [
            'Target credentials',
            <StatusChip status={credRag} label={credLabel} />,
          ],
        ]}
      />
      <Links links={status.links} keys={['ideSetupGuide', 'usagePolicy']} />
      {l.renewable ? (
        <form
          onSubmit={e => {
            e.preventDefault();
            act(() => api.renew({ duration }));
          }}
        >
          <label htmlFor="gca-renew-duration">Renewal duration</label>{' '}
          <select
            id="gca-renew-duration"
            value={duration}
            onChange={e => setDuration(e.target.value)}
          >
            {status.form.durations.map(d => (
              <option key={d.code} value={d.code}>
                {d.label}
              </option>
            ))}
          </select>{' '}
          <button type="submit">Renew</button>
        </form>
      ) : (
        <p>Renewal opens on {day(l.renewalOpensAt)}.</p>
      )}
    </section>
  );
}

function Frame(props: { status: MeStatus; now: Date; act: Act; api: Actions }) {
  const { status: s, act, api } = props;
  switch (s.state) {
    case 'ACTIVE':
      return s.activeLicense ? (
        <ActiveFrame status={s} now={props.now} act={act} api={api} />
      ) : null;
    case 'BUFFERED':
      return (
        <section aria-labelledby="gca-frame">
          <h2 id="gca-frame">Your request is being completed</h2>
          <p>Priority assignment in progress — check back in ~10 minutes.</p>
          {s.buffer ? (
            <Facts
              rows={[
                ['Since', day(s.buffer.createdAt)],
                ['Failing stage', STAGES[s.buffer.stage] ?? s.buffer.stage],
                ['Attempts', String(s.buffer.attempts)],
                [
                  'Priority position',
                  `#${s.buffer.position} of ${s.buffer.total}`,
                ],
              ]}
            />
          ) : null}
        </section>
      );
    case 'PENDING_ADMIN':
      return (
        <section aria-labelledby="gca-frame">
          <h2 id="gca-frame">Waiting for an administrator</h2>
          {s.request ? (
            <Facts
              rows={[
                ['Submitted on', day(s.request.createdAt)],
                ['Duration', s.request.durationCode],
                ['Directory result', s.request.dirReason ?? ''],
                ['Organizational unit', s.request.escalation?.orgUnit ?? ''],
                ['Project', s.request.escalation?.project ?? ''],
                ['Justification', s.request.escalation?.reason ?? ''],
                ...Object.entries(s.request.answers).map(
                  ([k, v]) => [k, v] as [string, ReactNode],
                ),
              ]}
            />
          ) : null}
          <p>
            {plural(s.counts.requests, 'request')},{' '}
            {plural(s.counts.rejections, 'rejection')}
          </p>
        </section>
      );
    case 'REJECTED':
      return (
        <section aria-labelledby="gca-frame">
          <h2 id="gca-frame">Your last request was rejected</h2>
          <table>
            <caption>Past rejections</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Your justification</th>
                <th scope="col">Administrator</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {s.rejections.map((r, i) => (
                <tr key={i}>
                  <td>{day(r.decidedAt)}</td>
                  <td>{r.escalationReason}</td>
                  <td>{r.decidedBy}</td>
                  <td>{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      );
    case 'WAITING_LIST':
      return (
        <section aria-labelledby="gca-frame">
          <h2 id="gca-frame">Pool exhausted</h2>
          <p>
            You are on the waiting list: a license is assigned as soon as a seat
            is free.
          </p>
          {s.queue ? (
            <Facts
              rows={[
                ['Requested on', day(s.queue.requestedAt)],
                ['On the list since', day(s.queue.enqueuedAt)],
                ['Position', `#${s.queue.position} of ${s.queue.total}`],
              ]}
            />
          ) : null}
          <button type="button" onClick={() => act(() => api.leaveQueue())}>
            Leave the waiting list
          </button>
        </section>
      );
    case 'DIRECTORY_KO':
      return (
        <section aria-labelledby="gca-frame">
          <h2 id="gca-frame">Your request cannot be approved automatically</h2>
          {s.request ? (
            <>
              <p>{s.request.dirReason}</p>
              <p>
                Reason code: <code>{s.request.dirReasonCode}</code>
              </p>
              <button
                type="button"
                onClick={() => act(() => api.withdraw(s.request!.id))}
              >
                Withdraw
              </button>
            </>
          ) : null}
        </section>
      );
    default:
      return (
        <section aria-labelledby="gca-frame">
          <h2 id="gca-frame">Request a license</h2>
          {s.pool?.exhausted ? (
            <p role="note">
              Pool exhausted — your request will join the waiting list at
              position #{s.pool.nextPosition}.
            </p>
          ) : null}
          {s.lastFailure ? <p>{s.lastFailure}</p> : null}
        </section>
      );
  }
}

type Actions = Pick<GcaLicenseManagerApi, 'withdraw' | 'leaveQueue' | 'renew'>;

/** @public */
export function MyLicensePage(props: { now?: () => Date }) {
  const api = useApi(gcaLicenseManagerApiRef);
  const now = props.now ?? (() => new Date());
  const [status, setStatus] = useState<MeStatus>();
  const [loadError, setLoadError] = useState<{
    code: string;
    message: string;
  }>();
  const [notice, setNotice] = useState<string>();
  const [actionError, setActionError] = useState<{
    code: string;
    message: string;
  }>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError(undefined);
    try {
      setStatus(await api.getStatus());
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const act: Act = run => {
    setBusy(true);
    setNotice(undefined);
    setActionError(undefined);
    run()
      .then(r => setNotice(r.message))
      .catch(e => setActionError(errorText(e)))
      .then(load)
      .finally(() => setBusy(false));
  };

  let body: ReactNode;
  if (loadError) {
    body = (
      <div role="alert">
        <p>
          Your license status could not be loaded ({loadError.code}):{' '}
          {loadError.message}
        </p>
        <button type="button" onClick={() => load()}>
          Retry
        </button>
      </div>
    );
  } else if (!status) {
    body = <p aria-busy="true">Loading your license status…</p>;
  } else {
    body = (
      <div aria-busy={busy}>
        {notice ? <p role="status">{notice}</p> : null}
        {actionError ? (
          <p role="alert">
            The action failed ({actionError.code}): {actionError.message}
          </p>
        ) : null}
        <StepTracker steps={status.steps} />
        <Frame status={status} now={now()} act={act} api={api} />
        {!status.activeLicense && status.previousLicenses.length > 0 ? (
          <table>
            <caption>Previous licenses</caption>
            <thead>
              <tr>
                <th scope="col">Start</th>
                <th scope="col">End</th>
                <th scope="col">Duration</th>
                <th scope="col">End reason</th>
              </tr>
            </thead>
            <tbody>
              {status.previousLicenses.map((p, i) => (
                <tr key={i}>
                  <td>{day(p.assignedAt)}</td>
                  <td>{day(p.endedAt)}</td>
                  <td>{p.durationCode}</td>
                  <td>{END_REASONS[p.endReason] ?? p.endReason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <Links links={status.links} keys={['userGuide', 'help', 'support']} />
      </div>
    );
  }

  return (
    <main>
      <header>
        <h1>My license</h1>
        {status ? (
          <>
            <span>
              {status.pool
                ? `${status.pool.assigned} / ${status.pool.total} seats assigned`
                : 'Seat counters unavailable'}
            </span>{' '}
            <ShadowModeBadge shadowMode={status.shadowMode} />
          </>
        ) : null}
      </header>
      {body}
    </main>
  );
}
