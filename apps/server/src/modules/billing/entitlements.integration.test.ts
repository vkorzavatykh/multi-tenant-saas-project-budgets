// Plan limits (P7-05): the free plan allows three active projects. The limit is checked under a lock
// when a project is created or reactivated, so concurrent requests can't exceed it (BIL-05); after a
// downgrade nothing is deleted or hidden, and only adding active projects is refused (BIL-06).
import { randomUUID } from 'node:crypto';
import { subscriptions } from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { inOrganisation } from '../../testing/valuation.js';
import type { ClientDto, ProjectDto } from '../catalog/catalog.dto.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let api: TestApi;
let owner: SignedInUser;
let admin: SignedInUser;

async function call(method: string, path: string, body?: unknown, user = owner) {
  const response = await api.request(method, path, { cookie: user.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

async function organisation() {
  const id = await createOrganisation(pool, [
    { userId: owner.id, role: 'owner' },
    { userId: admin.id, role: 'admin' },
  ]);
  const base = `/api/orgs/${id}`;
  const client = (await call('POST', `${base}/clients`, { name: 'Client' })).body as ClientDto;
  let next = 0;
  const create = (user = owner) =>
    call(
      'POST',
      `${base}/projects`,
      { clientId: client.id, code: `P-${String(++next)}`, name: 'Project', budgetAmount: '1000' },
      user,
    );
  return { id, base, create };
}

/** The subscription as the billing worker stores it (P7-04). */
function subscription(organisationId: string, status: string) {
  return inOrganisation(pool, organisationId, (tx) =>
    tx
      .insert(subscriptions)
      .values({
        organisationId,
        stripeCustomerId: `cus_${randomUUID()}`,
        stripeSubscriptionId: `sub_${randomUUID()}`,
        status,
      })
      .onConflictDoUpdate({ target: subscriptions.organisationId, set: { status } }),
  );
}

/**
 * Sends requests so that they really meet: a lock on `subscriptions` holds each one at its plan check
 * until all of them are waiting there, directly or behind one another, and then lets them go together.
 * Sent plainly, the first request would finish before the others arrive.
 */
async function atOnce<T>(requests: (() => Promise<T>)[]): Promise<T[]> {
  const gate = await pool.connect();
  try {
    await gate.query('BEGIN');
    await gate.query('LOCK TABLE app.subscriptions IN ACCESS EXCLUSIVE MODE');
    const { rows } = await gate.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    const gatePid = rows[0]?.pid ?? 0;
    const responses = Promise.all(requests.map((request) => request()));
    for (let attempt = 0; attempt < 200; attempt++) {
      const { rows: waiting } = await pool.query<{ pid: number; blockers: number[] }>(
        "SELECT pid, pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE wait_event_type = 'Lock'",
      );
      const behindGate = new Set([gatePid]);
      for (let grown = true; grown;) {
        grown = false;
        for (const { pid, blockers } of waiting) {
          if (!behindGate.has(pid) && blockers.some((blocker) => behindGate.has(blocker))) {
            behindGate.add(pid);
            grown = true;
          }
        }
      }
      if (behindGate.size - 1 >= requests.length) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await gate.query('COMMIT');
    return await responses;
  } finally {
    gate.release();
  }
}

const activeCodes = async (base: string) =>
  ((await call('GET', `${base}/projects?status=active`)).body as ProjectDto[])
    .map((project) => project.code)
    .sort();

beforeAll(async () => {
  api = await startApi({ pool });
  owner = await signedInUser(api, pool, 'Olga');
  admin = await signedInUser(api, pool, 'Adam');
});

afterAll(async () => {
  await api.close();
});

describe('plan limits', () => {
  it('the free plan allows three active projects; archived ones don’t count', async () => {
    const org = await organisation();
    for (let n = 0; n < 3; n++) {
      expect((await org.create()).status).toBe(201);
    }

    const fourth = await org.create(admin);
    expect(fourth.status).toBe(409);
    expect((fourth.body as { message: string }).message).toBe(
      'The free plan allows 3 active projects, and the organisation has 3. Archive a project or upgrade to Pro first.',
    );
    expect((await call('GET', `${org.base}/billing`)).body).toMatchObject({
      plan: 'free',
      activeProjects: 3,
      projectLimit: 3,
    });

    const [first] = (await call('GET', `${org.base}/projects`)).body as ProjectDto[];
    await call('POST', `${org.base}/projects/${first?.id ?? ''}/archive`);
    expect((await org.create()).status).toBe(201);
    // The archived one can't come back while the three places are taken.
    expect((await call('POST', `${org.base}/projects/${first?.id ?? ''}/reactivate`)).status).toBe(
      409,
    );
  });

  it('BIL-05 of five projects created at once for the last free place, one is created', async () => {
    const org = await organisation();
    await org.create();
    await org.create();

    const responses = await atOnce(Array.from({ length: 5 }, () => () => org.create()));

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await activeCodes(org.base)).toHaveLength(3);
  });

  it('BIL-05 of three archived projects reactivated at once for the last free place, one comes back', async () => {
    const org = await organisation();
    const archived: string[] = [];
    for (let n = 0; n < 5; n++) {
      const project = (await org.create()).body as ProjectDto | undefined;
      if (n >= 2 && project) {
        // Archived as soon as created, so the free plan's three places are never all taken.
        await call('POST', `${org.base}/projects/${project.id}/archive`);
        archived.push(project.id);
      }
    }
    expect(await activeCodes(org.base)).toHaveLength(2);

    const responses = await atOnce(
      archived.map((id) => () => call('POST', `${org.base}/projects/${id}/reactivate`)),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409, 409]);
    expect(await activeCodes(org.base)).toHaveLength(3);
  });

  it('BIL-06 after a downgrade nothing is lost, and only adding active projects is refused until within the limit', async () => {
    const org = await organisation();
    await subscription(org.id, 'active');
    for (let n = 0; n < 5; n++) {
      expect((await org.create()).status).toBe(201);
    }
    expect((await call('GET', `${org.base}/billing`)).body).toMatchObject({
      plan: 'pro',
      activeProjects: 5,
      projectLimit: null,
    });
    // An overdue payment keeps Pro while Stripe retries (BIL-01).
    await subscription(org.id, 'past_due');
    expect((await org.create()).status).toBe(201);

    await subscription(org.id, 'canceled');

    // Everything is still there and still works…
    const projects = (await call('GET', `${org.base}/projects`)).body as ProjectDto[];
    expect(projects).toHaveLength(6);
    const [first, second, third, fourth] = projects;
    expect((await call('GET', `${org.base}/projects/${first?.id ?? ''}`)).status).toBe(200);
    expect(
      (
        await call('PATCH', `${org.base}/projects/${first?.id ?? ''}`, {
          budgetAmount: '2000',
        })
      ).status,
    ).toBe(200);
    expect((await call('GET', `${org.base}/dashboard`)).status).toBe(200);
    // …except adding an active project.
    expect((await org.create()).status).toBe(409);
    expect((await call('GET', `${org.base}/billing`)).body).toMatchObject({
      plan: 'free',
      activeProjects: 6,
      projectLimit: 3,
    });

    // Archiving brings the organisation within the limit, one place at a time.
    for (const project of [first, second, third]) {
      expect((await call('POST', `${org.base}/projects/${project?.id ?? ''}/archive`)).status).toBe(
        200,
      );
    }
    expect((await org.create()).status).toBe(409);
    await call('POST', `${org.base}/projects/${fourth?.id ?? ''}/archive`);
    expect((await call('POST', `${org.base}/projects/${first?.id ?? ''}/reactivate`)).status).toBe(
      200,
    );
    expect((await org.create()).status).toBe(409);

    // Upgrading again lifts the limit.
    await subscription(org.id, 'active');
    expect((await org.create()).status).toBe(201);
  });
});
