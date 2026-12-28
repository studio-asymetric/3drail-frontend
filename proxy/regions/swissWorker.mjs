/**
 * The Swiss map's own process: `node swissWorker.mjs <data dir> <socket>`, started by swiss.mjs when
 * somebody opens the page and stopped a few minutes after they leave. It answers the page's requests
 * over a local socket, compressed and ready to pass on, so the server that draws Slovakia only
 * carries bytes. All its memory goes back to the system when it ends.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createGtfsRegion } from './gtfsRegion.mjs';
import { daysFrom, SWISS_TZ } from './buildSwiss.mjs';
import { createSwissLive } from './swissLive.mjs';
import { splitJourneysBody } from '../journeySplit.mjs';

/** How long an answer is reused: trains move by the browser's own clock, so this needs no hurry. */
const TRAINS_MS = 10_000;
const JOURNEYS_MS = 30_000;
const BOARD_MS = 30_000;

const [, , dataDir, socketPath] = process.argv;
try {
  os.setPriority(19); // the Slovak map goes first
} catch {
  // not allowed here: it runs at the normal priority
}

/** Name of one run, in the browser and in links: "c", the day of the month, and a hash of the trip. */
function runKey(trip, ymd) {
  trip.hash ??= BigInt(`0x${crypto.createHash('sha1').update(trip.id).digest('hex').slice(0, 12)}`).toString(36).padStart(9, '0').slice(-9);
  return `c${ymd.slice(6)}${trip.hash}`;
}

// yesterday (trains still on their way), today, and tomorrow (the day may turn while this runs)
const region = createGtfsRegion({ dir: dataDir, tz: SWISS_TZ, onlyDays: daysFrom(Date.now(), 3), runKey, headsigns: true, keepLate: true });
const live = createSwissLive({
  region,
  feedVersion: JSON.parse(fs.readFileSync(path.join(dataDir, 'region.json'), 'utf8')).edition,
  log: (message) => process.send?.({ log: message }),
  onVersion: (edition) => process.send?.({ edition }),
});

/** A body with its tag and its compressed forms, each made once. */
function answer(body, type = 'application/json; charset=utf-8', etag = `"${crypto.createHash('sha1').update(body).digest('hex').slice(0, 20)}"`) {
  const plain = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const packed = {};
  return {
    etag,
    type,
    bytes(accepts) {
      const encoding = plain.length < 257 || type === 'application/octet-stream' ? '' : /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : '';
      if (!encoding) return { encoding, data: plain };
      packed[encoding] ??=
        encoding === 'br'
          ? zlib.brotliCompressSync(plain, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })
          : zlib.gzipSync(plain, { level: 6 });
      return { encoding, data: packed[encoding] };
    },
  };
}

/** `make()` again only when the last result is older than `ms`. */
function every(ms, make) {
  let at = -Infinity;
  let value = null;
  return () => {
    if (Date.now() - at >= ms) {
      value = make();
      at = Date.now();
    }
    return value;
  };
}

const trains = every(TRAINS_MS, () => {
  const now = Date.now();
  live.apply(now);
  return answer(
    JSON.stringify({ source: 'proxy', lastFetch: Math.floor(now / 1000), idleSeconds: 0, status: 'fresh', error: null, data: region.trains(now) })
  );
});

let lastJourneys = null;
const journeys = every(JOURNEYS_MS, () => {
  const { body, etag } = region.journeys();
  if (lastJourneys?.etag !== etag) {
    const { lite, routes } = splitJourneysBody(body);
    lastJourneys = { etag, routes, full: () => answer(body, undefined, etag), lite: answer(lite, undefined, `${etag.slice(0, -1)}-t"`) };
  }
  return lastJourneys;
});

const stations = answer(fs.readFileSync(path.join(dataDir, 'stations.json')));
const network = answer(fs.readFileSync(path.join(dataDir, 'network.bin')), 'application/octet-stream');
const boards = new Map(); // "arr:name" -> { at, answer }

function respond(params) {
  switch (params.get('mode')) {
    case 'gtall':
      return trains();
    case 'journeys':
      return params.get('routes') === 'tags' ? journeys().lite : journeys().full();
    case 'routes': {
      const { routes } = journeys();
      const out = {};
      for (const sig of (params.get('sigs') ?? '').split(',')) if (routes[sig]) out[sig] = routes[sig];
      return answer(JSON.stringify({ routes: out }));
    }
    case 'stations':
      return stations;
    case 'osm':
      return params.get('level') === 'network' ? network : null;
    case 'detail': {
      const found = region.detail(params.get('train') ?? '');
      return found && answer(JSON.stringify(found));
    }
    case 'station': {
      const name = (params.get('station') ?? '').trim();
      const arrivals = params.get('byarr') === 'true';
      const key = `${arrivals ? 'arr' : 'dep'}:${name}`;
      let board = boards.get(key);
      if (!board || Date.now() - board.at > BOARD_MS) {
        const rows = region.board(name, arrivals);
        board = { at: Date.now(), answer: answer(JSON.stringify({ station: name, arrivals, source: 'timetable', status: rows.length > 0 ? 'ok' : 'empty', rows })) };
        if (boards.size > 200) boards.clear();
        boards.set(key, board);
      }
      return board.answer;
    }
    default:
      return null;
  }
}

const server = http.createServer((req, res) => {
  try {
    const found = respond(new URL(req.url, 'http://ch').searchParams);
    if (!found) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end('{"error":"not found","stops":[]}');
      return;
    }
    const headers = { ETag: found.etag, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*', Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === found.etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const { encoding, data } = found.bytes(String(req.headers['accept-encoding'] ?? ''));
    res.writeHead(200, { ...headers, 'Content-Type': found.type, 'Content-Length': data.length, ...(encoding ? { 'Content-Encoding': encoding } : {}) });
    res.end(data);
  } catch (error) {
    process.send?.({ log: `request failed: ${error instanceof Error ? error.stack : String(error)}` });
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end('{"error":"failed"}');
  }
});

// the first visitor's answers are ready before the door opens
trains();
journeys();
live.start();
server.listen(socketPath, () => process.send?.({ ready: true, day: daysFrom(Date.now(), 2)[1] }));
setInterval(() => process.send?.({ rssMb: Math.round(process.memoryUsage.rss() / 1048576) }), 5_000).unref();
process.on('disconnect', () => process.exit(0)); // the server is gone
