import { randomUUID } from 'node:crypto';
import {
  and,
  clients,
  createDatabase,
  eq,
  lockOrganisation,
  memberships,
  organisations,
  people,
  projects,
  rates,
  recalculateProject,
  setTenantContext,
  timeEntries,
} from '@project-budgets/db';
import type { Pool } from 'pg';
import type { Auth } from '../modules/auth/auth.js';
import {
  DEMO_ORGANISATIONS,
  DEMO_USERS,
  type DemoOrganisation,
  dateFrom,
  demoEntries,
} from './demo-data.js';

export interface SeededOrganisation {
  slug: string;
  id: string;
  /** False when it existed already and was left as it was. */
  created: boolean;
}

const BATCH = 500;

/**
 * Creates the demo data (runbook §3). Users sign up through Better Auth, so their passwords work at
 * sign-in, and are marked verified. Each organisation is then written in one transaction as app_runtime
 * through the RLS policies, like any tenant's data, and its projects are valued with the same SQL as
 * production (P4-03). Running it again creates nothing: an organisation that exists is left alone.
 */
export async function seedDemo(
  pool: Pool,
  auth: Auth,
  options: { password: string; anchor: string },
): Promise<SeededOrganisation[]> {
  const userIds = await ensureUsers(pool, auth, options.password);
  const seeded: SeededOrganisation[] = [];
  for (const organisation of DEMO_ORGANISATIONS) {
    seeded.push(await ensureOrganisation(pool, organisation, userIds, options.anchor));
  }
  return seeded;
}

async function ensureUsers(pool: Pool, auth: Auth, password: string): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const [key, user] of Object.entries(DEMO_USERS)) {
    const existing = await userId(pool, user.email);
    if (existing) {
      ids.set(key, existing);
      continue;
    }
    // The email sender given to Better Auth for seeding sends nothing.
    await auth.api.signUpEmail({ body: { name: user.name, email: user.email, password } });
    const created = await userId(pool, user.email);
    if (!created) {
      throw new Error(`The demo user ${user.email} wasn’t created`);
    }
    ids.set(key, created);
  }
  await pool.query('UPDATE auth.users SET email_verified = true WHERE email = ANY($1)', [
    Object.values(DEMO_USERS).map((user) => user.email),
  ]);
  return ids;
}

async function userId(pool: Pool, email: string): Promise<string | undefined> {
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM auth.users WHERE email = $1', [
    email,
  ]);
  return rows[0]?.id;
}

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Demo data refers to an unknown ${what}`);
  }
  return value;
}

async function ensureOrganisation(
  pool: Pool,
  demo: DemoOrganisation,
  userIds: Map<string, string>,
  anchor: string,
): Promise<SeededOrganisation> {
  const owner = required(
    userIds.get(
      required(
        demo.members.find((m) => m.role === 'owner'),
        'owner',
      ).user,
    ),
    'user',
  );
  return createDatabase(pool).transaction(async (tx) => {
    // As its owner, the organisation is visible if it exists (TEN-01's own-row policy).
    await setTenantContext(tx, { userId: owner });
    const [existing] = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .innerJoin(
        memberships,
        and(eq(memberships.organisationId, organisations.id), eq(memberships.userId, owner)),
      )
      .where(eq(organisations.slug, demo.slug));
    if (existing) {
      return { slug: demo.slug, id: existing.id, created: false };
    }

    const organisationId = randomUUID();
    await setTenantContext(tx, { organisationId });
    await tx.insert(organisations).values({
      id: organisationId,
      name: demo.name,
      slug: demo.slug,
      currency: demo.currency,
      timeZone: demo.timeZone,
    });
    await tx.insert(memberships).values(
      demo.members.map((member) => ({
        organisationId,
        userId: required(userIds.get(member.user), 'user'),
        role: member.role,
      })),
    );

    const clientIds = new Map(demo.clients.map((name) => [name, randomUUID()]));
    await tx
      .insert(clients)
      .values([...clientIds].map(([name, id]) => ({ id, organisationId, name })));
    const projectIds = new Map(demo.projects.map((project) => [project.code, randomUUID()]));
    await tx.insert(projects).values(
      demo.projects.map((project) => ({
        id: required(projectIds.get(project.code), 'project'),
        organisationId,
        clientId: required(clientIds.get(project.client), 'client'),
        code: project.code,
        name: project.name,
        budgetAmount: project.budgetAmount,
        status: project.archived ? ('archived' as const) : ('active' as const),
      })),
    );
    const personIds = new Map(demo.people.map((person) => [person.key, randomUUID()]));
    await tx.insert(people).values(
      demo.people.map((person) => ({
        id: required(personIds.get(person.key), 'person'),
        organisationId,
        email: person.email,
        name: person.name,
      })),
    );
    await tx.insert(rates).values(
      demo.rates.map((rate) => ({
        id: randomUUID(),
        organisationId,
        personId: required(personIds.get(rate.person), 'person'),
        projectId:
          rate.project === undefined ? null : required(projectIds.get(rate.project), 'project'),
        rate: rate.rate,
        effectiveFrom: dateFrom(anchor, rate.fromWeeksAgo),
      })),
    );

    const entries = demoEntries(demo, anchor).map((entry) => ({
      id: randomUUID(),
      organisationId,
      projectId: required(projectIds.get(entry.project), 'project'),
      personId: required(personIds.get(entry.person), 'person'),
      workDate: entry.workDate,
      hours: entry.hours,
      description: entry.description,
      source: 'seed',
      externalId: entry.externalId,
    }));
    for (let start = 0; start < entries.length; start += BATCH) {
      await tx.insert(timeEntries).values(entries.slice(start, start + BATCH));
    }

    // The same valuation as a rate change or an import (ADR-012), so the totals are production's.
    await lockOrganisation(tx, organisationId);
    for (const projectId of projectIds.values()) {
      await recalculateProject(tx, organisationId, projectId);
    }
    return { slug: demo.slug, id: organisationId, created: true };
  });
}
