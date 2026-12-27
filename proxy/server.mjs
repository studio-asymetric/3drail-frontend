import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { aheadKinds, classifyStops, isNonStopName, normalizeStationName, parseTrainDetail } from './trainDetail.mjs';
import { withForeignStops } from './foreignStops.mjs';
import { simplifyOsmPayload } from './simplifyRail.mjs';
import { loadMimoriadnosti } from './mimoriadnosti.mjs';
import {
  fetchMaptilerRails,
  fetchMaptilerRailsDisplay,
  flattenSimplifiedRail,
  mergeConnectedWays,
  RAIL_SHAPE_VERSION,
  simplifyStraights,
  stitchRailNetwork,
} from './maptilerRails.mjs';
import { closeRailHoles, repairCachedRailTiles } from './closeRailHoles.mjs';
import { fetchMaptilerLandcover, fetchMaptilerWater, WATER_ZOOM } from './maptilerWater.mjs';
import {
  fetchMaptilerAsset,
  fetchSlimVectorTile,
  maptilerPathFromRequest,
  railatlasStyle,
  withAbsoluteAssetUrls,
} from './maptilerStyle.mjs';
import { packRails, unpackRails } from './packRails.mjs';
import { prepareDisplayRails } from './railDisplay.mjs';
import {
  buildRouteGraph,
  decodePolyline,
  encodePolyline,
  ROUTE_ALGORITHM_VERSION,
  traceRoute,
} from './railRoute.mjs';
import { CP_TRAINS_BOARD_URL, fetchStationBoard, IDOS_ALL_BOARD_URL, IDOS_BOARD_URL, IDOS_BRNO_BOARD_URL } from './cpStationBoard.mjs';
import { createDetailRoutes, createTraceWorker } from './detailRoute.mjs';
import { createLegChecks } from './legChecks.mjs';
import { createStationStore } from './stationStore.mjs';
import { createDelayHistory } from './delayHistory.mjs';
import { createBorderStore } from './borderStore.mjs';
import { PASSAGES_QUERY, passagesFromOverpass } from './stationPassages.mjs';
import { createStationShapesStore } from './stationShapesStore.mjs';
import { nameStationBuildings } from './stationBuildings.mjs';
import { createJourneyStore } from './journeys.mjs';
import { createRegionHub, requestedRegions } from './regions/hub.mjs';
import { ensureRailwayTunnels, mergeTunnelWays } from './osmTunnels.mjs';
import { classifyPath, NOT_FOUND_HTML } from './staticSite.mjs';
import { createStationPages, isStationPagePath, stationNeighbors } from './stationPages.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const config = {
  cookies: process.env.PROXY_COOKIES ?? '',
  endpoint: process.env.PROXY_ENDPOINT ?? 'https://mapa.zsr.sk/api/action',
  action: process.env.PROXY_ACTION ?? 'gtall',
  args: process.env.PROXY_ARGS ?? '{}',
  cacheFile: process.env.PROXY_CACHE_FILE ?? path.join(__dirname, 'cache.json'),
  logFile: process.env.PROXY_LOG_FILE ?? path.join(__dirname, 'proxy.log'),
  osmEndpoint: process.env.OSM_ENDPOINT ?? 'https://overpass-api.de/api/interpreter',
  osmTimeout: Number(process.env.OSM_TIMEOUT ?? 60),
  osmCacheDir: process.env.OSM_CACHE_DIR ?? path.join(__dirname, 'osm-cache'),
  osmCacheDuration: Number(process.env.OSM_CACHE_DURATION ?? 30 * 24 * 60 * 60),
  maptilerKey: process.env.MAPTILER_KEY ?? '',
  maptilerZoom: Number(process.env.MAPTILER_ZOOM ?? 11),
  maptilerDisplayZoom: Number(process.env.MAPTILER_DISPLAY_ZOOM ?? 14),
};

const port = Number(process.env.PROXY_PORT ?? 3001);
const staticRoot = process.env.STATIC_ROOT
  ? path.resolve(process.env.STATIC_ROOT)
  : '';

const detailCache = new Map();
// A train's page carries every point it passes and ZSR's estimates ahead, newer than the position
// feed: an open train asks every 20 s, so keep it no longer than that (else estimates lag a minute).
const DETAIL_CACHE_MS = 15_000;
/** A train whose detail page failed is not asked for again for this long (ms). */
const DETAIL_ERROR_CACHE_MS = 60_000;
const DETAIL_CACHE_LIMIT = 600;
const stationBoardCache = new Map();
const STATION_BOARD_CACHE_MS = 45_000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pbf': 'application/x-protobuf',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
};

const PRIMARY_ORIGIN = 'https://mojvlak.sk';
const CANONICAL_ORIGINS = {
  'mojvlak.sk': PRIMARY_ORIGIN,
  'www.mojvlak.sk': PRIMARY_ORIGIN,
};
// The old brand's domain: everything on it moves permanently to the new one.
const LEGACY_HOSTS = new Set(['railatlas.eu', 'www.railatlas.eu']);

function hostnameOf(hostHeader) {
  return String(hostHeader ?? '')
    .split(':')[0]
    .trim()
    .toLowerCase();
}

function isLocalHostname(host) {
  return !host || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local');
}

function sendRedirect(res, location) {
  res.writeHead(301, {
    Location: location,
    'Cache-Control': 'public, max-age=86400',
  });
  res.end();
}

function redirectIfNotCanonical(req, res, reqUrl) {
  const host = hostnameOf(req.headers.host);
  const proto = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isIndexFile = reqUrl.pathname === '/index.html' || reqUrl.pathname === '/index.htm';
  const pathname = isIndexFile ? '/' : reqUrl.pathname;
  const origin = CANONICAL_ORIGINS[host];

  if (LEGACY_HOSTS.has(host)) {
    sendRedirect(res, `${PRIMARY_ORIGIN}${pathname}${reqUrl.search}`);
    return true;
  }

  if (isLocalHostname(host)) {
    if (isIndexFile) {
      sendRedirect(res, `${pathname}${reqUrl.search}`);
      return true;
    }
    return false;
  }

  if (!origin) {
    if (isIndexFile) {
      sendRedirect(res, `${pathname}${reqUrl.search}`);
      return true;
    }
    return false;
  }

  const needsRedirect = host.startsWith('www.') || proto === 'http' || isIndexFile;
  if (!needsRedirect) {
    return false;
  }
  sendRedirect(res, `${origin}${pathname}${reqUrl.search}`);
  return true;
}

function logMessage(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  fs.appendFileSync(config.logFile, line);
  console.log(message);
}

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) {
      return fallback;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value));
}

const NETWORK_PACK_NAME = 'network_v12.rnet.gz';
const MIN_NETWORK_WAYS = 500;
const SLOVAKIA_NETWORK_BOUNDS = {
  minLat: 47.7311798,
  maxLat: 49.6138162,
  minLng: 16.8331891,
  maxLng: 22.5657103,
};
let networkPackBuild = null;
let networkPackBrotli = null;

function acceptsGzip(res) {
  const accept = res.req?.headers?.['accept-encoding'] ?? '';
  return String(accept).includes('gzip');
}

function acceptsBrotli(res) {
  const accept = String(res.req?.headers?.['accept-encoding'] ?? '');
  return accept.split(',').some((part) => part.trim().split(';')[0] === 'br');
}

// Compressed copies of payloads that change rarely (journeys, stations), so a
// burst of clients costs one compression, not one each.
const compressedCache = new Map();
const COMPRESSED_CACHE_LIMIT = 12;

function brotli(payload, quality) {
  return zlib.brotliCompressSync(payload, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: payload.length,
    },
  });
}

/** Brotli when the client takes it (about a third smaller than gzip on our JSON), else gzip. */
function sendCompressed(res, statusCode, buffer, contentType, extraHeaders = {}, cacheKey = '') {
  const payload = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const encoding = payload.length > 256 ? (acceptsBrotli(res) ? 'br' : acceptsGzip(res) ? 'gzip' : null) : null;
  let body = payload;
  let used = null;
  if (encoding) {
    const key = cacheKey ? `${encoding}:${cacheKey}` : '';
    let compressed = key ? compressedCache.get(key) : undefined;
    if (!compressed) {
      compressed = encoding === 'br' ? brotli(payload, key ? 9 : 5) : zlib.gzipSync(payload, { level: 6 });
      if (key) {
        if (compressedCache.size >= COMPRESSED_CACHE_LIMIT) {
          compressedCache.delete(compressedCache.keys().next().value);
        }
        compressedCache.set(key, compressed);
      }
    }
    if (compressed.length < payload.length) {
      body = compressed;
      used = encoding;
    }
  }
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    ...(used ? { 'Content-Encoding': used } : {}),
    Vary: 'Accept-Encoding',
    ...extraHeaders,
  });
  res.end(body);
}

function sendJson(res, statusCode, payload, meta) {
  const body = JSON.stringify(meta ? { ...payload, __proxy_meta: meta } : payload);
  sendCompressed(res, statusCode, body, 'application/json; charset=utf-8');
}

/** A short ETag for a body (strings and buffers; remembered per body so it is hashed once). */
const etagMemo = new Map();
function etagOf(body) {
  if (Buffer.isBuffer(body)) {
    let tag = etagMemo.get(body);
    if (!tag) {
      tag = `"${crypto.createHash('sha1').update(body).digest('hex').slice(0, 20)}"`;
      if (etagMemo.size > 64) etagMemo.clear();
      etagMemo.set(body, tag);
    }
    return tag;
  }
  const key = `${body.length}:${body.slice(0, 64)}:${body.slice(-64)}`;
  let entry = etagMemo.get(key);
  if (!entry || entry.body !== body) {
    entry = { body, tag: `"${crypto.createHash('sha1').update(body).digest('hex').slice(0, 20)}"` };
    if (etagMemo.size > 64) etagMemo.clear();
    etagMemo.set(key, entry);
  }
  return entry.tag;
}

/**
 * Sends a body the browser may keep: with an ETag, so asking again (another page of the site, the
 * next visit) costs a 304 when it has not changed.
 */
