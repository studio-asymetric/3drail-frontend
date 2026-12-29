import React from 'react';
import type { AppLocale } from '../i18n';

const AboutArticleEn = () => (
  <article className="about__copy">
    <p>
      <strong>Môj Vlak</strong> is a live train map of Slovakia: every train on the Slovak network,
      whichever operator runs it (ZSSK, RegioJet, Leo Express and others), on a tilted MapLibre map.
      Positions, delays, and stop-by-stop journeys sit on OpenStreetMap railway geometry. The
      background is a custom Môj Vlak style on OpenFreeMap (OpenMapTiles / OSM) with subdued
      hillshade from public Mapzen / AWS terrain tiles — no SBB or geOps basemap.
    </p>
    <p>
      Made by{' '}
      <a href="https://asymetric.studio" target="_blank" rel="noreferrer">
        Studio Asymetric
      </a>
      . Built with AI assistance in Cursor; a person shaped the product, map, and UI.
    </p>
    <h3>What you are looking at</h3>
    <p>
      Coloured pills are live trains. Open one for the journey list, planned vs actual times, and
      the next stop. Stations open a cp.sk departure or arrival board. The centre search field
      finds trains and stations. The menu button holds the region (Slovakia or Prague), the language and the light / dark
      theme; the other tools zoom, find your position and open this panel. The Môj Vlak mark in the header opens the same about view.
    </p>
    <p>
      Pathfinding uses a simplified rail graph so trains snap to tracks. Detailed track geometry
      appears when you zoom in. Double track is merged on that graph on purpose.
    </p>
    <p>
      Map attribution (OpenStreetMap, OpenFreeMap, terrain) stays in the corner of the map canvas.
    </p>
    <h3>Train compositions</h3>
    <p>
      The coach order of a train (which cars it has and in which order) is shown on{' '}
      <a href="https://www.vagonweb.cz" target="_blank" rel="noopener">
        vagonWEB
      </a>{' '}
      (vagonweb.cz), the database of Czech and Slovak railway passenger cars. Môj Vlak links to the
      matching vagonWEB train page, with the permission of the vagonWEB team, and thanks them for
      it. All composition data belongs to vagonWEB and its contributors.
    </p>
    <h3>Stack</h3>
    <ul>
      <li>Vite 7, React 19, MapLibre GL 6</li>
      <li>Node proxy on port 3001 in development, same process as static files in production</li>
      <li>Custom scrollbar in the dock panel</li>
      <li>GTFS stop coordinates from the bundled <code>public/gtfs</code> files</li>
    </ul>
    <AboutApiEn />
  </article>
);

const AboutArticleSk = () => (
  <article className="about__copy">
    <p>
      <strong>Môj Vlak</strong> je mapa vlakov so živou polohou vlakov na Slovensku: všetky vlaky
      na slovenskej sieti bez ohľadu na dopravcu (ZSSK, RegioJet, Leo Express aj ďalší) na naklonenej mape MapLibre. Polohy, meškania a trasa po zastávkach ležia na koľajniciach z OpenStreetMap.
      Podklad je vlastný štýl Môj Vlak na OpenFreeMap (OpenMapTiles / OSM) s tlmeným reliéfom z
      verejných dlaždíc Mapzen / AWS — bez podkladu SBB ani geOps.
    </p>
    <p>
      Autor:{' '}
      <a href="https://asymetric.studio" target="_blank" rel="noreferrer">
        Studio Asymetric
      </a>
      . Vývoj s pomocou AI v Cursori; produkt, mapu a UI riadil človek.
    </p>
    <h3>Čo vidíte</h3>
    <p>
      Farebné značky sú živé vlaky. Klik otvorí zoznam zastávok, plánované a skutočné časy a ďalšiu
      zastávku. Stanica ukáže odchody alebo príchody z cp.sk. Stredové vyhľadávanie nájde vlaky aj
      stanice. Tlačidlo menu ukrýva oblasť (Slovensko alebo Praha), jazyk a svetlý / tmavý režim; ďalšie nástroje približujú, nájdu vašu polohu a otvárajú tento panel.
      Logo Môj Vlak v hlavičke otvorí rovnaký text O aplikácii.
    </p>
    <p>
      Pathfinding ide po zjednodušenej grafe, aby vlak sedel na koľajniciach. Detailná geometria sa
      kreslí až po priblížení. Dvojkoľajný úsek je v grafe zámerne zjednotený.
    </p>
    <p>Atribúcia mapy (OSM, OpenFreeMap, terén) zostáva v rohu mapy.</p>
    <h3>Radenie vlakov</h3>
    <p>
      Radenie vlaku (aké vozne má a v akom poradí) ukazuje{' '}
      <a href="https://www.vagonweb.cz" target="_blank" rel="noopener">
        vagonWEB
      </a>{' '}
      (vagonweb.cz), databáza českých a slovenských osobných železničných vozňov. Môj Vlak odkazuje
      na príslušnú stránku vlaku na vagonWEB so súhlasom tímu vagonWEB a ďakuje mu za to. Všetky údaje
      o radení patria vagonWEB a jeho prispievateľom.
    </p>
    <h3>Technológie</h3>
    <ul>
      <li>Vite 7, React 19, MapLibre GL 6</li>
      <li>Node proxy na porte 3001 vo vývoji, v produkcii rovnaký proces ako statické súbory</li>
      <li>Vlastný posuvník v dock paneli</li>
      <li>Súradnice zastávok z balíka <code>public/gtfs</code></li>
    </ul>
    <AboutApiSk />
  </article>
);


