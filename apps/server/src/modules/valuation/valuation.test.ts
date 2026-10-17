import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import Big from 'big.js';
import {
  alertChanges,
  burnRatePerWeek,
  crossedThresholds,
  burnRateWindowStart,
  consumedPercent,
  roundForDisplay,
  roundPercentForDisplay,
  runwayWeeks,
  todayIn,
  totalsOf,
  valueEntry,
} from './valuation.js';

// An exact oracle with integers: hours and rates in hundredths, amounts in ten-thousandths.
const fromHundredths = (n: bigint) => `${String(n / 100n)}.${String(n % 100n).padStart(2, '0')}`;
const fromTenThousandths = (n: bigint) =>
  `${String(n / 10_000n)}.${String(n % 10_000n).padStart(4, '0')}`;
const toTenThousandths = (amount: string): bigint => {
  const [whole = '0', fraction = ''] = amount.split('.');
  return BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0'));
};

const hoursArbitrary = fc.integer({ min: 1, max: 2400 }).map(BigInt); // 0.01 … 24.00
const rateArbitrary = fc.bigInt({ min: 1n, max: 9_999_999_999n }); // 0.01 … 99,999,999.99

describe('CALC-01 valuing an entry', () => {
  it('CALC-01 hours × rate is exact with 4 decimals', () => {
    expect(valueEntry('2.50', '85.00')).toBe('212.5000');
    expect(valueEntry('0.33', '99.99')).toBe('32.9967');
    expect(valueEntry('7.25', '0.01')).toBe('0.0725');
    expect(valueEntry('24.00', '99999999.99')).toBe('2399999999.7600');
  });

  it('CALC-01 property: the product equals exact integer arithmetic, with no float drift', () => {
    fc.assert(
      fc.property(hoursArbitrary, rateArbitrary, (hours, rate) => {
        expect(valueEntry(fromHundredths(hours), fromHundredths(rate))).toBe(
          fromTenThousandths(hours * rate),
        );
      }),
    );
  });

  it('CALC-01 rounds half up to 2 decimals, only for display', () => {
    expect(roundForDisplay('212.5050')).toBe('212.51');
    expect(roundForDisplay('212.5049')).toBe('212.50');
    expect(roundForDisplay('0.0050')).toBe('0.01');
    expect(roundForDisplay('0.0049')).toBe('0.00');
  });

  it('CALC-01 property: display rounding is half up from the exact amount', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 16n }), (tenThousandths) => {
        const hundredths = tenThousandths / 100n + (tenThousandths % 100n >= 50n ? 1n : 0n);
        expect(roundForDisplay(fromTenThousandths(tenThousandths))).toBe(
          fromHundredths(hundredths),
        );
      }),
    );
  });
});

describe('totals', () => {
  it('CALC-02 an unvalued entry counts in hours but not in money, and is never valued at zero', () => {
    const totals = totalsOf([
      { hours: '2.00', valuedAmount: '170.0000' },
      { hours: '1.50', valuedAmount: null },
    ]);

    expect(totals).toEqual({
      consumedAmount: '170.0000',
      consumedHours: '3.50',
      unvaluedHours: '1.50',
    });
  });

  it('CALC-03 consumed budget is the sum of the valued amounts; consumed % is that over the budget', () => {
    const totals = totalsOf([
      { hours: '10.00', valuedAmount: '850.0000' },
      { hours: '5.00', valuedAmount: '400.0000' },
    ]);

    expect(totals.consumedAmount).toBe('1250.0000');
    expect(consumedPercent(totals.consumedAmount, '5000.00').toString()).toBe('25');
    expect(roundPercentForDisplay(consumedPercent('1250.0000', '3000.00'))).toBe('42');
    expect(roundPercentForDisplay(consumedPercent('0.0000', '3000.00'))).toBe('0');
  });

  const entriesArbitrary = fc.array(
    fc.record({
      hours: hoursArbitrary,
      rate: fc.option(rateArbitrary, { nil: null }),
    }),
    { maxLength: 60 },
  );

  it('CALC-06 property: the same entries give the same totals in any order', () => {
    const shuffled = entriesArbitrary.chain((entries) =>
      fc.tuple(
        fc.constant(entries),
        fc.shuffledSubarray(entries, { minLength: entries.length, maxLength: entries.length }),
      ),
    );
    const asEntries = (list: { hours: bigint; rate: bigint | null }[]) =>
      list.map(({ hours, rate }) => ({
        hours: fromHundredths(hours),
        valuedAmount:
          rate === null ? null : valueEntry(fromHundredths(hours), fromHundredths(rate)),
      }));

    fc.assert(
      fc.property(shuffled, ([entries, permutation]) => {
        expect(totalsOf(asEntries(permutation))).toEqual(totalsOf(asEntries(entries)));
      }),
    );
  });

  it('CALC-06 property: the totals equal exact integer sums', () => {
    fc.assert(
      fc.property(entriesArbitrary, (entries) => {
        const totals = totalsOf(
          entries.map(({ hours, rate }) => ({
            hours: fromHundredths(hours),
            valuedAmount:
              rate === null ? null : valueEntry(fromHundredths(hours), fromHundredths(rate)),
          })),
        );
        const consumed = entries.reduce((sum, { hours, rate }) => sum + hours * (rate ?? 0n), 0n);
        const hours = entries.reduce((sum, entry) => sum + entry.hours, 0n);
        const unvalued = entries
          .filter((entry) => entry.rate === null)
          .reduce((sum, entry) => sum + entry.hours, 0n);

        expect(toTenThousandths(totals.consumedAmount)).toBe(consumed);
        expect(totals.consumedHours).toBe(fromHundredths(hours));
        expect(totals.unvaluedHours).toBe(fromHundredths(unvalued));
      }),
    );
  });
});

