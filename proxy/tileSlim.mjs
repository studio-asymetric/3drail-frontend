/**
 * Slimmer vector tiles for the map.
 *
 * OpenFreeMap's tiles carry everything a general map could show: parks, peaks, every place name
 * in dozens of languages. The map draws a small part of that, so the rest is dropped before the
 * tile is sent. What to keep is read from the map style itself (the layers drawn at the tile's
 * zoom, the properties they use, their filters), plus the tracks the page draws from the same
 * tiles. Geometry is never touched, so the map looks exactly the same.
 */
import crypto from 'node:crypto';
import { PbfReader, PbfWriter } from 'pbf';

const MAX_TILE_ZOOM = 14;
const FORMAT = 1;
/** The page draws its detailed rails from the tiles too (addRailLayers in MapScene.tsx, from z11). */
const PAGE_LAYERS = [
  {
    'source-layer': 'transportation',
    minzoom: 11,
    filter: [
      'any',
      ['match', ['get', 'class'], ['rail', 'transit', 'tram'], true, false],
      ['match', ['get', 'subclass'], ['tram', 'light_rail'], true, false],
    ],
    keep: ['class', 'subclass', 'service', 'brunnel'],
  },
];

/** The properties an expression reads. */
function propertiesIn(value, out = new Set()) {
  if (Array.isArray(value)) {
    if ((value[0] === 'get' || value[0] === 'has') && typeof value[1] === 'string') {
      out.add(value[1]);
    }
    value.forEach((item) => propertiesIn(item, out));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => propertiesIn(item, out));
  }
  return out;
}

const UNKNOWN = Symbol('unknown');

/** An expression's value for a feature, or UNKNOWN for anything this does not understand. */
function valueOf(expression, props) {
  if (!Array.isArray(expression)) {
    return expression;
  }
  const [op, ...args] = expression;
  if (op === 'literal') return args[0];
  if (op === 'get' && args.length === 1) return props[args[0]] ?? null;
  if (op === 'has' && args.length === 1) return Object.hasOwn(props, args[0]);
  if (op === '==' || op === '!=') {
    const [a, b] = args.map((arg) => valueOf(arg, props));
    if (a === UNKNOWN || b === UNKNOWN || args.length !== 2) return UNKNOWN;
    return op === '==' ? a === b : a !== b;
  }
  if (op === '!') {
    const value = valueOf(args[0], props);
    return value === UNKNOWN ? UNKNOWN : !value;
  }
  if (op === 'all' || op === 'any') {
    const values = args.map((arg) => valueOf(arg, props));
    if (values.includes(op === 'any')) return op === 'any';
    return values.includes(UNKNOWN) ? UNKNOWN : op === 'all';
  }
  if (op === 'match') {
    const input = valueOf(args[0], props);
    if (input === UNKNOWN) return UNKNOWN;
    for (let i = 1; i < args.length - 1; i += 2) {
      if ([].concat(args[i]).includes(input)) return valueOf(args[i + 1], props);
    }
    return valueOf(args.at(-1), props);
  }
  return UNKNOWN;
}

/** What each tile zoom needs: source layer -> { keep: property names, filters }. */
export function tileNeeds(style) {
  const layers = [...style.layers.filter((layer) => layer['source-layer']), ...PAGE_LAYERS];
  const byZoom = [];
  for (let zoom = 0; zoom <= MAX_TILE_ZOOM; zoom += 1) {
    const needs = new Map();
    for (const layer of layers) {
      // the map itself skips a layer outside these zooms; the deepest tiles are stretched further in
      const wanted =
        zoom === MAX_TILE_ZOOM
          ? (layer.maxzoom ?? 24) > zoom
          : Math.floor(layer.minzoom ?? 0) <= zoom && zoom < (layer.maxzoom ?? 24);
      if (!wanted) continue;
      const need = needs.get(layer['source-layer']) ?? { keep: new Set(), filters: [] };
      propertiesIn([layer.filter, layer.paint, layer.layout], need.keep);
      layer.keep?.forEach((name) => need.keep.add(name));
      need.filters.push(layer.filter ?? true);
      needs.set(layer['source-layer'], need);
    }
    byZoom.push(needs);
  }
  return byZoom;
}

/** Changes when the needs change: part of the tile address and the cached file's name. */
export function needsVersion(needs) {
  const plain = needs.map((layers) => [...layers].map(([name, need]) => [name, [...need.keep].sort(), need.filters]));
  return crypto.createHash('sha1').update(JSON.stringify([FORMAT, plain])).digest('hex').slice(0, 8);
}

