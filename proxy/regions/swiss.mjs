/**
 * Switzerland (trains only), kept away from the server that draws Slovakia: a side project must not
 * cost it memory or time. Everything heavy happens in two processes of their own, both at the lowest
 * priority: buildSwiss.mjs makes the timetable, swissWorker.mjs answers the page. This file only
 * starts them when somebody opens the page, passes requests on, and stops them when nobody is left.
 *
 *   CH_DATA_DIR     where the cut-down timetable lives (default region-data/ch)
 *   CH_MAX_RSS_MB   the worker is stopped above this much memory (default 500)
 *   CH_RT_KEY       key of opentransportdata.swiss for delays (none: trains go by the timetable)
 *   CH_FEED_URL     another address of the timetable; CH_FEED_FILE: a zip already on disk
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { daysFrom, SWISS_DATA_VERSION } from './buildSwiss.mjs';

const dirName = path.dirname(fileURLToPath(import.meta.url));
const IDLE_STOP_MS = 5 * 60_000;
const REFRESH_AGE_MS = 5 * 24 * 3_600_000;
/** After a failure nothing is tried again for this long, however many visitors ask. */
const BUILD_RETRY_MS = 30 * 60_000;
/** The live reports moved on to a newer edition of the timetable: ours is made again, but not more often than this. */
const EDITION_RETRY_MS = 3 * 3_600_000;
const WORKER_RETRY_MS = 2 * 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

/** Names of Swiss runs: "c", the day, a hash (see swissWorker.mjs). */
export const isSwissKey = (key) => /^c\d{2}[0-9a-z]{9}$/.test(key);

/** Whether a request is for the Swiss map. */
export const isSwissRequest = (params, mode) => params.get('regions') === 'ch' || (mode === 'detail' && isSwissKey(params.get('train') ?? ''));

/** What the page gets while the process is still starting: it asks again by itself. */
export function pendingAnswer(mode) {
  if (mode === 'gtall') return { status: 200, body: { source: 'proxy', lastFetch: null, status: 'building', error: null, data: [] } };
  if (mode === 'journeys') return { status: 200, body: { v: 2, tags: {}, routes: {}, journeys: [] }, etag: '"building"' };
  if (mode === 'routes') return { status: 200, body: { routes: {} } };
  if (mode === 'detail' || mode === 'station') return { status: 503, body: { error: 'starting', stops: [], rows: [] } };
  return { status: 202, body: { status: 'building', retryMs: 6000, elements: [], stations: [] } };
}

