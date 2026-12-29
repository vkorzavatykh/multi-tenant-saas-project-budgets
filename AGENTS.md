# Working Rules

Rules for anyone changing this repository, including AI coding agents.

## Before changing anything

- Read [README.md](README.md), [docs/domain.md](docs/domain.md), [docs/architecture.md](docs/architecture.md),
  [docs/decisions.md](docs/decisions.md) and [docs/security.md](docs/security.md).
  [docs/backlog.md](docs/backlog.md) lists the tasks in order, with acceptance criteria;
  [docs/runbook.md](docs/runbook.md) has the commands.
- The architecture is frozen. Follow the accepted ADRs. If an implementation needs a different decision,
  stop and propose a superseding ADR first; don't rewrite an accepted ADR in place and don't work around it
  silently.
- Work on one backlog task at a time, in the backlog's order, unless the owner says otherwise.

## Rules

- This is a personal proof of concept whose **whole history is public** once the owner publishes it, and
  from then on every commit is public as soon as it is pushed (ADR-023). Never commit secrets, real email
  addresses, account IDs or `.env`; only `.env.example` with placeholders. The pre-commit hook runs
  gitleaks; never bypass it with `--no-verify`.
- The repository is a **private** GitHub repository until the owner makes it public (ADR-022, ADR-023).
  Push only when the owner asks, and never change its visibility: making it public is P11-04, and it is
  the owner's action.
- **Tenant isolation:** every tenant table gets `organisation_id`, the RLS policy from `tenantPolicy()`
  (`USING` and `WITH CHECK`), forced RLS and grants for `app_runtime`, all in the same migration. Its
  foreign keys to other tenant tables include `organisation_id`. Catalogue tests in `packages/db` fail
  when any of this is missing. Every new tenant endpoint
  is added to the isolation suite (`apps/server/src/isolation.integration.test.ts`); the route-coverage
  test enforces it.
- Repositories use the request or job transaction from the context, never the connection pool directly.
- Money and hours are decimals end to end; amounts cross the API as strings (ADR-011).
- A test that proves a rule from [docs/domain.md](docs/domain.md) carries the rule ID in its name
  (`IMP-05 …`). A rule isn't done without its test.
- **Pin everything:** exact dependency versions plus the lockfile, container base images by exact version,
  GitHub Actions by full commit SHA with the version in a comment, pre-commit hooks by commit SHA.
- Node.js comes from `.nvmrc` (`nvm use`); pnpm comes through Corepack, with the version in
  `package.json#packageManager`.
- Generated migrations are read before they're committed.
- Stay within scope: [docs/domain.md](docs/domain.md) §9 lists what is deliberately left out. Ideas beyond
  the scope go into a "Future improvements" section of the README; don't implement them.
- Documentation changes with the code: when a command, script or behaviour changes, update
  [docs/runbook.md](docs/runbook.md) and any other affected document in the same commit.
- Never run `cdk deploy` or `cdk destroy` against AWS without the owner's explicit go-ahead in the current
  session.

## Commits

- Commit after each finished backlog task. Push only when the owner asks.
- The subject starts with the task ID: `P2-01: monorepo skeleton`. A larger task may take a few commits,
  each with the same ID.
- When a task's acceptance criteria are met, tick it in [docs/backlog.md](docs/backlog.md) in the same
  commit.
- The commit identity is set in this repository's Git configuration; don't change it.

## Checks before every commit

```bash
nvm use              # Node.js version from .nvmrc
pnpm verify          # exactly what CI's verify job runs: its steps in .github/workflows/ci.yml, in order
actionlint           # the CI workflow
```

The pre-commit hook (gitleaks and file hygiene) runs on every commit. After a fresh clone, run
`pre-commit install` once.
