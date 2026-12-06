/**
 * Shared vocabulary of the engines: statuses, end reasons, assignment sources, queue priorities.
 *
 * Behavioural oracle (ADR 0003): internal/domain/domain.go at 1cb8855.
 */

// oracle: internal/domain/domain.go:22-40
export const REQUEST_STATUSES = [
  'DRAFT',
  'DIRECTORY_KO',
  'PENDING_ADMIN',
  'REJECTED',
  // spec §4.4: PENDING_ADMIN -> EXPIRED when the escalation SLA elapses
  'EXPIRED',
  'QUEUED',
  'BUFFERED',
  'ASSIGNED',
  'FAILED',
  'ABANDONED',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** A user has at most one request in these statuses (oracle: internal/domain/domain.go:45). */
export const OPEN_REQUEST_STATUSES: readonly RequestStatus[] = [
  'DRAFT',
  'DIRECTORY_KO',
  'PENDING_ADMIN',
  'QUEUED',
  'BUFFERED',
];

export function isOpenRequestStatus(status: RequestStatus): boolean {
  return OPEN_REQUEST_STATUSES.includes(status);
}

// oracle: internal/domain/domain.go:82-84
export const ASSIGNMENT_SOURCES = ['AUTO', 'ADMIN', 'RECONCILED'] as const;
export type AssignmentSource = (typeof ASSIGNMENT_SOURCES)[number];

// oracle: internal/domain/domain.go:92-97
export const END_REASONS = [
  'UNUSED',
  'EXPIRED',
  'ADMIN_REMOVAL',
  'EXTERNAL_REMOVAL',
  'SUBSCRIPTION_ENDED',
  'USER_RELEASE',
] as const;
export type EndReason = (typeof END_REASONS)[number];

/** Queue priorities: higher is served first, FIFO within a priority (oracle: internal/domain/domain.go:134-143). */
export const PRIORITY_NORMAL = 0;
export const PRIORITY_BUFFERED = 5;
export const PRIORITY_ROLLOVER = 10;
export const PRIORITY_ADMIN_RESERVATION = 15;

/** Day length in milliseconds, for date arithmetic in UTC. */
export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
