import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { aheadKinds, classifyStops, isNonStopName, normalizeStationName, parseTrainDetail } from '../../proxy/trainDetail.mjs';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { withForeignStops } from '../../proxy/foreignStops.mjs';
import { indexJourneyRows } from '../data/trainService';
import { alongAtTime, buildJourney, estimatedDelayProfile, estimatedJourney, JourneyAnimator } from '../data/journeyService';
import { encodePolyline } from '../data/routeService';

type Row = {
  name: string;
  scheduledArrival: string;
  scheduledDeparture: string;
  state: 'passed' | 'current' | 'ahead';
};

const row = (name: string, arr: string, dep: string, state: Row['state'] = 'ahead'): Row => ({
  name,
  scheduledArrival: arr,
  scheduledDeparture: dep,
  state,
});

describe('isNonStopName', () => {
  it('recognises operational points', () => {
    [
      'Odb. Vinohrady',
      'Výh. Svätý Jur',
      'AH Vinosady',
      'Vlečka Calmit',
      'hranica BA - TT',
      'km 80,400',
      'Potok odb.',
      'Kysak výh. č. 35/36',
      'Nové Mesto nad Váhom výh. č. 48/49',
      'Trnava nákladná stanica',
      'Bratislava ústredná nákladná stanic',
      'Štúrovo tranzitná skupina',
      'Kúty št. hr.',
    ].forEach((name) => expect(isNonStopName(name), name).toBe(true));
  });

  it('keeps passenger stations', () => {
    ['Trnava', 'Ahoj', 'Kmeťovo', 'Odborárska', 'Bratislava-Vinohrady', 'Liptovský Hrádok'].forEach(
      (name) => expect(isNonStopName(name), name).toBe(false)
    );
  });
});

describe('classifyStops', () => {
  it('uses times for rows ahead of the train', () => {
    const kinds = classifyStops([
      row('Štúrovo št. hr.', '', '18:24', 'passed'),
      row('Svit', '', ''),
      row('Poprad-Tatry', '21:26', '21:31'),
      row('Výh. Paludza', '', ''),
      row('Košice', '22:53', ''),
    ]).map((stop: { kind: string }) => stop.kind);
    expect(kinds).toEqual(['stop', 'pass', 'stop', 'pass', 'stop']);
  });

  it('tells passed run-throughs from stops with the GTFS call list', () => {
    const calls = new Set(['Bratislava hlavná stanica', 'Bratislava-Vinohrady', 'Trnava', 'Košice'].map(normalizeStationName));
    const kinds = classifyStops(
      [
        row('Bratislava hlavná stanica', '', '17:16', 'passed'),
        row('Bratislava-Vinohrady', '17:21', '17:23', 'passed'),
        row('Bratislava-Rača', '17:25', '17:25', 'passed'),
        row('Výh. Horná Streda', '18:14', '18:16', 'passed'),
        row('Trnava', '17:47', '17:47', 'passed'),
        row('Košice', '22:53', ''),
      ],
      calls
    ).map((stop: { kind: string }) => stop.kind);
    expect(kinds).toEqual(['stop', 'stop', 'pass', 'wait', 'stop', 'stop']);
  });
});

