import {
  flattenOrder,
  isGcaOrder,
  isOrderActiveAt,
  lastKnownSeats,
  OrderDetection,
  pickSubscription,
  ProcurementOrder,
  subscriptionState,
  SubscriptionCandidate,
} from './orders';

const date = (s: string) => new Date(s);
const sub = (
  startTime: string,
  endTime: string,
  offer = 'services/svc-a/standardOffers/o1',
) => ({
  lineItemInfo: {
    offer,
    subscription: { startTime, endTime, autoRenewalEnabled: true },
  },
});

// oracle: internal/gcp/procurement.go:93-141 (toOrder); REST shape of
// https://cloud.google.com/marketplace/docs/reference/consumerprocurement/rest/v1/billingAccounts.orders
describe('flattenOrder', () => {
  it('reads the offers and the window of the first dated line item', () => {
    const raw: ProcurementOrder = {
      name: 'billingAccounts/AAAAAA-BBBBBB-CCCCCC/orders/o-1',
      displayName: 'Seats',
      createTime: '2026-01-01T00:00:00Z',
      lineItems: [
        {
          lineItemInfo: {
            offer: 'billingAccounts/AAAAAA-BBBBBB-CCCCCC/offers/p1',
          },
        },
        sub('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z'),
        sub(
          '2025-01-01T00:00:00Z',
          '2026-01-01T00:00:00Z',
          'services/svc-a/standardOffers/o2',
        ),
      ],
      cancelledLineItems: [
        sub(
          '2024-01-01T00:00:00Z',
          '2025-01-01T00:00:00Z',
          'services/svc-b/standardOffers/o3',
        ),
      ],
    };
    expect(flattenOrder(raw)).toEqual({
      name: raw.name,
      displayName: 'Seats',
      offer: 'services/svc-a/standardOffers/o1',
      offers: [
        'billingAccounts/AAAAAA-BBBBBB-CCCCCC/offers/p1',
        'services/svc-a/standardOffers/o1',
        'services/svc-a/standardOffers/o2',
        'services/svc-b/standardOffers/o3',
      ],
      start: date('2026-01-01T00:00:00Z'),
      end: date('2027-01-01T00:00:00Z'),
      autoRenew: true,
      cancelled: false,
      createTime: date('2026-01-01T00:00:00Z'),
    });
  });
  it('dates a fully cancelled order from its cancelled line items', () => {
    const o = flattenOrder({
      name: 'billingAccounts/x/orders/o-2',
      cancelledLineItems: [sub('2025-01-01T00:00:00Z', '2026-01-01T00:00:00Z')],
    });
    expect(o).toMatchObject({
      cancelled: true,
      start: date('2025-01-01T00:00:00Z'),
      offer: 'services/svc-a/standardOffers/o1',
    });
  });
  it('falls back to the first offer when no line item is dated', () => {
    const o = flattenOrder({
      name: 'n',
      lineItems: [{ lineItemInfo: { offer: 'services/s/standardOffers/a' } }],
    });
    expect(o).toMatchObject({
      offer: 'services/s/standardOffers/a',
      start: null,
      end: null,
      autoRenew: false,
    });
  });
});

// oracle: internal/gcp/licensing.go:36-47
describe('isOrderActiveAt', () => {
  const o = flattenOrder({
    name: 'n',
    lineItems: [sub('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z')],
  });
  it('covers [start, end)', () => {
    expect(isOrderActiveAt(o, date('2025-12-31T23:59:59Z'))).toBe(false);
    expect(isOrderActiveAt(o, date('2026-01-01T00:00:00Z'))).toBe(true);
    expect(isOrderActiveAt(o, date('2027-01-01T00:00:00Z'))).toBe(false);
  });
  it('is never active once cancelled', () => {
    expect(
      isOrderActiveAt({ ...o, cancelled: true }, date('2026-06-01T00:00:00Z')),
    ).toBe(false);
  });
  it('is open-ended without a window', () => {
    expect(
      isOrderActiveAt(
        { ...o, start: null, end: null },
        date('2030-01-01T00:00:00Z'),
      ),
    ).toBe(true);
  });
});

