/**
 * Slovakia's border from OpenStreetMap, fetched once and kept on disk, so the map does not wait on
 * (or depend on) a public search service on every visit. The map trims the rails to it.
 */
import fs from 'node:fs';

const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const SOURCE_URL =
  'https://nominatim.openstreetmap.org/search?country=Slovakia&format=geojson&polygon_geojson=1&polygon_threshold=0.002&limit=1';

/** The largest outer ring of a GeoJSON answer, as [lat, lng] pairs. */
export function borderPoints(geojson) {
  const geometry = geojson?.features?.[0]?.geometry;
  const rings =
    geometry?.type === 'Polygon'
      ? [geometry.coordinates[0]]
      : geometry?.type === 'MultiPolygon'
        ? geometry.coordinates.map((polygon) => polygon[0])
        : [];
  const ring = rings.sort((a, b) => b.length - a.length)[0] ?? [];
  return ring.map(([lng, lat]) => [lat, lng]);
}

export function createBorderStore({ file, log = () => undefined, fetchImpl = fetch }) {
  let saved = null; // { fetchedAt, points }
  let fetching = null;
  let triedAt = 0;

  try {
    const read = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (read?.points?.length > 100) saved = read;
  } catch {
    // nothing saved yet
  }

  const refresh = () => {
    fetching ??= (async () => {
      triedAt = Date.now();
      try {
        const response = await fetchImpl(SOURCE_URL, {
          headers: { 'User-Agent': 'rail-map-proxy/1.0' },
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const points = borderPoints(await response.json());
        // a stub or an error page must not replace a good border
        if (points.length <= 100) throw new Error(`only ${points.length} points`);
        saved = { fetchedAt: Date.now(), points };
        fs.writeFileSync(file, JSON.stringify(saved));
        log(`Border: ${points.length} points`);
      } catch (error) {
        log(`Border fetch failed: ${error instanceof Error ? error.message : error}`);
      } finally {
        fetching = null;
      }
    })();
    return fetching;
  };

  return {
    /** The saved border at once (refreshed behind it when old); null if there is none to be had. */
    async get() {
      const due = !saved || Date.now() - saved.fetchedAt > MAX_AGE_MS;
      if (due && (fetching || Date.now() - triedAt > RETRY_MS)) {
        const pending = refresh();
        if (!saved) await pending;
      }
      return saved;
    },
  };
}
