import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { regionFromPath, regionModes } from '../region';
import { trainLabel } from '../data/trainService';
// @ts-expect-error plain JS module
import { daysFrom, feedUrls, insideRun, isTrainType, stationOf, SWISS_DATA_VERSION } from '../../proxy/regions/buildSwiss.mjs';
// @ts-expect-error plain JS module
import { createSwissMap, isSwissKey, isSwissRequest, pendingAnswer } from '../../proxy/regions/swiss.mjs';
// @ts-expect-error plain JS module
import { decodeTripUpdates, delayAt, createSwissLive } from '../../proxy/regions/swissLive.mjs';
// @ts-expect-error plain JS module
import { createGtfsRegion } from '../../proxy/regions/gtfsRegion.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'swiss-test-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const Buffer: any;

describe('the Swiss page', () => {
  it('opens at /switzerland and has trains only', () => {
    expect(regionFromPath('/switzerland')).toBe('ch');
    expect(regionFromPath('/switzerland/')).toBe('ch');
    expect(regionModes('ch')).toEqual(['rail']);
  });

  it('calls a train by its line, not by the key of its run', () => {
    expect(trainLabel({ trainType: 'IC1', trainNumber: 'c10k4mmh8gdo' })).toBe('IC1');
    expect(trainLabel({ trainType: 'Ex', trainNumber: '526' })).toBe('Ex 526');
  });

  it('takes its own requests and nobody else’s', () => {
    const of = (query: string, mode: string) => isSwissRequest(new URLSearchParams(query), mode);
    expect(of('regions=ch&only=1', 'gtall')).toBe(true);
    expect(of('train=c10k4mmh8gdo', 'detail')).toBe(true);
    expect(of('train=526', 'detail')).toBe(false);
    expect(of('train=p12310', 'detail')).toBe(false);
    expect(of('regions=pid&only=1', 'gtall')).toBe(false);
    expect(of('', 'gtall')).toBe(false);
    expect(isSwissKey('c1')).toBe(false);
  });
});

