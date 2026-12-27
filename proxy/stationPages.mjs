/**
 * Server-rendered pages for Slovak railway stations: /stanica (the list), /stanica/<name> and their
 * sitemap. Plain HTML that reads the same with and without JavaScript; the live map is one link away.
 */

import { BUSY_STATIONS, delayTone, escapeHtml, hubHtml, stationTraffic, words } from './stationHub.mjs';

export const STATION_SITEMAP_PATH = '/sitemap-stations.xml';

/** A board this fresh is shown as it is; an older one is asked for again. */
const BOARD_FRESH_MS = 60_000;
/** When cp.sk does not answer, a board up to this old is still shown (with its time). */
const BOARD_STALE_MS = 10 * 60_000;
const BOARD_WAIT_MS = 8_000;
const BOARD_RETRY_MS = 30_000;
/** A crawler going through a thousand pages must not turn into a thousand requests at once. */
const BOARD_PARALLEL = 6;
const BOARD_CACHE_LIMIT = 2000;
const BOARD_ROWS = 20;
/** Green up to 2 minutes late, like the map (LATE_FROM_MINUTES in src/data/trainService.ts). */
const LATE_FROM_MINUTES = 3;
const NEARBY_COUNT = 6;
const NEARBY_METERS = 25_000;
const CONNECTED_COUNT = 8;

export function isStationPagePath(pathname) {
  return pathname === STATION_SITEMAP_PATH || /^\/stanica(\/|$)/i.test(pathname);
}

export const stationSlug = (name) => words(name).join('-');

/** ZSR's cut-short names written out, as people search for them ("Žiar n.Hronom"). */
const ABBREVIATIONS = [
  [/ N\.Mesto\b|-N\.Mesto\b/, (match) => `${match[0]}Nové Mesto`],
  [/ N\.Ves\b/, ' Nová Ves'],
  [/ n\.\s*/, ' nad '],
  [/ p\.\s*/, ' pod '],
  [/ (zast\.|z\.)$/, ' zastávka'],
  [/ predm\.$/, ' predmestie'],
  [/ nákl\.st\.$/, ' nákladná stanica'],
  [/Spiš\.Sobota/, 'Spišská Sobota'],
  [/ Bohuslav\.$/, ' Bohuslavice'],
  [/Ľadová Jas\.$/, 'Ľadová Jaskyňa'],
];

export const fullStationName = (name) => ABBREVIATIONS.reduce((full, [short, long]) => full.replace(short, long), String(name));

/** JSON inside a <script>: no "</script>" can end it early. */
const jsonForHtml = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

const meters = (a, b) =>
  Math.hypot((a.lat - b.lat) * 110_574, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

/** Ray casting over [lat, lng] pairs. */
export function insideBorder(points, lat, lng) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [aLat, aLng] = points[i];
    const [bLat, bLng] = points[j];
    if (aLat > lat !== bLat > lat && lng < ((bLng - aLng) * (lat - aLat)) / (bLat - aLat) + aLng) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * The stations that get a page, from the app's station rows `[id, name, lat, lng, trips, ...]`.
 * Names that fold to one address are numbered; the order does not depend on traffic, so an address
 * keeps meaning the same station.
 */
export function buildStationIndex(rows, border) {
  const stations = rows
    .filter((row) => insideBorder(border, row[2], row[3]))
    .map((row) => ({ id: String(row[0]), name: fullStationName(row[1]), source: row[1], lat: row[2], lng: row[3], trips: row[4] ?? 0 }))
    .sort((a, b) => Number(a.id.startsWith('zsr-')) - Number(b.id.startsWith('zsr-')) || a.id.localeCompare(b.id, 'en', { numeric: true }));
  const bySlug = new Map();
  const byId = new Map();
  for (const station of stations) {
    const base = stationSlug(station.name);
    if (!base) continue;
    let slug = base;
    for (let n = 2; bySlug.has(slug); n += 1) slug = `${base}-${n}`;
    station.slug = slug;
    bySlug.set(slug, station);
    byId.set(station.id, station);
  }
  // the short spelling's address leads to the full one
  const aliases = new Map();
  for (const station of byId.values()) {
    const short = stationSlug(station.source);
    if (!bySlug.has(short) && !aliases.has(short)) aliases.set(short, station);
  }
  return { bySlug, byId, aliases };
}

/**
 * The station a board's destination names, which cp.sk cuts short ("Bratislava hl.st."). Only an
 * unambiguous one: a wrong link is worse than none.
 */
function stationNamed(index, name) {
  const slug = stationSlug(fullStationName(name));
  const exact = index.bySlug.get(slug) ?? index.aliases.get(slug);
  if (exact) return exact;
  const short = words(name);
  if (short.length === 0) return null;
  let found = null;
  for (const station of index.bySlug.values()) {
    const full = words(station.name);
    if (full.length === short.length && short.every((word, i) => full[i].startsWith(word))) {
      if (found) return null;
      found = station;
    }
  }
  return found;
}

export function nearbyStations(index, station) {
  return [...index.bySlug.values()]
    .filter((other) => other !== station)
    .map((other) => ({ station: other, distance: meters(station, other) }))
    .filter((item) => item.distance <= NEARBY_METERS)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, NEARBY_COUNT);
}

