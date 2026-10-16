import { BadRequestException } from '@nestjs/common';
import type { EntryPosition } from './consumption.repository.js';

const POSITION =
  /^(\d{4}-\d{2}-\d{2})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** An opaque cursor for the page after this entry. */
export function encodeCursor(position: EntryPosition): string {
  return Buffer.from(`${position.workDate}/${position.id}`).toString('base64url');
}

/** The position a cursor stands for; anything else is a client error. */
export function decodeCursor(cursor: string): EntryPosition {
  const match = POSITION.exec(Buffer.from(cursor, 'base64url').toString());
  const [, workDate = '', id = ''] = match ?? [];
  if (!match || !isCalendarDate(workDate)) {
    throw new BadRequestException('cursor must be a nextCursor from this list');
  }
  return { workDate, id };
}

function isCalendarDate(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}