describe('CALC-04 burn rate and runway', () => {
  it('CALC-04 "today" is the date in the organisation’s time zone', () => {
    const lateEvening = new Date('2026-03-01T23:30:00Z');

    expect(todayIn('UTC', lateEvening)).toBe('2026-03-01');
    expect(todayIn('Europe/Warsaw', lateEvening)).toBe('2026-03-02');
    expect(todayIn('America/Los_Angeles', new Date('2026-03-02T07:59:00Z'))).toBe('2026-03-01');
    expect(todayIn('Pacific/Kiritimati', new Date('2026-12-31T10:00:00Z'))).toBe('2027-01-01');
    // The night Warsaw moves to summer time (02:00 → 03:00 on 29 March 2026).
    expect(todayIn('Europe/Warsaw', new Date('2026-03-28T22:59:00Z'))).toBe('2026-03-28');
    expect(todayIn('Europe/Warsaw', new Date('2026-03-28T23:00:00Z'))).toBe('2026-03-29');
  });

  it('CALC-04 the window is the last 28 days, today included', () => {
    expect(burnRateWindowStart('2026-03-28')).toBe('2026-03-01');
    expect(burnRateWindowStart('2026-03-10')).toBe('2026-02-11');
    expect(burnRateWindowStart('2028-03-10')).toBe('2028-02-12'); // 29 days in February 2028
    expect(burnRateWindowStart('2026-01-05')).toBe('2025-12-09');
  });

  it('CALC-04 property: the window always spans exactly 28 calendar days', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2000-01-01'), max: new Date('2100-12-31'), noInvalidDate: true }),
        (date) => {
          const today = date.toISOString().slice(0, 10);
          const start = burnRateWindowStart(today);
          const days = (Date.parse(today) - Date.parse(start)) / 86_400_000 + 1;

          expect(days).toBe(28);
        },
      ),
    );
  });

  it('CALC-04 burn rate is the window’s consumption ÷ 4, per week', () => {
    expect(burnRatePerWeek('1000.0000').toString()).toBe('250');
    expect(roundForDisplay(burnRatePerWeek('1234.5678'))).toBe('308.64');
    expect(burnRatePerWeek('0').toString()).toBe('0');
  });

  it('CALC-04 runway is remaining budget ÷ burn rate, only when both are greater than zero', () => {
    expect(runwayWeeks('10000.00', '2500.0000', new Big('250'))?.toString()).toBe('30');
    expect(roundForDisplay(runwayWeeks('10000.00', '0.0000', new Big('3000')) ?? '')).toBe('3.33');
    expect(runwayWeeks('10000.00', '10000.0000', new Big('250'))).toBeNull();
    expect(runwayWeeks('10000.00', '12000.0000', new Big('250'))).toBeNull();
    expect(runwayWeeks('10000.00', '2500.0000', new Big('0'))).toBeNull();
  });

  it('CALC-04 property: displayed runway is the exact quotient rounded half up', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 16n }), // remaining, in ten-thousandths
        fc.bigInt({ min: 1n, max: 10n ** 18n }), // window consumption, in ten-thousandths
        (remaining, window) => {
          // remaining ÷ (window ÷ 4) in hundredths, rounded half up, with integers only.
          const numerator = remaining * 4n * 100n;
          const hundredths = (2n * numerator + window) / (2n * window);
          const runway = runwayWeeks(
            fromTenThousandths(remaining),
            '0',
            burnRatePerWeek(fromTenThousandths(window)),
          );

          expect(runway && roundForDisplay(runway)).toBe(fromHundredths(hundredths));
        },
      ),
    );
  });
});

describe('alerts', () => {
  it('ALR-01 a threshold counts once the consumption reaches it exactly', () => {
    expect(crossedThresholds('7499.9999', '10000.00')).toEqual([]);
    expect(crossedThresholds('7500.0000', '10000.00')).toEqual([75]);
    expect(crossedThresholds('9000.0000', '10000.00')).toEqual([75, 90]);
    expect(crossedThresholds('12000.0000', '10000.00')).toEqual([75, 90, 100]);
    // A third of a budget that can't be split evenly: exact, so no rounding decides it.
    expect(crossedThresholds('75.0000', '100.00')).toEqual([75]);
    expect(crossedThresholds('74.9999', '100.00')).toEqual([]);
  });

  it('ALR-01 ALR-02 raises what is newly crossed and resolves what no longer is', () => {
    expect(alertChanges([75, 90], [])).toEqual({ raise: [75, 90], resolve: [] });
    expect(alertChanges([75], [75, 90, 100])).toEqual({ raise: [], resolve: [90, 100] });
    expect(alertChanges([75, 90], [75])).toEqual({ raise: [90], resolve: [] });
    expect(alertChanges([], [75])).toEqual({ raise: [], resolve: [75] });
  });

  it('ALR-01 property: the thresholds reached are exactly those integer arithmetic gives', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.bigInt({ min: 1n, max: 10n ** 10n }),
        (consumedTenThousandths, budgetHundredths) => {
          const crossed = crossedThresholds(
            fromTenThousandths(consumedTenThousandths),
            fromHundredths(budgetHundredths),
          );
          // consumed / 10^4 × 100 ≥ budget / 10^2 × t, multiplied out by 10^4.
          const expected = [75, 90, 100].filter(
            (t) => consumedTenThousandths * 100n >= budgetHundredths * BigInt(t) * 100n,
          );

          expect(crossed).toEqual(expected);
        },
      ),
    );
  });
});
