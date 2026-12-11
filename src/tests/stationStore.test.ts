import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { createStationStore, sameStationName } from '../../proxy/stationStore.mjs';

const store = () =>
  createStationStore({
    // a folder that does not exist: nothing is read, and a save fails quietly
    file: 'no-such-folder/stations.json',
    // never reach the network from a test
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
const row = (name: string, kind = 'stop') => ({ name, kind });

describe('station store', () => {
  it('knows an abbreviated name is the same station', () => {
    expect(sameStationName('Žiar n.Hronom', 'Žiar nad Hronom')).toBe(true);
    expect(sameStationName('Bratislava-N.Mesto', 'Bratislava-Nové Mesto')).toBe(true);
    expect(sameStationName('Trnava predm.', 'Trnava predmestie')).toBe(true);
    expect(sameStationName('Štrba', 'Štrba OŽ')).toBe(false);
  });

  it('moves a station to where ZSR has it, keeps its id, and adds the missing ones', () => {
    const stations = store();
    stations.observe(
      '281',
      [row('Nosice', 'pass'), row('Dunajská Streda'), row('Výh. Rybník', 'wait'), row('Kútniky', 'pass')],
      [
        { lat: 49.1332, lng: 18.3542 },
        { lat: 47.9934, lng: 17.608 },
        { lat: 48.1, lng: 17.2 },
        { lat: 47.9848, lng: 17.6467 },
      ]
    );
    const rows = stations.merge([['1', 'Nosice', 49.12933, 18.35564, 40, '', '']]);
    expect(rows[0].slice(0, 4)).toEqual(['1', 'Nosice', 49.1332, 18.3542]);
    // a train calls there: added; a loop and a point nothing says is a station: not
    expect(rows.map((r: unknown[]) => r[1])).toEqual(['Nosice', 'Dunajská Streda']);
  });

  it('takes a new name on the spot of an old one as a rename, and skips signal boxes', () => {
    const stations = store();
    stations.observe(
      '7',
      [row('Pezinok-Grinava'), row('Komárno St. 4')],
      [
        { lat: 48.28, lng: 17.25 },
        { lat: 47.76, lng: 18.1 },
      ]
    );
    const rows = stations.merge([['2', 'Pezinok zast.', 48.2803, 17.2501, 12, '', '']]);
    expect(rows).toEqual([['2', 'Pezinok-Grinava', 48.28, 17.25, 12, '', '']]);
  });

  it('ignores a stop list that does not line up with the route points', () => {
    const stations = store();
    stations.observe('1', [row('A'), row('B')], [{ lat: 48, lng: 17 }]);
    expect(stations.merge([])).toEqual([]);
  });
});
