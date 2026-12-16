import { describe, expect, it } from 'vitest';
// @ts-expect-error node types are not in this tsconfig
import fs from 'node:fs';
// @ts-expect-error node types are not in this tsconfig
import os from 'node:os';
// @ts-expect-error node types are not in this tsconfig
import path from 'node:path';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { createLegChecks, legKey, legsOf, spliceLegs } from '../../proxy/legChecks.mjs';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { meters } from '../../proxy/detailLegs.mjs';

const points = [
  { lat: 48.7, lng: 18.8 },
  { lat: 48.71, lng: 18.8 },
  { lat: 48.72, lng: 18.8 },
];
const line: [number, number][] = [
  [48.7, 18.8],
  [48.71, 18.8],
  [48.72, 18.8],
];
const located = [0, Math.round(meters(line[0], line[1])), Math.round(meters(line[0], line[2]))];
/** The first leg by way of a loop to the east. */
const loop: [number, number][] = [
  [48.7, 18.8],
  [48.705, 18.808],
  [48.71, 18.8],
];
const fixes = (key: string) => (key === legKey(points[0], points[1]) ? loop : null);

describe('spliceLegs', () => {
  it('puts the corrected leg in and moves the stops after it', () => {
    const out = spliceLegs(points, line, located, fixes)!;
    expect(out.line).toEqual([...loop, line[2]]);
    const grown = meters(loop[0], loop[1]) + meters(loop[1], loop[2]) - located[1];
    expect(out.located[0]).toBe(0);
    expect(out.located[1]).toBeCloseTo(located[1] + grown, -1);
    expect(out.located[2]).toBeCloseTo(located[2]! + grown, -1);
  });

  it('leaves a route that already has the correction', () => {
    const out = spliceLegs(points, line, located, fixes)!;
    expect(spliceLegs(points, out.line, out.located, fixes)).toBeNull();
  });
});

describe('createLegChecks', () => {
  it('checks each leg once and reports the corrected ones', async () => {
    const file = path.join(os.tmpdir(), `leg-checks-test-${Date.now()}.json`);
    fs.rmSync(file, { force: true });
    const asked: number[] = [];
    let done: (keys: string[]) => void = () => undefined;
    const fixed = new Promise<string[]>((resolve) => (done = resolve));
    const checks = createLegChecks({
      file,
      pauseMs: 1,
      onFixed: (keys: string[]) => done(keys),
      run: async (guides: unknown[]) => {
        asked.push(guides.length);
        return [{ line: loop, stray: 500 }, { line: null, stray: 10 }];
      },
    });
    checks.add(legsOf(points, line, located));
    expect(await fixed).toEqual([legKey(points[0], points[1])]);
    checks.add(legsOf(points, line, located));
    expect(asked).toEqual([2]);
    expect(checks.fix(legKey(points[0], points[1]))).toEqual(loop);
    expect(checks.fix(legKey(points[1], points[2]))).toBeNull();
  });
});
