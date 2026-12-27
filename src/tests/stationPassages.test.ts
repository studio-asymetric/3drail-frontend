// @vitest-environment node
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain module of the proxy
import { passagesFromOverpass } from '../../proxy/stationPassages.mjs';

/** Points in metres east and north of a spot in Slovakia. */
const at = ([x, y]: number[]) => ({
  lon: 19 + x / (111_320 * Math.cos((48 * Math.PI) / 180)),
  lat: 48 + y / 110_540,
});
const way = (tags: Record<string, string>, line: number[][]) => ({ type: 'way', tags, geometry: line.map(at) });
const underpass = (line: number[][]) => way({ highway: 'footway', tunnel: 'yes', layer: '-1' }, line);
const stairs = (line: number[][]) => way({ highway: 'steps' }, line);
const lift = (point: number[]) => ({ type: 'node', tags: { highway: 'elevator' }, ...at(point) });

type Feature = { properties: { kind: string }; geometry: { type: string; coordinates: number[][] } };
const read = (elements: unknown[]): Feature[] => passagesFromOverpass({ elements }).features;
const kinds = (elements: unknown[]) => read(elements).map((feature) => feature.properties.kind).sort();
const metersNorth = (point: number[]) => (point[1] - 48) * 110_540;
const metersEast = (point: number[]) => (point[0] - 19) * 111_320 * Math.cos((48 * Math.PI) / 180);

describe('underpasses, stairs and lifts from OpenStreetMap', () => {
  it('keeps an underpass with stairs, and every piece joined to it', () => {
    const elements = [
      underpass([[0, 0], [0, 40]]),
      underpass([[0, 40], [0, 80]]),
      stairs([[0, 20], [12, 20]]),
    ];
    expect(kinds(elements)).toEqual(['stairs', 'underpass', 'underpass']);
  });

  it('drops a path under the tracks that leads to no platform', () => {
    expect(kinds([underpass([[0, 0], [0, 40]]), stairs([[60, 20], [70, 20]])])).toEqual([]);
  });

  it('starts side stairs at the edge of the underpass, whichever way they were drawn', () => {
    for (const line of [[[0, 20], [12, 20]], [[12, 20], [0, 20]]]) {
      const steps = read([underpass([[0, 0], [0, 40]]), stairs(line)]).find((f) => f.properties.kind === 'stairs');
      const east = steps!.geometry.coordinates.map(metersEast);
      expect(Math.min(...east)).toBeCloseTo(2.1, 0);
      expect(Math.max(...east)).toBeCloseTo(12, 0);
    }
  });

  it('leaves stairs that carry on straight from the end whole', () => {
    const steps = read([underpass([[0, 0], [0, 40]]), stairs([[0, 40], [0, 50]])]).find(
      (f) => f.properties.kind === 'stairs'
    );
    expect(Math.min(...steps!.geometry.coordinates.map(metersNorth))).toBeCloseTo(40, 0);
  });

  it('takes the short turn to a lift as its landing', () => {
    const features = read([underpass([[0, 0], [0, 40], [5, 40]]), lift([5, 40])]);
    const landing = features.find((f) => f.properties.kind === 'underpass-landing');
    const main = features.find((f) => f.properties.kind === 'underpass');
    expect(landing!.geometry.coordinates).toHaveLength(2);
    expect(main!.geometry.coordinates).toHaveLength(2);
    expect(features.find((f) => f.properties.kind === 'lift')!.geometry.type).toBe('Point');
  });

  it('refuses an answer that was cut short', () => {
    expect(() => passagesFromOverpass({ elements: [], remark: 'runtime error: Query timed out' })).toThrow();
  });
});
