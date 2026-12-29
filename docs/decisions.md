# Architecture Decision Log

> **Status values:** `Accepted (owner)` = decided by the owner during planning · `Accepted` = agreed in the architecture review · `Proposed` = recommended, not yet agreed · `Open` = needs input · `Superseded`.
>
> **Architecture frozen on 2026-10-09** (Phase 1 review). From here on, an accepted ADR changes only when
> implementation proves it wrong. Then a new ADR supersedes or amends it, and the old one is marked
> accordingly; it isn't rewritten in place.

## Summary

| ADR | Decision | Status |
|-----|----------|--------|
| 001 | React single-page app built with Vite, not Next.js | Accepted (owner) |
| 002 | NestJS modular monolith: API and worker as two entry points of one codebase and one image | Accepted |
| 003 | PostgreSQL as the only stateful service | Accepted |
| 004 | A durable queue in PostgreSQL (pg-boss), jobs enqueued in the same transaction as the change | Accepted |
| 005 | Drizzle ORM with reviewed SQL migrations | Accepted |
| 006 | Tenant isolation: membership-verified tenant context plus PostgreSQL RLS, scoped to the transaction | Accepted |
| 007 | Database roles: owner for migrations, runtime role without RLS bypass; one narrow `SECURITY DEFINER` lookup | Accepted |
| 008 | Better Auth for identity; organisations, memberships, invitations and roles are our own tables | Accepted; verified by the spike ([P2-07](backlog.md#phase-2--repository-skeleton--spike)) |
| 009 | Web and API on one origin: the edge (Vite, nginx, CloudFront) forwards `/api/*`; typed client from OpenAPI | Accepted |
| 010 | Stripe as the subscription source of truth; webhooks stored, then processed by the worker | Accepted |
| 011 | Decimal arithmetic with no rounding inside calculations | Accepted |
| 012 | Valuation stored per entry and per project; recalculated by background jobs | Accepted |
| 013 | Fixed CSV format; idempotency by (organisation, source, external ID) | Accepted |
| 014 | File storage behind an adapter: local volume locally, S3 on AWS | Accepted |
| 015 | AI explains calculated facts only; provider adapter; schema and number validation; monthly limit | Accepted; provider: OpenAI; model chosen at the start of [M3](architecture.md#1-scope-and-milestones) |
| 016 | AWS CDK: web app on S3 + CloudFront; API and worker on ECS Fargate behind an internal ALB (CloudFront VPC origin); RDS; no NAT gateway; deployed from the workstation; run → capture → destroy | Accepted |
| 017 | Monorepo with pnpm workspaces and Turborepo | Accepted |
| 018 | Tests: Vitest, Testcontainers with real PostgreSQL, Playwright for a few journeys | Accepted |
| 019 | Email: Mailpit locally; on AWS, seeded users and email written to logs | Accepted |
| 020 | Until publication the repository is local only; checks run through `pnpm verify`; CI first runs on GitHub at publication | Superseded by ADR-022 |
| 021 | HTTPS on `budgets.frontward-solutions.com`, a delegated subdomain; CloudFront certificate in `us-east-1` | Accepted |
| 022 | A private GitHub repository during development, made public at publication; CI runs on every push | Accepted (owner); the time of publication amended by ADR-023 |
| 023 | The repository is published while in progress: after M2's code, before M3 | Accepted (owner) |

---

### ADR-001 — React single-page app built with Vite, not Next.js

- **Context.** The UI is forms, tables and a few charts, all behind sign-in, and a separate NestJS API
  already owns every business rule. Most SaaS work in the market uses React.
- **Decision.** A React single-page app built with Vite: React Router, TanStack Query, shadcn/ui and
  Tailwind CSS. It's built into static files, holds no business rules and talks only to the API.
- **Why.** Nothing in the app needs server rendering: there are no public pages to index, and a dashboard
  behind sign-in gains little from it. Next.js's server features (route handlers, server actions, server
  components) would form a second backend next to NestJS and split the logic. Static files need no runtime
  service, deploy to S3 + CloudFront, and keep the cookie flow simple (ADR-009).
- **Alternatives.** Next.js (the right choice with public, indexed pages or without a separate API; here it
  would add a server, cookie forwarding for server-side rendering and a second place for logic); Angular
  (the author's long-standing frontend framework, already shown in commercial work); TanStack Start or
  React Router framework mode (the same trade-off as Next.js).
- **Consequences.** A public marketing page with SEO, if ever needed, would be a separate static site. The
  first load downloads the JavaScript bundle; routes are code-split to keep it small.
- **History.** Next.js was the first choice during planning and was replaced on 2026-10-09, before the
  architecture review.

### ADR-002 — NestJS modular monolith with two entry points

- **Context.** Interactive requests and heavy jobs need separate execution, but not separate codebases.
- **Decision.** One NestJS project with `main.api.ts` and `main.worker.ts`, built into one image and started
  with different commands. Modules: auth, tenancy, organisations, catalog, rates, imports, valuation,
  alerts, billing, ai, audit, health.
- **Why.** A slow import can't affect API latency, and both processes always run the same domain code.
  Module boundaries keep the option of splitting later without paying for it now.
- **Alternatives.** Microservices (no team or scale reason here); jobs inside the API process (shares CPU
  and memory with requests); a separate worker codebase (duplicated domain code).
- **Consequences.** Both processes are deployed together from the same image version.

### ADR-003 — PostgreSQL as the only stateful service

- **Context.** The system needs relational data, tenant isolation, a durable queue and an audit log.
- **Decision.** PostgreSQL holds all of it. No Redis.
- **Why.** One service to run, back up and secure. Transactions span data, jobs and audit records. Fewer
  moving parts locally and on AWS.
- **Alternatives.** PostgreSQL + Redis (BullMQ, caching): a common setup, but nothing here needs it.
- **Consequences.** Queue throughput is bounded by PostgreSQL, which is far above this system's needs.
  Revisit if a cache or very high job volume ever becomes a requirement.

### ADR-004 — pg-boss, with jobs enqueued in the same transaction

- **Context.** A change and the job that follows it must be saved together; jobs must survive restarts and
  retry safely.
- **Decision.** pg-boss (current major version, pinned in [P2-01](backlog.md#phase-2--repository-skeleton--spike)). Jobs are enqueued through its Drizzle
  adapter inside the transaction of the change. Retries with exponential backoff, dead letter queues,
  idempotent handlers.
- **Why.** Atomic enqueue removes the dual-write problem (data committed, job lost, or the opposite)
  without an outbox table. pg-boss also provides scheduling, dead letter queues and queue policies.
- **Alternatives.** BullMQ + Redis: mature and popular, but enqueueing is a separate write to Redis, so
  atomicity would need a transactional outbox. graphile-worker: similar model, fewer built-in queue
  features.
- **Consequences.** The worker needs the same tenant discipline as the API (TEN-05). The spike ([P2-07](backlog.md#phase-2--repository-skeleton--spike))
  confirms the Drizzle adapter, transactional workers and per-organisation serialisation.

### ADR-005 — Drizzle ORM with reviewed SQL migrations

- **Context.** RLS needs a transaction-scoped setting on every query path, and the performance work needs
  to see the exact SQL.
- **Decision.** Drizzle ORM with the `node-postgres` driver. drizzle-kit generates SQL migrations, which are
  reviewed and committed. RLS policies, roles and grants are part of the migrations.
- **Why.** Queries map closely to SQL, so `EXPLAIN` output relates directly to the code. Transactions are
  explicit, and RLS policies can be declared next to the tables.
- **Alternatives.** Prisma (familiar, but RLS needs every query wrapped in a transaction through client
  extensions, and the SQL is less visible); Kysely (a good query builder with a smaller ecosystem);
  TypeORM.
- **Consequences.** Generated migrations are always read before they're committed. Anything drizzle-kit
  can't express (functions, grants) is added as hand-written SQL in the same migration.

### ADR-006 — Tenant isolation: verified context plus RLS

- **Context.** The most damaging SaaS bug is one tenant seeing another tenant's data, and a single missing
  `WHERE organisation_id = ...` is enough to cause it.
- **Decision.** Two independent layers. (1) The application takes the organisation from the URL, verifies
  the membership and sets the tenant context for the transaction with `set_config(..., true)`. (2) Every
  tenant table has an RLS policy that compares `organisation_id` with that setting. Repositories only use
  the request's transaction.
- **Why.** A bug in one layer is caught by the other. Transaction-local settings can't leak through the
  connection pool.
- **Alternatives.** Application filtering only (one forgotten filter leaks data); a schema or database per
  tenant (strong isolation, but heavy migrations and pooling for many small tenants).
- **Consequences.** Every request that touches tenant data runs in a transaction. The isolation suite
  (TEN-03) runs on every tenant endpoint, and a test adds a deliberately unfiltered query to prove that RLS
  alone still blocks it.

### ADR-007 — Database roles and the only RLS exception

- **Context.** RLS doesn't apply to table owners or to roles with `BYPASSRLS`.
- **Decision.** `app_owner` owns the schema and runs migrations only. API and worker connect as
  `app_runtime`: no `BYPASSRLS`, not an owner, insert-only on `audit_log`. The only code that reads across
  tenants is one `SECURITY DEFINER` function that maps a Stripe customer ID to an organisation ID; it
  returns that one value and nothing else.
- **Why.** RLS can't be bypassed by accident, and the single exception is small enough to review in full.
- **Alternatives.** A runtime role with `BYPASSRLS` for "system" jobs: simpler, but it reopens the whole
  problem for every job.
- **Consequences.** `FORCE ROW LEVEL SECURITY` is set on tenant tables as well, so the rules apply even if
  ownership changes by mistake. A test asserts that `app_runtime` has neither ownership nor `BYPASSRLS`.
  The function (`app.organisation_for_stripe_customer`, migration 0016) runs as `app_owner`, which FORCE
  holds to the policies too, so `subscriptions` has one read-only policy for `app_owner`; the function's
  `search_path` is fixed and only `app_runtime` may execute it. A test asserts it is the only `SECURITY
  DEFINER` function in the database.

### ADR-008 — Better Auth for identity, our own tables for tenancy

- **Context.** Writing authentication from scratch is slow and risky; hosted identity providers would hide
  the multi-tenant model this project is meant to show.
- **Decision.** Better Auth, mounted in the NestJS API, for users, sessions, email and password sign-in and
  email verification. Organisations, memberships, invitations and roles are our own tables and code.
- **Why.** Proven handling of passwords, sessions and rate limiting, while tenancy, RLS and permissions stay
  visible and under our control.
- **Alternatives.** Better Auth's organization plugin (less code, but its model would have to be fitted to
  RLS and our rules); Clerk or WorkOS (hosted, organisations built in, an external dependency);
  Auth.js (oriented to Next.js rather than a separate API); custom authentication.
- **Consequences.** The NestJS integration is a community package. The spike ([P2-07](backlog.md#phase-2--repository-skeleton--spike)) checks it with the
  pinned Better Auth version and the cookie flow through the edge proxy. If it fails, the fallback is mounting the
  Better Auth handler directly in NestJS without the package.

### ADR-009 — One origin for web and API

- **Context.** Session cookies, CSRF protection and CORS are simpler when the browser sees one origin.
- **Decision.** The browser loads the app and calls `/api/*` on the same origin. An edge forwards `/api/*`
  to the API: the Vite dev server in development, nginx in Docker Compose, CloudFront on AWS (an `/api/*`
  behaviour with caching disabled that forwards cookies, headers and query strings). Paths that aren't
  files fall back to `index.html`, for the web app only. The API publishes an OpenAPI document; a typed
  client is generated from it into `packages/contracts`.
- **Why.** First-party `HttpOnly`, `SameSite=Lax` cookies, no CORS configuration, the same URL layout in
  every environment, and type errors when web and API drift apart.
- **Alternatives.** A separate API origin (`api.…`) with CORS and cross-site cookie settings; tRPC (couples
  the client to TypeScript and hides the HTTP contract).
- **Consequences.** The deep-link fallback must not be a CloudFront custom error response: those apply to
  the whole distribution and would turn API errors into `index.html`. A CloudFront Function on the default
  behaviour does the rewrite instead, and nginx does the same locally.

### ADR-010 — Stripe as the subscription source of truth

- **Context.** Stripe delivers webhooks at least once and not necessarily in order.
- **Decision.** The webhook endpoint verifies the signature, stores the event by ID (duplicates ignored) and
  enqueues it in one transaction. The worker fetches the subscription's current state from Stripe and
  stores it. Checkout and the billing portal are Stripe-hosted.
- **Why.** Fetching the current state makes event order irrelevant; storing event IDs makes duplicates
  harmless; hosted pages keep card data out of the system entirely.
- **Alternatives.** Applying each event's payload in arrival order (breaks on out-of-order delivery);
  processing inside the webhook request (slow responses, retries during processing).
- **Consequences.** Processing costs one Stripe API call per event, which is fine at this volume. Tests use
  recorded event fixtures; a manual check uses the Stripe CLI and test clocks.

### ADR-011 — Decimal arithmetic, no rounding inside calculations

- **Context.** Money calculated with floating point drifts, and rounding at each step makes totals depend
  on the order of operations.
- **Decision.** `numeric` in PostgreSQL and a decimal library in TypeScript. Hours and rates have at most 2
  decimals, so a valued amount is exact with 4 decimals; sums are exact. Rounding (half up, 2 decimals)
  happens only for display (CALC-01).
- **Why.** Totals are exact and independent of order (CALC-06).
- **Alternatives.** Integer minor units (cents): works for money, but hours × rate would still need extra
  precision.
- **Consequences.** Amounts cross the API as decimal strings, never as JSON numbers.

### ADR-012 — Stored valuation, recalculated by jobs

- **Context.** Dashboards read consumption constantly; rates change rarely; imports change entries in
  batches.
- **Decision.** Each entry stores its `rate_id` and `valued_amount`; `project_totals` stores the sums.
  Imports revalue the entries they change; a rate change enqueues a recalculation of the affected projects.
  Each project's recalculation is one transaction (CALC-05). Burn rate is computed at read time from the
  stored amounts.
- **Why.** Reads are cheap and consistent; the expensive work happens in the worker; the stored rate shows
  exactly how each amount was derived.
- **Alternatives.** Computing everything at read time (simple, but slow at volume and inconsistent while
  rates change); a materialised view (refresh granularity is the whole view).
- **Consequences.** Totals can be briefly behind a rate change until its job finishes. The project page
  shows "recalculating" while a job for it is queued or running.

### ADR-013 — Fixed CSV format and idempotent imports

- **Context.** Agencies export time from different tools, and they re-export overlapping periods.
- **Decision.** One fixed CSV format ([domain](domain.md) §6). Rows are identified by (organisation,
  source, external ID); the source label is chosen at upload. Re-imports update changed rows and never
  delete.
- **Why.** Stable identity makes re-imports safe and corrections visible. A fixed format keeps the scope
  small.
- **Alternatives.** Identity by a hash of the row content (a corrected row would look like a new one);
  column mapping per source (more UI than value here).
- **Consequences.** Entries deleted in the source stay here; this is documented as a limitation.

### ADR-014 — File storage behind an adapter

- **Context.** Uploaded files must work the same way locally and on AWS.
- **Decision.** A storage interface with a local-volume implementation (Docker Compose) and an S3
  implementation (AWS). Keys are `org/{organisationId}/imports/{importId}.csv`. Files are never served by
  public URL; downloads go through the API (TEN-06).
- **Why.** Same behaviour in both environments without running an S3 emulator locally.
- **Alternatives.** An S3-compatible server locally (one more service); storing files in PostgreSQL (simple,
  but grows the database with data nobody queries).
- **Consequences.** The S3 implementation is covered by a small integration test that runs only when AWS
  credentials are available.

### ADR-015 — AI explains calculated facts only

- **Context.** AI is useful for explaining why numbers changed, and unreliable at producing the numbers.
- **Decision.** The system calculates the facts; AI only writes the explanation. Structured output against
  a JSON schema, no tools, every number checked against the facts, descriptions passed as untrusted data, a
  monthly limit and a 24-hour cache. A provider adapter hides the provider.
- **Why.** Wrong money figures can't come from AI; prompt injection through descriptions has nowhere to go;
  the cost has a hard ceiling.
- **Alternatives.** Letting AI query data through tools (more flexible, much larger attack surface);
  free-text output (can't be validated).
- **Consequences.** Some explanations will be rejected by validation; the UI handles "no explanation
  available".
- **Provider and model.** OpenAI, decided on 2026-10-09, with its structured outputs (JSON schema). The
  adapter stays: tests use a fake provider through it, and the provider can still be replaced. The model is
  chosen at the start of M3 by comparing two OpenAI models on quality and cost with a small evaluation
  set.

### ADR-016 — AWS deployment with CDK

- **Context.** The system has to run on AWS for a capture session, cheaply, and be easy to destroy.
- **Decision.** An AWS CDK app (TypeScript) in `infra/`:
  - the web app in a private S3 bucket behind CloudFront (Origin Access Control), with a CloudFront
    Function for deep links and a response headers policy for security headers;
  - `/api/*` from CloudFront to an **internal** ALB through a CloudFront VPC origin, so there is no public
    load balancer;
  - ECS Fargate services for the API and the worker in public subnets, with public IPs for outbound calls
    only and inbound traffic only from the ALB;
  - RDS PostgreSQL single-AZ in isolated subnets; S3 for uploads; Secrets Manager; no NAT gateway.

  Deployed from the workstation with `cdk deploy`, destroyed after each session.
- **Why.** S3 + CloudFront is the standard way to host a single-page app: no runtime for the UI and almost
  no cost. A VPC origin makes CloudFront the only public entry point without origin-verification headers.
  CDK keeps the whole repository in TypeScript. Without a NAT gateway the environment costs noticeably less
  per hour.
- **Alternatives.** A public ALB restricted to CloudFront's managed prefix list plus a secret origin header
  (the fallback if VPC origins turn out impractical in the pinned CDK version); an nginx container serving
  the app behind the ALB (simpler, less representative); private subnets with a NAT gateway or VPC
  endpoints for the tasks (closer to production, higher hourly cost); Terraform (shown in an earlier proof
  of concept by the same author); App Runner or Lambda; deployment from CI with OIDC (shown in the earlier
  proof of concept; not needed for short sessions).
- **Consequences.** Tasks have public IPs (outbound only), and traffic between CloudFront and the internal
  ALB is HTTP over the AWS network. Both are documented trade-offs, not production recommendations
  ([architecture](architecture.md) §12). CloudFront requires its certificate in `us-east-1`, so CDK deploys a small
  certificate stack there (ADR-021).

### ADR-017 — pnpm workspaces and Turborepo

- **Context.** Web, server, shared packages and infrastructure live in one repository.
- **Decision.** pnpm workspaces with Turborepo for task running and caching.
- **Why.** Minimal configuration; common in TypeScript monorepos; fast installs.
- **Alternatives.** Nx (more features, more configuration); npm workspaces without a task runner.
- **Consequences.** One lockfile; CI runs the same `turbo` tasks as the workstation.

### ADR-018 — Testing strategy

- **Context.** Most rules depend on PostgreSQL behaviour (RLS, constraints, transactions, locks), which
  mocks can't reproduce.
- **Decision.** Vitest for unit and integration tests; Testcontainers starts a real PostgreSQL for
  integration tests; Playwright covers a few end-to-end journeys (sign up → organisation → import →
  dashboard; invitation; checkout in test mode). Test names carry rule IDs.
- **Why.** The proof of a rule has to run against the real database.
- **Alternatives.** Jest (NestJS default; slower, more configuration); a shared test database (tests
  interfere with each other).
- **Consequences.** Integration tests need Docker, locally and in CI.

### ADR-019 — Email delivery

- **Context.** Verification and invitation emails must work locally without a real email provider.
- **Decision.** Locally, the API sends email over SMTP to Mailpit. On AWS, demo users are seeded as
  verified, and the email transport writes messages to the logs instead of sending them.
- **Why.** Real email delivery (SES with a verified domain, sandbox exit) adds setup that a short capture
  session doesn't need.
- **Alternatives.** Amazon SES in the sandbox with verified recipient addresses.
- **Consequences.** On AWS, invitations are demonstrated with the link from the logs or the UI.

### ADR-020 — Local repository until publication

> Superseded on 2026-10-15 by [ADR-022](#adr-022--private-github-repository-during-development).

- **Context.** The repository will be public, but it is published only after the implementation is done.
  Until then, the checks that CI will run still have to run somewhere.
- **Decision.** The repository stays local, with no remote, until publication. One command,
  `pnpm verify`, runs exactly the steps of the CI workflow, and it must be green before every commit that
  closes a task. The workflow file is checked with `actionlint`. At publication, the full history is pushed
  to a new public repository and the workflow runs on GitHub for the first time.
- **Why.** Nothing leaves the workstation before the owner decides to publish.
- **Alternatives.** A private GitHub repository during development, switched to public at publication: CI
  would run on every push and the code would be backed up off the machine, at the cost of putting the work
  on GitHub before it's finished.
- **Consequences.** No CI history exists before publication; the first run on GitHub has to be green before
  the repository is announced ([P11-04](backlog.md#phase-11--documentation-packaging-publication-m3)). Backups of the working copy are the owner's responsibility (for
  example Time Machine). GitHub secret scanning starts only at publication, so gitleaks over the whole
  history is part of the pre-publication review ([P11-03](backlog.md#phase-11--documentation-packaging-publication-m3)).

### ADR-021 — HTTPS on a delegated subdomain

- **Context.** The AWS environment needs a trusted certificate and a stable name for screenshots.
- **Decision.** `budgets.frontward-solutions.com`: a Route 53 hosted zone delegated from the parent domain
  with NS records; an ACM certificate in `us-east-1` (required for CloudFront), validated through DNS; an
  alias record to the CloudFront distribution. The internal ALB has no public name and no certificate.
- **Why.** The same proven delegation approach as an earlier proof of concept; nothing else on the parent
  domain changes.
- **Alternatives.** The default `*.cloudfront.net` hostname (HTTPS works, but it looks unfinished in
  screenshots); a new domain.
- **Consequences.** CDK is bootstrapped in `us-east-1` as well, and the certificate stack uses cross-region
  references. The NS records are added once at the start and removed before the hosted zone is deleted, to
  avoid a dangling delegation ([runbook](runbook.md) §6).

### ADR-022 — Private GitHub repository during development

> Amended on 2026-12-29 by [ADR-023](#adr-023--publication-while-in-progress-before-m3): the repository is
> made public before the implementation is finished. The rest of this decision stands.

- **Context.** ADR-020 kept the repository on the workstation until publication. With Phase 2 done, the
  owner wants a copy off the machine, and CI running on GitHub long before the repository is published.
- **Decision.** From 2026-10-15 the repository is the private GitHub repository
  `vkorzavatykh/multi-tenant-saas-project-budgets`. The workflow runs on every push to `main` and on pull
  requests. `pnpm verify` still runs exactly the workflow's steps and must be green before every commit
  that closes a task. At publication the repository is made public ([P11-04](backlog.md#phase-11--documentation-packaging-publication-m3)).
- **Why.** An off-machine copy of the work, and CI on GitHub-hosted runners (Testcontainers on Linux
  among them) checked continuously, so the first public run isn't the first run.
- **Alternatives.** Keeping ADR-020 (nothing leaves the workstation before publication, no CI history);
  a public repository now (unfinished work in public, and the pre-publication review skipped).
- **Consequences.** GitHub's secret scanning needs a paid plan for private repositories, so the gitleaks
  pre-commit hook stays the guard until publication, and gitleaks over the whole history stays part of the
  pre-publication review ([P11-03](backlog.md#phase-11--documentation-packaging-publication-m3)). The repository's
  history, including commit author emails, is visible on GitHub to anyone given access, and public after
  publication. CI uses Actions minutes from the account's private-repository allowance. Pushing is
  something the owner asks for; nothing is pushed automatically.

### ADR-023 — Publication while in progress, before M3

- **Context.** ADR-022 keeps the repository private until the implementation is done, with publication as
  the last task of Phase 11. The build paused on 2026-10-17 with M1 complete and M2 built up to its manual
  Stripe check ([P7-06](backlog.md#phase-7--billing-m2)) and its checkpoint. M3 (the AI explanation, the
  performance investigation and the AWS deployment) hasn't started and has no date. Until it is done,
  nothing of the two finished milestones can be shown.
- **Decision.** The owner makes the repository public before M3, as work in progress. The pre-publication
  review and the publication itself ([P11-03, P11-04](backlog.md#phase-11--documentation-packaging-publication-m3))
  are brought forward; the final README, the screenshots and the video (P11-01, P11-02) stay at the end.
  Three conditions hold at the switch: the review has passed, `pnpm audit` reports no known vulnerability
  (P11-05), and CI is green on `main`. Until the final README, the README says what is built and what is
  only planned (P11-06). From the switch on, the rest is built in public.
- **Why.** Each milestone ends with a working, tested system
  ([architecture §1](architecture.md#1-scope-and-milestones)), so M1 and M2 can be read and run without M3,
  and every rule of theirs has its test today. Waiting for M3 adds nothing to them.
- **Alternatives.** Keeping ADR-022 (nothing unfinished in public, but the finished milestones stay unseen
  for as long as M3 takes); a second, public repository holding a snapshot (two histories to keep in step,
  and the history that ties each commit to a task is lost).
- **Consequences.** Every commit is public as soon as it is pushed. The gitleaks hook is joined by GitHub's
  secret scanning and push protection from the day of the switch, and Dependabot runs from then on, not
  from the end of the project; CI has to stay green on `main` while the work goes on. The unfinished parts
  are visible: the documents mark them with their milestone, and the README's status changes with every
  milestone. The open tasks of Phase 7 and Phases 8–11 keep their order. Changing the visibility remains
  the owner's action ([AGENTS.md](../AGENTS.md)).