/** Next stops of the trains that call here, the most frequent first. */
export function connectedStations(index, station, neighbors) {
  return [...(neighbors.get(station.id) ?? [])]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => index.byId.get(id))
    .filter((other) => other && other !== station)
    .slice(0, CONNECTED_COUNT);
}

/** id -> (neighbouring id -> trips) from trips' stop lists `[{ id }]`. */
export function stationNeighbors(trips) {
  const neighbors = new Map();
  const link = (from, to) => {
    let list = neighbors.get(from);
    if (!list) neighbors.set(from, (list = new Map()));
    list.set(to, (list.get(to) ?? 0) + 1);
  };
  for (const stops of trips) {
    for (let i = 1; i < stops.length; i += 1) {
      link(String(stops[i - 1].id), String(stops[i].id));
      link(String(stops[i].id), String(stops[i - 1].id));
    }
  }
  return neighbors;
}

const stationPath = (station) => `/stanica/${station.slug}`;

export function liveMapPath(station) {
  const query = new URLSearchParams({ station: station.source, sid: station.id, lat: String(station.lat), lng: String(station.lng) });
  return `/?${query}`;
}

const bratislavaTime = (at, options) => new Intl.DateTimeFormat('sk-SK', { timeZone: 'Europe/Bratislava', ...options }).format(at);

function delayCell(row) {
  if (row.delayMinutes > 0) {
    return `<td class="${row.delayMinutes >= LATE_FROM_MINUTES ? 'late' : 'ok'}">mešká ${row.delayMinutes} min</td>`;
  }
  if (/bez meškania/i.test(row.delayText ?? '')) return '<td class="ok">bez meškania</td>';
  return row.delayText ? `<td>${escapeHtml(row.delayText)}</td>` : '<td class="muted">–</td>';
}

function boardHtml(index, station, board, arrivals, now) {
  const id = arrivals ? 'prichody' : 'odchody';
  const heading = `<h2 id="${id}">${arrivals ? 'Príchody' : 'Odchody'}</h2>`;
  if (!board) {
    return `${heading}\n<p>Tabuľu sa teraz nepodarilo načítať. Skúste stránku obnoviť o chvíľu.</p>`;
  }
  const rows = board.rows.slice(0, BOARD_ROWS);
  if (rows.length === 0) {
    return `${heading}\n<p>Tabuľa teraz neuvádza žiadny ${arrivals ? 'prichádzajúci' : 'odchádzajúci'} vlak.</p>`;
  }
  const today = bratislavaTime(now, { day: 'numeric', month: 'numeric', year: 'numeric' }).replace(/\s/g, '');
  const body = rows
    .map((row) => {
      const [date = ''] = String(row.datetime ?? '').split(' ');
      const [day, month] = date.split('.');
      const later = date && date.replace(/\b0/g, '') !== today.replace(/\b0/g, '') ? ` <small>${Number(day)}. ${Number(month)}.</small>` : '';
      const other = stationNamed(index, row.destination);
      const place = other && other !== station
        ? `<a href="${stationPath(other)}">${escapeHtml(row.destination)}</a>`
        : escapeHtml(row.destination);
      const via = row.via ? `<small>cez ${escapeHtml(row.via)}</small>` : '';
      return `<tr><td class="time">${escapeHtml(row.time)}${later}</td><td>${escapeHtml(row.code)}</td><td>${place}${via}</td>${delayCell(row)}</tr>`;
    })
    .join('\n');
  return `${heading}
<div class="board"><table>
<thead><tr><th scope="col">Čas</th><th scope="col">Vlak</th><th scope="col">${arrivals ? 'Odkiaľ' : 'Kam'}</th><th scope="col">Meškanie</th></tr></thead>
<tbody>
${body}
</tbody>
</table></div>`;
}

