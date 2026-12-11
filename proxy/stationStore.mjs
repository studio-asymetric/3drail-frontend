/**
 * Slovak stations learnt from ZSR's live data, so the station list does not depend on a timetable
 * export that goes stale.
 *
 * A train's route points (`Trasa`) and the rows of its stop list line up one to one, so every stop
 * list fetched for a running train tells where each of its stations is. A station that moves or is
 * renamed updates itself the next time a train runs through it.
 *
 * Whether a point is a station for passengers (and not a passing loop or junction) comes from
 * OpenStreetMap's `railway=station|halt`, refreshed weekly, or from a train calling there.
 */
import fs from 'node:fs';
import { isNonStopName } from './trainDetail.mjs';

const FORMAT_VERSION = 1;
const SAVE_DELAY_MS = 10_000;
/** A train counts towards a station's traffic for this long after it was seen. */
const TRAIN_MEMORY_MS = 7 * 24 * 3600 * 1000;
/** "Komárno St. 4": a signal box (stavadlo), which ZSR lists like a station. */
const SIGNAL_BOX = /\sSt\.\s*\d+$/;
const OSM_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const OSM_RETRY_MS = 3600 * 1000;
/** A ZSR point this close (m) to an OpenStreetMap station is that station. */
const OSM_MATCH_METERS = 400;
/** The same name this far apart (m) is still the same station (it moved, or one source is off). */
const SAME_NAME_METERS = 3500;
/** A new name this close (m) to an old station ZSR no longer names is that station, renamed. */
const RENAMED_METERS = 100;
/** Slovakia and its border stations. */
const BOUNDS = { south: 47.6, west: 16.7, north: 49.7, east: 22.7 };
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

