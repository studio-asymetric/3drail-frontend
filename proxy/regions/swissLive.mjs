/**
 * Delays of Swiss trains from the official GTFS-Realtime feed (opentransportdata.swiss, trip updates;
 * positions are not published there). It needs a free key in CH_RT_KEY; without one the map shows the
 * timetable. Runs inside the Swiss map's own process, so it asks only while somebody is watching.
 *
 * One answer holds every bus, tram and train of the country for the next three hours, so it is read
 * in place and only the trips we know are kept.
 */
const RT_URL = 'https://api.opentransportdata.swiss/la/gtfs-rt';
/** The feed changes every 30 s and allows two requests a minute. */
const ASK_MS = 35_000;
/** A refused key is not tried again for this long. */
const REFUSED_MS = 15 * 60_000;
/** Older reports than this are dropped: the timetable alone is better than a delay from before. */
const STALE_MS = 6 * 60_000;

// --- Protocol buffers, read by hand: a few fields of a few messages ---

/** Calls onField(field, wire, value, end) for every field between two offsets; for wire type 2 `value` is where it starts. */
function eachField(buf, start, stop, onField) {
  let pos = start;
  const varint = () => {
    let low = 0; // the low 32 bits: enough for the small numbers read here, and right for negative ones
    let shift = 0;
    while (pos < stop) {
      const byte = buf[pos];
      pos += 1;
      if (shift < 32) low |= (byte & 0x7f) << shift;
      shift += 7;
      if (!(byte & 0x80)) break;
    }
    return low;
  };
  while (pos < stop) {
    const tag = varint();
    const wire = tag & 7;
    const field = tag >>> 3;
    if (wire === 0) onField(field, wire, varint(), pos);
    else if (wire === 2) {
      const length = varint();
      const end = pos + length;
      if (length < 0 || end > stop) throw new Error('the feed is cut off');
      onField(field, wire, pos, end);
      pos = end;
    } else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else throw new Error('the feed could not be read');
  }
}

/** The delay (s) of an arrival or departure, null when it has none. */
function readDelay(buf, start, stop) {
  let delay = null;
  eachField(buf, start, stop, (field, wire, value) => field === 1 && wire === 0 && (delay = value));
  return delay;
}

/**
 * Trip updates of a FeedMessage: `{ version, at, trips }`, version being that of the timetable it
 * belongs to (YYYYMMDD) and each trip `{ tripId, original, date, cancelled, stops: [[seq, arr, dep]] }`
 * with delays in seconds. `keep(tripId, original)` says which trips are worth reading further.
 */
export function decodeTripUpdates(buf, keep = () => true) {
  const text = (start, end) => buf.toString('utf8', start, end);
  const out = { version: '', at: 0, trips: [] };
  eachField(buf, 0, buf.length, (field, wire, start, end) => {
    if (wire !== 2) return;
    if (field === 1) {
      eachField(buf, start, end, (f, w, value, to) => {
        if (f === 3 && w === 0) out.at = (value >>> 0) * 1000;
        else if (f === 4 && w === 2) out.version = text(value, to);
      });
    } else if (field === 2) {
      eachField(buf, start, end, (f, w, from, to) => {
        if (f !== 3 || w !== 2) return;
        const trip = { tripId: '', original: '', date: '', cancelled: false, stops: [] };
        eachField(buf, from, to, (g, x, a, b) => {
          if (g !== 1 || x !== 2) return;
          eachField(buf, a, b, (h, y, value, last) => {
            if (h === 1 && y === 2) trip.tripId = text(value, last);
            else if (h === 3 && y === 2) trip.date = text(value, last);
            else if (h === 4 && y === 0) trip.cancelled = value === 3;
            else if (h === 8 && y === 2) trip.original = text(value, last);
          });
        });
        if (!keep(trip.tripId, trip.original)) return;
        eachField(buf, from, to, (g, x, a, b) => {
          if (g !== 2 || x !== 2) return;
          let seq = null;
          let arr = null;
          let dep = null;
          eachField(buf, a, b, (h, y, value, last) => {
            if (h === 1 && y === 0) seq = value;
            else if (h === 2 && y === 2) arr = readDelay(buf, value, last);
            else if (h === 3 && y === 2) dep = readDelay(buf, value, last);
          });
          if (seq != null && (arr != null || dep != null)) trip.stops.push([seq, arr, dep]);
        });
        out.trips.push(trip);
      });
    }
  });
  return out;
}

