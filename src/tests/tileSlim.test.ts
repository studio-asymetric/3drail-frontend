import { describe, expect, it } from 'vitest';
import { PbfReader, PbfWriter } from 'pbf';
import { needsVersion, slimVectorTile, tileNeeds } from '../../proxy/tileSlim.mjs';

type Feature = Record<string, string | number>;

/** A vector tile with the given layers, every feature the same small line. */
function tile(layers: Record<string, Feature[]>): Uint8Array {
  const out = new PbfWriter();
  for (const [name, features] of Object.entries(layers)) {
    const layer = new PbfWriter();
    const keys: string[] = [];
    const values: Array<string | number> = [];
    layer.writeVarintField(15, 2);
    layer.writeStringField(1, name);
    for (const props of features) {
      const tags = Object.entries(props).flatMap(([key, value]) => {
        if (!keys.includes(key)) keys.push(key);
        values.push(value);
        return [keys.indexOf(key), values.length - 1];
      });
      const feature = new PbfWriter();
      feature.writePackedVarint(2, tags);
      feature.writeVarintField(3, 2);
      feature.writePackedVarint(4, [9, 2, 2, 10, 4, 4]);
      layer.writeBytesField(2, feature.finish());
    }
    keys.forEach((key) => layer.writeStringField(3, key));
    values.forEach((value) => {
      const writer = new PbfWriter();
      if (typeof value === 'string') writer.writeStringField(1, value);
      else writer.writeVarintField(5, value);
      layer.writeBytesField(4, writer.finish());
    });
    layer.writeVarintField(5, 4096);
    out.writeBytesField(3, layer.finish());
  }
  return out.finish();
}

function read(buffer: Uint8Array): Record<string, Feature[]> {
  const out: Record<string, Feature[]> = {};
  const pbf = new PbfReader(buffer);
  while (pbf.pos < pbf.length) {
    pbf.readVarint();
    const layer = new PbfReader(pbf.readBytes());
    let name = '';
    const keys: string[] = [];
    const values: Array<string | number> = [];
    const tagLists: number[][] = [];
    while (layer.pos < layer.length) {
      const field = layer.readVarint();
      if (field >> 3 === 1) name = layer.readString();
      else if (field >> 3 === 3) keys.push(layer.readString());
      else if (field >> 3 === 4) {
        const value = new PbfReader(layer.readBytes());
        values.push(value.readVarint() >> 3 === 1 ? value.readString() : value.readVarint());
      } else if (field >> 3 === 2) {
        const feature = new PbfReader(layer.readBytes());
        const tag = feature.readVarint();
        (feature as unknown as { type: number }).type = tag & 7;
        tagLists.push(tag >> 3 === 2 ? feature.readPackedVarint() : []);
      } else layer.skip(field);
    }
    out[name] = tagLists.map((tags) => {
      const props: Feature = {};
      for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
      return props;
    });
  }
  return out;
}

const style = {
  layers: [
    { id: 'towns', 'source-layer': 'place', minzoom: 7, filter: ['match', ['get', 'class'], ['city', 'town'], true, false], layout: { 'text-field': ['get', 'name'] } },
    { id: 'border', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]] },
    { id: 'odd', 'source-layer': 'water', filter: ['>', ['get', 'size'], 3] },
  ],
};

describe('slim vector tiles', () => {
  const needs = tileNeeds(style);
  const full = tile({
    place: [
      { class: 'city', name: 'Žilina', 'name:de': 'Sillein' },
      { class: 'island', name: 'Ostrov' },
    ],
    boundary: [{ admin_level: 2 }, { admin_level: 4 }, { admin_level: 2, maritime: 1 }],
    park: [{ class: 'national' }],
    water: [{ size: 1, class: 'lake' }],
    transportation: [
      { class: 'rail', service: 'yard', ref: '180' },
      { class: 'motorway', ref: 'D1' },
      { class: 'path', subclass: 'tram' },
    ],
  });

  it('keeps only the layers, features and properties the map draws', () => {
    const slim = read(slimVectorTile(full, 7, needs));
    expect(Object.keys(slim).sort()).toEqual(['boundary', 'place', 'water']);
    expect(slim.place).toEqual([{ class: 'city', name: 'Žilina' }]);
    expect(slim.boundary).toEqual([{ admin_level: 2 }]);
  });

  it('keeps a feature when it does not understand the filter', () => {
    expect(read(slimVectorTile(full, 7, needs)).water).toEqual([{ size: 1 }]);
  });

  it('leaves out layers the zoom does not draw, and keeps the rails close up', () => {
    expect(read(slimVectorTile(full, 6, needs)).place).toBeUndefined();
    expect(read(slimVectorTile(full, 14, needs)).transportation).toEqual([
      { class: 'rail', service: 'yard' },
      { class: 'path', subclass: 'tram' },
    ]);
  });

  it('changes its version with the needs', () => {
    const other = tileNeeds({ layers: style.layers.slice(1) });
    expect(needsVersion(needs)).toBe(needsVersion(tileNeeds(style)));
    expect(needsVersion(other)).not.toBe(needsVersion(needs));
  });
});
