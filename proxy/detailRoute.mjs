/**
 * The detailed line of one route, built when someone opens a train.
 *
 * Detailed geometry is stored per leg (between two neighbouring points of ZSR's list), so a leg is
 * traced once and every route that runs it copies it; opposite directions are separate legs, as
 * they can use different tracks. Tracing runs in a worker thread, one job at a time.
 */
import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import { ROUTE_ALGORITHM_VERSION, encodePolyline } from './railRoute.mjs';
import { meters } from './detailLegs.mjs';

const FORMAT = `1.${ROUTE_ALGORITHM_VERSION}`;
const MAX_LEGS = 20_000;
/** A worker idle this long is stopped, to give its memory back. */
const IDLE_MS = 60_000;
const SAVE_DELAY_MS = 10_000;

const key = (p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;

/** The part of a line between two distances along it (cum: metres at each vertex). */
function slice(line, cum, from, to) {
  const at = (distance) => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < distance) i += 1;
    const span = cum[i] - cum[i - 1];
    const t = span > 0 ? Math.max(0, Math.min(1, (distance - cum[i - 1]) / span)) : 0;
    return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
  };
  const out = [at(from)];
  for (let i = 0; i < line.length; i += 1) {
    if (cum[i] > from && cum[i] < to) out.push(line[i]);
  }
  out.push(at(to));
  return out;
}

/** One worker thread tracing on the detailed tracks; stopped when it has been idle for a while. */
export function createTraceWorker(cacheDir, timeoutMs = 90_000) {
  let worker = null;
  let idleTimer = null;
  let jobId = 0;

  return (job) =>
    new Promise((resolve, reject) => {
      clearTimeout(idleTimer);
      worker ??= new Worker(new URL('./detailWorker.mjs', import.meta.url));
      const used = worker;
      const id = (jobId += 1);
      const done = (error, result) => {
        used.off('message', onMessage);
        used.off('error', onError);
        used.off('exit', onExit);
        clearTimeout(limit);
        idleTimer = setTimeout(() => {
          worker?.terminate();
          worker = null;
        }, IDLE_MS);
        idleTimer.unref?.();
        if (error) reject(error);
        else resolve(result);
      };
      const drop = (error) => {
        if (worker === used) worker = null;
        used.terminate();
        done(error);
      };
      const onMessage = (message) => {
        if (message.id !== id) return;
        done(message.error ? new Error(message.error) : null, message.legs);
      };
      const onError = (error) => drop(error);
      const onExit = () => drop(new Error('detail worker stopped'));
      const limit = setTimeout(() => drop(new Error('detail trace timed out')), timeoutMs);
      used.on('message', onMessage);
      used.on('error', onError);
      used.on('exit', onExit);
      used.postMessage({ ...job, id, cacheDir });
    });
}

export function createDetailRoutes({ file, cacheDir, log = () => undefined, trace }) {
  /** leg key -> [[lat, lng]], or 0 when the leg keeps the coarse line */
  const legs = new Map();
  const building = new Map();
  let saveTimer = null;
  let queue = Promise.resolve();
  let inWorker = null;

  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved?.v === FORMAT) saved.legs.forEach(([k, v]) => legs.set(k, v));
  } catch {
    // first start
  }

  const save = () => {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        fs.writeFileSync(`${file}.tmp`, JSON.stringify({ v: FORMAT, legs: [...legs] }));
        fs.renameSync(`${file}.tmp`, file);
      } catch (error) {
        log(`Detail legs save failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }, SAVE_DELAY_MS);
    saveTimer.unref?.();
  };

  const run =
    trace ??
    ((guides, passes) => {
      inWorker ??= createTraceWorker(cacheDir);
      return inWorker({ guides, passes });
    });

  /**
   * `points`: ZSR's points of the route; `line`: its coarse line ([lat, lng]); `located`: metres
   * along that line for each point (null when off it). Returns the detailed line and, for each
   * point, its vertex in it (`at`).
   */
  const build = async ({ points, line, located, passes = null }) => {
    const cum = [0];
    for (let i = 1; i < line.length; i += 1) cum.push(cum[i - 1] + meters(line[i - 1], line[i]));
    const stops = [];
    located.forEach((along, index) => {
      if (along != null && (stops.length === 0 || along > stops[stops.length - 1].along + 1)) {
        stops.push({ along, index });
      }
    });
    const parts = [];
    for (let i = 1; i < stops.length; i += 1) {
      const [a, b] = [stops[i - 1], stops[i]];
      // a leg that ends at a point the train only runs through is traced for itself: the tip of a
      // detour to it is not a reversal (the key carries a ~ then)
      const pass = [passes?.[a.index] === true, passes?.[b.index] === true];
      parts.push({
        key: `${key(points[a.index])}${pass[0] ? '~' : ''}>${key(points[b.index])}${pass[1] ? '~' : ''}`,
        guide: slice(line, cum, a.along, b.along),
        pass,
      });
    }
    // consecutive new legs are traced together, so they stay on one track
    let from = 0;
    while (from < parts.length) {
      if (legs.has(parts[from].key)) {
        from += 1;
        continue;
      }
      let to = from;
      while (to < parts.length && !legs.has(parts[to].key) && to - from < 40) to += 1;
      const traced = await run(
        parts.slice(from, to).map((part) => part.guide),
        parts.slice(from, to).map((part) => part.pass)
      );
      traced.forEach((piece, i) => {
        legs.set(parts[from + i].key, piece ? piece.map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]) : 0);
      });
      while (legs.size > MAX_LEGS) legs.delete(legs.keys().next().value);
      save();
      from = to;
    }

    const detail = [];
    const at = located.map(() => null);
    // the line before the first point and after the last stays coarse
    const push = (piece) => piece.forEach((p) => {
      const last = detail[detail.length - 1];
      // legs meet at the same point, rounded differently
      if (!last || meters(last, p) > 2) detail.push(p);
    });
    if (stops.length > 0 && stops[0].along > 1) push(slice(line, cum, 0, stops[0].along));
    let coarse = 0;
    parts.forEach((part, i) => {
      const stored = legs.get(part.key);
      if (!stored) coarse += 1;
      const piece = stored || part.guide;
      push([piece[0]]);
      if (at[stops[i].index] == null) at[stops[i].index] = detail.length - 1;
      push(piece);
      at[stops[i + 1].index] = detail.length - 1;
    });
    const end = stops[stops.length - 1];
    if (end && cum[cum.length - 1] - end.along > 1) push(slice(line, cum, end.along, cum[cum.length - 1]));
    return { line: encodePolyline(detail), at, legs: parts.length, coarse };
  };

  return {
    /** One build per route at a time; builds queue behind each other. */
    get(sig, input) {
      let pending = building.get(sig);
      if (!pending) {
        const started = Date.now();
        pending = queue.then(() => build(input)).then((result) => {
          if (Date.now() - started > 200) {
            log(`Detail route ${sig}: ${result.legs} legs, ${result.coarse} kept coarse, ${Date.now() - started} ms`);
          }
          return result;
        });
        queue = pending.catch(() => undefined);
        building.set(sig, pending);
        pending.finally(() => building.delete(sig)).catch(() => undefined);
      }
      return pending;
    },
    /** Drop legs whose coarse line has changed, so they are traced again. */
    forget(keys) {
      keys.forEach((k) => {
        legs.delete(k);
        // the same leg traced with an end that is only run through
        const [from, to] = k.split('>');
        [`${from}~>${to}`, `${from}>${to}~`, `${from}~>${to}~`].forEach((variant) => legs.delete(variant));
      });
      save();
    },
    size: () => legs.size,
  };
}