const STYLE = `:root{color-scheme:light dark;--bg:#f5f5f5;--fg:#111;--muted:#666;--line:#d8d8d8;--late:#b42318;--ok:#1a7f37}
@media (prefers-color-scheme:dark){:root{--bg:#131313;--fg:#f4f4f4;--muted:#a0a0a0;--line:#333;--late:#ff8a80;--ok:#6fdd8b}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
main,header,footer{max-width:720px;margin:0 auto;padding:0 16px}
header,footer{padding-top:16px;padding-bottom:16px;font-size:13px}
a{color:inherit;text-underline-offset:2px}
h1{font-size:28px;line-height:1.2;letter-spacing:-.02em;margin:8px 0}
h2{font-size:18px;margin:28px 0 8px}
.map{display:inline-block;margin:8px 0;padding:10px 16px;border-radius:6px;background:var(--fg);color:var(--bg);text-decoration:none;font-weight:600}
.board{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;vertical-align:top;padding:7px 10px 7px 0;border-bottom:1px solid var(--line)}
th{font-weight:600;color:var(--muted);font-size:12px}
.time{white-space:nowrap;font-variant-numeric:tabular-nums}
small{display:block;color:var(--muted);font-size:12px}
.time small{display:inline}
.late{color:var(--late)}.ok{color:var(--ok)}.muted{color:var(--muted)}
ul{padding-left:1.1em}
.all{columns:2 220px}`;

function pageHtml({ title, description, canonical, jsonLd, body, noindex = false }) {
  return `<!doctype html>
<html lang="sk">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<meta name="robots" content="${noindex ? 'noindex, follow' : 'index, follow'}" />
<link rel="canonical" href="${escapeHtml(canonical)}" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Môj Vlak" />
<meta property="og:locale" content="sk_SK" />
<meta property="og:url" content="${escapeHtml(canonical)}" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:image" content="${escapeHtml(new URL('/og-image.png', canonical).href)}" />
<script type="application/ld+json">${jsonForHtml(jsonLd)}</script>
<style>${STYLE}</style>
</head>
<body>
<header><a href="/">Môj Vlak</a> › <a href="/stanica">Stanice</a></header>
<main>
${body}
</main>
<footer>Meškania a tabule odchodov a príchodov sú z cp.sk, poloha vlakov na mape z údajov Železníc Slovenskej republiky. <a href="/">Poloha vlakov na Slovensku</a></footer>
</body>
</html>
`;
}

const breadcrumbs = (origin, items) => ({
  '@type': 'BreadcrumbList',
  itemListElement: [['Môj Vlak', '/'], ['Stanice', '/stanica'], ...items].map(([name, path], i) => ({
    '@type': 'ListItem',
    position: i + 1,
    name,
    item: `${origin}${path}`,
  })),
});

const linkList = (items) => `<ul>${items.map(([station, note]) => `<li><a href="${stationPath(station)}">${escapeHtml(station.name)}</a>${note ?? ''}</li>`).join('')}</ul>`;