export function createSwissMap(
  log = () => undefined,
  {
    dataDir = path.resolve(dirName, '..', '..', process.env.CH_DATA_DIR ?? 'region-data/ch'),
    maxRssMb = Number(process.env.CH_MAX_RSS_MB) || 500,
    idleMs = IDLE_STOP_MS,
    checkMs = 30_000,
    spawnProcess = fork,
  } = {}
) {
  let worker = null; // the one that answers: { child, socket, day }
  let starting = null;
  let builder = null;
  let builderFailedAt = -Infinity;
  let renewedAt = -Infinity;
  let workerFailedAt = -Infinity;
  let lastAsked = 0;
  let timer = null;
  let count = 0;

  const info = () => {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dataDir, 'region.json'), 'utf8'));
      return data.version === SWISS_DATA_VERSION ? data : null;
    } catch {
      return null;
    }
  };
  /** Today and tomorrow are on disk (tomorrow: the day may turn while the worker runs). */
  const covers = (data) => Boolean(data) && daysFrom(Date.now(), 3).slice(1).every((day) => data.days.includes(day));

  /** A child whose messages end up in the log; `limitMb` caps its JavaScript memory. */
  function start(script, args, limitMb) {
    return spawnProcess(path.join(dirName, script), args, { execArgv: [`--max-old-space-size=${limitMb}`, '--max-semi-space-size=4'] });
  }

  function build() {
    if (builder || Date.now() - builderFailedAt < BUILD_RETRY_MS) return;
    fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    const child = start('buildSwiss.mjs', [dataDir], 450);
    builder = child;
    const done = (code) => {
      if (builder !== child) return;
      builder = null;
      if (code !== 0) {
        builderFailedAt = Date.now();
        log(`Switzerland: the timetable was not updated (exit ${code}), next try in ${BUILD_RETRY_MS / 60_000} min`);
      } else if (Date.now() - lastAsked < idleMs) launch();
    };
    child.on('message', (message) => message?.log && log(message.log));
    child.on('error', () => done(-1));
    child.on('exit', done);
  }

  /** Starts a worker; one that is already answering keeps doing so until the new one is ready. */
  function launch() {
    if (starting || Date.now() - workerFailedAt < WORKER_RETRY_MS) return;
    count += 1;
    const socket = path.join(os.tmpdir(), `mojvlak-ch-${process.pid}-${count}.sock`);
    fs.rmSync(socket, { force: true });
    const startedAt = Date.now();
    const child = start('swissWorker.mjs', [dataDir, socket], 350);
    const one = { child, socket, day: '' };
    starting = one;
    const gone = (code) => {
      fs.rmSync(socket, { force: true });
      if (starting !== one && worker !== one) return; // stopped on purpose
      if (starting === one) starting = null;
      if (worker === one) worker = null;
      workerFailedAt = Date.now();
      log(`Switzerland: the map's process ended (exit ${code}), next try in ${WORKER_RETRY_MS / 60_000} min`);
    };
    child.on('message', (message) => {
      if (message?.log) log(`Switzerland: ${message.log}`);
      if (message?.ready) {
        const old = worker;
        one.day = message.day;
        worker = one;
        starting = null;
        old?.child.kill();
        log(`Switzerland: ready in ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
      }
      if (message?.edition && one === worker) renew(message.edition);
      if (message?.rssMb > maxRssMb) {
        log(`Switzerland: stopped at ${message.rssMb} MB (limit ${maxRssMb})`);
        child.kill('SIGKILL');
      }
    });
    child.on('error', () => gone(-1));
    child.on('exit', gone);
  }

  /** Live reports belong to `edition` (YYYYMMDD) of the timetable. */
  function renew(edition) {
    if (edition <= (info()?.edition ?? '') || Date.now() - renewedAt < EDITION_RETRY_MS) return;
    renewedAt = Date.now();
    build();
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    const running = [worker, starting].filter(Boolean);
    worker = null;
    starting = null;
    running.forEach((one) => one.child.kill());
    return running.length > 0;
  }

  /** Somebody is looking: makes sure there is a timetable and a process, and that both are current. */
  function touch() {
    lastAsked = Date.now();
    timer ??= setInterval(() => {
      if (Date.now() - lastAsked > idleMs && stop()) log('Switzerland: nobody is watching, stopped');
    }, checkMs);
    timer.unref?.();
    const data = info();
    if (!covers(data)) {
      build();
      return;
    }
    if (Date.now() - data.builtAt > REFRESH_AGE_MS) build(); // the old copy serves meanwhile
    if (!worker || worker.day !== daysFrom(Date.now(), 2)[1]) launch();
  }

  function sendPending(res, mode) {
    const { status, body, etag } = pendingAnswer(mode);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*', ...(etag ? { ETag: etag } : {}) });
    res.end(JSON.stringify(body));
  }

  /** Answers one request of the Swiss page. */
  function handle(req, res, reqUrl, mode) {
    touch();
    if (!worker) {
      sendPending(res, mode);
      return;
    }
    const params = new URLSearchParams(reqUrl.searchParams);
    params.set('mode', mode);
    const headers = {};
    for (const name of ['accept-encoding', 'if-none-match']) if (req.headers[name]) headers[name] = req.headers[name];
    const fail = () => {
      if (res.headersSent) res.destroy();
      else sendPending(res, mode);
    };
    const inner = http.request({ socketPath: worker.socket, path: `/?${params}`, headers, timeout: REQUEST_TIMEOUT_MS }, (answer) => {
      const { connection, 'keep-alive': _, ...kept } = answer.headers;
      res.writeHead(answer.statusCode, kept);
      answer.on('error', fail);
      answer.pipe(res);
    });
    inner.on('timeout', () => inner.destroy(new Error('timeout')));
    inner.on('error', fail);
    res.on('close', () => inner.destroy());
    inner.end();
  }

  return { handle, stop, state: () => ({ worker: worker?.child.pid ?? null, starting: Boolean(starting), building: Boolean(builder) }) };
}