function sendReusable(req, res, body, contentType, cacheControl, cacheKey = '') {
  const etag = etagOf(body);
  if (req?.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl, Vary: 'Accept-Encoding' });
    res.end();
    return;
  }
  sendCompressed(res, 200, body, contentType, { 'Cache-Control': cacheControl, ETag: etag }, cacheKey);
}

function collectCachedWays(prefix) {
  const byId = new Map();
  if (!fs.existsSync(config.osmCacheDir)) {
    return [];
  }
  const files = fs.readdirSync(config.osmCacheDir).filter(
    (file) => file.startsWith(prefix) && file.endsWith('.json')
  );
  files.forEach((file) => {
    const payload = readJson(path.join(config.osmCacheDir, file), null);
    if (!payload || !Array.isArray(payload.elements)) {
      return;
    }
    if (payload.shapeVersion !== RAIL_SHAPE_VERSION) {
      return;
    }
    payload.elements.forEach((way) => {
      const geometry = way?.geometry || [];
      if (geometry.length < 2) {
        return;
      }
      const existing = byId.get(way.id);
      if (!existing || geometry.length > (existing.geometry || []).length) {
        byId.set(way.id, way);
      }
    });
  });
  return Array.from(byId.values());
}

function collectCoarseWays() {
  return collectCachedWays('coarse_').filter((way) => {
    const railway = way.tags?.railway ?? 'rail';
    return railway === 'rail' || railway === 'narrow_gauge';
  });
}

function sealNetwork(ways) {
  const stitched = stitchRailNetwork(ways);
  return closeRailHoles(stitched, { skipEdges: false });
}

async function buildNetworkPack() {
  fs.mkdirSync(config.osmCacheDir, { recursive: true });
  logMessage('Building simplified network pack from OpenFreeMap tiles');
  const maptiler = await fetchMaptilerRails(
    SLOVAKIA_NETWORK_BOUNDS,
    config.osmCacheDir,
    config.maptilerKey,
    config.maptilerZoom
  );
  const ways = (maptiler.elements ?? []).map(flattenSimplifiedRail);
  logMessage(
    `Loaded ${ways.length} OpenFreeMap ways for network pack (${maptiler.maptilerTiles ?? 0} tiles, ${maptiler.missingTiles ?? 0} missing)`
  );
  if (ways.length < MIN_NETWORK_WAYS) {
    throw new Error(
      `OpenFreeMap rail pack too small (${ways.length} ways from ${maptiler.maptilerTiles ?? 0} tiles)`
    );
  }
  const sealed = sealNetwork(ways);
  const consecutive = mergeConnectedWays(sealed.elements);
  const reshaped = simplifyStraights(consecutive);
  const restitched = stitchRailNetwork(reshaped.elements);
  const elements = mergeConnectedWays(restitched).map(flattenSimplifiedRail);
  const packed = packRails(elements);
  const gzipped = zlib.gzipSync(Buffer.from(packed.buffer, packed.byteOffset, packed.byteLength), {
    level: 9,
  });
  const packPath = path.join(config.osmCacheDir, NETWORK_PACK_NAME);
  fs.writeFileSync(packPath, gzipped);
  const pointCount = elements.reduce((sum, way) => sum + (way.geometry?.length ?? 0), 0);
  logMessage(
    `Packed simplified network: ${elements.length} ways, ${pointCount} points, holes ${sealed.found} found / ${sealed.closed} closed / ${sealed.remaining} left, ${gzipped.length} gzip bytes`
  );
  return { packPath, gzipped, wayCount: elements.length, pointsAfter: pointCount };
}

function networkPackPath() {
  return path.join(config.osmCacheDir, NETWORK_PACK_NAME);
}

function unpackNetworkWayCount(filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size < 16) {
    return 0;
  }
  let raw = fs.readFileSync(filePath);
  try {
    raw = zlib.gunzipSync(raw);
  } catch {
    // already uncompressed
  }
  if (raw.length < 12 || raw.subarray(0, 4).toString('ascii') !== 'RNET') {
    return 0;
  }
  return raw.readUInt32LE(8);
}

function isHealthyNetworkPack(filePath) {
  return unpackNetworkWayCount(filePath) >= MIN_NETWORK_WAYS;
}

async function ensureNetworkPack() {
  const packPath = networkPackPath();
  if (isHealthyNetworkPack(packPath)) {
    return packPath;
  }
  if (!networkPackBuild) {
    networkPackBuild = buildNetworkPack()
      .then((built) => built.packPath)
      .finally(() => {
        networkPackBuild = null;
      });
  }
  const built = await Promise.race([
    networkPackBuild,
    new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
  ]);
  if (built && isHealthyNetworkPack(built)) {
    return built;
  }
  const error = new Error('Network pack is building');
  error.code = 'BUILDING';
  throw error;
}

function warmupNetworkPack() {
  ensureNetworkPack().catch((error) => {
    if (error?.code === 'BUILDING') {
      return;
    }
    logMessage(
      `Network pack warmup failed: ${error instanceof Error ? error.message : String(error)}`
    );
  });
}

// --- Train route tracing ------------------------------------------------
// The client sends its stations as one encoded polyline; the proxy traces the
// route on the same rail pack the map draws and returns encoded polylines.
const ROUTE_CACHE_LIMIT = 4000;
const ROUTE_MAX_STOPS = 400;
const ROUTE_MAX_PARAM = 8000;
const routeCache = new Map();
let routeGraph = null;
let routeGraphPack = '';
let routeGraphBuild = null;

const borderStore = createBorderStore({
  file: path.join(path.dirname(config.cacheFile), 'border.json'),
  log: logMessage,
});

const stationShapesStore = createStationShapesStore({
  file: path.join(path.dirname(config.cacheFile), 'station-shapes.json'),
  log: logMessage,
});

// Underpasses, stairs and lifts: asked for on their own, after the platforms, and optional.
const stationPassagesStore = createStationShapesStore({
  file: path.join(path.dirname(config.cacheFile), 'station-passages.json'),
  log: logMessage,
  query: PASSAGES_QUERY,
  parse: passagesFromOverpass,
  minFeatures: 100,
  label: 'Station passages',
});

// The shapes with each station building named after its station. Worked out again only when
// OpenStreetMap's shapes were refreshed or the station positions changed.
let namedShapes = null; // { key, body }

async function handleStationShapes(req, res) {
  const shapes = await stationShapesStore.get();
  if (!shapes) {
    sendJson(res, 503, { error: 'station shapes not available yet' });
    return;
  }
  try {
    if (!stationsBody || stationsBody.version !== stationStore.version()) {
      const version = stationStore.version();
      stationsBody = { version, body: buildStationsBody() };
    }
    // null until the first answer: the plan is then sent without them
    const passages = await stationPassagesStore.get();
    const key = `${shapes.fetchedAt}-${passages?.fetchedAt ?? 0}-${stationsBody.version}`;
    if (namedShapes?.key !== key) {
      const rows = JSON.parse(stationsBody.body).stations ?? [];
      const stations = rows.map((row) => ({ name: row[1], lat: row[2], lng: row[3] }));
      const named = nameStationBuildings(shapes.collection, stations);
      if (passages) named.features.push(...passages.collection.features);
      namedShapes = { key, body: JSON.stringify(named) };
    }
    // Checked on every visit (a 304 when nothing changed): kept for a fixed time instead, plans from
    // before an update stay on screen even after a hard refresh, which misses requests this late.
    sendReusable(
      req,
      res,
      namedShapes.body,
      'application/geo+json; charset=utf-8',
      'no-cache',
      `station-shapes-${key}`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Station shapes failed: ${message}`);
    sendJson(res, 500, { error: message });
  }
}

// The rails as the map draws them (cut at the border, gaps closed, side tracks marked). Every
// visitor's browser used to work this out for itself, after waiting for the border; now it is done
// once here, and again only when the rail pack or the border changes.
let displayRails = null; // { key, body }

async function preparedDisplayRails() {
  const packPath = await ensureNetworkPack();
  const border = await borderStore.get();
  if (!border) {
    return null;
  }
  const key = `${fs.statSync(packPath).mtimeMs}-${border.fetchedAt}`;
  if (displayRails?.key !== key) {
    const stored = fs.readFileSync(packPath);
    const raw = stored[0] === 0x1f && stored[1] === 0x8b ? zlib.gunzipSync(stored) : stored;
    const started = Date.now();
    const rails = prepareDisplayRails(unpackRails(raw), [border.points.map(([lat, lng]) => ({ lat, lng }))]);
    if (rails.length === 0) {
      return null;
    }
    displayRails = { key, body: Buffer.from(packRails(rails, { markSides: true })) };
    logMessage(`Prepared display rails: ${rails.length} ways in ${Date.now() - started} ms`);
  }
  return displayRails;
}

async function handleDisplayRails(req, res) {
  let rails = null;
  try {
    rails = await preparedDisplayRails();
  } catch (error) {
    if (error?.code !== 'BUILDING') {
      logMessage(`Display rails failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!rails) {
    // the page then prepares them itself from the plain pack
    sendJson(res, 503, { error: 'display rails not available yet' });
    return;
  }
  // rails change a few times a year: a kept copy is shown at once and checked behind it
  sendReusable(
    req,
    res,
    rails.body,
    'application/octet-stream',
    'public, max-age=3600, stale-while-revalidate=2592000',
    `display-rails-${rails.key}`
  );
}

async function handleBorder(res) {
  const border = await borderStore.get();
  if (!border) {
    sendJson(res, 503, { error: 'border not available yet' });
    return;
  }
  sendCompressed(
    res,
    200,
    JSON.stringify({ points: border.points }),
    'application/json; charset=utf-8',
    { 'Cache-Control': 'public, max-age=86400' },
    `border-${border.fetchedAt}`
  );
}

// Stations and their positions as ZSR's live data shows them, kept next to the journeys.
const stationStore = createStationStore({
  file: path.join(path.dirname(config.cacheFile), 'stations.json'),
  log: logMessage,
});
stationStore.load();

// How late each train was, day by day, from what is fetched anyway.
const delayHistory = createDelayHistory({
  dir: process.env.DELAY_HISTORY_DIR ?? path.join(path.dirname(config.cacheFile), 'delay-history'),
  keepDays: Number(process.env.DELAY_HISTORY_DAYS) || undefined,
  log: logMessage,
});
// a redeploy stops the process: write what is still in memory first
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    delayHistory.flush();
    process.exit(0);
  });
}

