// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
// @ts-expect-error plain module of the proxy
import { nameStationBuildings } from '../../proxy/stationBuildings.mjs';
import { anchorStationsToBuildings } from '../data/stationBuildings';

const building = (x: number, y: number, size = 0.0004) => ({
  type: 'Feature' as const,
  properties: { kind: 'building' },
  geometry: {
    type: 'Polygon' as const,
    coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]],
  },
});
const shapes = (...features: ReturnType<typeof building>[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features,
});
const namesIn = (collection: FeatureCollection) =>
  collection.features.filter((f) => f.properties?.kind === 'building-name');

describe('station names on buildings (server)', () => {
  it('adds a name point inside the building a station stands in', () => {
    const result = nameStationBuildings(shapes(building(19, 48)), [{ name: 'Zvolen', lat: 48.0002, lng: 19.0002 }]);
    const [name] = namesIn(result);
    expect(name.properties?.name).toBe('Zvolen');
    const [lng, lat] = (name.geometry as { coordinates: number[] }).coordinates;
    expect(lng).toBeGreaterThan(19);
    expect(lng).toBeLessThan(19.0004);
    expect(lat).toBeGreaterThan(48);
    expect(lat).toBeLessThan(48.0004);
  });

  it('uses a building next to the station, but not a far one', () => {
    expect(namesIn(nameStationBuildings(shapes(building(19, 48)), [{ name: 'X', lat: 48.0002, lng: 19.0007 }]))).toHaveLength(1);
    expect(namesIn(nameStationBuildings(shapes(building(19, 48)), [{ name: 'X', lat: 48.01, lng: 19.01 }]))).toHaveLength(0);
  });

  it('names a building once, after its nearest station', () => {
    const result = nameStationBuildings(shapes(building(19, 48)), [
      { name: 'Zvolen mesto', lat: 48.0003, lng: 19.0005 },
      { name: 'Zvolen', lat: 48.0002, lng: 19.0002 },
    ]);
    expect(namesIn(result).map((f) => f.properties?.name)).toEqual(['Zvolen']);
  });
});

describe('station dots on buildings (map)', () => {
  const named = nameStationBuildings(shapes(building(19, 48)), [{ name: 'Zvolen', lat: 48.0002, lng: 19.0002 }]);

  it('moves a station of the same name near the spot', () => {
    const anchors = anchorStationsToBuildings(named, [
      { id: 'a', name: 'zvolen', lat: 48.0003, lng: 19.0003 },
      { id: 'b', name: 'Zvolen mesto', lat: 48.0003, lng: 19.0003 },
      { id: 'c', name: 'Zvolen', lat: 48.5, lng: 19.5 },
    ]);
    expect([...anchors.keys()]).toEqual(['a']);
  });
});
