/**
 * The two big tables of a GTFS timetable (stop times and shape points) in number arrays.
 *
 * Prague has 685,000 stop times; one JavaScript object for each took most of the region's memory.
 * Here a row is a few numbers in shared arrays, and only the trips being looked at become objects.
 */
import fs from 'node:fs';

export function splitCsv(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** A copy of a cell that is kept: a cell cut from a line can hold on to the whole piece of file it came from. */
const own = (text) => Buffer.from(text).toString();

/** Calls onRow(cells, columnOf) for every row; the file is read in pieces, never whole. */
export function eachCsvRow(file, onRow) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1 << 20);
    const decoder = new TextDecoder(); // drops a byte order mark, keeps characters cut by a piece's end
    let columnOf = null;
    let rest = '';
    const take = (raw) => {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (!line) return;
      const cells = line.includes('"') ? splitCsv(line) : line.split(',');
      if (columnOf) onRow(cells, columnOf);
      else columnOf = Object.fromEntries(cells.map((name, i) => [name, i]));
    };
    for (;;) {
      const size = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (size === 0) break;
      const lines = (rest + decoder.decode(buffer.subarray(0, size), { stream: true })).split('\n');
      rest = lines.pop();
      lines.forEach(take);
    }
    take(rest + decoder.decode());
  } finally {
    fs.closeSync(fd);
  }
}

const timeToSec = (text) => {
  const m = String(text).match(/^(\d+):(\d{2}):(\d{2})$/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

/** A number column that grows as rows arrive. */
function column(Type) {
  let data = new Type(1 << 16);
  let length = 0;
  return {
    push(value) {
      if (length === data.length) {
        const bigger = new Type(length * 2);
        bigger.set(data);
        data = bigger;
      }
      data[length] = value;
      length += 1;
    },
    /** The finished column, cut to size; the roomier working copy is let go. */
    done() {
      const out = data.slice(0, length);
      data = null;
      return out;
    },
  };
}

/**
 * Row numbers put in order of (group, sequence), rows of equal sequence staying as they came, and
 * where each group starts. Feeds normally come in this order already: then `order` is null.
 */
function groupRows(group, seq, groups) {
  const start = new Int32Array(groups + 1);
  let sorted = true;
  for (let i = 0; i < group.length; i += 1) {
    start[group[i] + 1] += 1;
    if (i > 0 && (group[i] < group[i - 1] || (group[i] === group[i - 1] && seq[i] < seq[i - 1]))) sorted = false;
  }
  for (let g = 0; g < groups; g += 1) start[g + 1] += start[g];
  if (sorted) return { start, order: null };
  const order = new Int32Array(group.length);
  const next = start.slice();
  for (let i = 0; i < group.length; i += 1) {
    order[next[group[i]]] = i;
    next[group[i]] += 1;
  }
  for (let g = 0; g < groups; g += 1) order.subarray(start[g], start[g + 1]).sort((a, b) => seq[a] - seq[b] || a - b);
  return { start, order };
}

const arrange = (values, order) => (order ? values.constructor.from(order, (row) => values[row]) : values);

const NO_TIME = -1;
const timeOf = (value) => (value === NO_TIME ? null : value);

/**
 * stop_times.txt for the given trips (Map trip_id -> trip), each trip's stops in sequence order.
 * Rows of other trips are left out.
 */
export function readStopTimes(file, trips) {
  const tripIndex = new Map();
  trips.forEach((_, id) => tripIndex.set(id, tripIndex.size));
  const stopIds = [];
  const stopIndex = new Map();
  const cols = { trip: column(Int32Array), seq: column(Int32Array), stop: column(Int32Array), arr: column(Int32Array), dep: column(Int32Array) };
  eachCsvRow(file, (cells, at) => {
    const trip = tripIndex.get(cells[at.trip_id]);
    if (trip === undefined) return;
    const stopId = cells[at.stop_id] ?? '';
    let stop = stopIndex.get(stopId);
    if (stop === undefined) {
      stop = stopIds.length;
      stopIds.push(own(stopId));
      stopIndex.set(stopIds[stop], stop);
    }
    cols.trip.push(trip);
    cols.seq.push(Number(cells[at.stop_sequence]));
    cols.stop.push(stop);
    cols.arr.push(timeToSec(cells[at.arrival_time]) ?? NO_TIME);
    cols.dep.push(timeToSec(cells[at.departure_time]) ?? NO_TIME);
  });
  const rawSeq = cols.seq.done();
  const { start, order } = groupRows(cols.trip.done(), rawSeq, tripIndex.size);
  const seq = arrange(rawSeq, order);
  const stop = arrange(cols.stop.done(), order);
  const arr = arrange(cols.arr.done(), order);
  const dep = arrange(cols.dep.done(), order);

  return {
    count(tripId) {
      const t = tripIndex.get(tripId);
      return start[t + 1] - start[t];
    },
    /** Seconds after midnight a trip starts and ends (null when the timetable does not say). */
    span(tripId) {
      const t = tripIndex.get(tripId);
      const first = start[t];
      const last = start[t + 1] - 1;
      return [timeOf(dep[first]) ?? timeOf(arr[first]), timeOf(arr[last]) ?? timeOf(dep[last])];
    },
    /** The stops of a trip as objects, made anew on every call. */
    stops(tripId) {
      const t = tripIndex.get(tripId);
      const out = [];
      for (let i = start[t]; i < start[t + 1]; i += 1) {
        out.push({ seq: seq[i], stopId: stopIds[stop[i]], arr: timeOf(arr[i]), dep: timeOf(dep[i]) });
      }
      return out;
    },
  };
}

/** shapes.txt: `ids()` in the file's order, `points(id)` as [[lat, lng], ...] in sequence order (null when unknown). */
export function readShapes(file) {
  const shapeIndex = new Map();
  const cols = { shape: column(Int32Array), seq: column(Int32Array), lat: column(Float64Array), lng: column(Float64Array) };
  eachCsvRow(file, (cells, at) => {
    const id = cells[at.shape_id];
    let shape = shapeIndex.get(id);
    if (shape === undefined) {
      shape = shapeIndex.size;
      shapeIndex.set(own(id), shape);
    }
    cols.shape.push(shape);
    cols.seq.push(Number(cells[at.shape_pt_sequence]));
    cols.lat.push(Number(cells[at.shape_pt_lat]));
    cols.lng.push(Number(cells[at.shape_pt_lon]));
  });
  const { start, order } = groupRows(cols.shape.done(), cols.seq.done(), shapeIndex.size);
  const lat = arrange(cols.lat.done(), order);
  const lng = arrange(cols.lng.done(), order);
  return {
    size: shapeIndex.size,
    ids: () => [...shapeIndex.keys()],
    points(id) {
      const s = shapeIndex.get(id);
      if (s === undefined) return null;
      const out = [];
      for (let i = start[s]; i < start[s + 1]; i += 1) out.push([lat[i], lng[i]]);
      return out;
    },
  };
}
