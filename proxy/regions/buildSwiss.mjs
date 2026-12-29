/**
 * Switzerland, trains only: cuts the national GTFS timetable down to two weeks of trains and draws
 * each train's line along the rails. Runs as a process of its own (`node buildSwiss.mjs <out dir>`)
 * at the lowest priority and ends when done, so its memory and its work never touch the server.
 *
 *   data:  https://opentransportdata.swiss (timetable, GTFS)
 *   rails: ch-rails.bin, OpenStreetMap rails taken from Overture Maps (ODbL)
 *
 * The feed holds a whole year of every bus (24 million stop times, 2 GB unpacked), so its files are
 * read straight out of the zip, a line at a time, and never written to disk.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { splitCsv } from './compactTimetable.mjs';
import { createGtfsRegion, simplifyLine } from './gtfsRegion.mjs';
import { tracePattern } from './buildJmk.mjs';
import { buildRouteGraph } from '../railRoute.mjs';
import { unpackRails } from '../packRails.mjs';

export const SWISS_TZ = 'Europe/Zurich';
/** Bumped when this build changes its output, so older copies are rebuilt. */
export const SWISS_DATA_VERSION = 'ch-2';
/** How many days the copy on disk covers, yesterday included. */
const WINDOW_DAYS = 15;
/** Where ch-rails.bin has rails: trains are followed inside it and cut at its edge (Paris, Hamburg, Rome). */
export const SWISS_RAILS = { minLat: 45.65, maxLat: 48.0, minLng: 5.85, maxLng: 10.7 };
const RAILS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ch-rails.bin');

/** The map has about 2,000 stations; far fewer means the timetable was misread. */
const MIN_STATIONS = 1000;

const DAY_MS = 86_400_000;
const ymdIn = (ms) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: SWISS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ms))
    .replaceAll('-', '');

/** `count` days as YYYYMMDD, from the day before `nowMs` on. */
export function daysFrom(nowMs, count) {
  // from noon, so a change of the clocks cannot skip or repeat a day
  const today = ymdIn(nowMs);
  const noon = Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6), 12);
  return Array.from({ length: count }, (_, i) => new Date(noon + (i - 1) * DAY_MS).toISOString().slice(0, 10).replaceAll('-', ''));
}

/** Trains in the extended route types the feed uses (100 railway ... 117 additional rail); 2 is plain GTFS for the same. */
export const isTrainType = (type) => Number(type) === 2 || (Number(type) >= 100 && Number(type) < 200);

/**
 * The timetable's addresses, best first. Each edition is one timetable year, and a new year starts
 * on the second Sunday of December: in December the next year's is asked for before the current one.
 */
export function feedUrls(nowMs) {
  if (process.env.CH_FEED_URL) return [process.env.CH_FEED_URL];
  const today = ymdIn(nowMs);
  const year = Number(today.slice(0, 4));
  const years = today.slice(4, 6) === '12' ? [year + 1, year] : [year];
  return years.map((y) => `https://data.opentransportdata.swiss/dataset/timetable-${y}-gtfs2020/permalink`);
}

/** Calls onRow(cells, columnOf) for every row of one file in the zip. */
async function eachZipRow(zip, name, onRow) {
  const child = spawn('unzip', ['-p', zip, name], { stdio: ['ignore', 'pipe', 'ignore'] });
  const closed = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  closed.catch(() => undefined); // reported by the await below
  let columnOf = null;
  for await (const raw of readline.createInterface({ input: child.stdout.setEncoding('utf8'), crlfDelay: Infinity })) {
    if (!raw) continue;
    // every cell of this feed is quoted: cutting at `","` is several times faster than reading each letter
    const plain = columnOf && raw.startsWith('"') && raw.endsWith('"') && !raw.includes('""');
    const cells = plain ? raw.slice(1, -1).split('","') : splitCsv(raw.replace(/^\uFEFF/, ''));
    if (columnOf) onRow(cells, columnOf);
    else columnOf = Object.fromEntries(cells.map((cell, i) => [cell, i]));
  }
  const code = await closed;
  if (code !== 0 || !columnOf) throw new Error(`${name} could not be read from the timetable (unzip ${code})`);
}

const cell = (value) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));

/** A CSV file written in pieces. */
function writer(file, header) {
  const fd = fs.openSync(file, 'w');
  let buffer = `${header}\n`;
  const flush = () => {
    fs.writeSync(fd, buffer);
    buffer = '';
  };
  return {
    row(...cells) {
      buffer += `${cells.map(cell).join(',')}\n`;
      if (buffer.length > 1 << 18) flush();
    },
    end() {
      flush();
      fs.closeSync(fd);
    },
  };
}

const inside = (stop) =>
  stop.lat >= SWISS_RAILS.minLat && stop.lat <= SWISS_RAILS.maxLat && stop.lng >= SWISS_RAILS.minLng && stop.lng <= SWISS_RAILS.maxLng;

