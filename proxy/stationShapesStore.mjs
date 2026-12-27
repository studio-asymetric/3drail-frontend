/**
 * Platforms and station buildings of Slovakia from OpenStreetMap, fetched once and kept on disk,
 * so the map can draw station plans without asking a public query server on every visit.
 */
import fs from 'node:fs';

const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const RETRY_MS = 15 * 60 * 1000;
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
export const SHAPES_QUERY = `[out:json][timeout:170];
area["ISO3166-1"="SK"][admin_level=2]->.sk;
(
  way["railway"="platform"](area.sk);
  way["public_transport"="platform"]["train"="yes"](area.sk);
  way["building"="train_station"](area.sk);
  way["public_transport"="station"]["train"="yes"](area.sk);
);
out geom tags;`;

const round = (value) => Math.round(value * 1e6) / 1e6;

/** Platforms that serve only trams or buses are not part of a railway station plan. */
function isRailPlatform(tags) {
  if (tags.train === 'yes') return true;
  return !['tram', 'bus', 'trolleybus'].some((mode) => tags[mode] === 'yes');
}

/** The first platform number in a tag like "1;2" or "2a". */
function platformRef(tags) {
  const raw = String(tags.local_ref ?? tags.ref ?? '').trim();
  return raw.split(/[;,]/)[0].trim().slice(0, 4);
}

/** GeoJSON features (platform / building) from an Overpass answer made with `out geom`. */
export function shapesFromOverpass(answer) {
  const features = [];
  for (const element of answer?.elements ?? []) {
    if (element.type !== 'way' || !Array.isArray(element.geometry) || element.geometry.length < 2) continue;
    const tags = element.tags ?? {};
    const isBuilding = tags.building === 'train_station' || tags.public_transport === 'station';
    const isPlatform = tags.railway === 'platform' || tags.public_transport === 'platform';
    if (!isBuilding && !isPlatform) continue;
    if (!isBuilding && !isRailPlatform(tags)) continue;
    const coordinates = element.geometry.map((point) => [round(point.lon), round(point.lat)]);
    const first = coordinates[0];
    const last = coordinates[coordinates.length - 1];
    const closed = coordinates.length >= 4 && first[0] === last[0] && first[1] === last[1];
    if (isBuilding && !closed) continue;
    const asArea = closed && tags.area !== 'no';
    const properties = { kind: isBuilding ? 'building' : 'platform' };
    const ref = isBuilding ? '' : platformRef(tags);
    if (ref) properties.ref = ref;
    features.push({
      type: 'Feature',
      properties,
      geometry: asArea
        ? { type: 'Polygon', coordinates: [coordinates] }
        : { type: 'LineString', coordinates },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** Keeps one answer of OpenStreetMap on disk. By default that is the platforms and buildings. */
export function createStationShapesStore({
  file,
  log = () => undefined,
  fetchImpl = fetch,
  endpoints = ENDPOINTS,
  query = SHAPES_QUERY,
  parse = shapesFromOverpass,
  minFeatures = 200,
  label = 'Station shapes',
}) {
  let saved = null; // { fetchedAt, collection }
  let fetching = null;
  let triedAt = 0;

  try {
    const read = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (read?.collection?.features?.length > minFeatures) saved = read;
  } catch {
    // nothing saved yet
  }

  const refresh = () => {
    fetching ??= (async () => {
      triedAt = Date.now();
      for (const endpoint of endpoints) {
        try {
          const response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: { 'User-Agent': 'rail-map-proxy/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `data=${encodeURIComponent(query)}`,
            signal: AbortSignal.timeout(190_000),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const collection = parse(await response.json());
          // a busy server answers with an empty or partial list: never replace good data with it
          if (collection.features.length <= minFeatures) throw new Error(`only ${collection.features.length} shapes`);
          saved = { fetchedAt: Date.now(), collection };
          fs.writeFileSync(file, JSON.stringify(saved));
          log(`${label}: ${collection.features.length}`);
          break;
        } catch (error) {
          log(`${label} from ${new URL(endpoint).host} failed: ${error instanceof Error ? error.message : error}`);
        }
      }
      fetching = null;
    })();
    return fetching;
  };

  return {
    /** The saved shapes at once (refreshed behind them when old); null while there are none. */
    async get() {
      const due = !saved || Date.now() - saved.fetchedAt > MAX_AGE_MS;
      if (due && (fetching || Date.now() - triedAt > RETRY_MS)) {
        void refresh();
      }
      return saved;
    },
    /** Resolves when no request to OpenStreetMap is running. */
    async settled() {
      await fetching;
    },
  };
}
