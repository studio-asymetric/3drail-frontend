/**
 * The way to the platforms from OpenStreetMap: underpasses, the stairs that lead out of them and
 * the lifts. Kept apart from the platforms and buildings, so that a failed answer here never
 * costs the map its station plans.
 */

const PATHS = '"highway"~"^(footway|path|pedestrian|corridor|cycleway)$"';
export const PASSAGES_QUERY = `[out:json][timeout:170];
area["ISO3166-1"="SK"][admin_level=2]->.sk;
(
  way["railway"="platform"]["tram"!="yes"](area.sk);
  way["railway"="platform"]["train"="yes"](area.sk);
  way["public_transport"="platform"]["train"="yes"](area.sk);
)->.platforms;
(
  way[${PATHS}]["tunnel"]["tunnel"!~"^(no|building_passage|culvert)$"](around.platforms:25);
  way[${PATHS}]["layer"~"^-"](around.platforms:25);
)->.near;
(
  .near;
  way[${PATHS}]["tunnel"]["tunnel"!~"^(no|building_passage|culvert)$"](around.near:1);
)->.under;
(
  .under;
  way["highway"="steps"](around.under:3);
  nwr["highway"="elevator"](around.under:15);
  nwr["highway"="elevator"](around.platforms:5);
);
out geom tags;`;

/** Half the width of an underpass as the map draws it, in metres. */
const HALF_WIDTH = 2.1;
/** Stairs and lifts this close (in metres) to an underpass belong to it. */
const STAIRS_REACH = 3;
const LIFT_REACH = 6;
/** A branch up to this long is only a landing, at a lift or between longer pieces. */
const SPUR_METERS = 8;

const metersPerLat = 110_540;
const metersPerLng = (lat) => 111_320 * Math.cos((lat * Math.PI) / 180);
const round = (value) => Math.round(value * 1e6) / 1e6;

function meters(a, b) {
  return Math.hypot((a[0] - b[0]) * metersPerLng(a[1]), (a[1] - b[1]) * metersPerLat);
}

function lengthOf(line) {
  return line.slice(1).reduce((sum, point, index) => sum + meters(line[index], point), 0);
}

/** Distance from a point to a line, and the piece of the line it is nearest to. */
function nearestPiece(point, line) {
  const kx = metersPerLng(point[1]);
  let best = { distance: Infinity, from: line[0], to: line[0] };
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][0] - point[0]) * kx;
    const ay = (line[i - 1][1] - point[1]) * metersPerLat;
    const dx = (line[i][0] - line[i - 1][0]) * kx;
    const dy = (line[i][1] - line[i - 1][1]) * metersPerLat;
    const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
    const distance = Math.hypot(ax + t * dx, ay + t * dy);
    if (distance < best.distance) best = { distance, from: line[i - 1], to: line[i] };
  }
  return best;
}

/** Degrees between two pieces of line, whichever way each runs (0 to 90). */
function angleBetween(a, b, c, d) {
  const kx = metersPerLng(a[1]);
  const first = Math.atan2((b[1] - a[1]) * metersPerLat, (b[0] - a[0]) * kx);
  const second = Math.atan2((d[1] - c[1]) * metersPerLat, (d[0] - c[0]) * kx);
  const degrees = (Math.abs(first - second) * 180) / Math.PI % 180;
  return Math.min(degrees, 180 - degrees);
}

/** The line without its first `length` metres; null when nothing worth drawing is left. */
function withoutStart(line, length) {
  let left = length;
  for (let i = 1; i < line.length; i++) {
    const piece = meters(line[i - 1], line[i]);
    if (piece > left) {
      const t = left / piece;
      const start = line[i - 1].map((value, axis) => value + (line[i][axis] - value) * t);
      const rest = [start, ...line.slice(i)];
      return meters(rest[0], rest[rest.length - 1]) >= 1 ? rest : null;
    }
    left -= piece;
  }
  return null;
}

/** Stairs from the edge of the underpass on, unless they carry on straight from its end. */
function stairsOutside(line, underpasses) {
  let steps = line;
  for (let end = 0; end < 2 && steps; end++) {
    let nearest = null;
    for (const underpass of underpasses) {
      const piece = nearestPiece(steps[0], underpass);
      if (piece.distance <= STAIRS_REACH && (!nearest || piece.distance < nearest.distance)) nearest = piece;
    }
    if (nearest && angleBetween(steps[0], steps[1], nearest.from, nearest.to) > 60) {
      steps = withoutStart(steps, HALF_WIDTH);
    }
    steps = steps && [...steps].reverse();
  }
  return steps;
}

