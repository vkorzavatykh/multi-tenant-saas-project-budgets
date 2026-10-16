import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { createDatabase, type Transaction } from './database.js';
import {
  clients,
  memberships,
  organisations,
  people,
  projects,
  rates,
  users,
} from './schema/index.js';
import { setTenantContext } from './tenant-transaction.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
const db = createDatabase(pool);
const organisationId = randomUUID();
const personId = randomUUID();
const projectId = randomUUID();

function asTenant<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await setTenantContext(tx, { organisationId });
    return work(tx);
  });
}

/** Whether inserting these rates fails on the scope-and-date constraint. */
async function rejected(values: (typeof rates.$inferInsert)[]): Promise<boolean> {
  try {
    await asTenant((tx) => tx.insert(rates).values(values));
    return false;
  } catch (error) {
    return (
      (error as { cause?: { constraint?: string } }).cause?.constraint ===
      'rates_scope_effective_from_unique'
    );
  }
}

const rate = (projectOf: string | null, effectiveFrom: string) => ({
  id: randomUUID(),
  organisationId,
  personId,
  projectId: projectOf,
  rate: '100.00',
  effectiveFrom,
});

beforeAll(async () => {
  const userId = randomUUID();
  await db.insert(users).values({ id: userId, name: 'Owner', email: `${userId}@example.test` });
  await asTenant(async (tx) => {
    await tx.insert(organisations).values({
      id: organisationId,
      name: 'Rates',
      slug: organisationId,
      currency: 'EUR',
      timeZone: 'UTC',
    });
    await tx.insert(memberships).values({ organisationId, userId, role: 'owner' });
    const clientId = randomUUID();
    await tx.insert(clients).values({ id: clientId, organisationId, name: 'Client' });
    await tx.insert(projects).values({
      id: projectId,
      organisationId,
      clientId,
      code: 'RATES',
      name: 'Rates',
      budgetAmount: '1000',
    });
    await tx
      .insert(people)
      .values({ id: personId, organisationId, email: 'p@example.test', name: 'P' });
  });
});

afterAll(async () => {
  await pool.end();
});

it('RATE-01 the database rejects two rates in one scope with the same start date', async () => {
  expect(await rejected([rate(null, '2026-01-01'), rate(null, '2026-01-01')])).toBe(true);
  expect(await rejected([rate(projectId, '2026-01-01'), rate(projectId, '2026-01-01')])).toBe(true);
  // The same date in the other scope, or another date in the same scope, is fine.
  expect(await rejected([rate(null, '2026-02-01'), rate(projectId, '2026-02-01')])).toBe(false);
  expect(await rejected([rate(null, '2026-03-01'), rate(null, '2026-03-02')])).toBe(false);
});
