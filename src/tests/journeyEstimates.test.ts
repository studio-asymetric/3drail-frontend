import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module from the proxy, no type declarations
import { estimatesOf } from '../../proxy/journeys.mjs';

const stop = (state: string, sa: string, sd: string, a: string, d: string) => ({
  name: 'x',
  state,
  scheduledArrival: sa,
  scheduledDeparture: sd,
  arrival: a,
  departure: d,
});

describe('estimatesOf (server)', () => {
  it('lists the expected delay at arrival and departure for the stops ahead', () => {
    expect(
      estimatesOf([
        stop('passed', '', '07:15', '', '07:17'),
        stop('current', '08:04', '08:27', '08:06', '08:42'),
        stop('ahead', '08:43', '08:44', '08:57', '08:58'),
        stop('ahead', '', '', '', ''),
      ])
    ).toEqual([
      [1, 120, 900],
      [2, 840, 840],
    ]);
  });

  it('sends nothing for a train on time', () => {
    expect(estimatesOf([stop('ahead', '10:00', '10:01', '10:00', '10:01')])).toBeNull();
  });
});
