import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module
import { readShapes, readStopTimes } from '../../proxy/regions/compactTimetable.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compact-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const write = (name: string, lines: string[], eol = '\n') => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `\uFEFF${lines.join(eol)}${eol}`);
  return file;
};

describe('compact timetable', () => {
  it('keeps the stops of each trip in sequence order, whatever order the file has', () => {
    const file = write(
      'stop_times.txt',
      [
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
        'a,08:10:00,08:11:00,S2,2',
        'b,24:05:00,,S1,1',
        'a,,08:00:30,"S,1",1',
        'skipped,09:00:00,09:00:00,S9,1',
        'b,,25:00:00,S2,3',
      ],
      '\r\n'
    );
    const times = readStopTimes(file, new Map([['a', {}], ['b', {}], ['empty', {}]]));
    expect(times.stops('a')).toEqual([
      { seq: 1, stopId: 'S,1', arr: null, dep: 28830 },
      { seq: 2, stopId: 'S2', arr: 29400, dep: 29460 },
    ]);
    expect(times.span('a')).toEqual([28830, 29400]);
    expect(times.span('b')).toEqual([86700, 90000]);
    expect(times.count('empty')).toBe(0);
    expect(times.stops('empty')).toEqual([]);
  });

  it('reads files longer than one piece without losing rows or accents', () => {
    const rows = Array.from({ length: 60_000 }, (_, i) => `t,08:00:00,08:00:00,Říčany${i % 7},${i + 1}`);
    const file = write('long.txt', ['trip_id,arrival_time,departure_time,stop_id,stop_sequence', ...rows]);
    const stops = readStopTimes(file, new Map([['t', {}]])).stops('t');
    expect(stops).toHaveLength(60_000);
    expect(stops.every((s: { stopId: string; seq: number }, i: number) => s.stopId === `Říčany${i % 7}` && s.seq === i + 1)).toBe(true);
  });

  it('keeps shape points in sequence order', () => {
    const file = write('shapes.txt', [
      'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
      'y,50.2,14.2,2',
      'x,49.1,16.1,1',
      'y,50.1,14.1,1',
    ]);
    const shapes = readShapes(file);
    expect(shapes.ids()).toEqual(['y', 'x']);
    expect(shapes.points('y')).toEqual([[50.1, 14.1], [50.2, 14.2]]);
    expect(shapes.points('none')).toBeNull();
  });
});
