/**
 * Waiting-list order: priority first, then FIFO, then id (oracle: internal/store/queue_buffer.go:15 at 1cb8855).
 */

export interface QueueEntry {
  id: number;
  userEmail: string;
  priority: number;
  enqueuedAt: Date;
}

/** Serving order: `priority DESC, enqueued_at ASC, id ASC`. */
export function compareQueueEntries(a: QueueEntry, b: QueueEntry): number {
  return (
    b.priority - a.priority ||
    a.enqueuedAt.getTime() - b.enqueuedAt.getTime() ||
    a.id - b.id
  );
}

/** The entries in serving order (a copy). */
export function sortQueue<T extends QueueEntry>(entries: readonly T[]): T[] {
  return [...entries].sort(compareQueueEntries);
}

/** The 1-based position of each waiting user and the queue depth (oracle: internal/store/queue_buffer.go:29-33). */
export function queuePositions(entries: readonly QueueEntry[]): {
  positions: Map<string, number>;
  depth: number;
} {
  const positions = new Map<string, number>();
  sortQueue(entries).forEach((entry, i) =>
    positions.set(entry.userEmail, i + 1),
  );
  return { positions, depth: entries.length };
}