/** An underpass as its main run and the short landings that turn off to a lift. */
function splitLandings(line, lifts) {
  const atLift = (point) => lifts.some((lift) => meters(point, lift) <= 4);
  const landings = [];
  let main = line;
  for (let end = 0; end < 2; end++) {
    const [first, second, third] = main;
    if (
      third &&
      meters(first, second) <= SPUR_METERS &&
      atLift(first) &&
      angleBetween(first, second, second, third) > 45
    ) {
      landings.push([first, second]);
      main = main.slice(1);
    }
    main = [...main].reverse();
  }
  return { main, landings };
}

function pointOf(element) {
  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) return [element.lon, element.lat];
  const { bounds, geometry } = element;
  if (bounds) return [(bounds.minlon + bounds.maxlon) / 2, (bounds.minlat + bounds.maxlat) / 2];
  return geometry?.[0] ? [geometry[0].lon, geometry[0].lat] : null;
}

/** GeoJSON features (underpass / underpass-landing / stairs / lift) from an Overpass answer. */
export function passagesFromOverpass(answer) {
  // a server that ran out of time sends what it had so far
  if (/error/i.test(answer?.remark ?? '')) throw new Error(answer.remark);
  const paths = [];
  const stairs = [];
  const lifts = [];
  for (const element of answer?.elements ?? []) {
    const highway = element.tags?.highway;
    if (highway === 'elevator') {
      const point = pointOf(element);
      if (point) lifts.push(point);
      continue;
    }
    if (element.type !== 'way' || !Array.isArray(element.geometry)) continue;
    const line = element.geometry.filter(Boolean).map((point) => [point.lon, point.lat]);
    if (line.length < 2) continue;
    (highway === 'steps' ? stairs : paths).push(line);
  }

  // Pieces of one underpass share their ends. Only an underpass with stairs or a lift is a way to
  // the platforms: the others are streets and paths that happen to pass under the station.
  const wanted = new Set();
  paths.forEach((path, index) => {
    const hasStairs = stairs.some((line) =>
      [line[0], line[line.length - 1]].some((end) => nearestPiece(end, path).distance <= STAIRS_REACH)
    );
    if (hasStairs || lifts.some((lift) => nearestPiece(lift, path).distance <= LIFT_REACH)) wanted.add(index);
  });
  const touches = (a, b) =>
    [a[0], a[a.length - 1]].some((end) => nearestPiece(end, b).distance <= 1) ||
    [b[0], b[b.length - 1]].some((end) => nearestPiece(end, a).distance <= 1);
  const queue = [...wanted];
  while (queue.length > 0) {
    const from = paths[queue.pop()];
    paths.forEach((path, index) => {
      if (wanted.has(index) || !touches(from, path)) return;
      wanted.add(index);
      queue.push(index);
    });
  }

  const features = [];
  const add = (kind, type, coordinates) =>
    features.push({ type: 'Feature', properties: { kind }, geometry: { type, coordinates } });
  const rounded = (line) => line.map((point) => point.map(round));
  const underpasses = paths.filter((_, index) => wanted.has(index));
  for (const path of underpasses) {
    const { main, landings } = splitLandings(path, lifts);
    // a stub that only joins longer pieces has no edges of its own to draw
    const isLanding =
      lengthOf(main) <= SPUR_METERS && underpasses.some((other) => other !== path && touches(path, other));
    add(isLanding ? 'underpass-landing' : 'underpass', 'LineString', rounded(main));
    for (const landing of landings) add('underpass-landing', 'LineString', rounded(landing));
  }
  for (const line of stairs) {
    const reaches = underpasses.some((path) =>
      [line[0], line[line.length - 1]].some((end) => nearestPiece(end, path).distance <= STAIRS_REACH)
    );
    const steps = reaches ? stairsOutside(line, underpasses) : null;
    if (steps) add('stairs', 'LineString', rounded(steps));
  }
  for (const lift of lifts) add('lift', 'Point', lift.map(round));
  return { type: 'FeatureCollection', features };
}
