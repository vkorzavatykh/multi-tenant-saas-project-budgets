import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { describe, expect, it } from 'vitest';
import { FileNotFoundError, importFileKey, LocalFileStorage } from './file-storage.js';

describe('local file storage', () => {
  it('TEN-06 keeps a file under its organisation’s prefix and reads it back', async () => {
    const root = await mkdtemp(join(tmpdir(), 'storage-'));
    const storage = new LocalFileStorage(root);
    const organisationId = randomUUID();
    const importId = randomUUID();
    const key = importFileKey(organisationId, importId);

    await storage.put(key, Buffer.from('external_id,date\n'));

    expect(key).toBe(`org/${organisationId}/imports/${importId}.csv`);
    expect(await readFile(join(root, key), 'utf8')).toBe('external_id,date\n');
    expect(await text(await storage.read(key))).toBe('external_id,date\n');
    // Nothing is left behind from the write.
    expect(await readdir(join(root, 'org', organisationId, 'imports'))).toEqual([
      `${importId}.csv`,
    ]);
  });

  it('refuses keys it didn’t make, so nothing outside the root is reachable', async () => {
    const storage = new LocalFileStorage(await mkdtemp(join(tmpdir(), 'storage-')));

    for (const key of [
      '../etc/passwd',
      'org/x/imports/y.csv',
      `org/${randomUUID()}/../../secret.csv`,
    ]) {
      await expect(storage.read(key), key).rejects.toThrow('Not a storage key');
      await expect(storage.put(key, Buffer.from('x')), key).rejects.toThrow('Not a storage key');
    }
    expect(() => importFileKey('../x', randomUUID())).toThrow();
  });

  it('a missing file is FileNotFoundError', async () => {
    const storage = new LocalFileStorage(await mkdtemp(join(tmpdir(), 'storage-')));

    await expect(storage.read(importFileKey(randomUUID(), randomUUID()))).rejects.toBeInstanceOf(
      FileNotFoundError,
    );
  });
});
