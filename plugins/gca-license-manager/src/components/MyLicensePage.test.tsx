import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import type {
  MeStatus,
  Step,
} from '@belayline/backstage-plugin-gca-license-manager-common';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  GcaApiError,
  GcaLicenseManagerApi,
  gcaLicenseManagerApiRef,
} from '../api';
import { MyLicensePage } from './MyLicensePage';

const NOW = new Date('2030-03-10T09:00:00Z');

const steps = (states: Partial<Record<Step['id'], Step['state']>>): Step[] =>
  (
    [
      ['identity', 'Identity'],
      ['training', 'Training / policy attestation'],
      ['duration', 'License duration'],
      ['details', 'Usage details'],
      ['directory', 'Directory & eligibility check'],
      ['admin', 'Admin validation'],
      ['credentials', 'Target credentials'],
      ['license', 'License assignment'],
      ['email', 'Confirmation notification'],
    ] as const
  ).map(([id, label]) => ({ id, label, state: states[id] ?? 'todo' }));

function status(overrides: Partial<MeStatus> = {}): MeStatus {
  return {
    email: 'jane.doe@example.com',
    state: 'NEW_REQUEST',
    shadowMode: false,
    isAdmin: false,
    pool: {
      assigned: 7,
      total: 10,
      effectiveAvailable: 3,
      exhausted: false,
      nextPosition: 1,
    },
    steps: steps({ identity: 'active' }),
    counts: { requests: 0, rejections: 0 },
    rejections: [],
    previousLicenses: [],
    lastFailure: null,
    form: {
      durations: [
        { code: '1M', label: '1 month', days: 30 },
        { code: '3M', label: '3 months', days: 90 },
      ],
      defaultDuration: '1M',
      questions: [],
      trainingRequired: false,
      codeLabel: 'Job code',
      renewalWindowDays: 30,
    },
    links: {
      userGuide: 'https://docs.example.com/guide',
      ideSetupGuide: 'https://docs.example.com/ide',
      usagePolicy: '',
      help: '',
    },
    ...overrides,
  } as MeStatus;
}

function api(
  first: MeStatus | Error,
  more: Partial<GcaLicenseManagerApi> = {},
): jest.Mocked<GcaLicenseManagerApi> {
  const getStatus = jest.fn(async () => {
    if (first instanceof Error) throw first;
    return first;
  });
  return {
    getStatus,
    withdraw: jest.fn(),
    leaveQueue: jest.fn(),
    renew: jest.fn(),
    ...more,
  } as any;
}

async function render(a: GcaLicenseManagerApi) {
  await renderInTestApp(
    <TestApiProvider apis={[[gcaLicenseManagerApiRef, a]]}>
      <MyLicensePage now={() => NOW} />
    </TestApiProvider>,
  );
  await screen.findByRole('heading', { name: 'My license' });
}

