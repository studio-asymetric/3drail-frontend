import type { FeatureCollection } from 'geojson';

let cached: FeatureCollection | null = null;
let pending: Promise<FeatureCollection | null> | null = null;

/** The shapes loaded so far, if any (so a rebuilt map style can use them at once). */
export function loadedStationShapes(): FeatureCollection | null {
  return cached;
}

/** Platforms and station buildings from the proxy. Null when they are not available (yet). */
export function fetchStationShapes(): Promise<FeatureCollection | null> {
  if (cached) return Promise.resolve(cached);
  pending ??= (async () => {
    try {
      const response = await fetch('/proxy/station-shapes?mode=station-shapes', {
        cache: 'no-cache', // ask whether a saved copy is still current before using it
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as FeatureCollection;
      if (!Array.isArray(data?.features) || data.features.length === 0) return null;
      cached = data;
      return data;
    } catch {
      return null;
    } finally {
      pending = null;
    }
  })();
  return pending;
}