describe('the Swiss timetable', () => {
  it('counts days in Swiss time, also over a change of the clocks', () => {
    expect(daysFrom(Date.parse('2026-12-31T23:30:00Z'), 3)).toEqual(['20261231', '20270101', '20270102']);
    expect(daysFrom(Date.parse('2026-10-24T22:30:00Z'), 3)).toEqual(['20261024', '20261025', '20261026']);
  });

  it('asks for the new timetable year first in December', () => {
    const years = (date: string) => feedUrls(Date.parse(date)).map((url: string) => url.match(/timetable-(\d+)/)?.[1]);
    expect(years('2026-12-28T12:00:00Z')).toEqual(['2027', '2026']);
    expect(years('2027-03-01T12:00:00Z')).toEqual(['2027']);
  });

  it('knows trains from the other route types', () => {
    expect(['2', '100', '109', '117'].every(isTrainType)).toBe(true);
    expect(['0', '3', '401', '700', '900', '1000', '1300', '1400'].some(isTrainType)).toBe(false);
  });

  it('finds the station of a platform in both ways the feed writes its ids', () => {
    expect(stationOf('8503000:0:31', 'Parent8503000')).toBe('8503000');
    expect(stationOf('ch:1:sloid:3000:4:7', 'Parentch:1:sloid:3000')).toBe('ch:1:sloid:3000');
    expect(stationOf('Parentch:1:sloid:3000', '')).toBe('ch:1:sloid:3000');
    expect(stationOf('8301307', '')).toBe('8301307');
  });

  it('follows a train only where the map has rails', () => {
    const stops = new Map([
      ['paris', { lat: 48.84, lng: 2.37 }],
      ['basel', { lat: 47.55, lng: 7.59 }],
      ['zurich', { lat: 47.38, lng: 8.54 }],
    ]);
    const rows = [['paris'], ['basel'], ['zurich']];
    expect(insideRun(rows, stops)).toEqual([['basel'], ['zurich']]);
    expect(insideRun([['paris'], ['nowhere']], stops)).toEqual([]);
  });

  it('gives boards with the real destination, and reads only the days asked for', () => {
    const write = (name: string, ...lines: string[]) => fs.writeFileSync(path.join(temp, name), `${lines.join('\n')}\n`);
    write('stops.txt', 'stop_id,stop_name,stop_lat,stop_lon', '1,Zürich HB,47.38,8.54', '2,Basel SBB,47.55,7.59');
    write('routes.txt', 'route_id,route_short_name,route_long_name,route_type,route_color', 'r,TGV,SBB,2,');
    write('calendar.txt', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date');
    write('calendar_dates.txt', 'service_id,date,exception_type', 'today,20260610,1', 'later,20260620,1');
    write('trips.txt', 'route_id,service_id,trip_id,trip_headsign,shape_id', 'r,today,a,Paris Gare de Lyon,s', 'r,later,b,Paris Gare de Lyon,s');
    write('stop_times.txt', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence', 'a,09:00:00,09:00:00,1,1', 'a,10:00:00,10:00:00,2,2', 'b,09:00:00,09:00:00,1,1', 'b,10:00:00,10:00:00,2,2');
    write('shapes.txt', 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence', 's,47.38,8.54,1', 's,47.55,7.59,2');
    const region = createGtfsRegion({
      dir: temp,
      tz: 'Europe/Zurich',
      onlyDays: ['20260609', '20260610', '20260611'],
      runKey: (trip: { id: string }, ymd: string) => `c${ymd.slice(6)}${trip.id}`,
      headsigns: true,
    });
    const eight = Date.parse('2026-06-10T06:00:00Z');
    expect(region.tripInfo('b')).toBeNull();
    expect(region.board('Zürich HB', false, eight)).toMatchObject([{ time: '09:00', code: 'TGV', destination: 'Paris Gare de Lyon', trainNumber: 'c10a' }]);
    expect(region.board('Zürich HB', true, eight)).toEqual([]);
    expect(region.board('Basel SBB', true, eight)).toMatchObject([{ time: '10:00', destination: 'Zürich HB' }]);
    expect(region.trains(eight + 90 * 60_000)[0]).toMatchObject({ CisloVlaku: 'c10a', Nazov: 'Zürich HB – Paris Gare de Lyon' });
  });
});

describe('the Swiss map’s own process', () => {
  const NOW = Date.parse('2026-06-10T06:00:00Z');
  const dataDir = path.join(temp, 'ch');
  type Child = EventEmitter & { script: string; kill: ReturnType<typeof vi.fn>; pid: number };
  let children: Child[] = [];
  let map: { handle: (...args: unknown[]) => void; stop: () => boolean; state: () => { worker: number | null; starting: boolean; building: boolean } };
  const ask = (mode = 'gtall') => {
    const res = Object.assign(new EventEmitter(), { headersSent: false, writeHead: vi.fn(), end: vi.fn() });
    map.handle({ headers: {} }, res, new URL('http://x/proxy?regions=ch'), mode);
    return res;
  };
  const running = (script: string) => children.filter((child) => child.script === script && !child.kill.mock.calls.length);
  const haveData = (days: string[], builtAt = NOW, edition = '') => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'region.json'), JSON.stringify({ version: SWISS_DATA_VERSION, days, builtAt, edition }));
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    fs.rmSync(dataDir, { recursive: true, force: true });
    children = [];
    map = createSwissMap(() => undefined, {
      dataDir,
      maxRssMb: 500,
      spawnProcess: (file: string) => {
        const child = Object.assign(new EventEmitter(), { script: path.basename(file), kill: vi.fn(), pid: 100 + children.length }) as Child;
        children.push(child);
        return child;
      },
    });
  });
  afterEach(() => {
    map.stop();
    vi.useRealTimers();
  });

  it('starts nothing until somebody looks', () => {
    haveData(daysFrom(NOW, 15));
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(children).toHaveLength(0);
  });

  it('starts once for many requests and stops when nobody is left', () => {
    haveData(daysFrom(NOW, 15));
    ask();
    ask('journeys');
    ask('stations');
    expect(children.map((child) => child.script)).toEqual(['swissWorker.mjs']);
    children[0].emit('message', { ready: true, day: '20260610' });
    expect(map.state().worker).toBe(100);
    vi.advanceTimersByTime(6 * 60_000);
    expect(children[0].kill).toHaveBeenCalled();
    expect(map.state()).toEqual({ worker: null, starting: false, building: false });
  });

  it('makes the timetable first when there is none, then starts', () => {
    expect(ask('stations').writeHead).toHaveBeenCalledWith(202, expect.anything());
    ask();
    expect(children.map((child) => child.script)).toEqual(['buildSwiss.mjs']);
    haveData(daysFrom(NOW, 15));
    children[0].emit('exit', 0);
    expect(children.map((child) => child.script)).toEqual(['buildSwiss.mjs', 'swissWorker.mjs']);
  });

  it('does not download again and again when that fails', () => {
    ask();
    children[0].emit('exit', 1);
    ask();
    vi.advanceTimersByTime(60_000);
    ask();
    expect(children).toHaveLength(1);
    vi.advanceTimersByTime(30 * 60_000);
    ask();
    expect(children).toHaveLength(2);
  });

  it('is stopped above its memory limit and left alone for a while', () => {
    haveData(daysFrom(NOW, 15));
    ask();
    children[0].emit('message', { ready: true, day: '20260610' });
    children[0].emit('message', { rssMb: 499 });
    expect(children[0].kill).not.toHaveBeenCalled();
    children[0].emit('message', { rssMb: 501 });
    expect(children[0].kill).toHaveBeenCalledWith('SIGKILL');
    children[0].emit('exit', null);
    ask();
    expect(children).toHaveLength(1);
    vi.advanceTimersByTime(2 * 60_000 + 1);
    ask();
    expect(children).toHaveLength(2);
  });

  it('changes over at midnight without a gap', () => {
    haveData(daysFrom(NOW, 15));
    ask();
    children[0].emit('message', { ready: true, day: '20260609' }); // read yesterday
    ask();
    expect(running('swissWorker.mjs')).toHaveLength(2);
    expect(map.state().worker).toBe(100);
    children[1].emit('message', { ready: true, day: '20260610' });
    expect(children[0].kill).toHaveBeenCalled();
    expect(map.state().worker).toBe(101);
  });

  it('makes the timetable again when the live reports belong to a newer edition', () => {
    haveData(daysFrom(NOW, 15), NOW, '20260608');
    ask();
    children[0].emit('message', { ready: true, day: '20260610' });
    children[0].emit('message', { edition: '20260604' });
    children[0].emit('message', { edition: '20260608' });
    expect(children).toHaveLength(1);
    children[0].emit('message', { edition: '20260611' });
    children[0].emit('message', { edition: '20260611' });
    expect(children.map((child) => child.script)).toEqual(['swissWorker.mjs', 'buildSwiss.mjs']);
  });

  it('tells the page to ask again while it starts', () => {
    expect(pendingAnswer('journeys').etag).toBe('"building"');
    expect(pendingAnswer('osm')).toMatchObject({ status: 202, body: { status: 'building' } });
  });
});