// ADR 0004 §5; oracle: internal/service/subscription.go:131-136 (pattern on offers + display name, orderIds bypass)
describe('isGcaOrder', () => {
  const order = (
    offers: string[],
    displayName = '',
    name = 'billingAccounts/x/orders/o-1',
  ) => ({
    ...flattenOrder({ name, displayName }),
    offers,
  });
  const det = (over: Partial<OrderDetection> = {}): OrderDetection => ({
    offerServices: [],
    orderMatchPattern: 'gemini.*code.*assist',
    orderIds: [],
    ...over,
  });
  it('matches the service part of a standard offer', () => {
    const d = det({ offerServices: ['svc-a'] });
    expect(isGcaOrder(order(['services/svc-a/standardOffers/o1']), d)).toBe(
      true,
    );
    expect(isGcaOrder(order(['services/svc-ab/standardOffers/o1']), d)).toBe(
      false,
    );
    expect(isGcaOrder(order(['billingAccounts/x/offers/svc-a']), d)).toBe(
      false,
    );
  });
  it('ignores the pattern when offerServices is set', () => {
    expect(
      isGcaOrder(
        order([], 'Gemini Code Assist'),
        det({ offerServices: ['svc-a'] }),
      ),
    ).toBe(false);
  });
  it('matches the pattern on offers and display name, case-insensitive, while offerServices is empty', () => {
    expect(isGcaOrder(order([], 'GEMINI Code Assist Enterprise'), det())).toBe(
      true,
    );
    expect(
      isGcaOrder(
        order(['services/x/standardOffers/gemini-code-assist']),
        det(),
      ),
    ).toBe(true);
    expect(
      isGcaOrder(
        order(['services/x/standardOffers/other'], 'Other product'),
        det(),
      ),
    ).toBe(false);
  });
  it('matches nothing with neither services nor pattern', () => {
    expect(
      isGcaOrder(
        order([], 'Gemini Code Assist'),
        det({ orderMatchPattern: '' }),
      ),
    ).toBe(false);
  });
  it('restricts to the explicit order ids, which bypass detection', () => {
    const d = det({ orderIds: ['o-1'] });
    expect(isGcaOrder(order([], 'anything'), d)).toBe(true);
    expect(
      isGcaOrder(
        order([], 'Gemini Code Assist', 'billingAccounts/x/orders/o-2'),
        d,
      ),
    ).toBe(false);
  });
});

// oracle: internal/service/subscription.go:53-63 (state), fork-lessons-brief §2 (last known seats)
describe('subscriptionState and lastKnownSeats', () => {
  const o = flattenOrder({
    name: 'n',
    lineItems: [sub('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z')],
  });
  const now = date('2026-06-01T00:00:00Z');
  it('is ACTIVE when the window covers now and the pool has seats', () => {
    expect(subscriptionState(o, { total: 10 }, now)).toBe('ACTIVE');
    expect(subscriptionState(o, { total: 0 }, now)).toBe('INACTIVE');
    expect(subscriptionState(o, null, now)).toBe('INACTIVE');
    expect(
      subscriptionState(o, { total: 10 }, date('2027-02-01T00:00:00Z')),
    ).toBe('INACTIVE');
    expect(
      subscriptionState({ ...o, cancelled: true }, { total: 10 }, now),
    ).toBe('CANCELLED');
  });
  it('keeps the last known seat count when the pool reads 0 or is not read', () => {
    expect(lastKnownSeats(25, 'ACTIVE', { total: 30 })).toBe(30);
    expect(lastKnownSeats(25, 'CANCELLED', { total: 0 })).toBe(25);
    expect(lastKnownSeats(25, 'INACTIVE', null)).toBe(25);
    expect(lastKnownSeats(null, 'INACTIVE', null)).toBeNull();
  });
});

// oracle: internal/service/subscription.go:84-112, 139-141
describe('pickSubscription', () => {
  const c = (
    id: string,
    start: string | null,
    total: number,
    state = 'ACTIVE' as const,
  ): SubscriptionCandidate => ({
    id,
    start: start ? date(start) : null,
    seatsTotal: total,
    state,
  });
  it('switches to the latest start, then the largest pool, when there is no current one', () => {
    const r = pickSubscription(
      [
        c('a', '2026-01-01T00:00:00Z', 50),
        c('b', '2026-06-01T00:00:00Z', 10),
        c('d', '2026-06-01T00:00:00Z', 20),
      ],
      null,
    );
    expect(r).toEqual({ switchTo: 'd', noActiveSubscription: false });
  });
  it('switches when a newer order appears', () => {
    const r = pickSubscription(
      [c('b', '2026-06-01T00:00:00Z', 10)],
      c('a', '2026-01-01T00:00:00Z', 50),
    );
    expect(r.switchTo).toBe('b');
  });
  it('keeps the current active order when nothing newer exists', () => {
    const cur = c('a', '2026-06-01T00:00:00Z', 50);
    expect(
      pickSubscription([cur, c('b', '2026-01-01T00:00:00Z', 90)], cur),
    ).toEqual({ noActiveSubscription: false });
  });
  it('switches away from an inactive current order', () => {
    const r = pickSubscription(
      [c('b', '2025-01-01T00:00:00Z', 10)],
      c('a', '2026-06-01T00:00:00Z', 50, 'INACTIVE' as never),
    );
    expect(r.switchTo).toBe('b');
  });
  it('flags NO_ACTIVE_SUBSCRIPTION and keeps the current one when no candidate is active', () => {
    expect(
      pickSubscription(
        [],
        c('a', '2026-06-01T00:00:00Z', 50, 'INACTIVE' as never),
      ),
    ).toEqual({
      noActiveSubscription: true,
    });
    expect(pickSubscription([], null)).toEqual({ noActiveSubscription: false });
  });
});
