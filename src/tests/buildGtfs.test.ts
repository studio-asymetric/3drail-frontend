import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module without types
import { buildRailSubset } from '../../proxy/regions/buildGtfs.mjs';

const work: string[] = [];
afterEach(() => work.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** A feed of one tram line whose ids and names all carry the region's name. */
function feed(name: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `feed-${name}-`));
  work.push(dir);
  const files: Record<string, string> = {
    'routes.txt': `route_id,route_type\n${name}-route,0\n`,
    'trips.txt': `route_id,service_id,trip_id,shape_id\n${name}-route,${name}-service,${name}-trip,${name}-shape\n`,
    'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence\n${name}-trip,08:00:00,08:00:00,${name}-stop,1\n`,
    'shapes.txt': `shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n${name}-shape,50,14,1\n`,
    'stops.txt': `stop_id,stop_name,location_type\n${name}-stop,${name},0\n`,
    'calendar.txt': `service_id,monday\n${name}-service,1\n`,
    'calendar_dates.txt': `service_id,date,exception_type\n${name}-service,20261229,1\n`,
    'agency.txt': `agency_name\n${name}\n`,
    'feed_info.txt': `feed_publisher_name\n${name}\n`,
  };
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  return { dir, out: path.join(dir, 'out') };
}

const read = (dir: string) => Object.fromEntries(fs.readdirSync(dir).map((file) => [file, fs.readFileSync(path.join(dir, file), 'utf8')]));

describe('buildRailSubset', () => {
  it('keeps two regions apart when both are built at the same moment', async () => {
    const quiet = () => undefined;
    const alone = { pid: feed('pid'), jmk: feed('jmk') };
    await buildRailSubset(alone.pid.dir, alone.pid.out, quiet);
    await buildRailSubset(alone.jmk.dir, alone.jmk.out, quiet);

    const together = { pid: feed('pid'), jmk: feed('jmk') };
    await Promise.all([
      buildRailSubset(together.pid.dir, together.pid.out, quiet),
      buildRailSubset(together.jmk.dir, together.jmk.out, quiet),
    ]);

    expect(read(alone.pid.out)['stop_times.txt']).toContain('pid-trip,08:00:00');
    expect(read(together.pid.out)).toEqual(read(alone.pid.out));
    expect(read(together.jmk.out)).toEqual(read(alone.jmk.out));
  });
});
