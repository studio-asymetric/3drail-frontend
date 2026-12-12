import type { Feature, FeatureCollection, Point } from 'geojson';

/** A station within this many metres of a building's name point stands at that building. */
const SAME_PLACE_METERS = 150;

/**
 * The server has put a "building-name" point in each station building that has a station. A
 * station of the same name near such a point is "in" the building: its dot goes to that point and
 * its own label is left out (the building shows the name).
 */
export function anchorStationsToBuildings(
  shapes: FeatureCollection,
  stations: Array<{ id: string; name: string; lat: number; lng: number }>
): Map<string, [number, number]> {
  const byName = new Map<string, Array<[number, number]>>();
  for (const feature of shapes.features as Feature[]) {
    if (feature.properties?.kind !== 'building-name' || feature.geometry.type !== 'Point') continue;
    const key = String(feature.properties.name ?? '').trim().toLowerCase();
    const [lng, lat] = (feature.geometry as Point).coordinates;
    const list = byName.get(key);
    if (list) list.push([lng, lat]);
    else byName.set(key, [[lng, lat]]);
  }
  const anchors = new Map<string, [number, number]>();
  if (byName.size === 0) return anchors;
  for (const station of stations) {
    const spots = byName.get(station.name.trim().toLowerCase());
    if (!spots) continue;
    const metersPerLng = 111_320 * Math.cos((station.lat * Math.PI) / 180);
    for (const [lng, lat] of spots) {
      if (Math.hypot((lng - station.lng) * metersPerLng, (lat - station.lat) * 110_540) <= SAME_PLACE_METERS) {
        anchors.set(station.id, [lng, lat]);
        break;
      }
    }
  }
  return anchors;
}
