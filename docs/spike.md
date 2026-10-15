# Spike: the claims behind the architecture (P2-07)

> Run on 2026-10-15 with the pinned versions: Node.js 24.21.0, PostgreSQL 18.6, drizzle-orm 0.45.4,
> pg 8.23.1, NestJS 12.1.2, pg-boss 12.37.1, better-auth 1.7.7, @thallesp/nestjs-better-auth 2.8.0.

Every claim from [P2-07](backlog.md#phase-2--repository-skeleton--spike) is proven by a test that stays
in the repository and runs in `pnpm verify` (`pnpm test:integration`), except the two proxies, which are
checked by the commands in §4. No claim turned out false, so no ADR changes. Three findings change how
later tasks are built; they are marked **Finding**.

| # | Claim | Result | Proof |
|---|---|---|---|
| 1 | Request-scoped transaction with `set_config(..., true)`; a reused pooled connection carries no tenant (TEN-04) | Proven | `packages/db/src/tenant-transaction.integration.test.ts` |
| 2 | RLS with `FORCE` as `app_runtime`: an unfiltered query sees only the current tenant; no context, no rows (TEN-02) | Proven | `packages/db/src/tenant-isolation.integration.test.ts` |
| 3 | pg-boss: enqueue rolls back with the transaction; tenant context in the job; completion commits with the job's writes; one organisation at a time | Proven, with a different completion mechanism | `apps/server/src/modules/jobs/pg-boss.integration.test.ts` |
| 4 | Better Auth in NestJS 12: tables in `auth`, the cookie through both proxies, what it does against CSRF | Proven, with one setting added | `apps/server/src/modules/auth/auth.integration.test.ts`, §4 commands |

## 1. Drizzle, node-postgres and the tenant context (TEN-04)

`setTenantContext(tx, { userId, organisationId })` (`packages/db`) runs `set_config(..., true)` for both
settings inside a Drizzle transaction. The test uses a pool with one connection, so every transaction runs
on the same backend process (`pg_backend_pid()` is checked):

- the transaction that set organisation A sees A;
- the next transaction on the same connection sees no organisation and no user;
- a transaction for organisation B sees only B;
- after a transaction that rolls back, the connection carries no context either.

Once a transaction that set a value has ended, `current_setting('app.organisation_id', true)` returns an
empty string, not null. The policies therefore read it through `nullif(..., '')`, in place since P2-06
([security](security.md) §4).

## 2. Row-level security as `app_runtime` (TEN-02)

Two organisations are created the way the API will create them (P3-02): the new organisation's ID is set
as the context first, then the organisation and its memberships are inserted through the policies. As
`app_runtime`, with queries that have no `WHERE organisation_id`:

- with organisation A as the context, `organisations` and `memberships` return only A's rows;
- with no context, both return nothing;
- with only the user set, the user sees their own memberships and the organisations they belong to;
- an insert without a context fails (`42501`, row-level security), and so does inserting a membership
  into B while A is the context;
- updating B's row while A is the context changes nothing.

The catalogue test from P2-06 also checks that every tenant table has RLS enabled and forced.

## 3. pg-boss (ADR-004, ADR-007, TEN-05, IMP-06)

**Installed by `app_owner`, run by `app_runtime`.** The test applies pg-boss's construction plan
(`getConstructionPlans('pgboss', { createSchema: false })`) as `app_owner`, then grants `app_runtime`
`SELECT, INSERT, UPDATE, DELETE` on the tables and `USAGE, SELECT` on the sequences in `pgboss`. pg-boss
then starts as `app_runtime` with `migrate: false`, `createSchema: false`, `reindex: false` and
`schedule: false`. Creating a queue, sending, fetching, completing and a maintenance pass (`supervise()`)
leave pg-boss's relations unchanged, all owned by `app_owner`, with no `error` events. Queues stay
non-partitioned (pg-boss's default), and queue statistics stay off (also the default); both would
otherwise create tables at runtime. This is what the pg-boss migration will hold, added when a queue is
first used ([P6-02](backlog.md#phase-6--imports-background-jobs-alerts-m2)).

**Enqueue in the change's transaction.** `boss.send(queue, data, { db: fromDrizzle(tx, sql) })` inside a
Drizzle transaction that then throws leaves no job and no change; the same call in a transaction that
commits leaves one job.

**Completion with the job's writes.** **Finding:** pg-boss's `transactional: true` workers run the
handler inside pg-boss's own transaction, whose handle only executes SQL text, so Drizzle can't write
through it. Instead, the handler opens a Drizzle transaction, sets the tenant context from the payload,
does its writes and completes the job in that transaction with
`boss.complete(queue, job.id, output, { db: fromDrizzle(tx, sql) })`. pg-boss's own completion after the
handler (`UPDATE ... WHERE state = 'active'`) then matches nothing and does nothing. The test shows:

- a job that renames its organisation is completed, and the new name is there;
- a job whose payload points at another organisation's record runs under its own organisation's context,
  doesn't find the record and changes nothing (TEN-05);
- a job that completes itself and then throws ends `failed`, and its write is rolled back with its
  completion.

**One organisation at a time.** A transaction that holds
`pg_advisory_xact_lock(hashtextextended('organisation:' || id, 0))` keeps a second transaction for the same
organisation from taking the lock, while another organisation's can; the lock is free again after the
commit. The queue policy `key_strict_fifo`, with the organisation ID as `singletonKey`, runs one queue's
jobs for an organisation one at a time and in send order. **Finding:** a policy applies to one queue only;
with the policy on both queues, a recalculation started while an import of the same organisation was still
running. Imports and recalculations are two queues (IMP-06), so the advisory lock stays, as ADR-004 and
[architecture](architecture.md) §5 plan. `key_strict_fifo` is a candidate for `import.process` to keep
upload order, but a failed job holds back the later jobs with the same key, so a dead-lettered import
would block that organisation's next imports; P6-02 decides with that in mind.

## 4. Better Auth in NestJS (ADR-008)

**Mounting.** The pinned versions work with NestJS 12 (ESM-only) through `AuthModule.forRootAsync`, which
builds the Better Auth instance from the `app_runtime` pool and settings from the environment. Better Auth
answers at `/api/auth/*`, under the `/api` prefix the edge forwards; the integration excludes that path
from Nest's prefix itself. Nest's body parser is off (`bodyParser: false`) and the integration adds JSON
and form parsing back for the other routes. Its guard is global: every route needs a session unless it is
marked `@AllowAnonymous()`, as the health endpoints are. The fallback in ADR-008, mounting the handler
without the package, isn't needed.

**Tables.** `users`, `sessions`, `accounts` and `verifications` in the `auth` schema with UUID keys
(migration 0002, Drizzle adapter with an explicit table mapping, `advanced.database.generateId: 'uuid'`).
They hold no tenant data, so they have no RLS; `app.memberships.user_id` now references `auth.users`.
Better Auth queries them through the pool, as a library, not through a request transaction.

**CSRF.** What Better Auth 1.7.7 does on its own routes:

- With a cookie, a state-changing request must come from the base URL's origin or a trusted origin;
  otherwise 403.
- Sign-up and sign-in check any `Origin` or `Referer` they receive, even without a cookie, and refuse a
  cross-site navigation (`Sec-Fetch-Site: cross-site`, `Sec-Fetch-Mode: navigate`).
- The session cookie is `HttpOnly; SameSite=Lax; Path=/`. `Secure` follows the base URL's scheme: not
  locally (`http://localhost:3000`), set on AWS (`https://…`, with the `__Secure-` prefix).

**Finding:** Better Auth skips its origin and CSRF checks by default when `NODE_ENV` is `test` or `TEST`
is set, so tests would never notice them failing, and a process started with `TEST=1` would run without
them. The configuration sets `advanced.disableOriginCheck: false`, which keeps them on everywhere; the
integration test proves the 403s. Better Auth's checks cover only `/api/auth/*`: the API's own
state-changing routes still need the `Origin` check planned in [security](security.md) §5 (P3-03).

**The cookie through both proxies**, against `docker compose up --build` (nginx on 3000) and `pnpm dev`
(Vite on 5173, proxying `/api` to the API on 3001). Session tokens are redacted.

```bash
O=http://localhost:3000            # nginx; the same commands with O=http://localhost:5173 for Vite
curl -sS -D - -o /dev/null -c jar -H "Origin: $O" -H 'Content-Type: application/json' \
  -X POST "$O/api/auth/sign-up/email" \
  -d '{"email":"spike@example.test","password":"correct horse battery staple","name":"Spike"}'
curl -sS -b jar "$O/api/auth/get-session"
curl -sS -o /dev/null -w '%{http_code}\n' -b jar -H 'Origin: https://attacker.example' \
  -H 'Content-Type: application/json' -X POST "$O/api/auth/sign-out" -d '{}'
```

| Step | nginx (3000) | Vite (5173) |
|---|---|---|
| Sign up | `200`, `set-cookie: better-auth.session_token=<redacted>; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax` | the same |
| Session with the cookie | the user, with a UUID ID | the user |
| The cookie from `https://attacker.example` | `403` | `403` |
| Sign out from the page's origin, then the session | `200`, then `null` | — |
| `GET /api/health/ready` | — | `200 {"status":"ok"}` |

Compose sets `BETTER_AUTH_URL=http://localhost:3000` and trusts `http://localhost:5173` for `pnpm dev`;
`BETTER_AUTH_SECRET` comes from `.env`.
