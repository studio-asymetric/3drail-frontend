/**
 * Detailed geometry for the legs of a route (a leg runs between two neighbouring points of ZSR's
 * list): the coarse line is traced again on the zoom-14 tracks beside it, with the same pathfinder.
 * A leg that does not trace cleanly keeps the coarse line, so the result never has gaps.
 */
import { loadVectorTile } from './maptilerRails.mjs';

/** The tiles with the service kind of each track, which the routes here weigh (see SERVICE_FACTOR). */
const loadDetailTile = (cacheDir, zoom, x, y) => loadVectorTile(cacheDir, zoom, x, y, undefined, { service: true });
/** A spur, siding or yard counts this many times its length: the line is preferred. */
const SERVICE_FACTOR = 3;
import { buildRouteGraph, traceRoute } from './railRoute.mjs';

const ZOOM = 14;
const WAYPOINT_METERS = 500;
const SPLIT_STEP_METERS = 25;
const SIMPLIFY_METERS = 1;
/** How far a leg's ends may be from the points it should run between (m). */
const END_METERS = 80;
/** How far the detailed leg may stray from the coarse one (m): it is off by up to ~180 m. */
const STRAY_METERS = 220;

const LAT = 110_574;
const lngMeters = (lat) => 111_320 * Math.cos((lat * Math.PI) / 180);
export const meters = (a, b) => Math.hypot((a[0] - b[0]) * LAT, (a[1] - b[1]) * lngMeters(a[0]));
export const lineLength = (line) => line.slice(1).reduce((sum, p, i) => sum + meters(line[i], p), 0);

/** The line with a vertex at least every `step` metres. */
function densify(line, step) {
  const out = [line[0]];
  for (let i = 1; i < line.length; i += 1) {
    const [a, b] = [line[i - 1], line[i]];
    const pieces = Math.ceil(meters(a, b) / step);
    for (let k = 1; k <= pieces; k += 1) {
      out.push([a[0] + ((b[0] - a[0]) * k) / pieces, a[1] + ((b[1] - a[1]) * k) / pieces]);
    }
  }
  return out;
}

function distanceToLine(p, line) {
  const kx = lngMeters(p[0]);
  let best = Infinity;
  for (let i = 1; i < line.length; i += 1) {
    const ax = (line[i - 1][1] - p[1]) * kx;
    const ay = (line[i - 1][0] - p[0]) * LAT;
    const dx = (line[i][1] - p[1]) * kx - ax;
    const dy = (line[i][0] - p[0]) * LAT - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + dx * t, ay + dy * t));
  }
  return best;
}

