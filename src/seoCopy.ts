/**
 * Crawlable copy for the four real maps. The Vite build writes this into each HTML file,
 * and the titles stay in sync with the tab title the app sets after load (seo.ts).
 * Slovakia's and Switzerland's pages are in Slovak, Prague's and Brno's are in Czech.
 * Lastmod changes only when this copy changes — not on every build.
 */
export const SEO_LASTMOD = '2026-12-28';

export interface SeoFaq {
  q: string;
  a: string;
}

export type SeoBlock = { h2: string } | { p: string } | { ul: string[] };

export interface SeoPage {
  id: 'sk' | 'pid' | 'jmk' | 'ch';
  path: '/' | '/praha' | '/brno' | '/svajciarsko';
  file: 'index.html' | 'praha.html' | 'brno.html' | 'svajciarsko.html';
  lang: 'sk' | 'cs';
  ogImage: string;
  title: string;
  description: string;
  ogAlt: string;
  h1: string;
  blocks: SeoBlock[];
  faqs: SeoFaq[];
  english: string;
}

/** The fixed words around a page's own copy. */
const CHROME = {
  sk: {
    ogLocale: 'sk_SK',
    faqHeading: 'Časté otázky',
    mapsLabel: 'Mapy',
    maps: { sk: 'Poloha vlakov na Slovensku', pid: 'Poloha vlakov PID, Praha', jmk: 'Poloha vlakov JMK, Brno', ch: 'Vlaky vo Švajčiarsku' },
    noscript: 'Na zobrazenie mapy vlakov je potrebný JavaScript.',
  },
  cs: {
    ogLocale: 'cs_CZ',
    faqHeading: 'Časté dotazy',
    mapsLabel: 'Mapy',
    maps: { sk: 'Poloha vlaků na Slovensku', pid: 'Poloha vlaků PID, Praha', jmk: 'Poloha vlaků IDS JMK, Brno', ch: 'Vlaky ve Švýcarsku' },
    noscript: 'K zobrazení mapy vlaků je potřeba JavaScript.',
  },
} as const;