describe('buildJourney stop dwell', () => {
  const line = encodePolyline([
    { lat: 48.0, lng: 17.0 },
    { lat: 48.1, lng: 17.0 },
  ]);
  const t0 = 1_800_000_000;

  it('gives a zero-minute passenger stop a short stand but not a passing point', () => {
    const journey = buildJourney({
      n: '1',
      sig: 'x',
      line,
      ok: true,
      stops: [
        [0, null, t0, 0, 1],
        [3000, t0 + 180, t0 + 180, 1, 1],
        [6000, t0 + 360, t0 + 360, 2, 0],
        [9000, t0 + 540, null, 3, 1],
      ],
    })!;
    // A departure leaves 10 s into its minute, an arrival at the start of it; a halt with
    // only a departure time arrived 50 s before it.
    expect(journey.stops[0].dep).toBe(t0 + 10);
    expect(journey.stops[1].arr).toBe(t0 + 140);
    expect(journey.stops[1].dep).toBe(t0 + 190);
    expect(journey.stops[2].dep - journey.stops[2].arr).toBe(0);
    expect(alongAtTime(journey, t0 + 145)).toBe(3000);
    expect(alongAtTime(journey, t0 + 189)).toBe(3000);
    expect(alongAtTime(journey, t0 + 195)).toBeGreaterThan(3000);
    // The passing point is one run with the halt-to-terminus leg: no stand there.
    expect(journey.runs).toEqual([
      [t0 + 10, t0 + 140],
      [t0 + 190, t0 + 540],
    ]);
  });

  it('speeds up and slows down gently but keeps the timetable', () => {
    const journey = buildJourney({
      n: '2',
      sig: 'y',
      line,
      ok: true,
      stops: [
        [0, null, t0, 0, 1],
        [6000, t0 + 600, null, 1, 1],
      ],
    })!;
    const start = t0 + 10;
    const at = (s: number) => alongAtTime(journey, start + s)!;
    // Leaves 10 s into its minute, arrives at the start of its own (590 s later).
    expect(at(0)).toBe(0);
    expect(at(590)).toBe(6000);
    // First 10 s cover far less than a steady pace would (100 m).
    expect(at(10)).toBeLessThan(15);
    // Speed builds up: each 10 s covers more than the last, until cruising.
    expect(at(20) - at(10)).toBeGreaterThan(at(10) - at(0));
    expect(at(40) - at(30)).toBeGreaterThan(at(20) - at(10));
    // Symmetric braking.
    expect(6000 - at(580)).toBeCloseTo(at(10), 5);
  });
});

describe('JourneyAnimator glitches', () => {
  const line = encodePolyline([
    { lat: 48.0, lng: 17.0 },
    { lat: 48.5, lng: 17.0 },
  ]);
  const t0 = 1_800_000_000;
  const raw = {
    n: '7',
    sig: 'z',
    line,
    ok: true,
    at: [0, 50000] as Array<number | null>,
    stops: [
      [0, null, t0, 0, 1],
      [50000, t0 + 3600, null, 1, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };
  const make = (departureConfirmed: boolean, delayMinutes = 0) => {
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['7', buildJourney(raw)!]]));
    animator.update([{ trainNumber: '7', delayMinutes, rosterOrderCurrentStation: 0, departureConfirmed }]);
    return animator;
  };
  // The first departure is 10 s into its minute.
  const departure = (t0 + 10) * 1000;

  afterEach(() => vi.useRealTimers());

  it('does not hold a train ZSR still lists as waiting on its way: it leaves on time like any other', () => {
    // At a station along the way (R 10720 at Leopoldov), not its first one (held, see below).
    const via = {
      ...raw,
      sig: 'via',
      at: [0, 25000, 50000] as Array<number | null>,
      stops: [
        [0, null, t0 - 1800, 0, 1],
        [25000, t0 - 60, t0, 1, 1],
        [50000, t0 + 1800, null, 2, 1],
      ] as Array<[number, number | null, number | null, number, number?]>,
    };
    const at = (departureConfirmed: boolean) => {
      const animator = new JourneyAnimator();
      animator.setJourneys(new Map([['7', buildJourney(via)!]]));
      animator.update([{ trainNumber: '7', delayMinutes: 0, rosterOrderCurrentStation: 1, departureConfirmed }]);
      return animator;
    };
    vi.useFakeTimers();
    vi.setSystemTime(departure);
    const waiting = at(false);
    const left = at(true);
    expect(waiting.target('7', departure + 60_000)).toBeGreaterThan(25100);
    expect(waiting.target('7', departure + 60_000)).toBe(left.target('7', departure + 60_000));
  });

  it('slides a train back instead of teleporting it when its delay grows', () => {
    vi.useFakeTimers();
    vi.setSystemTime(departure);
    const animator = make(true, 0);
    const later = departure + 1_800_000;
    animator.position('7', later);
    const before = animator.peek('7', later)!.along;
    animator.update([{ trainNumber: '7', delayMinutes: 20, rosterOrderCurrentStation: 0, departureConfirmed: true }]);
    const target = animator.target('7', later)!;
    expect(before - target).toBeGreaterThan(8000);
    animator.position('7', later + 1000);
    animator.position('7', later + 2000);
    const shown = animator.peek('7', later + 2000)!.along;
    expect(shown).toBeLessThan(before - 1000);
    expect(shown).toBeGreaterThan(target + 1000);
  });
});