const meters = (a, b) =>
  Math.hypot((a.lat - b.lat) * 110_574, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

const words = (name) =>
  String(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** "Žiar n.Hronom" and "Žiar nad Hronom": the same words, some cut short. */
export function sameStationName(left, right) {
  const a = words(left);
  const b = words(right);
  return a.length === b.length && a.every((word, i) => word.startsWith(b[i]) || b[i].startsWith(word));
}

export function createStationStore({ file, log = () => undefined, fetchImpl = fetch }) {
  /** name -> { name, lat, lng, called, seenAt, trains: { number: lastSeenMs } } */
  const stations = new Map();
  let osm = { fetchedAt: 0, points: [] };
  let osmTriedAt = 0;
  let version = 0;
  let saveTimer = null;

  const load = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved?.v !== FORMAT_VERSION) return;
      (saved.stations ?? []).forEach((station) => stations.set(station.name, station));
      osm = saved.osm ?? osm;
      version += 1;
      log(`Station store loaded: ${stations.size} points, ${osm.points.length} OSM stations`);
    } catch {
      // first start or unreadable file: start empty
    }
  };

  const save = () => {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        const body = JSON.stringify({ v: FORMAT_VERSION, stations: [...stations.values()], osm });
        fs.writeFileSync(`${file}.tmp`, body);
        fs.renameSync(`${file}.tmp`, file);
      } catch (error) {
        log(`Station store save failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }, SAVE_DELAY_MS);
    saveTimer.unref?.();
  };

  /** Asks OpenStreetMap for the station list when ours is older than a week. */
  const refreshOsm = async (now = Date.now()) => {
    if (now - osm.fetchedAt < OSM_MAX_AGE_MS || now - osmTriedAt < OSM_RETRY_MS) return;
    osmTriedAt = now;
    const box = `(${BOUNDS.south},${BOUNDS.west},${BOUNDS.north},${BOUNDS.east})`;
    const query = `[out:json][timeout:90];(node["railway"~"^(station|halt)$"]${box};way["railway"~"^(station|halt)$"]${box};);out center tags;`;
    try {
      const response = await fetchImpl(OVERPASS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'rail-map-proxy/1.0' },
        body: new URLSearchParams({ data: query }).toString(),
        signal: AbortSignal.timeout(100_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const points = ((await response.json()).elements ?? [])
        .filter((el) => el.tags?.name && !/subway|tram/.test(el.tags.station ?? ''))
        .map((el) => ({ name: el.tags.name, lat: el.lat ?? el.center?.lat, lng: el.lon ?? el.center?.lon }))
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      if (points.length < 200) throw new Error(`only ${points.length} stations in the answer`);
      osm = { fetchedAt: now, points };
      version += 1;
      save();
      log(`OSM stations: ${points.length}`);
    } catch (error) {
      log(`OSM stations failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  /** One fetched stop list and the route points of the same train. */
  const observe = (train, rows, points, now = Date.now()) => {
    if (!Array.isArray(rows) || !Array.isArray(points) || rows.length !== points.length) return;
    void refreshOsm(now);
    let changed = false;
    rows.forEach((row, index) => {
      const { lat, lng } = points[index];
      if (!row?.name || isNonStopName(row.name) || SIGNAL_BOX.test(row.name)) return;
      if (!(lat > BOUNDS.south && lat < BOUNDS.north && lng > BOUNDS.west && lng < BOUNDS.east)) return;
      let station = stations.get(row.name);
      if (!station) {
        station = { name: row.name, lat, lng, called: false, trains: {} };
        stations.set(row.name, station);
        changed = true;
      } else if (meters(station, { lat, lng }) > 30) {
        station.lat = lat;
        station.lng = lng;
        changed = true;
      }
      station.seenAt = now;
      if (row.kind === 'stop') {
        if (!station.called) changed = true;
        station.called = true;
        if (!station.trains[train]) changed = true;
        station.trains[train] = now;
        for (const [number, at] of Object.entries(station.trains)) {
          if (now - at > TRAIN_MEMORY_MS) delete station.trains[number];
        }
      }
    });
    if (changed) version += 1;
    save();
  };

  /**
   * The station list: ZSR's positions over the seed rows (`[id, name, lat, lng, trips, code, uic]`,
   * the old timetable export), plus the stations only ZSR knows. Seed ids and names are kept, so
   * links and station boards keep working.
   */
  const merge = (seed) => {
    const rows = seed.map((row) => [...row]);
    const taken = new Set();
    const added = [];
    const unmatched = [];
    for (const station of stations.values()) {
      if (SIGNAL_BOX.test(station.name)) continue;
      let best = -1;
      let bestDistance = SAME_NAME_METERS;
      rows.forEach((row, i) => {
        if (taken.has(i) || !sameStationName(row[1], station.name)) return;
        const distance = meters(station, { lat: row[2], lng: row[3] });
        if (distance < bestDistance) {
          best = i;
          bestDistance = distance;
        }
      });
      const lat = Math.round(station.lat * 1e5) / 1e5;
      const lng = Math.round(station.lng * 1e5) / 1e5;
      if (best >= 0) {
        taken.add(best);
        rows[best][2] = lat;
        rows[best][3] = lng;
      } else if (station.called || osm.points.some((p) => meters(station, p) < OSM_MATCH_METERS)) {
        unmatched.push({ station, lat, lng });
      }
    }
    // after every name has had its match: what is left over may be an old name ("Pezinok zast.")
    for (const { station, lat, lng } of unmatched) {
      const old = rows.findIndex(
        (row, i) => !taken.has(i) && meters(station, { lat: row[2], lng: row[3] }) < RENAMED_METERS
      );
      if (old >= 0) {
        taken.add(old);
        rows[old].splice(1, 3, station.name, lat, lng);
      } else {
        const id = `zsr-${words(station.name).join('-')}`;
        added.push([id, station.name, lat, lng, Object.keys(station.trains).length, '', '']);
      }
    }
    return [...rows, ...added];
  };

  return {
    load,
    observe,
    merge,
    refreshOsm,
    version: () => version,
    stats: () => ({ points: stations.size, osm: osm.points.length }),
  };
}