export const SEO_PAGES: Record<SeoPage['id'], SeoPage> = {
  sk: {
    id: 'sk',
    path: '/',
    file: 'index.html',
    lang: 'sk',
    ogImage: 'og-image.png',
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
    path: '/praha',
    file: 'praha.html',
    lang: 'cs',
    ogImage: 'og-image-praha.png',
    title: 'Poloha vlaků PID živě — Praha a okolí | Môj Vlak',
    description:
      'Poloha vlaků PID živě: Praha a Středočeský kraj, zpoždění, zastávky a trasa. Metro, tramvaje a trolejbusy na stejné mapě. Zdarma.',
    ogAlt: 'Mapa vlaků PID: poloha vlaků v Praze a okolí',
    h1: 'Poloha vlaků PID na mapě Prahy',
    blocks: [
      {
        p: 'Tato stránka je mapa Prahy a Středočeského kraje, síť Pražské integrované dopravy (PID). Na mapě jsou vlaky, metro, tramvaje a trolejbusy. Autobusy jsou v menu a zapnou se, až když je chcete vidět.',
      },
      { h2: 'Jak najít vlak nebo zastávku' },
      {
        p: 'Do vyhledávání zadejte číslo vlaku nebo název zastávky. Mapa přiblíží vozidlo a panel ukáže zpoždění a další zastávky. Kliknutím na zastávku otevřete odjezdy. Sledování drží vybraný vlak v záběru. Na mapu Slovenska nebo Brna se přepnete odkazem níže nebo v menu oblasti.',
      },
      { h2: 'Odkud je poloha a jak často se mění' },
      {
        p: 'Jízdní řád je z otevřeného GTFS PID. Živá poloha je z otevřených dat PID. Server se živého zdroje ptá přibližně každých 15 sekund a stránka si bere nový stav přibližně každých 10 sekund. Když živý zdroj zrovna neodpovídá, vlak jede podle jízdního řádu, ne podle vymyšlené polohy.',
      },
      {
        ul: [
          'Vlaky v Praze a Středočeském kraji.',
          'Metro, tramvaje a trolejbusy na stejné mapě.',
          'Autobusy až po zapnutí v menu, protože je jich hodně.',
          'Zpoždění a zastávky otevřeného vlaku.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Co je mapa PID?',
        a: 'PID je Pražská integrovaná doprava: vlaky v Praze a Středočeském kraji, metro, tramvaje, trolejbusy a autobusy. Tato adresa je jejich mapa, oddělená od mapy Slovenska.',
      },
      {
        q: 'Jak najdu konkrétní vlak?',
        a: 'Do vyhledávání zadejte číslo vlaku nebo zastávku. Otevřený vlak ukáže zpoždění a zastávky a mapa ho umí sledovat.',
      },
      {
        q: 'Odkud jsou data o poloze vlaků?',
        a: 'Jízdní řád je z otevřeného GTFS PID a živá poloha z otevřených dat PID. Môj Vlak je jen zobrazuje.',
      },
      {
        q: 'Jak často se poloha obnovuje?',
        a: 'Živý zdroj se čte přibližně každých 15 sekund. Stránka si nový stav bere přibližně každých 10 sekund. Když zdroj neodpoví, vlak zůstane na jízdním řádu.',
      },
    ],
    english:
      'This page is the live PID map: trains, metro, trams and trolleybuses in Prague and Central Bohemia. Buses stay off until you turn them on. Free, no account.',
  },
  jmk: {
    id: 'jmk',
    path: '/brno',
    file: 'brno.html',
    lang: 'cs',
    ogImage: 'og-image-brno.png',
    title: 'Poloha vlaků IDS JMK živě — Brno a okolí | Môj Vlak',
    description:
      'Poloha vlaků IDS JMK živě: Brno a Jihomoravský kraj, zpoždění a zastávky vlaků, tramvají a trolejbusů. Zdarma, bez registrace.',
    ogAlt: 'Mapa vlaků IDS JMK: poloha vlaků v Brně a na jižní Moravě',
    h1: 'Poloha vlaků IDS JMK na mapě Brna',
    blocks: [
      {
        p: 'Tato stránka je mapa Brna a Jihomoravského kraje, síť IDS JMK. Na mapě jsou vlaky, tramvaje a trolejbusy. Metro v Brně není. Autobusy jsou v menu a zapnou se, až když je chcete vidět.',
      },
      { h2: 'Jak najít vlak nebo zastávku' },
      {
        p: 'Do vyhledávání zadejte číslo vlaku nebo název zastávky. Panel ukáže zpoždění a další zastávky, kliknutím na zastávku otevřete odjezdy. Sledování drží vybrané vozidlo na mapě. Na Slovensko a do Prahy vedou odkazy níže.',
      },
      { h2: 'Odkud je poloha a jak často se mění' },
      {
        p: 'Poloha je z veřejného datového proudu KORDIS JMK. Vozidla hlásí polohu a zpoždění zhruba každých deset sekund a stránka si bere nový stav přibližně každých pět sekund. Je to poloha, kterou zveřejní zdroj, ne samostatné měření Môjho Vlaku.',
      },
      {
        ul: [
          'Vlaky v Brně a Jihomoravském kraji.',
          'Tramvaje a trolejbusy IDS JMK.',
          'Bez metra: Brno ho nemá.',
          'Autobusy až po zapnutí v menu.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Co je mapa IDS JMK?',
        a: 'IDS JMK je Integrovaný dopravní systém Jihomoravského kraje: vlaky, tramvaje, trolejbusy a autobusy v Brně a okolí. Tato adresa je jejich mapa, oddělená od mapy Slovenska.',
      },
      {
        q: 'Jak najdu konkrétní vlak?',
        a: 'Do vyhledávání zadejte číslo vlaku nebo zastávku. Otevřené vozidlo ukáže zpoždění a zastávky a mapa ho umí sledovat.',
      },
      {
        q: 'Odkud jsou data o poloze vlaků?',
        a: 'Poloha a zpoždění jsou z veřejného datového proudu KORDIS JMK. Môj Vlak je zobrazuje a dopravu neprovozuje.',
      },
      {
        q: 'Jak často se poloha obnovuje?',
        a: 'Vozidla hlásí polohu zhruba každých deset sekund. Stránka si nový stav bere přibližně každých pět sekund.',
      },
    ],
    english:
      'This page is the live IDS JMK map: trains, trams and trolleybuses in Brno and South Moravia. There is no metro. Buses stay off until you turn them on. Free, no account.',
  },
  ch: {
    id: 'ch',
    path: '/svajciarsko',
    file: 'svajciarsko.html',
    lang: 'sk',
    ogImage: 'og-image-svajciarsko.png',
    title: 'Vlaky vo Švajčiarsku na mape podľa poriadku | Môj Vlak',
    description:
      'Mapa vlakov vo Švajčiarsku: kde má podľa cestovného poriadku práve byť každý vlak, jeho zastávky a odchody zo staníc. Zadarmo, bez registrácie.',
    ogAlt: 'Mapa vlakov vo Švajčiarsku podľa cestovného poriadku',
    h1: 'Vlaky vo Švajčiarsku na mape',
    blocks: [
      {
        p: 'Táto stránka je mapa vlakov vo Švajčiarsku: diaľkové a regionálne vlaky, S-Bahn aj horské železnice. Autobusy a električky na nej nie sú.',
      },
      { h2: 'Ako nájsť vlak alebo stanicu' },
      {
        p: 'Do vyhľadávania zadajte linku alebo názov stanice. Panel ukáže zastávky vlaku a ich časy, kliknutím na stanicu otvoríte odchody a príchody. Sledovanie drží vybraný vlak na mape. Na mapu Slovenska, Prahy alebo Brna vedú odkazy nižšie.',
      },
      { h2: 'Odkiaľ je poloha' },
      {
        p: 'Švajčiarsko nezverejňuje živé polohy vlakov. Vlaky sú preto na mape tam, kde majú práve byť podľa oficiálneho cestovného poriadku z opentransportdata.swiss. Meškania mapa nepozná: vlak, ktorý mešká, je v skutočnosti ďalej vzadu.',
      },
      {
        ul: [
          'Všetky vlaky na švajčiarskej sieti.',
          'Zastávky a časy podľa cestovného poriadku.',
          'Odchody a príchody zo staníc.',
          'Bez meškaní a bez živej polohy.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Je poloha vlakov živá?',
        a: 'Nie. Je vypočítaná z cestovného poriadku, lebo Švajčiarsko živé polohy vlakov nezverejňuje. Na cestu si čas overte u dopravcu.',
      },
      {
        q: 'Prečo sa mapa niekedy načítava dlhšie?',
        a: 'Mapa Švajčiarska beží, len keď si ju niekto pozerá. Prvý návštevník chvíľu počká, kým sa pripraví cestovný poriadok.',
      },
      {
        q: 'Odkiaľ sú dáta?',
        a: 'Cestovný poriadok je z opentransportdata.swiss, koľaje z OpenStreetMap. Môj Vlak ich len zobrazuje a dopravu neprevádzkuje.',
      },
      {
        q: 'Kde končia medzinárodné vlaky?',
        a: 'Vlaky do Paríža, Milána alebo Hamburgu mapa sleduje po okraj Švajčiarska a jeho blízkeho okolia. Cieľ vlaku je napísaný v paneli.',
      },
    ],
    english:
      'This page is a map of the trains in Switzerland, placed by the official timetable. Switzerland publishes no live train positions, so delays are not shown. Free, no account.',
  },
};

export function pageForPath(urlPath: string): SeoPage {
  const path = (urlPath.split('?')[0] ?? '/').replace(/\/+$/, '') || '/';
  if (path === '/praha' || path === '/pid') return SEO_PAGES.pid;
  if (path === '/brno' || path === '/jmk') return SEO_PAGES.jmk;
  if (path === '/svajciarsko') return SEO_PAGES.ch;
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
  const chrome = CHROME[page.lang];
  const links = Object.values(SEO_PAGES)
    .map((other) => `<a href="${other.path}">${escapeHtml(chrome.maps[other.id])}</a>`)
    .join('\n');
  // station pages are Slovak and exist for Slovak stations only
  const stations = page.id === 'sk' ? '\n<a href="/stanica">Stanice a odchody vlakov</a>' : '';
  return `<main class="seo-sheet" id="seo-sheet">
<div class="seo-sheet__body">
<h1>${escapeHtml(page.h1)}</h1>
${blocksHtml(page.blocks)}
<h2>${chrome.faqHeading}</h2>
${faqs}
<nav aria-label="${chrome.mapsLabel}">
${links}${stations}
</nav>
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
        inLanguage: ['sk', 'cs', 'en'],
        publisher: { '@id': `${origin}/#publisher` },
      },
      {
        '@type': 'WebApplication',
        '@id': `${origin}/#app`,
        name: 'Môj Vlak',
        url: canonical,
        applicationCategory: 'TravelApplication',
        description: page.description,
        inLanguage: page.lang,
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
        publisher: { '@id': `${origin}/#publisher` },
      },
      {
        '@type': 'FAQPage',
        '@id': `${canonical}#faq`,
        url: canonical,
        inLanguage: page.lang,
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
    .split('%SEO_LANG%')
    .join(page.lang)
    .split('%SEO_OG_LOCALE%')
    .join(CHROME[page.lang].ogLocale)
    .split('%SEO_OG_IMAGE%')
    .join(page.ogImage)
    .split('%SEO_NOSCRIPT%')
    .join(CHROME[page.lang].noscript)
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
  const urls = [SEO_PAGES.sk, SEO_PAGES.pid, SEO_PAGES.jmk, SEO_PAGES.ch]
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
