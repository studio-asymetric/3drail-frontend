import React from 'react';
import type { AppLocale } from '../i18n';
import { contrastInk, getDelayColor } from '../data/trainService';

/**
 * The legend at the top of the info panel: what the pills, their colours and the open train's
 * route mean, drawn the way the map draws them (same colours, rims, widths and dashes).
 */

type LegendCopy = {
  title: string;
  trains: string;
  delays: [string, string, string, string];
  direction: string;
  selected: string;
  route: string;
  ahead: string;
  passed: string;
  bus: string;
  busPassed: string;
};

const COPY: Record<AppLocale, LegendCopy> = {
  sk: {
    title: 'Legenda',
    trains: 'Vlaky',
    delays: ['Načas (do 2 min)', 'Meškanie 3 – 9 min', 'Meškanie 10 – 29 min', 'Meškanie 30 min a viac'],
    direction: 'Šípka ukazuje smer jazdy',
    selected: 'Otvorený vlak, ostatné sú stlmené',
    route: 'Trasa otvoreného vlaku',
    ahead: 'Ešte pred vlakom',
    passed: 'Už prejdená',
    bus: 'Náhradná autobusová doprava',
    busPassed: 'Náhradná doprava, už prejdená',
  },
  cs: {
    title: 'Legenda',
    trains: 'Vlaky',
    delays: ['Včas (do 2 min)', 'Zpoždění 3 – 9 min', 'Zpoždění 10 – 29 min', 'Zpoždění 30 min a více'],
    direction: 'Šipka ukazuje směr jízdy',
    selected: 'Otevřený vlak, ostatní jsou ztlumené',
    route: 'Trasa otevřeného vlaku',
    ahead: 'Ještě před vlakem',
    passed: 'Už projetá',
    bus: 'Náhradní autobusová doprava',
    busPassed: 'Náhradní doprava, už projetá',
  },
  en: {
    title: 'Legend',
    trains: 'Trains',
    delays: ['On time (up to 2 min)', '3 – 9 min late', '10 – 29 min late', '30 min or more late'],
    direction: 'The arrow shows which way it is going',
    selected: 'The open train; the others are faded',
    route: 'Route of the open train',
    ahead: 'Still ahead of the train',
    passed: 'Already run',
    bus: 'Replacement bus',
    busPassed: 'Replacement bus, already run',
  },
};

const DELAY_SAMPLES = [0, 5, 15, 40];
const ROUTE_COLOR = getDelayColor(0);
/** As on the map (px): the route ahead, the hollow route behind and its core, bus dashes per width. */
const LINE = 4;
const HOLLOW = 5;
const HOLE = 2.2;
const DASH = [1.1, 1.3];

const Pill: React.FC<{ x: number; color: string; label?: string; arrow?: boolean; faded?: boolean; ring?: boolean }> = ({
  x,
  color,
  label = 'Os',
  arrow = false,
  faded = false,
  ring = false,
}) => (
  <g opacity={faded ? 0.5 : 1}>
    {arrow && <path d={`M${x + 33} 5.5 L${x + 40} 11 L${x + 33} 16.5 Z`} fill="#fff" />}
    <rect x={x} y={3} width={34} height={16} rx={8} fill={color} stroke="#fff" strokeWidth={ring ? 2.4 : 1.6} />
    <text x={x + 17} y={14.6} textAnchor="middle" fontSize={10} fontWeight={700} fill={contrastInk(color)}>
      {label}
    </text>
  </g>
);

const Row: React.FC<{ swatch: React.ReactNode; label: string }> = ({ swatch, label }) => (
  <li className="legend__row">
    <svg className="legend__swatch" viewBox="0 0 76 22" width="76" height="22" aria-hidden="true">
      {swatch}
    </svg>
    <span>{label}</span>
  </li>
);

export const MapLegend: React.FC<{ locale: AppLocale }> = ({ locale }) => {
  const copy = COPY[locale] ?? COPY.sk;
  // the hollow bus dashes and their core share one pattern (px), so the core lands on each dash
  const busDash = DASH.map((part) => part * HOLLOW).join(' ');
  return (
    <section className="legend" aria-label={copy.title}>
      <h3>{copy.trains}</h3>
      <ul>
        {DELAY_SAMPLES.map((minutes, index) => (
          <Row key={minutes} swatch={<Pill x={2} color={getDelayColor(minutes)} />} label={copy.delays[index]} />
        ))}
        <Row swatch={<Pill x={2} color={getDelayColor(5)} label="R" arrow />} label={copy.direction} />
        <Row
          swatch={
            <>
              <Pill x={2} color={getDelayColor(0)} ring />
              <Pill x={40} color={getDelayColor(15)} faded />
            </>
          }
          label={copy.selected}
        />
      </ul>
      <h3>{copy.route}</h3>
      <ul>
        <Row
          swatch={<line x1={4} y1={11} x2={72} y2={11} stroke={ROUTE_COLOR} strokeWidth={LINE} strokeLinecap="round" />}
          label={copy.ahead}
        />
        <Row
          swatch={
            <>
              <line x1={4} y1={11} x2={72} y2={11} stroke={ROUTE_COLOR} strokeWidth={HOLLOW} strokeLinecap="round" />
              <line x1={4} y1={11} x2={72} y2={11} stroke="var(--ui-card)" strokeWidth={HOLE} strokeLinecap="round" />
            </>
          }
          label={copy.passed}
        />
        <Row
          swatch={
            <>
              <line x1={4} y1={11} x2={72} y2={11} stroke="#ffffff" strokeWidth={LINE} />
              <line
                x1={4}
                y1={11}
                x2={72}
                y2={11}
                stroke={ROUTE_COLOR}
                strokeWidth={LINE}
                strokeDasharray={DASH.map((part) => part * LINE).join(' ')}
              />
            </>
          }
          label={copy.bus}
        />
        <Row
          swatch={
            <>
              <line
                x1={4}
                y1={11}
                x2={72}
                y2={11}
                stroke={ROUTE_COLOR}
                strokeWidth={HOLLOW}
                strokeDasharray={busDash}
              />
              <line
                x1={4}
                y1={11}
                x2={72}
                y2={11}
                stroke="var(--ui-card)"
                strokeWidth={HOLE}
                strokeDasharray={busDash}
              />
            </>
          }
          label={copy.busPassed}
        />
      </ul>
    </section>
  );
};
