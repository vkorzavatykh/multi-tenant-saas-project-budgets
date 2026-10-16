// Tenant context (P3-03): TEN-01, TEN-04, the permission check behind ACC-01, and the same-origin check.
// A probe controller stands in for a tenant route and reports what a repository would see.
import { randomUUID } from 'node:crypto';
import { Body, Get, Post } from '@nestjs/common';
import { eq, organisations, sql } from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { DEV_ORIGIN, startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { TenantContext } from './tenant-context.js';
import { RequirePermission, TenantController } from './tenant.decorators.js';

interface ProbeResult {
  organisationId: string;
  role: string;
  pid: number;
  setting: string;
  visible: { id: string; name: string }[];
}

@TenantController('probe')
class ProbeController {
  constructor(private readonly tenant: TenantContext) {}

  @Get()
  @RequirePermission('view')
  async read(): Promise<ProbeResult> {
    const { transaction, organisationId, role } = this.tenant.current;
    const { rows } = await transaction.execute<{ pid: number; setting: string }>(
      sql`select pg_backend_pid() as pid, current_setting('app.organisation_id', true) as setting`,
    );
    // Deliberately unfiltered: RLS decides which rows come back.
    const visible = await transaction
      .select({ id: organisations.id, name: organisations.name })
      .from(organisations);
    return {
      organisationId,
      role,
      pid: rows[0]?.pid ?? 0,
      setting: rows[0]?.setting ?? '',
      visible,
    };
  }

  @Post('rename')
  @RequirePermission('editSettings')
  async rename(@Body() body: { name: string; fail?: boolean }): Promise<{ renamed: true }> {
    const { transaction, organisationId } = this.tenant.current;
    await transaction
      .update(organisations)
      .set({ name: body.name })
      .where(eq(organisations.id, organisationId));
    if (body.fail) {
      throw new Error('failed after writing');
    }
    return { renamed: true };
  }

  @Get('unguarded')
  unguarded(): { reached: true } {
    return { reached: true };
  }
}

// One connection: every request below reuses it, and a request can't use more than one.
const pool = new Pool({ connectionString: inject('databaseUrls').runtime, max: 1 });
let api: TestApi;
let owner: SignedInUser;
let member: SignedInUser;
let organisationA: string;
let organisationB: string;

async function probe(user: SignedInUser, organisationId: string) {
  const response = await api.request('GET', `/api/orgs/${organisationId}/probe`, {
    cookie: user.cookie,
  });
  return { status: response.status, body: (await response.json()) as ProbeResult };
}

beforeAll(async () => {
  api = await startApi({ pool, controllers: [ProbeController] });
  owner = await signedInUser(api, pool, 'Owner');
  member = await signedInUser(api, pool, 'Member');
  organisationA = await createOrganisation(
    pool,
    [
      { userId: owner.id, role: 'owner' },
      { userId: member.id, role: 'member' },
    ],
    'Organisation A',
  );
  organisationB = await createOrganisation(
    pool,
    [{ userId: owner.id, role: 'member' }],
    'Organisation B',
  );
});

afterAll(async () => {
  await api.close();
});

describe('tenant context', () => {
  it('TEN-01 a member gets the organisation from the URL as the tenant context', async () => {
    const { status, body } = await probe(owner, organisationA);

    expect(status).toBe(200);
    expect(body).toMatchObject({
      organisationId: organisationA,
      role: 'owner',
      setting: organisationA,
    });
    expect(body.visible.map((org) => org.id)).toEqual([organisationA]);
  });

  it('TEN-01 a non-member gets 404, exactly as for an organisation that doesn’t exist', async () => {
    const foreign = await probe(member, organisationB);
    const missing = await probe(member, randomUUID());
    const malformed = await probe(member, 'not-an-id');

    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
    expect(missing.status).toBe(404);
    expect(malformed.status).toBe(404);
  });

  it('requires a session', async () => {
    const response = await api.request('GET', `/api/orgs/${organisationA}/probe`);

    expect(response.status).toBe(401);
  });

  it('TEN-04 requests for two tenants on one pooled connection don’t share a context', async () => {
    const first = await probe(owner, organisationA);
    const second = await probe(owner, organisationB);
    const { rows } = await pool.query<{ pid: number; organisation: string; user: string }>(
      `select pg_backend_pid() as pid, current_setting('app.organisation_id', true) as organisation,
              current_setting('app.user_id', true) as "user"`,
    );

    expect(second.body.pid).toBe(first.body.pid);
    expect(second.body).toMatchObject({ organisationId: organisationB, setting: organisationB });
    expect(second.body.visible.map((org) => org.id)).toEqual([organisationB]);
    expect(rows[0]).toEqual({ pid: first.body.pid, organisation: '', user: '' });
  });

  it('runs a request in one transaction: a failure rolls back its writes', async () => {
    const response = await api.request('POST', `/api/orgs/${organisationA}/probe/rename`, {
      cookie: owner.cookie,
      body: { name: 'Never committed', fail: true },
    });

    expect(response.status).toBe(500);
    expect((await probe(owner, organisationA)).body.visible[0]?.name).toBe('Organisation A');
  });
});

describe('permissions', () => {
  it('ACC-01 a role without the permission gets 403; one with it gets through', async () => {
    const denied = await api.request('POST', `/api/orgs/${organisationA}/probe/rename`, {
      cookie: member.cookie,
      body: { name: 'Renamed by a member' },
    });
    const allowed = await api.request('POST', `/api/orgs/${organisationA}/probe/rename`, {
      cookie: owner.cookie,
      body: { name: 'Organisation A' },
    });

    expect(denied.status).toBe(403);
    expect(allowed.status).toBe(201);
  });

  it('a tenant route that declares no permission fails closed', async () => {
    const response = await api.request('GET', `/api/orgs/${organisationA}/probe/unguarded`, {
      cookie: owner.cookie,
    });

    expect(response.status).toBe(500);
  });
});

describe('same-origin check for state changes (CSRF)', () => {
  const rename = (headers: Record<string, string>, body = '{"name":"Organisation A"}') =>
    fetch(`${api.baseUrl}/api/orgs/${organisationA}/probe/rename`, {
      method: 'POST',
      headers: { cookie: owner.cookie, 'content-type': 'application/json', ...headers },
      body,
    });

  it('refuses a request without an Origin or from an untrusted one', async () => {
    expect((await rename({})).status).toBe(403);
    expect((await rename({ origin: 'https://attacker.example' })).status).toBe(403);
  });

  it('refuses a body that isn’t JSON or multipart', async () => {
    const response = await rename(
      { origin: 'http://localhost:3000', 'content-type': 'text/plain' },
      'name=Organisation A',
    );

    expect(response.status).toBe(415);
  });

  it('accepts the trusted dev origin', async () => {
    expect((await rename({ origin: DEV_ORIGIN })).status).toBe(201);
  });
});