export function stationPageHtml({ index, station, departures, arrivals, neighbors, origin, now }) {
  const canonical = `${origin}${stationPath(station)}`;
  const connected = connectedStations(index, station, neighbors);
  const nearby = nearbyStations(index, station);
  const km = (value) => `${(value / 1000).toFixed(1).replace('.', ',')} km`;
  const title = `${station.name}: odchody, príchody a meškanie | Môj Vlak`;
  const description = `Odchody a príchody vlakov zo stanice ${station.name} s aktuálnym meškaním. Stanicu aj vlaky otvoríte na živej mape.`;
  const fetched = Math.min(...[departures, arrivals].filter(Boolean).map((board) => board.at));
  const body = `<h1>Stanica ${escapeHtml(station.name)}: odchody a príchody vlakov</h1>
<p>Vlaky zo stanice ${escapeHtml(station.name)} a ich aktuálne meškanie.${Number.isFinite(fetched) ? ` Stav o ${bratislavaTime(fetched, { hour: '2-digit', minute: '2-digit' })}.` : ''}</p>
<p><a class="map" href="${escapeHtml(liveMapPath(station))}">Otvoriť stanicu na živej mape</a></p>
${boardHtml(index, station, departures, false, now)}
${boardHtml(index, station, arrivals, true, now)}
${connected.length ? `<h2>Priame spojenie</h2>\n<p>Najbližšie zastavenia vlakov, ktoré tu stoja.</p>\n${linkList(connected.map((other) => [other]))}` : ''}
${nearby.length ? `<h2>Stanice v okolí</h2>\n${linkList(nearby.map(({ station: other, distance }) => [other, ` – ${km(distance)}`]))}` : ''}`;
  return pageHtml({
    title,
    description,
    canonical,
    noindex: station.trips === 0,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'TrainStation',
          '@id': `${canonical}#station`,
          name: station.name,
          url: canonical,
          geo: { '@type': 'GeoCoordinates', latitude: station.lat, longitude: station.lng },
          address: { '@type': 'PostalAddress', addressCountry: 'SK' },
        },
        breadcrumbs(origin, [[station.name, stationPath(station)]]),
      ],
    },
  });
}

