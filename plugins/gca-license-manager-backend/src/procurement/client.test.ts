import {
  LiveProcurementClient,
  ProcurementCall,
  ProcurementError,
} from './client';

type FetchArgs = { url: string; init: RequestInit };

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function client(
  responses: Response[],
  over: Partial<ConstructorParameters<typeof LiveProcurementClient>[0]> = {},
) {
  const calls: FetchArgs[] = [];
  const telemetry: ProcurementCall[] = [];
  const c = new LiveProcurementClient({
    billingAccountId: 'AAAAAA-BBBBBB-CCCCCC',
    getAccessToken: async () => 'token-1',
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      const r = responses.shift();
      if (!r) throw new Error('unexpected call');
      return r;
    },
    onCall: call => telemetry.push(call),
    ...over,
  });
  return { c, calls, telemetry };
}

const ORDER = 'billingAccounts/AAAAAA-BBBBBB-CCCCCC/orders/o-1';
const BASE = 'https://cloudcommerceconsumerprocurement.googleapis.com/v1';

// ADR 0002: REST reference of the Consumer Procurement API v1
describe('LiveProcurementClient', () => {
  it('lists every page of orders with the maximum page size and a bearer token', async () => {
    const { c, calls, telemetry } = client([
      json(200, { orders: [{ name: ORDER }], nextPageToken: 'p2' }),
      json(200, { orders: [{ name: `${ORDER}x` }] }),
    ]);
    const orders = await c.listOrders('UX');
    expect(orders.map(o => o.name)).toEqual([ORDER, `${ORDER}x`]);
    expect(calls[0].url).toBe(
      `${BASE}/billingAccounts/AAAAAA-BBBBBB-CCCCCC/orders?pageSize=200`,
    );
    expect(calls[1].url).toBe(
      `${BASE}/billingAccounts/AAAAAA-BBBBBB-CCCCCC/orders?pageSize=200&pageToken=p2`,
    );
    expect(
      (calls[0].init.headers as Record<string, string>).authorization,
    ).toBe('Bearer token-1');
    expect(telemetry).toEqual([
      expect.objectContaining({
        target: 'GOOGLE_PROCUREMENT',
        operation: 'orders.list',
        origin: 'UX',
        outcome: 'OK',
      }),
      expect.objectContaining({ operation: 'orders.list', outcome: 'OK' }),
    ]);
  });

  it('sends X-Goog-User-Project when a quota project is set', async () => {
    const { c, calls } = client([json(200, { orders: [] })], {
      quotaProject: '<gcp-project-id>',
    });
    await c.listOrders('JOB');
    expect(
      (calls[0].init.headers as Record<string, string>)['x-goog-user-project'],
    ).toBe('<gcp-project-id>');
  });

  it('reads the license pool', async () => {
    const { c, calls } = client([
      json(200, {
        name: `${ORDER}/licensePool`,
        licenseAssignmentProtocol: { manualAssignmentType: {} },
        availableLicenseCount: 3,
        totalLicenseCount: 10,
      }),
    ]);
    expect(await c.getLicensePool(ORDER, 'UX')).toEqual({
      name: `${ORDER}/licensePool`,
      manual: true,
      available: 3,
      total: 10,
    });
    expect(calls[0].url).toBe(`${BASE}/${ORDER}/licensePool`);
  });

  it('reads missing counts as 0 (proto3 JSON omits zero values)', async () => {
    const { c } = client([
      json(200, {
        name: `${ORDER}/licensePool`,
        licenseAssignmentProtocol: { autoAssignmentType: {} },
      }),
    ]);
    expect(await c.getLicensePool(ORDER, 'UX')).toMatchObject({
      manual: false,
      available: 0,
      total: 0,
    });
  });

  it('assigns and unassigns with a usernames body', async () => {
    const { c, calls } = client([json(200, {}), json(200, {})]);
    await c.assign(ORDER, ['a@example.com'], 'UX');
    await c.unassign(ORDER, ['b@example.com'], 'JOB');
    expect(calls.map(x => [x.init.method, x.url, x.init.body])).toEqual([
      [
        'POST',
        `${BASE}/${ORDER}/licensePool:assign`,
        JSON.stringify({ usernames: ['a@example.com'] }),
      ],
      [
        'POST',
        `${BASE}/${ORDER}/licensePool:unassign`,
        JSON.stringify({ usernames: ['b@example.com'] }),
      ],
    ]);
  });

  it('enumerates the licensed users of every page, with lower-cased e-mails and dates', async () => {
    const { c } = client([
      json(200, {
        licensedUsers: [
          {
            username: 'A@example.com',
            assignTime: '2030-01-01T00:00:00Z',
            recentUsageTime: '2030-01-02T00:00:00.123456789Z',
          },
        ],
        nextPageToken: 'n',
      }),
      json(200, {
        licensedUsers: [
          { username: 'b@example.com', assignTime: '2030-01-01T00:00:00Z' },
        ],
      }),
    ]);
    expect(await c.enumerateLicensedUsers(ORDER, 'JOB')).toEqual([
      {
        email: 'a@example.com',
        assignTime: new Date('2030-01-01T00:00:00Z'),
        recentUsageTime: new Date('2030-01-02T00:00:00.123Z'),
      },
      {
        email: 'b@example.com',
        assignTime: new Date('2030-01-01T00:00:00Z'),
        recentUsageTime: null,
      },
    ]);
  });

  it.each([
    [404, 'NOT_FOUND', false],
    [403, 'HTTP_4XX', false],
    [400, 'HTTP_4XX', false],
    [429, 'HTTP_429', true],
    [503, 'HTTP_5XX', true],
  ])(
    'classifies HTTP %s as %s (retryable: %s)',
    async (status, outcome, retryable) => {
      const { c, telemetry } = client([
        json(status, { error: { message: 'detail' } }),
      ]);
      const err = await c.getLicensePool(ORDER, 'UX').catch(e => e);
      expect(err).toBeInstanceOf(ProcurementError);
      expect(err).toMatchObject({ outcome, retryable, status });
      expect(telemetry[0].outcome).toBe(outcome);
    },
  );

  it('classifies a timeout and a network failure as retryable', async () => {
    const timeout = new LiveProcurementClient({
      billingAccountId: 'x',
      getAccessToken: async () => 't',
      timeoutMs: 5,
      fetch: (_u, init) =>
        new Promise((_r, reject) =>
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          ),
        ),
    });
    await expect(timeout.listOrders('UX')).rejects.toMatchObject({
      outcome: 'TIMEOUT',
      retryable: true,
    });
    const network = new LiveProcurementClient({
      billingAccountId: 'x',
      getAccessToken: async () => 't',
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(network.listOrders('UX')).rejects.toMatchObject({
      outcome: 'NETWORK',
      retryable: true,
    });
  });
});
