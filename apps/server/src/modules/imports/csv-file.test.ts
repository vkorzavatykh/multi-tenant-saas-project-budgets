import { describe, expect, it } from 'vitest';
import { checkCsvFile, CSV_HEADER, ImportFileError, MAX_ROWS } from './csv-file.js';

const HEADER = CSV_HEADER.join(',');
const row = (n: number) => `T-${String(n)},2026-09-14,anna@example.test,WEB-01,2.50,Work`;
const file = (...lines: string[]) => Buffer.from(lines.join('\n'));

describe('checkCsvFile', () => {
  it('counts the rows after the header; quoting, a BOM and blank lines are fine', async () => {
    expect(await checkCsvFile(file(HEADER, row(1), row(2)))).toBe(2);
    expect(
      await checkCsvFile(
        Buffer.concat([
          Buffer.from([0xef, 0xbb, 0xbf]),
          file(
            HEADER,
            'T-1,2026-09-14,a@example.test,WEB-01,1,"Fixes, ""quoted"",\nand a new line"',
            '',
          ),
        ]),
      ),
    ).toBe(1);
    expect(await checkCsvFile(file(HEADER))).toBe(0);
  });

  it('IMP-08 at most 100,000 rows', async () => {
    const lines = [HEADER, ...Array.from({ length: MAX_ROWS }, (_, n) => row(n))];

    expect(await checkCsvFile(file(...lines))).toBe(MAX_ROWS);
    await expect(checkCsvFile(file(...lines, row(MAX_ROWS)))).rejects.toThrow(
      'A file has at most 100,000 rows',
    );
    // Two full-size files: seconds, not milliseconds, on a busy machine.
  }, 30_000);

  it('IMP-08 at most 10 MB', async () => {
    await expect(checkCsvFile(Buffer.alloc(10 * 1024 * 1024 + 1, 'a'))).rejects.toThrow(
      'A file is at most 10 MB',
    );
  });

  it('refuses a file without the exact header, that isn’t UTF-8 or isn’t CSV', async () => {
    for (const content of [
      file(''),
      file('id,date,email,project,hours,description', row(1)),
      file(`${HEADER},extra`, row(1)),
      Buffer.from([0x54, 0x2d, 0x31, 0xff, 0xfe]),
      file(HEADER, 'T-1,"unclosed'),
    ]) {
      await expect(checkCsvFile(content)).rejects.toBeInstanceOf(ImportFileError);
    }
  });
});
