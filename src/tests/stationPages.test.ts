import { describe, expect, it, vi } from 'vitest';
import {
  buildStationIndex,
  createStationPages,
  fullStationName,
  isStationPagePath,
  stationNeighbors,
  stationSlug,
} from '../../proxy/stationPages.mjs';
import { finalDestination } from '../../proxy/stationHub.mjs';

const border = [
  [47, 16],
  [47, 23],
  [50, 23],
  [50, 16],
];
const rows = [
  ['1', 'Žilina', 49.227, 18.746, 300],
  ['2', 'Žiar n.Hronom', 48.59, 18.85, 40],
  ['3', 'Teplá', 49.2, 18.75, 10],
  ['4', 'Tepla', 48.6, 18.86, 10],
  ['5', 'Gemer', 48.44, 20.3, 0],
  ['6', 'Wien Hbf', 51, 10, 90],
];

function setup({ outline = border as number[][] | null, fail = false, live = undefined as undefined | (() => Promise<any>) } = {}) {
  let time = Date.UTC(2026, 11, 26, 10, 0);
  const board = vi.fn(async (_name: string, _arrivals: boolean) => {
    if (fail) throw new Error('down');
    return {
      rows: [
        { time: '11:05', datetime: '26.12.2026 11:05:00', code: 'Os 7547', destination: 'Žiar n.Hronom', delayMinutes: 4, delayText: 'Aktuálne meškanie 4 minúty' },
        { time: '11:06', datetime: '26.12.2026 11:06:00', code: 'Os 7548', destination: 'Nikam', delayMinutes: 2, delayText: 'Aktuálne meškanie 2 minúty' },
        { time: '00:10', datetime: '27.12.2026 0:10:00', code: 'R 1 <b>', destination: 'Nikam', delayMinutes: 0, delayText: 'Aktuálne bez meškania' },
      ],
    };
  });
  const pages = createStationPages({
    stations: () => ({ key: 1, rows }),
    border: async () => (outline ? { fetchedAt: 1, points: outline } : null),
    neighbors: () => stationNeighbors([[{ id: '1' }, { id: '2' }]]),
    board,
    live,
    origin: 'https://mojvlak.sk',
    notFoundHtml: 'not found',
    send: (res: any, status: number, body: string, _type: string, headers: object) => Object.assign(res, { status, body, headers }),
    now: () => time,
  });
  const get = async (path: string) => {
    const res: any = {
      writeHead(status: number, headers: Record<string, string>) {
        Object.assign(res, { status, headers });
      },
      end() {},
    };
    await pages(new URL(path, 'http://x'), res);
    return res as { status: number; body: string; headers: Record<string, string> };
  };
  return { get, board, wait: (ms: number) => (time += ms) };
}

describe('station addresses', () => {
  it('folds diacritics and writes abbreviations out', () => {
    expect(stationSlug('Bratislava hlavná stanica')).toBe('bratislava-hlavna-stanica');
    expect(fullStationName('Žiar n.Hronom zast.')).toBe('Žiar nad Hronom zastávka');
    expect(fullStationName('Bratislava-N.Mesto')).toBe('Bratislava-Nové Mesto');
  });

  it('numbers names that fold to one address and leaves out stations abroad', () => {
    const index = buildStationIndex([...rows].reverse(), border);
    expect(index.bySlug.get('tepla')?.id).toBe('3');
    expect(index.bySlug.get('tepla-2')?.id).toBe('4');
    expect(index.bySlug.has('wien-hbf')).toBe(false);
  });

  it('knows which paths it answers', () => {
    expect(isStationPagePath('/stanica')).toBe(true);
    expect(isStationPagePath('/stanica/zilina')).toBe(true);
    expect(isStationPagePath('/sitemap-stations.xml')).toBe(true);
    expect(isStationPagePath('/stanicax')).toBe(false);
    expect(isStationPagePath('/')).toBe(false);
  });
});

