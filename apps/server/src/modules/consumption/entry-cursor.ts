import { decodeCursor, encodeCursor } from '../../cursor.js';
import type { EntryPosition } from './consumption.repository.js';

/** An opaque cursor for the page of entries after this one. */
export function encodeEntryCursor(position: EntryPosition): string {
  return encodeCursor({ key: position.workDate, id: position.id });
}

export function decodeEntryCursor(cursor: string): EntryPosition {
  const { key, id } = decodeCursor(cursor, isCalendarDate);
  return { workDate: key, id };
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}
