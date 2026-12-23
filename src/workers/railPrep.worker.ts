/// <reference lib="webworker" />
/**
 * Loads and prepares the rail network off the main thread: download + decode the pack,
 * clip it to Slovakia, close the small gaps between ways and pick what is drawn. Used by the
 * region pages, and by Slovakia's only when the server has no prepared rails (displayRails.ts).
 * Done on the page this froze it for about a second on load (more on slow phones).
 */
import { fetchSimplifiedNetwork, type OSMWay } from '../data/osmRailService';
import type { LatLngPolygon } from '../data/slovakiaClip';
import { prepareDisplayRails } from '../data/railDisplay';

type Request = { outline: LatLngPolygon[]; region?: string };

self.onmessage = async (event: MessageEvent<Request>) => {
  try {
    let ways: OSMWay[] = [];
    let meta: unknown;
    for (let attempt = 0; attempt < 3 && ways.length === 0; attempt += 1) {
      const result = await fetchSimplifiedNetwork(event.data.region && event.data.region !== 'sk' ? event.data.region : undefined);
      ways = result.ways;
      meta = result.meta;
      if (ways.length === 0 && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
      }
    }
    self.postMessage({ ok: true, display: prepareDisplayRails(ways, event.data.outline), meta });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