const AboutArticleCs = () => (
  <article className="about__copy">
    <p>
      <strong>Môj Vlak</strong> je mapa vlaků s živou polohou vlaků na Slovensku a v Praze a okolí: všechny
      vlaky na slovenské síti bez ohledu na dopravce (ZSSK, RegioJet, Leo Express i další) a vlaky, metro, tramvaje a autobusy PID na nakloněné mapě MapLibre. Polohy,
      zpoždění a trasa po zastávkách leží na kolejích z OpenStreetMap. Podklad je vlastní styl Môj Vlak na
      OpenFreeMap (OpenMapTiles / OSM) s tlumeným reliéfem z veřejných dlaždic Mapzen / AWS — bez podkladu
      SBB ani geOps.
    </p>
    <p>
      Autor:{' '}
      <a href="https://asymetric.studio" target="_blank" rel="noreferrer">
        Studio Asymetric
      </a>
      . Vývoj s pomocí AI v Cursoru; produkt, mapu a UI řídil člověk.
    </p>
    <h3>Co vidíte</h3>
    <p>
      Barevné značky jsou živé vlaky. Klik otevře seznam zastávek, plánované a skutečné časy a další
      zastávku. Stanice ukáže odjezdy nebo příjezdy z cp.sk (na Slovensku) nebo idos.cz (v Praze). Vyhledávání
      uprostřed najde vlaky i stanice. Tlačítko menu skrývá oblast (Slovensko nebo Praha), jazyk a světlý /
      tmavý režim; další nástroje přibližují, najdou vaši polohu a otevírají tento panel. Logo Môj Vlak v
      hlavičce otevře stejný text O aplikaci.
    </p>
    <p>
      Pathfinding jede po zjednodušeném grafu, aby vlak seděl na kolejích. Detailní geometrie se kreslí až po
      přiblížení. Dvoukolejný úsek je v grafu záměrně sjednocen.
    </p>
    <p>Atribuce mapy (OSM, OpenFreeMap, terén) zůstává v rohu mapy.</p>
    <h3>Řazení vlaků</h3>
    <p>
      Řazení vlaku (jaké vozy má a v jakém pořadí) ukazuje{' '}
      <a href="https://www.vagonweb.cz" target="_blank" rel="noopener">
        vagonWEB
      </a>{' '}
      (vagonweb.cz), databáze českých a slovenských osobních železničních vozů. Môj Vlak odkazuje na
      příslušnou stránku vlaku na vagonWEB se souhlasem týmu vagonWEB a děkuje mu za to. Všechna data o
      řazení patří vagonWEB a jeho přispěvatelům.
    </p>
    <h3>Technologie</h3>
    <ul>
      <li>Vite 7, React 19, MapLibre GL 6</li>
      <li>Node proxy na portu 3001 ve vývoji, v produkci stejný proces jako statické soubory</li>
      <li>Vlastní posuvník v dock panelu</li>
      <li>Souřadnice zastávek z balíku <code>public/gtfs</code></li>
    </ul>
    <h3>Zdrojová data</h3>
    <p>
      Polohy vlaků na Slovensku nejsou otevřená data. Proxy opakuje volání <code>gtall</code> a{' '}
      <code>TrainDetail</code> z{' '}
      <a href="https://mapa.zsr.sk" target="_blank" rel="noreferrer">
        mapa.zsr.sk
      </a>{' '}
      po cookie handshake. Tabule stanic jsou z cp.sk a idos.cz. Pražská data jsou z otevřených dat PID
      (jízdní řády, licence CC BY) a živých poloh přes Golemio API. Data z Brna a Jihomoravského kraje jsou z
      otevřených dat KORDIS JMK (jízdní řády, licence CC BY 4.0) a z živých poloh vozidel statutárního města Brna.
      Podklad OpenFreeMap (OSM) a terén přes
      proxy. Geometrie kolejí © OpenStreetMap (ODbL). Vlakové feedy nepřeposílejte dál — aplikace jen
      zobrazuje to, co už ukazují veřejné mapy provozovatelů.
    </p>
    <h3>Licence</h3>
    <p>
      Zdroják MIT (repozitář). Geist SIL OFL. Podklad © OSM přes OpenFreeMap, terén © Mapzen / AWS. Logo
      pražského metra: Wikimedia Commons (volné dílo). Švýcarský jízdní řád: opentransportdata.swiss; polohy
      vlaků tam počítáme z řádu a hlášených zpoždění. Vlaková a jízdní data zůstávají u ŽSR, cp.sk, idos.cz,
      PID a dalších provozovatelů.
    </p>
  </article>
);