describe('JourneyAnimator isWaiting', () => {
  const t0 = 1_800_000_000;
  const raw = {
    n: '9',
    sig: 'w',
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.5, lng: 17.0 },
    ]),
    ok: true,
    at: [0, 50000] as Array<number | null>,
    stops: [
      [0, null, t0, 0, 1],
      [50000, t0 + 3600, null, 1, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };
  const running = (delayMinutes: number) => ({
    trainNumber: '9',
    delayMinutes,
    rosterOrderCurrentStation: 0,
    departureConfirmed: true,
  });

  afterEach(() => vi.useRealTimers());

  it('is false for a train running on its timetable', () => {
    const now = (t0 + 1800) * 1000;
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['9', buildJourney(raw)!]]));
    animator.update([running(0)]);
    animator.position('9', now);
    expect(animator.isWaiting('9', now)).toBe(false);
  });

  it('slides the pill back onto its new position after a delay rise, instead of pausing it', () => {
    const now = (t0 + 1800) * 1000;
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['9', buildJourney(raw)!]]));
    animator.update([running(0)]);
    animator.position('9', now);
    const before = animator.peek('9', now)!.along;
    // +3 min (2 after the model's minute of optimism): the model is now about 1.7 km behind the pill
    animator.update([running(3)]);
    const target = animator.target('9', now)!;
    expect(before - target).toBeGreaterThan(1500);
    for (let s = 1; s <= 12; s += 1) {
      animator.position('9', now + s * 1000);
    }
    const after = animator.peek('9', now + 12_000)!.along;
    // back near where it belongs within a few seconds, not standing where it was
    expect(after).toBeLessThan(before - 1200);
    expect(Math.abs(after - animator.target('9', now + 12_000)!)).toBeLessThan(300);
    expect(animator.isWaiting('9', now + 12_000)).toBe(false);
    expect(animator.reportedDelay('9')).toBe(180);
  });
});

