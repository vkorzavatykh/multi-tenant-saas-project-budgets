# Multi-Tenant SaaS: Project Budgets

> **Personal proof of concept.** A production-like multi-tenant SaaS, built as a personal proof of concept.
> It is not client work and not a commercial product. See [Disclaimer](#disclaimer).

## Status

**Milestone M1, the tenant-safe core, is complete** (2026-10-17). Of M2, the imports, background jobs and
alerts are done; billing is next. The design is agreed and the architecture is frozen
([decisions](docs/decisions.md)).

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
- **Web app:** sign-up and sign-in, organisations and their settings, members and invitations, clients,
  projects, people and rates, the dashboard with its alerts, the project page, imports and the audit
  log, under a strict Content Security Policy.
- **Running it:** `docker compose up --build` starts the stack and seeds two demo organisations with
  about 2,000 time entries ([runbook](docs/runbook.md) §3). `pnpm verify` runs CI's checks;
  `pnpm test:e2e` runs the browser journeys against the stack, which CI also does.

This README will describe the system in full as it gets built (P11-01).

## Overview

A small B2B SaaS in which agencies track project budgets: organisations and their members, projects with
budgets and effective-dated rates, time entries imported from CSV, consumed budget, burn rate and alerts.

The feature set is deliberately small. The project focuses on the parts of a SaaS that tend to break in
production, and each of them is meant to be backed by a test:

- tenant isolation, enforced by the application and by PostgreSQL row-level security;
- subscription billing with Stripe in test mode, including replayed and out-of-order webhooks;
- background jobs that recover when a worker stops halfway through;
- deterministic money calculations, with AI used only to explain results, never to compute them.

## Planned Stack

React (Vite) · NestJS · PostgreSQL · a durable job queue · Stripe (test mode) · Docker Compose ·
GitHub Actions · AWS CDK (S3 + CloudFront, ECS Fargate, RDS)

## Documentation

| Document | Contents |
|---|---|
| [Domain](docs/domain.md) | Glossary, data model, roles, the rules catalogue (each rule has an ID and a test), CSV format, calculations, plans |
| [Architecture](docs/architecture.md) | Milestones, system context, tenant context, background jobs, data, billing and AI flows, environments |
| [Decisions](docs/decisions.md) | Architecture decision log (ADR-001 … ADR-022) |
| [Security](docs/security.md) | Assets, trust boundaries, identities, tenant isolation in depth, threats |
| [Spike](docs/spike.md) | The architecture's riskiest claims, proven before the build, with the findings |
| [Backlog](docs/backlog.md) | Phases and tasks with acceptance criteria; task IDs appear in commit messages |
| [Runbook](docs/runbook.md) | Prerequisites, costs, local development, failure drills, AWS sessions |

## About the Author

By Volodymyr Korzavatykh, Senior Full-Stack Engineer at
[Frontward Solutions](https://frontward-solutions.com), as a Frontward Solutions proof of concept.

## Disclaimer

This repository is a production-like personal proof of concept, built to demonstrate the design and
engineering of a multi-tenant SaaS. It does not represent client work, it is not a commercial product, and
it is not a highly available production deployment. All data in it is synthetic.

## License

[MIT](LICENSE)