describe('station pages', () => {
  it('renders the heading, trains with delays, links, canonical and structured data', async () => {
    const { get } = setup();
    const page = await get('/stanica/zilina');
    expect(page.status).toBe(200);
    expect(page.body).toContain('<h1>Stanica Žilina: odchody a príchody vlakov</h1>');
    expect(page.body).toContain('<link rel="canonical" href="https://mojvlak.sk/stanica/zilina" />');
    expect(page.body).toContain('"@type":"TrainStation"');
    expect(page.body).toContain('<td class="late">mešká 4 min</td>');
    expect(page.body).toContain('<td class="ok">mešká 2 min</td>');
    expect(page.body).toContain('bez meškania');
    expect(page.body).toContain('<a href="/stanica/ziar-nad-hronom">Žiar n.Hronom</a>');
    expect(page.body).toContain('Priame spojenie');
    expect(page.body).toContain('Stanice v okolí');
    expect(page.body).toContain('/?station=%C5%BDilina&amp;sid=1');
    expect(page.body).toContain('27. 12.');
    expect(page.body).toContain('R 1 &lt;b&gt;');
  });

  it('asks the board by the name the feed uses, and reuses it for a minute', async () => {
    const { get, board, wait } = setup();
    await get('/stanica/ziar-nad-hronom');
    await get('/stanica/ziar-nad-hronom');
    expect(board).toHaveBeenCalledTimes(2);
    expect(board).toHaveBeenCalledWith('Žiar n.Hronom', false);
    wait(61_000);
    await get('/stanica/ziar-nad-hronom');
    expect(board).toHaveBeenCalledTimes(4);
  });

  it('moves other spellings to the one address', async () => {
    const { get } = setup();
    for (const path of ['/stanica/%C5%BDilina', '/stanica/zilina/', '/Stanica/Zilina']) {
      const page = await get(path);
      expect([page.status, page.headers.Location]).toEqual([301, '/stanica/zilina']);
    }
    expect((await get('/stanica/ziar-n-hronom')).headers.Location).toBe('/stanica/ziar-nad-hronom');
  });

  it('answers 404 for stations it does not have', async () => {
    const { get, board } = setup();
    for (const path of ['/stanica/nikde', '/stanica/wien-hbf', '/stanica/zilina/x', '/stanica/%E0%A4%A']) {
      expect((await get(path)).status).toBe(404);
    }
    expect(board).not.toHaveBeenCalled();
  });

  it('stays up when cp.sk is down', async () => {
    const page = await setup({ fail: true }).get('/stanica/zilina');
    expect(page.status).toBe(200);
    expect(page.body).toContain('nepodarilo načítať');
  });

  it('says to come back, not "gone", before the border is known', async () => {
    expect((await setup({ outline: null }).get('/stanica/zilina')).status).toBe(503);
  });

  it('lists only served stations in the sitemap, and keeps the others out of the index', async () => {
    const { get } = setup();
    const xml = (await get('/sitemap-stations.xml')).body;
    expect(xml).toContain('<loc>https://mojvlak.sk/stanica/zilina</loc>');
    expect(xml).toContain('<loc>https://mojvlak.sk/stanica</loc>');
    expect(xml).not.toContain('gemer');
    expect(xml).not.toContain('wien');
    expect((await get('/stanica/gemer')).body).toContain('noindex');
    expect((await get('/stanica')).body).toContain('href="/stanica/zilina"');
  });
});

describe('station list page', () => {
  const trains = [
    { CisloVlaku: '274', TypVlaku: 'railjet', Meska: 268, InfoZoStanice: 'Žilina', Nazov: 'railjet 274 Budapest-Nyugati -> Praha jih', Popis: '(x) Štúrovo št. hr. -> Kúty št. hr. (y)' },
    { CisloVlaku: '7546', TypVlaku: 'Os', Meska: 0, Nazov: 'Os 7546', Popis: '(x) Žilina -> Čadca (y)' },
  ];
  const calls = ['274', '7546', '99'].map((train) => ({ train, name: 'Žilina', delay: train === '274' ? 268 : 0 }));

  it('takes the final destination, not the border', () => {
    expect(finalDestination(trains[0])).toBe('Praha');
    expect(finalDestination(trains[1])).toBe('Čadca');
    expect(finalDestination({ Nazov: 'EC 1', Popis: '(x) Košice -> Čadca št. hr. (y)' })).toBe('Čadca');
  });

  it('shows late trains, late and busy stations and every station', async () => {
    const { get } = setup({ live: async () => ({ trains, calls }) });
    const page = (await get('/stanica')).body;
    expect(page).toContain('1 z 2 vlakov mešká 3 min a viac');
    expect(page).toContain('→ Praha<small>');
    expect(page).toContain('+268 min');
    expect(page).toContain('1 z 3 vlakov mešká 3 min a viac');
    expect(page).toContain('3 vlaky za hodinu');
    expect(page).toContain('href="/stanica/ziar-nad-hronom"');
    expect(page).toContain('<link rel="canonical" href="https://mojvlak.sk/stanica" />');
    expect(page).not.toContain('href="/stanica/gemer"');
  });

  it('still lists the stations when there is no live data', async () => {
    const { get } = setup({
      live: async () => {
        throw new Error('down');
      },
    });
    const page = await get('/stanica');
    expect(page.status).toBe(200);
    expect(page.body).not.toContain('Práve teraz');
    expect(page.body).toContain('href="/stanica/zilina"');
  });

  it('answers the search and nearby requests', async () => {
    const { get } = setup();
    expect(JSON.parse((await get('/stanica/data.json')).body).stations[0].slice(0, 2)).toEqual(['Žilina', 'zilina']);
    expect(JSON.parse((await get('/stanica/next.json?s=zilina')).body).next).toMatchObject({ time: '11:05', tone: 'd1' });
    expect((await get('/stanica/next.json?s=nikde')).status).toBe(404);
  });
});
