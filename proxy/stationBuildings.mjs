/**
 * Station buildings named after the station in or next to them, done once on the server so the
 * map does not have to. Each named building gets a point of its own ("building-name") at its
 * roomiest spot; the map puts the station's dot and name there.
 */

/** A station this close to a building's wall (in metres) belongs to it. */
const NEAR_METERS = 60;
const metersPerLat = 110_540;

const ringOf = (feature) => (feature.geometry.type === 'Polygon' ? feature.geometry.coordinates[0] : null);

function contains(ring, lng, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function nearestVertexMeters(ring, lng, lat) {
  const metersPerLng = 111_320 * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (const [x, y] of ring) {
    best = Math.min(best, Math.hypot((x - lng) * metersPerLng, (y - lat) * metersPerLat));
  }
  return best;
}

function area(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  }
  return Math.abs(sum / 2);
}

/** The most spacious spot inside a ring (a rough pole of inaccessibility), as [lng, lat]. */
function labelSpot(ring) {
  const lat0 = ring.reduce((sum, [, y]) => sum + y, 0) / ring.length;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const pts = ring.map(([x, y]) => [x * kx, y * metersPerLat]);
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const edgeDistance = (x, y) => {
    let best = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [ax, ay] = pts[j];
      const [bx, by] = pts[i];
      const dx = bx - ax;
      const dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
      best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
    }
    return best;
  };
  let spot = [(minX + maxX) / 2 / kx, (minY + maxY) / 2 / metersPerLat];
  let bestDistance = -1;
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const x = minX + ((maxX - minX) * i) / steps;
      const y = minY + ((maxY - minY) * j) / steps;
      if (!contains(ring, x / kx, y / metersPerLat)) continue;
      const distance = edgeDistance(x, y);
      if (distance > bestDistance) {
        bestDistance = distance;
        spot = [x / kx, y / metersPerLat];
      }
    }
  }
  return spot;
}

/**
 * @param shapes a FeatureCollection of platforms and buildings
 * @param stations [{ name, lat, lng }]
 * @returns the same collection with a "building-name" point added for each building that has a station
 */
export function nameStationBuildings(shapes, stations) {
  const pad = (NEAR_METERS + 5) / metersPerLat;
  const buildings = [];
  shapes.features.forEach((feature, index) => {
    const ring = ringOf(feature);
    if (feature.properties?.kind !== 'building' || !ring) return;
    const xs = ring.map((point) => point[0]);
    const ys = ring.map((point) => point[1]);
    buildings.push({
      index,
      ring,
      west: Math.min(...xs) - pad * 1.7,
      east: Math.max(...xs) + pad * 1.7,
      south: Math.min(...ys) - pad,
      north: Math.max(...ys) + pad,
    });
  });

  // for each building: the nearest station (one inside it counts as distance 0)
  const named = new Map();
  for (const station of stations) {
    if (!station.name) continue;
    let bestIndex = -1;
    let bestScore = Infinity;
    for (const { index, ring, west, east, south, north } of buildings) {
      if (station.lng < west || station.lng > east || station.lat < south || station.lat > north) continue;
      const inside = contains(ring, station.lng, station.lat);
      const distance = inside ? 0 : nearestVertexMeters(ring, station.lng, station.lat);
      if (distance > NEAR_METERS) continue;
      // the larger building wins between two that both hold the station
      const score = distance - (inside ? 1e-6 * area(ring) : 0);
      if (score < bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    if (bestIndex < 0) continue;
    const current = named.get(bestIndex);
    if (!current || bestScore < current.score) named.set(bestIndex, { name: station.name, score: bestScore });
  }

  const names = [...named].map(([index, { name }]) => ({
    type: 'Feature',
    properties: { kind: 'building-name', name },
    geometry: { type: 'Point', coordinates: labelSpot(ringOf(shapes.features[index])) },
  }));
  return { type: 'FeatureCollection', features: [...shapes.features, ...names] };
}