function readValue(bytes) {
  const pbf = new PbfReader(bytes);
  let value = null;
  while (pbf.pos < pbf.length) {
    const tag = pbf.readVarint();
    pbf.type = tag & 7;
    const field = tag >> 3;
    if (field === 1) value = pbf.readString();
    else if (field === 2) value = pbf.readFloat();
    else if (field === 3) value = pbf.readDouble();
    else if (field === 4) value = pbf.readVarint(true);
    else if (field === 5) value = pbf.readVarint();
    else if (field === 6) value = pbf.readSVarint();
    else if (field === 7) value = pbf.readBoolean();
    else pbf.skip(tag);
  }
  return value;
}

function readLayer(bytes) {
  const pbf = new PbfReader(bytes);
  const layer = { name: '', version: 1, extent: 4096, keys: [], values: [], features: [] };
  while (pbf.pos < pbf.length) {
    const tag = pbf.readVarint();
    pbf.type = tag & 7;
    const field = tag >> 3;
    if (field === 1) layer.name = pbf.readString();
    else if (field === 2) layer.features.push(pbf.readBytes());
    else if (field === 3) layer.keys.push(pbf.readString());
    else if (field === 4) layer.values.push(pbf.readBytes());
    else if (field === 5) layer.extent = pbf.readVarint();
    else if (field === 15) layer.version = pbf.readVarint();
    else pbf.skip(tag);
  }
  return layer;
}

function slimLayer(layer, need) {
  const writer = new PbfWriter();
  const values = layer.values.map(readValue);
  const keys = new Map();
  const kept = new Map(); // old value index -> new
  let count = 0;
  writer.writeVarintField(15, layer.version);
  writer.writeStringField(1, layer.name);
  for (const bytes of layer.features) {
    const pbf = new PbfReader(bytes);
    let id = null;
    let type = 0;
    let tags = [];
    let geometry = null;
    while (pbf.pos < pbf.length) {
      const tag = pbf.readVarint();
      pbf.type = tag & 7;
      const field = tag >> 3;
      if (field === 1) id = pbf.readVarint();
      else if (field === 2) tags = pbf.readPackedVarint();
      else if (field === 3) type = pbf.readVarint();
      else if (field === 4) geometry = pbf.readBytes();
      else pbf.skip(tag);
    }
    if (!geometry) continue;
    const props = {};
    for (let i = 0; i < tags.length; i += 2) {
      props[layer.keys[tags[i]]] = values[tags[i + 1]];
    }
    // kept unless every layer that could draw it surely leaves it out
    if (need.filters.every((filter) => valueOf(filter, props) === false)) continue;
    const next = [];
    for (let i = 0; i < tags.length; i += 2) {
      const key = layer.keys[tags[i]];
      if (!need.keep.has(key)) continue;
      if (!keys.has(key)) keys.set(key, keys.size);
      if (!kept.has(tags[i + 1])) kept.set(tags[i + 1], kept.size);
      next.push(keys.get(key), kept.get(tags[i + 1]));
    }
    const feature = new PbfWriter();
    if (id) feature.writeVarintField(1, id);
    if (next.length > 0) feature.writePackedVarint(2, next);
    feature.writeVarintField(3, type);
    feature.writeBytesField(4, geometry);
    writer.writeBytesField(2, feature.finish());
    count += 1;
  }
  if (count === 0) return null;
  for (const key of keys.keys()) writer.writeStringField(3, key);
  for (const index of kept.keys()) writer.writeBytesField(4, layer.values[index]);
  writer.writeVarintField(5, layer.extent);
  return writer.finish();
}

/** The tile with only what the map draws at its zoom. Throws on a tile it cannot read. */
export function slimVectorTile(buffer, zoom, needs) {
  const wanted = needs[Math.min(MAX_TILE_ZOOM, Math.max(0, zoom))];
  const pbf = new PbfReader(buffer);
  const out = new PbfWriter();
  while (pbf.pos < pbf.length) {
    const tag = pbf.readVarint();
    pbf.type = tag & 7;
    if (tag >> 3 !== 3) {
      pbf.skip(tag);
      continue;
    }
    const layer = readLayer(pbf.readBytes());
    const need = wanted.get(layer.name);
    const slim = need ? slimLayer(layer, need) : null;
    if (slim) out.writeBytesField(3, slim);
  }
  return Buffer.from(out.finish());
}
