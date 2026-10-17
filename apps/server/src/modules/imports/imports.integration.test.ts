// Uploads (P6-01): the file is checked whole (IMP-08), stored under the organisation's prefix and read
// back only through the API (TEN-06). The import itself runs in the worker (P6-02).
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import type { AuditPageDto } from '../audit/audit.controller.js';
import { LocalFileStorage } from '../storage/file-storage.js';
import { CSV_HEADER } from './csv-file.js';
import type { ImportDto, ImportPageDto } from './imports.dto.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let root: string;
let api: TestApi;
let owner: SignedInUser;
let admin: SignedInUser;
let member: SignedInUser;

const HEADER = CSV_HEADER.join(',');
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');
const ROWS = csv(
  'T-1,2026-09-14,anna@example.test,WEB-01,2.50,Checkout fixes',
  'T-2,2026-09-15,anna@example.test,WEB-01,1.00,Review',
);

function form(content: string | Buffer, name = 'entries.csv', type = 'text/csv', source = 'toggl') {
  const data = new FormData();
  data.append('source', source);
  data.append('file', new Blob([content], { type }), name);
  return data;
}

async function call(user: SignedInUser, method: string, path: string, body?: unknown) {
  const response = await api.request(method, path, { cookie: user.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

async function organisation() {
  const id = await createOrganisation(pool, [
    { userId: owner.id, role: 'owner' },
    { userId: admin.id, role: 'admin' },
    { userId: member.id, role: 'member' },
  ]);
  return { id, imports: `/api/orgs/${id}/imports` };
}

async function storedFiles(organisationId: string): Promise<string[]> {
  try {
    return await readdir(join(root, 'org', organisationId, 'imports'));
  } catch {
    return [];
  }
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'imports-'));
  api = await startApi({ pool, storage: new LocalFileStorage(root) });
  [owner, admin, member] = await Promise.all([
    signedInUser(api, pool, 'Olga'),
    signedInUser(api, pool, 'Adam'),
    signedInUser(api, pool, 'Mira'),
  ]);
});

afterAll(async () => {
  await api.close();
});

describe('uploads', () => {
  it('TEN-06 stores the file under the organisation’s prefix and queues the import', async () => {
    const { id, imports } = await organisation();

    const uploaded = await call(owner, 'POST', imports, form(ROWS, 'september.csv'));
    const created = uploaded.body as ImportDto;

    expect(uploaded.status).toBe(201);
    expect(created).toMatchObject({
      source: 'toggl',
      fileName: 'september.csv',
      fileSize: Buffer.byteLength(ROWS),
      rowCount: 2,
      status: 'queued',
      uploadedBy: { userId: owner.id, name: 'Olga' },
      rowsCreated: null,
      startedAt: null,
    });
    expect(await storedFiles(id)).toEqual([`${created.id}.csv`]);
    expect(await readFile(join(root, 'org', id, 'imports', `${created.id}.csv`), 'utf8')).toBe(
      ROWS,
    );
    expect((await call(member, 'GET', `${imports}/${created.id}`)).body).toEqual(created);
  });

  it('TEN-06 the file comes back only through the API, as an attachment', async () => {
    const { imports } = await organisation();
    const created = (await call(owner, 'POST', imports, form(ROWS, 'Sept "final".csv')))
      .body as ImportDto;

    const response = await api.request('GET', `${imports}/${created.id}/file`, {
      cookie: member.cookie,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="Sept_final_.csv"',
    );
    expect(await response.text()).toBe(ROWS);
    expect(
      (await call(member, 'GET', `${imports}/00000000-0000-4000-8000-000000000000/file`)).status,
    ).toBe(404);
  });

  it('IMP-08 a file over 10 MB is refused before anything is stored', async () => {
    const { id, imports } = await organisation();
    const large = Buffer.concat([Buffer.from(`${HEADER}\n`), Buffer.alloc(10 * 1024 * 1024, 'a')]);

    const refused = await call(owner, 'POST', imports, form(large));

    expect(refused.status).toBe(413);
    expect(((await call(owner, 'GET', imports)).body as ImportPageDto).items).toEqual([]);
    expect(await storedFiles(id)).toEqual([]);
  });

  it('IMP-08 a file over 100,000 rows is refused before anything is stored', async () => {
    const { id, imports } = await organisation();
    const rows = Array.from(
      { length: 100_001 },
      (_, n) => `T-${String(n)},2026-09-14,a@example.test,WEB-01,1,`,
    );

    const refused = await call(owner, 'POST', imports, form(csv(...rows)));

    expect(refused).toMatchObject({
      status: 400,
      body: { message: 'A file has at most 100,000 rows' },
    });
    expect(await storedFiles(id)).toEqual([]);
  });

  it('refuses what isn’t a CSV with a text type, a wrong header, no file and a bad source', async () => {
    const { id, imports } = await organisation();

    expect((await call(owner, 'POST', imports, form(ROWS, 'entries.xlsx'))).status).toBe(415);
    expect(
      (await call(owner, 'POST', imports, form(ROWS, 'entries.csv', 'image/png'))).status,
    ).toBe(415);
    expect(
      (await call(owner, 'POST', imports, form('id,date\nT-1,2026-09-14'))).body,
    ).toMatchObject({ message: `The first row must be the header: ${HEADER}` });
    expect(
      (await call(owner, 'POST', imports, form(ROWS, 'e.csv', 'text/csv', 'Toggl!'))).status,
    ).toBe(400);
    const noFile = new FormData();
    noFile.append('source', 'toggl');
    expect((await call(owner, 'POST', imports, noFile)).status).toBe(400);
    // A JSON body can't carry a file, and the CSRF guard wants JSON or multipart anyway.
    expect((await call(owner, 'POST', imports, { source: 'toggl' })).status).toBe(400);
    expect(await storedFiles(id)).toEqual([]);
  });

  it('ACC-01 members see imports; owners and admins upload', async () => {
    const { imports } = await organisation();

    expect((await call(member, 'POST', imports, form(ROWS))).status).toBe(403);
    expect((await call(admin, 'POST', imports, form(ROWS))).status).toBe(201);
    expect((await call(member, 'GET', imports)).status).toBe(200);
  });

  it('AUD-01 an upload is audited', async () => {
    const { id, imports } = await organisation();
    const created = (
      await call(admin, 'POST', imports, form(ROWS, 'week.csv', 'text/csv', 'harvest'))
    ).body as ImportDto;

    const log = (await call(owner, 'GET', `/api/orgs/${id}/audit-log`)).body as AuditPageDto;

    expect(log.items[0]).toMatchObject({
      actor: { userId: admin.id },
      action: 'import.uploaded',
      entityId: created.id,
      data: { fileName: 'week.csv', source: 'harvest', rowCount: 2 },
    });
  });

  it('lists imports newest first, a page at a time', async () => {
    const { imports } = await organisation();
    const ids: string[] = [];
    for (const name of ['one.csv', 'two.csv', 'three.csv']) {
      ids.push(((await call(owner, 'POST', imports, form(ROWS, name))).body as ImportDto).id);
    }

    const first = (await call(member, 'GET', `${imports}?limit=2`)).body as ImportPageDto;
    const next = (await call(member, 'GET', `${imports}?limit=2&cursor=${first.nextCursor ?? ''}`))
      .body as ImportPageDto;

    expect([...first.items, ...next.items].map((item) => item.id)).toEqual(ids.reverse());
    expect(next.nextCursor).toBeNull();
  });
});