/** Drops vertices that move the line by less than `tolerance` metres. */
function simplify(line, tolerance) {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop();
    let far = -1;
    let farDistance = tolerance;
    for (let i = from + 1; i < to; i += 1) {
      const d = distanceToLine(line[i], [line[from], line[to]]);
      if (d > farDistance) {
        far = i;
        farDistance = d;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([from, far], [far, to]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

function tileOf([lat, lng]) {
  const n = 2 ** ZOOM;
  const rad = (lat * Math.PI) / 180;
  return [
    Math.floor(((lng + 180) / 360) * n),
    Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n),
  ];
}

/** The tracks in the tiles along the guide (and `aside` to the sides of it, 1 = some 180 m). */
async function tracksAlong(guide, cacheDir, load, aside = 1) {
  const tiles = new Map();
  for (const p of densify(guide, 150)) {
    for (const [dy, dx] of [[0, 0], [0.0016, 0], [-0.0016, 0], [0, 0.0024], [0, -0.0024]].map(([a, b]) => [a * aside, b * aside])) {
      const [x, y] = tileOf([p[0] + dy, p[1] + dx]);
      tiles.set(`${x}/${y}`, [x, y]);
    }
  }
  const list = [...tiles.values()];
  const ways = [];
  for (let i = 0; i < list.length; i += 8) {
    const got = await Promise.all(list.slice(i, i + 8).map(([x, y]) => load(cacheDir, ZOOM, x, y)));
    got.forEach((tile) => tile.ways.forEach((way) => ways.push(way)));
  }
  return ways;
}

/** The detailed piece of `traced` for one leg, searched forward from `cursor`; null when unfit. */
function cutLeg(traced, guide, cursor, skipped) {
  const start = guide[0];
  const end = guide[guide.length - 1];
  const guideLength = lineLength(guide);
  const nearest = (point, from, reach) => {
    let best = -1;
    let bestDistance = Infinity;
    let along = 0;
    for (let i = from; i < traced.length && along <= reach; i += 1) {
      if (i > from) along += meters(traced[i - 1], traced[i]);
      const d = meters(traced[i], point);
      if (d < bestDistance) {
        best = i;
        bestDistance = d;
      }
    }
    return { index: best, distance: bestDistance };
  };
  // legs skipped since the last good one lie between the cursor and this leg's start
  const a = nearest(start, cursor, 1500 + skipped * 1.3);
  if (a.index < 0 || a.distance > END_METERS) return null;
  const b = nearest(end, a.index, guideLength * 1.3 + 400);
  if (b.index < 0 || b.distance > END_METERS) return null;
  const piece = traced.slice(a.index, b.index + 1);
  if (piece.length < 2) return null;
  const length = lineLength(piece);
  if (length > guideLength * 1.15 + 100 || length < guideLength * 0.85 - 100) return null;
  for (let i = 1; i < piece.length; i += 1) {
    if (meters(piece[i - 1], piece[i]) > 100) return null; // a gap between traced pieces
    if (i % 4 === 0 && distanceToLine(piece[i], guide) > STRAY_METERS) return null;
  }
  return { piece, next: b.index };
}

/**
 * `guides`: the coarse lines of consecutive legs ([lat, lng] arrays, each starting where the one
 * before ends). Returns one entry per leg: the detailed line, or null to keep the coarse one.
 */
export async function traceLegs(guides, cacheDir, load = loadDetailTile, passes = []) {
  const whole = guides.flatMap((guide, i) => (i === 0 ? guide : guide.slice(1)));
  const graph = buildRouteGraph(await tracksAlong(whole, cacheDir, load), { keepShort: true, serviceFactor: SERVICE_FACTOR });
  const waypoints = [];
  for (const guide of guides) {
    // every leg boundary is a waypoint, with others in between on long legs
    const dense = densify(guide, 100);
    let since = Infinity;
    dense.forEach((p, i) => {
      if (i > 0) since += meters(dense[i - 1], p);
      if (i === 0 ? waypoints.length === 0 : since >= WAYPOINT_METERS || i === dense.length - 1) {
        waypoints.push({ lat: p[0], lng: p[1] });
        since = 0;
      }
    });
  }
  // the waypoints run along the legs; only the leg ends are stations
  // (not those the train only runs through: a detour to one of those is no reversal)
  const stopPoints = guides
    .flatMap((guide, i) => [passes?.[i]?.[0] ? null : guide[0], passes?.[i]?.[1] ? null : guide[guide.length - 1]])
    .filter(Boolean)
    .map((p) => ({ lat: p[0], lng: p[1] }));
  const result = traceRoute(graph, waypoints, { detourRatio: 1.4, detourSlack: 400, stopPoints });
  const traced = result.segments.flatMap((segment) => densify(segment, SPLIT_STEP_METERS));
  let cursor = 0;
  let skipped = 0;
  return guides.map((guide) => {
    const cut = traced.length > 1 ? cutLeg(traced, guide, cursor, skipped) : null;
    if (!cut) {
      skipped += lineLength(guide);
      return null;
    }
    skipped = 0;
    cursor = cut.next;
    return simplify(cut.piece, SIMPLIFY_METERS);
  });
}

/** How far to the sides of the coarse legs the check looks for tracks (a loop can swing wide). */
const CHECK_ASIDE = 2.5;
/** A detailed trace this close (m) to the coarse leg all along agrees with it. */
const AGREE_METERS = 220;
/** A trace much shorter or longer than the coarse leg is not believed. */
const CHECK_MIN_LENGTH = 0.8;
const CHECK_MAX_LENGTH = 1.35;

const farthest = (line, from) => densify(line, 50).reduce((max, p) => Math.max(max, distanceToLine(p, from)), 0);

/**
 * The coarse legs checked against the detailed tracks: each is traced from stop to stop with no
 * help from the coarse line. `guides` as for traceLegs, `ends`: the two stops of each leg as
 * [[lat, lng], [lat, lng]]. One entry per leg: null when the detailed tracks give no believable
 * trace, else { stray, ratio, line } where `line` is set only when the two disagree. Returns
 * null for the whole batch when a tile could not be read: it is checked again later.
 */
export async function checkLegs(guides, ends, cacheDir, load = loadDetailTile) {
  const whole = guides.flatMap((guide, i) => (i === 0 ? guide : guide.slice(1)));
  let missing = false;
  const careful = async (...args) => {
    // the tile server is slow now and then: ask a second time before giving up
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const tile = await load(...args);
        if (tile.ok !== false) return tile;
      } catch {
        // timed out
      }
    }
    missing = true;
    return { ways: [], ok: false };
  };
  const ways = await tracksAlong(whole, cacheDir, careful, CHECK_ASIDE);
  if (missing) return null;
  const graph = buildRouteGraph(ways, { keepShort: true, serviceFactor: SERVICE_FACTOR });
  return guides.map((guide, i) => {
    const stops = ends[i].map((p) => ({ lat: p[0], lng: p[1] }));
    const result = traceRoute(graph, stops);
    if (result.segments.length !== 1 || result.hops.some((hop) => hop !== 'ok')) return null;
    const line = result.segments[0];
    if (meters(line[0], ends[i][0]) > END_METERS * 2 || meters(line[line.length - 1], ends[i][1]) > END_METERS * 2) return null;
    const ratio = lineLength(line) / Math.max(1, lineLength(guide));
    if (ratio < CHECK_MIN_LENGTH || ratio > CHECK_MAX_LENGTH) return null;
    const stray = Math.max(farthest(line, guide), farthest(guide, line));
    return { stray: Math.round(stray), ratio, line: stray > AGREE_METERS ? simplify(line, SIMPLIFY_METERS) : null };
  });
}
