// @vitest-environment node
// @ts-expect-error the project has no Node type declarations
import fs from 'node:fs';
// @ts-expect-error the project has no Node type declarations
import os from 'node:os';
// @ts-expect-error the project has no Node type declarations
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { createDelayHistory, runOf } from '../../proxy/delayHistory.mjs';

let dir = '';
let clock = 0;
let logs: string[] = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'delay-history-'));
  clock = Date.parse('2026-12-20T12:00:00Z');
  logs = [];
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const open = (options = {}) =>
  createDelayHistory({ dir, now: () => clock, log: (line: string) => logs.push(line), ...options });

const feed = (date: string, delay: number, station = 'Trnava', planned = '09:40', train = '611') => ({
  CisloVlaku: train,
  Popis: `(${date} 09:00) Bratislava hlavná stanica -> Košice (${date} 13:53)`,
  InfoZoStanice: station,
  CasPlan: `${date} ${planned}`,
  Meska: delay,
});

const stop = (name: string, planned: string, real: string, state = 'passed', kind = 'stop') => ({
  name,
  scheduledArrival: planned,
  scheduledDeparture: planned,
  arrival: real,
  departure: real,
  state,
  kind,
});

const onDay = (day: number) => {
  clock = Date.parse(`2026-12-${day}T12:00:00Z`);
  return `${day}.12.2026`;
};

describe('delay history', () => {
  it('keeps one value per train, day and station, and survives a restart', async () => {
    const first = open();
    first.observeFeed([feed(onDay(20), 3)]);
    first.observeFeed([feed('20.12.2026', 7)]);
    first.flush();
    onDay(21);
    expect(await open().usualDelay('611', { station: 'trnava' })).toMatchObject({ delay: 7, days: 1 });
    expect(logs).toEqual([]);
  });

  it('adds to a day already on disk after a restart', async () => {
    const first = open();
    first.observeFeed([feed(onDay(20), 2)]);
    first.flush();
    const second = open();
    second.observeFeed([feed('20.12.2026', 9, 'Žilina', '11:30')]);
    second.flush();
    onDay(21);
    const result = await open().usualDelay('611');
    expect(result.stations).toEqual([
      { station: 'Trnava', delay: 2, days: 1 },
      { station: 'Žilina', delay: 9, days: 1 },
    ]);
    // the day counts with the furthest station seen
    expect(result).toMatchObject({ delay: 9, days: 1 });
  });

  it('gives the median over the days, leaving today out', async () => {
    const history = open();
    [2, 30, 4, 5].forEach((delay, i) => history.observeFeed([feed(onDay(20 + i), delay)]));
    history.observeFeed([feed(onDay(24), 100)]);
    expect(await history.usualDelay('611', { station: 'Trnava' })).toMatchObject({ delay: 5, days: 4 });
    expect(await history.usualDelay('611', { station: 'Trnava', days: 2 })).toMatchObject({ delay: 5, days: 2 });
    expect(await history.usualDelay('999')).toMatchObject({ delay: null, days: 0, stations: [] });
  });

  it('takes real times from a stop list, over the feed, and only for stops behind the train', async () => {
    const history = open();
    history.observeFeed([feed(onDay(20), 1)]);
    history.observeStops('611', [
      stop('Trnava', '09:40', '09:46'),
      stop('Leopoldov', '09:55', '09:55', 'passed', 'pass'),
      stop('Trenčín', '10:30', '10:42', 'current'),
      stop('Žilina', '11:30', '11:50', 'ahead'),
    ]);
    history.observeFeed([feed('20.12.2026', 2)]);
    history.flush();
    onDay(21);
    expect((await history.usualDelay('611')).stations).toEqual([
      { station: 'Trnava', delay: 6, days: 1 },
      { station: 'Trenčín', delay: 12, days: 1 },
    ]);
  });

  it('keeps a run past midnight on the day it started', async () => {
    const history = open();
    clock = Date.parse('2026-12-20T22:30:00Z');
    history.observeFeed([
      { ...feed('20.12.2026', 0, 'Kysak', '23:50'), Popis: '(20.12.2026 22:00) Bratislava -> Humenné (21.12.2026 05:00)' },
    ]);
    clock = Date.parse('2026-12-20T23:30:00Z');
    history.observeStops('611', [stop('Humenné', '23:55', '00:05')]);
    onDay(21);
    expect((await history.usualDelay('611', { station: 'Humenné' })).delay).toBe(10);
  });

  it('records nothing from a stop list without a run in the feed, or a feed row without a date', async () => {
    const history = open();
    onDay(20);
    history.observeStops('611', [stop('Trnava', '09:40', '09:46')]);
    history.observeFeed([{ CisloVlaku: '611', InfoZoStanice: 'Trnava', Meska: 4 }, null]);
    history.flush();
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(runOf({ Popis: 'no date' })).toBeNull();
  });

  it('deletes days past the limit', () => {
    const history = open({ keepDays: 3 });
    for (const day of [10, 17, 20]) {
      history.observeFeed([feed(onDay(day), 1)]);
      history.flush();
    }
    expect(fs.readdirSync(dir).sort()).toEqual(['2026-12-17', '2026-12-20']);
  });

  it('logs and carries on when the disk fails or a file is damaged', async () => {
    const blocked = path.join(dir, 'file');
    fs.writeFileSync(blocked, '');
    const failing = createDelayHistory({ dir: blocked, now: () => clock, log: (line: string) => logs.push(line) });
    failing.observeFeed([feed(onDay(20), 1)]);
    expect(() => failing.flush()).not.toThrow();
    expect(logs.join()).toContain('save failed');

    const history = open();
    history.observeFeed([feed('20.12.2026', 1)]);
    history.flush();
    const folder = path.join(dir, '2026-12-20');
    const [name] = fs.readdirSync(folder);
    fs.writeFileSync(path.join(folder, name), 'half a fi');
    const next = open();
    next.observeFeed([feed('20.12.2026', 5)]);
    next.flush();
    onDay(21);
    expect((await next.usualDelay('611', { station: 'Trnava' })).delay).toBe(5);
    expect(fs.readdirSync(folder).sort()).toEqual([name, `${name}.bad`]);
  });
});
