import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { decodeEntryCursor, encodeEntryCursor } from './entry-cursor.js';

describe('entry cursor', () => {
  it('stands for the position it was made from', () => {
    const position = { workDate: '2026-02-28', id: '0190a4a5-6c1e-7cc2-9b8e-6f0a1b2c3d4e' };

    expect(decodeEntryCursor(encodeEntryCursor(position))).toEqual(position);
  });

  it('refuses anything that isn’t a cursor', () => {
    const forged = (text: string) => Buffer.from(text).toString('base64url');

    for (const cursor of [
      '',
      'not a cursor',
      forged('2026-02-30/0190a4a5-6c1e-7cc2-9b8e-6f0a1b2c3d4e'),
      forged('2026-02-28/not-a-uuid'),
      forged("2026-02-28/0190a4a5-6c1e-7cc2-9b8e-6f0a1b2c3d4e' or 1=1"),
    ]) {
      expect(() => decodeEntryCursor(cursor), cursor).toThrow(BadRequestException);
    }
  });
});