function AboutApiEn() {
  return (
    <>
      <h3>Upstream data</h3>
      <p>
        Train positions are not open data. The proxy repeats the same <code>gtall</code> and{' '}
        <code>TrainDetail</code> calls that{' '}
        <a href="https://mapa.zsr.sk" target="_blank" rel="noreferrer">
          mapa.zsr.sk
        </a>{' '}
        already makes in the browser, after a cookie handshake. Station boards come from cp.sk.
        The basemap is OpenFreeMap (OpenMapTiles / OSM) plus Mapzen / AWS terrain, proxied and
        cached here. Rails for pathfinding and some overlays still use MapTiler vector extracts when{' '}
        <code>MAPTILER_KEY</code> is set. Railway geometry is © OpenStreetMap contributors (ODbL).
        Do not scrape train feeds for redistribution; this app only mirrors what the operators&apos;
        public maps already show.
      </p>
      <h3>Local proxy</h3>
      <p>
        The browser never talks to those upstreams directly for map or train data. Vite forwards{' '}
        <code>/proxy</code> to <code>http://127.0.0.1:3001</code>. In production the Node server serves
        the built app and handles the same paths. Default JSON mode is the live train list.
      </p>
      <h3>Train API</h3>
      <AboutTrainApiDd locale="en" />
      <h3>Map API</h3>
      <AboutMapApiDd locale="en" />
      <h3>Development extras</h3>
      <p>
        Vite also forwards <code>/api</code>, <code>/action</code>, and <code>/action.html</code> to
        mapa.zsr.sk. Those are handshake and legacy paths, not the public app API.
      </p>
      <h3>License</h3>
      <p>
        Site source is MIT (see repository). Geist is SIL OFL. Basemap © OpenStreetMap via
        OpenFreeMap; terrain © Mapzen / AWS. Swiss timetable: opentransportdata.swiss; positions
        there are computed from it and from reported delays. Train and timetable data remain with ŽSR, cp.sk, and
        other operators.
      </p>
    </>
  );
}

