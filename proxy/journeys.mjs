/**
 * Journey store: one traced route and timetable per running train.
 *
 * Every gtall fetch is passed to `observe()`. A train's journey is keyed by a
 * signature of the points mapa.zsr.sk lists for it (`Trasa`). If the points are
 * unchanged the stored route is reused; if they changed (new train, diversion)
 * the route is traced again. Timetables come from TrainDetail, fetched in a slow
 * background queue only for journeys that do not have one yet.
 *
 * The browser gets everything in one response (`payload()`), so trains can be
 * placed on the rails from the timetable plus live delay as soon as the page
 * loads, and the highlighted route is ready before anyone clicks a train.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { encodePolyline, ROUTE_ALGORITHM_VERSION, traceRoute } from './railRoute.mjs';
import { classifyStops } from './trainDetail.mjs';
import { legsOf, spliceLegs } from './legChecks.mjs';

/** Stop kind codes sent to browsers: 0 runs through, 1 passenger stop, 2 operational wait (crossing). */
const KIND_CODE = { pass: 0, stop: 1, wait: 2 };

/** Bumped when the stored timetable rows gain fields (the bus flag), so old ones are fetched again. */
const TIMETABLE_PARSE_VERSION = 2;

const LAT_METERS = 110_574;
const LNG_METERS_AT_EQUATOR = 111_320;
const STOP_LOCATE_METERS = 1200;
const DETAIL_INTERVAL_MS = 1200;
/**
 * Every running train's stop list is fetched again this often, for ZSR's expected arrival and
 * departure at every stop ahead (sent to browsers as `est`). A train someone opens is fetched at
 * once and its answer is used for everyone (offerDetail).
 */
const ESTIMATE_REFRESH_MS = 3 * 60 * 1000;
const TIMETABLE_MAX_AGE_MS = 20 * 60 * 60 * 1000;
const FORGET_AFTER_MS = 36 * 60 * 60 * 1000;
const SAVE_DELAY_MS = 5000;
const TIME_ZONE = 'Europe/Bratislava';

export const JOURNEY_FORMAT_VERSION = 1;
/** Shape of the payload sent to browsers (the stored file keeps its own version). */
export const JOURNEY_PAYLOAD_VERSION = 2;

