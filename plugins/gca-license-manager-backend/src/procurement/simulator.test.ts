import { ProcurementError } from './client';
import { SimulatedProcurement } from './simulator';

const now = new Date('2030-03-10T09:00:00Z');

// spec §11.2 (markers .slow and .idle) and the contract of client.test.ts
describe('SimulatedProcurement', () => {
  const make = () =>
    new SimulatedProcurement({
      billingAccountId: 'AAAAAA-BBBBBB-CCCCCC',
      seats: 3,
      now: () => now,
    });

  it('exposes one active Gemini Code Assist order with a manual pool', async () => {
    const sim = make();
    const [order] = await sim.listOrders('JOB');
    expect(order.name).toBe(
      'billingAccounts/AAAAAA-BBBBBB-CCCCCC/orders/simulated-gca-1',
    );
    expect(order.displayName).toMatch(/Gemini Code Assist/);
    expect(await sim.getLicensePool(order.name, 'UX')).toMatchObject({
      manual: true,
      total: 3,
      available: 3,
    });
  });

  it('assigns, enumerates with usage, and unassigns, keeping the counters true', async () => {
    const sim = make();
    const [{ name }] = await sim.listOrders('JOB');
    await sim.assign(name, ['a@example.com', 'jo.idle@example.com'], 'UX');
    expect(await sim.getLicensePool(name, 'UX')).toMatchObject({
      available: 1,
    });
    expect(await sim.enumerateLicensedUsers(name, 'JOB')).toEqual([
      { email: 'a@example.com', assignTime: now, recentUsageTime: now },
      { email: 'jo.idle@example.com', assignTime: now, recentUsageTime: null },
    ]);
    await sim.unassign(name, ['a@example.com'], 'JOB');
    expect(await sim.getLicensePool(name, 'UX')).toMatchObject({
      available: 2,
    });
  });

  it('times out an assignment of a .slow user, as a retryable error, without assigning', async () => {
    const sim = make();
    const [{ name }] = await sim.listOrders('JOB');
    const err = await sim
      .assign(name, ['max.slow@example.com'], 'UX')
      .catch(e => e);
    expect(err).toBeInstanceOf(ProcurementError);
    expect(err).toMatchObject({ outcome: 'TIMEOUT', retryable: true });
    expect(await sim.enumerateLicensedUsers(name, 'JOB')).toEqual([]);
  });

  it('refuses an assignment beyond the pool and an unknown order', async () => {
    const sim = make();
    const [{ name }] = await sim.listOrders('JOB');
    await expect(
      sim.assign(
        name,
        ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com'],
        'UX',
      ),
    ).rejects.toMatchObject({
      outcome: 'HTTP_4XX',
      retryable: false,
    });
    await expect(
      sim.getLicensePool('billingAccounts/x/orders/none', 'UX'),
    ).rejects.toMatchObject({ outcome: 'NOT_FOUND' });
  });

  it('is idempotent for a user already assigned', async () => {
    const sim = make();
    const [{ name }] = await sim.listOrders('JOB');
    await sim.assign(name, ['a@example.com'], 'UX');
    await sim.assign(name, ['A@example.com'], 'UX');
    expect(await sim.getLicensePool(name, 'UX')).toMatchObject({
      available: 2,
    });
  });

  it('can replace the order to exercise a renewal', async () => {
    const sim = make();
    const next = sim.renew({ seats: 2, start: now });
    const orders = await sim.listOrders('JOB');
    expect(orders.map(o => o.name)).toContain(next);
    expect(orders).toHaveLength(2);
  });

  it('cancels an order (every line item cancelled) and changes its seats, for the history scenarios', async () => {
    const sim = make();
    const [{ name }] = await sim.listOrders('JOB');
    sim.setSeats(name, 0);
    expect(await sim.getLicensePool(name, 'JOB')).toMatchObject({
      total: 0,
      available: 0,
    });
    sim.cancel(name);
    const [order] = await sim.listOrders('JOB');
    expect(order.lineItems).toEqual([]);
    expect(order.cancelledLineItems?.[0].lineItemInfo?.offer).toBe(
      'services/simulated-gca/standardOffers/simulated',
    );
  });
});
