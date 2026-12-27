/**
 * The /stanica page: station search and stations nearby, what is late right now, the busiest
 * stations, and every station A to Z. It reads without JavaScript; search and "nearby" need it.
 */

export const words = (name) =>
  String(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The map's delay colours (getDelayColor in src/data/trainService.ts). */
export const delayTone = (minutes) => (minutes >= 30 ? 'd3' : minutes >= 10 ? 'd2' : minutes >= 3 ? 'd1' : 'd0');

const LATE_FROM_MINUTES = 3;
const LATE_TRAINS = 5;
const LATE_STATIONS = 5;
/** A station counts as "where trains are late" only with this many trains in the hour. */
const LATE_STATION_TRAINS = 3;
export const BUSY_STATIONS = 4;
const BUSY_ROWS = 3;

/**
 * The last stop of a train. mapa.zsr.sk ends an international train's run at the border (`Popis`),
 * but names its real destination in the title (`Nazov`): "… Budapest-Nyugati -> Praha jih".
 */
export function finalDestination(train) {
  const title = String(train.Nazov ?? '').split('->');
  const full = title.length > 1 ? title.at(-1) : (String(train.Popis ?? '').split('->')[1] ?? '').split('(')[0];
  return full
    .trim()
    .replace(/\s+št\.\s*hr\.$/, '')
    .replace(/\s+DE$/, '')
    .replace(/^Praha jih$/, 'Praha');
}

const trainLabel = (type, number) => `${type === 'railjet' ? 'rj' : (type ?? '')} ${number}`.trim();

/** Stations by how their trains of the next hour run: `calls` are [{ train, name, delay }]. */
export function stationTraffic(calls, stationNamed) {
  const named = new Map();
  const traffic = new Map();
  for (const call of calls) {
    if (!named.has(call.name)) named.set(call.name, stationNamed(call.name));
    const station = named.get(call.name);
    if (!station) continue;
    let trains = traffic.get(station);
    if (!trains) traffic.set(station, (trains = new Map()));
    trains.set(call.train, call.delay);
  }
  const all = [...traffic].map(([station, trains]) => ({
    station,
    total: trains.size,
    late: [...trains.values()].filter((delay) => delay >= LATE_FROM_MINUTES).length,
  }));
  const byName = (a, b) => a.station.name.localeCompare(b.station.name, 'sk');
  return {
    busy: [...all].sort((a, b) => b.total - a.total || byName(a, b)).slice(0, BUSY_STATIONS),
    late: all
      .filter((item) => item.total >= LATE_STATION_TRAINS && item.late > 0)
      .sort((a, b) => b.late - a.late || b.late / b.total - a.late / a.total || byName(a, b))
      .slice(0, LATE_STATIONS),
  };
}

const trainsWord = (n) => (n === 1 ? 'vlak' : n >= 2 && n <= 4 ? 'vlaky' : 'vlakov');
const pill = (label, delay) => `<span class="pill ${delayTone(delay)}">${escapeHtml(label)}</span>`;
const plus = (delay) => (delay > 0 ? `<b class="plus ${delayTone(delay)}">+${delay} min</b>` : '');
const stationLink = (station, text = station.name) => `<a href="/stanica/${station.slug}">${escapeHtml(text)}</a>`;

function lateTrainsHtml(trains, stationNamed) {
  const late = trains
    .filter((train) => Number(train.Meska) > 0)
    .sort((a, b) => Number(b.Meska) - Number(a.Meska))
    .slice(0, LATE_TRAINS);
  if (late.length === 0) return '';
  const rows = late.map((train) => {
    const delay = Number(train.Meska);
    const at = String(train.InfoZoStanice ?? '');
    const station = at ? stationNamed(at) : null;
    return `<li><a class="pill ${delayTone(delay)}" href="/?train=${encodeURIComponent(train.CisloVlaku)}">${escapeHtml(trainLabel(train.TypVlaku, train.CisloVlaku))}</a><span class="m">→ ${escapeHtml(finalDestination(train))}${at ? `<small>teraz: ${station ? stationLink(station, at) : escapeHtml(at)}</small>` : ''}</span>${plus(delay)}</li>`;
  });
  return `<div><h2>Najviac meškajúce vlaky</h2><ul class="panel list">${rows.join('')}</ul></div>`;
}

function lateStationsHtml(late) {
  if (late.length === 0) return '';
  const rows = late.map(({ station, total, late: count }) => {
    const bar = Array.from({ length: Math.min(total, 10) }, (_, i) => `<i${i < Math.round((count / total) * Math.min(total, 10)) ? ' class="on"' : ''}></i>`).join('');
    return `<li><span class="m">${stationLink(station)}<small>${count} z ${total} vlakov mešká 3 min a viac</small></span><span class="bar" aria-hidden="true">${bar}</span></li>`;
  });
  return `<div><h2>Kde sa mešká · najbližšia hodina</h2><ul class="panel list">${rows.join('')}</ul></div>`;
}

function busyHtml(busy) {
  const cards = busy
    .filter((item) => item.rows.length > 0)
    .map(({ station, total, rows }) => {
      const list = rows
        .slice(0, BUSY_ROWS)
        .map((row) => `<li><time>${escapeHtml(row.time)}</time>${pill(String(row.code).split(' ').slice(0, 2).join(' '), row.delayMinutes)}<span class="m">→ ${escapeHtml(row.destination)}</span>${plus(row.delayMinutes)}</li>`)
        .join('');
      return `<div class="panel card"><header><b>${stationLink(station)}</b><small>${total} ${trainsWord(total)} za hodinu</small></header><ul class="dep">${list}</ul></div>`;
    });
  return cards.length ? `<h2>Najrušnejšie stanice · najbližšie odchody</h2><div class="grid two">${cards.join('')}</div>` : '';
}

function alphabetHtml(stations) {
  const letters = new Map();
  for (const station of [...stations].sort((a, b) => a.name.localeCompare(b.name, 'sk'))) {
    const letter = station.slug[0].toUpperCase();
    if (!letters.has(letter)) letters.set(letter, []);
    letters.get(letter).push(station);
  }
  const sorted = [...letters].sort(([a], [b]) => a.localeCompare(b));
  return `<h2>Všetkých ${stations.length} staníc s vlakmi A – Z</h2>
<div class="panel az"><nav class="letters">${sorted.map(([letter]) => `<a href="#pismeno-${letter}">${letter}</a>`).join('')}</nav>
${sorted.map(([letter, list]) => `<section id="pismeno-${letter}"><h3>${letter}</h3><ul class="names">${list.map((station) => `<li>${stationLink(station)}</li>`).join('')}</ul></section>`).join('\n')}</div>`;
}

const style = (fontUrl) => `${fontUrl ? `@font-face{font-family:Geist;src:url(${fontUrl}) format('woff2');font-weight:100 900;font-display:swap}` : ''}
:root{color-scheme:light;--bg:#e5e5e5;--panel:#f5f5f5;--fg:#111;--muted:#666;--line:#ddd;--edge:#d6d6d6;--field:#fff}
:root[data-theme=dark]{color-scheme:dark;--bg:#292929;--panel:#131313;--fg:#f4f4f4;--muted:#a0a0a0;--line:#2e2e2e;--edge:#333;--field:#1d1d1d}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--fg);font:14px/1.4 Geist,system-ui,sans-serif;padding:14px}
.wrap{max-width:1160px;margin:0 auto}
a{color:inherit;text-decoration:none}a:hover{text-decoration:underline}
.panel{background:var(--panel);border:1px solid var(--edge);border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.07)}
.top{display:flex;align-items:center;gap:10px;padding:12px 16px;margin-bottom:12px}
.logo{background:#ff6e12;color:#111;border-radius:20px;font-weight:700;padding:1px 9px}
.top b{font-size:17px}.top .open{margin-left:auto;font-size:12px;color:var(--muted)}
small{display:block;color:var(--muted);font-size:12px}
.hero{padding:16px;margin-bottom:12px}
h1{font-size:24px;letter-spacing:-.03em;margin-bottom:12px;line-height:1.2}
.find{display:none;gap:8px;flex-wrap:wrap}.js .find{display:flex}
.find input{flex:1 1 220px;min-width:0;background:var(--field);color:var(--fg);border:1px solid var(--fg);border-radius:6px;padding:13px 14px;font:inherit;font-size:16px}
.find button{flex:1 0 160px;background:var(--fg);color:var(--panel);border:0;border-radius:6px;padding:13px 16px;font:inherit;font-weight:600;cursor:pointer}
ul{list-style:none}
.hits a{display:block;padding:10px 2px;border-bottom:1px solid var(--line)}
.near{display:grid;gap:0 22px}.near li{padding:10px 0;border-bottom:1px solid var(--line)}
.near div{display:flex;justify-content:space-between;gap:8px}.near div+div{justify-content:flex-start;margin-top:4px;flex-wrap:wrap}
.note{color:var(--muted);margin-top:10px}.note:empty{display:none}
h2{font-size:12px;letter-spacing:.07em;text-transform:uppercase;color:var(--muted);margin:18px 2px 8px;font-weight:600}
.pill{display:inline-block;border-radius:20px;padding:1px 9px;font-size:12px;font-weight:600;white-space:nowrap;color:#fff}
.pill.d0{background:#1b9e6a}.pill.d1{background:#f0b400;color:#111}.pill.d2{background:#ff6e12}.pill.d3{background:#d12f2f}
.plus{white-space:nowrap}.plus.d0{color:#1b9e6a}.plus.d1{color:#b98600}.plus.d2{color:#e85f08}.plus.d3{color:#d12f2f}
.grid{display:grid;gap:12px}.grid>*{min-width:0}
.list{padding:2px 14px}.list li,.dep li{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)}
li:last-child{border-bottom:0}
.list .pill{min-width:72px;text-align:center}
.m{flex:1;min-width:0}
.bar{display:flex;gap:3px}.bar i{width:8px;height:18px;border-radius:2px;background:var(--edge)}.bar i.on{background:#f0b400}
.card{padding:12px 14px}.card header{display:flex;justify-content:space-between;align-items:baseline;gap:8px;border-bottom:1px solid var(--fg);padding-bottom:8px}
time{font-weight:600;font-variant-numeric:tabular-nums}
.dep .m{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.az{padding:14px}.letters{display:flex;flex-wrap:wrap;gap:6px}
.letters a{width:32px;height:32px;border:1px solid var(--edge);border-radius:6px;display:grid;place-items:center;font-weight:600}
.letters a[aria-current]{background:var(--fg);color:var(--panel);text-decoration:none}
.az h3{font-size:13px;margin:14px 0 4px}.js .az h3{display:none}.js .az section{display:none;margin-top:12px}.js .az section.is-shown{display:block}
.names{columns:160px;font-size:13px}.names li{padding:3px 0;break-inside:avoid}
footer{font-size:12px;color:var(--muted);margin:16px 2px}
@media(min-width:800px){body{padding:24px}.near{grid-template-columns:repeat(3,minmax(0,1fr))}.near li{border:0}.two{grid-template-columns:repeat(2,minmax(0,1fr))}.find button{flex:0 0 auto}}`;

/** Search over the station list and the stations around the visitor. Their position stays in the browser. */
const SCRIPT = `(function(){
var doc=document,input=doc.getElementById('q'),hits=doc.getElementById('hits'),near=doc.getElementById('near'),note=doc.getElementById('note'),data;
function load(){return data||(data=fetch('/stanica/data.json').then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(d){return d.stations}).catch(function(e){data=null;throw e}))}
function fold(s){return s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').split(/[^a-z0-9]+/).filter(Boolean)}
function el(tag,text,cls){var n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n}
function link(s){var a=el('a',s[0]);a.href='/stanica/'+s[1];return a}
function search(){var q=fold(input.value);if(!q.length){hits.textContent='';return}
load().then(function(all){var found=all.filter(function(s){var w=fold(s[0]);return q.every(function(p){return w.some(function(x){return x.indexOf(p)===0})})});
found.sort(function(a,b){return b[4]-a[4]});hits.textContent='';
found.slice(0,8).forEach(function(s){var li=el('li');li.appendChild(link(s));hits.appendChild(li)});
if(!found.length)hits.appendChild(el('li','Takú stanicu nepoznáme.','note'))}).catch(function(){note.textContent='Zoznam staníc sa nepodarilo načítať.'})}
input.addEventListener('focus',function(){load().catch(function(){})});
input.addEventListener('input',search);
input.addEventListener('keydown',function(e){var a=hits.querySelector('a');if(e.key==='Enter'&&a)location.href=a.href});
function meters(a,b,s){var x=(s[3]-b)*111320*Math.cos(a*Math.PI/180),y=(s[2]-a)*110574;return Math.sqrt(x*x+y*y)}
doc.getElementById('around').addEventListener('click',function(){
if(!navigator.geolocation){note.textContent='Tento prehliadač polohu neposkytuje.';return}
note.textContent='Zisťujem polohu…';
navigator.geolocation.getCurrentPosition(function(pos){var a=pos.coords.latitude,b=pos.coords.longitude;
load().then(function(all){note.textContent='';near.textContent='';
all.map(function(s){return [meters(a,b,s),s]}).sort(function(x,y){return x[0]-y[0]}).slice(0,3).forEach(function(item){
var s=item[1],li=el('li'),head=el('div'),next=el('div','…'),name=el('b');name.appendChild(link(s));head.appendChild(name);
head.appendChild(el('small',(item[0]/1000).toFixed(1).replace('.',',')+' km'));li.appendChild(head);li.appendChild(next);near.appendChild(li);
fetch('/stanica/next.json?s='+encodeURIComponent(s[1])).then(function(r){return r.json()}).then(function(d){next.textContent='';var t=d.next;
if(!t){next.textContent='Žiadny vlak v tabuli';return}
next.appendChild(el('time',t.time));next.appendChild(el('span',t.code,'pill '+t.tone));next.appendChild(el('span','→ '+t.destination));
if(t.delay>0)next.appendChild(el('b','+'+t.delay+' min','plus '+t.tone))}).catch(function(){next.textContent='Tabuľu sa nepodarilo načítať'})})
}).catch(function(){note.textContent='Zoznam staníc sa nepodarilo načítať.'})},
function(){note.textContent='Polohu sa nepodarilo zistiť. Skúste vyhľadať stanicu.'},{timeout:10000,maximumAge:60000})});
var sections=doc.querySelectorAll('.az section'),tabs=doc.querySelectorAll('.letters a');
function show(id){Array.prototype.forEach.call(sections,function(s){s.classList.toggle('is-shown',s.id===id)});
Array.prototype.forEach.call(tabs,function(a){if(a.hash==='#'+id)a.setAttribute('aria-current','true');else a.removeAttribute('aria-current')})}
Array.prototype.forEach.call(tabs,function(a){a.addEventListener('click',function(e){e.preventDefault();show(a.hash.slice(1))})});
if(sections.length)show(location.hash.indexOf('#pismeno-')===0?location.hash.slice(1):sections[0].id);
})();`;

const HEAD_SCRIPT = `document.documentElement.className='js';try{if(localStorage.getItem('railatlas-theme')==='dark')document.documentElement.dataset.theme='dark'}catch(e){}`;

/**
 * @param live  { trains, late, busy, clock }: the feed's trains, the late stations and the busiest
 *              stations with their departure rows. Any part may be empty: its section is left out.
 */
export function hubHtml({ stations, stationNamed, live, origin, jsonLd, fontUrl }) {
  const title = 'Železničné stanice na Slovensku: odchody a meškanie vlakov | Môj Vlak';
  const description = 'Nájdite stanicu, pozrite si odchody v okolí, ktoré vlaky práve meškajú a kde. Všetky stanice a zastávky na Slovensku.';
  const canonical = `${origin}/stanica`;
  const lateCount = live.trains.filter((train) => Number(train.Meska) >= LATE_FROM_MINUTES).length;
  const columns = `${lateTrainsHtml(live.trains, stationNamed)}${lateStationsHtml(live.late)}`;
  const now = columns
    ? `<h2>Práve teraz · ${escapeHtml(live.clock)} · ${lateCount} z ${live.trains.length} vlakov mešká 3 min a viac</h2>\n<div class="grid two">${columns}</div>`
    : '';
  return `<!doctype html>
<html lang="sk">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<meta name="robots" content="index, follow" />
<link rel="canonical" href="${escapeHtml(canonical)}" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Môj Vlak" />
<meta property="og:locale" content="sk_SK" />
<meta property="og:url" content="${escapeHtml(canonical)}" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:image" content="${escapeHtml(`${origin}/og-image.png`)}" />
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<script>${HEAD_SCRIPT}</script>
<style>${style(fontUrl)}</style>
</head>
<body>
<div class="wrap">
<header class="panel top"><span class="logo">Ex</span><b><a href="/">Môj Vlak</a></b><a class="open" href="/">Otvoriť mapu →</a></header>
<main>
<div class="panel hero">
<h1>Stanice: kam sa chystáte?</h1>
<div class="find"><input id="q" type="search" placeholder="Zadajte stanicu…" autocomplete="off" aria-label="Hľadať stanicu" /><button id="around" type="button">⌖ Stanice v okolí</button></div>
<ul class="hits" id="hits"></ul>
<p class="note" id="note" role="status"></p>
<ul class="near" id="near"></ul>
</div>
${now}
${busyHtml(live.busy)}
${alphabetHtml(stations)}
</main>
<footer>Meškania a tabule odchodov sú z cp.sk, poloha vlakov z údajov Železníc Slovenskej republiky.</footer>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
