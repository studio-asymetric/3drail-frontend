/**
 * The coarse routes corrected by the detailed tracks.
 *
 * The coarse network is simplified and here and there joins lines that only cross (Horná Štubňa:
 * the loop flies over the main line). So every leg of every route (between two neighbouring
 * points of ZSR's list) is traced once more on the zoom-14 tracks, stop to stop, without looking
 * at the coarse line. Where the two disagree, the detailed trace replaces that leg on every
 * route that runs it. Verdicts are kept on disk, so a leg is checked once.
 */
import fs from 'node:fs';
import { ROUTE_ALGORITHM_VERSION } from './railRoute.mjs';
import { lineLength, meters } from './detailLegs.mjs';

const FORMAT = `1.${ROUTE_ALGORITHM_VERSION}`;
const MAX_LEGS = 20_000;
const BATCH_LEGS = 10;
/** A pause between batches: the check is background work. */
const PAUSE_MS = 1500;
/** After a batch that could not be checked (a tile missing): it goes to the back of the queue. */
const RETRY_MS = 30_000;
const SAVE_DELAY_MS = 10_000;

export const legKey = (a, b) => `${a.lat.toFixed(4)},${a.lng.toFixed(4)}>${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;

/** The legs of a route: neighbouring located points that are apart along the line. */
function stopsOf(located) {
  const stops = [];
  located.forEach((along, index) => {
    if (along != null && (stops.length === 0 || along > stops[stops.length - 1].along + 1)) {
      stops.push({ along, index });
    }
  });
  return stops;
}

const measure = (line) => {
  const cum = [0];
  for (let i = 1; i < line.length; i += 1) cum.push(cum[i - 1] + meters(line[i - 1], line[i]));
  return cum;
};

/** The part of a line between two distances along it. */
function between(line, cum, from, to) {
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

/** The legs of a route: its key, the coarse line of it and the two stops it runs between. */
export function legsOf(points, line, located) {
  const cum = measure(line);
  const stops = stopsOf(located);
  return stops.slice(1).map((b, i) => {
    const a = stops[i];
    return {
      key: legKey(points[a.index], points[b.index]),
      guide: between(line, cum, a.along, b.along),
      ends: [a, b].map(({ index }) => [points[index].lat, points[index].lng]),
    };
  });
}

/**
 * The route with its corrected legs put in: a new line and the distances along it, or null when
 * none of its legs has a correction that is not already there.
 */
export function spliceLegs(points, line, located, fixes) {
  const cum = measure(line);
  const stops = stopsOf(located);
  const out = [];
  const moved = located.slice();
  let copiedTo = 0; // metres of the old line already in `out`
  let shift = 0;
  let changed = false;
  const push = (piece) =>
    piece.forEach((p) => {
      if (out.length === 0 || meters(out[out.length - 1], p) > 0.5) out.push(p);
    });
  for (let i = 1; i < stops.length; i += 1) {
    const [a, b] = [stops[i - 1], stops[i]];
    const fix = fixes(legKey(points[a.index], points[b.index]));
    if (!fix) continue;
    const length = lineLength(fix);
    const old = between(line, cum, a.along, b.along);
    // already in place (a stored route that was corrected before)
    if (Math.abs(length - lineLength(old)) < 30 && fix.every((p) => old.some((q) => meters(p, q) < 30))) continue;
    if (a.along > copiedTo) push(between(line, cum, copiedTo, a.along));
    push(fix);
    const grown = length - (b.along - a.along);
    located.forEach((along, index) => {
      if (along != null && along >= b.along - 1 && index >= b.index) moved[index] = Math.round(along + shift + grown);
    });
    shift += grown;
    copiedTo = b.along;
    changed = true;
  }
  if (!changed) return null;
  if (cum[cum.length - 1] > copiedTo) push(between(line, cum, copiedTo, cum[cum.length - 1]));
  return { line: out, located: moved };
}

/**
 * `run(guides, ends)` checks a batch (see checkLegs; null when it cannot be done now).
 * `onFixed(keys)` is called with the legs that got a correction.
 */
export function createLegChecks({ file, run, onFixed = () => undefined, log = () => undefined, pauseMs = PAUSE_MS }) {
  /** leg key -> [[lat, lng]] (the correction), or 0 when the coarse leg stands */
  const legs = new Map();
  /** leg key -> leg waiting to be checked */
  const waiting = new Map();
  let timer = null;
  let saveTimer = null;

  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved?.v === FORMAT) saved.legs.forEach(([key, value]) => legs.set(key, value));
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
        log(`Leg checks save failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }, SAVE_DELAY_MS);
    saveTimer.unref?.();
  };

  const schedule = (wait) => {
    if (timer || waiting.size === 0) return;
    timer = setTimeout(step, wait);
    timer.unref?.();
  };

  const step = async () => {
    // legs were queued route by route, so a batch is mostly neighbours and shares its tiles
    const batch = [...waiting.values()].slice(0, BATCH_LEGS);
    let results = null;
    try {
      results = await run(
        batch.map((leg) => leg.guide),
        batch.map((leg) => leg.ends)
      );
    } catch (error) {
      log(`Leg check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const fixed = [];
    batch.forEach((leg, i) => {
      waiting.delete(leg.key);
      // not checked: to the back of the queue
      if (!results) {
        waiting.set(leg.key, leg);
        return;
      }
      const line = results[i]?.line?.map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]);
      legs.set(leg.key, line ?? 0);
      if (line) {
        fixed.push(leg.key);
        log(`Leg corrected ${leg.key}: ${results[i].stray} m off the coarse line`);
      }
    });
    while (legs.size > MAX_LEGS) legs.delete(legs.keys().next().value);
    save();
    if (fixed.length > 0) onFixed(fixed);
    timer = null;
    schedule(results ? pauseMs : RETRY_MS);
  };

  return {
    /** The correction of a leg, if it has one. */
    fix: (key) => legs.get(key) || null,
    /** Queue the legs of a route that have not been checked yet. */
    add(list) {
      list.forEach((leg) => {
        if (!legs.has(leg.key) && !waiting.has(leg.key)) waiting.set(leg.key, leg);
      });
      schedule(pauseMs);
    },
    stats: () => ({ checked: legs.size, waiting: waiting.size, fixed: [...legs.values()].filter(Boolean).length }),
  };
}