// Every running train's route and timetable, kept across restarts in /data.
const journeyStore = createJourneyStore({
  onStops: (train, stops, points) => {
    stationStore.observe(train, stops, points);
    delayHistory.observeStops(train, stops);
  },
  file: path.join(path.dirname(config.cacheFile), 'journeys.json'),
  log: logMessage,
  legChecks: {
    fix: (key) => legChecks.fix(key),
    add: (legs) => legChecks.add(legs),
  },
  fetchDetail: async (train) => (await fetchTrainDetailStops(train)).stops,
  classify: (train, stops) => classifyStops(stops, gtfsCallsFor(train), stopKindsFor(train)),
});
// Every leg of the coarse routes is checked once against the detailed tracks, in the background.
// its tiles are often not cached yet, so a batch gets longer than a route someone is waiting for
const checkWorker = createTraceWorker(config.osmCacheDir, 240_000);
const legChecks = createLegChecks({
  file: path.join(path.dirname(config.cacheFile), 'leg-checks.json'),
  run: (guides, ends) => checkWorker({ guides, ends }),
  onFixed: (keys) => {
    detailRoutes.forget(keys);
    journeyStore.applyLegChecks();
  },
  log: logMessage,
});
journeyStore.load();

// Detailed lines of opened trains' routes, traced on demand in a worker.
const detailRoutes = createDetailRoutes({
  file: path.join(path.dirname(config.cacheFile), 'detail-legs.json'),
  cacheDir: config.osmCacheDir,
  log: logMessage,
});

