# Architecture

> Decisions referenced as ADR-nnn are in [decisions.md](decisions.md); rules referenced by ID are in
> [domain.md](domain.md).

## 1. Scope and milestones

A modular monolith in TypeScript. The UI is a React single-page app built with Vite and served as static
files. A NestJS server runs as two processes from one codebase: the **API**, which handles requests, and
the **worker**, which runs background jobs. PostgreSQL is the only stateful service: it holds the data,
enforces tenant isolation through row-level security (RLS) and also stores the job queue. The browser sees
one origin: an edge (nginx locally, CloudFront on AWS) serves the app and forwards `/api/*` to the API.
Locally, everything starts with `docker compose up`. On AWS, a CDK app puts the web app on S3 behind
CloudFront and the API and worker on ECS Fargate with RDS PostgreSQL for a capture session, and then the
environment is destroyed.

The build runs in three milestones, and each one ends with a working, tested system:

| Milestone | Scope |
|---|---|
| **M1** — tenant-safe core | Sign-up and sign-in, organisations, roles, invitations, tenant isolation (RLS), audit log, clients, projects, budgets, rates, consumption, CI, Docker Compose with demo data |
| **M2** — imports, jobs and billing | CSV imports in the worker, recalculation, alerts, failure tests, Stripe subscriptions and plan limits |
| **M3** — AI and operations | AI explanations, the performance investigation, the AWS deployment |

The documents mark parts that arrive in a later milestone with its name, for example "(M3)".

## 2. System context

```mermaid
flowchart LR
    user([Agency user<br/>browser])
    subgraph system [Project Budgets]
        edge[Edge<br/>nginx locally, CloudFront on AWS]
        web[Web app<br/>React SPA, static files]
        api[API<br/>NestJS]
        worker[Worker<br/>NestJS]
        db[(PostgreSQL<br/>data + RLS + job queue)]
        files[(File storage<br/>local volume / S3)]
    end
    stripe[Stripe<br/>test mode]
    ai[AI provider]
    mail[Email<br/>Mailpit locally]

    user -->|HTTPS, one origin| edge
    edge -->|everything else| web
    edge -->|/api/*| api
    api --> db
    api --> files
    worker --> db
    worker --> files
    user -->|checkout, billing portal| stripe
    stripe -->|webhooks| api
    worker -->|fetch subscription state| stripe
    worker -->|explain facts| ai
    api -->|invitations, verification| mail
```

| Element | Responsibility |
|---|---|
| Edge | One origin for the browser: serves the web app, forwards `/api/*` to the API, sets security headers |
| Web app | Pages and forms, built into static files. No server, no database access, no business rules |
| API | Authentication, the tenant context, permissions, validation, writes, enqueueing jobs, Stripe webhooks |
| Worker | Imports, recalculations, Stripe event processing, AI explanations |
| PostgreSQL | All state: domain data, auth tables, the job queue, the audit log |
| File storage | Uploaded CSV files only |
| Stripe | Checkout, the billing portal, the subscription source of truth (BIL-02) |
| AI provider | OpenAI. Turns facts into an explanation (M3). Behind an adapter, so it can be swapped (ADR-015) |

## 3. Repository layout

```text
apps/
  web/                 React single-page app (Vite); nginx/ holds the local edge configuration
  server/              NestJS
    src/main.api.ts      entry point: HTTP API
    src/main.worker.ts   entry point: job worker (no HTTP except health)
    src/main.migrate.ts  entry point: one-off migrate task (as app_owner)
    src/main.seed.ts     entry point: one-off demo seed (as app_runtime; users through Better Auth)
    src/modules/         auth, tenancy, organisations, catalog, rates, imports,
                         valuation, alerts, billing, ai, audit, health
packages/
  db/                  Drizzle schema, SQL migrations, RLS policies, roles, large-seed script
  contracts/           OpenAPI document and the generated typed client used by web
  config/              shared TypeScript and lint configuration
e2e/                   Playwright journeys against the running Compose stack
infra/                 AWS CDK app (M3)
docs/                  domain, architecture, decisions, security, runbook, investigations
Dockerfile             the server image (API, worker, migrate) and the web image (nginx)
docker-compose.yml
```

