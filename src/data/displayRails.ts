import { earlyFetch } from './earlyFetch';
import type { OSMWay } from './osmRailService';
import { unpackRails } from './packRails';

/** Also written in index.html, which asks for it before the app has loaded. */
export const DISPLAY_RAILS_URL = '/proxy/osm/rails?mode=osm&level=rails&v=1';

/** Slovakia's rails ready to draw, or null when the server has none (an older or just started one). */
export async function fetchDisplayRails(): Promise<OSMWay[] | null> {
  try {
    const response = await earlyFetch(DISPLAY_RAILS_URL, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return null;
    const ways = unpackRails(new Uint8Array(await response.arrayBuffer())) as OSMWay[];
    return ways.length > 0 ? ways : null;
  } catch {
    return null;
  }
}
