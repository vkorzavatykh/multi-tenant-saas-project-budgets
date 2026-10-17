import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';

/** A file that isn't in storage. */
export class FileNotFoundError extends Error {}

/**
 * Where uploaded files live (ADR-014): a volume locally, S3 on AWS (M3). Keys are made by the server
 * (`importFileKey`), never taken from an upload, and files are only ever read through the API (TEN-06).
 */
export abstract class FileStorage {
  abstract put(key: string, content: Buffer): Promise<void>;

  /** The file's content as a stream, or FileNotFoundError. */
  abstract read(key: string): Promise<Readable>;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY = new RegExp(`^org/${UUID}/imports/${UUID}\\.csv$`);

/** An import's file, under its organisation's prefix (ADR-014, TEN-06). */
export function importFileKey(organisationId: string, importId: string): string {
  const key = `org/${organisationId}/imports/${importId}.csv`;
  if (!KEY.test(key)) {
    throw new Error('An import file key needs two UUIDs');
  }
  return key;
}

/** Files on a local volume, shared by the API and the worker in Docker Compose. */
export class LocalFileStorage extends FileStorage {
  constructor(private readonly root: string) {
    super();
  }

  async put(key: string, content: Buffer): Promise<void> {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    // Written next to its final name and renamed: a reader sees the whole file or none of it.
    const partial = `${path}.${randomUUID()}.partial`;
    await writeFile(partial, content, { flag: 'wx', mode: 0o600 });
    await rename(partial, path);
  }

  async read(key: string): Promise<Readable> {
    const path = this.path(key);
    try {
      await stat(path);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        throw new FileNotFoundError(key);
      }
      throw error;
    }
    return createReadStream(path);
  }

  /** Only keys of the known shape map to a path, so a key can't reach outside the root. */
  private path(key: string): string {
    if (!KEY.test(key)) {
      throw new Error('Not a storage key');
    }
    return join(this.root, key);
  }
}