describe('JourneyAnimator follows ZSR estimates ahead', () => {
  // Report at A (0 m, 12 min late); ZSR estimates B (20 km) 14 min late and C (40 km) 16 min late.
  const t0 = 1_800_000_000;
  const raw = {
    n: '5',
    sig: 'e',
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.5, lng: 17.0 },
    ]),
    ok: true,
    at: [0, 20000, 40000] as Array<number | null>,
    stops: [
      [0, null, t0, 0, 0],
      [20000, t0 + 1200, t0 + 1200, 1, 0],
      [40000, t0 + 2400, null, 2, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };
  const rows = [
    { state: 'current', index: 0, scheduledArrival: '', scheduledDeparture: '10:00', arrival: '', departure: '10:12' },
    { state: 'ahead', index: 1, scheduledArrival: '10:20', scheduledDeparture: '10:20', arrival: '10:34', departure: '10:34' },
    { state: 'ahead', index: 2, scheduledArrival: '10:40', scheduledDeparture: '', arrival: '10:56', departure: '' },
  ];

  afterEach(() => vi.useRealTimers());

  it('reads the delay at every point ahead', () => {
    expect(estimatedDelayProfile(rows)).toEqual([
      { index: 0, arr: 720, dep: 720 },
      { index: 1, arr: 840, dep: 840 },
      { index: 2, arr: 960, dep: 960 },
    ]);
  });

  it('reaches a station at its estimated arrival when the stand there makes up time', () => {
    // R 1814 at Lužianky: planned 17:58/18:01, estimated 18:05/18:06 (in 7 min late, out 5 min late).
    const stand = {
      ...raw,
      sig: 'stand',
      stops: [
        [0, null, t0, 0, 1],
        [20000, t0 + 1200, t0 + 1380, 1, 1],
        [40000, t0 + 2400, null, 2, 1],
      ] as Array<[number, number | null, number | null, number, number?]>,
    };
    vi.useFakeTimers();
    vi.setSystemTime(t0 * 1000);
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['5', buildJourney(stand)!]]));
    animator.setEstimate('5', 420);
    animator.update([{ trainNumber: '5', delayMinutes: 7, rosterOrderCurrentStation: 0, departureConfirmed: true }]);
    animator.setEstimateProfile('5', [
      { index: 0, arr: 420, dep: 420 },
      { index: 1, arr: 420, dep: 300 },
      { index: 2, arr: 300, dep: 300 },
    ]);
    const arrives = t0 + 1200 + 420;
    const leaves = t0 + 1380 + 300;
    // not there a minute before its estimated arrival, there just after it, gone just after it leaves
    expect(animator.target('5', (arrives - 60) * 1000)!).toBeLessThan(20000);
    expect(animator.target('5', (arrives + 5) * 1000)).toBe(20000);
    expect(animator.target('5', (leaves - 5) * 1000)).toBe(20000);
    expect(animator.target('5', (leaves + 30) * 1000)!).toBeGreaterThan(20000);
  });

  it('reaches each point at its estimated time, not the last report plus a fixed delay', () => {
    vi.useFakeTimers();
    vi.setSystemTime(t0 * 1000);
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['5', buildJourney(raw)!]]));
    animator.setEstimate('5', 720);
    animator.update([{ trainNumber: '5', delayMinutes: 12, rosterOrderCurrentStation: 0, departureConfirmed: true }]);
    // Planned at B at t0+1200; on 12 min it would be there by t0+1920, by the estimate at t0+2040.
    const plain = animator.target('5', (t0 + 1990) * 1000)!;
    animator.setEstimateProfile('5', estimatedDelayProfile(rows));
    const followed = animator.target('5', (t0 + 1990) * 1000)!;
    expect(plain).toBeGreaterThan(20000);
    expect(followed).toBeLessThan(20000);
    // and it gets to B about when ZSR says (less the model's small optimism)
    expect(animator.target('5', (t0 + 2100) * 1000)!).toBeGreaterThanOrEqual(20000);
  });
});

describe('a station is not left before the estimated departure', () => {
  // R 10722 at Bratislava-Rača: planned 16:04, estimated 16:39 (35 min late).
  const t0 = 1_800_000_000;
  const raw = {
    n: '6',
    sig: 'r',
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.5, lng: 17.0 },
    ]),
    ok: true,
    at: [0, 20000, 40000] as Array<number | null>,
    stops: [
      [0, null, t0 - 1200, 0, 1],
      [20000, t0 - 60, t0, 1, 1],
      [40000, t0 + 1200, null, 2, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };

  afterEach(() => vi.useRealTimers());

  it('stands until the estimated minute, then leaves', () => {
    vi.useFakeTimers();
    vi.setSystemTime(t0 * 1000);
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['6', buildJourney(raw)!]]));
    animator.setEstimate('6', 35 * 60);
    animator.update([{ trainNumber: '6', delayMinutes: 34, rosterOrderCurrentStation: 1, departureConfirmed: false }]);
    const departs = t0 + 35 * 60;
    expect(animator.target('6', (departs - 20) * 1000)).toBe(20000);
    expect(animator.target('6', (departs + 30) * 1000)!).toBeGreaterThan(20000);
  });
});

describe('a train leaves its first station at the estimated minute', () => {
  // R 10729: planned out of Bratislava 17:45, ZSR estimated 17:55: drawn leaving at 17:55:10.
  const t0 = 1_800_000_000;
  const raw = {
    n: '8',
    sig: 'o',
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.5, lng: 17.0 },
    ]),
    ok: true,
    at: [0, 20000] as Array<number | null>,
    stops: [
      [0, null, t0, 0, 1],
      [20000, t0 + 1200, null, 1, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };

  afterEach(() => vi.useRealTimers());

  it('stands until 10 s into the estimated minute, then leaves (not waiting for ZSR to confirm)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(t0 * 1000);
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['8', buildJourney(raw)!]]));
    animator.setEstimate('8', 10 * 60);
    animator.update([{ trainNumber: '8', delayMinutes: 5, rosterOrderCurrentStation: 0, departureConfirmed: false }]);
    const minute = t0 + 10 * 60;
    expect(animator.target('8', (minute + 5) * 1000)).toBe(0);
    expect(animator.target('8', (minute + 20) * 1000)!).toBeGreaterThan(0);
  });
});

