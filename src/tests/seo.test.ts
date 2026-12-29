import { describe, expect, it } from 'vitest';
import { seoFor } from '../seo';
import { pageForPath, pageMainHtml, pageWordCount, renderIndexHtml, SEO_PAGES, sitemapXml } from '../seoCopy';

describe('seoFor', () => {
  it('titles the home page and stays under search-result limits', () => {
    const sk = seoFor('sk', { kind: 'home' });
    expect(sk.title).toBe(SEO_PAGES.sk.title);
    expect(sk.title).toBe('Poloha všetkých vlakov na Slovensku naživo | Môj Vlak');
    expect(sk.description).toContain('RegioJet');
    expect(sk.title.length).toBeLessThanOrEqual(60);
    expect(sk.description).toBe(SEO_PAGES.sk.description);
    expect(sk.description.length).toBeLessThanOrEqual(155);
  });

  it('names a train with its destination', () => {
    const seo = seoFor('sk', { kind: 'train', label: 'R 744 Ponitran', destination: 'Bratislava' });
    expect(seo.title).toBe('R 744 Ponitran → Bratislava – poloha vlaku a meškanie | Môj Vlak');
    expect(seo.description).toContain('Živá poloha vlaku R 744 Ponitran');
  });

  it('names a station and speaks English when asked', () => {
    expect(seoFor('en', { kind: 'station', name: 'Trnava' }).title).toBe(
      'Trnava – train departures and arrivals | Môj Vlak'
    );
  });
});

describe('crawlable pages', () => {
  const template = `<title>%SEO_TITLE%</title>
<link rel="canonical" href="%SEO_CANONICAL%" />
<meta name="description" content="%SEO_DESCRIPTION%" />
<script type="application/ld+json">%SEO_JSONLD%</script>
%SEO_MAIN%`;

  it('gives Prague and Brno their own titles, copy and canonicals', () => {
    for (const id of ['sk', 'pid', 'jmk'] as const) {
      const page = SEO_PAGES[id];
      expect(page.title.length).toBeLessThanOrEqual(60);
      expect(page.description.length).toBeLessThanOrEqual(155);
      expect(pageWordCount(page)).toBeGreaterThanOrEqual(150);
      const html = renderIndexHtml(template, page, 'https://mojvlak.sk');
      const canonical = `https://mojvlak.sk${{ sk: '/', pid: '/praha', jmk: '/brno', ch: '/switzerland' }[id]}`;
      expect(html).toContain(`<link rel="canonical" href="${canonical}" />`);
      expect(html).toContain(`<title>${page.title}</title>`);
      expect(html).toContain('FAQPage');
      expect(html).toContain('WebApplication');
      expect(html).toContain('href="/praha"');
      expect(html).toContain('href="/brno"');
      expect(html).not.toMatch(/href="\/(pid|jmk)"/);
      expect(html).not.toContain('railatlas.eu');
      expect(html).not.toContain('%SEO_');
    }
  });

  it('writes the Prague and Brno pages in Czech', () => {
    const page = `<html lang="%SEO_LANG%"><meta content="%SEO_OG_LOCALE%"><meta content="%SITE_URL%/%SEO_OG_IMAGE%">%SEO_MAIN%`;
    for (const [id, image, network] of [['pid', 'og-image-praha.png', 'PID'], ['jmk', 'og-image-brno.png', 'IDS JMK']] as const) {
      const html = renderIndexHtml(page, SEO_PAGES[id], 'https://mojvlak.sk');
      expect(html).toContain('<html lang="cs">');
      expect(html).toContain('content="cs_CZ"');
      expect(html).toContain(`https://mojvlak.sk/${image}`);
      expect(html).toContain('Časté dotazy');
      expect(SEO_PAGES[id].title).toContain(network);
      // Slovak-only letters, the site's own name aside
      expect(pageMainHtml(SEO_PAGES[id]).replace(/Môj(ho)? Vlak[u]?/g, '')).not.toMatch(/[ľĺŕôä]/i);
    }
    expect(renderIndexHtml(page, SEO_PAGES.sk, 'https://mojvlak.sk')).toContain('<html lang="sk">');
  });

  it('keeps the homepage questions in the visible HTML', () => {
    const html = pageMainHtml(SEO_PAGES.sk);
    expect(html).toContain('Poloha vlakov na mape Slovenska');
    expect(html).toContain('Ako zistím, kde je môj vlak?');
    expect(html).toContain('Odkiaľ sú dáta o polohe vlakov?');
    expect(html).toContain('Ako často sa poloha obnovuje?');
    expect(html).not.toContain('seo-fallback');
    // no dropdown of its own: About is the i button
    expect(html).not.toContain('<details');
  });

  it('lists only the four canonical urls, with a real lastmod and no priority', () => {
    const xml = sitemapXml('https://mojvlak.sk');
    expect(xml).toContain('<loc>https://mojvlak.sk/</loc>');
    expect(xml).toContain('<loc>https://mojvlak.sk/praha</loc>');
    expect(xml).toContain('<loc>https://mojvlak.sk/brno</loc>');
    expect(xml).toContain('<loc>https://mojvlak.sk/switzerland</loc>');
    expect(xml).toContain('<lastmod>2026-12-28</lastmod>');
    expect(xml).not.toContain('changefreq');
    expect(xml).not.toContain('priority');
    expect(pageForPath('/praha/').id).toBe('pid');
    expect(pageForPath('/brno').id).toBe('jmk');
  });
});
