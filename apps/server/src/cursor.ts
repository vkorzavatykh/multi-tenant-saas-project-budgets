import { BadRequestException } from '@nestjs/common';

/**
 * Where a page ends in a list ordered by a key and then the ID, both descending (keyset pagination).
 * Sharing a key, such as a work date or a timestamp written in one transaction, can't make a row appear
 * twice or not at all, because the ID breaks the tie.
 */
export interface Position {
  key: string;
  id: string;
}

const POSITION = /^(.+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** An opaque cursor for the page after this row. */
export function encodeCursor(position: Position): string {
  return Buffer.from(`${position.key}/${position.id}`).toString('base64url');
}

/** The position a cursor stands for; anything else, or a key that isn't valid, is a client error. */
export function decodeCursor(cursor: string, isKey: (key: string) => boolean): Position {
  const match = POSITION.exec(Buffer.from(cursor, 'base64url').toString());
  const [, key = '', id = ''] = match ?? [];
  if (!match || !isKey(key)) {
    throw new BadRequestException('cursor must be a nextCursor from this list');
  }
  return { key, id };
}
