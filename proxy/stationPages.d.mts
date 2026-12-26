export function isStationPagePath(pathname: string): boolean;
export function stationSlug(name: string): string;
export function fullStationName(name: string): string;
export function buildStationIndex(
  rows: unknown[][],
  border: number[][]
): { bySlug: Map<string, { id: string; name: string }>; byId: Map<string, unknown>; aliases: Map<string, unknown> };
export function stationNeighbors(trips: Array<Array<{ id: string }>>): Map<string, Map<string, number>>;
export function createStationPages(options: any): (reqUrl: URL, res: any) => Promise<void>;
