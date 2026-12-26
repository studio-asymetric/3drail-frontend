/**
 * How late Slovak trains were, kept on disk for every day they ran.
 *
 * Nothing is fetched for this. It reads what the proxy already has:
 * - the position feed (gtall): the delay at the station each train last reported from,
 * - a train's stop list (TrainDetail): the real times at every stop it has already passed.
 * The stop list wins when both know a station.
 *
 * One gzipped JSON file per run date and train-number bucket (`2026-12-26/07.json.gz`), so asking
 * about one train reads one small file per day. A run date is the day the train left its first
 * station, so an overnight train stays one run. Days older than the limit are deleted.
 *
 * A failure here is logged and swallowed: it must never reach the live map.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { isNonStopName, normalizeStationName } from './trainDetail.mjs';

const gunzip = promisify(zlib.gunzip);

const FORMAT_VERSION = 1;
const BUCKETS = 32;
const SAVE_DELAY_MS = 60_000;
/** A stop list counts for the run the feed showed within this time (the hourly sync, with room). */
const RUN_MEMORY_MS = 2 * 3600 * 1000;
const DEFAULT_KEEP_DAYS = 400;
const DEFAULT_WINDOW_DAYS = 60;
const MAX_TRAINS_PER_FILE = 500;
const MAX_STATIONS_PER_TRAIN = 200;
const DAY_DIR = /^\d{4}-\d{2}-\d{2}$/;
/** Where an observation came from: the higher one is not overwritten by the lower. */
const FROM_FEED = 0;
const FROM_STOPS = 1;

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Bratislava',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const bucketOf = (train) => String((Number(String(train).replace(/\D/g, '')) || 0) % BUCKETS).padStart(2, '0');

