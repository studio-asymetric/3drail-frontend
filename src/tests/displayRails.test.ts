// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { packRails, unpackRails } from '../../proxy/packRails.mjs';
import { unpackRails as unpackOnPage } from '../data/packRails';
import { DISPLAY_RAILS_URL } from '../data/displayRails';
import { TARGET, railDisplaySource } from '../../scripts/buildRailDisplay.mjs';

const way = (service?: string) => ({
  type: 'way',
  id: 1,
  tags: { railway: 'rail', ...(service ? { service } : {}) },
  geometry: [{ lat: 48.1, lon: 17.1 }, { lat: 48.2, lon: 17.2 }],
});

describe('display rails', () => {
  it('the server runs the same code as the page (npm run rails:display)', async () => {
    const saved = fs.readFileSync(TARGET, 'utf8').replace(/\r\n/g, '\n');
    expect(saved).toBe((await railDisplaySource()).replace(/\r\n/g, '\n'));
  });

  it('marks side tracks only in the display pack', () => {
    const marked = unpackOnPage(packRails([way(), way('yard')], { markSides: true }));
    expect(marked.map((item) => item.tags.service)).toEqual([undefined, 'siding']);
    expect(unpackRails(packRails([way('yard')]))[0].tags.service).toBeUndefined();
  });

  it('index.html asks early at the address the app uses', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    expect(html).toContain(`ask('${DISPLAY_RAILS_URL}')`);
  });
});
