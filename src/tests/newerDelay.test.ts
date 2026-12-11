import { describe, expect, it, vi } from 'vitest';
import { buildJourney, JourneyAnimator } from '../data/journeyService';
import { encodePolyline } from '../data/routeService';

const t0 = 1_800_000_000;
// 0 → 11 km (a station) → 22 km, five minutes a leg
const journey = (est: Array<[number, number, number]>, estDelay: number) =>
  buildJourney({
    n: '619',
    sig: 'newer',
    ok: true,
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.2, lng: 17.0 },
    ]),
    at: [0, 11000, 22000],
    stops: [
      [0, null, t0, 0, 1],
      [11000, t0 + 300, t0 + 360, 1, 1],
      [22000, t0 + 660, null, 2, 1],
    ],
    est,
    estDelay,
  })!;

/** Metres along at `seconds` after the start, with the live feed reporting `delay` minutes. */
const along = (est: Array<[number, number, number]>, estDelay: number, delay: number, seconds: number) => {
  vi.useFakeTimers();
  vi.setSystemTime((t0 + seconds) * 1000);
  const animator = new JourneyAnimator();
  animator.setJourneys(new Map([['619', journey(est, estDelay)]]));
  animator.update([{ trainNumber: '619', delayMinutes: delay, rosterOrderCurrentStation: 0 }]);
  const result = animator.target('619', (t0 + seconds) * 1000)!;
  vi.useRealTimers();
  return result;
};

const onTime: Array<[number, number, number]> = [[1, 0, 0]];

describe('a delay reported after the estimates were read', () => {
  it('holds the train back: it is not at the station on the timetable', () => {
    expect(along(onTime, 0, 0, 310)).toBeCloseTo(11000, -1);
    expect(along(onTime, 0, 4, 310)).toBeLessThan(5000);
    expect(along(onTime, 0, 4, 560)).toBeCloseTo(11000, -1);
  });

  it('is not added when the estimates already expect it, or were read with it', () => {
    // estimates: 4 minutes late at the station
    const late: Array<[number, number, number]> = [[1, 240, 240]];
    expect(along(late, 0, 4, 560)).toBeCloseTo(11000, -1);
    // read while the feed already said 4: ZSR expects the time to be made up
    expect(along(onTime, 240, 4, 310)).toBeCloseTo(11000, -1);
  });
});