export function stationSitemapXml(index, origin) {
  const paths = ['/stanica', ...[...index.bySlug.values()].filter((station) => station.trips > 0).map(stationPath).sort()];
  const urls = paths.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/**
 * @param stations  () => { key, rows }: the app's station rows and a key that changes with them
 * @param border    () => Promise<{ fetchedAt, points } | null>
 * @param neighbors () => Map from stationNeighbors
 * @param board     (name, arrivals) => Promise<{ rows }> from cp.sk
 * @param live      () => Promise<{ trains, calls }>: the feed's trains and their stops of the next hour
 */
export function createStationPages({ stations, border, neighbors, board, live = async () => ({ trains: [], calls: [] }), fontUrl = '', origin, notFoundHtml, send, log = () => undefined, now = Date.now }) {
  let index = null;
  let indexKey = '';
  const boards = new Map(); // key -> { at, rows } | { failedAt }
  const pending = new Map();

  const currentIndex = async () => {
    const outline = await border();
    if (!outline) return null;
    const { key, rows } = stations();
    const next = `${key}:${outline.fetchedAt}`;
    if (next !== indexKey) {
      index = buildStationIndex(rows, outline.points);
      indexKey = next;
    }
    return index.bySlug.size ? index : null;
  };

  const fetchBoard = (key, name, arrivals) => {
    let request = pending.get(key);
    if (request || pending.size >= BOARD_PARALLEL) return request;
    request = Promise.resolve()
      .then(() => board(name, arrivals))
      .then(
        (payload) => {
          if (boards.size >= BOARD_CACHE_LIMIT) boards.delete(boards.keys().next().value);
          boards.set(key, { at: now(), rows: payload.rows ?? [] });
        },
        (error) => {
          boards.set(key, { ...boards.get(key), failedAt: now() });
          log(`Station page board failed for ${name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      )
      .finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };

  const boardFor = async (name, arrivals) => {
    const key = `${arrivals ? 'arr' : 'dep'}:${name}`;
    const kept = boards.get(key);
    if (!(kept?.at > now() - BOARD_FRESH_MS) && !(kept?.failedAt > now() - BOARD_RETRY_MS)) {
      const request = fetchBoard(key, name, arrivals);
      if (request) {
        let timer;
        await Promise.race([request, new Promise((resolve) => (timer = setTimeout(resolve, BOARD_WAIT_MS)))]);
        clearTimeout(timer);
      }
    }
    const latest = boards.get(key);
    return latest?.at > now() - BOARD_STALE_MS ? latest : null;
  };

  /** The list page with what is going on now; a part that cannot be had is left out. */
  const hubPage = async (current) => {
    let feed = { trains: [], calls: [] };
    try {
      feed = await live();
    } catch (error) {
      log(`Station list live data failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const named = (name) => stationNamed(current, name);
    const traffic = stationTraffic(feed.calls, named);
    const busy = await Promise.all(
      traffic.busy.slice(0, BUSY_STATIONS).map(async (item) => ({ ...item, rows: (await boardFor(item.station.source, false))?.rows ?? [] }))
    );
    return hubHtml({
      stations: [...current.bySlug.values()].filter((station) => station.trips > 0),
      stationNamed: named,
      live: { trains: feed.trains, late: traffic.late, busy, clock: bratislavaTime(now(), { hour: '2-digit', minute: '2-digit' }) },
      origin,
      fontUrl,
      jsonLd: { '@context': 'https://schema.org', '@graph': [breadcrumbs(origin, [])] },
    });
  };
  const json = (res, status, body, cache) =>
    send(res, status, JSON.stringify(body), 'application/json; charset=utf-8', { 'Cache-Control': cache, 'X-Robots-Tag': 'noindex' });

  const html = (res, status, body, headers = {}) => send(res, status, body, 'text/html; charset=utf-8', headers);
  const redirect = (res, location) => {
    res.writeHead(301, { Location: location, 'Cache-Control': 'public, max-age=86400' });
    res.end();
  };
  const notFound = (res) => html(res, 404, notFoundHtml, { 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' });

  return async function handle(reqUrl, res) {
    let path;
    try {
      path = decodeURIComponent(reqUrl.pathname);
    } catch {
      notFound(res);
      return;
    }
    const current = await currentIndex();
    if (!current) {
      // not "gone": the list is not ready, come back soon
      html(res, 503, '<!doctype html><meta charset="utf-8"><title>Stanice sa načítavajú</title><p>Stanice sa načítavajú, skúste to o chvíľu.</p>', {
        'Retry-After': '60',
        'Cache-Control': 'no-store',
      });
      return;
    }
    if (path === STATION_SITEMAP_PATH) {
      send(res, 200, stationSitemapXml(current, origin), 'application/xml; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
      return;
    }
    // what the list page's search and "nearby" ask for
    if (path === '/stanica/data.json') {
      const list = [...current.bySlug.values()].filter((station) => station.trips > 0);
      json(res, 200, { stations: list.map((s) => [s.name, s.slug, s.lat, s.lng, s.trips]) }, 'public, max-age=3600');
      return;
    }
    if (path === '/stanica/next.json') {
      const asked = current.bySlug.get(reqUrl.searchParams.get('s') ?? '');
      if (!asked) {
        json(res, 404, { error: 'unknown station' }, 'no-cache');
        return;
      }
      const row = (await boardFor(asked.source, false))?.rows?.[0];
      const next = row
        ? { time: row.time, code: String(row.code).split(' ').slice(0, 2).join(' '), destination: row.destination, delay: row.delayMinutes, tone: delayTone(row.delayMinutes) }
        : null;
      json(res, 200, { next }, 'public, max-age=60');
      return;
    }
    const clean = path.replace(/\/+$/, '');
    const [, root, name, extra] = clean.split('/');
    if (extra !== undefined) {
      notFound(res);
      return;
    }
    // one address per page: "/stanica/Žilina/" moves to "/stanica/zilina"
    const slug = name === undefined ? '' : stationSlug(name);
    const station = slug ? (current.bySlug.get(slug) ?? current.aliases.get(slug)) : null;
    if (name !== undefined && !station) {
      notFound(res);
      return;
    }
    const canonical = station ? stationPath(station) : '/stanica';
    if (path !== canonical || root !== 'stanica') {
      redirect(res, `${canonical}${reqUrl.search}`);
      return;
    }
    if (!station) {
      html(res, 200, await hubPage(current), { 'Cache-Control': 'public, max-age=60' });
      return;
    }
    const [departures, arrivals] = await Promise.all([boardFor(station.source, false), boardFor(station.source, true)]);
    const page = stationPageHtml({ index: current, station, departures, arrivals, neighbors: neighbors(), origin, now: now() });
    html(res, 200, page, { 'Cache-Control': 'public, max-age=60' });
  };
}
