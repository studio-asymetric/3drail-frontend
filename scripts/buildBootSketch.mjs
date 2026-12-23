/**
 * Writes src/bootSketch.svg: Slovakia's border and rails, very light, as index.html shows them
 * until the map is up. Drawn in the map's projection over exactly the map's opening view
 * (INITIAL_VIEW in MapScene.tsx), so the two line up. Needs the proxy's saved rail pack and
 * border; run it (npm run boot:sketch) if the rails or the opening view change.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { unpackRails } from '../proxy/packRails.mjs';
import { prepareDisplayRails } from '../proxy/railDisplay.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, 'proxy', file));

// REGIONS.sk.bounds with the margins of INITIAL_VIEW
const VIEW = { minLng: 16.8331891 - 0.3, maxLng: 22.5657103 + 0.3, minLat: 47.7311798 - 0.25, maxLat: 49.6138162 + 0.25 };
const WIDTH = 2000;
const TOLERANCE = 1.1; // of WIDTH: well under a pixel on most screens
const MIN_LENGTH = 5;

const mercY = (lat) => (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const scale = WIDTH / (VIEW.maxLng - VIEW.minLng);
const top = mercY(VIEW.maxLat);
const height = Math.round((top - mercY(VIEW.minLat)) * scale);
const project = (lat, lng) => [(lng - VIEW.minLng) * scale, (top - mercY(lat)) * scale];

function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let worst = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    const off = span
      ? Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / span
      : Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (off > worst) [worst, at] = [off, i];
  }
  if (worst <= tolerance) return [a, b];
  return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)];
}

function toPath(points, close = false) {
  const whole = points.map(([x, y]) => [Math.round(x), Math.round(y)]);
  let out = `M${whole[0][0]} ${whole[0][1]}l`;
  for (let i = 1; i < whole.length; i += 1) {
    const [dx, dy] = [whole[i][0] - whole[i - 1][0], whole[i][1] - whole[i - 1][1]];
    if (dx || dy) out += `${out.endsWith('l') || dx < 0 ? '' : ' '}${dx}${dy < 0 ? '' : ' '}${dy}`;
  }
  return out.endsWith('l') ? '' : out + (close ? 'z' : '');
}

const lengthOf = (points) => points.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0);

const border = JSON.parse(read('border.json')).points;
const outline = border.map(([lat, lng]) => ({ lat, lng }));
const rails = prepareDisplayRails(unpackRails(zlib.gunzipSync(read('osm-cache/network_v12.rnet.gz'))), [outline]).filter(
  (way) => !way.tags.service && ['rail', 'narrow_gauge'].includes(way.tags.railway)
);

// Join the pieces end to end, so a line between two towns is one stroke and not dozens.
const cellOf = ([x, y]) => `${Math.round(x)}:${Math.round(y)}`;
let lines = rails.map((way) => way.geometry.map((p) => project(p.lat, p.lon)));
const open = new Map();
lines.forEach((line, i) => [line[0], line.at(-1)].forEach((end) => open.set(cellOf(end), [...(open.get(cellOf(end)) ?? []), i])));
const used = new Set();
const joined = [];
lines.forEach((line, i) => {
  if (used.has(i)) return;
  used.add(i);
  let run = line;
  for (let turn = 0; turn < 2; turn += 1) {
    for (;;) {
      const next = (open.get(cellOf(run.at(-1))) ?? []).find((k) => !used.has(k));
      if (next === undefined) break;
      used.add(next);
      const more = cellOf(lines[next][0]) === cellOf(run.at(-1)) ? lines[next] : [...lines[next]].reverse();
      run = [...run, ...more.slice(1)];
    }
    run = [...run].reverse();
  }
  joined.push(run);
});
// The second track of a line falls on the first at this size: draw each stretch once.
const drawn = new Set();
lines = joined
  .sort((a, b) => lengthOf(b) - lengthOf(a))
  .filter((line) => {
    const cells = line.map(([x, y]) => `${Math.round(x / 4)}:${Math.round(y / 4)}`);
    const fresh = cells.filter((cell) => !drawn.has(cell)).length;
    cells.forEach((cell) => {
      const [x, y] = cell.split(':').map(Number);
      for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) drawn.add(`${x + dx}:${y + dy}`);
    });
    return lengthOf(line) >= MIN_LENGTH && fresh > 0;
  });

const railPath = lines.map((line) => toPath(simplify(line, TOLERANCE))).join('');
const ring = border.map(([lat, lng]) => project(lat, lng));
const half = Math.floor(ring.length / 2);
const borderPath = toPath([...simplify(ring.slice(0, half + 1), TOLERANCE).slice(0, -1), ...simplify(ring.slice(half), TOLERANCE)], true);
const svg = `<svg id="boot-sketch" aria-hidden="true" viewBox="0 0 ${WIDTH} ${height}"><path class="b" d="${borderPath}"/><path d="${railPath}"/></svg>\n`;
fs.writeFileSync(path.join(root, 'src', 'bootSketch.svg'), svg);
console.log(`${lines.length} lines, ${svg.length} bytes, ${zlib.brotliCompressSync(svg).length} compressed, 2000 x ${height}`);