// Issue #18, spec §4.1-4.3: every state renders from the API state, the frontend holds no rule.
describe('MyLicensePage', () => {
  it('shows the pool counters to everyone and the shadow badge only when the API says so', async () => {
    await render(api(status({ shadowMode: true, isAdmin: true })));
    expect(screen.getByText('7 / 10 seats assigned')).toBeInTheDocument();
    expect(screen.getByText('Shadow mode')).toBeInTheDocument();
  });

  it('hides the shadow badge when the API reports it off (non-admins always get false)', async () => {
    await render(api(status({ shadowMode: false })));
    expect(screen.queryByText('Shadow mode')).not.toBeInTheDocument();
  });

  it('says so when the pool counters are unknown', async () => {
    await render(api(status({ pool: null })));
    expect(screen.getByText('Seat counters unavailable')).toBeInTheDocument();
  });

  it('renders the 9 steps with their state as text, not only as a colour', async () => {
    await render(
      api(
        status({
          steps: steps({
            identity: 'ok',
            directory: 'ko',
            admin: 'skipped',
          }).map(s =>
            s.id === 'directory' ? { ...s, hint: 'Code not allowed' } : s,
          ),
        }),
      ),
    );
    const tracker = screen.getByRole('list', { name: 'Request progress' });
    const items = Array.from(tracker.querySelectorAll('li'));
    expect(items).toHaveLength(9);
    expect(items[0]).toHaveTextContent('Identity');
    expect(items[0]).toHaveTextContent('Done');
    expect(items[4]).toHaveTextContent('Blocked');
    expect(items[4]).toHaveTextContent('Code not allowed');
    expect(items[5]).toHaveTextContent('Skipped');
  });

  it('ACTIVE: dates, countdown, last usage, idle removal, credentials, links, renewal date', async () => {
    await render(
      api(
        status({
          state: 'ACTIVE',
          activeLicense: {
            assignedAt: '2030-02-10T09:00:00Z',
            expiresAt: '2030-04-09T09:00:00Z',
            lastUsageAt: null,
            idleRemovalAt: '2030-03-17T09:00:00Z',
            adminReserved: false,
            durationCode: '3M',
            renewable: false,
            renewalOpensAt: '2030-03-10T09:00:00Z',
            credentials: 'MISSING',
          },
        }),
      ),
    );
    expect(screen.getByText('2030-02-10')).toBeInTheDocument();
    expect(screen.getByText('2030-04-09 (in 30 days)')).toBeInTheDocument();
    expect(screen.getByText('No usage recorded yet')).toBeInTheDocument();
    expect(screen.getByText('2030-03-17')).toBeInTheDocument();
    expect(screen.getByText('Missing')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'IDE setup guide' }),
    ).toHaveAttribute('href', 'https://docs.example.com/ide');
    // An empty link is hidden.
    expect(
      screen.queryByRole('link', { name: 'Usage policy' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Renewal opens on 2030-03-10.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Renew/ }),
    ).not.toBeInTheDocument();
  });

  it('ACTIVE: an admin reservation is never reclaimed; renewal sends the chosen duration then reloads', async () => {
    const renew = jest.fn(async () => ({
      requestId: 9,
      outcome: 'RENEWED' as const,
      message: 'Renewed.',
    }));
    const a = api(
      status({
        state: 'ACTIVE',
        activeLicense: {
          assignedAt: '2030-02-10T09:00:00Z',
          expiresAt: '2030-03-20T09:00:00Z',
          lastUsageAt: '2030-03-09T09:00:00Z',
          idleRemovalAt: null,
          adminReserved: true,
          durationCode: '1M',
          renewable: true,
          renewalOpensAt: '2030-02-18T09:00:00Z',
          credentials: 'OK',
        },
      }),
      { renew },
    );
    await render(a);
    expect(
      screen.getByText(
        'Reserved by an administrator: never removed for inactivity',
      ),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Renewal duration'), {
      target: { value: '3M' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Renew' }));
    await waitFor(() => expect(renew).toHaveBeenCalledWith({ duration: '3M' }));
    await screen.findByText('Renewed.');
    expect(a.getStatus).toHaveBeenCalledTimes(2);
  });

  it('BUFFERED: stage, attempts, priority position and the wait message', async () => {
    await render(
      api(
        status({
          state: 'BUFFERED',
          buffer: {
            stage: 'LICENSE',
            attempts: 3,
            createdAt: '2030-03-10T08:00:00Z',
            position: 1,
            total: 2,
          },
        }),
      ),
    );
    expect(
      screen.getByText(
        'Priority assignment in progress — check back in ~10 minutes.',
      ),
    ).toBeInTheDocument();
    const frame = within(
      screen.getByRole('region', { name: 'Your request is being completed' }),
    );
    expect(frame.getByText('License assignment')).toBeInTheDocument();
    expect(frame.getByText('3')).toBeInTheDocument();
    expect(frame.getByText('#1 of 2')).toBeInTheDocument();
  });

  it('PENDING_ADMIN: the submitted request and the justification, read-only', async () => {
    await render(
      api(
        status({
          state: 'PENDING_ADMIN',
          counts: { requests: 3, rejections: 1 },
          request: {
            id: 5,
            status: 'PENDING_ADMIN',
            createdAt: '2030-03-08T09:00:00Z',
            durationCode: '3M',
            answers: { project: 'Billing revamp' },
            trainingAck: true,
            dirReasonCode: 'CODE_NOT_ALLOWED',
            dirReason: 'Your job code is not in the allowlist.',
            escalation: {
              orgUnit: 'Platform',
              project: 'Billing revamp',
              reason: 'I maintain the billing services.',
            },
            failureReason: null,
          },
        }),
      ),
    );
    expect(
      screen.getByText('Waiting for an administrator'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('I maintain the billing services.'),
    ).toBeInTheDocument();
    expect(screen.getByText('3 requests, 1 rejection')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('REJECTED: the past rejections with their reasons', async () => {
    await render(
      api(
        status({
          state: 'REJECTED',
          rejections: [
            {
              decidedAt: '2030-03-01T09:00:00Z',
              escalationReason: 'Please',
              decidedBy: 'admin@example.com',
              reason: 'Not this quarter',
            },
          ],
        }),
      ),
    );
    const table = screen.getByRole('table', { name: 'Past rejections' });
    expect(table).toHaveTextContent('Not this quarter');
    expect(table).toHaveTextContent('admin@example.com');
  });

  it('WAITING_LIST: live position, and leaving the list reloads the state', async () => {
    const leaveQueue = jest.fn(async () => ({
      requestId: 5,
      outcome: 'LEFT_QUEUE' as const,
      message: 'You left the waiting list.',
    }));
    const a = api(
      status({
        state: 'WAITING_LIST',
        queue: {
          position: 2,
          total: 5,
          enqueuedAt: '2030-03-09T09:00:00Z',
          requestedAt: '2030-03-09T08:00:00Z',
        },
      }),
      { leaveQueue },
    );
    await render(a);
    expect(screen.getByText('Pool exhausted')).toBeInTheDocument();
    expect(screen.getByText('#2 of 5')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Leave the waiting list' }),
    );
    await screen.findByText('You left the waiting list.');
    expect(leaveQueue).toHaveBeenCalled();
    expect(a.getStatus).toHaveBeenCalledTimes(2);
  });

  it('DIRECTORY_KO: the exact reason, and withdrawing the request', async () => {
    const withdraw = jest.fn(async () => ({
      requestId: 5,
      outcome: 'ABANDONED' as const,
      message: 'Request withdrawn.',
    }));
    await render(
      api(
        status({
          state: 'DIRECTORY_KO',
          request: {
            id: 5,
            status: 'DRAFT',
            createdAt: '2030-03-10T08:00:00Z',
            durationCode: '1M',
            answers: {},
            trainingAck: false,
            dirReasonCode: 'CODE_NOT_ALLOWED',
            dirReason: 'Your job code is not in the allowlist.',
            escalation: null,
            failureReason: null,
          },
        }),
        { withdraw },
      ),
    );
    expect(
      screen.getByText('Your job code is not in the allowlist.'),
    ).toBeInTheDocument();
    expect(screen.getByText('CODE_NOT_ALLOWED')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    await screen.findByText('Request withdrawn.');
    expect(withdraw).toHaveBeenCalledWith(5);
  });

  it('NEW_REQUEST: the pool-exhausted warning with the position, the last failure and the previous licenses', async () => {
    await render(
      api(
        status({
          state: 'NEW_REQUEST',
          pool: {
            assigned: 10,
            total: 10,
            effectiveAvailable: 0,
            exhausted: true,
            nextPosition: 4,
          },
          lastFailure: 'Google did not answer.',
          previousLicenses: [
            {
              assignedAt: '2029-10-01T09:00:00Z',
              endedAt: '2029-12-30T09:00:00Z',
              durationCode: '3M',
              endReason: 'EXTERNAL_REMOVAL',
            },
          ],
        }),
      ),
    );
    expect(
      screen.getByText(
        'Pool exhausted — your request will join the waiting list at position #4.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Google did not answer.')).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: 'Previous licenses' }),
    ).toHaveTextContent('Removed outside portal');
  });

  it('shows the error code and a retry on a backend error, never a blank page', async () => {
    const a = api(new GcaApiError('INTERNAL', 'boom', 500));
    await renderInTestApp(
      <TestApiProvider apis={[[gcaLicenseManagerApiRef, a]]}>
        <MyLicensePage now={() => NOW} />
      </TestApiProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('INTERNAL');
    a.getStatus.mockResolvedValueOnce(status());
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('7 / 10 seats assigned');
  });
});
