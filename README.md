# Multi-Tenant SaaS: Project Budgets

[![CI](https://github.com/vkorzavatykh/multi-tenant-saas-project-budgets/actions/workflows/ci.yml/badge.svg)](https://github.com/vkorzavatykh/multi-tenant-saas-project-budgets/actions/workflows/ci.yml)

> **Personal proof of concept, in progress.** A production-like multi-tenant SaaS, built as a personal
> proof of concept. It is not client work and not a commercial product. See [Disclaimer](#disclaimer).

## Overview

A small B2B SaaS in which agencies track project budgets: organisations and their members, projects with
budgets and effective-dated rates, time entries imported from CSV, consumed budget, burn rate and alerts.

The feature set is deliberately small. The project focuses on the parts of a SaaS that tend to break in
production, and each of them is backed by a test:

- tenant isolation, enforced by the application and by PostgreSQL row-level security;
- subscription billing with Stripe in test mode, including replayed and out-of-order webhooks;
- background jobs that recover when a worker stops halfway through;
- money calculated in exact decimals, with the same totals whatever the order of the imports.

An AI explanation of the calculated figures is planned for the third milestone; it will explain results
and never compute them.

```mermaid
flowchart LR
    user([Agency user<br/>browser])
    subgraph system [Project Budgets]
        edge[Edge<br/>nginx]
        web[Web app<br/>React SPA, static files]
        api[API<br/>NestJS]
        worker[Worker<br/>NestJS]
        db[(PostgreSQL<br/>data + RLS + job queue)]
        files[(File storage<br/>uploaded CSV)]
    end
    stripe[Stripe<br/>test mode]
    mail[Email<br/>Mailpit]

    user -->|one origin| edge
    edge -->|everything else| web
    edge -->|/api/*| api
    api --> db
    api --> files
    worker --> db
    worker --> files
    user -->|checkout, billing portal| stripe
    stripe -->|webhooks| api
    worker -->|fetch subscription state| stripe
    api -->|invitations, verification| mail
```

The API and the worker are two processes of one NestJS codebase. PostgreSQL is the only stateful
service: it holds the data, enforces tenant isolation and stores the job queue, so a job is enqueued in
the same transaction as the change that causes it ([architecture](docs/architecture.md)).

## Status

The build runs in three milestones, and each ends with a working, tested system. The repository is
published while the third is still ahead
([ADR-023](docs/decisions.md#adr-023--publication-while-in-progress-before-m3)).

| Milestone | Scope | State |
|---|---|---|
| **M1** — tenant-safe core | Sign-up and sign-in, organisations, roles, invitations, tenant isolation, audit log, clients, projects, budgets, rates, consumption, CI, Docker Compose with demo data | Complete (2026-10-17) |
| **M2** — imports, jobs and billing | CSV imports in the worker, recalculation, alerts, failure tests, Stripe subscriptions and plan limits | Built and tested. Open: the manual lifecycle check against Stripe's test mode (P7-06) and the checkpoint (P7-07) |
| **M3** — AI and operations | AI explanations, a performance investigation on a large dataset, the AWS deployment with CDK | Not started. Designed in the documents; no code yet |

What is in the repository today:

- **Identity and tenancy:** sign-up with email verification, organisations, roles, invitations and the
  audit log. Tenant isolation is enforced by the application and by PostgreSQL row-level security, each
  proven by tests; the isolation suite covers every tenant endpoint.
- **Domain:** clients, projects with budgets, people, effective-dated rates, and stored valuation in
  exact decimals. The dashboard and project page show consumed %, burn rate and runway.
- **Imports and jobs:** CSV files are checked on upload and imported by a worker through pg-boss, one
  organisation's imports at a time and in upload order, each in one transaction with the recalculation
  it causes; a worker killed mid-import leaves nothing behind and the retry gives the same result. Rate
  changes recalculate their projects in a job. Budget alerts at 75, 90 and 100% are raised and resolved
  after every recalculation.
- **Billing:** Stripe Checkout and the billing portal for owners; a webhook endpoint that verifies the
  signature on the raw body and stores each event once; a worker that fetches the subscription's
  current state from Stripe, so a replayed or out-of-order event can't move it back; the free plan's
  limit of three active projects, checked under a lock when a project is created or reactivated. The
  tests run against a fake Stripe API that the real SDK talks to, and against a recorded test-mode
  subscription from its first payment to its cancellation.
- **Web app:** sign-up and sign-in, organisations and their settings, members and invitations, clients,
  projects, people and rates, the dashboard with its alerts, the project page, imports and the audit
  log, under a strict Content Security Policy.

Not built yet: the AI explanation (Phase 8), the performance investigation (Phase 9), the AWS deployment
(Phase 10), and the screenshots and recording (Phase 11). The [backlog](docs/backlog.md) lists every
task with its acceptance criteria, and the documents mark what belongs to M3.

## Running It

Docker, Node.js 24 (the exact version is in `.nvmrc`) and pnpm through Corepack are needed
([runbook §1](docs/runbook.md#1-prerequisites)). No account or key is.

```bash
cp .env.example .env        # placeholders for local development
pnpm install
docker compose up --build   # PostgreSQL, the migrations, the demo seed, API, worker, web app, Mailpit
```

The app is at <http://localhost:3000>, with two demo organisations and about 2,000 time entries. The
demo users, and which project shows what, are in the
[runbook §3](docs/runbook.md#3-local-development). Email goes to Mailpit at <http://localhost:8025>.
Billing stays off until Stripe test keys are set ([runbook §4](docs/runbook.md#4-billing-locally-m2)).

```bash
pnpm verify      # what CI's verify job runs: format, lint, typecheck, unit and integration tests, build
pnpm test:e2e    # the browser journeys, against the running stack
```

## Where the Proofs Are

Every rule in the [rules catalogue](docs/domain.md#5-rules-catalogue) has an ID, and a test that proves
a rule carries the ID in its name, so `grep -r IMP-05 apps packages e2e` finds the proof.

| Claim | Rule | Test |
|---|---|---|
| One organisation can't read or change another's records through any tenant endpoint, and a new tenant endpoint without a case fails the suite | TEN-03 | [isolation.integration.test.ts](apps/server/src/isolation.integration.test.ts) |
| Without a tenant context a query returns no rows, and a pooled connection carries no tenant into the next request | TEN-02, TEN-04 | [tenant-isolation](packages/db/src/tenant-isolation.integration.test.ts), [tenant-transaction](packages/db/src/tenant-transaction.integration.test.ts) |
| A worker killed in the middle of an import leaves nothing behind, and the retry equals an uninterrupted run | IMP-05 | [import-crash.integration.test.ts](apps/server/src/modules/imports/import-crash.integration.test.ts) |
| Imports uploaded at the same time give the result of running them one by one in upload order | IMP-06 | [import-concurrency.integration.test.ts](apps/server/src/modules/imports/import-concurrency.integration.test.ts) |
| A replayed or out-of-order Stripe event can't move a subscription back, and a duplicate delivery is stored once | BIL-02, BIL-03 | [stripe-event](apps/server/src/modules/billing/stripe-event.integration.test.ts), [stripe-webhook](apps/server/src/modules/billing/stripe-webhook.integration.test.ts) |
| Requests arriving together can't take the plan's last place twice | BIL-05 | [entitlements.integration.test.ts](apps/server/src/modules/billing/entitlements.integration.test.ts) |
| The same entries and rates give the same totals in any order | CALC-06 | [valuation.test.ts](apps/server/src/modules/valuation/valuation.test.ts) (property-based) |

## Stack

In the repository: React (Vite) · NestJS · PostgreSQL with row-level security · Drizzle · pg-boss ·
Better Auth · Stripe (test mode) · Docker Compose · GitHub Actions · Vitest, Testcontainers and
Playwright

Planned for M3: an OpenAI model behind a provider adapter · AWS CDK (S3 + CloudFront, ECS Fargate, RDS)

## Documentation

| Document | Contents |
|---|---|
| [Domain](docs/domain.md) | Glossary, data model, roles, the rules catalogue (each rule has an ID and a test), CSV format, calculations, plans |
| [Architecture](docs/architecture.md) | Milestones, system context, tenant context, background jobs, data, billing and AI flows, environments |
| [Decisions](docs/decisions.md) | Architecture decision log (ADR-001 … ADR-023) |
| [Security](docs/security.md) | Assets, trust boundaries, identities, tenant isolation in depth, threats |
| [Spike](docs/spike.md) | The architecture's riskiest claims, proven before the build, with the findings |
| [Backlog](docs/backlog.md) | Phases and tasks with acceptance criteria; task IDs appear in commit messages |
| [Runbook](docs/runbook.md) | Prerequisites, costs, local development, failure drills, AWS sessions |

## Limitations

- The third milestone is missing, as listed under [Status](#status). The rules for the AI explanation
  (AI-01 … AI-05) are written and have no tests yet.
- Nothing is hosted. The system runs locally with Docker Compose; the AWS environment will exist only
  for a capture session and is then destroyed.
- The scope is narrow on purpose: [domain §9](docs/domain.md#9-deliberately-out-of-scope) lists what is
  left out, and [architecture §12](docs/architecture.md#12-what-a-production-version-would-change) what
  a production version would change.

## About the Author

By Volodymyr Korzavatykh, Senior Full-Stack Engineer at
[Frontward Solutions](https://frontward-solutions.com), as a Frontward Solutions proof of concept.

## Disclaimer

This repository is a production-like personal proof of concept, built to demonstrate the design and
engineering of a multi-tenant SaaS. It does not represent client work, it is not a commercial product, and
it is not a highly available production deployment. All data in it is synthetic.

## License

[MIT](LICENSE)
