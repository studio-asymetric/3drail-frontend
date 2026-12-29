import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildJourney, JourneyAnimator } from '../data/journeyService';
import { encodePolyline } from '../data/routeService';

describe('a train drawn behind its timetable', () => {
  afterEach(() => vi.useRealTimers());

  const t0 = 1_800_000_000;
  // 55 km in 1250 s: a fast train at 160 km/h, the speed that never caught up (Ex 620)
  const raw = {
    n: '620',
    sig: 'fast',
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.5, lng: 17.0 },
    ]),
    ok: true,
    at: [0, 55000] as Array<number | null>,
    stops: [
      [0, null, t0, 0, 1],
      [55000, t0 + 1250, null, 1, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };
  const report = (delayMinutes: number) => [
    { trainNumber: '620', delayMinutes, rosterOrderCurrentStation: 0, departureConfirmed: true },
  ];

  const start = () => {
    vi.useFakeTimers();
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['620', buildJourney(raw)!]]));
    return animator;
  };
  const behind = (animator: JourneyAnimator, seconds: number) => {
    const now = (t0 + seconds) * 1000;
    vi.setSystemTime(now);
    const shown = animator.position('620', now)!.along;
    return animator.target('620', now)! - shown;
  };

  it('catches up within half a minute when its delay drops, without jumping or overshooting', () => {
    const animator = start();
    vi.setSystemTime((t0 + 400) * 1000);
    animator.update(report(2));
    behind(animator, 400);
    animator.update(report(0));
    let last = behind(animator, 400.04);
    expect(last).toBeGreaterThan(4000);
    for (let seconds = 400.08; seconds <= 430; seconds += 0.04) {
      const gap = behind(animator, seconds);
      expect(gap).toBeGreaterThanOrEqual(-0.01);
      expect(last - gap).toBeLessThan(50);
      last = gap;
    }
    expect(last).toBeLessThan(50);
  });

  it('is put where it is now after the page was in the background', () => {
    const animator = start();
    vi.setSystemTime((t0 + 400) * 1000);
    animator.update(report(0));
    behind(animator, 400);
    expect(behind(animator, 500)).toBeCloseTo(0, 1);
  });
});