async function handleRouteDetail(req, res, reqUrl) {
  const sig = reqUrl.searchParams.get('sig') ?? '';
  const input = /^[0-9a-f]{8,40}$/.test(sig) ? journeyStore.detailInput(sig) : null;
  if (!input) {
    sendJson(res, 404, { error: 'unknown route' });
    return;
  }
  try {
    const detail = await detailRoutes.get(sig, input);
    sendReusable(req, res, JSON.stringify({ sig, line: detail.line, at: detail.at }), 'application/json; charset=utf-8', 'no-cache');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Detail route failed for ${sig}: ${message}`);
    sendJson(res, 502, { error: message });
  }
}

async function ensureRouteGraph() {
  const packPath = await ensureNetworkPack();
  const stamp = `${packPath}:${fs.statSync(packPath).mtimeMs}`;
  if (routeGraph && routeGraphPack === stamp) {
    return routeGraph;
  }
  if (!routeGraphBuild) {
    routeGraphBuild = Promise.resolve()
      .then(() => {
        let raw = fs.readFileSync(packPath);
        try {
          raw = zlib.gunzipSync(raw);
        } catch {
          // already uncompressed
        }
        const graph = buildRouteGraph(unpackRails(raw));
        routeGraph = graph;
        routeGraphPack = stamp;
        routeCache.clear();
        logMessage(`Route graph ready: ${JSON.stringify(graph.stats)}`);
        journeyStore.setGraph(graph);
        return graph;
      })
      .finally(() => {
        routeGraphBuild = null;
      });
  }
  return routeGraphBuild;
}

const JOURNEY_SYNC_MS = 60 * 60 * 1000;

/** Hourly: fetch every train even with nobody on the site, so routes are ready. */
function scheduleJourneySync() {
  const run = async () => {
    try {
      await ensureRouteGraph();
      const { state } = await refreshGtall({ force: true, ping: false });
      if (Array.isArray(state.data)) {
        journeyStore.observe(state.data);
      }
      logMessage(`Journey sync: ${JSON.stringify(journeyStore.stats())}`);
    } catch (error) {
      logMessage(`Journey sync failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  setTimeout(run, 8_000);
  setInterval(run, JOURNEY_SYNC_MS);
}

/** How old the train list may get before it is fetched for the delay history alone (0 = never). */
const DELAY_SAMPLE_MS = Number(process.env.DELAY_SAMPLE_MINUTES ?? 5) * 60 * 1000;

/**
 * With nobody on the site the list is fetched only hourly, too rarely to see how trains arrive.
 * These fetches leave the journeys alone: they would ask ZSR for every train's stop list.
 */
function scheduleDelaySampling() {
  if (!(DELAY_SAMPLE_MS > 0)) return;
  let triedAt = Date.now();
  setInterval(async () => {
    const newest = Math.max(triedAt, (readTrainState().lastFetch ?? 0) * 1000);
    if (Date.now() - newest < DELAY_SAMPLE_MS) return;
    triedAt = Date.now();
    try {
      await refreshGtall({ force: true, ping: false, journeys: false });
    } catch (error) {
      logMessage(`Delay sample failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, 30_000);
}

function currentJourneys(reqUrl) {
  return regionHub.journeys(
    requestedRegions(reqUrl),
    {
      body: journeyStore.payload(),
      etag: journeyStore.etag(),
    },
    onlyRegions(reqUrl)
  );
}

/**
 * The journeys payload split in two: the timetables, and the route lines they run on. Lines hardly
 * change, so the browser keeps them (also between visits) and fetches only the ones it lacks; each
 * line has a tag that changes when its geometry does.
 */
const splitCache = new Map(); // etag -> { lite, routes, tags }
function splitJourneys(body, etag) {
  let split = splitCache.get(etag);
  if (!split) {
    const payload = JSON.parse(body);
    const routes = payload.routes ?? {};
    const tags = {};
    for (const [sig, route] of Object.entries(routes)) {
      tags[sig] = crypto.createHash('sha1').update(JSON.stringify(route)).digest('base64url').slice(0, 10);
    }
    const lite = JSON.stringify({ v: payload.v ?? 2, tags, journeys: payload.journeys ?? [] });
    split = { lite, routes, tags };
    if (splitCache.size > 8) splitCache.delete(splitCache.keys().next().value);
    splitCache.set(etag, split);
  }
  return split;
}

/** Route lines by signature: `sigs=a,b,c` (the ones the browser does not have yet). */
function handleRoutes(req, res, reqUrl) {
  const { body, etag } = currentJourneys(reqUrl);
  const { routes } = splitJourneys(body, etag);
  const out = {};
  for (const sig of (reqUrl.searchParams.get('sigs') ?? '').split(',')) {
    if (sig && routes[sig]) out[sig] = routes[sig];
  }
  sendCompressed(res, 200, JSON.stringify({ routes: out }), 'application/json; charset=utf-8', {
    'Cache-Control': 'no-cache',
  });
}

function handleJourneys(req, res, reqUrl) {
  const full = currentJourneys(reqUrl);
  let { body, etag } = full;
  if (reqUrl.searchParams.get('routes') === 'tags' && etag) {
    body = splitJourneys(full.body, full.etag).lite;
    etag = `${etag.replace(/"$/, '')}-t"`;
  }
  if (etag && req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
    res.end();
    return;
  }
  sendCompressed(
    res,
    200,
    body,
    'application/json; charset=utf-8',
    {
      'Cache-Control': 'no-cache',
      ETag: etag,
    },
    `journeys${etag}`
  );
}

/** ZSSK mimoriadnosti (delays, cancellations, closures) as structured events. */
async function handleDisruptions(res) {
  try {
    const payload = await loadMimoriadnosti();
    sendCompressed(res, 200, JSON.stringify(payload), 'application/json; charset=utf-8', {
      'Cache-Control': 'public, max-age=60',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Mimoriadnosti fetch failed: ${message}`);
    sendJson(res, 502, { error: 'mimoriadnosti unavailable' });
  }
}

function warmupRouteGraph() {
  ensureRouteGraph().catch((error) => {
    if (error?.code === 'BUILDING') {
      setTimeout(warmupRouteGraph, 15_000);
      return;
    }
    logMessage(`Route graph warmup failed: ${error instanceof Error ? error.message : String(error)}`);
  });
}

async function handleRoute(reqUrl, res) {
  const encoded = reqUrl.searchParams.get('w') ?? '';
  if (!encoded || encoded.length > ROUTE_MAX_PARAM || !/^[\x3f-\x7e]+$/.test(encoded)) {
    sendJson(res, 400, { error: 'Missing or invalid waypoints' });
    return;
  }
  let points;
  try {
    points = decodePolyline(encoded);
  } catch {
    points = [];
  }
  const valid =
    points.length >= 2 &&
    points.length <= ROUTE_MAX_STOPS &&
    points.every(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180);
  if (!valid) {
    sendJson(res, 400, { error: 'Waypoints must be 2 to 400 points' });
    return;
  }

  let graph;
  try {
    graph = await ensureRouteGraph();
  } catch (error) {
    const building = error?.code === 'BUILDING';
    res.setHeader('Retry-After', '10');
    sendJson(res, 503, { error: building ? 'Rail network is building' : 'Route graph unavailable' });
    return;
  }

  let body = routeCache.get(encoded);
  if (body) {
    routeCache.delete(encoded);
  } else {
    const result = traceRoute(
      graph,
      points.map(([lat, lng]) => ({ lat, lng }))
    );
    body = JSON.stringify({
      v: ROUTE_ALGORITHM_VERSION,
      network: NETWORK_PACK_NAME,
      segments: result.segments.map((line) => encodePolyline(line)),
      hops: result.hops.map((hop) => (hop === 'ok' ? 1 : hop === 'gap' ? 0 : -1)),
    });
    if (routeCache.size >= ROUTE_CACHE_LIMIT) {
      routeCache.delete(routeCache.keys().next().value);
    }
  }
  routeCache.set(encoded, body);
  sendCompressed(res, 200, body, 'application/json; charset=utf-8', {
    'Cache-Control': 'public, max-age=86400',
  });
}

// --- Station list ---------------------------------------------------------
// The page only needs station names, coordinates and how busy each station is.
// Built once from the bundled GTFS so the browser no longer downloads ~3.8 MB of
// timetable text to get them.
let stationsBody = null;

function gtfsDir() {
  const candidates = [
    staticRoot ? path.join(staticRoot, 'gtfs') : '',
    path.join(__dirname, '..', 'public', 'gtfs'),
    path.join(__dirname, '..', 'dist', 'gtfs'),
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'stops.txt'))) ?? null;
}

/** trainNumber -> normalized names of the stations it calls at, from GTFS (null = not loaded). */
let gtfsCalls = null;
/** trainNumber -> its GTFS trips, each with the stops in order: [{ name, arr, dep }]. */
let gtfsTrips = null;

/** Stations the train calls at per the GTFS timetable, or null when it is not in the feed. */
function gtfsCallsFor(train) {
  if (!gtfsCalls) {
    gtfsCalls = new Map();
    gtfsTrips = new Map();
    try {
      const dir = gtfsDir();
      if (dir) {
        const read = (name) => parseCsvRows(fs.readFileSync(path.join(dir, name), 'utf8'));
        const stops = read('stops.txt');
        const stopName = new Map(
          stops.rows.map((row) => [row[stops.headers.indexOf('stop_id')], row[stops.headers.indexOf('stop_name')]])
        );
        const trips = read('trips.txt');
        const tripTrain = new Map();
        trips.rows.forEach((row) => {
          // trip_short_name looks like "Ex 629 TATRAN": the number is the second token.
          const number = String(row[trips.headers.indexOf('trip_short_name')] ?? '').split(/\s+/)[1];
          if (number && /^\d+$/.test(number)) {
            tripTrain.set(row[trips.headers.indexOf('trip_id')], number);
          }
        });
        const times = read('stop_times.txt');
        const tripIdx = times.headers.indexOf('trip_id');
        const stopIdx = times.headers.indexOf('stop_id');
        const arrIdx = times.headers.indexOf('arrival_time');
        const depIdx = times.headers.indexOf('departure_time');
        const seqIdx = times.headers.indexOf('stop_sequence');
        const byTrip = new Map();
        times.rows.forEach((row) => {
          const number = tripTrain.get(row[tripIdx]);
          const name = stopName.get(row[stopIdx]);
          if (!number || !name) {
            return;
          }
          if (!gtfsCalls.has(number)) {
            gtfsCalls.set(number, new Set());
          }
          gtfsCalls.get(number).add(normalizeStationName(name));
          const list = byTrip.get(row[tripIdx]) ?? [];
          list.push({ seq: Number(row[seqIdx]) || 0, id: row[stopIdx], name, arr: row[arrIdx], dep: row[depIdx] });
          byTrip.set(row[tripIdx], list);
        });
        byTrip.forEach((list, tripId) => {
          const number = tripTrain.get(tripId);
          list.sort((a, b) => a.seq - b.seq);
          if (!gtfsTrips.has(number)) {
            gtfsTrips.set(number, []);
          }
          gtfsTrips.get(number).push({ stops: list });
        });
      }
    } catch (error) {
      logMessage(`GTFS call index failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return gtfsCalls.get(String(train)) ?? null;
}

// What each train does at each station, learned while the stations were still ahead of it
// (ZSR only times the stops then). Kept on disk and per train number: timetables repeat daily.
const STOP_MEMORY_FILE = path.join(path.dirname(config.cacheFile), 'stop-memory.json');
const STOP_MEMORY_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** trainNumber -> { at, kinds: { normalizedName: 'stop' | 'pass' } } */
const stopMemory = new Map();
let stopMemoryTimer = null;

try {
  const saved = JSON.parse(fs.readFileSync(STOP_MEMORY_FILE, 'utf8'));
  Object.entries(saved ?? {}).forEach(([train, entry]) => {
    if (entry && Date.now() - entry.at < STOP_MEMORY_TTL_MS) {
      stopMemory.set(train, entry);
    }
  });
} catch {
  // first start
}

function rememberStopKinds(train, rows) {
  const learned = aheadKinds(rows);
  if (learned.length === 0) {
    return;
  }
  const entry = stopMemory.get(train) ?? { at: 0, kinds: {} };
  let changed = false;
  learned.forEach(([name, kind]) => {
    if (entry.kinds[name] !== kind) {
      entry.kinds[name] = kind;
      changed = true;
    }
  });
  if (!changed) {
    return;
  }
  entry.at = Date.now();
  stopMemory.set(train, entry);
  if (!stopMemoryTimer) {
    stopMemoryTimer = setTimeout(() => {
      stopMemoryTimer = null;
      try {
        fs.writeFileSync(STOP_MEMORY_FILE, JSON.stringify(Object.fromEntries(stopMemory)));
      } catch (error) {
        logMessage(`Stop memory save failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }, 5000);
  }
}

function stopKindsFor(train) {
  const number = Number(train);
  // The train going the other way usually has the neighbouring number (10719 / 10720) and
  // calls at the same stations: its memory fills in what this train has not shown yet.
  const partner = Number.isInteger(number) ? String(number % 2 === 0 ? number - 1 : number + 1) : null;
  const own = stopMemory.get(String(train));
  const other = partner ? stopMemory.get(partner) : null;
  if (!own && !other) {
    return null;
  }
  return new Map([...Object.entries(other?.kinds ?? {}), ...Object.entries(own?.kinds ?? {})]);
}

/** The ZSR rows plus the stops abroad (Budapest, Brno, ...) that only the GTFS timetable knows. */
function withForeignStopsFor(train, rows) {
  gtfsCallsFor(train); // makes sure the GTFS index is built
  return withForeignStops(rows, gtfsTrips?.get(String(train)) ?? []);
}

function parseCsvRows(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  const split = (line) => {
    const cells = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"') {
        if (quoted && line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = !quoted;
        }
      } else if (char === ',' && !quoted) {
        cells.push(current);
        current = '';
      } else {
        current += char;
      }
    }
    cells.push(current);
    return cells;
  };
  const headers = split(lines[0] ?? '').map((cell) => cell.trim());
  return { headers, rows: lines.slice(1).map(split) };
}

function buildStationsBody() {
  // The old timetable export only seeds the list: positions and new stations come from ZSR's
  // live data (stationStore). Without the export the list is the live one alone.
  const dir = gtfsDir();
  const stops = dir
    ? parseCsvRows(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'))
    : { headers: [], rows: [] };
  const col = (name) => stops.headers.indexOf(name);
  const [idIdx, nameIdx, latIdx, lonIdx, codeIdx, uicIdx] = [
    'stop_id',
    'stop_name',
    'stop_lat',
    'stop_lon',
    'stop_code',
    'stop_uic_code',
  ].map(col);
  const trips = new Map();
  const stopTimesPath = dir ? path.join(dir, 'stop_times.txt') : '';
  if (stopTimesPath && fs.existsSync(stopTimesPath)) {
    const stopTimes = parseCsvRows(fs.readFileSync(stopTimesPath, 'utf8'));
    const stopIdx = stopTimes.headers.indexOf('stop_id');
    stopTimes.rows.forEach((row) => {
      const id = row[stopIdx];
      trips.set(id, (trips.get(id) ?? 0) + 1);
    });
  }
  const stations = [];
  stops.rows.forEach((row) => {
    const lat = Number.parseFloat(row[latIdx]);
    const lng = Number.parseFloat(row[lonIdx]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return;
    }
    const id = row[idIdx];
    if (isNonStopName(row[nameIdx])) {
      return; // passing loops and freight yards: no use to passengers
    }
    stations.push([
      id,
      row[nameIdx],
      Math.round(lat * 1e5) / 1e5,
      Math.round(lng * 1e5) / 1e5,
      trips.get(id) ?? 0,
      codeIdx >= 0 ? row[codeIdx] || '' : '',
      uicIdx >= 0 ? row[uicIdx] || '' : '',
    ]);
  });
  return JSON.stringify({
    v: 1,
    fields: ['id', 'name', 'lat', 'lng', 'trips', 'code', 'uic'],
    stations: stationStore.merge(stations),
  });
}

/** Slovakia's station list, rebuilt when the live data has taught us something new. */
function currentStationsBody() {
  if (!stationsBody || stationsBody.version !== stationStore.version()) {
    const version = stationStore.version();
    stationsBody = { version, body: buildStationsBody() };
  }
  return stationsBody;
}

// --- Station pages (/stanica/<name>), rendered here for people and search engines ---
let neighborIndex = null;
let stationRows = null; // { version, rows }

/** What the station list shows as happening now: ZSR's trains and their stops of the next hour. */
async function stationListLive() {
  const refresh = refreshGtall({ ping: false }).then(({ state }) => state.data, () => undefined);
  let timer;
  // a slow ZSR answer must not hold the page: the last kept list is shown instead
  const data =
    (await Promise.race([refresh, new Promise((resolve) => (timer = setTimeout(resolve, 4000)))])) ??
    readJson(config.cacheFile, {}).data;
  clearTimeout(timer);
  const now = Date.now();
  return { trains: Array.isArray(data) ? data : [], calls: journeyStore.calls(now - 60_000, now + 3_600_000, now) };
}

/** The map's font, so the station list looks like it. Its file name changes with each build. */
function mapFontUrl() {
  try {
    const name = fs.readdirSync(path.join(staticRoot, 'assets')).find((file) => /^Geist.*\.woff2$/.test(file));
    return staticRoot && name ? `/assets/${name}` : '';
  } catch {
    return '';
  }
}

const stationPages = createStationPages({
  live: stationListLive,
  fontUrl: mapFontUrl(),
  stations: () => {
    const { version, body } = currentStationsBody();
    if (stationRows?.version !== version) {
      stationRows = { version, rows: JSON.parse(body).stations };
    }
    return { key: version, rows: stationRows.rows };
  },
  border: () => borderStore.get(),
  neighbors: () => {
    if (!neighborIndex) {
      gtfsCallsFor('0'); // makes sure the GTFS index is built
      neighborIndex = stationNeighbors([...(gtfsTrips?.values() ?? [])].flat().map((trip) => trip.stops));
    }
    return neighborIndex;
  },
  board: (name, arrivals) => fetchStationBoard(name, arrivals, CP_TRAINS_BOARD_URL),
  origin: (process.env.VITE_SITE_URL ?? PRIMARY_ORIGIN).replace(/\/+$/, ''),
  notFoundHtml: NOT_FOUND_HTML,
  send: sendCompressed,
  log: logMessage,
});

function sendRegionPending(res) {
  sendJson(res, 202, { status: 'building', retryMs: 4000, elements: [], stations: [] });
}

function handleStations(req, res, reqUrl) {
  if (requestedRegions(reqUrl).length > 0) {
    const body = regionHub.stationsBody(requestedRegions(reqUrl));
    if (body) {
      sendReusable(req, res, body, 'application/json; charset=utf-8', 'no-cache', `stations-${requestedRegions(reqUrl)[0]}-${body.length}`);
    } else {
      sendRegionPending(res);
    }
    return;
  }
  try {
    currentStationsBody();
    sendReusable(
      req,
      res,
      stationsBody.body,
      'application/json; charset=utf-8',
      'no-cache',
      `stations-sk-${stationsBody.version}-${stationsBody.body.length}`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Stations failed: ${message}`);
    sendJson(res, 500, { error: message });
  }
}

const ZSR_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

function parseCookies(headers) {
  const setCookies = headers.getSetCookie?.() ?? [];
  const cookies = setCookies
    .map((cookie) => cookie.split(';')[0])
    .filter(Boolean);
  return cookies.length > 0 ? cookies.join('; ') : null;
}

function isTokenErrorPayload(data) {
  if (data === 'tokenError') {
    return true;
  }
  if (typeof data === 'string' && data.trim().toLowerCase() === 'tokenerror') {
    return true;
  }
  return false;
}

function parseGtallPayload(result) {
  const data = JSON.parse(result);
  if (isTokenErrorPayload(data)) {
    const error = new Error('tokenError');
    error.tokenError = true;
    throw error;
  }
  if (!Array.isArray(data)) {
    throw new Error('gtall response is not an array');
  }
  return data;
}

async function performHandshake(state) {
  const response = await fetch('https://mapa.zsr.sk/index.aspx', {
    method: 'GET',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': ZSR_USER_AGENT,
    },
  });
  await response.arrayBuffer();

  const cookie = parseCookies(response.headers);
  if (!cookie) {
    logMessage('Handshake produced no cookies');
    return false;
  }

  state.cookies = cookie.includes('MapaZsr_TechnicalCookieName')
    ? cookie
    : `MapaZsr_TechnicalCookieName=1; ${cookie}`;
  state.cookieUpdated = Math.floor(Date.now() / 1000);
  logMessage('Handshake succeeded, cookies refreshed');
  return true;
}

async function fetchGtallUpstream(cookie) {
  const postFields = new URLSearchParams({
    action: config.action,
    args: config.args,
  });
  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Origin: 'https://mapa.zsr.sk',
      Referer: 'https://mapa.zsr.sk/index.aspx',
      'User-Agent': ZSR_USER_AGENT,
      'X-Requested-With': 'XMLHttpRequest',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: postFields.toString(),
  });
  const result = await response.text();
  if (!response.ok || !result) {
    throw new Error(`HTTP ${response.status}`);
  }
  return parseGtallPayload(result);
}

/** Read the cached gtall state, fetch upstream when due (or forced), and save. */
/** An empty answer right after a list of at least this many trains is taken as a failed fetch. */
const EMPTY_LIST_DISTRUST = 10;
let emptyAnswers = 0;

async function refreshGtall({ force = false, ping = true, journeys = true } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const state = {
    lastFetch: 0,
    lastPing: 0,
    data: null,
    status: 'idle',
    error: null,
    raw: null,
    cookies: null,
    cookieUpdated: 0,
    ...readJson(config.cacheFile, {}),
  };

  if (ping) {
    state.lastPing = now;
  }
  if (isTokenErrorPayload(state.data) || (state.data != null && !Array.isArray(state.data))) {
    state.data = [];
    state.cookies = null;
    state.cookieUpdated = 0;
    state.status = 'idle';
  }
  const handshakeNeeded = !state.cookies || now - (state.cookieUpdated ?? 0) >= 1800;
  const shouldFetch = force || now - (state.lastFetch ?? 0) >= 30;

  if (shouldFetch) {
    try {
      if (handshakeNeeded || !state.cookies) {
        const handshakeOk = await performHandshake(state);
        if (!handshakeOk) {
          throw new Error('Handshake produced no cookies');
        }
      }
      const previous = Array.isArray(state.data) ? state.data : [];
      let fresh;
      try {
        fresh = await fetchGtallUpstream(state.cookies || config.cookies);
      } catch (error) {
        if (!error?.tokenError) {
          throw error;
        }
        logMessage('gtall tokenError, repeating handshake');
        state.cookies = null;
        state.cookieUpdated = 0;
        const handshakeOk = await performHandshake(state);
        if (!handshakeOk) {
          throw new Error('Handshake produced no cookies');
        }
        fresh = await fetchGtallUpstream(state.cookies || config.cookies);
      }
      // ZSR now and then answers with an empty list (12:31 UTC on 11 Dec 2026, between two full
      // ones): trains do not all vanish at once, so keep the last list and ask again next time.
      if (Array.isArray(fresh) && fresh.length === 0 && previous.length >= EMPTY_LIST_DISTRUST && emptyAnswers < 3) {
        emptyAnswers += 1;
        // try again in ~10 s (not on every request); after three empty answers in a row believe it
        state.lastFetch = now - 20;
        throw new Error(`empty train list from ZSR (had ${previous.length}), keeping the last one`);
      }
      emptyAnswers = 0;
      state.data = fresh;
      state.lastFetch = now;
      state.status = 'fresh';
      state.error = null;
      state.raw = null;
      logMessage(`Fetched gtall at ${now}, ${state.data.length} trains`);
      delayHistory.observeFeed(state.data);
      try {
        if (journeys) journeyStore.observe(state.data);
      } catch (error) {
        logMessage(`Journey update failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    } catch (error) {
      state.status = 'error';
      state.error = error instanceof Error ? error.message : String(error);
      if (!Array.isArray(state.data)) {
        state.data = [];
      }
      logMessage(`Fetch failed: ${state.error}`);
    }
  }

  writeJson(config.cacheFile, state);
  return { state, now };
}

const regionHub = createRegionHub((message) => logMessage(message));
// the Brno timetable is built a little after start, so the first visitor finds it ready
setTimeout(() => regionHub.warm(), 15_000);

/** `only=1`: the page shows just the requested region, so Slovakia's data is left out. */
/** `modes=rail,tram,...`: leave out the kinds of vehicle the page does not show (buses are most of a city's feed). */
function onlyModes(rows, reqUrl) {
  const asked = (reqUrl.searchParams.get('modes') ?? '').split(',').filter(Boolean);
  if (asked.length === 0) return rows;
  const kind = (mode) => (!mode ? 'rail' : mode === 'metro' || mode === 'tram' || mode === 'trolley' ? mode : 'bus');
  return rows.filter((row) => asked.includes(kind(row.Rezim)));
}

const onlyRegions = (reqUrl) => requestedRegions(reqUrl).length > 0 && reqUrl.searchParams.get('only') === '1';

async function handleGtall(reqUrl, res) {
  const { state, now } = await refreshGtall({ force: reqUrl.searchParams.has('refresh') });
  sendJson(res, 200, {
    source: 'proxy',
    lastFetch: state.lastFetch,
    idleSeconds: now - state.lastPing,
    status: state.status,
    error: state.error,
    data: onlyRegions(reqUrl)
      ? onlyModes(regionHub.trains(requestedRegions(reqUrl)), reqUrl)
      : [...(state.data ?? []), ...onlyModes(regionHub.trains(requestedRegions(reqUrl)), reqUrl)],
  });
}

function storedTile(cacheFile) {
  const payload = readJson(cacheFile, {});
  if (
    payload?.source === 'maptiler' &&
    payload.shapeVersion === RAIL_SHAPE_VERSION &&
    payload.collapsed === true &&
    payload.seamRepaired === true &&
    Array.isArray(payload.elements)
  ) {
    return payload;
  }
  return null;
}

function buildOsmTileKey(level, bounds) {
  const format = (value) => String(Number(value).toFixed(5)).replace(/-/g, 'm');
  const safeLevel = level.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return `${safeLevel}_${format(bounds.minLat)}_${format(bounds.minLng)}_${format(bounds.maxLat)}_${format(bounds.maxLng)}`;
}

const pendingOsm = new Map();
const OVERPASS_STATE_FILE = path.join(config.osmCacheDir, '_overpass_state.json');

function overpassStatePath() {
  fs.mkdirSync(config.osmCacheDir, { recursive: true });
  return OVERPASS_STATE_FILE;
}

function overpassBlockedUntil() {
  const state = readJson(overpassStatePath(), {});
  return Number(state.blockedUntil) || 0;
}

function overpassAllowed() {
  return Date.now() >= overpassBlockedUntil();
}

function blockOverpass(status) {
  const waitMs = status === 429 ? 60 * 60 * 1000 : 15 * 60 * 1000;
  const blockedUntil = Date.now() + waitMs;
  writeJson(overpassStatePath(), { blockedUntil, status, at: Date.now() });
  logMessage(`Overpass paused for ${Math.round(waitMs / 60000)} min after HTTP ${status}`);
}

function loadRailwayTunnels() {
  return ensureRailwayTunnels({
    cacheDir: config.osmCacheDir,
    endpoint: config.osmEndpoint,
    timeout: Math.max(config.osmTimeout, 90),
    allowed: overpassAllowed,
    block: blockOverpass,
    log: logMessage,
  });
}

async function withRailwayTunnels(payload, bounds) {
  const tunnels = await loadRailwayTunnels();
  return {
    ...payload,
    elements: mergeTunnelWays(payload.elements ?? [], tunnels, bounds),
  };
}

function isUsableDisplayCache(cached) {
  if (!cached || !Array.isArray(cached.elements)) {
    return false;
  }
  if (cached.elements.length === 0) {
    return !config.maptilerKey;
  }
  if (cached.source === 'overpass-display') {
    return true;
  }
  return (
    cached.source === 'maptiler-display' &&
    Number(cached.maptilerZoom) >= config.maptilerDisplayZoom
  );
}

let displayIndexCache = null;

function parseDisplayCacheBounds(file) {
  const match = /^display_([^_]+)_([^_]+)_([^_]+)_([^_]+)\.json$/.exec(file);
  if (!match) {
    return null;
  }
  const num = (value) => Number(String(value).replace(/^m/, '-'));
  const minLat = num(match[1]);
  const minLng = num(match[2]);
  const maxLat = num(match[3]);
  const maxLng = num(match[4]);
  if (![minLat, minLng, maxLat, maxLng].every(Number.isFinite)) {
    return null;
  }
  return { minLat, minLng, maxLat, maxLng };
}

function listDisplayIndex() {
  if (displayIndexCache) {
    return displayIndexCache;
  }
  if (!fs.existsSync(config.osmCacheDir)) {
    displayIndexCache = [];
    return displayIndexCache;
  }
  const tiles = [];
  for (const file of fs.readdirSync(config.osmCacheDir)) {
    if (!file.startsWith('display_') || !file.endsWith('.json')) {
      continue;
    }
    const bounds = parseDisplayCacheBounds(file);
    if (!bounds) {
      continue;
    }
    const cached = readJson(path.join(config.osmCacheDir, file), null);
    if (!isUsableDisplayCache(cached) || (cached.elements?.length ?? 0) === 0) {
      continue;
    }
    tiles.push(bounds);
  }
  displayIndexCache = tiles;
  return tiles;
}

function writeDisplayCache(cacheFile, payload) {
  displayIndexCache = null;
  fs.writeFileSync(cacheFile, JSON.stringify(payload));
}

function withOsmLock(key, run) {
  const existing = pendingOsm.get(key);
  if (existing) {
    return existing;
  }
  const pending = Promise.resolve()
    .then(run)
    .finally(() => {
      pendingOsm.delete(key);
    });
  pendingOsm.set(key, pending);
  return pending;
}

async function fetchOsmFromOverpass(bounds, tileKey, includeService = false) {
  if (!overpassAllowed()) {
    const waitMin = Math.ceil((overpassBlockedUntil() - Date.now()) / 60000);
    logMessage(`Skipping Overpass (${tileKey}): cooling down ${waitMin} min`);
    return null;
  }
  const extraFilters = includeService
    ? ''
    : '["service"!~"^(spur|siding|yard|crossover|driveway)$"]["usage"!~"^(industrial|military|test|tourism)$"]';
  const query = `[out:json][timeout:${config.osmTimeout}];
(
  way["railway"~"^(rail|light_rail|subway|tram|narrow_gauge|monorail|funicular)$"]${extraFilters}(${bounds.minLat},${bounds.minLng},${bounds.maxLat},${bounds.maxLng});
);
out geom;`;

  try {
    const response = await fetch(config.osmEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        'User-Agent': '3Drail-frontend/1.0 (railmap proxy)',
      },
      body: query,
      signal: AbortSignal.timeout(config.osmTimeout * 1000),
    });

    const result = await response.text();
    if (!response.ok || !result) {
      logMessage(`Overpass fetch failed (${tileKey}): HTTP ${response.status}`);
      if (response.status === 429 || response.status === 502 || response.status === 504) {
        blockOverpass(response.status);
      }
      return null;
    }

    const decoded = JSON.parse(result);
    return decoded && typeof decoded === 'object' ? decoded : null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Overpass fetch failed (${tileKey}): ${message}`);
    if (/429|502|504/.test(message)) {
      blockOverpass(502);
    }
    return null;
  }
}

async function handleOsm(reqUrl, res, req) {
  const level = reqUrl.searchParams.get('level') ?? 'tile';
  fs.mkdirSync(config.osmCacheDir, { recursive: true });

  if (level === 'rails') {
    await handleDisplayRails(req, res);
    return;
  }

  if (level === 'network' && requestedRegions(reqUrl).length > 0) {
    const pack = regionHub.networkPack(requestedRegions(reqUrl));
    if (!pack) {
      sendRegionPending(res);
      return;
    }
    // the region's rails change only when its timetable is rebuilt: revalidated, mostly a 304
    const etag = etagOf(pack);
    if (req?.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'gzip',
      'Content-Length': String(pack.length),
      'Cache-Control': 'no-cache',
      ETag: etag,
    });
    res.end(pack);
    return;
  }

  if (level === 'network') {
    try {
      const packPath = await ensureNetworkPack();
      const stored = fs.readFileSync(packPath);
      const storedIsGzip = stored[0] === 0x1f && stored[1] === 0x8b;
      // Kept gzipped on disk. Brotli clients get a brotli copy (about 10% smaller,
      // made once per pack file), gzip clients the stored bytes as they are.
      let body = stored;
      let encoding = null;
      if (acceptsBrotli(res)) {
        const stamp = `${packPath}:${fs.statSync(packPath).mtimeMs}`;
        if (networkPackBrotli?.stamp !== stamp) {
          const raw = storedIsGzip ? zlib.gunzipSync(stored) : stored;
          networkPackBrotli = { stamp, buffer: brotli(raw, 10) };
        }
        body = networkPackBrotli.buffer;
        encoding = 'br';
      } else if (storedIsGzip && acceptsGzip(res)) {
        encoding = 'gzip';
      } else if (storedIsGzip) {
        body = zlib.gunzipSync(stored);
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(body.length),
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=86400',
        Vary: 'Accept-Encoding',
        ...(encoding ? { 'Content-Encoding': encoding } : {}),
      });
      res.end(body);
      logMessage(`Serving packed simplified network ${body.length} bytes${encoding ? ` (${encoding})` : ''}`);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error?.code === 'BUILDING' || message.includes('building')) {
        sendJson(res, 202, { status: 'building', retryMs: 4000, elements: [] });
        return;
      }
      logMessage(`Network pack failed: ${message}`);
      sendJson(res, 502, { error: message, elements: [] });
      return;
    }
  }

  if (level === 'display-index') {
    const tiles = listDisplayIndex();
    sendJson(res, 200, { tiles }, { status: 'index', count: tiles.length });
    return;
  }

  const minLat = Number(reqUrl.searchParams.get('minLat'));
  const maxLat = Number(reqUrl.searchParams.get('maxLat'));
  const minLng = Number(reqUrl.searchParams.get('minLng'));
  const maxLng = Number(reqUrl.searchParams.get('maxLng'));

  if ([minLat, maxLat, minLng, maxLng].some((value) => Number.isNaN(value))) {
    sendJson(res, 400, { error: 'Missing bounding box parameters' });
    return;
  }

  const bounds = { minLat, maxLat, minLng, maxLng };

  if (level === 'display') {
    const tileKey = buildOsmTileKey('display', bounds);
    const cacheFile = path.join(config.osmCacheDir, `${tileKey}.json`);
    const cached = readJson(cacheFile, null);
    const cacheOnly = reqUrl.searchParams.get('cacheOnly') === '1';
    if (isUsableDisplayCache(cached)) {
      const withTunnels = await withRailwayTunnels(cached, bounds);
      logMessage(
        `Serving cached display rails ${tileKey} (${cached.source}), ${withTunnels.elements.length} ways`
      );
      sendJson(res, 200, withTunnels, { tileKey, status: 'cached' });
      return;
    }
    if (cacheOnly) {
      sendJson(res, 200, { elements: [] }, { tileKey, status: 'miss' });
      return;
    }
    try {
      const display = await withOsmLock(tileKey, async () => {
        const latest = readJson(cacheFile, null);
        if (isUsableDisplayCache(latest)) {
          return latest;
        }
        if (!config.maptilerKey) {
          return {
            elements: [],
            source: 'maptiler-display',
            maptilerZoom: config.maptilerDisplayZoom,
            collapsed: false,
          };
        }
        const padded = {
          minLat: bounds.minLat - 0.012,
          maxLat: bounds.maxLat + 0.012,
          minLng: bounds.minLng - 0.012,
          maxLng: bounds.maxLng + 0.012,
        };
        const maptiler = await fetchMaptilerRailsDisplay(
          padded,
          config.osmCacheDir,
          config.maptilerKey,
          config.maptilerDisplayZoom
        );
        const payload = {
          ...maptiler,
          source: 'maptiler-display',
          collapsed: false,
          simplified: false,
        };
        if ((payload.elements?.length ?? 0) > 0) {
          writeDisplayCache(cacheFile, payload);
        }
        return payload;
      });
      const withTunnels = await withRailwayTunnels(display, bounds);
      logMessage(
        `Fetched display rails ${tileKey}: ${withTunnels.elements?.length ?? 0} ways (${display.source})`
      );
      sendJson(res, 200, withTunnels, { tileKey, status: 'display' });
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logMessage(`Display rail fetch failed (${tileKey}): ${message}`);
      sendJson(res, 502, { error: message, elements: [] });
      return;
    }
  }

  if (reqUrl.searchParams.has('purge')) {
    const files = fs.readdirSync(config.osmCacheDir).filter(
      (file) => file.endsWith('.json') || file.endsWith('.rnet.gz')
    );
    for (const file of files) {
      fs.unlinkSync(path.join(config.osmCacheDir, file));
    }
    logMessage('Purged osm cache');
    sendJson(res, 200, { purged: true }, { status: 'purged' });
    return;
  }

  const tileKey = buildOsmTileKey(level, bounds);
  const cacheFile = path.join(config.osmCacheDir, `${tileKey}.json`);
  const now = Math.floor(Date.now() / 1000);
  const forceRefresh = reqUrl.searchParams.has('refresh');
  const cachedAge = fs.existsSync(cacheFile)
    ? now - Math.floor(fs.statSync(cacheFile).mtimeMs / 1000)
    : null;
  const shouldUseCache =
    !forceRefresh && cachedAge !== null && cachedAge <= config.osmCacheDuration;

  if (shouldUseCache) {
    const payload = storedTile(cacheFile);
    if (payload) {
      logMessage(`Serving cached osm tile ${tileKey}, age ${cachedAge}s`);
      sendJson(res, 200, payload, {
        tileKey,
        cacheAge: cachedAge,
        status: 'cached',
      });
      return;
    }
    logMessage(`Rebuilding osm tile ${tileKey} for rail shape ${RAIL_SHAPE_VERSION}`);
  }

  if (config.maptilerKey) {
    try {
      const maptiler = await fetchMaptilerRails(
        bounds,
        config.osmCacheDir,
        config.maptilerKey,
        config.maptilerZoom
      );
      if (maptiler) {
        if (maptiler.complete) {
          fs.writeFileSync(cacheFile, JSON.stringify(maptiler));
          const holes = repairCachedRailTiles(config.osmCacheDir);
          logMessage(
            `Closed rail holes across ${holes.tiles} tiles: found ${holes.found}, closed ${holes.closed}, ${holes.remaining} termini left`
          );
        }
        logMessage(
          `Fetched osm tile ${tileKey} from MapTiler z${maptiler.maptilerZoom}, ${maptiler.collapsedFrom} lines to ${maptiler.collapsedTo}, ${maptiler.pointsBefore} points to ${maptiler.pointsAfter}, ${maptiler.maptilerTiles} tiles, missing ${maptiler.missingTiles ?? 0}`
        );
        const served = maptiler.complete ? storedTile(cacheFile) ?? maptiler : maptiler;
        sendJson(res, 200, served, {
          tileKey,
          cacheAge: 0,
          status: maptiler.complete ? 'maptiler' : 'partial',
        });
        return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logMessage(`MapTiler fetch failed (${tileKey}): ${message}`);
    }
  }

  const fetched = await fetchOsmFromOverpass(bounds, tileKey);
  if (fetched) {
    const payload = simplifyOsmPayload(fetched);
    fs.writeFileSync(cacheFile, JSON.stringify(payload));
    const points = payload.simplifiedPoints;
    logMessage(
      `Fetched osm tile ${tileKey} from Overpass, simplified ${points?.before ?? 0} points to ${points?.after ?? 0}`
    );
    sendJson(res, 200, payload, {
      tileKey,
      cacheAge: 0,
      status: 'fetched',
    });
    return;
  }

  if (cachedAge !== null) {
    const stalePayload = storedTile(cacheFile);
    logMessage(`Returning stale osm tile ${tileKey} after fetch failure`);
    sendJson(res, 200, stalePayload, {
      tileKey,
      cacheAge: cachedAge,
      status: 'stale',
    });
    return;
  }

  sendJson(res, 502, { error: 'Failed to fetch osm tile', tileKey });
}

async function handleWater(res) {
  fs.mkdirSync(config.osmCacheDir, { recursive: true });
  if (!config.maptilerKey) {
    sendJson(res, 503, { error: 'MAPTILER_KEY missing', polygons: [] });
    return;
  }
  try {
    const payload = await fetchMaptilerWater(config.osmCacheDir, config.maptilerKey, WATER_ZOOM);
    logMessage(
      `Serving water z${payload.zoom}: ${payload.polygons?.length ?? 0} polygons from ${payload.tiles} tiles, missing ${payload.missing ?? 0}`
    );
    sendJson(res, 200, payload, { status: 'water', zoom: payload.zoom });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Water fetch failed: ${message}`);
    sendJson(res, 502, { error: message, polygons: [] });
  }
}

