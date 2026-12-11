// @vitest-environment node
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain module of the proxy
import { borderPoints } from '../../proxy/borderStore.mjs';

describe('the border from OpenStreetMap', () => {
  it('takes the largest outer ring, latitude first', () => {
    const ring = [[18, 48], [19, 48], [19, 49], [18, 48]];
    const islet = [[17, 47], [17.1, 47], [17, 47]];
    const geometry = { type: 'MultiPolygon', coordinates: [[islet], [ring]] };
    expect(borderPoints({ features: [{ geometry }] })).toEqual(ring.map(([lng, lat]) => [lat, lng]));
  });

  it('gives nothing for an empty answer', () => {
    expect(borderPoints({ features: [] })).toEqual([]);
  });
});