/**
 * The station of a stop, by the feed's own parent column ("Parentch:1:sloid:3000"): how the ids are
 * put together differs between the yearly editions ("8503000:0:31", "ch:1:sloid:3000:4:7").
 */
export const stationOf = (stopId, parent) => (parent || stopId).replace(/^Parent/, '');

/** The part of a train's stops that lies on our rails: the longest run of stops inside, others cut off. */
export function insideRun(rows, stops) {
  let best = [];
  let run = [];
  for (const row of rows) {
    const stop = stops.get(row[0]);
    if (stop && inside(stop)) {
      run.push(row);
      if (run.length > best.length) best = run;
    } else run = [];
  }
  return best;
}

/** Cuts the timetable in `zip` down to the trains of the coming days, in `out`. */
export async function cutTimetable(zip, out, nowMs, log) {
  const days = daysFrom(nowMs, WINDOW_DAYS);
  const file = (name) => path.join(out, name);

  // platforms are folded into their station, whose own row wins the place
  const stops = new Map();
  const stationIds = new Map(); // stop_id -> station, where the two differ
  await eachZipRow(zip, 'stops.txt', (c, at) => {
    const raw = c[at.stop_id];
    const id = stationOf(raw, c[at.parent_station]);
    if (id !== raw) stationIds.set(raw, id);
    if (stops.has(id) && !raw.startsWith('Parent')) return;
    stops.set(id, { name: c[at.stop_name], lat: Number(c[at.stop_lat]), lng: Number(c[at.stop_lon]) });
  });
  const agencies = new Map();
  await eachZipRow(zip, 'agency.txt', (c, at) => agencies.set(c[at.agency_id], c[at.agency_name]));

  const trainRoutes = new Set();
  const routesOut = writer(file('routes.txt'), 'route_id,route_short_name,route_long_name,route_type,route_color');
  await eachZipRow(zip, 'routes.txt', (c, at) => {
    if (!isTrainType(c[at.route_type])) return;
    trainRoutes.add(c[at.route_id]);
    // the long name is where the panel reads the operator from
    routesOut.row(c[at.route_id], c[at.route_short_name], agencies.get(c[at.agency_id]) ?? '', 2, '');
  });
  routesOut.end();

  // service -> which of the days it runs, a bit for each
  const runs = new Map();
  const weekdays = days.map((d) => (new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6))).getUTCDay() + 6) % 7);
  const WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  await eachZipRow(zip, 'calendar.txt', (c, at) => {
    let mask = 0;
    days.forEach((day, i) => {
      if (c[at[WEEK[weekdays[i]]]] === '1' && day >= c[at.start_date] && day <= c[at.end_date]) mask |= 1 << i;
    });
    if (mask) runs.set(c[at.service_id], mask);
  });
  const bitOf = new Map(days.map((day, i) => [day, 1 << i]));
  await eachZipRow(zip, 'calendar_dates.txt', (c, at) => {
    const bit = bitOf.get(c[at.date]);
    if (!bit) return;
    const id = c[at.service_id];
    const mask = runs.get(id) ?? 0;
    runs.set(id, c[at.exception_type] === '1' ? mask | bit : mask & ~bit);
  });

  const trips = new Map();
  await eachZipRow(zip, 'trips.txt', (c, at) => {
    if (!trainRoutes.has(c[at.route_id]) || !runs.get(c[at.service_id])) return;
    trips.set(c[at.trip_id], { route: c[at.route_id], service: c[at.service_id], head: c[at.trip_headsign], original: c[at.original_trip_id] ?? '' });
  });

  const tripsOut = writer(file('trips.txt'), 'route_id,service_id,trip_id,trip_headsign,shape_id,original_trip_id');
  const timesOut = writer(file('stop_times.txt'), 'trip_id,arrival_time,departure_time,stop_id,stop_sequence');
  const patterns = new Map(); // "stop,stop,..." -> shape id
  const usedStops = new Set();
  const usedServices = new Set();
  let kept = 0;
  let times = 0;
  const finish = (id, rows) => {
    const trip = trips.get(id);
    trips.delete(id);
    const part = insideRun(rows.sort((a, b) => a[3] - b[3]), stops);
    if (!trip || part.length < 2) return;
    const key = part.map((row) => row[0]).join(',');
    if (!patterns.has(key)) patterns.set(key, `ch${patterns.size}`);
    // cut at the edge of the map: where it really goes is only in its headsign
    tripsOut.row(trip.route, trip.service, id, trip.head, patterns.get(key), trip.original);
    for (const [stopId, arr, dep, seq] of part) {
      usedStops.add(stopId);
      timesOut.row(id, arr, dep, stopId, seq);
    }
    usedServices.add(trip.service);
    kept += 1;
    times += part.length;
  };
  // a trip's rows stand together in the file, so only one trip is held at a time
  let current = '';
  let rows = null;
  await eachZipRow(zip, 'stop_times.txt', (c, at) => {
    const id = c[at.trip_id];
    if (id !== current) {
      if (rows) finish(current, rows);
      current = id;
      rows = trips.has(id) ? [] : null;
    }
    rows?.push([stationIds.get(c[at.stop_id]) ?? c[at.stop_id], c[at.arrival_time], c[at.departure_time], Number(c[at.stop_sequence])]);
  });
  if (rows) finish(current, rows);
  tripsOut.end();
  timesOut.end();
  // the feed's own ids change from year to year: better the last good copy than a map with holes
  if (usedStops.size < MIN_STATIONS) {
    throw new Error(`only ${kept} trains at ${usedStops.size} stations between ${days[0]} and ${days[days.length - 1]}: this timetable was not understood`);
  }

  const stopsOut = writer(file('stops.txt'), 'stop_id,stop_name,stop_lat,stop_lon');
  usedStops.forEach((id) => stopsOut.row(id, stops.get(id).name, stops.get(id).lat, stops.get(id).lng));
  stopsOut.end();
  // the days themselves instead of weekly patterns with a year of exceptions
  fs.writeFileSync(file('calendar.txt'), 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n');
  const datesOut = writer(file('calendar_dates.txt'), 'service_id,date,exception_type');
  usedServices.forEach((id) => days.forEach((day, i) => runs.get(id) & (1 << i) && datesOut.row(id, day, 1)));
  datesOut.end();
  log(`Switzerland: ${kept} trains, ${times} stop times, ${usedStops.size} stations, ${patterns.size} stop patterns, ${days[0]}-${days[days.length - 1]}`);
  // which edition this is: live reports name the one they belong to
  let edition = '';
  await eachZipRow(zip, 'feed_info.txt', (c, at) => (edition = c[at.feed_version] ?? ''));
  return { patterns, stops, days, edition };
}

