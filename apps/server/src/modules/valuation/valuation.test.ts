import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  consumedPercent,
  roundForDisplay,
  roundPercentForDisplay,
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
