import {
  compareQueueEntries,
  QueueEntry,
  queuePositions,
  sortQueue,
} from './queue';
import {
  PRIORITY_ADMIN_RESERVATION,
  PRIORITY_BUFFERED,
  PRIORITY_NORMAL,
  PRIORITY_ROLLOVER,
} from './domain';

const at = (h: number) => new Date(Date.UTC(2026, 11, 6, h));
const e = (id: number, priority: number, h: number): QueueEntry => ({
  id,
  userEmail: `u${id}@example.com`,
  priority,
  enqueuedAt: at(h),
});

// oracle: internal/store/queue_buffer.go:15 (priority DESC, enqueued_at, id)
describe('queue order', () => {
  it('serves the highest priority first, then FIFO, then by id', () => {
    const entries = [
      e(1, PRIORITY_NORMAL, 1),
      e(2, PRIORITY_BUFFERED, 5),
      e(3, PRIORITY_ROLLOVER, 9),
      e(4, PRIORITY_ADMIN_RESERVATION, 10),
      e(5, PRIORITY_NORMAL, 0),
      e(7, PRIORITY_NORMAL, 3),
      e(6, PRIORITY_NORMAL, 3),
    ];
    expect(sortQueue(entries).map(x => x.id)).toEqual([4, 3, 2, 5, 1, 6, 7]);
  });
  it('does not mutate its input', () => {
    const entries = [e(2, 0, 2), e(1, 0, 1)];
    sortQueue(entries);
    expect(entries.map(x => x.id)).toEqual([2, 1]);
  });
  it('is a total order', () => {
    expect(compareQueueEntries(e(1, 0, 1), e(1, 0, 1))).toBe(0);
  });
});

// oracle: internal/store/queue_buffer.go:29-33 (1-based position from the same order)
describe('queuePositions', () => {
  it('gives each user a 1-based position and the depth', () => {
    const { positions, depth } = queuePositions([
      e(1, 0, 2),
      e(2, 10, 3),
      e(3, 0, 1),
    ]);
    expect(depth).toBe(3);
    expect(positions.get('u2@example.com')).toBe(1);
    expect(positions.get('u3@example.com')).toBe(2);
    expect(positions.get('u1@example.com')).toBe(3);
  });
});