function requestOrigin(req) {
  const host = hostnameOf(req.headers.host);
  if (CANONICAL_ORIGINS[host]) {
    return CANONICAL_ORIGINS[host];
  }
  const proto =
    String(req.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      .trim()
      .toLowerCase() || 'http';
  return `${proto}://${req.headers.host ?? 'localhost'}`;
}

const styleBodies = new Map();
async function handleStyle(req, reqUrl, res) {
  const theme = reqUrl.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
  const origin = requestOrigin(req);
  const key = `${theme}|${origin}`;
  let body = styleBodies.get(key);
  if (!body) {
    body = JSON.stringify(withAbsoluteAssetUrls(railatlasStyle(theme), origin));
    styleBodies.set(key, body);
  }
  // the same on every page of the site: kept an hour, then revalidated
  sendReusable(req, res, body, 'application/json; charset=utf-8', 'public, max-age=3600', `style-${key}`);
}

async function handleMaptiler(reqUrl, res) {
  const pathname = maptilerPathFromRequest(reqUrl);
  // The address of a tile changes when the map needs something else of it, and the ground hardly
  // does: kept a week, then used once more while a fresh one is fetched.
  const cacheControl = 'public, max-age=604800, stale-while-revalidate=2592000';
  const slim = await fetchSlimVectorTile(config.osmCacheDir, pathname);
  if (slim) {
    const gzip = acceptsGzip(res);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.mapbox-vector-tile',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding',
      ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
    });
    res.end(gzip ? slim : zlib.gunzipSync(slim));
    return;
  }
  const asset = await fetchMaptilerAsset(config.osmCacheDir, config.maptilerKey, pathname);
  if (!asset) {
    sendJson(res, 404, { error: 'MapTiler asset missing' });
    return;
  }
  res.writeHead(200, {
    'Content-Type': asset.contentType,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': cacheControl,
  });
  res.end(asset.buffer);
}

