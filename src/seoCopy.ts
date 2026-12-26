/**
 * Crawlable copy for the three real maps. The Vite build writes this into each HTML file,
 * and the Slovak titles stay in sync with the tab title the app sets after load.
 * Lastmod changes only when this copy changes — not on every build.
 */
export const SEO_LASTMOD = '2026-11-29';

export interface SeoFaq {
  q: string;
  a: string;
}

export type SeoBlock = { h2: string } | { p: string } | { ul: string[] };

export interface SeoPage {
  id: 'sk' | 'pid' | 'jmk';
  path: '/' | '/pid' | '/jmk';
  file: 'index.html' | 'pid.html' | 'jmk.html';
  title: string;
  description: string;
  ogAlt: string;
  h1: string;
  blocks: SeoBlock[];
  faqs: SeoFaq[];
  english: string;
}

const NAV = `<nav aria-label="Mapy">
<a href="/">Poloha vlakov na Slovensku</a>
<a href="/pid">Poloha vlakov PID, Praha</a>
<a href="/jmk">Poloha vlakov JMK, Brno</a>
<a href="/stanica">Stanice a odchody vlakov</a>
</nav>`;

export const SEO_PAGES: Record<SeoPage['id'], SeoPage> = {
  sk: {
    id: 'sk',
    path: '/',
    file: 'index.html',
    title: 'Poloha všetkých vlakov na Slovensku naživo | Môj Vlak',
    description:
      'Kde je váš vlak? Živá mapa všetkých vlakov na Slovensku — ZSSK, RegioJet, Leo Express aj ďalší — s meškaním, zastávkami a odchodmi. Zadarmo.',
    ogAlt: 'Mapa vlakov Môj Vlak: poloha vlakov na mape Slovenska',
    h1: 'Poloha vlakov na mape Slovenska',
    blocks: [
      {
        p: 'Kde je váš vlak? Môj Vlak je mapa vlakov Slovenska so živou polohou všetkých vlakov osobnej dopravy, bez ohľadu na dopravcu: ZSSK, RegioJet, Leo Express aj ďalší. Na mape vidíte, kde je vlak práve teraz, koľko mešká a ktoré zastávky ho ešte čakajú.',
      },
      { h2: 'Ako nájsť vlak podľa čísla alebo stanice' },
      {
        p: 'Do vyhľadávania v hornej časti mapy zadajte číslo vlaku, napríklad R 744 alebo Ex 221, alebo názov stanice. Mapa priblíži vlak a ukáže meškanie, ďalšiu zastávku a plánované aj skutočné časy. Klik na stanicu otvorí odchody a príchody. Sledovanie drží vybraný vlak v strede mapy.',
      },
      { h2: 'Čo ukazuje mapa vlakov' },
      {
        ul: [
          'Poloha všetkých vlakov osobnej dopravy na železniciach Slovenska, od osobných vlakov po rýchliky a diaľkové vlaky, nech ich vypravuje ktokoľvek.',
          'Meškanie a zoznam zastávok s plánovanými aj skutočnými časmi.',
          'Odchody a príchody z vybranej stanice.',
          'Mimoriadnosti, keď ich zdroj zverejní: odrieknuté vlaky, výluky a náhradná autobusová doprava.',
        ],
      },
      {
        p: 'Poloha a meškanie sú z verejných údajov Železníc Slovenskej republiky. Tabule odchodov dopĺňa cp.sk. Môj Vlak tieto údaje zobrazuje a nepredáva ich ďalej.',
      },
    ],
    faqs: [
      {
        q: 'Ako zistím, kde je môj vlak?',
        a: 'Otvorte mapu a do vyhľadávania zadajte číslo vlaku alebo názov stanice. Značka leží na trati medzi poslednou a nasledujúcou zastávkou. V paneli je meškanie, ďalšia zastávka a plánované aj skutočné časy.',
      },
      {
        q: 'Odkiaľ sú dáta o polohe vlakov?',
        a: 'Poloha a meškanie vlakov na Slovensku sú z verejných údajov Železníc Slovenskej republiky. Odchody a príchody dopĺňa tabuľa cp.sk. Mimoriadnosti sú oznamy, ktoré zdroj zverejní.',
      },
      {
        q: 'Ako často sa poloha obnovuje?',
        a: 'Mapa si na Slovensku pýta novú polohu približne každých 45 sekúnd. Otvorený vlak sa dopĺňa častejšie. Medzi aktualizáciami sa značka pohybuje po trati, lebo zdroj neposiela polohu každú sekundu.',
      },
      {
        q: 'Je mapa zadarmo?',
        a: 'Áno. Môj Vlak je zadarmo a bez registrácie. Funguje v prehliadači na počítači aj v telefóne.',
      },
    ],
    english:
      'Môj Vlak (“My Train”) is a live map of every train in Slovakia, whichever operator runs it (ZSSK, RegioJet, Leo Express and others): positions, delays, stops, station boards and disruption notices. Free, no account.',
  },
  pid: {
    id: 'pid',
    path: '/pid',
    file: 'pid.html',
    title: 'Poloha vlakov PID — Praha a okolie naživo | Môj Vlak',
    description:
      'Poloha vlakov PID naživo: Praha a Stredočeský kraj, meškanie, zastávky a trasa. Metro, električky a trolejbusy na tej istej mape. Zadarmo.',
    ogAlt: 'Mapa vlakov PID: poloha vlakov v Prahe a okolie',
    h1: 'Poloha vlakov PID na mape Prahy',
    blocks: [
      {
        p: 'Táto stránka je mapa Prahy a Stredočeského kraja, sieť Pražskej integrovanej dopravy (PID). Nie je to mapa Slovenska. Na mape sú vlaky, metro, električky a trolejbusy. Autobusy sú v menu a zapnú sa, až keď ich chcete vidieť.',
      },
      { h2: 'Ako nájsť vlak alebo zastávku' },
      {
        p: 'Do vyhľadávania zadajte číslo vlaku alebo názov zastávky. Mapa priblíži vozidlo a panel ukáže meškanie a ďalšie zastávky. Klik na zastávku otvorí odchody. Sledovanie drží vybraný vlak v zábere. Prepnutie na Slovensko alebo na Brno je odkazom nižšie a v menu oblasti.',
      },
      { h2: 'Odkiaľ je poloha a ako často sa mení' },
      {
        p: 'Cestovný poriadok je z otvoreného GTFS PID. Živá poloha je z otvorených dát PID. Server sa na živý zdroj pýta približne každých 15 sekúnd a stránka si berie nový stav približne každých 10 sekúnd. Keď živý zdroj práve neodpovedá, vlak ide po cestovnom poriadku, nie podľa vymyslenej polohy.',
      },
      {
        ul: [
          'Vlaky v Prahe a Stredočeskom kraji.',
          'Metro, električky a trolejbusy na tej istej mape.',
          'Autobusy až po zapnutí v menu, lebo ich je veľa.',
          'Meškanie a zastávky otvoreného vlaku.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Čo je mapa PID?',
        a: 'PID je Pražská integrovaná doprava: vlaky v Prahe a Stredočeskom kraji, metro, električky, trolejbusy a autobusy. Táto adresa je ich mapa, oddelená od mapy Slovenska.',
      },
      {
        q: 'Ako nájdem konkrétny vlak?',
        a: 'Do vyhľadávania zadajte číslo vlaku alebo zastávku. Otvorený vlak ukáže meškanie a zastávky a mapa ho vie sledovať.',
      },
      {
        q: 'Odkiaľ sú dáta o polohe vlakov?',
        a: 'Cestovný poriadok je z otvoreného GTFS PID a živá poloha z otvorených dát PID. Môj Vlak ich len zobrazuje.',
      },
      {
        q: 'Ako často sa poloha obnovuje?',
        a: 'Živý zdroj sa číta približne každých 15 sekúnd. Stránka si nový stav pýta približne každých 10 sekúnd. Keď zdroj neodpovie, vlak zostane na cestovnom poriadku.',
      },
    ],
    english:
      'This page is the live PID map: trains, metro, trams and trolleybuses in Prague and Central Bohemia. Buses stay off until you turn them on. Free, no account.',
  },
  jmk: {
    id: 'jmk',
    path: '/jmk',
    file: 'jmk.html',
    title: 'Poloha vlakov JMK — Brno a Južná Morava | Môj Vlak',
    description:
      'Poloha vlakov JMK naživo: Brno a Juhomoravský kraj, meškanie a zastávky vlakov, električiek a trolejbusov. Zadarmo, bez registrácie.',
    ogAlt: 'Mapa vlakov JMK: poloha vlakov v Brne a na Južnej Morave',
    h1: 'Poloha vlakov JMK na mape Brna',
    blocks: [
      {
        p: 'Táto stránka je mapa Brna a Juhomoravského kraja, sieť IDS JMK. Nie je to mapa Slovenska ani Prahy. Na mape sú vlaky, električky a trolejbusy. Metro v Brne nie je. Autobusy sú v menu a zapnú sa, až keď ich chcete vidieť.',
      },
      { h2: 'Ako nájsť vlak alebo zastávku' },
      {
        p: 'Do vyhľadávania zadajte číslo vlaku alebo názov zastávky. Panel ukáže meškanie a ďalšie zastávky, klik na zastávku otvorí odchody. Sledovanie drží vybrané vozidlo na mape. Na Slovensko a na Prahu vedú odkazy nižšie.',
      },
      { h2: 'Odkiaľ je poloha a ako často sa mení' },
      {
        p: 'Poloha je z verejného prúdu KORDIS JMK. Vozidlá hlásia polohu a meškanie zhruba každých desať sekúnd a stránka si berie nový stav približne každých päť sekúnd. Je to poloha, ktorú zdroj zverejní, nie samostatné meranie Môjho Vlaku.',
      },
      {
        ul: [
          'Vlaky v Brne a Juhomoravskom kraji.',
          'Električky a trolejbusy IDS JMK.',
          'Bez metra: Brno ho nemá.',
          'Autobusy až po zapnutí v menu.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Čo je mapa JMK?',
        a: 'JMK je tu Juhomoravský kraj a IDS JMK: vlaky, električky, trolejbusy a autobusy v Brne a okolí. Táto adresa je ich mapa, oddelená od mapy Slovenska.',
      },
      {
        q: 'Ako nájdem konkrétny vlak?',
        a: 'Do vyhľadávania zadajte číslo vlaku alebo zastávku. Otvorené vozidlo ukáže meškanie a zastávky a mapa ho vie sledovať.',
      },
      {
        q: 'Odkiaľ sú dáta o polohe vlakov?',
        a: 'Poloha a meškanie sú z verejného prúdu KORDIS JMK. Môj Vlak ich zobrazuje a nespravuje dopravu.',
      },
      {
        q: 'Ako často sa poloha obnovuje?',
        a: 'Vozidlá hlásia polohu zhruba každých desať sekúnd. Stránka si nový stav berie približne každých päť sekúnd.',
      },
    ],
    english:
      'This page is the live IDS JMK map: trains, trams and trolleybuses in Brno and South Moravia. There is no metro. Buses stay off until you turn them on. Free, no account.',
  },
};

export function pageForPath(urlPath: string): SeoPage {
  const path = (urlPath.split('?')[0] ?? '/').replace(/\/+$/, '') || '/';
  if (path === '/pid') return SEO_PAGES.pid;
  if (path === '/jmk') return SEO_PAGES.jmk;
  return SEO_PAGES.sk;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function blockText(block: SeoBlock): string[] {
  if ('h2' in block) return [block.h2];
  if ('p' in block) return [block.p];
  return block.ul;
}

export function pagePlainText(page: SeoPage): string {
  return [
    page.h1,
    ...page.blocks.flatMap(blockText),
    ...page.faqs.flatMap((faq) => [faq.q, faq.a]),
    page.english,
  ].join(' ');
}

export function pageWordCount(page: SeoPage): number {
  return pagePlainText(page).split(/\s+/).filter(Boolean).length;
}

function blocksHtml(blocks: SeoBlock[]): string {
  return blocks
    .map((block) => {
      if ('h2' in block) return `<h2>${escapeHtml(block.h2)}</h2>`;
      if ('p' in block) return `<p>${escapeHtml(block.p)}</p>`;
      return `<ul>${block.ul.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
    })
    .join('\n');
}

export function pageMainHtml(page: SeoPage): string {
  const faqs = page.faqs
    .map((faq) => `<h3>${escapeHtml(faq.q)}</h3>\n<p>${escapeHtml(faq.a)}</p>`)
    .join('\n');
  return `<main class="seo-sheet" id="seo-sheet">
<div class="seo-sheet__body">
<h1>${escapeHtml(page.h1)}</h1>
${blocksHtml(page.blocks)}
<h2>Časté otázky</h2>
${faqs}
${NAV}
<p lang="en">${escapeHtml(page.english)}</p>
</div>
</main>`;
}

function jsonLd(page: SeoPage, origin: string, canonical: string) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        url: `${origin}/`,
        name: 'Môj Vlak',
        alternateName: ['Mapa vlakov', 'Poloha vlakov', 'Moj Vlak', 'Poloha vlakov ZSSK'],
        description: 'Živá mapa vlakov.',
        inLanguage: ['sk', 'en'],
        publisher: { '@id': `${origin}/#publisher` },
      },
      {
        '@type': 'WebApplication',
        '@id': `${origin}/#app`,
        name: 'Môj Vlak',
        url: canonical,
        applicationCategory: 'TravelApplication',
        description: page.description,
        inLanguage: 'sk',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
        publisher: { '@id': `${origin}/#publisher` },
      },
      {
        '@type': 'FAQPage',
        '@id': `${canonical}#faq`,
        url: canonical,
        inLanguage: 'sk',
        mainEntity: page.faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.q,
          acceptedAnswer: { '@type': 'Answer', text: faq.a },
        })),
      },
      {
        '@type': 'Organization',
        '@id': `${origin}/#publisher`,
        name: 'Studio Asymetric',
        url: 'https://asymetric.studio',
      },
    ],
  };
}

