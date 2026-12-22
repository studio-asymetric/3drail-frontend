import { describe, expect, it } from 'vitest';
import { buildJourney, detailJourney, JourneyAnimator, pointAtAlong } from '../data/journeyService';
import { encodePolyline } from '../data/routeService';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { createDetailRoutes } from '../../proxy/detailRoute.mjs';

const t0 = 1_800_000_000;
const raw = {
  n: '5',
  sig: 'detail',
  line: encodePolyline([
    { lat: 48.0, lng: 17.0 },
    { lat: 48.2, lng: 17.0 },
  ]),
  ok: true,
  at: [0, 11000, 22000] as Array<number | null>,
  stops: [
    [0, null, t0, 0, 1],
    [11000, t0 + 300, t0 + 360, 1, 1],
    [22000, t0 + 660, null, 2, 1],
  ] as Array<[number, number | null, number | null, number, number?]>,
};
// the same way with a bend: longer than the straight coarse line
const detail = {
  line: encodePolyline([
    { lat: 48.0, lng: 17.0 },
    { lat: 48.05, lng: 17.02 },
    { lat: 48.1, lng: 17.0 },
    { lat: 48.2, lng: 17.0 },
  ]),
  at: [0, 2, 3],
};

describe('detailed route', () => {
  it('moves stops with their points onto the new line', () => {
    const coarse = buildJourney(raw)!;
    const result = detailJourney(coarse, detail)!;
    const middle = result.journey.stops[1].along;
    expect(middle).toBeGreaterThan(coarse.stops[1].along + 200);
    expect(pointAtAlong(result.journey, middle).lat).toBeCloseTo(48.1, 3);
    expect(result.journey.stops[2].along).toBeCloseTo(result.journey.cum[3], 0);
  });

  it('keeps the train where it was when the line is swapped, and after the next list', () => {
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['5', buildJourney(raw)!]]));
    animator.update([{ trainNumber: '5', delayMinutes: 0, rosterOrderCurrentStation: 1 }]);
    const stopped = (t0 + 330) * 1000;
    expect(animator.position('5', stopped)!.lat).toBeCloseTo(48.1, 2);
    expect(animator.setDetail('detail', detail)).toBe(true);
    expect(animator.position('5', stopped)!.lat).toBeCloseTo(48.1, 2);
    animator.setJourneys(new Map([['5', buildJourney(raw)!]]));
    expect(animator.journey('5')!.detailed).toBe(true);
  });

  it('traces a leg once and keeps the coarse line where that fails', async () => {
    let jobs = 0;
    const routes = createDetailRoutes({
      file: 'no-such-folder/legs.json',
      cacheDir: 'no-such-folder',
      trace: async (guides: number[][][]) => {
        jobs += guides.length;
        return guides.map((guide, i) => (i === 0 ? [guide[0], [48.05, 17.02], guide[guide.length - 1]] : null));
      },
    });
    const input = {
      points: [
        { lat: 48.0, lng: 17.0 },
        { lat: 48.1, lng: 17.0 },
        { lat: 48.2, lng: 17.0 },
      ],
      line: [
        [48.0, 17.0],
        [48.2, 17.0],
      ],
      located: [0, 11057, 22115],
    };
    const first = await routes.get('a', input);
    expect(first).toMatchObject({ legs: 2, coarse: 1, at: [0, 2, 3] });
    await routes.get('b', input);
    expect(jobs).toBe(2);
  });

  it('tells the tracer which leg ends are only run through, and keeps those legs apart', async () => {
    const seen: boolean[][][] = [];
    const routes = createDetailRoutes({
      file: 'no-such-folder/legs.json',
      cacheDir: 'no-such-folder',
      trace: async (guides: number[][][], passes: boolean[][]) => {
        seen.push(passes);
        return guides.map(() => null);
      },
    });
    const base = {
      points: [
        { lat: 48.0, lng: 17.0 },
        { lat: 48.1, lng: 17.0 },
        { lat: 48.2, lng: 17.0 },
      ],
      line: [
        [48.0, 17.0],
        [48.2, 17.0],
      ],
      located: [0, 11057, 22115],
    };
    await routes.get('stops', base);
    await routes.get('runs-through', { ...base, passes: [false, true, false] });
    // the same legs again with the middle point only run through: traced again, not taken from the first
    expect(seen).toEqual([
      [
        [false, false],
        [false, false],
      ],
      [
        [false, true],
        [true, false],
      ],
    ]);
  });
});
