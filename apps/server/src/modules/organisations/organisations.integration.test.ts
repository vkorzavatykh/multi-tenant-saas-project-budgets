// Organisations (P3-02): create, list mine, switch, settings; ACC-01 for the settings.
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import type { OrganisationDto } from './organisations.dto.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let api: TestApi;
let owner: SignedInUser;
let admin: SignedInUser;
let member: SignedInUser;
let outsider: SignedInUser;
let team: string;

const newOrganisation = (overrides: Record<string, unknown> = {}) => ({
  name: 'Acme Studio',
  slug: `acme-${randomUUID().slice(0, 8)}`,
  currency: 'EUR',
  timeZone: 'Europe/Warsaw',
  ...overrides,
});

async function call(user: SignedInUser | undefined, method: string, path: string, body?: unknown) {
  const response = await api.request(method, path, { cookie: user?.cookie, body });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  api = await startApi({ pool });
  [owner, admin, member, outsider] = await Promise.all([
    signedInUser(api, pool, 'Owner'),
    signedInUser(api, pool, 'Admin'),
    signedInUser(api, pool, 'Member'),
    signedInUser(api, pool, 'Outsider'),
  ]);
  team = await createOrganisation(
    pool,
    [
      { userId: owner.id, role: 'owner' },
      { userId: admin.id, role: 'admin' },
      { userId: member.id, role: 'member' },
    ],
    'Team',
  );
});

afterAll(async () => {
  await api.close();
});

describe('creating and listing organisations', () => {
  it('creates an organisation; the creator becomes its owner', async () => {
    const input = newOrganisation();
    const created = await call(outsider, 'POST', '/api/orgs', input);
    const id = (created.body as OrganisationDto).id;
    const read = await call(outsider, 'GET', `/api/orgs/${id}`);

    const permissions = [
      'view',
      'requestExplanation',
      'manageCatalog',
      'uploadImports',
      'acknowledgeAlerts',
      'manageMembers',
      'manageOwners',
      'manageBilling',
      'readAuditLog',
      'editSettings',
    ];

    expect(created.status).toBe(201);
    expect(created.body).toEqual({ id, ...input, role: 'owner', permissions });
    expect(read).toEqual({ status: 200, body: { id, ...input, role: 'owner', permissions } });
  });

  it('lists only the organisations the user belongs to, with their role in each', async () => {
    const own = (await call(admin, 'POST', '/api/orgs', newOrganisation({ name: 'Admin’s own' })))
      .body as OrganisationDto;
    const listed = await call(admin, 'GET', '/api/orgs');

    expect(listed.status).toBe(200);
    expect(
      (listed.body as OrganisationDto[])
        .map(({ id, role }) => ({ id, role }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual(
      [
        { id: team, role: 'admin' },
        { id: own.id, role: 'owner' },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
  });

  it('refuses a slug that is taken', async () => {
    const input = newOrganisation();
    await call(owner, 'POST', '/api/orgs', input);
    const again = await call(member, 'POST', '/api/orgs', { ...input, name: 'Copycat' });

    expect(again.status).toBe(409);
  });

  it('validates the input and rejects unknown fields', async () => {
    const invalid = [
      newOrganisation({ currency: 'XYZ' }),
      newOrganisation({ timeZone: 'Mars/Olympus' }),
      newOrganisation({ slug: 'Not A Slug' }),
      newOrganisation({ name: '   ' }),
      newOrganisation({ ownerId: owner.id }),
    ];
    for (const body of invalid) {
      expect((await call(owner, 'POST', '/api/orgs', body)).status).toBe(400);
    }
  });

  it('requires a session', async () => {
    expect((await call(undefined, 'GET', '/api/orgs')).status).toBe(401);
  });
});

describe('switching to an organisation', () => {
  it('a member reads an organisation they belong to, with their role', async () => {
    const read = await call(member, 'GET', `/api/orgs/${team}`);

    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({
      id: team,
      name: 'Team',
      role: 'member',
      // ACC-01: what the UI may offer a member (docs/domain.md §4).
      permissions: ['view', 'requestExplanation'],
    });
  });

  it('TEN-01 anyone else gets 404', async () => {
    expect((await call(outsider, 'GET', `/api/orgs/${team}`)).status).toBe(404);
  });
});

describe('ACC-01 organisation settings', () => {
  it('ACC-01 an owner changes the name, currency and time zone', async () => {
    const changed = await call(owner, 'PATCH', `/api/orgs/${team}`, {
      name: 'Team Renamed',
      currency: 'PLN',
      timeZone: 'UTC',
    });

    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({
      id: team,
      name: 'Team Renamed',
      currency: 'PLN',
      timeZone: 'UTC',
      role: 'owner',
    });
  });

  it('ACC-01 admins and members can’t change the settings; non-members get 404', async () => {
    const attempt = { name: 'Taken over' };

    expect((await call(admin, 'PATCH', `/api/orgs/${team}`, attempt)).status).toBe(403);
    expect((await call(member, 'PATCH', `/api/orgs/${team}`, attempt)).status).toBe(403);
    expect((await call(outsider, 'PATCH', `/api/orgs/${team}`, attempt)).status).toBe(404);
    expect(((await call(owner, 'GET', `/api/orgs/${team}`)).body as OrganisationDto).name).toBe(
      'Team Renamed',
    );
  });

  it('ACC-01 the slug can’t be changed', async () => {
    const response = await call(owner, 'PATCH', `/api/orgs/${team}`, { slug: 'new-slug' });

    expect(response.status).toBe(400);
  });
});