/** Draws the line of every stop pattern along the rails into shapes.txt. */
export function traceShapes(patterns, stops, out, log) {
  const startedAt = Date.now();
  const graphs = { 2: buildRouteGraph(unpackRails(zlib.gunzipSync(fs.readFileSync(RAILS_FILE))), { keepShort: true }) };
  const shapes = writer(path.join(out, 'shapes.txt'), 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence');
  let gaps = 0;
  for (const [key, id] of patterns) {
    const { line, routed } = tracePattern(graphs, 2, key.split(',').map((stop) => ({ id: stop, ...stops.get(stop) })));
    if (!routed) gaps += 1;
    simplifyLine(line).forEach(([lat, lng], i) => shapes.row(id, lat, lng, i + 1));
  }
  shapes.end();
  log(`Switzerland: ${patterns.size} lines drawn, ${gaps} with a gap (${Math.round((Date.now() - startedAt) / 1000)} s)`);
}

async function download(urls, file, log) {
  let lastError = null;
  for (const url of urls) {
    try {
      log(`Switzerland: downloading ${url}`);
      const response = await fetch(url, { signal: AbortSignal.timeout(900_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(file));
      return;
    } catch (error) {
      lastError = error;
      log(`Switzerland: ${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw lastError;
}

export async function buildSwissRegion(dataDir, log = () => undefined, nowMs = Date.now()) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-'));
  // cut off half-way (the server restarts): the big download does not stay behind
  process.once('exit', () => fs.rmSync(work, { recursive: true, force: true }));
  const out = `${dataDir}.tmp`;
  try {
    let zip = process.env.CH_FEED_FILE;
    if (!zip) {
      zip = path.join(work, 'feed.zip');
      await download(feedUrls(nowMs), zip, log);
    }
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const { patterns, stops, days, edition } = await cutTimetable(zip, out, nowMs, log);
    traceShapes(patterns, stops, out, log);
    // the same for every visit, and slow to make: done here once
    const region = createGtfsRegion({ dir: out, tz: SWISS_TZ });
    fs.writeFileSync(path.join(out, 'network.bin'), region.networkPack());
    fs.writeFileSync(path.join(out, 'stations.json'), JSON.stringify({ stations: region.stations() }));
    fs.writeFileSync(path.join(out, 'region.json'), JSON.stringify({ version: SWISS_DATA_VERSION, edition, days, builtAt: Date.now() }));
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.renameSync(out, dataDir);
    log('Switzerland: timetable updated');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    os.setPriority(19);
  } catch {
    // not allowed here: it runs at the normal priority
  }
  process.on('disconnect', () => process.exit(1)); // the server that asked for it is gone
  buildSwissRegion(path.resolve(process.argv[2]), (message) => (process.send ? process.send({ log: message }) : console.log(message))).then(
    () => process.exit(0),
    (error) => {
      const message = `Switzerland: update failed: ${error instanceof Error ? error.message : String(error)}`;
      if (process.send) process.send({ log: message }, () => process.exit(1));
      else {
        console.error(message);
        process.exit(1);
      }
    }
  );
}