function distanceMeters(latA, lngA, latB, lngB) {
  const dy = (latB - latA) * LAT_METERS;
  const dx = (lngB - lngA) * LNG_METERS_AT_EQUATOR * Math.cos((((latA + latB) / 2) * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

/** Flatten gtall `Trasa` (array or JSON string of { Key, Value: [[lat, lng]] }). */
export function trasaPoints(trasa) {
  let groups = trasa;
  if (typeof groups === 'string') {
    try {
      groups = JSON.parse(groups);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(groups)) {
    return [];
  }
  const points = [];
  groups.forEach((group) => {
    (Array.isArray(group?.Value) ? group.Value : []).forEach((value) => {
      const lat = Number(value?.[0]);
      const lng = Number(value?.[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return;
      }
      const last = points[points.length - 1];
      if (last && Math.abs(last.lat - lat) < 1e-6 && Math.abs(last.lng - lng) < 1e-6) {
        return;
      }
      points.push({ lat, lng });
    });
  });
  return points;
}

export function journeySignature(points) {
  const text = points.map((point) => `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`).join(';');
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
}

/** Cumulative distances along a polyline of [lat, lng]. */
function cumulative(line) {
  const out = new Float64Array(line.length);
  for (let index = 1; index < line.length; index += 1) {
    out[index] =
      out[index - 1] + distanceMeters(line[index - 1][0], line[index - 1][1], line[index][0], line[index][1]);
  }
  return out;
}

/**
 * Place each stop on the line, in order: the nearest projection that does not
 * go backwards. Returns metres along the line, or null when a stop is too far.
 */
export function locateStops(line, cum, points) {
  const located = [];
  let segmentFrom = 0;
  points.forEach((point) => {
    let best = null;
    for (let index = segmentFrom; index < line.length - 1; index += 1) {
      const [latA, lngA] = line[index];
      const [latB, lngB] = line[index + 1];
      const scale = LNG_METERS_AT_EQUATOR * Math.cos((((latA + latB) / 2) * Math.PI) / 180);
      const ax = lngA * scale;
      const ay = latA * LAT_METERS;
      const dx = lngB * scale - ax;
      const dy = latB * LAT_METERS - ay;
      const px = point.lng * scale - ax;
      const py = point.lat * LAT_METERS - ay;
      const lengthSq = dx * dx + dy * dy;
      const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSq));
      const off = Math.hypot(px - dx * t, py - dy * t);
      if (off <= STOP_LOCATE_METERS && (!best || off < best.off - 0.5)) {
        best = { off, index, along: cum[index] + Math.sqrt(lengthSq) * t };
      }
      // Stop scanning once we are far past the best match.
      if (best && cum[index] - best.along > 25_000) {
        break;
      }
    }
    if (best) {
      segmentFrom = best.index;
      located.push(Math.round(best.along));
    } else {
      located.push(null);
    }
  });
  return located;
}

// --- Time handling ------------------------------------------------------

// One formatter, and one answer per hour (the offset only changes on the hour): building a
// formatter for every stop of every train took two seconds of the journeys answer on the server,
// with everything else waiting behind it.
const zoneParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const zoneOffsets = new Map();

function zoneOffsetMs(epochMs) {
  const hour = Math.floor(epochMs / 3_600_000);
  let offset = zoneOffsets.get(hour);
  if (offset === undefined) {
    const at = hour * 3_600_000;
    const parts = zoneParts.formatToParts(new Date(at));
    const get = (type) => Number(parts.find((part) => part.type === type)?.value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    offset = asUtc - at;
    if (zoneOffsets.size > 500) zoneOffsets.clear();
    zoneOffsets.set(hour, offset);
  }
  return offset;
}

/** Epoch ms for a wall-clock time in Bratislava. */
function zonedEpoch(year, month, day, minutes) {
  const guess = Date.UTC(year, month - 1, day, 0, minutes);
  let epoch = guess - zoneOffsetMs(guess);
  epoch = guess - zoneOffsetMs(epoch);
  return epoch;
}

function localDate(epochMs) {
  const shifted = new Date(epochMs + zoneOffsetMs(epochMs));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

function clockMinutes(text) {
  const match = /(\d{1,2}):(\d{2})/.exec(String(text ?? ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** "14.11.2026 14:50" -> { year, month, day, minutes } */
function parseZsrDateTime(text) {
  const match = /(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})/.exec(String(text ?? ''));
  if (!match) {
    return null;
  }
  return {
    day: Number(match[1]),
    month: Number(match[2]),
    year: Number(match[3]),
    minutes: Number(match[4]) * 60 + Number(match[5]),
  };
}

/**
 * Turn scheduled clock times into epoch seconds. The anchor is the planned time
 * at the train's current stop (gtall CasPlan + OrderCurrentStation); days roll
 * over whenever the clock goes backwards by more than six hours.
 */
/**
 * ZSR's expected delay at every stop still ahead, from a stop list: [index, arrival delay (s),
 * departure delay (s)]; null when it shows no delay anywhere (the timetable then says it all).
 */
export function estimatesOf(stops) {
  const late = (planned, expected) => {
    const p = clockMinutes(planned);
    const e = clockMinutes(expected);
    if (p == null || e == null) return null;
    let diff = e - p;
    if (diff < -720) diff += 1440;
    if (diff > 720) diff -= 1440;
    return diff > 0 && diff < 600 ? diff * 60 : 0;
  };
  const out = [];
  let any = false;
  stops.forEach((stop, index) => {
    if (stop.state === 'passed' || stop.foreign) return;
    const arr = late(stop.scheduledArrival || stop.scheduledDeparture, stop.arrival || stop.departure);
    const dep = late(stop.scheduledDeparture || stop.scheduledArrival, stop.departure || stop.arrival);
    if (arr == null && dep == null) return;
    const a = arr ?? dep;
    const d = dep ?? arr;
    if (a > 0 || d > 0) any = true;
    out.push([index, a, d]);
  });
  return any ? out : null;
}

export function scheduleEpochs(stops, anchorIndex, anchorText, nowMs = Date.now()) {
  const minutes = stops.map((stop) => ({
    arr: clockMinutes(stop.scheduledArrival),
    dep: clockMinutes(stop.scheduledDeparture),
  }));
  const anchorStamp = parseZsrDateTime(anchorText);
  const base = anchorStamp ?? { ...localDate(nowMs), minutes: null };
  let anchor = Number.isInteger(anchorIndex) && anchorIndex >= 0 && anchorIndex < stops.length ? anchorIndex : -1;
  if (anchor < 0 || (minutes[anchor].arr == null && minutes[anchor].dep == null)) {
    anchor = minutes.findIndex((item) => item.arr != null || item.dep != null);
  }
  if (anchor < 0) {
    return stops.map(() => ({ arr: null, dep: null }));
  }
  let anchorDayOffset = 0;
  const anchorMinute = minutes[anchor].arr ?? minutes[anchor].dep;
  if (base.minutes != null) {
    const delta = anchorMinute - base.minutes;
    if (delta > 720) {
      anchorDayOffset = -1;
    } else if (delta < -720) {
      anchorDayOffset = 1;
    }
  } else {
    // No anchor stamp: pick the day that puts the anchor closest to now.
    const nowMinutes = Math.round((nowMs + zoneOffsetMs(nowMs)) / 60000) % 1440;
    const delta = anchorMinute - nowMinutes;
    if (delta > 720) {
      anchorDayOffset = -1;
    } else if (delta < -720) {
      anchorDayOffset = 1;
    }
  }

  // Walk the sequence of clock values, tracking day offsets in both directions.
  const flat = [];
  minutes.forEach((item, index) => {
    if (item.arr != null) flat.push({ index, key: 'arr', value: item.arr });
    if (item.dep != null) flat.push({ index, key: 'dep', value: item.dep });
  });
  const anchorFlat = flat.findIndex((item) => item.index === anchor);
  const days = new Array(flat.length).fill(0);
  days[anchorFlat] = anchorDayOffset;
  for (let index = anchorFlat + 1; index < flat.length; index += 1) {
    days[index] = days[index - 1] + (flat[index].value < flat[index - 1].value - 360 ? 1 : 0);
  }
  for (let index = anchorFlat - 1; index >= 0; index -= 1) {
    days[index] = days[index + 1] - (flat[index].value > flat[index + 1].value + 360 ? 1 : 0);
  }
  const out = stops.map(() => ({ arr: null, dep: null }));
  flat.forEach((item, index) => {
    const epoch = zonedEpoch(base.year, base.month, base.day + days[index], item.value);
    out[item.index][item.key] = Math.round(epoch / 1000);
  });
  return out;
}

// --- Store ----------------------------------------------------------------

export function createJourneyStore({
  file,
  log = () => undefined,
  fetchDetail,
  classify = (train, stops) => classifyStops(stops),
  onStops = () => undefined,
  legChecks = null,
}) {
  let graph = null;
  /** sig -> { line: [[lat,lng]], encoded, cum, located: (number|null)[], hops, tracedAt } */
  const routes = new Map();
  /** trainNumber -> { sig, stops, fetchedAt } */
  const timetables = new Map();
  /** trainNumber -> { sig, points, seenAt, anchorIndex, anchorText, delay, position } */
  const live = new Map();
  const detailQueue = [];
  const queued = new Set();
  let detailTimer = null;
  /** Trains in the most recent gtall payload: only these are sent to browsers. */
  let current = new Set();
  let saveTimer = null;
  let payloadCache = null;

  const load = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved?.v !== JOURNEY_FORMAT_VERSION) {
        return;
      }
      // Routes traced by an older pathfinder are traced again; the timetables stay.
      if (saved.routeVersion === ROUTE_ALGORITHM_VERSION) {
        (saved.routes ?? []).forEach((route) => routes.set(route.sig, { ...route, line: null, cum: null }));
      }
      (saved.timetables ?? []).forEach((entry) => timetables.set(entry.train, entry));
      log(`Journey store loaded: ${routes.size} routes, ${timetables.size} timetables`);
    } catch {
      // first start or unreadable file: start empty
    }
  };

  const save = () => {
    if (saveTimer) {
      return;
    }
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const body = JSON.stringify({
        v: JOURNEY_FORMAT_VERSION,
        routeVersion: ROUTE_ALGORITHM_VERSION,
        routes: Array.from(routes.entries()).map(([sig, route]) => ({
          sig,
          encoded: route.encoded,
          located: route.located,
          hops: route.hops,
          tracedAt: route.tracedAt,
        })),
        timetables: Array.from(timetables.values()),
      });
      try {
        fs.writeFileSync(`${file}.tmp`, body);
        fs.renameSync(`${file}.tmp`, file);
      } catch (error) {
        log(`Journey store save failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }, SAVE_DELAY_MS);
  };

  const decodeLine = (encoded) => {
    const points = [];
    let index = 0;
    let lat = 0;
    let lng = 0;
    const next = () => {
      let result = 0;
      let shift = 0;
      let byte;
      do {
        byte = encoded.charCodeAt(index) - 63;
        index += 1;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && index <= encoded.length);
      return result & 1 ? ~(result >> 1) : result >> 1;
    };
    while (index < encoded.length) {
      lat += next();
      lng += next();
      points.push([lat / 1e5, lng / 1e5]);
    }
    return points;
  };

  /** Put the known leg corrections into a route and queue its other legs for checking. */
  const checkRoute = (route, points) => {
    if (!legChecks || route.line.length < 2) {
      return false;
    }
    const spliced = spliceLegs(points, route.line, route.located, legChecks.fix);
    if (spliced) {
      route.line = spliced.line;
      route.located = spliced.located;
      route.cum = cumulative(route.line);
      route.encoded = encodePolyline(route.line);
    }
    legChecks.add(legsOf(points, route.line, route.located));
    return Boolean(spliced);
  };

  const traceJourney = (sig, points) => {
    const result = traceRoute(graph, points);
    // Keep the longest traced piece; stops outside it are left unplaced.
    let line = [];
    result.segments.forEach((segment) => {
      if (segment.length > line.length) {
        line = segment;
      }
    });
    const cum = cumulative(line);
    const located = line.length >= 2 ? locateStops(line, cum, points) : points.map(() => null);
    const route = {
      encoded: encodePolyline(line),
      line,
      cum,
      located,
      hops: result.hops.map((hop) => (hop === 'ok' ? 1 : hop === 'gap' ? 0 : -1)),
      tracedAt: Date.now(),
    };
    routes.set(sig, route);
    checkRoute(route, points);
    return route;
  };

  const routeFor = (sig) => {
    const route = routes.get(sig);
    if (route && !route.line) {
      route.line = decodeLine(route.encoded);
      route.cum = cumulative(route.line);
    }
    return route;
  };

  const pumpDetails = () => {
    if (detailTimer || detailQueue.length === 0 || !fetchDetail) {
      return;
    }
    detailTimer = setTimeout(async () => {
      detailTimer = null;
      const train = detailQueue.shift();
      queued.delete(train);
      const current = live.get(train);
      if (current) {
        try {
          const stops = await fetchDetail(train);
          if (Array.isArray(stops) && stops.length > 0) {
            if (stops.length !== current.points.length) {
              log(`Timetable ${train}: ${stops.length} stops vs ${current.points.length} route points`);
            }
            timetables.set(train, {
              train,
              sig: current.sig,
              stops,
              fetchedAt: Date.now(),
              delay: current.delay,
              parse: TIMETABLE_PARSE_VERSION,
            });
            payloadCache = null;
            save();
          }
        } catch (error) {
          log(`Timetable ${train} failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      pumpDetails();
    }, DETAIL_INTERVAL_MS);
  };

  /** The feed's delay moved by a minute or more since the train's list was read (not within 20 s of it). */
  const delayChanged = (train) => {
    const entry = timetables.get(train);
    const now = live.get(train);
    return Boolean(
      entry && now && entry.delay != null && Math.abs(now.delay - entry.delay) >= 1 && Date.now() - entry.fetchedAt > 20_000
    );
  };

  const needsTimetable = (train, sig) => {
    const entry = timetables.get(train);
    return (
      !entry ||
      entry.sig !== sig ||
      entry.parse !== TIMETABLE_PARSE_VERSION ||
      Date.now() - entry.fetchedAt > Math.min(TIMETABLE_MAX_AGE_MS, ESTIMATE_REFRESH_MS)
    );
  };

  return {
    load,

    /** New corrections have arrived: put them into the routes that run those legs. */
    applyLegChecks() {
      let changed = 0;
      live.forEach((entry) => {
        const route = routeFor(entry.sig);
        if (route && checkRoute(route, entry.points)) {
          changed += 1;
        }
      });
      if (changed > 0) {
        payloadCache = null;
        save();
      }
      return changed;
    },

    setGraph(nextGraph) {
      if (graph === nextGraph) {
        return;
      }
      const firstGraph = graph === null;
      graph = nextGraph;
      // routes stored from the last run have their legs queued here
      if (firstGraph) {
        live.forEach((entry) => {
          const route = routeFor(entry.sig);
          if (route) {
            checkRoute(route, entry.points);
          }
        });
      }
      if (!firstGraph) {
        routes.clear();
      }
      payloadCache = null;
      // Trace anything already seen while the graph was building.
      live.forEach((entry) => {
        if (!routes.has(entry.sig)) {
          traceJourney(entry.sig, entry.points);
        }
      });
    },

    /** Feed one gtall payload (array of trains). Cheap when nothing changed. */
    observe(trains) {
      if (!Array.isArray(trains)) {
        return { traced: 0, trains: 0 };
      }
      const now = Date.now();
      let traced = 0;
      const startedAt = now;
      const seen = new Set();
      trains.forEach((item) => {
        const train = String(item?.CisloVlaku ?? '').trim();
        if (!train) {
          return;
        }
        const points = trasaPoints(item.Trasa);
        if (points.length < 2) {
          return;
        }
        const sig = journeySignature(points);
        const before = live.has(train);
        seen.add(train);
        const order = Number(item.OrderCurrentStation);
        live.set(train, {
          sig,
          points,
          seenAt: now,
          anchorIndex: Number.isFinite(order) ? order : -1,
          anchorText: item.CasPlan ?? '',
          delay: Number(item.Meska) || 0,
        });
        if (graph && !routes.has(sig)) {
          traceJourney(sig, points);
          traced += 1;
        } else if (graph && !before && routes.has(sig)) {
          checkRoute(routeFor(sig), points);
        }
        if (delayChanged(train)) {
          // its expected times are out of date: fetch them next
          const at = detailQueue.indexOf(train);
          if (at >= 0) detailQueue.splice(at, 1);
          queued.add(train);
          detailQueue.unshift(train);
        } else if (needsTimetable(train, sig) && !queued.has(train)) {
          queued.add(train);
          detailQueue.push(train);
        }
      });
      current = seen;
      live.forEach((entry, train) => {
        if (now - entry.seenAt > FORGET_AFTER_MS) {
          live.delete(train);
        }
      });
      payloadCache = null;
      if (traced > 0) {
        log(`Journeys: traced ${traced} new routes in ${Date.now() - startedAt} ms (${routes.size} stored)`);
        save();
      }
      pumpDetails();
      return { traced, trains: live.size };
    },

    /** One JSON body with every live train's route and timed stops. */
    payload(nowMs = Date.now()) {
      if (payloadCache && nowMs - payloadCache.at < 15_000) {
        return payloadCache.body;
      }
      const journeys = [];
      // Trains on the same route share one line and one `at` list.
      const routesOut = {};
      live.forEach((entry, train) => {
        if (!current.has(train)) {
          return; // finished or not running right now
        }
        const route = routeFor(entry.sig);
        if (!route || !route.encoded || route.line.length < 2) {
          return;
        }
        const timetable = timetables.get(train);
        const usable = timetable && timetable.sig === entry.sig;
        let stops = [];
        let t0 = 0;
        let est = null;
        const bus = [];
        if (usable) {
          // Stretches run by replacement bus: metres along the line from the first to the last bus stop of each run.
          let runStart = null;
          let runEnd = null;
          timetable.stops.forEach((stop, index) => {
            if (stop.bus) {
              const along = route.located[index];
              if (along != null) {
                runStart ??= along;
                runEnd = along;
              }
            } else if (runStart != null) {
              bus.push([Math.round(runStart), Math.round(runEnd)]);
              runStart = null;
            }
          });
          if (runStart != null) {
            bus.push([Math.round(runStart), Math.round(runEnd)]);
          }
          const epochs = scheduleEpochs(timetable.stops, entry.anchorIndex, entry.anchorText, nowMs);
          // Timetables saved before stops were classified get a name/time-based pass.
          const kinds = timetable.stops.every((stop) => stop.kind)
            ? timetable.stops
            : classify(train, timetable.stops);
          const timed = timetable.stops
            .map((stop, index) => [
              route.located[index],
              epochs[index].arr,
              epochs[index].dep,
              index,
              KIND_CODE[kinds[index].kind] ?? 1,
            ])
            .filter(([along, arr, dep]) => along != null && (arr != null || dep != null));
          // Times as seconds after the first one: five digits instead of ten.
          t0 = timed.reduce((min, [, arr, dep]) => Math.min(min, arr ?? Infinity, dep ?? Infinity), Infinity);
          if (!Number.isFinite(t0)) {
            t0 = 0;
          }
          stops = timed.map(([along, arr, dep, index, kind]) => [
            along,
            arr == null ? null : arr - t0,
            dep == null ? null : dep - t0,
            index,
            kind,
          ]);
          est = estimatesOf(timetable.stops);
        }
        if (!routesOut[entry.sig]) {
          routesOut[entry.sig] = {
            line: route.encoded,
            // Metres along the line for every listed point (null when off it); the
            // train's reported checkpoint (OrderCurrentStation) indexes this list.
            at: route.located,
            ok: route.hops.every((hop) => hop === 1),
          };
        }
        journeys.push({
          n: train,
          sig: entry.sig,
          t0,
          ...(bus.length > 0 ? { bus } : {}),
          // ZSR's expected delay at the stops ahead: [stop index, at arrival (s), at departure (s)]
          // …and the feed's delay (s) when that list was read, to tell when the estimates are older news
          ...(est ? { est, estDelay: (timetable.delay ?? 0) * 60 } : {}),
          // [metres along line, scheduled arrival (s after t0), scheduled departure, stop index, kind code]
          stops,
        });
      });
      journeys.sort((left, right) => (left.n < right.n ? -1 : left.n > right.n ? 1 : 0));
      const list = JSON.stringify(journeys);
      const routeList = JSON.stringify(routesOut);
      const etag = `"${crypto.createHash('sha1').update(routeList).update(list).digest('hex').slice(0, 20)}"`;
      const body = `{"v":${JOURNEY_PAYLOAD_VERSION},"routes":${routeList},"journeys":${list}}`;
      payloadCache = { at: nowMs, body, etag };
      return body;
    },

    /** Where the running trains are due to stop between two moments, their delay counted in. */
    calls(fromMs, toMs, nowMs = Date.now()) {
      const out = [];
      live.forEach((entry, train) => {
        const timetable = timetables.get(train);
        if (!current.has(train) || !timetable || timetable.sig !== entry.sig) return;
        const epochs = scheduleEpochs(timetable.stops, entry.anchorIndex, entry.anchorText, nowMs);
        const kinds = timetable.stops.every((stop) => stop.kind) ? timetable.stops : classify(train, timetable.stops);
        timetable.stops.forEach((stop, index) => {
          const at = epochs[index].arr ?? epochs[index].dep;
          if (at == null || kinds[index].kind !== 'stop') return;
          const due = (at + Math.max(0, entry.delay) * 60) * 1000;
          if (due >= fromMs && due <= toMs) out.push({ train, name: stop.name, delay: entry.delay });
        });
      });
      return out;
    },

    /**
     * A stop list fetched for someone who opened the train: kept as its timetable, so every
     * visitor gets these expected times without asking ZSR again.
     */
    offerDetail(train, stops) {
      const entry = live.get(String(train));
      if (!entry || !Array.isArray(stops) || stops.length === 0) {
        return;
      }
      // the rows and the route points line up: where each station of this train is
      onStops(String(train), stops, entry.points);
      timetables.set(String(train), {
        train: String(train),
        sig: entry.sig,
        stops,
        fetchedAt: Date.now(),
        delay: entry.delay,
        parse: TIMETABLE_PARSE_VERSION,
      });
      payloadCache = null;
      save();
    },

    /** What the detailed line of a running route is built from, or null. */
    detailInput(sig) {
      const route = routeFor(sig);
      const found = [...live.entries()].find(([, item]) => item.sig === sig);
      const entry = found?.[1];
      if (!route || !entry || !route.line || route.line.length < 2) {
        return null;
      }
      // Points the train runs through without stopping (a freight yard's own station): a train
      // does not reverse there, so a detour to such a point is not kept in the detailed line.
      const timetable = timetables.get(found[0]);
      const kinds =
        timetable && timetable.stops.length === entry.points.length
          ? timetable.stops.every((stop) => stop.kind)
            ? timetable.stops
            : classify(found[0], timetable.stops)
          : null;
      const passes = kinds ? kinds.map((stop) => stop.kind === 'pass') : null;
      return { points: entry.points, line: route.line, located: route.located, passes };
    },

    /** ETag of the current payload, so unchanged lists can be answered with 304. */
    etag(nowMs = Date.now()) {
      this.payload(nowMs);
      return payloadCache?.etag ?? '';
    },

    stats() {
      return { routes: routes.size, timetables: timetables.size, live: live.size, queue: detailQueue.length };
    },
  };
}