describe('past the last ZSR estimate the train runs 10% quicker than its timetable', () => {
  // Leaves its first station 30 min late (estimate); the next stop, planned 20 min on, has no estimate yet.
  const t0 = 1_800_000_000;
  const raw = {
    n: '4',
    sig: 'c',
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.5, lng: 17.0 },
    ]),
    ok: true,
    at: [0, 20000, 40000] as Array<number | null>,
    stops: [
      [0, null, t0, 0, 1],
      [20000, t0 + 1200, t0 + 1320, 1, 1],
      [40000, t0 + 2400, null, 2, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };

  it('arrives after 90% of the planned run and keeps the planned stand', () => {
    const journey = estimatedJourney(buildJourney(raw)!, [{ index: 0, arr: 1800, dep: 1800 }])!;
    const leaves = journey.stops[0].dep;
    expect(leaves).toBe(t0 + 10 + 1800);
    const plannedRun = 1200 - 10;
    expect(journey.stops[1].arr).toBeCloseTo(leaves + plannedRun * 0.9, 5);
    expect(journey.stops[1].dep - journey.stops[1].arr).toBe(1320 + 10 - 1200);
    // later runs catch up too, but never ahead of the timetable
    expect(journey.stops[2].arr).toBeLessThan(t0 + 2400 + 1800);
    expect(journey.stops[2].arr).toBeGreaterThanOrEqual(t0 + 2400);
  });

  it('uses the ZSR estimate once there is one', () => {
    const journey = estimatedJourney(buildJourney(raw)!, [
      { index: 0, arr: 1800, dep: 1800 },
      { index: 1, arr: 1860, dep: 1860 },
    ])!;
    expect(journey.stops[1].arr).toBe(t0 + 1200 + 1860);
  });
});

describe('a pill ahead of the model rolls on but stops at the next station', () => {
  // Leaves A at t0, stands at B (20 km) from t0+1200 to t0+1500, ends at C (40 km).
  const t0 = 1_800_000_000;
  const raw = {
    n: '3',
    sig: 'creep',
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.5, lng: 17.0 },
    ]),
    ok: true,
    at: [0, 20000, 40000] as Array<number | null>,
    stops: [
      [0, null, t0, 0, 1],
      [20000, t0 + 1200, t0 + 1500, 1, 1],
      [40000, t0 + 2700, null, 2, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };

  afterEach(() => vi.useRealTimers());

  it('creeps up to the station and waits there for the model', () => {
    const start = (t0 + 1000) * 1000;
    vi.useFakeTimers();
    vi.setSystemTime(start);
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['3', buildJourney(raw)!]]));
    animator.update([{ trainNumber: '3', delayMinutes: 0, rosterOrderCurrentStation: 0, departureConfirmed: true }]);
    animator.position('3', start);
    // ZSR's estimate says 12 s later: the model falls ~200 m back, too little to slide the pill back
    animator.setEstimate('3', 12);
    animator.update([{ trainNumber: '3', delayMinutes: 0, rosterOrderCurrentStation: 0, departureConfirmed: true }]);
    const begun = animator.peek('3', start)!.along;
    let shown = 0;
    let moved = false;
    for (let s = 1; s <= 240; s += 1) {
      animator.position('3', start + s * 1000);
      shown = animator.peek('3', start + s * 1000)!.along;
      if (s === 5) moved = shown > begun;
      expect(shown).toBeLessThanOrEqual(20000 + 3);
    }
    expect(moved).toBe(true);
    expect(shown).toBeGreaterThan(begun + 100);
  });
});