/**
 * The delay (s, never early) of a train at a stop: what is reported there, else at the last stop
 * before it with a report (the feed leaves out stops where nothing changes), else at the first one.
 */
export function delayAt(reports, seq, arriving) {
  let found = null;
  for (const [at, arr, dep] of reports) {
    if (at > seq) {
      found ??= arr ?? dep;
      break;
    }
    found = at === seq && arriving ? arr ?? dep : dep ?? arr;
  }
  return Math.max(0, found ?? 0);
}

/** The delay a train has now: that of the next thing it does. `stops` as in the region, `t` seconds of its day. */
export function delayNow(reports, stops, t) {
  let delay = 0;
  for (const [i, stop] of stops.entries()) {
    if (i > 0) {
      delay = delayAt(reports, stop.seq, true);
      if ((stop.arr ?? stop.dep) + delay >= t) return delay;
    }
    if (i < stops.length - 1) {
      delay = delayAt(reports, stop.seq, false);
      if ((stop.dep ?? stop.arr) + delay >= t) return delay;
    }
  }
  return delay;
}

/**
 * Keeps the reports for the runs of `region` up to date. `feedVersion` is the edition of our
 * timetable: trip ids are only good within one edition, between two the operator's own id is used.
 */
export function createSwissLive({ region, feedVersion, key = process.env.CH_RT_KEY ?? '', log = () => undefined, onVersion = () => undefined, ask = fetch }) {
  let runs = []; // [{ key, stops, midnight, reports, cancelled }]
  let reportedAt = 0;
  let timer = null;
  let lastError = null; // null: nothing was asked yet

  function take(buffer) {
    const feed = decodeTripUpdates(buffer, (tripId, original) => region.hasTrip(tripId, original));
    const sameEdition = feed.version === feedVersion;
    runs = [];
    for (const trip of feed.trips) {
      const run = region.runOf({ tripId: sameEdition ? trip.tripId : '', original: trip.original, ymd: trip.date });
      if (run && (trip.cancelled || trip.stops.length > 0)) {
        runs.push({ ...run, reports: trip.stops.sort((a, b) => a[0] - b[0]), cancelled: trip.cancelled });
      }
    }
    reportedAt = feed.at || Date.now();
    if (feed.version) onVersion(feed.version);
    return runs.length;
  }

  async function refresh() {
    let wait = ASK_MS;
    try {
      const response = await ask(RT_URL, {
        headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'train-map', Accept: 'application/octet-stream' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) wait = REFUSED_MS;
        throw new Error(`HTTP ${response.status}`);
      }
      const count = take(Buffer.from(await response.arrayBuffer()));
      if (lastError !== '') log(`reports of ${count} trains`);
      lastError = '';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastError) log(`no delays: ${message}`);
      lastError = message;
    }
    timer = setTimeout(refresh, wait);
    timer.unref?.();
  }

  return {
    start() {
      if (key) void refresh();
    },
    stop: () => clearTimeout(timer),
    take,
    /** Hands the region what is known at this moment. */
    apply(nowMs = Date.now()) {
      const live = new Map();
      const cancelled = new Set();
      for (const { key: run, stops, midnight, reports, cancelled: off } of nowMs - reportedAt < STALE_MS ? runs : []) {
        if (off) cancelled.add(run);
        else live.set(run, { delaySec: delayNow(reports, stops, (nowMs - midnight) / 1000), delayOf: (seq, arriving) => delayAt(reports, seq, arriving) });
      }
      region.setLive(live);
      region.setCancelled(cancelled);
    },
  };
}