pnpm workspaces and Turborepo run the tasks (ADR-017). API and worker are built into **one container
image** and started with different commands, so they always run the same domain code (ADR-002).

## 4. Request path and the tenant context

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Edge (nginx / CloudFront)
    participant A as API (NestJS)
    participant P as PostgreSQL
    B->>W: GET /api/orgs/{orgId}/projects (session cookie)
    W->>A: /api/* forwarded unchanged (same origin)
    A->>A: auth guard: session → user ID
    A->>P: BEGIN
    A->>P: set_config('app.user_id', user, true)
    A->>P: SELECT role FROM memberships WHERE organisation_id = orgId
    alt no membership
        A-->>B: 404 (TEN-01)
    else member
        A->>P: set_config('app.organisation_id', orgId, true)
        A->>A: permission check for the role (ACC-01)
        A->>P: queries (RLS filters every row by app.organisation_id)
        A->>P: COMMIT
        A-->>B: 200
    end
```

- The organisation ID in the URL is only a **request**. It becomes the tenant context after the membership
  check (TEN-01).
- `set_config(..., true)` is transaction-local, so the setting disappears at `COMMIT` or `ROLLBACK` and a
  pooled connection can't leak it into the next request (TEN-04, ADR-006).
- Tenant routes live under `/api/orgs/{organisationId}/…` (`@TenantController`), and every one declares
  the permission it needs (`@RequirePermission`, ACC-01); a route without one fails closed. Each request
  runs in one transaction, opened by `TenantInterceptor` and kept in `TenantContext` (`AsyncLocalStorage`)
  together with the organisation, the user and their role. Repositories always take that transaction,
  never the pool: an ESLint rule stops `*.repository.ts` files from importing `pg` or the database
  module.
- RLS policies compare `organisation_id` with `nullif(current_setting('app.organisation_id', true), '')`.
  Without a context the value is null (or empty, on a pooled connection that had one in an earlier
  transaction), so no row matches (TEN-02).
- The membership query itself runs before the tenant is known. The `memberships` policy therefore also
  allows rows where `user_id = app.user_id`, but only while no organisation is set, so inside a tenant an
  unfiltered query still returns that tenant's rows alone (details in [security](security.md) §4).
- A non-member, an unknown organisation and a malformed ID all get the same 404 (TEN-01); a member
  without the permission gets 403 (ACC-01).
- Routes outside an organisation (`@UserController`: listing and creating organisations, accepting an
  invitation) run in a transaction with only the user set: `app.user_id` and the verified
  `app.user_email`, which RLS uses for the user's own memberships and the invitations addressed to them
  ([security](security.md) §4).
- Responses for other organisations' records are 404, never 403, so they don't confirm that a record
  exists (TEN-03).

Holding a transaction for the whole request costs a pooled connection per request in flight. That's
acceptable here: requests are short, and anything slow runs in the worker.

## 5. Background jobs

pg-boss keeps the queue in its own PostgreSQL schema (ADR-004). A job is enqueued **inside the same
transaction** as the change that needs it, through pg-boss's Drizzle adapter. If the transaction rolls back,
the job disappears with it, so there's no "data saved, job lost" and no separate outbox.

| Queue | Enqueued by | Payload | Runs | Retries |
|---|---|---|---|---|
| `import.process` | Upload (API) | `organisationId`, `importId` | One at a time per organisation (IMP-06) | 3, exponential backoff, then dead letter |
| `project.recalculate` | Rate change (API) | `organisationId`, `projectIds` | One at a time per organisation (IMP-06) | 3, then dead letter |
| `billing.stripe-event` | Webhook (API) | `eventId` | One at a time per Stripe customer | 5, then dead letter |
| `ai.explain` | User request (API) | `organisationId`, `projectId`, `requestId` | Parallel | None: a failure shows as unavailable (AI-05) |

How a job runs:

1. The worker opens a transaction and sets `app.organisation_id` from the payload (TEN-05). Records are
   loaded through RLS, so an ID from another organisation simply isn't found.
2. It does the work, writes the result and completes the job in the same transaction, passing the
   transaction to `boss.complete` through pg-boss's Drizzle adapter. Either the writes and the completion
   both commit or neither does ([spike](spike.md) §3).
3. Handlers are idempotent: a retry after a crash gives the same result (IMP-05).

The "one at a time per organisation" rule is enforced inside the transaction with a PostgreSQL advisory
lock on the organisation, so it holds even if the queue configuration changes. A pg-boss queue policy
can't replace it: a policy applies to one queue, and imports and recalculations are two ([spike](spike.md)
§3).

Upload order (IMP-06) comes from the queue: `import.process` uses pg-boss's `key_strict_fifo` policy with
the organisation as the key, so one organisation's imports are fetched one at a time in the order they
were sent, and other organisations' imports aren't held up. Under that policy a *failed* job holds back the
key's later jobs, so the handler never lets an import's job end failed for the import's own reasons: a
file it can't read as an import, or the last of its retries, records the import as `failed` with a
message and completes the job in the same transaction. Only if recording the failure fails too does the
job fail and dead-letter, and then the organisation's imports wait until it is cleared ([runbook](runbook.md)
§5). The import marks itself `running` in a short transaction of its own first, so the history shows it
while the main transaction works.

`billing.stripe-event` starts without a tenant. The handler resolves the organisation through one narrow
`SECURITY DEFINER` function (Stripe customer ID → organisation ID) and then continues under that tenant's
context. No runtime code path bypasses RLS (ADR-007).

### Import, step by step (IMP-01 … IMP-09)

```mermaid
sequenceDiagram
    participant A as API
    participant S as File storage
    participant P as PostgreSQL
    participant K as Worker
    A->>S: store file at org/{orgId}/imports/{importId}.csv
    A->>P: BEGIN, INSERT imports (status=queued), enqueue import.process, COMMIT
    K->>P: BEGIN, tenant context, advisory lock (organisation)
    K->>S: read and parse the file (streaming, limits IMP-08)
    K->>P: validate rows, write import_row_errors
    K->>P: upsert valid rows by (source, external_id) (IMP-01, IMP-02)
    K->>P: revalue changed entries, recalculate affected projects, evaluate alerts
    K->>P: UPDATE imports (status=done, counts), COMMIT
```

Everything after the lock happens in one transaction: either the whole import and its recalculation are
visible, or none of it is (IMP-05, CALC-05).

## 6. Data

- **PostgreSQL 17 or newer**, the same major version locally and on RDS.
- **Schemas:** `app` (domain tables), `auth` (auth library tables), `pgboss` (queue). pg-boss's tables are
  installed by `app_owner` through a migration, and pg-boss runs with its own migrations turned off, so the
  runtime changes no schema ([spike](spike.md) §3).
- **Roles** (ADR-007):

  | Role | Used by | Can |
  |---|---|---|
  | `app_owner` | Migrations only | Owns the tables and policies. Never used by the API or worker |
  | `app_runtime` | API and worker | Data manipulation on `app`, `auth` and `pgboss` tables; insert-only on `audit_log`; no `BYPASSRLS`, not a table owner, so RLS always applies |

  Both roles are created by the PostgreSQL init script, not by migrations, because `app_owner` can't
  create roles ([security](security.md) §3).

- **Migrations:** Drizzle schema → generated SQL, reviewed by hand and committed, then applied by a one-off
  `migrate` container as `app_owner` (ADR-005). RLS policies and grants live in the same migrations.
- **Valuation is stored** (ADR-012): every time entry keeps the rate it was valued with and its
  `valued_amount`; `project_totals` keeps the sums. Recalculation rewrites both in one transaction, in
  SQL with `numeric` arithmetic; the pure TypeScript functions state the same rules, and a property test
  checks that the two agree. A rate change marks the affected projects
  as recalculating (`project_totals.stale_since`) and enqueues `project.recalculate` in its own
  transaction; until the job has run, the projects keep their previous valuation, whole, and the read
  models say they're recalculating. Deleting a rate only marks it deleted, so its entries keep their
  amounts until the job revalues them; the job then removes it (CALC-05). Any recalculation of a project,
  an import's included, clears its mark.
- **Alerts** are evaluated at the end of every recalculation of a project, in its transaction, and when
  its budget changes: a threshold reached gets an open alert, an open alert no longer reached is resolved
  (ALR-01, ALR-02). A partial unique index keeps one open alert per project and threshold.
- **Indexes** planned from the start: the unique import key (`organisation_id`, `source`, `external_id`)
  and (`organisation_id`, `project_id`, `work_date`) for consumption and burn-rate queries. Anything beyond
  that is added only when the performance investigation shows it's needed ([P9](backlog.md#phase-9--performance-investigation-m3)).

## 7. Billing flow

```mermaid
sequenceDiagram
    participant O as Owner (browser)
    participant A as API
    participant St as Stripe
    participant P as PostgreSQL
    participant K as Worker
    O->>A: POST /billing/checkout
    A->>St: create Checkout Session (customer, metadata.organisation_id)
    A-->>O: redirect to Stripe Checkout
    St->>A: webhook (signed)
    A->>A: verify signature on the raw body (BIL-04)
    A->>P: BEGIN, INSERT stripe_events ON CONFLICT DO NOTHING, enqueue if new, COMMIT (BIL-03)
    A-->>St: 200
    K->>St: retrieve the subscription (current state)
    K->>P: tenant context, upsert subscriptions, audit (BIL-02)
```

- Starting checkout runs under the organisation's billing lock (an advisory lock of its own, so imports
  don't hold it up): the first checkout creates the organisation's Stripe customer and its
  `subscriptions` row, later ones reuse them. A previous checkout that is still open is expired, so only
  one can be paid; one already paid for a subscription not yet confirmed here refuses the new checkout,
  as does a subscription that hasn't ended (BIL-07).
- Without `STRIPE_SECRET_KEY` the API starts with billing switched off: the billing endpoints answer
  503 and everything else works, as in CI.
- The worker resolves the organisation through `app.organisation_for_stripe_customer()`, then works in
  one transaction under the tenant context and the billing lock: it claims the event (`processed_at`, so a
  second job for it does nothing, BIL-03), lists the customer's subscriptions from Stripe, takes the newest
  that hasn't ended, checks that its metadata names the same organisation, stores status, period end and
  scheduled cancellation, writes `subscription.changed` to the audit log if anything changed (actor: none)
  and completes the job. Fetching under the lock that checkout also takes means a state fetched earlier
  can't overwrite one fetched later.
- The webhook handler only verifies, stores and enqueues, so Stripe gets a quick 200. It keeps the
  events that can change a subscription (`checkout.session.completed`, `customer.subscription.*`,
  `invoice.paid`, `invoice.payment_failed`) and acknowledges the rest without storing them. The job
  carries the event ID and the Stripe customer it names; `stripe_events` has no RLS, since it holds no
  tenant data until the worker resolves the customer.
- The worker never trusts the event's copy of the subscription. It fetches the current state from Stripe,
  so the order of events doesn't matter (BIL-02).
- Plan changes and cancellations happen in the Stripe billing portal; the same webhook path picks them up.
- The effective plan (BIL-01) is computed from `subscriptions` whenever a limit is checked. Creating or
  reactivating a project takes the billing lock first and counts the active projects in the same
  transaction, so concurrent requests take turns for the last place, and so does a plan change the
  worker applies (BIL-05). Over the limit, the API answers 409 with the reason; nothing else checks the
  plan, so after a downgrade everything keeps working except adding active projects (BIL-06). `GET
  /billing` reports the plan and its use to every member, and the projects page says when the places
  are taken.
- What the app sells lives in Stripe, created by `pnpm stripe:setup` ([runbook](runbook.md) §4): the Pro
  product under a fixed ID, its monthly price under a lookup key, and a billing portal configuration
  marked by metadata. The API finds them the same way, so no Stripe object IDs are configured.

## 8. AI explanation flow (M3)

1. A user asks for an explanation of one project. The API checks the plan and the monthly count (AI-04)
   and enqueues `ai.explain`.
2. The worker builds the **facts** with SQL under the tenant context: consumption per week for the last
   8 weeks, the largest contributors by person, rate changes in the period, open alerts, unvalued hours,
   and a sample of recent entry descriptions (marked as untrusted quoted data, AI-03).
3. It hashes the facts. An explanation with the same hash from the last 24 hours is reused (AI-04).
4. The provider adapter sends the facts with a fixed instruction and a JSON schema. No tools are enabled.
5. The response is checked against the schema and every number in it is matched against the facts
   (AI-02). Only a valid explanation is stored and shown.

The provider is OpenAI; the model is chosen at the start of M3 from the evaluation set (ADR-015).

## 9. Web application

- A React single-page app built with Vite: React Router for pages, TanStack Query for server state, UI from
  shadcn/ui components and Tailwind CSS (ADR-001). The build is static files; nothing runs on a server for
  the UI.
- All API calls go to `/api/*` on the same origin. The edge forwards them to the API, so the session cookie
  is first-party and there's no CORS (ADR-009). In development, the Vite dev server does the forwarding.
- Deep links work through a fallback to `index.html` for paths that aren't files. The fallback applies to
  the web app only, never to `/api/*`, so API errors stay JSON.
- A typed client generated from the API's OpenAPI document keeps web and API in step. The API serves the
  document at `/api/openapi.json`; the build regenerates it and the client (`packages/contracts`) before
  the web app is type-checked, so a changed API contract fails the web app's typecheck.
- The UI hides what the user may not do from the `permissions` the API sends with each organisation,
  computed from the same matrix it enforces, so the web app keeps no copy of it (ACC-01).
- The CSP allows styles from files only (`style-src 'self'`, [security](security.md) §5), and the app
  keeps to it rather than relaxing it: `'unsafe-inline'` would let injected markup bring its own CSS, and
  a nonce would need every HTML response rewritten at the edge. Components that inject `<style>` elements
  at run time, such as the scroll lock behind Radix's Dialog, Select and DropdownMenu, toast libraries or
  shadcn's chart wrapper, are therefore not used. The browser provides the same behaviour natively:
  confirmations use the modal `<dialog>` element (`ConfirmProvider` and `useConfirm()`), choices use
  `<select>`, and menus or popovers, when needed, the Popover API. Tailwind classes, SVG attributes and
  React's `style` prop (set through the CSSOM) are unaffected. Any console error fails a Playwright
  journey, so a component that breaks the policy fails CI.
- Page tests run in jsdom with Testing Library against a fake `fetch` that records every request, so a
  test sees the exact calls a page makes to the API and to Better Auth.

| Page | Purpose |
|---|---|
| Sign up, sign in, verify email, accept invitation | Identity |
| Organisation switcher, create organisation | Tenancy |
| Dashboard | Projects with consumed %, burn rate, runway, open alerts |
| Project | Budget, weekly consumption chart, rates, entries (paginated), unvalued hours, AI explanation |
| Clients, people and rates | Catalogue management |
| Imports | Upload, history, row errors |
| Members | Members, roles, invitations |
| Organisation settings | Name, time zone, and the currency until the first rate exists (owners) |
| Billing | Plan, limits, checkout, billing portal |
| Audit log | Changes, newest first |

## 10. Observability

- Structured JSON logs (pino) with `request_id`, `organisation_id`, `user_id` and, in the worker, `job_id`
  and queue name. No request bodies, tokens or descriptions in logs.
- Health endpoints: `/health/live` (process up) and `/health/ready` (database reachable, migrations
  applied). The API serves them under its `/api` prefix (`/api/health/ready`), because the edge forwards
  `/api/*` unchanged; the worker serves them without a prefix on an internal port.
- Job state (queued, active, failed, dead letter) is visible through pg-boss tables; a small read-only admin
  page or a SQL script in the runbook is enough.

## 11. Environments

### Local (Docker Compose)

| Service | Purpose | Port |
|---|---|---|
| `postgres` | PostgreSQL with both roles created on start | 5432 |
| `migrate` | One-off: applies migrations as `app_owner` | — |
| `seed` | One-off: two demo organisations with users, projects, rates and entries | — |
| `api` | API | 3001 |
| `worker` | Worker | — |
| `web` | nginx: the built web app, the `/api` proxy, the deep-link fallback and security headers, mirroring CloudFront | 3000 |
| `mailpit` | Catches outgoing email | 8025 (UI) |

For UI work, `pnpm dev` runs the Vite dev server on port 5173 with the same `/api` proxy and hot reload.
Stripe webhooks reach the local API through `stripe listen` (Stripe CLI), run when billing is being worked
on. Uploaded files live on a named volume (`files`, at `FILE_STORAGE_DIR`) that the API and the worker
both mount; nginx accepts request bodies up to 11 MB for `/api` and answers anything larger with JSON.

### AWS (M3, ADR-016)

```mermaid
flowchart LR
    internet([Internet]) -->|HTTPS| cf[CloudFront<br/>budgets.frontward-solutions.com]
    cf -->|default behaviour| site[(S3: web app<br/>private, OAC)]
    cf -->|/api/* through a VPC origin| alb
    subgraph vpc [VPC, 2 AZs, no NAT gateway]
        subgraph isolated [Isolated subnets]
            alb[Internal ALB]
            rds[(RDS PostgreSQL<br/>single-AZ)]
        end
        subgraph public [Public subnets]
            apit[Fargate: api]
            workt[Fargate: worker]
        end
    end
    alb --> apit
    apit --> rds
    workt --> rds
    apit --> uploads[(S3: uploads)]
    workt --> uploads
    apit -.-> sm[Secrets Manager]
    workt -.-> sm
```

- **CloudFront is the only public entry point.** The default behaviour serves the web app from a private S3
  bucket through Origin Access Control; a CloudFront Function rewrites paths that aren't files to
  `/index.html` (deep links). The `/api/*` behaviour forwards everything (cookies, headers, query string,
  body) to the API with caching disabled. A response headers policy sets HSTS, CSP and the other security
  headers ([security](security.md) §5).
- **The ALB is internal**, in isolated subnets, and reachable only through a CloudFront VPC origin: its
  security group allows only CloudFront's service-managed security group. There is no public load
  balancer. The certificate for `budgets.frontward-solutions.com` is in ACM in `us-east-1`, as CloudFront
  requires (ADR-021).
- **API and worker tasks** run in public subnets with public IPs, used only for outbound calls (Stripe, the
  AI provider, ECR, Secrets Manager); inbound traffic is allowed only from the ALB's security group. This
  avoids a NAT gateway; the trade-off is recorded in ADR-016 and [security](security.md).
- RDS sits in isolated subnets and accepts connections only from the API and worker security groups.
- CDK builds the server image and pushes it to the CDK asset repository in ECR, uploads the web build to S3
  and invalidates CloudFront. Migrations and the demo seed run as one-off ECS tasks.
- Deployed from the workstation with `cdk deploy`, used for a capture session, then `cdk destroy`
  ([runbook](runbook.md) §6).

## 12. What a production version would change

Multi-AZ RDS with point-in-time recovery checked by restore drills; private subnets with VPC endpoints or a
NAT gateway for the tasks; a WAF on CloudFront; HTTPS between CloudFront and the internal ALB; email through Amazon SES with a verified domain; autoscaling for the API and
the worker separately; metrics, traces and alarms (OpenTelemetry, CloudWatch); MFA and SSO; partitioning
`time_entries` by organisation or date once volumes require it; a read replica for heavy reports.