function AboutApiSk() {
  return (
    <>
      <h3>Zdrojové dáta</h3>
      <p>
        Polohy vlakov nie sú otvorené dáta. Proxy opakuje volania <code>gtall</code> a{' '}
        <code>TrainDetail</code> z{' '}
        <a href="https://mapa.zsr.sk" target="_blank" rel="noreferrer">
          mapa.zsr.sk
        </a>{' '}
        po cookie handshake. Tabule staníc sú z cp.sk. Podklad OpenFreeMap (OSM) a terén cez proxy.
        Koľajnice pre pathfinding cez MapTiler pri <code>MAPTILER_KEY</code>. Geometria koľajníc ©
        OpenStreetMap (ODbL). Vlakové feedy nepretŕľajte ďalej — aplikácia len zobrazuje to, čo už
        ukazujú verejné mapy prevádzkovateľov.
      </p>
      <h3>Lokálny proxy</h3>
      <p>
        Prehliadač nevolá upstream priamo. Vite posiela <code>/proxy</code> na{' '}
        <code>http://127.0.0.1:3001</code>. V produkcii Node server obslúži build aj tie isté cesty.
      </p>
      <h3>API vlakov</h3>
      <AboutTrainApiDd locale="sk" />
      <h3>API mapy</h3>
      <AboutMapApiDd locale="sk" />
      <h3>Vývoj</h3>
      <p>
        Vite ďalej forwarduje <code>/api</code>, <code>/action</code> a <code>/action.html</code> na
        mapa.zsr.sk — handshake, nie verejné API aplikácie.
      </p>
      <h3>Licencia</h3>
      <p>
        Zdroják MIT (repozitár). Geist SIL OFL. Podklad © OSM cez OpenFreeMap, terén © Mapzen / AWS.
        Švajčiarsky cestovný poriadok: opentransportdata.swiss; polohy vlakov tam počítame z poriadku a hlásených meškaní.
        Vlakové a cestovné údaje zostávajú u ŽSR, cp.sk a ďalších prevádzkovateľov.
      </p>
    </>
  );
}

function AboutTrainApiDd({ locale }: { locale: AppLocale }) {
  if (locale === 'sk') {
    return (
      <dl className="about__api">
        <ApiEntry path="GET /proxy" text="Rovnaké ako mode=gtall. Živý zoznam vlakov z mapa.zsr.sk." />
        <ApiEntry
          path="GET /proxy?mode=gtall"
          text="Explicitný zoznam vlakov. Cache na disku, obnova v intervale."
        />
        <ApiEntry
          path="GET /proxy?mode=detail&train={number}"
          text="HTML detail vlaku. Zastávky s časmi a stavom passed/current/ahead. Cache ~60 s."
        />
        <ApiEntry
          path="GET /proxy?mode=station&station={name}"
          text="Tabuľa cp.sk. byarr=true = príchody. Cache ~45 s."
        />
      </dl>
    );
  }
  return (
    <dl className="about__api">
      <ApiEntry path="GET /proxy" text="Same as mode=gtall. Live roster from mapa.zsr.sk." />
      <ApiEntry path="GET /proxy?mode=gtall" text="Explicit form of the train list. Cached on disk." />
      <ApiEntry
        path="GET /proxy?mode=detail&train={number}"
        text="Parsed TrainDetail HTML with stops, times, and state."
      />
      <ApiEntry
        path="GET /proxy?mode=station&station={name}"
        text="cp.sk board. byarr=true for arrivals. Cached ~45 seconds."
      />
    </dl>
  );
}

function AboutMapApiDd({ locale }: { locale: AppLocale }) {
  if (locale === 'sk') {
    return (
      <dl className="about__api">
        <ApiEntry
          path="GET /proxy?mode=style&theme=light|dark"
          text="Vlastný MapLibre štýl Môj Vlak (OpenFreeMap, tlmený reliéf)."
        />
        <ApiEntry path="GET /proxy/maptiler/{path}" text="Proxy OpenFreeMap dlaždice, fonty a terén." />
        <ApiEntry path="GET /proxy?mode=osm&level=network" text="Zjednodušená sieť pre pathfinding." />
        <ApiEntry path="GET /proxy?mode=osm&level=display" text="Detailné koľajnice v bbox." />
      </dl>
    );
  }
  return (
    <dl className="about__api">
      <ApiEntry
        path="GET /proxy?mode=style&theme=light|dark"
        text="Custom MapLibre Môj Vlak style (OpenFreeMap, subdued terrain)."
      />
      <ApiEntry path="GET /proxy/maptiler/{path}" text="Proxied OpenFreeMap tiles, fonts, and terrain." />
      <ApiEntry path="GET /proxy?mode=osm&level=network" text="Simplified rail graph for pathfinding." />
      <ApiEntry path="GET /proxy?mode=osm&level=display" text="Detailed railway ways in a bounding box." />
    </dl>
  );
}

function ApiEntry({ path, text }: { path: string; text: string }) {
  return (
    <div>
      <dt>
        <code>{path}</code>
      </dt>
      <dd>{text}</dd>
    </div>
  );
}

export const AboutArticle: React.FC<{ locale: AppLocale }> = ({ locale }) =>
  locale === 'en' ? <AboutArticleEn /> : locale === 'cs' ? <AboutArticleCs /> : <AboutArticleSk />;