describe('delays of Swiss trains', () => {
  // the few protocol buffer pieces the feed is made of
  const varint = (n: number): number[] => {
    let rest = BigInt.asUintN(64, BigInt(n));
    const out: number[] = [];
    while (rest > 127n) {
      out.push(Number(rest & 127n) | 128);
      rest >>= 7n;
    }
    return [...out, Number(rest)];
  };
  const num = (field: number, n: number) => [...varint(field * 8), ...varint(n)];
  const part = (field: number, body: number[]) => [...varint(field * 8 + 2), ...varint(body.length), ...body];
  const text = (field: number, value: string) => part(field, [...new TextEncoder().encode(value)]);
  const stop = (seq: number, arr: number | null, dep: number | null) =>
    part(2, [...num(1, seq), ...(arr == null ? [] : part(2, num(1, arr))), ...(dep == null ? [] : part(3, num(1, dep)))]);
  const trip = (id: string, original: string, stops: number[][], relation = 0) =>
    part(2, [...text(1, `${id}|x`), ...part(3, [...part(1, [...text(1, id), ...text(2, '09:00:00'), ...text(3, '20260610'), ...num(4, relation), ...text(8, original)]), ...stops.flat()])]);
  const feed = (version: string, at: number, ...trips: number[][]) => Buffer.from([...part(1, [...text(1, '2.0'), ...num(3, at / 1000), ...text(4, version)]), ...trips.flat()]);

  const NOW = Date.parse('2026-06-10T07:30:00Z'); // 9:30 in Zürich
  const dir = path.join(temp, 'delays');
  const write = (name: string, ...lines: string[]) => fs.writeFileSync(path.join(dir, name), `${lines.join('\n')}\n`);
  const regionWithLive = () => {
    fs.mkdirSync(dir, { recursive: true });
    write('stops.txt', 'stop_id,stop_name,stop_lat,stop_lon', '1,Zürich HB,47.38,8.54', '2,Olten,47.35,7.9', '3,Bern,46.95,7.44');
    write('routes.txt', 'route_id,route_short_name,route_long_name,route_type,route_color', 'r,IC1,SBB,2,');
    write('calendar.txt', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date');
    write('calendar_dates.txt', 'service_id,date,exception_type', 's,20260610,1');
    write('trips.txt', 'route_id,service_id,trip_id,trip_headsign,shape_id,original_trip_id', 'r,s,a,Bern,s,op:a', 'r,s,b,Bern,s,op:b');
    write('stop_times.txt', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence', ...['a', 'b'].flatMap((id) => [`${id},09:00:00,09:00:00,1,1`, `${id},09:40:00,09:42:00,2,2`, `${id},10:00:00,10:00:00,3,3`]));
    write('shapes.txt', 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence', 's,47.38,8.54,1', 's,47.35,7.9,2', 's,46.95,7.44,3');
    const region = createGtfsRegion({ dir, tz: 'Europe/Zurich', onlyDays: ['20260610'], runKey: (t: { id: string }, ymd: string) => `c${ymd.slice(6)}${t.id}`, headsigns: true, keepLate: true });
    return { region, live: createSwissLive({ region, feedVersion: '20260608', key: '' }) };
  };
  const rowOf = (region: { trains: (at: number) => { CisloVlaku: string }[] }, key: string, at = NOW) => region.trains(at).find((row) => row.CisloVlaku === key);

  it('reads delays, early trains and cancelled ones from the feed', () => {
    const read = decodeTripUpdates(feed('20260608', NOW, trip('a', 'op:a', [stop(1, null, 0), stop(2, -30, 300)]), trip('x', '', []), trip('b', 'op:b', [], 3)), (id: string) => id !== 'x');
    expect(read).toMatchObject({ version: '20260608', at: NOW });
    expect(read.trips).toEqual([
      { tripId: 'a', original: 'op:a', date: '20260610', cancelled: false, stops: [[1, null, 0], [2, -30, 300]] },
      { tripId: 'b', original: 'op:b', date: '20260610', cancelled: true, stops: [] },
    ]);
    expect(() => decodeTripUpdates(feed('20260608', NOW, trip('a', '', [])).subarray(0, 30))).toThrow();
  });

  it('carries a delay on to the stops the feed leaves out', () => {
    const reports = [[2, 60, 120], [4, 180, null]];
    expect([1, 2, 3, 4, 5].map((seq) => delayAt(reports, seq, true))).toEqual([60, 60, 120, 180, 180]);
    expect(delayAt(reports, 2, false)).toBe(120);
    expect(delayAt([[1, -60, -60]], 1, true)).toBe(0);
  });

  it('shows a late train where it is, and only the trains with a report as reported', () => {
    const { region, live } = regionWithLive();
    live.apply(NOW);
    expect(rowOf(region, 'c10a')).toMatchObject({ Meska: 0, MeskaSek: undefined });
    live.take(feed('20260608', NOW, trip('a', 'op:a', [stop(1, null, 600), stop(3, 300, null)])));
    live.apply(NOW);
    expect(rowOf(region, 'c10a')).toMatchObject({ Meska: 10, MeskaSek: 600 });
    expect(rowOf(region, 'c10b')).toMatchObject({ Meska: 0, MeskaSek: undefined });
    expect(region.detail('c10a', NOW)).toMatchObject({ status: 'live', stops: [{ departure: '09:10' }, { arrival: '09:50', scheduledArrival: '09:40' }, { arrival: '10:05' }] });
    expect(region.board('Bern', true, NOW).map((row: { trainNumber: string; delayMinutes: number }) => [row.trainNumber, row.delayMinutes])).toEqual([['c10a', 5], ['c10b', 0]]);
  });

  it('keeps a train that is still on its way long after its last arrival should have been', () => {
    const { region, live } = regionWithLive();
    const at = NOW + 50 * 60_000; // 10:20, twenty minutes after the end
    live.take(feed('20260608', at, trip('a', 'op:a', [stop(1, null, 1800)])));
    live.apply(at);
    expect(region.trains(at).map((row: { CisloVlaku: string }) => row.CisloVlaku)).toEqual(['c10a']);
  });

  it('takes a cancelled train off the map and the boards', () => {
    const { region, live } = regionWithLive();
    live.take(feed('20260608', NOW, trip('a', 'op:a', [], 3)));
    live.apply(NOW);
    expect(rowOf(region, 'c10a')).toBeUndefined();
    expect(region.board('Bern', true, NOW)).toHaveLength(1);
  });

  it('trusts the trip ids only within one edition of the timetable', () => {
    const { region, live } = regionWithLive();
    live.take(feed('20260611', NOW, trip('a', 'op:b', [stop(1, null, 600)])));
    live.apply(NOW);
    expect(rowOf(region, 'c10a')).toMatchObject({ Meska: 0 });
    expect(rowOf(region, 'c10b')).toMatchObject({ Meska: 10 });
  });

  it('forgets reports that have grown old', () => {
    const { region, live } = regionWithLive();
    live.take(feed('20260608', NOW - 10 * 60_000, trip('a', 'op:a', [stop(1, null, 600)])));
    live.apply(NOW);
    expect(rowOf(region, 'c10a')).toMatchObject({ MeskaSek: undefined });
  });
});
