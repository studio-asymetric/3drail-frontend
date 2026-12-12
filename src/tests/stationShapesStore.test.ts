// @vitest-environment node
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain module of the proxy
import { shapesFromOverpass } from '../../proxy/stationShapesStore.mjs';

const way = (tags: Record<string, string>, ring: number[][]) => ({
  type: 'way',
  tags,
  geometry: ring.map(([lon, lat]) => ({ lat, lon })),
});
const square = [[19, 48], [19.001, 48], [19.001, 48.001], [19, 48.001], [19, 48]];

describe('station shapes from OpenStreetMap', () => {
  it('keeps a closed platform as an area, with its number', () => {
    const { features } = shapesFromOverpass({ elements: [way({ railway: 'platform', ref: '2;3' }, square)] });
    expect(features).toHaveLength(1);
    expect(features[0].geometry.type).toBe('Polygon');
    expect(features[0].properties).toEqual({ kind: 'platform', ref: '2' });
  });

  it('keeps an open platform as a line, and area=no as a line', () => {
    const open = square.slice(0, 3);
    const { features } = shapesFromOverpass({
      elements: [way({ railway: 'platform' }, open), way({ railway: 'platform', area: 'no' }, square)],
    });
    expect(features.map((f: { geometry: { type: string } }) => f.geometry.type)).toEqual(['LineString', 'LineString']);
  });

  it('drops tram and bus platforms unless they serve trains too', () => {
    const { features } = shapesFromOverpass({
      elements: [
        way({ railway: 'platform', tram: 'yes' }, square),
        way({ public_transport: 'platform', bus: 'yes' }, square),
        way({ railway: 'platform', tram: 'yes', train: 'yes' }, square),
      ],
    });
    expect(features).toHaveLength(1);
  });

  it('keeps closed station buildings only', () => {
    const { features } = shapesFromOverpass({
      elements: [way({ building: 'train_station' }, square), way({ building: 'train_station' }, square.slice(0, 3))],
    });
    expect(features).toHaveLength(1);
    expect(features[0].properties.kind).toBe('building');
  });
});
