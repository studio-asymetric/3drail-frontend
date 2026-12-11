import { describe, expect, it } from 'vitest';
import { clipPolylineToOutline, pointInPolygon, type LatLngPolygon } from '../data/slovakiaClip';

// a square one degree on a side, spanning many latitude bands
const square: LatLngPolygon = [
  { lat: 48, lng: 18 },
  { lat: 48, lng: 19 },
  { lat: 49, lng: 19 },
  { lat: 49, lng: 18 },
];

describe('clipping to the border', () => {
  it('tells inside from outside', () => {
    expect(pointInPolygon({ lat: 48.5, lng: 18.5 }, square)).toBe(true);
    expect(pointInPolygon({ lat: 48.5, lng: 19.5 }, square)).toBe(false);
    expect(pointInPolygon({ lat: 47.9, lng: 18.5 }, square)).toBe(false);
  });

  it('cuts a long segment where it leaves, across bands', () => {
    const [chain] = clipPolylineToOutline([{ lat: 48.5, lng: 18.5 }, { lat: 49.5, lng: 18.5 }], [square]);
    expect(chain).toHaveLength(2);
    expect(chain[1].lat).toBeCloseTo(49, 6);
  });
});
