import type { AppLocale } from './i18n';
import { REGION_ID } from './region';
import { SEO_PAGES } from './seoCopy';

const SITE_NAME = 'Môj Vlak';

const DEFAULTS: Record<AppLocale, { title: string; description: string }> = {
  sk: {
    title: SEO_PAGES.sk.title,
    description: SEO_PAGES.sk.description,
  },
  cs: {
    title: 'Poloha všech vlaků na Slovensku živě | Môj Vlak',
    description:
      'Kde je váš vlak? Živá mapa všech vlaků na Slovensku — ZSSK, RegioJet, Leo Express i další — se zpožděním, zastávkami a odjezdy. Zdarma.',
  },
  en: {
    title: 'Every train in Slovakia, live on a map | Môj Vlak',
    description:
      'Where is your train? Every train in Slovakia live — ZSSK, RegioJet, Leo Express and more — with delays, stops and station departures. Free.',
  },
};

export type SeoState =
  | { kind: 'home' }
  | { kind: 'about' }
  | { kind: 'train'; label: string; destination: string }
  | { kind: 'station'; name: string };

export function seoFor(locale: AppLocale, state: SeoState): { title: string; description: string } {
  const base = DEFAULTS[locale];
  /** The phrase for the language in use. */
  const pick = (sk: string, cs: string, en: string) => (locale === 'sk' ? sk : locale === 'cs' ? cs : en);
  if (state.kind === 'train') {
    const route = state.destination ? ` → ${state.destination}` : '';
    return {
      title: `${state.label}${route} – ${pick('poloha vlaku a meškanie', 'poloha vlaku a zpoždění', 'train position and delay')} | ${SITE_NAME}`,
      description: pick(
        `Živá poloha vlaku ${state.label}${route} na mape: meškanie, zastávky a plánované aj skutočné časy. ${SITE_NAME}.`,
        `Živá poloha vlaku ${state.label}${route} na mapě: zpoždění, zastávky a plánované i skutečné časy. ${SITE_NAME}.`,
        `Live position of train ${state.label}${route}: delay, stops and scheduled and actual times. ${SITE_NAME}.`
      ),
    };
  }
  if (state.kind === 'station') {
    return {
      title: `${state.name} – ${pick('odchody vlakov a poloha vlakov', 'odjezdy vlaků a poloha vlaků', 'train departures and arrivals')} | ${SITE_NAME}`,
      description: pick(
        `Odchody a príchody vlakov zo stanice ${state.name}, s meškaním a polohou vlakov na mape. ${SITE_NAME}.`,
        `Odjezdy a příjezdy vlaků ze stanice ${state.name}, se zpožděním a polohou vlaků na mapě. ${SITE_NAME}.`,
        `Train departures and arrivals at ${state.name}, with delays and live positions on the map. ${SITE_NAME}.`
      ),
    };
  }
  if (state.kind === 'about') {
    return {
      title: `${pick('O aplikácii', 'O aplikaci', 'About')} | ${SITE_NAME}`,
      description: base.description,
    };
  }
  if (REGION_ID === 'pid') {
    return {
      title: pick(
        'Poloha vlakov PID — Praha a okolie naživo | Môj Vlak',
        SEO_PAGES.pid.title,
        'Live train map of Prague and surroundings (PID) | Môj Vlak'
      ),
      description: pick(
        'Poloha vlakov PID naživo: Praha a Stredočeský kraj, meškanie, zastávky a trasa. Metro, električky a trolejbusy na tej istej mape. Zadarmo.',
        SEO_PAGES.pid.description,
        'Where the trains of Prague and Central Bohemia are right now: live PID train positions with delays, stops and the route of each train.'
      ),
    };
  }
  if (REGION_ID === 'jmk') {
    return {
      title: pick(
        'Poloha vlakov JMK — Brno a Južná Morava | Môj Vlak',
        SEO_PAGES.jmk.title,
        'Live train and tram map of Brno and South Moravia (JMK) | Môj Vlak'
      ),
      description: pick(
        'Poloha vlakov JMK naživo: Brno a Juhomoravský kraj, meškanie a zastávky vlakov, električiek a trolejbusov. Zadarmo, bez registrácie.',
        SEO_PAGES.jmk.description,
        'Where the trains, trams, trolleybuses and buses of Brno and South Moravia are right now: live IDS JMK positions with delays, stops and the route of each train.'
      ),
    };
  }
  if (REGION_ID === 'ch') {
    return {
      title: pick(SEO_PAGES.ch.title, 'Vlaky ve Švýcarsku na mapě podle jízdního řádu | Môj Vlak', 'Trains in Switzerland on a map, by the timetable | Môj Vlak'),
      description: pick(
        SEO_PAGES.ch.description,
        'Mapa vlaků ve Švýcarsku: kde má podle jízdního řádu právě být každý vlak, jeho zastávky a odjezdy ze stanic. Zdarma, bez registrace.',
        'A map of the trains in Switzerland: where each one should be right now by the official timetable, its stops and station boards. Free, no account.'
      ),
    };
  }
  return base;
}

function setMeta(attribute: 'name' | 'property', key: string, content: string) {
  const element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (element && element.content !== content) {
    element.content = content;
  }
}

/** Keep the tab title, language and the description / social tags in step with what is open. */
export function applySeo(locale: AppLocale, state: SeoState) {
  if (typeof document === 'undefined') {
    return;
  }
  const { title, description } = seoFor(locale, state);
  if (document.title !== title) {
    document.title = title;
  }
  document.documentElement.lang = locale;
  setMeta('name', 'description', description);
  setMeta('property', 'og:title', title);
  setMeta('property', 'og:description', description);
  setMeta('name', 'twitter:title', title);
  setMeta('name', 'twitter:description', description);
  setMeta('property', 'og:locale', locale === 'sk' ? 'sk_SK' : locale === 'cs' ? 'cs_CZ' : 'en_US');
}
