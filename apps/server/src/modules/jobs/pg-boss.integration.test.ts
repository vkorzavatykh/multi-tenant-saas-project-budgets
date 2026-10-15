// Spike P2-07, claim 3: pg-boss with the tenant model (ADR-004, ADR-007). Findings in docs/spike.md.
import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  eq,
  memberships,
  organisations,
  setTenantContext,
  sql,
  users,
} from '@project-budgets/db';
import { Client, Pool } from 'pg';
import { fromDrizzle, getConstructionPlans, PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

const { owner, runtime } = inject('databaseUrls');
const pool = new Pool({ connectionString: runtime });
const db = createDatabase(pool);

const organisationA = randomUUID();
const organisationB = randomUUID();

// The worker's runtime settings: pg-boss changes no schema, since app_runtime owns nothing.
const boss = new PgBoss({
  connectionString: runtime,
  schema: 'pgboss',
  migrate: false,
  createSchema: false,
  reindex: false,
  schedule: false,
});
const bossErrors: Error[] = [];
boss.on('error', (error) => bossErrors.push(error));

async function asOwner(statements: string): Promise<void> {
  const client = new Client({ connectionString: owner });
  await client.connect();
  try {
    await client.query(statements);
  } finally {
    await client.end();
  }
}

/** pg-boss's relations and their owners, to show the runtime adds or takes over none. */
async function pgbossRelations(): Promise<string[]> {
  const { rows } = await pool.query<{ relation: string }>(
    `SELECT c.relname || ':' || pg_get_userbyid(c.relowner) AS relation
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'pgboss' ORDER BY 1`,
  );
  return rows.map((row) => row.relation);
}

async function waitForState(queue: string, id: string, states: string[]): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const [job] = await boss.findJobs(queue, { id });
    if (job && states.includes(job.state)) {
      return job.state;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`job ${id} never reached ${states.join(' or ')}`);
}

async function organisationName(id: string): Promise<string | undefined> {
  return db.transaction(async (tx) => {
    await setTenantContext(tx, { organisationId: id });
    const [row] = await tx.select().from(organisations).where(eq(organisations.id, id));
    return row?.name;
  });
}

let relationsBefore: string[];