describe('a train that arrived late and still stands at its station', () => {
  const t0 = 1_800_000_000;
  const raw = {
    n: '7',
    sig: 'late',
    line: encodePolyline([
      { lat: 48.0, lng: 17.0 },
      { lat: 48.5, lng: 17.0 },
    ]),
    ok: true,
    at: [0, 20000, 50000] as Array<number | null>,
    stops: [
      [0, null, t0 - 600, 0, 1],
      [20000, t0 + 600, t0 + 720, 1, 1],
      [50000, t0 + 3600, null, 2, 1],
    ] as Array<[number, number | null, number | null, number, number?]>,
  };
  // Timetable arrival t0+600, departure t0+725 (5 s into its minute); 2 minutes late on arrival.
  const standing = (currentStation?: string) => {
    const animator = new JourneyAnimator();
    animator.setJourneys(new Map([['7', buildJourney(raw)!]]));
    // ZSR's own estimate still says "on time" for the departure.
    animator.setEstimate('7', 0);
    animator.update([
      { trainNumber: '7', delayMinutes: 2, rosterOrderCurrentStation: 1, departureConfirmed: false, currentStation },
    ]);
    return animator;
  };

  afterEach(() => vi.useRealTimers());

  it('stays until its real arrival plus a short stay, not the stale on-time estimate', () => {
    const animator = standing('Leopoldov');
    // Real arrival t0+720, +20 s stay: still standing at t0+735, away by t0+765.
    expect(animator.target('7', (t0 + 735) * 1000)).toBe(20000);
    expect(animator.target('7', (t0 + 765) * 1000)!).toBeGreaterThan(20000);
  });

  it('stands a full minute at Bratislava hlavná stanica', () => {
    const animator = standing('Bratislava hlavná stanica');
    expect(animator.target('7', (t0 + 765) * 1000)).toBe(20000);
    expect(animator.target('7', (t0 + 810) * 1000)!).toBeGreaterThan(20000);
  });
});

describe('replacement bus rows', () => {
  const rowHtml = (name: string, bus: boolean, arr: string, dep: string) => `
    <div class="row row__after afterNext" style="display:flex">
      <div class="timeline__marker timeline__marker__${bus ? 'nad' : 'after'}"></div>
      <div class="bold col-lg-4"><span class="futureName">${name}</span></div>
      <div class="col-lg-2">${bus ? '<span lang-title-key="nadKey"><img src="/images/nad.svg" /></span>' : ''}</div>
      <div class="col-lg-2">
        <span lang-title-key="arrivalEst"> ${arr} </span><span> - </span><span lang-title-key="departEst"> ${dep} </span>
      </div>
      <div class="col-lg-3"><span><span lang-title-key="arrivalGvd">(${arr}</span><span> - </span><span lang-title-key="departGvd">${dep}</span><span>)</span></span></div>
    </div>`;

  it('flags the stops the bus serves and counts them as passenger stops', () => {
    const html = [
      rowHtml('Zelené', false, '09:24', '09:25'),
      rowHtml('Poltár', true, '09:29', '09:30'),
      rowHtml('Zlatno', true, '09:43', '09:45'),
      rowHtml('Utekáč', true, '10:13', ''),
    ].join('');
    const stops = parseTrainDetail(html) as Array<{ name: string; bus?: boolean }>;
    expect(stops.map((stop) => Boolean(stop.bus))).toEqual([false, true, true, true]);
    // Not in the train's GTFS call list, but the bus still stops there.
    const kinds = classifyStops(stops, new Set(['zelene'])).map((stop: { kind: string }) => stop.kind);
    expect(kinds).toEqual(['stop', 'stop', 'stop', 'stop']);
  });
});

