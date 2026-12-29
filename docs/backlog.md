# Implementation Backlog

> The repository was private on GitHub during development (ADR-022) and has been public since 2026-12-29,
> while still in progress, before M3 (ADR-023). The backlog lives in this file instead of GitHub issues,
> so it is public with the history. Task IDs go into commit messages (`P6-02: import job`), so every
> commit can be traced to a task and its acceptance criteria.

Ordered tasks per phase, each with acceptance criteria (AC). Rule IDs refer to
[domain.md](domain.md). Estimates are **focused working time** for one engineer, not calendar time.

| Phase | Goal | Milestone | Estimate |
|-------|------|-----------|----------|
| 0 | Prerequisites | — | 0.5 day |
| 1 | Architecture review and freeze | — | done 2026-10-09 |
| 2 | Repository skeleton + spike | M1 | 2–3 days |
| 3 | Identity and tenancy | M1 | 3–4 days |
| 4 | Domain core | M1 | 2–3 days |
| 5 | Web UI, seed, CI → **M1 checkpoint** | M1 | 2–3 days |
| 6 | Imports, background jobs, alerts | M2 | 3–4 days |
| 7 | Billing → **M2 checkpoint** | M2 | 2–3 days |
| 8 | AI explanation | M3 | 2 days |
| 9 | Performance investigation | M3 | 1.5–2 days |
| 10 | AWS deployment | M3 | 2–3 days |
| 11 | Documentation, packaging, publication → **M3 checkpoint** | M3 | 1.5–2 days |
| | **Total** | | **≈ 22–30 days** |

How many calendar weeks this takes depends on the hours available per week.

---

## Phase 0 — Prerequisites

Details: [runbook.md](runbook.md) §1.

**Now**

- [x] **P0-01** Local tools: Node.js LTS (≥ 22.12, required by pg-boss), pnpm through Corepack, Docker
  Desktop, Stripe CLI, pre-commit, gitleaks, actionlint.
  AC: versions recorded in `.nvmrc` and `package.json#packageManager` (done in P2-01).
  Installed 2026-10-09: Node.js 24.21.0 (Active LTS), Corepack 0.36.0, Docker 28.2.2 with Compose 2.37.1,
  Stripe CLI 1.53.1, pre-commit 4.6.2, gitleaks 8.30.1, actionlint 1.7.12.
- [x] **P0-02** gitleaks pre-commit hook installed in the local repository **before the next commit**. The
  first commit (README, licence, ignore rules) holds no secrets.
  AC: a test commit containing a fake key is blocked. Done 2026-10-09: a fake Stripe key was blocked
  (`stripe-access-token`), and `gitleaks git` over the full history found no leaks.
- [x] **P0-03** Stripe account in test mode; test keys only in the local `.env`.
  AC: `stripe login` works; `.env` is ignored by Git. Done 2026-10-09: a test-mode API call through the
  CLI succeeds; `git check-ignore` confirms `.env` is ignored and `.env.example` isn't.
- [x] **P0-04** ADR-020 decided (2026-10-09): the repository stays local, with no remote, until
  publication (P11-04). Backups of the working copy are the owner's responsibility.
  Superseded on 2026-10-15 by ADR-022: a private GitHub repository during development, with CI on every
  push.

**Before Phase 8** (AI)

- [ ] **P0-05** OpenAI: a dedicated project for this repository, its own API key, and a monthly budget
  with alerts.
  AC: the key is only in the local `.env`.

**Before Phase 10** (AWS)

- [ ] **P0-06** AWS account: the existing personal proof-of-concept account if its Free account plan is
  still active, otherwise decide then. AWS Budget with alerts, credits excluded.
- [ ] **P0-07** Access to the frontward-solutions.com DNS provider for the one-time NS records (ADR-021).

## Phase 1 — Architecture review