beforeAll(async () => {
  // What a migration will hold (P6-02): pg-boss's construction plan, applied by app_owner, plus
  // data-only grants for app_runtime.
  await asOwner(getConstructionPlans('pgboss', { createSchema: false }));
  await asOwner(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO app_runtime;
                 GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO app_runtime;`);
  relationsBefore = await pgbossRelations();

  const userId = randomUUID();
  await db.insert(users).values({ id: userId, name: 'Owner', email: `${userId}@example.test` });
  for (const id of [organisationA, organisationB]) {
    await db.transaction(async (tx) => {
      await setTenantContext(tx, { organisationId: id });
      await tx.insert(organisations).values({
        id,
        name: 'Original',
        slug: id,
        currency: 'EUR',
        timeZone: 'UTC',
      });
      await tx.insert(memberships).values({ organisationId: id, userId, role: 'owner' });
    });
  }

  await boss.start();
});

afterAll(async () => {
  await boss.stop({ graceful: false });
  await pool.end();
});

describe('pg-boss as app_runtime', () => {
  it('runs with its tables installed by app_owner and changes no schema', async () => {
    const queue = 'spike.schema';
    await boss.createQueue(queue);
    const id = await boss.send(queue, { organisationId: organisationA });
    const [job] = await boss.fetch(queue);
    await boss.complete(queue, job?.id ?? '');
    await boss.supervise();

    expect(id).toBe(job?.id);
    expect(await pgbossRelations()).toEqual(relationsBefore);
    expect(relationsBefore.every((relation) => relation.endsWith(':app_owner'))).toBe(true);
    expect(bossErrors).toEqual([]);
  });

  it('drops a job enqueued in a transaction that rolls back, and keeps one that commits', async () => {
    const queue = 'spike.enqueue';
    await boss.createQueue(queue);

    const failed = db.transaction(async (tx) => {
      await setTenantContext(tx, { organisationId: organisationA });
      await tx.update(organisations).set({ name: 'Rolled back' });
      await boss.send(queue, { organisationId: organisationA }, { db: fromDrizzle(tx, sql) });
      throw new Error('the change failed');
    });
    await expect(failed).rejects.toThrow('the change failed');
    expect(await boss.fetch(queue)).toEqual([]);
    expect(await organisationName(organisationA)).toBe('Original');

    await db.transaction(async (tx) => {
      await setTenantContext(tx, { organisationId: organisationA });
      await boss.send(queue, { organisationId: organisationA }, { db: fromDrizzle(tx, sql) });
    });
    expect(await boss.fetch(queue)).toHaveLength(1);
  });

  it('TEN-05 runs a job under its tenant context, and its completion commits with its writes', async () => {
    interface Rename {
      organisationId: string;
      targetId: string;
      name: string;
      failAfterCompleting?: boolean;
    }
    const queue = 'spike.rename';
    await boss.createQueue(queue, { retryLimit: 0 });
    await boss.work<Rename>(queue, { pollingIntervalSeconds: 0.5 }, async ([job]) => {
      if (!job) return;
      await db.transaction(async (tx) => {
        await setTenantContext(tx, { organisationId: job.data.organisationId });
        await tx
          .update(organisations)
          .set({ name: job.data.name })
          .where(eq(organisations.id, job.data.targetId));
        await boss.complete(queue, job.id, null, { db: fromDrizzle(tx, sql) });
        if (job.data.failAfterCompleting) {
          throw new Error('failed after completing in the transaction');
        }
      });
    });

    const renamed = await boss.send(queue, {
      organisationId: organisationA,
      targetId: organisationA,
      name: 'Renamed by the job',
    });
    // A payload that points at another organisation's record: under A's context, B isn't found.
    const foreign = await boss.send(queue, {
      organisationId: organisationA,
      targetId: organisationB,
      name: 'Taken over',
    });
    const rolledBack = await boss.send(queue, {
      organisationId: organisationB,
      targetId: organisationB,
      name: 'Never committed',
      failAfterCompleting: true,
    });

    expect(await waitForState(queue, renamed ?? '', ['completed', 'failed'])).toBe('completed');
    expect(await waitForState(queue, foreign ?? '', ['completed', 'failed'])).toBe('completed');
    expect(await waitForState(queue, rolledBack ?? '', ['completed', 'failed'])).toBe('failed');
    expect(await organisationName(organisationA)).toBe('Renamed by the job');
    expect(await organisationName(organisationB)).toBe('Original');
    await boss.offWork(queue);
  });
});

describe('IMP-06 one organisation at a time', () => {
  const lockKey = (organisationId: string) =>
    sql`hashtextextended(${`organisation:${organisationId}`}, 0)`;

  it('an advisory lock on the organisation blocks a second transaction for it, not for others', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => undefined;
    const lockTaken = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${lockKey(organisationA)})`);
      locked();
      await held;
    });
    await lockTaken;

    const tryLock = (organisationId: string) =>
      db.transaction(async (tx) => {
        const { rows } = await tx.execute<{ locked: boolean }>(
          sql`select pg_try_advisory_xact_lock(${lockKey(organisationId)}) as locked`,
        );
        return rows[0]?.locked;
      });

    expect(await tryLock(organisationA)).toBe(false);
    expect(await tryLock(organisationB)).toBe(true);
    release();
    await holder;
    expect(await tryLock(organisationA)).toBe(true);
  });

  it('key_strict_fifo runs one queue’s jobs for an organisation one at a time, in send order', async () => {
    const queue = 'spike.fifo';
    await boss.createQueue(queue, { policy: 'key_strict_fifo' });
    const runs: { step: number; start: number; end: number }[] = [];
    await boss.work<{ step: number }>(
      queue,
      { pollingIntervalSeconds: 0.5, localConcurrency: 3 },
      async ([job]) => {
        if (!job) return;
        const start = Date.now();
        await new Promise((resolve) => setTimeout(resolve, 300));
        runs.push({ step: job.data.step, start, end: Date.now() });
      },
    );

    const ids = [];
    for (const step of [1, 2, 3]) {
      ids.push(await boss.send(queue, { step }, { singletonKey: organisationA }));
    }
    for (const id of ids) {
      await waitForState(queue, id ?? '', ['completed']);
    }
    await boss.offWork(queue);

    expect(runs.map((run) => run.step)).toEqual([1, 2, 3]);
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i]?.start).toBeGreaterThanOrEqual(runs[i - 1]?.end ?? Infinity);
    }
  });

  it('a queue policy doesn’t serialise across queues: a recalculation starts while an import runs', async () => {
    const imports = 'spike.import';
    const recalculations = 'spike.recalculate';
    await boss.createQueue(imports, { policy: 'key_strict_fifo' });
    await boss.createQueue(recalculations, { policy: 'key_strict_fifo' });

    let recalculationStarted = (): void => undefined;
    const started = new Promise<void>((resolve) => {
      recalculationStarted = resolve;
    });
    let overlapped = false;
    await boss.work(imports, { pollingIntervalSeconds: 0.5 }, async () => {
      // Finishes as soon as the recalculation for the same organisation starts, or after 10 s.
      overlapped = await Promise.race([
        started.then(() => true),
        new Promise<boolean>((resolve) => {
          setTimeout(() => {
            resolve(false);
          }, 10_000);
        }),
      ]);
    });
    await boss.work(recalculations, { pollingIntervalSeconds: 0.5 }, () => {
      recalculationStarted();
      return Promise.resolve();
    });

    const importId = await boss.send(imports, {}, { singletonKey: organisationA });
    await boss.send(recalculations, {}, { singletonKey: organisationA });
    await waitForState(imports, importId ?? '', ['completed']);
    await boss.offWork(imports);
    await boss.offWork(recalculations);

    expect(overlapped).toBe(true);
  });
});
