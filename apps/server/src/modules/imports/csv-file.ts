import { parse, type Options } from 'csv-parse';

/** The header row, exactly (docs/domain.md §6). */
export const CSV_HEADER = [
  'external_id',
  'date',
  'person_email',
  'project_code',
  'hours',
  'description',
] as const;

/** IMP-08: a file is at most 10 MB and 100,000 rows. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_ROWS = 100_000;

/**
 * How a file is parsed, at upload and by the import: RFC 4180 quoting, a UTF-8 byte order mark ignored,
 * blank lines skipped. A row with too few or too many fields isn't a parse error: its fields are checked
 * one by one like any other row's (IMP-04).
 */
export const CSV_OPTIONS: Options = {
  bom: true,
  relax_column_count: true,
  skip_empty_lines: true,
};

/** A file that can't be imported at all; the message is for the uploader. */
export class ImportFileError extends Error {}

/**
 * Checks a whole file before it's stored or queued: UTF-8 text, valid CSV, the header row exactly as in
 * domain §6, and at most 100,000 rows (IMP-08). Returns the number of rows after the header. The rows'
 * content is validated by the import, row by row (IMP-04).
 */
export async function checkCsvFile(content: Buffer): Promise<number> {
  if (content.length > MAX_FILE_BYTES) {
    throw new ImportFileError('A file is at most 10 MB');
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new ImportFileError('The file isn’t UTF-8 text');
  }
  let records = 0;
  try {
    for await (const record of parse(content, CSV_OPTIONS) as AsyncIterable<string[]>) {
      if (records === 0 && !isHeader(record)) {
        throw new ImportFileError(`The first row must be the header: ${CSV_HEADER.join(',')}`);
      }
      records += 1;
      if (records - 1 > MAX_ROWS) {
        throw new ImportFileError('A file has at most 100,000 rows');
      }
    }
  } catch (error) {
    if (error instanceof ImportFileError) {
      throw error;
    }
    throw new ImportFileError(
      `The file isn’t valid CSV: ${error instanceof Error ? error.message : 'unreadable'}`,
    );
  }
  if (records === 0) {
    throw new ImportFileError(`The first row must be the header: ${CSV_HEADER.join(',')}`);
  }
  return records - 1;
}

export function isHeader(record: readonly string[]): boolean {
  return (
    record.length === CSV_HEADER.length &&
    CSV_HEADER.every((column, index) => record[index] === column)
  );
}
