import { describe, expect, it } from 'vitest';
import { checkRow, type ImportReferences } from './import-rows.js';

const references: ImportReferences = {
  projects: new Map([
    ['WEB-01', { id: 'p-web', archived: false }],
    ['OLD-01', { id: 'p-old', archived: true }],
  ]),
  people: new Map([['anna@example.test', 'person-anna']]),
};

const row = (
  overrides: Partial<
    Record<'id' | 'date' | 'email' | 'code' | 'hours' | 'description', string>
  > = {},
) => [
  overrides.id ?? 'T-1',
  overrides.date ?? '2026-09-14',
  overrides.email ?? 'anna@example.test',
  overrides.code ?? 'WEB-01',
  overrides.hours ?? '2.50',
  overrides.description ?? 'Checkout fixes',
];

const codeOf = (fields: string[], seen = new Set<string>()) => {
  const result = checkRow(fields, 2, references, seen);
  return 'error' in result ? result.error.code : 'valid';
};

describe('checkRow', () => {
  it('IMP-04 a valid row, with codes and emails matched regardless of case', () => {
    expect(
      checkRow(row({ code: ' web-01 ', email: 'Anna@Example.TEST' }), 2, references, new Set()),
    ).toEqual({
      row: {
        externalId: 'T-1',
        workDate: '2026-09-14',
        personId: 'person-anna',
        projectId: 'p-web',
        hours: '2.50',
        description: 'Checkout fixes',
      },
    });
  });

  it('IMP-01 a row needs an external ID', () => {
    expect(codeOf(row({ id: '  ' }))).toBe('MISSING_EXTERNAL_ID');
  });

  it('the first occurrence of an external ID wins, even when it was rejected', () => {
    const seen = new Set<string>();

    expect(codeOf(row({ date: 'yesterday' }), seen)).toBe('INVALID_DATE');
    expect(codeOf(row(), seen)).toBe('DUPLICATE_IN_FILE');
    expect(codeOf(row({ id: 'T-2' }), seen)).toBe('valid');
  });

  it('dates are real dates as YYYY-MM-DD', () => {
    for (const date of ['2026-02-30', '14.09.2026', '2026-9-14', '']) {
      expect(codeOf(row({ date })), date).toBe('INVALID_DATE');
    }
  });

  it('hours are above 0, at most 24, with at most 2 decimals', () => {
    for (const hours of ['0', '0.00', '-1', '24.01', '25', '2.505', 'two', '', '1e1']) {
      expect(codeOf(row({ hours })), hours).toBe('INVALID_HOURS');
    }
    for (const hours of ['0.01', '2.5', '24', '24.00', '7']) {
      expect(codeOf(row({ hours })), hours).toBe('valid');
    }
  });

  it('IMP-07 an unknown or archived project, or an unknown person, is rejected', () => {
    expect(codeOf(row({ code: 'NOPE-1' }))).toBe('UNKNOWN_PROJECT');
    expect(codeOf(row({ code: 'OLD-01' }))).toBe('ARCHIVED_PROJECT');
    expect(codeOf(row({ email: 'ghost@example.test' }))).toBe('UNKNOWN_PERSON');
  });

  it('a description is at most 1,000 characters', () => {
    expect(codeOf(row({ description: 'é'.repeat(1000) }))).toBe('valid');
    expect(codeOf(row({ description: 'x'.repeat(1001) }))).toBe('DESCRIPTION_TOO_LONG');
  });

  it('a short row is checked field by field like any other', () => {
    expect(codeOf(['T-9', '2026-09-14'])).toBe('INVALID_HOURS');
  });
});