- [x] **P1-01** The owner reviews the [domain](domain.md), [architecture](architecture.md),
  [decisions](decisions.md) and [security](security.md) documents. Domain questions answered on
  2026-10-09 ([domain §10](domain.md#10-review-decisions-2026-10-09)).
  AC: each ADR is `Accepted`, changed or explicitly deferred (ADR-015 model). Done 2026-10-09.
- [x] **P1-02** Freeze: the change rule at the top of [decisions](decisions.md) applies from 2026-10-09.

## Phase 2 — Repository skeleton + spike

- [x] **P2-01** Monorepo skeleton (ADR-017): `apps/web` (React + Vite), `apps/server` with
  `main.api.ts` and `main.worker.ts`, `packages/db`, `packages/contracts`, `packages/config`. TypeScript strict, ESLint,
  Prettier. All versions pinned.
  AC: `pnpm verify` (lint, typecheck, unit tests) is green on the empty skeleton.
  Done 2026-10-09: Node.js 24.21.0, pnpm 12.10.1. TypeScript is 6.0.3, not 7: typescript-eslint supports
  TypeScript below 6.1. NestJS 12 is ESM-only, so every package is ESM. pg-boss 12.37.1 is pinned (ADR-004).
- [x] **P2-06** First migration: schemas, grants, `organisations` and `memberships` with RLS. The roles
  come from the PostgreSQL init script (`app_owner` can't create roles), which the Testcontainers harness
  and, from P2-02, Docker Compose both use. Testcontainers test harness. Done before P2-02 (owner's decision,
  2026-10-09), so Compose starts with a real migration.
  AC: one database integration test runs locally and in CI.
  Done 2026-10-15: `pnpm test:integration` runs the TEN-02 catalogue test as `app_runtime`; it covers every
  table with an `organisation_id` column, so later tables are checked without changing it. CI runs it from
  P2-05.
- [x] **P2-02** Docker Compose: `postgres` (the init script from P2-06 creates `app_owner` and
  `app_runtime`), `migrate`, `api`, `worker`, `web` (nginx serving the built app, the `/api` proxy, the
  deep-link fallback and security headers), `mailpit`.
  AC: `docker compose up` starts everything; readiness is green for the API (`/api/health/ready`, behind the
  `/api` prefix like every API route) and the worker (`/health/ready` on its internal port).
  Done 2026-10-15: one `Dockerfile` builds the server image (API, worker and the migrate task; non-root)
  and the web image (nginx, non-root). Readiness means the database is reachable and the newest bundled
  migration is applied; migration 0001 lets `app_runtime` read Drizzle's migration journal for that.
- [x] **P2-03** Documentation under `docs/`: domain, architecture, decisions, security, runbook, backlog.
  AC: every link works.
- [x] **P2-04** `CLAUDE.md` / `AGENTS.md` with the repository's working rules.
- [x] **P2-05** CI workflow: install, lint, typecheck, unit tests, integration tests (Testcontainers),
  build. Actions pinned by SHA, `permissions: contents: read`.
  AC: `pnpm verify` runs exactly the workflow's steps and is green; `actionlint` passes on the workflow.
  The workflow runs on GitHub from the first push to the private repository (ADR-022).
  Done 2026-10-15: `scripts/verify.mjs` reads the job's steps from `.github/workflows/ci.yml` and runs them
  in order, and it fails on a step it can't run locally, so the workflow is the only list of checks.
- [x] **P2-07** **Spike.** Prove or disprove each claim and record the commands and results in
  `docs/spike.md`:
  1. Drizzle + `node-postgres`: a request-scoped transaction with `set_config(..., true)`; a pooled
     connection reused for another tenant carries no setting (TEN-04).
  2. RLS with `FORCE ROW LEVEL SECURITY` as `app_runtime`: an unfiltered query returns only the current
     tenant's rows; with no context, no rows (TEN-02).
  3. pg-boss: a job enqueued through the Drizzle adapter disappears when the transaction rolls back; a
     worker can set the tenant context inside the job's transaction, and job completion commits together
     with the job's writes; per-organisation serialisation (queue policy or advisory lock, ADR-004).
     pg-boss's tables are installed by `app_owner` through a migration made from its construction plan
     (`getConstructionPlans`), and pg-boss runs as `app_runtime` with `migrate: false`,
     `createSchema: false`, `reindex: false` and non-partitioned queues, so it changes no schema at
     runtime and `app_runtime` owns nothing (ADR-007).
  4. Better Auth in NestJS with the pinned version and the community package: tables in the `auth`
     schema, the session cookie through the Vite dev proxy and the nginx proxy, and what it already does
     against CSRF.

  AC: every claim proven by a test or a recorded command. A claim that turns out false produces a proposed
  ADR change, not a silent workaround.
  Done 2026-10-15: all four proven, no ADR change ([spike](spike.md)). Findings: jobs complete through the
  handler's own Drizzle transaction, not pg-boss's transactional workers; a queue policy works per queue
  only, so the organisation lock stays; Better Auth's origin and CSRF checks are switched on explicitly.
  Better Auth is mounted at `/api/auth`, and its tables are in `auth` (migration 0002).
- [x] **P2-08** OpenAPI document from the API and a generated typed client in `packages/contracts`; the web
  app calls `/api/health` through the proxy.
  AC: changing an API DTO causes a type error in the web app.
  Done 2026-10-15: the API serves `/api/openapi.json` (@nestjs/swagger, no UI); `turbo run generate` writes
  the document and the openapi-typescript types, and openapi-fetch is the client. Renaming `status` in the
  health DTO made `pnpm typecheck` fail in the web app: `Property 'status' does not exist on type
  '{ state: "ok"; }'`.

## Phase 3 — Identity and tenancy (M1)

- [x] **P3-01** Sign-up, sign-in, sign-out and email verification through Mailpit.
  AC: end-to-end sign-up → verification → sign-in.
  Done 2026-10-16: sign-in needs a verified address; the link goes out over SMTP on sign-up. The
  integration test runs the flow against a Mailpit container, and the same flow passes through nginx and
  Mailpit in Compose. nginx now sends the client's IP as the only `X-Forwarded-For` value, so sign-in
  rate limiting (429 after 3 attempts in 10 seconds) can't be dodged with a spoofed header.
- [x] **P3-03** Tenant context: auth guard, membership check, request transaction, 404 for foreign
  organisations.
  AC: TEN-01, TEN-04.
  Done 2026-10-16, before P3-02 (owner's decision), which needs it: tenant routes live under
  `/api/orgs/{organisationId}/…`, run in one transaction kept in `TenantContext`, and declare a permission
  (domain §4). Migration 0003 limits the own-rows policies to before a tenant is chosen, which the tests
  showed was needed for TEN-02. `SameOriginGuard` adds the `Origin` and content-type check for the API's
  own state-changing routes (security §5). Repositories may not import the pool (ESLint).
- [x] **P3-02** Organisations: create (the creator becomes owner), list mine, switch, settings (owner).
  AC: ACC-01 tests for settings.
  Done 2026-10-16: `POST` and `GET /api/orgs` run with only the user set (`@UserController`); switching is
  `GET /api/orgs/{id}`, which returns the organisation with the caller's role; `PATCH /api/orgs/{id}`
  changes the name, currency and time zone, for owners only. DTOs are validated and unknown fields
  rejected (class-validator). A taken slug answers 409.
- [x] **P3-04** RLS policies and grants for every tenant table; `FORCE ROW LEVEL SECURITY`; composite
  foreign keys with `organisation_id`.
  AC: TEN-02; a test asserts `app_runtime` owns nothing and lacks `BYPASSRLS` (ADR-007).
  Done 2026-10-16: the tenant tables so far (P2-06) already had all of it; this adds the guards for the
  tables to come. `tenantPolicy()` gives every tenant table the same policy, and catalogue tests check
  forced RLS with a tenant policy (TEN-02), foreign keys between tenant tables that include
  `organisation_id` (with a negative control, since no such pair exists yet), and that neither role is a
  superuser or bypasses RLS and `app_runtime` owns nothing (ADR-007).
- [x] **P3-05** Memberships: list, change role, remove, leave.
  AC: ACC-02, ACC-03, ACC-04.
  Done 2026-10-16: `/api/orgs/{id}/members` (list for every member; change role and remove with
  `manageMembers`) and `DELETE /api/orgs/{id}/membership` to leave. The rules are a pure function with unit
  tests; every change locks the organisation's row first, and the concurrency test fails without that
  lock (two owners demoting each other both succeed). Domain §4 now says every member may view the members
  and leave, which the matrix didn't cover.
- [x] **P3-06** Invitations: create, revoke, accept; email through Mailpit.
  AC: INV-01 … INV-05.
  Done 2026-10-16: `/api/orgs/{id}/invitations` (list, invite, revoke; `manageMembers`) and
  `POST /api/invitations/accept`. Migration 0004 adds `invitations` with the tenant policy and an
  `invitations_invitee` policy on the verified email (`app.user_email`), so INV-02 holds in the database
  too, without a second `SECURITY DEFINER` function. The email goes through Mailpit, its link to
  `/invitations/accept?token=…` in the web app (the page is P5-01).
- [x] **P3-07** Audit log: write helper used inside the change's transaction; insert-only grants; read
  endpoint.
  AC: AUD-01 … AUD-03.
  Done 2026-10-16: migration 0005 adds `app.audit_log` (forced RLS, `SELECT, INSERT` only). `AuditLog.record()`
  writes through the request's transaction; organisation, invitation, membership and role changes are
  recorded. `GET /api/orgs/{id}/audit-log` (owners and admins; `limit`, `before`). The tests show that an
  invitation whose email fails leaves neither the invitation nor its entry. Project, budget, rate, import
  and plan changes add their entries in P4, P6 and P7.
- [x] **P3-08** Isolation suite: table-driven over every tenant endpoint, with organisation B's IDs used as
  a member of A.
  AC: TEN-03 green; a route-coverage test **fails when a new tenant endpoint isn't in the suite**.
  Done 2026-10-16: the tenant endpoints come from Nest's metadata (`@TenantController`); the owner of A
  calls each with B in the URL and, where it takes IDs, in A with B's IDs (404), A's lists never contain
  B's rows, and B is unchanged afterwards. Shown to fail when an endpoint has no case and when the
  interceptor's membership check is removed.

## Phase 4 — Domain core (M1)

- [x] **P4-01** Clients, projects (unique code, budget > 0, archive and reactivate) and people.
  AC: ACC-01 per endpoint; CALC-03 validation.
  Done 2026-10-16: migration 0006; `/api/orgs/{id}/clients`, `/projects` (with `archive` and `reactivate`)
  and `/people`. Everyone reads; owners and admins change (ACC-01, tested per endpoint). Budgets are
  `numeric(14,2)` with a `> 0` check and cross the API as decimal strings; JSON numbers are refused
  (ADR-011). Projects reference clients through `(organisation_id, client_id)`. Project changes are
  audited; reactivation gets the plan-limit check in P7-05. Every endpoint is in the isolation suite.
- [x] **P4-02** Rates: default and project rates, effective dates, the resolution function.
  AC: RATE-01, RATE-02, RATE-04, including property-based tests.
  The organisation's currency stays changeable only until its first rate exists (domain §4); the
  settings endpoint (P3-02) gets that check here.
  Done 2026-10-16: migration 0007 (`UNIQUE NULLS NOT DISTINCT` per scope and start date, composite keys
  to people and projects). `resolveRate()` (RATE-02) and `isValidRate()` (RATE-04) are pure, with example
  and fast-check property tests (no gaps or overlaps, project rate first, order independence); the API
  refuses a second rate on the same start date (RATE-01, 409) and the currency once a rate exists (409).
  Rate changes are audited; recalculating the affected projects (RATE-03) arrives with P4-03.
- [x] **P4-03** Valuation and totals: valuation as pure functions plus SQL; `project_totals`; recalculation
  on rate change, synchronous for now.
  AC: CALC-01, CALC-02, CALC-03, CALC-05, CALC-06, RATE-03 (synchronous).
  Done 2026-10-16: migration 0008 (`time_entries` with the import key, `rate_id` and `valued_amount`, which
  are both null or both set; `project_totals`; FORCE RLS). The rules are pure functions on `big.js`
  (exact products, rounding half up for display only) with fast-check tests against integer arithmetic;
  `recalculateProject()` applies them in SQL in the caller's transaction, and a property test checks it
  against the pure functions and the insertion order. Adding, changing or deleting a rate takes the
  organisation's advisory lock and revalues the affected projects before the response; deleting one
  unvalues its entries first. A new project starts with zero totals. Integration tests cover CALC-05 (a
  reader never sees part of a recalculation) and concurrent rate changes; without the lock, the latter
  fails. Entries come only from tests until the import (P6-02).
- [x] **P4-04** Read models: dashboard (consumed %, burn rate, runway), project details, entries with
  pagination.
  AC: CALC-04.
  Done 2026-10-16: `GET …/dashboard` (active projects), `GET …/projects/{id}/consumption` (the same figures
  plus consumption per week) and `GET …/projects/{id}/entries` (keyset pagination by work date and ID,
  opaque cursor). "Today", the burn rate and the runway are pure functions with unit and property tests;
  quotients are carried to 40 decimals so rounding for display is exact. The read models send values
  rounded for display (domain §7). An integration test with a fixed clock checks the window's edges and
  the organisation's time zone; all three endpoints are in the isolation suite, and organisation B now has
  valued entries there. Open alerts join the dashboard in P6-06.

## Phase 5 — Web UI, seed, CI → M1 checkpoint

- [x] **P5-01** Web pages: identity, organisation switcher and creation, members, invitations.
  Done 2026-10-17: React Router, TanStack Query, Tailwind CSS and shadcn/ui components (none that inject
  `<style>` at run time, so the CSP stays strict); Better Auth's client for sign-up, sign-in, the email
  link and sign-out. Pages: sign in and up with a return path (only paths inside the app), check email,
  accept invitation (signed-out invitees sign in or up and come back), start page (last organisation,
  first one, or create one), switcher, overview, members (role changes, removal, leaving) and invitations.
  `OrganisationDto` now carries the caller's `permissions`, which the UI uses to hide actions. Page tests
  cover each flow; a browser run against Compose went through sign-up, the Mailpit link, invitation and
  acceptance with no console errors or CSP violations. The overview gives way to the dashboard in P5-02.
- [x] **P5-02** Web pages: clients, projects, people and rates, dashboard, project page.
  Done 2026-10-17: the dashboard replaces the overview; the project page shows the figures, a weekly
  chart (SVG, with a table for screen readers), the project's rates, the entries a page at a time and,
  for managers, its settings and archiving. Clients, projects (status filter in the URL), people, and a
  person's rates with adding, changing and deleting. Amounts are formatted from the API's strings without
  passing through a float. New endpoint `GET …/projects/{id}/rates` (in the isolation suite). A test now
  fails when an API property has no type in the OpenAPI document: three nullable fields came out as
  empty objects in the client and are fixed. A browser run against Compose added a client, project,
  person and rate, and the dashboard showed the expected consumption, burn rate and runway.
- [x] **P5-03** Seed: two fictional organisations; users for each role and one user in both organisations;
  projects, rates including a rate change in the middle of a project, about 2,000 entries.
  AC: known expected totals for one seeded project, asserted by a test.
  Done 2026-10-17: a `seed` service in Compose (`main.seed.ts`). Users sign up through Better Auth, so the
  demo password from `.env` works at sign-in; each organisation is written in one transaction as
  app_runtime through RLS and valued with production's SQL. 2,019 entries from a fixed pseudo-random
  sequence, dated in whole weeks back from the seeding week: the amounts never change, the burn rate stays
  current. The test asserts WEB-01's totals (also in the runbook), checks every project against the pure
  functions, the mid-project rate change, the roles, sign-in and that a second run creates nothing. The
  seed lives in apps/server rather than packages/db, since it uses Better Auth.
- [x] **P5-04** Playwright: (1) a seeded owner signs in and the dashboard shows the expected consumption;
  (2) an invitation is sent, read from Mailpit and accepted.
  Done 2026-10-17: an `e2e/` workspace package, run with `pnpm test:e2e` against the Compose stack (the
  built app behind nginx with its headers). Journey 1 checks WEB-01's seeded figures on the dashboard and
  the project page and a deep-link reload; journey 2 invites a new address, follows the Mailpit links
  through sign-up and verification, accepts, and removes the member again so the demo stays as seeded.
  Any console error fails a journey, so a CSP violation does (checked with an injected `<style>`). Their
  lint and typecheck are in `pnpm verify`; CI runs the journeys since P5-06.
- [x] **P5-05** **M1 checkpoint.** From a fresh clone: `docker compose up` works and `pnpm verify` is
  green. README status updated.
  AC: the checklist in [runbook](runbook.md) §3 passes from a fresh clone in an empty directory.
  Done 2026-10-17 at b3f7f10: cloned into an empty directory, `cp .env.example .env`, `pnpm install`;
  `docker compose up --build` on an empty volume applied the migrations, seeded both organisations and
  brought the API and worker up healthy. `pnpm test:e2e` passed its three journeys (the Acme owner's
  figures, the Globex owner seeing nothing of Acme on any page, an invitation) and `pnpm verify` passed
  all seven CI steps. A new journey automates the cross-tenant step of the checklist.

Added after the M1 checkpoint (2026-10-17, owner's request):

- [x] **P5-06** CI runs the Playwright journeys: an `e2e` job builds the images, starts the Compose stack
  with the seed and runs `pnpm test:e2e`; on failure it prints the stack's logs and keeps the traces.
  AC: the job passes on GitHub; `pnpm verify` still reads only the `verify` job.
  Done 2026-10-17: passed on GitHub at 322030d (run 39020294923, about 2.5 minutes). The first run
  showed that `docker compose up --wait` counts a one-off container's exit as a failure, so the job waits
  for the long-running services and then for the seed's exit code.
- [x] **P5-07** Web page: the audit log, for owners and admins, newest first, a page at a time (`before`).
  Members don't get the link (ACC-01, the API refuses them anyway).
  AC: AUD-03 through the UI; a page test per role; the page is in the e2e console check.
  Done 2026-10-17: building the page showed that paging with `before` lost entries: entries written in
  one transaction share `created_at`, and the timestamp lost its microseconds in a JavaScript `Date`. The
  endpoint now answers `{ items, nextCursor }` and takes an opaque `cursor` over (`created_at`, `id`), like
  the entries list (a shared helper); a test writes five entries in one transaction and pages through them
  two at a time (the old comparison returned two of the five). Each entry reads as a sentence
  ("Changed project WEB-01: budget from … to …") from the data recorded at the time, with names from the
  current lists. The invitation journey now finds its steps in the log.
- [x] **P5-08** Web page: organisation settings for owners: name and time zone, and the currency until the
  first rate exists (the API's 409 explained).
  AC: the domain §4 row; ACC-01 (admins and members don't get the page); page tests.
  Done 2026-10-17: a Settings page and link for owners only; admins and members get a plain message and
  no form. The short name is shown but can't change. The currency and time-zone lists are shared with
  organisation creation. The owner's journey tries to change Acme Studio's currency against the real API
  and sees the 409 explained. The journeys' console guard now ignores Chromium's log line for a 4xx the
  page handles, and fails on any 5xx instead (the injected `<style>` control still fails).
- [x] **P5-09** Confirmations in a modal `<dialog>` instead of `window.confirm`, keeping the strict CSP
  (architecture §9).
  AC: removing a member, leaving and deleting a rate ask in the dialog; Cancel, Escape and the backdrop
  cancel; page tests, and a journey in a real browser (focus on Cancel, Escape).
  Done 2026-10-17: `ConfirmProvider` at the root route and `useConfirm()`; the page tests open and close
  the dialog through a small jsdom stand-in, and the invitation journey checks focus and Escape.

## Phase 6 — Imports, background jobs, alerts (M2)

- [x] **P6-01** Storage adapter (local volume) and the upload endpoint with limits.
  AC: IMP-08, TEN-06.
  Done 2026-10-17: migration 0009 (`app.imports`: status, counts, uploader; FORCE RLS; no DELETE).
  `FileStorage` with a local implementation: keys only of the form `org/{id}/imports/{id}.csv`, written
  atomically, mode 600. `POST …/imports` (owners and admins; multipart `source` and `file`) checks the whole
  file before storing anything: `.csv` with a text type (415), at most 10 MB (413, multer stops reading),
  UTF-8, valid CSV, the exact header, at most 100,000 rows (400). Then the file is stored, the import
  recorded as queued and the upload audited. `GET …/imports` (cursor), `GET …/imports/{id}` and
  `GET …/imports/{id}/file`, which opens the file only after finding the import under the tenant context;
  all four are in the isolation suite. nginx allowed only 1 MB by default: `/api` now takes 11 MB and
  answers a larger body with JSON. The queue arrives with P6-02, so uploads stay queued until then.
- [x] **P6-02** `import.process`: streaming parse, validation codes, row errors, upsert by key, revisions,
  revaluation and recalculation in one transaction under the organisation lock. The first queue, so it
  brings the pg-boss migration ([spike](spike.md) §3); decide whether `key_strict_fifo` keeps upload order,
  given that a failed job holds back that organisation's later jobs.
  AC: IMP-01 … IMP-04, IMP-07, IMP-09.
  Done 2026-10-17: migration 0010 installs pg-boss 12.37.1's schema from its construction plan (its
  `BEGIN`/`COMMIT` removed, since the migrator runs in one transaction) with app_runtime's grants; 0011
  adds `import_row_errors`. pg-boss runs on the app_runtime pool through a custom executor. **Decision:**
  `key_strict_fifo` keyed by organisation keeps upload order; the handler records a failed import and
  completes its job rather than leaving it failed, so a bad import doesn't hold back the next (architecture
  §5; runbook §5 for the rare job that fails anyway). The upload enqueues in its own transaction. The worker
  marks the import running, then in one transaction under the lock streams the file, checks each row
  (pure, with unit tests), upserts by key in chunks with `unnest` (unchanged rows keep their revision; a
  moved entry's old project is recalculated too), records rejected rows, recalculates the affected
  projects and completes the job. `GET …/imports/{id}/errors` lists rejected rows (in the isolation
  suite). The integration tests run the real worker application on queues of their own, so parallel test
  files don't take each other's jobs. A live import on Compose finished with the expected counts and row
  errors.
- [x] **P6-03** Failure test: the worker process is killed in the middle of an import; after the retry the
  result equals an uninterrupted run, with no partial data in between.
  AC: IMP-05.
  Done 2026-10-17: the test runs the worker build (`dist/main.worker.js`) as a process and holds a row lock
  that the import's recalculation needs, so the worker is provably in the middle of its transaction: it
  waits in the write of the totals, after the entries' upserts. Nothing of the import is visible; the
  process is killed with SIGKILL; its connections end and nothing was committed. Maintenance then retries
  the job (the test ages its heartbeat instead of waiting), and the result equals the same file imported
  without interruption in another organisation: counts, entries and totals. The import queue now has a
  30-second heartbeat, so a dead worker's import is retried within about a minute rather than after the
  15-minute expiry, and queue options are applied on every start so a change reaches existing databases.
  `test:integration` builds first.
- [x] **P6-04** Concurrency test: two imports uploaded at the same time.
  AC: IMP-06, CALC-06.
  Done 2026-10-17: three files with overlapping rows (the same external IDs with other hours, projects
  and people) are uploaded at once and worked by two workers on the same queue. Each import starts after
  the previous one finished, in the queue's order, and the entries and totals equal importing the same
  files one by one in that order in another organisation. With a `standard` queue policy instead of
  `key_strict_fifo` the test fails (3 runs out of 3): the advisory lock keeps imports apart but not in
  order. CALC-06: the same rows in three files give the same totals imported forwards or backwards.
- [x] **P6-05** Rate change → `project.recalculate` job, replacing the synchronous path from P4-03;
  "recalculating" state in the UI.
  AC: RATE-03 (asynchronous), CALC-05.
  Done 2026-10-17: migration 0012. Adding, changing or deleting a rate marks the affected projects
  (`project_totals.stale_since`) and enqueues `project.recalculate` in the request's transaction, under
  the organisation's lock as before. Deleting a rate became a soft delete (`rates.deleted_at`): it leaves
  every list and the resolution at once, but entries keep the amounts it gave them until the job revalues
  the project in one transaction; the job then removes it. RATE-01's uniqueness is a partial unique index
  over the rates not deleted, so a date can be reused at once. The worker revalues the projects it can
  see under the payload's tenant (TEN-05), which clears their marks. The read models carry
  `recalculating`; the dashboard shows a badge and the project page a notice, polling every 2 seconds
  until the job is done, then refreshing the entries. Tests: the state in between (no worker yet: previous
  valuation, marked), a delete, TEN-05, and the P4-03 tests now waiting for the worker. A live change on
  Compose was applied by the job about half a second after the request.
- [x] **P6-06** Alerts: evaluation after every recalculation; raise, resolve, acknowledge; dashboard list.
  AC: ALR-01 … ALR-04.
  Done 2026-10-17: migration 0013 (`app.alerts`: threshold 75, 90 or 100; one open alert per project and
  threshold; acknowledged by whom; FORCE RLS, no DELETE). `evaluateAlerts()` runs at the end of
  `recalculateProject()`, so imports, rate jobs and the seed all evaluate, and after a budget change;
  "reached" is `consumed × 100 ≥ budget × threshold` in exact numeric, the same rule as the pure
  `crossedThresholds()` with its property test. `GET …/alerts` (open, resolved or all) and
  `POST …/alerts/{id}/acknowledge` (owners and admins; audited; the first acknowledgement stands; the
  alert stays open), both in the isolation suite, where organisation B now has an open alert. The
  dashboard lists the open alerts of active projects, with a warning when hours have no rate (ALR-03) and
  Acknowledge for those allowed. A live rate change on Compose raised SHOP-10's 75% alert.
- [x] **P6-07** Web: imports page (upload, history, row errors), alerts, recalculating badge.
  Done 2026-10-17 (the alerts list and the recalculating badge came with P6-06 and P6-05): an Imports page
  with the upload (owners and admins; the file goes as text/csv whatever the browser labelled it) and the
  history, polled while an import is queued or running; an import's page with its outcome or failure, the
  rejected rows by number and code, and the download through the API. A journey uploads a file in the
  browser, labelled as Excel labels a CSV, and follows it to done with its rejected row and the download.
  The journeys now sign in Alice and Gary once and reuse the sessions: four journeys signing in at once
  went over Better Auth's three sign-ins per ten seconds.
- [x] **P6-08** Dead letters: a job that always fails ends in the dead letter queue after its retries.
  AC: visible through the runbook query ([runbook](runbook.md) §5).
  Done 2026-10-17: the test sends `project.recalculate` a payload no attempt can run (a project ID that
  isn't a UUID), with the retries shortened for that job; the worker fails it three times, pg-boss marks
  it failed and copies it to `project.recalculate.dead`, and the runbook's query shows both. The runbook
  now lists the dead letters with their errors and says what a dead-lettered job leaves behind.

## Phase 7 — Billing (M2)

- [x] **P7-01** Stripe setup script: product and price in test mode, found by lookup key.
  AC: running it twice creates nothing new.
  Done 2026-10-17: `pnpm stripe:setup` creates the Pro product (fixed ID), its EUR 19 monthly price (lookup
  key) and a billing portal configuration (found by metadata), since Stripe opens no portal session in test
  mode without one. Unit tests run it twice against a fake Stripe API on localhost that the real SDK talks
  to (`src/testing/stripe.ts`, for the later billing tests too): the second run creates nothing, and an
  archived or changed price stops it instead of making a second one. Run twice against the test-mode
  account: created, then all three found. The client refuses keys that aren't test-mode keys. The `stripe`
  SDK is pinned to 23.0.0 (API version 2026-09-30.endive).
- [x] **P7-02** Checkout and billing portal endpoints, owner only.
  AC: BIL-07.
  Done 2026-10-17: migration 0014 adds `subscriptions` (one row per organisation, RLS forced, no DELETE).
  `POST /billing/checkout` creates the organisation's Stripe customer the first time (its metadata holds
  the organisation ID) under a billing lock of its own, expires a previous open session, and refuses
  while a subscription hasn't ended or a paid checkout awaits confirmation; `POST /billing/portal` opens
  the portal with the setup's configuration; `GET /billing` shows the state to every member. Without a
  Stripe key billing is off (503). API tests against the fake Stripe: owners only, one customer even for
  two checkouts at once (fails without the lock), no checkout for six live statuses, again after
  `canceled` and `incomplete_expired`. The owner's Settings page has *Plan and billing*. Checked live in
  test mode through nginx: two checkouts and the portal; Stripe shows one customer with the
  organisation's ID, the first session expired and the second open on the Pro price.
- [x] **P7-03** Webhook endpoint: raw body, signature check, store, enqueue.
  AC: BIL-03, BIL-04.
  Done 2026-10-17: `POST /api/billing/webhook` verifies `Stripe-Signature` on the raw bytes (the JSON
  parser keeps a copy), then stores the event in `stripe_events` (migration 0015) with `ON CONFLICT DO
  NOTHING` and enqueues `billing.stripe-event` in the same transaction only if it was new. Events that
  can't change a subscription, and live-mode ones, are acknowledged and not stored. The route is
  anonymous and marked `@SignedRequest()`, the only route exempt from the origin check (a test lists
  them). Tests: one row and one job for two deliveries and for five at once; 400 and no trace for a
  missing, foreign, malformed or expired signature, a body changed after signing and a re-serialised
  one; 503 without the secret. Negative control: verifying the re-serialised body fails the valid
  deliveries. The live check with `stripe listen` comes with P7-04, which processes the events.
- [x] **P7-04** `billing.stripe-event`: resolve the tenant through the `SECURITY DEFINER` function, fetch the
  subscription from Stripe, upsert, audit.
  AC: BIL-02 with recorded fixtures for a replay and for out-of-order delivery.
  Done 2026-10-17: migration 0016 adds `app.organisation_for_stripe_customer()` (with a read-only
  `app_owner` policy, since FORCE applies to the owner) and `subscriptions.cancel_at`. The worker claims
  the event, fetches the customer's subscriptions under the billing lock, cross-checks the metadata,
  stores and audits changes. Fixtures: a real test-mode life (subscribe, renew, failed payment, cancel on
  a test clock) recorded by `scripts/record-stripe-fixtures.ts`, sanitised. Tests deliver it through the
  webhook in order (stored state matches Stripe after each step; four audited changes), backwards (ends
  canceled, one change), with a late unseen event (stays canceled) and as a replay (no new job; a forced
  second job skips without asking Stripe); the lock test changes Stripe's state while the worker waits
  and gets the later state. Negative controls: without the lock, or without the `processed_at IS NULL`
  claim, a test fails. A database test pins the function as the only `SECURITY DEFINER` one. Live through
  nginx with `stripe listen` (which now needs `--events`, runbook §4): a test-mode subscription for the
  demo organisation was stored `active` and audited, its cancellation `canceled`; three events stored
  and processed.
- [x] **P7-05** Entitlements: effective plan, limit check with a lock on create and reactivate, downgrade
  behaviour, UI messages.
  AC: BIL-01, BIL-05, BIL-06.
  Done 2026-10-17: `effectivePlan()` (unit test over every status, BIL-01) and `Entitlements`, which
  takes the billing lock and counts active projects before a project is created or reactivated (409
  with the reason when the free plan's three are in use). `GET /billing` adds the plan, the active
  projects and the limit; the projects page shows them and, when full, why nothing can be added, with a
  link to *Plan and billing* for owners. Tests: the limit with archived projects not counting; five
  creations and three reactivations at once for the last place give one success each (BIL-05); a Pro
  organisation with six projects downgraded keeps and edits them all, may not add one until archived
  below three, and adds again after upgrading (BIL-06). The concurrency tests hold the requests at the
  plan check behind a table lock until all wait: sent plainly, the first finished before the others
  arrived and a negative control without the lock still passed; gated, it fails both. Live through
  nginx: reactivating Acme's archived OPS-04 on the free plan answers 409 with the message.
- [ ] **P7-06** Manual check with the Stripe CLI and a test clock: subscribe → renewal → failed payment →
  cancellation → downgrade.
  AC: steps and results recorded in [runbook](runbook.md) §4; screenshots.
  Prepared 2026-10-17: `STRIPE_TEST_CLOCKS=true` (local only, off by default) puts each customer that
  checkout creates on a test clock of its own, so the check goes through the real Checkout page and moves
  time in the dashboard (Stripe accepted a Checkout Session for such a customer in a probe); the steps
  are in the runbook. The check itself is the owner's, with screenshots.
- [ ] **P7-07** **M2 checkpoint.** All M2 rules green; README status updated.

## Phase 8 — AI explanation (M3)

- [ ] **P8-01** Model: an evaluation set of 10–15 synthetic projects, including prompt-injection
  descriptions; compare two OpenAI models on quality and cost.
  AC: ADR-015 updated with the chosen model and the numbers.
- [ ] **P8-02** Facts builder (SQL under the tenant context), facts hash, 24-hour cache.
  AC: AI-01; the cache part of AI-04.
- [ ] **P8-03** Provider adapter, structured output, validator (schema and numbers).
  AC: AI-02.
- [ ] **P8-04** Plan check, atomic monthly count, timeout, "unavailable" state.
  AC: AI-04, AI-05.
- [ ] **P8-05** The evaluation set lives in the repository and runs on demand (it costs money). CI runs the
  validator against recorded responses only.
  AC: the AI-03 cases pass.
- [ ] **P8-06** Web: explanation panel on the project page.

## Phase 9 — Performance investigation (M3)

- [ ] **P9-01** Large-seed generator using `COPY`: about 200 organisations, 5,000 projects and 5 million
  time entries, reproducible from a fixed random seed.
  AC: generation time and database size recorded.
- [ ] **P9-02** Measure first: a k6 script for the dashboard and the project page on the large dataset;
  p50 and p95 latency; `EXPLAIN (ANALYZE, BUFFERS)` for the slowest queries. **Don't stage a bug:**
  investigate what is actually slow at this volume.
- [ ] **P9-03** Write-up in `docs/investigations/001-<topic>.md`: symptom → hypotheses → measurements →
  root cause → fix → before and after.
  AC: the numbers can be reproduced with the documented commands.
- [ ] **P9-04** The fix (an index, a query rewrite or a stored aggregate) with a regression check, for
  example a test that asserts the query plan uses the intended index.

## Phase 10 — AWS deployment (M3)

- [ ] **P10-01** One-time setup: P0-06, P0-07, `cdk bootstrap` in `eu-central-1` and `us-east-1`, the
  delegated hosted zone and the CloudFront certificate (ADR-021).
- [ ] **P10-02** CDK stacks: certificate (`us-east-1`), network, data (RDS, S3 uploads, secrets),
  application (ECS cluster, API and worker services, internal ALB), edge (S3 web bucket, CloudFront with
  the VPC origin, deep-link function, response headers policy, web deployment), with snapshot and assertion
  tests that run without AWS credentials. Better Auth's `advanced.ipAddress.trustedProxies` covers the
  CloudFront and ALB hops, so rate limiting keys on the client's IP ([security](security.md) §3).
  AC: `cdk synth` and its tests are green in `pnpm verify`.
- [ ] **P10-03** Capture session: deploy, run the migrate and seed tasks, verify ([runbook](runbook.md) §6),
  point a Stripe test webhook at the AWS URL, capture screenshots,
  destroy, check for leftovers.
  AC: shots captured; after `cdk destroy` only the hosted zone remains.
- [ ] **P10-04** End of project: remove the NS records at the parent domain, then the hosted zone.

## Phase 11 — Documentation, packaging, publication (M3)

- [ ] **P11-01** Final README: problem, demo workflow, architecture diagram, how to run it, the rules →
  tests table, limitations, about the author, disclaimer.
- [ ] **P11-02** Screenshots and a 2–3 minute video.
- [x] **P11-03** Pre-publication review: `gitleaks detect` over the **whole history**; check the history
  for anything that shouldn't be public; dependency licences; every README link works.
  Done 2026-12-29 at 9435a03, before Phase 8 (ADR-023): `gitleaks git` over the whole history, 63
  commits, found no leaks, and `.env` was never committed. Every line ever committed (`git log -p --all`)
  was searched for local paths, keys, account and customer identifiers, phone numbers and email
  addresses: the only real address is the commit identity; the others are `.test` and `example`
  addresses and one package author in the lockfile, and the Stripe fixture holds `…_fixture` IDs only.
  Licences (`pnpm -r licenses list`) of the 714 packages: MIT, Apache-2.0, ISC and BSD for nearly all;
  MPL-2.0 for lightningcss, a build tool used unchanged; OFL-1.1 for the Geist font; none of the GPL
  family. Every relative link and heading anchor in the README, AGENTS.md and `docs/` resolves. gitleaks
  runs over the history again before the switch, whatever has been committed since.
- [x] **P11-04** Publish: make the private repository `vkorzavatykh/multi-tenant-saas-project-budgets`
  public (ADR-022, ADR-023), turn on secret scanning, push protection and Dependabot, and add the `main`
  ruleset with the CI checks required.
  AC: CI is green on `main` when the repository becomes public.
  Prepared 2026-12-29: P11-03, P11-05 and P11-06 are done. The switch and the settings are the owner's.
  Done 2026-12-29: the owner made the repository public with f356855 at its head, and CI (`verify` and
  `e2e`) is green on that commit. Secret scanning, push protection and Dependabot alerts are on, and no
  alert is open. The `main` ruleset requires `verify` and `e2e` from GitHub Actions and blocks deleting
  the branch and force-pushing to it. The repository's admin role may bypass it, so the owner's pushes
  to `main` still go in directly, and CI runs on them afterwards. gitleaks over the whole history, 64
  commits, again found no leaks.

Added on 2026-12-29 (owner's decision, ADR-023): the review (P11-03) and the publication (P11-04) move to
before Phase 8, and the repository is published as work in progress. P11-01 and P11-02 stay at the end.
Two tasks come before the switch:

- [x] **P11-05** Dependencies updated: ten weeks have passed since the last change.
  AC: `pnpm audit` reports no known vulnerability; `pnpm verify` and the journeys are green.
  Done 2026-12-29: `pnpm audit` listed 44 advisories (2 critical, 15 high), most of them in development
  tools and some in what runs: body-parser and multer under NestJS, Better Auth, React Router and
  nodemailer. Updated within their major versions: NestJS 12.7.6 with @nestjs/swagger 12.2.0, Better Auth
  1.7.32 with its NestJS package 2.8.1, nodemailer 10.6.11, React Router 8.5.5, Vite 8.3.8, Testcontainers
  12.2.4, shadcn 4.24.1, ESLint 10.17.0 and typescript-eslint 8.77.0; the indirect dependencies were
  resolved again to their patched releases. pg-boss stays (its schema is a migration, ADR-004), and so
  does the Stripe SDK (its API version is the fixtures'). drizzle-kit's schema loader pins an esbuild
  with an advisory, so `pnpm-workspace.yaml` gives it the esbuild drizzle-kit itself uses, and
  `pnpm db:generate` still finds no schema change. typescript-eslint's strict set gained
  `no-unsafe-class-instance-assignment`, switched off for the server, where NestJS's options and the DTOs
  are classes written as object literals. Result: no known vulnerabilities; `pnpm verify` passes (148
  unit and 257 integration tests), and the journeys pass against images built from this tree.
- [x] **P11-06** README for the published, unfinished state: the state of each milestone, what is built
  and what is only planned, how to run it, where the proofs are, the CI badge. P11-01 still writes the
  final README.
  AC: the README presents no M3 part as built; its links work.
  Done 2026-12-29: the state of each milestone in a table; billing among what is built; the system
  context without the M3 parts; the stack split into what is in the repository and what is planned; a
  table from claims to rules to the tests that prove them; the limitations. The status had still named
  billing as next.