async function handleLandcover(res) {
  fs.mkdirSync(config.osmCacheDir, { recursive: true });
  if (!config.maptilerKey) {
    sendJson(res, 503, { error: 'MAPTILER_KEY missing', polygons: [] });
    return;
  }
  try {
    const payload = await fetchMaptilerLandcover(config.osmCacheDir, config.maptilerKey, WATER_ZOOM);
    const forests = payload.polygons?.filter((polygon) => polygon.kind === 'forest').length ?? 0;
    const urban = payload.polygons?.filter((polygon) => polygon.kind === 'urban').length ?? 0;
    logMessage(
      `Serving landcover z${payload.zoom}: ${forests} forest / ${urban} urban from ${payload.tiles} tiles, missing ${payload.missing ?? 0}`
    );
    sendJson(res, 200, payload, { status: 'landcover', zoom: payload.zoom });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Landcover fetch failed: ${message}`);
    sendJson(res, 502, { error: message, polygons: [] });
  }
}

function readTrainState() {
  return {
    lastFetch: 0,
    lastPing: 0,
    data: null,
    status: 'idle',
    error: null,
    raw: null,
    cookies: null,
    cookieUpdated: 0,
    ...readJson(config.cacheFile, {}),
  };
}

async function ensureCookies(state) {
  const now = Math.floor(Date.now() / 1000);
  const handshakeNeeded = !state.cookies || now - (state.cookieUpdated ?? 0) >= 1800;
  if (!handshakeNeeded) {
    return state.cookies || config.cookies;
  }
  const handshakeOk = await performHandshake(state);
  if (!handshakeOk) {
    return '';
  }
  writeJson(config.cacheFile, state);
  return state.cookies || config.cookies;
}

/** Station list with times for one train (mapa.zsr.sk TrainDetail), cached briefly. */
async function fetchTrainDetailStops(train) {
  const cached = detailCache.get(train);
  if (cached && Date.now() - cached.at < DETAIL_CACHE_MS) {
    if (cached.error) {
      // ZSR answered with an error a moment ago: do not ask again for every open panel
      throw Object.assign(new Error(cached.error.message), { cached: true });
    }
    return { stops: cached.stops, status: 'cached' };
  }
  try {
    return await fetchTrainDetailFresh(train);
  } catch (error) {
    detailCache.set(train, { at: Date.now() - DETAIL_CACHE_MS + DETAIL_ERROR_CACHE_MS, error });
    throw error;
  } finally {
    // keep the cache to recent trains (it held every train asked about since the start)
    if (detailCache.size > DETAIL_CACHE_LIMIT) {
      detailCache.delete(detailCache.keys().next().value);
    }
  }
}

async function fetchTrainDetailFresh(train) {
  const state = readTrainState();
  const cookie = await ensureCookies(state);
  if (!cookie) {
    throw new Error('Handshake produced no cookies');
  }
  const response = await fetch('https://mapa.zsr.sk/Start/TrainDetail', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Origin: 'https://mapa.zsr.sk',
      Referer: 'https://mapa.zsr.sk/index.aspx',
      'User-Agent': ZSR_USER_AGENT,
      'X-Requested-With': 'XMLHttpRequest',
      Cookie: cookie,
    },
    body: new URLSearchParams({ cisloVlaku: train }).toString(),
  });
  const html = await response.text();
  const looksLikeErrorPage = html.trim().startsWith('<!DOCTYPE') && !html.includes('timeline__list');
  if (!response.ok || !html || looksLikeErrorPage) {
    const error = new Error(`Train detail HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const parsed = parseTrainDetail(html);
  rememberStopKinds(String(train), parsed);
  const stops = classifyStops(parsed, gtfsCallsFor(train), stopKindsFor(train));
  detailCache.set(train, { at: Date.now(), stops });
  // someone opened it (or the store refreshed it): its expected times are for everyone
  journeyStore.offerDetail(train, stops);
  logMessage(`Fetched train detail ${train}, ${stops.length} stops`);
  return { stops, status: 'fetched' };
}

async function handleDetail(reqUrl, res) {
  const train = reqUrl.searchParams.get('train') ?? '';
  if (!/^[0-9A-Za-z]{1,12}$/.test(train)) {
    sendJson(res, 400, { error: 'Missing train number' });
    return;
  }
  if (regionHub.isRegionKey(train)) {
    const regionDetail = regionHub.detail(train);
    sendJson(res, regionDetail ? 200 : 404, regionDetail ?? { error: 'train not running', train, stops: [] });
    return;
  }
  try {
    const { stops, status } = await fetchTrainDetailStops(train);
    // Only the browser's list gets the foreign stops: the journey store keeps the rows
    // ZSR sent, because they line up one to one with the traced route.
    sendJson(res, 200, { source: 'proxy', train, status, stops: withForeignStopsFor(train, stops) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!error?.cached) {
      logMessage(`Train detail failed for ${train}: ${message}`);
    }
    sendJson(res, 502, { error: message, train, stops: [] });
  }
}

async function handleDelayHistory(reqUrl, res) {
  const train = reqUrl.searchParams.get('train') ?? '';
  const station = (reqUrl.searchParams.get('station') ?? '').trim();
  if (!/^\d{1,8}$/.test(train) || station.length > 120) {
    sendJson(res, 400, { error: 'Missing train number' });
    return;
  }
  sendJson(res, 200, await delayHistory.usualDelay(train, { station, days: reqUrl.searchParams.get('days') }));
}

async function handleStationBoard(reqUrl, res) {
  // Prague's boards come from idos.cz, Slovakia's from cp.sk (same system, same page layout).
  const regional = requestedRegions(reqUrl).length > 0;
  // a tram, metro or bus stop (all=1) gets the board of every kind of vehicle
  const allKinds = regional && reqUrl.searchParams.get('all') === '1';
  const regionId = requestedRegions(reqUrl)[0];
  // Brno's board lists every kind of vehicle of the region; Prague's trains and its other stops have two boards
  const boardUrl = regionId === 'jmk' ? IDOS_BRNO_BOARD_URL : regional ? (allKinds ? IDOS_ALL_BOARD_URL : IDOS_BOARD_URL) : undefined;
  const station = (reqUrl.searchParams.get('station') ?? reqUrl.searchParams.get('f') ?? '').trim();
  const arrivals = reqUrl.searchParams.get('byarr') === 'true' || reqUrl.searchParams.get('arrivals') === '1';
  if (!station || station.length > 120) {
    sendJson(res, 400, { error: 'Missing station', rows: [] });
    return;
  }
  const cacheKey = `${regionId === 'jmk' ? 'jmk:' : regional ? (allKinds ? 'pid-all:' : 'pid:') : ''}${arrivals ? 'arr' : 'dep'}:${station.toLowerCase()}`;
  const cached = stationBoardCache.get(cacheKey);
  if (cached && Date.now() - cached.at < STATION_BOARD_CACHE_MS) {
    sendJson(res, 200, { ...cached.payload, status: 'cached' });
    return;
  }
  try {
    const payload = await fetchStationBoard(station, arrivals, boardUrl);
    stationBoardCache.set(cacheKey, { at: Date.now(), payload });
    logMessage(`Station board ${arrivals ? 'arrivals' : 'departures'} for ${station}: ${payload.rows.length} rows`);
    sendJson(res, 200, payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Station board failed for ${station}: ${message}`);
    sendJson(res, 502, { error: message, station, arrivals, rows: [] });
  }
}

function isProxyRequest(reqUrl) {
  if (!staticRoot) {
    return true;
  }
  if (reqUrl.searchParams.has('mode')) {
    return true;
  }
  return reqUrl.pathname === '/proxy' || reqUrl.pathname.startsWith('/proxy/');
}

function proxyModeFromRequest(reqUrl) {
  const queryMode = reqUrl.searchParams.get('mode');
  if (queryMode) {
    return queryMode;
  }
  const parts = reqUrl.pathname.replace(/^\/proxy\/?/, '').split('/').filter(Boolean);
  if (parts[0] && parts[0] !== 'maptiler') {
    return parts[0];
  }
  return 'gtall';
}

function applyProxyPathParams(reqUrl) {
  const parts = reqUrl.pathname.replace(/^\/proxy\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'osm' && parts[1] && !reqUrl.searchParams.get('level')) {
    reqUrl.searchParams.set('level', parts[1]);
  }
  if (parts[0] === 'detail' && parts[1] && !reqUrl.searchParams.get('train')) {
    reqUrl.searchParams.set('train', parts[1]);
  }
}

function isInsideRoot(filePath) {
  const root = path.resolve(staticRoot);
  const resolved = path.resolve(filePath);
  return resolved === root || resolved.startsWith(root + path.sep);
}

function cacheControlFor(filePath) {
  const rel = filePath.split(path.sep).join('/');
  if (rel.includes('/assets/')) return 'public, max-age=31536000, immutable';
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html') return 'no-cache';
  if (ext === '.xml' || ext === '.txt' || ext === '.webmanifest') return 'public, max-age=3600';
  if (ext === '.woff2' || ext === '.png' || ext === '.svg' || ext === '.webp' || ext === '.ico' || ext === '.jpg' || ext === '.jpeg') {
    return 'public, max-age=86400';
  }
  return 'public, max-age=3600';
}

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.xml', '.txt', '.webmanifest']);

function sendNotFoundPage(res) {
  const file = staticRoot ? path.join(staticRoot, '404.html') : '';
  const body = file && fs.existsSync(file) ? fs.readFileSync(file) : Buffer.from(NOT_FOUND_HTML);
  res.setHeader('X-Robots-Tag', 'noindex');
  sendCompressed(res, 404, body, 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' });
}

function sendStaticFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME_TYPES[ext] ?? 'application/octet-stream';
  const cache = cacheControlFor(filePath);
  if (!COMPRESSIBLE.has(ext)) {
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  sendCompressed(res, 200, fs.readFileSync(filePath), type, { 'Cache-Control': cache });
}

function serveStatic(reqUrl, res) {
  const route = classifyPath(reqUrl.pathname);
  if (route.kind === 'redirect') {
    sendRedirect(res, `${route.to}${reqUrl.search}`);
    return;
  }
  if (route.kind === 'api-not-found') {
    res.setHeader('X-Robots-Tag', 'noindex');
    sendJson(res, 404, { error: 'not_found' });
    return;
  }
  if (route.kind !== 'spa' && route.kind !== 'file') {
    sendNotFoundPage(res);
    return;
  }
  const rel = route.file.replace(/^[/\\]+/, '');
  const filePath = path.resolve(staticRoot, rel);
  if (!isInsideRoot(filePath) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendNotFoundPage(res);
    return;
  }
  sendStaticFile(res, filePath);
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (redirectIfNotCanonical(req, res, reqUrl)) {
      return;
    }

    if (classifyPath(reqUrl.pathname).kind === 'api-not-found') {
      res.setHeader('X-Robots-Tag', 'noindex');
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    if (isStationPagePath(reqUrl.pathname)) {
      await stationPages(reqUrl, res);
      return;
    }

    if (!isProxyRequest(reqUrl)) {
      serveStatic(reqUrl, res);
      return;
    }

    res.setHeader('X-Robots-Tag', 'noindex');
    applyProxyPathParams(reqUrl);
    const mode = proxyModeFromRequest(reqUrl);
    if (mode === 'osm') {
      await handleOsm(reqUrl, res, req);
      return;
    }
    if (mode === 'water') {
      await handleWater(res);
      return;
    }
    if (mode === 'landcover') {
      await handleLandcover(res);
      return;
    }
    if (mode === 'style') {
      await handleStyle(req, reqUrl, res);
      return;
    }
    if (maptilerPathFromRequest(reqUrl)) {
      await handleMaptiler(reqUrl, res);
      return;
    }
    if (mode === 'detail') {
      await handleDetail(reqUrl, res);
      return;
    }
    if (mode === 'delay-history') {
      await handleDelayHistory(reqUrl, res);
      return;
    }
    if (mode === 'journeys') {
      handleJourneys(req, res, reqUrl);
      return;
    }
    if (mode === 'route-detail') {
      await handleRouteDetail(req, res, reqUrl);
      return;
    }
    if (mode === 'routes') {
      handleRoutes(req, res, reqUrl);
      return;
    }
    if (mode === 'stops') {
      const body =
        requestedRegions(reqUrl).length > 0
          ? regionHub.stopsBody(requestedRegions(reqUrl), Number(reqUrl.searchParams.get('kinds') ?? 7))
          : null;
      if (body) {
        sendReusable(
          req,
          res,
          body,
          'application/json; charset=utf-8',
          'public, max-age=600',
          `stops${reqUrl.searchParams.get('kinds') ?? ''}-${requestedRegions(reqUrl)[0]}-${body.length}`
        );
      } else if (requestedRegions(reqUrl).length > 0) {
        sendRegionPending(res);
      } else {
        sendJson(res, 404, { error: 'no stops for this region' });
      }
      return;
    }
    if (mode === 'lines') {
      const body = requestedRegions(reqUrl).length > 0 ? regionHub.linesBody(requestedRegions(reqUrl)) : null;
      if (body) {
        sendReusable(
          req,
          res,
          body,
          'application/json; charset=utf-8',
          'public, max-age=600',
          `lines-${requestedRegions(reqUrl)[0]}-${body.length}`
        );
      } else if (requestedRegions(reqUrl).length > 0) {
        sendRegionPending(res);
      } else {
        sendJson(res, 404, { error: 'no lines for this region' });
      }
      return;
    }
    if (mode === 'stations') {
      handleStations(req, res, reqUrl);
      return;
    }
    if (mode === 'border') {
      await handleBorder(res);
      return;
    }
    if (mode === 'station-shapes') {
      await handleStationShapes(req, res);
      return;
    }
    if (mode === 'disruptions') {
      await handleDisruptions(res);
      return;
    }
    if (mode === 'route') {
      await handleRoute(reqUrl, res);
      return;
    }
    if (mode === 'station') {
      await handleStationBoard(reqUrl, res);
      return;
    }

    await handleGtall(reqUrl, res);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMessage(`Unhandled proxy error: ${message}`);
    if (!res.headersSent) {
      sendJson(res, 500, { error: message });
    }
  }
});

server.listen(port, '0.0.0.0', () => {
  fs.mkdirSync(config.osmCacheDir, { recursive: true });
  console.log(`3D Railmap proxy listening on http://0.0.0.0:${port}`);
  warmupNetworkPack();
  void preparedDisplayRails().catch(() => undefined); // asks for the border too
  void stationShapesStore
    .get()
    .then(() => stationShapesStore.settled())
    .then(() => stationPassagesStore.get());
  setTimeout(warmupRouteGraph, 2_000);
  scheduleJourneySync();
  scheduleDelaySampling();
});