function clockMinutes(text) {
  const match = /(\d{1,2}):(\d{2})/.exec(String(text ?? ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Minutes late from two clock times, across midnight too; null when either is missing. */
function lateness(planned, real) {
  const p = clockMinutes(planned);
  const r = clockMinutes(real);
  if (p == null || r == null) return null;
  let diff = r - p;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}

/** `Popis` is "(26.12.2026 09:37) Žilina -> Bratislava hl.st. (26.12.2026 12:05)". */
export function runOf(item) {
  const match = /^\s*\((\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})\)/.exec(String(item?.Popis ?? ''));
  if (!match) return null;
  const [, day, month, year, hour, minute] = match;
  return {
    day: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`,
    start: Number(hour) * 60 + Number(minute),
  };
}

/** Minutes from the run's first departure to a planned clock time: the order of its stations. */
function sinceStart(run, planned) {
  const minutes = clockMinutes(planned);
  if (minutes == null) return null;
  const since = (minutes - run.start + 1440) % 1440;
  // a planned time just before the first departure is the start, not a day later
  return since > 1380 ? 0 : since;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export function createDelayHistory({ dir, log = () => undefined, keepDays = DEFAULT_KEEP_DAYS, now = Date.now }) {
  const keep = Number.isFinite(keepDays) && keepDays >= 1 ? Math.floor(keepDays) : DEFAULT_KEEP_DAYS;
  /** "day/bucket" -> { day, bucket, trains: { number: { station: [delay, order, source] } }, dirty } */
  const shards = new Map();
  /** train number -> { day, start, seenAt }: the run the feed last showed */
  const runs = new Map();
  let saveTimer = null;
  let prunedDay = '';

  const failed = (what, error) => log(`Delay history ${what} failed: ${error instanceof Error ? error.message : error}`);
  const today = () => dayFormat.format(now());
  const daysAgo = (count) => new Date(Date.parse(`${today()}T12:00:00Z`) - count * 86_400_000).toISOString().slice(0, 10);
  const fileOf = (day, bucket) => path.join(dir, day, `${bucket}.json.gz`);

  const parse = (buffer) => {
    const saved = JSON.parse(buffer.toString('utf8'));
    if (saved?.v !== FORMAT_VERSION || !saved.trains) throw new Error('unknown format');
    return saved.trains;
  };

  const shardFor = (day, train) => {
    const bucket = bucketOf(train);
    const key = `${day}/${bucket}`;
    let shard = shards.get(key);
    if (shard) return shard;
    let trains = {};
    const file = fileOf(day, bucket);
    try {
      trains = parse(zlib.gunzipSync(fs.readFileSync(file)));
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        // keep the unreadable file for a look, instead of writing over it
        failed(`read of ${file}`, error);
        try {
          fs.renameSync(file, `${file}.bad`);
        } catch {
          // it stays where it is
        }
      }
    }
    shard = { day, bucket, trains, dirty: false };
    shards.set(key, shard);
    return shard;
  };

  const prune = () => {
    const day = today();
    if (prunedDay === day) return;
    prunedDay = day;
    const oldest = daysAgo(keep);
    try {
      for (const name of fs.readdirSync(dir)) {
        if (DAY_DIR.test(name) && name < oldest) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') failed('clean-up', error);
    }
  };

  /** Write what changed. Each file is replaced whole, so a crash leaves the old one. */
  const flush = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    const recent = daysAgo(2);
    for (const [key, shard] of shards) {
      if (shard.dirty) {
        try {
          const file = fileOf(shard.day, shard.bucket);
          const temp = `${file}.${process.pid}.tmp`;
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(temp, zlib.gzipSync(JSON.stringify({ v: FORMAT_VERSION, trains: shard.trains })));
          fs.renameSync(temp, file);
          shard.dirty = false;
        } catch (error) {
          failed('save', error); // still dirty: tried again with the next change
        }
      }
      if (!shard.dirty && shard.day < recent) shards.delete(key);
    }
    prune();
  };

  const scheduleSave = () => {
    if (saveTimer) return;
    saveTimer = setTimeout(flush, SAVE_DELAY_MS);
    saveTimer.unref?.();
  };

  const put = (train, run, station, delay, order, source) => {
    const shard = shardFor(run.day, train);
    let stations = shard.trains[train];
    if (!stations) {
      if (Object.keys(shard.trains).length >= MAX_TRAINS_PER_FILE) return;
      stations = shard.trains[train] = Object.create(null);
    }
    const old = stations[station];
    if (old ? old[2] > source : Object.keys(stations).length >= MAX_STATIONS_PER_TRAIN) return;
    if (old && old[0] === delay && old[1] === order && old[2] === source) return;
    stations[station] = [delay, order, source];
    shard.dirty = true;
    scheduleSave();
  };

  /** Read one train's runs, newest first, without holding up other requests. */
  const readRuns = async (train, window) => {
    const bucket = bucketOf(train);
    const out = [];
    for (let back = 1; back <= window; back += 1) {
      const day = daysAgo(back);
      let trains = shards.get(`${day}/${bucket}`)?.trains;
      if (!trains) {
        try {
          trains = parse(await gunzip(await fs.promises.readFile(fileOf(day, bucket))));
        } catch (error) {
          if (error?.code !== 'ENOENT') failed(`read of ${day}`, error);
          continue;
        }
      }
      if (trains[train]) out.push({ day, stations: Object.entries(trains[train]) });
    }
    return out;
  };

  return {
    flush,

    /** One gtall payload: the delay at the station each train last reported from. */
    observeFeed(trains) {
      try {
        const at = now();
        for (const item of Array.isArray(trains) ? trains : []) {
          const train = String(item?.CisloVlaku ?? '').trim();
          const run = runOf(item);
          if (!/^\d{1,8}$/.test(train) || !run) continue;
          runs.set(train, { ...run, seenAt: at });
          const station = String(item.InfoZoStanice ?? '').trim();
          const order = sinceStart(run, String(item.CasPlan ?? '').split(/\s+/)[1]);
          const delay = Number(item.Meska);
          if (!station || isNonStopName(station) || order == null || item.Meska == null || !Number.isFinite(delay)) continue;
          put(train, run, station, Math.round(delay), order, FROM_FEED);
        }
        for (const [train, run] of runs) {
          if (at - run.seenAt > RUN_MEMORY_MS) runs.delete(train);
        }
      } catch (error) {
        failed('feed update', error);
      }
    },

    /** One train's stop list: the real times at the passenger stops already behind it. */
    observeStops(train, stops) {
      try {
        const run = runs.get(String(train));
        if (!run || now() - run.seenAt > RUN_MEMORY_MS || !Array.isArray(stops)) return;
        for (const stop of stops) {
          if (stop.kind !== 'stop' || stop.foreign || !stop.name || stop.state === 'ahead') continue;
          const arrival = lateness(stop.scheduledArrival, stop.arrival);
          // while the train stands at a station, its departure time there is still an estimate
          const departure = stop.state === 'passed' ? lateness(stop.scheduledDeparture, stop.departure) : null;
          const delay = arrival ?? departure;
          const order = sinceStart(run, arrival != null ? stop.scheduledArrival : stop.scheduledDeparture);
          if (delay == null || order == null) continue;
          put(String(train), run, stop.name, delay, order, FROM_STOPS);
        }
      } catch (error) {
        failed('stop list update', error);
      }
    },

    /**
     * A train's usual delay (median, minutes) over the last `days` days, today left out, with the
     * number of days behind it. At one station when `station` is given; otherwise each day counts
     * with the delay at the furthest station seen that day, and every station is listed too.
     * `delay` is null when there is no day to go by.
     */
    async usualDelay(train, { station = '', days = DEFAULT_WINDOW_DAYS } = {}) {
      const window = Math.min(keep, Math.max(1, Math.floor(Number(days)) || DEFAULT_WINDOW_DAYS));
      const history = await readRuns(String(train), window);
      const summary = (values) => ({ delay: values.length ? median(values) : null, days: values.length });
      if (station) {
        const wanted = normalizeStationName(station);
        const values = history.flatMap((run) => {
          const found = run.stations.find(([name]) => normalizeStationName(name) === wanted);
          return found ? [found[1][0]] : [];
        });
        return { train: String(train), station, window, ...summary(values) };
      }
      const furthest = history.map((run) => run.stations.reduce((a, b) => (b[1][1] >= a[1][1] ? b : a))[1][0]);
      const byStation = new Map();
      for (const run of history) {
        for (const [name, [delay, order]] of run.stations) {
          // newest day first: its timetable decides the order of the stations
          const entry = byStation.get(name) ?? { order, values: [] };
          entry.values.push(delay);
          byStation.set(name, entry);
        }
      }
      const stations = [...byStation]
        .sort((a, b) => a[1].order - b[1].order)
        .map(([name, entry]) => ({ station: name, ...summary(entry.values) }));
      return { train: String(train), window, ...summary(furthest), stations };
    },
  };
}