export function renderIndexHtml(template: string, page: SeoPage, siteUrl: string): string {
  const origin = siteUrl.replace(/\/+$/, '');
  const canonical = `${origin}${page.path === '/' ? '/' : page.path}`;
  const json = JSON.stringify(jsonLd(page, origin, canonical)).replace(/</g, '\\u003c');
  return template
    .split('%SITE_URL%')
    .join(origin)
    .split('%SEO_TITLE%')
    .join(escapeHtml(page.title))
    .split('%SEO_DESCRIPTION%')
    .join(escapeHtml(page.description))
    .split('%SEO_CANONICAL%')
    .join(escapeHtml(canonical))
    .split('%SEO_OG_ALT%')
    .join(escapeHtml(page.ogAlt))
    .split('%SEO_JSONLD%')
    .join(json)
    .split('%SEO_MAIN%')
    .join(pageMainHtml(page));
}

export function sitemapXml(siteUrl: string): string {
  const origin = siteUrl.replace(/\/+$/, '');
  const urls = [SEO_PAGES.sk, SEO_PAGES.pid, SEO_PAGES.jmk]
    .map(
      (page) =>
        `  <url>\n    <loc>${origin}${page.path === '/' ? '/' : page.path}</loc>\n    <lastmod>${SEO_LASTMOD}</lastmod>\n  </url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robotsTxt(siteUrl: string): string {
  const origin = siteUrl.replace(/\/+$/, '');
  return ['User-agent: *', 'Allow: /', 'Disallow: /proxy/', 'Disallow: /api/', '', `Sitemap: ${origin}/sitemap.xml`, `Sitemap: ${origin}/sitemap-stations.xml`, ''].join(
    '\n'
  );
}
