import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isValidRate, type RateRecord, resolveRate } from './rate-resolution.js';

const ANNA = 'anna';
const WEB = 'web';
const APP = 'app';

let next = 0;
const rate = (projectId: string | null, effectiveFrom: string, value = '100.00'): RateRecord => ({
  id: `rate-${String(++next)}`,
  personId: ANNA,
  projectId,
  rate: value,
  effectiveFrom,
});

const on = (workDate: string, projectId = WEB) => ({ personId: ANNA, projectId, workDate });

describe('RATE-02 resolving an entry’s rate', () => {
  const defaultFromJanuary = rate(null, '2026-01-01', '80.00');
  const defaultFromJune = rate(null, '2026-06-01', '90.00');
  const webFromMarch = rate(WEB, '2026-03-01', '120.00');
  const rates = [defaultFromJune, webFromMarch, defaultFromJanuary];

  it('RATE-02 the project rate on the entry’s date wins over the default rate', () => {
    expect(resolveRate(rates, on('2026-03-01'))).toBe(webFromMarch);
    expect(resolveRate(rates, on('2026-07-15'))).toBe(webFromMarch);
  });

  it('RATE-02 without a project rate on that date, the default rate on that date applies', () => {
    expect(resolveRate(rates, on('2026-02-28'))).toBe(defaultFromJanuary);
    expect(resolveRate(rates, on('2026-07-15', APP))).toBe(defaultFromJune);
    expect(resolveRate(rates, on('2026-05-31', APP))).toBe(defaultFromJanuary);
  });

  it('RATE-02 with neither, there is no rate', () => {
    expect(resolveRate(rates, on('2025-12-31'))).toBeUndefined();
    expect(
      resolveRate(rates, { personId: 'someone-else', projectId: WEB, workDate: '2026-07-01' }),
    ).toBeUndefined();
  });

  it('RATE-01 a rate is valid from its start date until the next rate in its scope starts', () => {
    expect(resolveRate(rates, on('2026-05-31', APP))).toBe(defaultFromJanuary);
    expect(resolveRate(rates, on('2026-06-01', APP))).toBe(defaultFromJune);
  });
});

// Property-based: rates for a few people and projects on random dates, and entries on random dates.

const PEOPLE = ['anna', 'ben'];
const PROJECTS = ['web', 'app'];
const day = (offset: number) =>
  new Date(Date.UTC(2026, 0, 1) + offset * 86_400_000).toISOString().slice(0, 10);

const rateArbitrary = fc.record({
  personId: fc.constantFrom(...PEOPLE),
  projectId: fc.constantFrom<string | null>(null, ...PROJECTS),
  offset: fc.integer({ min: 0, max: 400 }),
});
// RATE-01: within a scope no two rates share a start date, which the database also enforces.
const ratesArbitrary = fc
  .uniqueArray(rateArbitrary, {
    maxLength: 25,
    selector: (r) => `${r.personId}|${String(r.projectId)}|${String(r.offset)}`,
  })
  .map((list) =>
    list.map((r, index) => ({
      id: `r${String(index)}`,
      personId: r.personId,
      projectId: r.projectId,
      rate: '100.00',
      effectiveFrom: day(r.offset),
    })),
  );
const entryArbitrary = fc.record({
  personId: fc.constantFrom(...PEOPLE),
  projectId: fc.constantFrom(...PROJECTS),
  workDate: fc.integer({ min: -30, max: 430 }).map(day),
});

describe('rate resolution, property-based', () => {
  it('RATE-01 within a scope there are no gaps or overlaps: the latest start on or before the date', () => {
    fc.assert(
      fc.property(ratesArbitrary, entryArbitrary, (rates, entry) => {
        const resolved = resolveRate(rates, entry);
        if (!resolved) {
          return;
        }
        const inScope = rates.filter(
          (r) => r.personId === resolved.personId && r.projectId === resolved.projectId,
        );
        // It started on or before the date, and no other rate of its scope started since.
        expect(resolved.effectiveFrom <= entry.workDate).toBe(true);
        expect(
          inScope.some(
            (r) => r.effectiveFrom > resolved.effectiveFrom && r.effectiveFrom <= entry.workDate,
          ),
        ).toBe(false);
      }),
    );
  });

  it('RATE-02 a project rate wins whenever one applies; otherwise the default; otherwise none', () => {
    fc.assert(
      fc.property(ratesArbitrary, entryArbitrary, (rates, entry) => {
        const started = rates.filter(
          (r) => r.personId === entry.personId && r.effectiveFrom <= entry.workDate,
        );
        const hasProjectRate = started.some((r) => r.projectId === entry.projectId);
        const hasDefaultRate = started.some((r) => r.projectId === null);
        const resolved = resolveRate(rates, entry);

        if (hasProjectRate) {
          expect(resolved?.projectId).toBe(entry.projectId);
        } else if (hasDefaultRate) {
          expect(resolved?.projectId).toBeNull();
        } else {
          expect(resolved).toBeUndefined();
        }
        // Never another person's rate, nor another project's.
        expect(resolved === undefined || resolved.personId === entry.personId).toBe(true);
        expect([null, entry.projectId, undefined]).toContain(resolved?.projectId);
      }),
    );
  });

  it('the order the rates come in doesn’t matter', () => {
    const shuffled = ratesArbitrary.chain((rates) =>
      fc.tuple(
        fc.constant(rates),
        fc.shuffledSubarray(rates, { minLength: rates.length, maxLength: rates.length }),
      ),
    );
    fc.assert(
      fc.property(shuffled, entryArbitrary, ([rates, permutation], entry) => {
        expect(resolveRate(permutation, entry)?.id).toBe(resolveRate(rates, entry)?.id);
      }),
    );
  });
});

describe('RATE-04 rate values', () => {
  it('RATE-04 a rate is positive and has at most 2 decimals', () => {
    for (const valid of ['0.01', '1', '85', '85.5', '85.50', '99999999.99']) {
      expect(isValidRate(valid), valid).toBe(true);
    }
    for (const invalid of ['0', '0.00', '-1', '85.123', '1e2', '85,50', '', ' 85', '100000000']) {
      expect(isValidRate(invalid), invalid).toBe(false);
    }
  });

  it('RATE-04 property: any positive amount in cents up to the column’s size is valid', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9_999_999_999 }), (cents) => {
        const value = `${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, '0')}`;
        expect(isValidRate(value)).toBe(true);
        expect(isValidRate(`${value}1`)).toBe(false);
      }),
    );
  });
});
