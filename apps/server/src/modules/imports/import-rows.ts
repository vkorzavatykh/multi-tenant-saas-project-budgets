// One row of an import, checked against domain §6. Pure: the import passes in what it looked up.

export type RowErrorCode =
  | 'MISSING_EXTERNAL_ID'
  | 'DUPLICATE_IN_FILE'
  | 'INVALID_DATE'
  | 'INVALID_HOURS'
  | 'UNKNOWN_PROJECT'
  | 'ARCHIVED_PROJECT'
  | 'UNKNOWN_PERSON'
  | 'DESCRIPTION_TOO_LONG';

export interface RowError {
  /** As in a spreadsheet: 2 is the first row after the header. */
  rowNumber: number;
  code: RowErrorCode;
  message: string;
  externalId: string;
}

export interface ValidRow {
  externalId: string;
  workDate: string;
  personId: string;
  projectId: string;
  hours: string;
  description: string;
}

/** The organisation's projects by code and people by email, looked up once per import. */
export interface ImportReferences {
  projects: ReadonlyMap<string, { id: string; archived: boolean }>;
  people: ReadonlyMap<string, string>;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// More than 0 and at most 24, with at most 2 decimals; numeric(5,2) holds it exactly (CALC-01).
const HOURS = /^\d{1,2}(\.\d{1,2})?$/;
const MAX_DESCRIPTION = 1000;

function isCalendarDate(value: string): boolean {
  if (!DATE.test(value)) {
    return false;
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

function isHours(value: string): boolean {
  if (!HOURS.test(value)) {
    return false;
  }
  const hours = Number(value);
  return hours > 0 && hours <= 24;
}

/**
 * Checks one row in the order of domain §6 and reports the first problem. `seen` holds the external IDs
 * of the rows before it: the first occurrence wins, even when it was itself rejected. Imports never
 * create projects or people (IMP-07); codes and emails match regardless of case, as they're stored in
 * upper and lower case.
 */
export function checkRow(
  fields: readonly string[],
  rowNumber: number,
  references: ImportReferences,
  seen: Set<string>,
): { row: ValidRow } | { error: RowError } {
  const [rawExternalId = '', date = '', email = '', code = '', hours = '', description = ''] =
    fields;
  const externalId = rawExternalId.trim();
  const reject = (errorCode: RowErrorCode, message: string) => ({
    error: { rowNumber, code: errorCode, message, externalId: externalId.slice(0, 200) },
  });

  if (externalId === '') {
    return reject('MISSING_EXTERNAL_ID', 'external_id is empty');
  }
  if (seen.has(externalId)) {
    return reject('DUPLICATE_IN_FILE', `${externalId} appears earlier in the file; the first wins`);
  }
  seen.add(externalId);
  if (!isCalendarDate(date.trim())) {
    return reject('INVALID_DATE', `date "${date}" isn't a date as YYYY-MM-DD`);
  }
  if (!isHours(hours.trim())) {
    return reject(
      'INVALID_HOURS',
      `hours "${hours}" isn't a number above 0 and up to 24 with at most 2 decimals`,
    );
  }
  const project = references.projects.get(code.trim().toUpperCase());
  if (!project) {
    return reject('UNKNOWN_PROJECT', `No project with the code "${code}"`);
  }
  if (project.archived) {
    return reject('ARCHIVED_PROJECT', `The project ${code.trim().toUpperCase()} is archived`);
  }
  const personId = references.people.get(email.trim().toLowerCase());
  if (!personId) {
    return reject('UNKNOWN_PERSON', `No person with the email "${email}"`);
  }
  // Characters, not UTF-16 units: an accented letter or an emoji counts once.
  if (Array.from(description).length > MAX_DESCRIPTION) {
    return reject('DESCRIPTION_TOO_LONG', 'description is longer than 1,000 characters');
  }
  return {
    row: {
      externalId,
      workDate: date.trim(),
      personId,
      projectId: project.id,
      hours: hours.trim(),
      description,
    },
  };
}
