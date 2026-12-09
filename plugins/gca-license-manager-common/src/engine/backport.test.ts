import { DAY_MS } from './domain';
import { backportDates } from './backport';

const now = new Date('2030-03-10T09:00:00Z');
const at = (days: number) => new Date(now.getTime() + days * DAY_MS);
const def = { code: '3M', days: 90 };

// oracle: internal/service/backport.go:124-147 (dates_source, fork-lessons-brief §1)
describe('backportDates', () => {
  it('takes the external grant as it is, even when already expired', () => {
    const grant = {
      userEmail: 'a@example.com',
      assignedAt: at(-100),
      expiresAt: at(-1),
      duration: '6M',
    };
    expect(backportDates(grant, at(-2), def, now)).toEqual({
      assignedAt: at(-100),
      expiresAt: at(-1),
      duration: '6M',
      source: 'external',
    });
  });
  it("uses Google's assignment time with the default duration counted from now", () => {
    expect(backportDates(null, at(-2), def, now)).toEqual({
      assignedAt: at(-2),
      expiresAt: at(90),
      duration: '3M',
      source: 'google',
    });
  });
  it('accepts a Google assignment time equal to now', () => {
    expect(backportDates(null, now, def, now).source).toBe('google');
  });
  it.each([
    ['missing', null],
    ['in the future', at(1)],
    ['the zero time', new Date(0)],
  ])(
    'falls back to now when the Google assignment time is %s',
    (_n, assignTime) => {
      expect(backportDates(null, assignTime, def, now)).toEqual({
        assignedAt: now,
        expiresAt: at(90),
        duration: '3M',
        source: 'default',
      });
    },
  );
});
