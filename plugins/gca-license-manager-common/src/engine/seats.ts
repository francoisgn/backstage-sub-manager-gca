/**
 * Seat accounting: how many seats a new request may take.
 *
 * Behavioural oracle (ADR 0003): internal/store/requests.go:115-127 and docs/wiki/Request-Lifecycle.md:54-63
 * at 1cb8855. Google is the source of truth for the pool; the database holds the reservations in flight.
 */
import { RequestStatus } from './domain';

/** A non-buffered reservation older than this is a crashed process and is ignored. */
export const STALE_RESERVATION_MS = 15 * 60 * 1000;

const IN_FLIGHT: readonly RequestStatus[] = [
  'DRAFT',
  'QUEUED',
  'PENDING_ADMIN',
  'DIRECTORY_KO',
];

export interface SeatReservation {
  requestId: number;
  status: RequestStatus;
  reservedAt: Date | null;
  licenseAt: Date | null;
}

/** Whether a request still holds its seat reservation at `now` (oracle: internal/store/requests.go:118-120). */
export function holdsReservation(r: SeatReservation, now: Date): boolean {
  if (r.reservedAt === null || r.licenseAt !== null) return false;
  if (r.status === 'BUFFERED') return true;
  return (
    IN_FLIGHT.includes(r.status) &&
    now.getTime() - r.reservedAt.getTime() < STALE_RESERVATION_MS
  );
}

/**
 * Seats available for a new request: Google's `availableLicenseCount` minus the live reservations, never negative.
 * `excludeRequestId` lets a request not count its own reservation (oracle: internal/store/requests.go:122-127).
 */
export function effectiveAvailableSeats(
  googleAvailable: number,
  reservations: readonly SeatReservation[],
  now: Date,
  excludeRequestId?: number,
): number {
  const held = reservations.filter(
    r => r.requestId !== excludeRequestId && holdsReservation(r, now),
  ).length;
  return Math.max(0, googleAvailable - held);
}