describe('stops abroad', () => {
  const zsrRows = [
    { name: 'Štúrovo št. hr.', scheduledArrival: '', scheduledDeparture: '18:24', state: 'passed' },
    { name: 'Štúrovo', scheduledArrival: '18:33', scheduledDeparture: '18:36', state: 'passed' },
    { name: 'Bratislava hlavná stanica', scheduledArrival: '19:55', scheduledDeparture: '19:58', state: 'ahead' },
    { name: 'Kúty', scheduledArrival: '20:47', scheduledDeparture: '20:49', state: 'ahead' },
    { name: 'Kúty št. hr.', scheduledArrival: '20:52', scheduledDeparture: '', state: 'ahead' },
  ];
  const trip = {
    stops: [
      { name: 'Budapest-Nyugati pu', arr: '17:30:00', dep: '17:30:00' },
      { name: 'Szob', arr: '18:22:00', dep: '18:23:00' },
      { name: 'Štúrovo', arr: '18:33:00', dep: '18:36:00' },
      { name: 'Bratislava hlavná stanica', arr: '19:55:00', dep: '19:58:00' },
      { name: 'Kúty', arr: '20:47:00', dep: '20:49:00' },
      { name: 'Břeclav', arr: '21:04:00', dep: '21:07:00' },
      { name: 'Praha hl.n.', arr: '24:18:00', dep: '24:18:00' },
    ],
  };

  it('puts the stops before and after ZSR\'s list around it, marked foreign', () => {
    const rows = withForeignStops(zsrRows, [trip]) as Array<{ name: string; foreign?: boolean; state: string; scheduledArrival: string; scheduledDeparture: string }>;
    expect(rows.map((row) => row.name)).toEqual([
      'Budapest-Nyugati pu',
      'Szob',
      ...zsrRows.map((row) => row.name),
      'Břeclav',
      'Praha hl.n.',
    ]);
    expect(rows.filter((row) => row.foreign).map((row) => row.name)).toEqual([
      'Budapest-Nyugati pu',
      'Szob',
      'Břeclav',
      'Praha hl.n.',
    ]);
    expect(rows[0]).toMatchObject({ state: 'passed', scheduledArrival: '', scheduledDeparture: '17:30' });
    expect(rows[rows.length - 1]).toMatchObject({ state: 'ahead', scheduledArrival: '00:18', scheduledDeparture: '' });
  });

  it('leaves domestic trains and unknown trains alone', () => {
    expect(withForeignStops(zsrRows, [])).toBe(zsrRows);
    expect(withForeignStops(zsrRows, [{ stops: [{ name: 'Wien Hbf', arr: '10:00:00', dep: '10:00:00' }] }])).toBe(zsrRows);
  });

  it('numbers only the rows ZSR sent, so they keep lining up with the route', () => {
    const rows = indexJourneyRows([
      { name: 'Szob', foreign: true },
      { name: 'Štúrovo' },
      { name: 'Kúty' },
      { name: 'Břeclav', foreign: true },
    ] as never);
    expect(rows.map((row) => row.index)).toEqual([undefined, 0, 1, undefined]);
  });
});

describe('remembering what a train does at each station', () => {
  const row = (name: string, arr: string, dep: string, state: Row['state']) => ({
    name,
    scheduledArrival: arr,
    scheduledDeparture: dep,
    state,
  });

  it('reads it from the rows still ahead: only stops carry times there', () => {
    const learned = aheadKinds([
      row('Rača', '12:55', '12:55', 'passed'),
      row('Svätý Jur', '', '', 'ahead'),
      row('Pezinok', '13:04', '13:05', 'ahead'),
      row('Bratislava', '15:15', '', 'ahead'),
    ]);
    expect(learned).toEqual([
      ['svaty jur', 'pass'],
      ['pezinok', 'stop'],
    ]);
  });

  it('keeps a passed row a pass once the train has gone through it, though ZSR now times it', () => {
    const memory = new Map([
      ['svaty jur', 'pass'],
      ['pezinok', 'stop'],
    ]);
    const rows = [
      row('Rača', '12:55', '12:55', 'passed'),
      row('Svätý Jur', '12:59', '12:59', 'passed'),
      row('Pezinok', '13:04', '13:04', 'passed'),
      row('Šenkvice', '13:11', '13:11', 'passed'),
      row('Bratislava', '15:15', '', 'ahead'),
    ];
    const kinds = classifyStops(rows, null, memory).map((stop: { kind: string }) => stop.kind);
    // Šenkvice was never seen ahead, so it stays a stop; the rest follow the memory.
    expect(kinds).toEqual(['stop', 'pass', 'stop', 'stop', 'stop']);
    // Without a memory every passed row with a time would show up as a stop.
    const without = classifyStops(rows, null, null).map((stop: { kind: string }) => stop.kind);
    expect(without[1]).toBe('stop');
  });
});
