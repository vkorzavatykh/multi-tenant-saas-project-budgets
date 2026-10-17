import { describe, expect, it } from 'vitest';
import { continuousWeeks } from './weeks';

describe('continuousWeeks', () => {
  it('fills the weeks without entries with zero, from the first week to the last', () => {
    expect(
      continuousWeeks([
        { weekStart: '2026-02-23', consumedAmount: '1000.00', hours: '10.00' },
        { weekStart: '2026-03-16', consumedAmount: '200.00', hours: '2.00' },
      ]),
    ).toEqual([
      { weekStart: '2026-02-23', consumedAmount: '1000.00', hours: '10.00' },
      { weekStart: '2026-03-02', consumedAmount: '0.00', hours: '0.00' },
      { weekStart: '2026-03-09', consumedAmount: '0.00', hours: '0.00' },
      { weekStart: '2026-03-16', consumedAmount: '200.00', hours: '2.00' },
    ]);
  });

  it('crosses a year end; no entries means no weeks', () => {
    const weeks = continuousWeeks([
      { weekStart: '2026-12-21', consumedAmount: '1.00', hours: '1.00' },
      { weekStart: '2027-01-04', consumedAmount: '1.00', hours: '1.00' },
    ]);

    expect(weeks.map((week) => week.weekStart)).toEqual(['2026-12-21', '2026-12-28', '2027-01-04']);
    expect(continuousWeeks([])).toEqual([]);
  });
});
