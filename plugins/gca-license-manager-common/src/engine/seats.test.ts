import {
  effectiveAvailableSeats,
  holdsReservation,
  SeatReservation,
} from './seats';

const now = new Date('2026-12-06T12:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const r = (over: Partial<SeatReservation>): SeatReservation => ({
  requestId: 1,
  status: 'DRAFT',
  reservedAt: minutesAgo(1),
  licenseAt: null,
  ...over,
});

// oracle: internal/store/requests.go:115-120 (reservationPredicate)
describe('holdsReservation', () => {
  it('counts a fresh reservation of an in-flight request', () => {
    expect(holdsReservation(r({}), now)).toBe(true);
  });
  it.each(['DRAFT', 'QUEUED', 'PENDING_ADMIN', 'DIRECTORY_KO'] as const)(
    'ignores a %s reservation of 15 minutes or more (crashed process)',
    status => {
      expect(
        holdsReservation(r({ status, reservedAt: minutesAgo(14.99) }), now),
      ).toBe(true);
      expect(
        holdsReservation(r({ status, reservedAt: minutesAgo(15) }), now),
      ).toBe(false);
    },
  );
  it('keeps a buffered reservation of any age', () => {
    expect(
      holdsReservation(
        r({ status: 'BUFFERED', reservedAt: minutesAgo(60 * 24 * 3) }),
        now,
      ),
    ).toBe(true);
  });
  it('ignores a request without reservation or whose license is recorded', () => {
    expect(holdsReservation(r({ reservedAt: null }), now)).toBe(false);
    expect(holdsReservation(r({ licenseAt: now }), now)).toBe(false);
  });
  it.each(['ASSIGNED', 'FAILED', 'REJECTED', 'ABANDONED'] as const)(
    'ignores a terminal %s request',
    status => {
      expect(holdsReservation(r({ status }), now)).toBe(false);
    },
  );
});

// oracle: docs/wiki/Request-Lifecycle.md:54-63 (Seat accounting)
describe('effectiveAvailableSeats', () => {
  it('subtracts live reservations from the Google count', () => {
    const live = [r({ requestId: 1 }), r({ requestId: 2, status: 'BUFFERED' })];
    expect(effectiveAvailableSeats(3, live, now)).toBe(1);
  });
  it('does not count stale reservations', () => {
    expect(
      effectiveAvailableSeats(3, [r({ reservedAt: minutesAgo(16) })], now),
    ).toBe(3);
  });
  it('never goes below zero', () => {
    expect(
      effectiveAvailableSeats(
        1,
        [r({ requestId: 1 }), r({ requestId: 2 })],
        now,
      ),
    ).toBe(0);
  });
  // oracle: internal/store/requests.go:122-127 (excludeRequestID)
  it('lets a request not count its own reservation', () => {
    expect(effectiveAvailableSeats(1, [r({ requestId: 7 })], now, 7)).toBe(1);
  });
});
