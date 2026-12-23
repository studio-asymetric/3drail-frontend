/**
 * From the plain rail pack to what the map draws: cut at the border, small gaps closed, side
 * tracks marked. The proxy runs this once for everybody (scripts/buildRailDisplay.mjs turns this
 * file into proxy/railDisplay.mjs); the page only does it itself when the proxy has none ready.
 */
import type { OSMWay } from './osmRailService';
import { clipWaysToOutline, type LatLngPolygon } from './slovakiaClip';
import { closeRailGaps } from './railStitch';
import { classifyDisplayRails } from './railGeoJson';

export function prepareDisplayRails(ways: OSMWay[], outline: LatLngPolygon[]): OSMWay[] {
  const plain = ways.map((way) => ({ ...way, tags: { railway: way.tags?.railway ?? 'rail' } }));
  return classifyDisplayRails(closeRailGaps(clipWaysToOutline(plain, outline)));
}
