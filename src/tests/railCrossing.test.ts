import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { buildRouteGraph, traceRoute } from '../../proxy/railRoute.mjs';

/** Metres to degrees around 48.18 N. */
const M_LAT = 1 / 110_574;
const M_LNG = 1 / 74_250;
const at = (east: number, north: number) => ({ lat: 48.18 + north * M_LAT, lng: 17.13 + east * M_LNG });
const way = (...points: Array<[number, number]>) => ({ geometry: points.map(([e, n]) => at(e, n)) });

type Graph = { lat: number[]; lng: number[]; adjacency: Array<Array<{ to: number }>> };
/** The graph vertex nearest to a point (coordinates are rounded to about a metre). */
const nodeAt = (graph: Graph, east: number, north: number) => {
  const p = at(east, north);
  let best = -1;
  let bestD = 3;
  graph.lat.forEach((lat, i) => {
    const d = Math.hypot((lat - p.lat) / M_LAT, (graph.lng[i] - p.lng) / M_LNG);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
};
const linked = (graph: Graph, a: number, b: number) => graph.adjacency[a].some((edge) => edge.to === b);

describe('rail graph: lines that cut through each other', () => {
  it('does not join two tracks that leave one switch and cross 150 m on (Bratislava-Vinohrady)', () => {
    // Both leave the switch at (0,0) heading north-east; A bends right and B left, so they cross at (0,150).
    const graph = buildRouteGraph([
      way([0, -300], [0, 0]),
      way([0, 0], [-6, 75], [0, 150], [12, 300], [30, 500]),
      way([0, 0], [6, 75], [-6, 225], [-30, 500]),
    ]) as Graph;
    const crossing = nodeAt(graph, 0, 150);
    expect(crossing).toBeGreaterThanOrEqual(0);
    // the vertex of A that lies on B gains no link to B
    expect(graph.adjacency[crossing]).toHaveLength(2);
  });

  it('does not let a train turn where two lines cross sharply on a shared vertex', () => {
    // A runs west-east, B south-west to north-east; they share the vertex (0,0) at about 48 degrees.
    const graph = buildRouteGraph([
      way([-300, 0], [0, 0], [300, 0]),
      way([-200, -180], [0, 0], [200, 180]),
    ]) as Graph;
    const p = at(0, 0);
    const there = graph.lat
      .map((lat, i) => i)
      .filter((i) => Math.abs(graph.lat[i] - p.lat) < 2e-5 && Math.abs(graph.lng[i] - p.lng) < 2e-5);
    // one vertex per line, each straight through
    expect(there).toHaveLength(2);
    there.forEach((i) => expect(graph.adjacency[i]).toHaveLength(2));
    const west = nodeAt(graph, -300, 0);
    const northEast = nodeAt(graph, 200, 180);
    const sharesVertex = there.some((i) => linked(graph, i, west) && linked(graph, i, northEast));
    expect(sharesVertex).toBe(false);
  });

  it('keeps a real switch on a shared vertex (lines part at a few degrees)', () => {
    const graph = buildRouteGraph([
      way([0, -300], [0, 0], [0, 300]),
      way([0, -300], [0, 0], [40, 300]),
    ]) as Graph;
    const p = at(0, 0);
    const there = graph.lat.filter((lat, i) => Math.abs(lat - p.lat) < 2e-5 && Math.abs(graph.lng[i] - p.lng) < 2e-5);
    expect(there).toHaveLength(1);
  });

  it('still joins a branch whose first vertex was drawn a metre off the main line', () => {
    const graph = buildRouteGraph([way([0, -300], [0, 300]), way([1, 0], [60, 200])]) as Graph;
    const branchStart = nodeAt(graph, 1, 0);
    expect(graph.adjacency[branchStart].length).toBeGreaterThan(1);
    expect(linked(graph, branchStart, nodeAt(graph, 60, 200))).toBe(true);
  });
});

describe('rail graph: spurs, sidings and yards', () => {
  // from (0,0) to (1000,0) there are two ways: a siding straight across and the line, which
  // bulges 150 m north; the line carries on both sides (a vertex every 50 m, so it is a real network)
  const steps = (from: number, to: number, north: (e: number) => number): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (let e = from; e <= to; e += 50) out.push([e, north(e)]);
    return out;
  };
  const bulge = (e: number) => (e <= 250 ? (e / 250) * 150 : e >= 750 ? ((1000 - e) / 250) * 150 : 150);
  const ways = [
    way(...steps(-3000, 0, () => 0)),
    way(...steps(1000, 4000, () => 0)),
    way(...steps(0, 1000, bulge)),
    { ...way(...steps(0, 1000, () => 0)), service: 'siding' },
  ];
  const run = (options?: { serviceFactor: number }) => {
    const graph = buildRouteGraph(ways, { keepShort: true, ...options });
    const result = traceRoute(graph, [at(-2000, 0), at(3000, 0)]);
    return result.segments[0] as Array<[number, number]>;
  };
  const northMost = (line: Array<[number, number]>) => Math.max(...line.map(([lat]) => (lat - 48.18) / M_LAT));

  it('takes the shorter siding when nothing says otherwise', () => {
    expect(northMost(run())).toBeLessThan(20);
  });

  it('prefers the line when sidings count more than their length', () => {
    expect(northMost(run({ serviceFactor: 3 }))).toBeGreaterThan(100);
  });
});
