# Runbook, Prerequisites and Costs

> Commands are the **planned** interface; script names and flags are settled during implementation and
> this file is updated with them.

## 1. Prerequisites

### Local tools

| Tool | Version | Used for |
|---|---|---|
| Node.js | 24 LTS (pg-boss needs ≥ 22.12); exact version in `.nvmrc`, selected with `nvm use` | API, worker, web, scripts |
| pnpm | through Corepack (`corepack enable pnpm` once per Node.js install); exact version in `package.json#packageManager` | Workspaces |
| Docker Desktop | recent | Docker Compose, Testcontainers |
| Stripe CLI | recent | Local webhooks, test clocks, event replay |
| pre-commit, gitleaks | recent | Secret scanning before every commit |
| actionlint | recent | Checks the CI workflow before it is pushed |
| k6 | recent | Load measurements ([M3](architecture.md#1-scope-and-milestones)) |
| AWS CLI v2, AWS CDK CLI | recent; CDK version pinned in `infra/package.json` | Deployment (M3) |

After cloning, run `pre-commit install` once. Hook versions are pinned in `.pre-commit-config.yaml`; the
first run builds gitleaks, which takes a minute.

**Why Node.js 24.** It receives security fixes until 2028-04-30, which covers this project. Node.js 26
becomes LTS on 2026-10-28, but Node.js 25 and later no longer bundle Corepack. Moving to 26 means changing
`.nvmrc`, the Node.js image tags and `@types/node`, and installing pnpm another way on the workstation, in
CI and in the images (with the matching change to [AGENTS.md](../AGENTS.md)).

**Package age.** pnpm doesn't resolve a package version until it is a day old (`minimumReleaseAge` in
`pnpm-workspace.yaml`), as a guard against compromised releases that are pulled within hours.

### Accounts

| Account | Needed from | Notes |
|---|---|---|
| Stripe | M2 | Test mode only. No live keys are ever used |
| OpenAI | M3 | A dedicated project with its own API key and a monthly budget |
| AWS | M3 | A personal account used only for proofs of concept, ideally on the Free account plan; IAM Identity Center user, no long-lived access keys; AWS Budget with alerts, credits excluded |
| DNS for frontward-solutions.com | M3 | Once at the start (NS records for `budgets`) and once at the end (remove them) |

## 2. Costs

| Item | Cost |
|---|---|
| Local development, CI on GitHub-hosted runners | 0 |
| Stripe test mode | 0 |
| OpenAI | A few US dollars for the whole project: the evaluation set plus demo use, within the project's monthly budget |
| AWS | Per hour while deployed; see below. Nothing runs between sessions |

AWS on-demand prices in `eu-central-1`, rounded. **Approximate; check in the AWS Pricing Calculator
before the first deploy.**

| Resource | Size | ≈ per hour | ≈ per month if left on |
|---|---|---:|---:|
| Fargate: API | 0.5 vCPU, 1 GB | 0.028 | 21 |
| Fargate: worker | 0.25 vCPU, 0.5 GB | 0.014 | 10 |
| RDS PostgreSQL | `db.t4g.micro`, single-AZ, 20 GB gp3 | 0.022 | 16 |
| Application Load Balancer | 1, internal, minimal LCU | 0.03 | 22 |
| Public IPv4 addresses | 2 (API and worker tasks; the ALB is internal) | 0.01 | 7 |
| CloudFront, S3 (web app) | within CloudFront's always-free monthly allowance | — | about 0 |
| Secrets Manager, CloudWatch Logs, ECR, Route 53 zone | small | — | about 3 |
| **Total** | | **≈ 0.10** | **≈ 80** |

**Working rule: deploy, verify, capture, destroy.** A capture session takes a few hours, so the expected
AWS cost for the project is a few US dollars, within free-plan credits where they apply. The hosted zone
(USD 0.50 a month) stays between sessions and is removed at the end (§6).

## 3. Local development

### First run

```bash
cp .env.example .env              # placeholders only; fill Stripe test keys when working on billing
pnpm install
docker compose up --build         # postgres → migrate → seed, api, worker → web; mailpit
```

| URL | What |
|---|---|
| http://localhost:3000 | Web app: the production build served by nginx, as on CloudFront |
| http://localhost:5173 | Web app in development mode (`pnpm dev`, hot reload) |
| http://localhost:3000/api/health/ready | API readiness through the web origin |
| http://localhost:3001/api/health/ready | API readiness, directly |
| http://localhost:3000/api/openapi.json | The API's OpenAPI document |
| http://localhost:8025 | Mailpit: verification and invitation emails |

### Signing up before the web pages exist

The sign-up and sign-in pages arrive in P5-01. Until then, use the API through the web origin; the
verification email is in Mailpit at http://localhost:8025, and its link signs the user in.

```bash
curl -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' \
  -X POST http://localhost:3000/api/auth/sign-up/email \
  -d '{"email":"ada@example.test","password":"correct horse battery staple","name":"Ada"}'
# open the link from Mailpit, then sign in:
curl -c cookies.txt -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' \
  -X POST http://localhost:3000/api/auth/sign-in/email \
  -d '{"email":"ada@example.test","password":"correct horse battery staple"}'
```

### Demo data

The seed creates two fictional organisations, **Acme Studio** and **Globex Digital**, with one owner, one
admin and one member each, plus one user who belongs to both. Their email addresses use the reserved
`.test` domain, and the shared local password comes from `SEED_DEMO_PASSWORD` in `.env`. Known totals for
one seeded project are asserted by a test, so the dashboard numbers can be checked by hand.

The `seed` service runs on every `docker compose up` and leaves an organisation that exists alone; after
`docker compose down -v` it creates everything again.

| User | Acme Studio (EUR, Europe/Warsaw) | Globex Digital (USD, America/New_York) |
|---|---|---|
| alice.novak@acme-studio.test | owner | — |
| adam.reyes@acme-studio.test | admin | — |
| amelia.stone@acme-studio.test | member | — |
| gary.brandt@globex-digital.test | — | owner |
| grace.lin@globex-digital.test | — | admin |
| george.hale@globex-digital.test | — | member |
| sam.rivera@freelance.test | member | admin |

What to look for (2,019 entries over 30 weeks, ending the week before the seed ran, so the burn rate is
always current):

| Project | What it shows |
|---|---|
| **WEB-01** Website relaunch (Acme) | The asserted totals: **€74,758.75 consumed of €100,000.00 (75%), 853.00 hours, none unvalued**, 353 entries. Anna's default rate rises from 85.00 to 95.00 ten weeks back, and Dev's project rate of 110.00 starts thirteen weeks back |
| **BRAND-03** Brand refresh (Acme) | 92% consumed: the 90% alert's case (M2) |
| **OPS-04** Hosting migration (Acme) | Archived: not on the dashboard. Both organisations start on the free plan with its three active projects in use, so reactivating it is refused until a project is archived or Acme upgrades (BIL-05) |
| **DATA-11** Analytics dashboard (Globex) | 114.00 hours without a rate (Ivy Chen has none), shown apart from the amount (CALC-02) |
| **SUP-12** Support retainer (Globex) | Over budget (103%): negative remaining budget and no runway |

The amounts don't depend on the day the seed ran; the burn rate and runway do.

### Everyday commands

```bash
nvm use                     # Node.js version from .nvmrc
pnpm dev                    # Vite dev server with hot reload, after building what the web app imports;
                            # API and worker keep running in Compose
pnpm verify                 # exactly what CI's verify job runs: its steps in .github/workflows/ci.yml (install
                            # check, format, lint, typecheck, unit and integration tests, build)
actionlint                  # checks the workflow file before it is pushed; CI runs on GitHub (ADR-022)
pnpm audit                  # known vulnerabilities in the locked dependencies; none at publication (P11-05)
pnpm format                 # rewrite files with Prettier (pnpm format:check only reports)
pnpm lint                   # ESLint in every package (pnpm typecheck and pnpm build likewise, through Turborepo)
pnpm test                   # unit tests
pnpm test:integration       # integration tests against a real PostgreSQL (Testcontainers; Docker must run);
                            # builds first, since the IMP-05 test runs the worker build as a process
pnpm test:e2e               # Playwright against the running Compose stack (seeded); once per machine:
                            # pnpm --filter @project-budgets/e2e exec playwright install chromium
pnpm generate               # the API's OpenAPI document and the typed client in packages/contracts (not
                            # committed; build, lint, typecheck and tests regenerate them first)
pnpm db:generate            # generate a migration from the Drizzle schema; then review the SQL and add
                            # by hand what drizzle-kit can't express (FORCE ROW LEVEL SECURITY, grants)
docker compose down -v      # reset everything, including the database and uploaded files
```

### Fresh-clone checklist (M1 checkpoint, P5-05)

- [ ] Clone into an empty directory; `cp .env.example .env`; `pnpm install`.
- [ ] `docker compose up --build` finishes with API and worker ready.
- [ ] Sign in as the Acme Studio owner; the dashboard shows the expected totals for the asserted project.
- [ ] Sign in as the Globex Digital owner; no Acme Studio data is visible anywhere.
- [ ] `pnpm verify` is green.

`pnpm test:e2e` automates the two sign-in steps (and an invitation). To run the checklist next to an
existing stack without touching its data, give the fresh clone its own project name, such as
`docker compose -p project-budgets-fresh up --build`, after stopping the other stack (the ports are the
same), and remove it afterwards with `docker compose -p project-budgets-fresh down -v`.

## 4. Billing locally (M2)

```bash
pnpm stripe:setup                      # the catalogue in test mode; safe to rerun
stripe login                           # or export STRIPE_API_KEY with the test-mode secret key
stripe listen --print-secret           # put it into STRIPE_WEBHOOK_SECRET in .env, then:
docker compose up --detach api worker  # both read the key; the api also the webhook secret
stripe listen --forward-to localhost:3000/api/billing/webhook \
  --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.paused,customer.subscription.resumed,invoice.paid,invoice.payment_failed
```

The CLI's signing secret stays the same for the account and the machine, so `.env` keeps working across
`stripe listen` sessions. Stripe CLI 1.53 refuses to forward without `--events`; the list is the events
the webhook keeps (architecture §7). The CLI renders events in the account's default API version, which
can be older than the SDK's: the webhook only reads the customer from an event, and the worker fetches
the subscription with the SDK's version.

- **`pnpm stripe:setup`** builds the server and runs with `STRIPE_SECRET_KEY` from `.env`; it refuses
  anything but a test-mode key. It creates what's missing and prints, for each object, `created` or
  `already there, left as it is`:

  | Object | Found by | Settings |
  |---|---|---|
  | Product *Project Budgets Pro* | its ID, `project_budgets_pro` | — |
  | Price | lookup key `project_budgets_pro_monthly` | EUR 19.00 a month |
  | Billing portal configuration | metadata `app=project-budgets` | update the payment method, see invoices, cancel at the end of the period; no plan switching |

  If the product or the price was archived or changed in the dashboard, the script stops and says what to
  do rather than creating a second one. The printed IDs contain part of the Stripe account ID: keep them
  out of commits and issues.

- **Checkout and the portal:** the api service reads `STRIPE_SECRET_KEY` from `.env` (restart it after
  setting the key; without one, billing is switched off). An owner finds *Plan and billing* on the
  Settings page: *Upgrade to Pro* opens Stripe Checkout and *Manage billing* the billing portal; both
  come back to the Settings page.
- Pay with Stripe's test card `4242 4242 4242 4242`, any future date, any CVC.
- **Lifecycle check with a test clock ([P7-06](backlog.md#phase-7--billing-m2)).** Stripe moves time
  only for a customer created on a test clock, so set `STRIPE_TEST_CLOCKS=true` in `.env`: each customer
  that checkout creates then gets a clock of its own, named *Project Budgets: <organisation>*. Customers
  are created at an organisation's first checkout, so use one that has none yet (Globex Digital in fresh
  demo data, or a new organisation). With the webhook secret in `.env`, `docker compose up --detach api
  worker` and `stripe listen` running:

  1. **Subscribe:** as the owner, Settings → *Upgrade to Pro*, pay with `4242 4242 4242 4242`. Back on
     Settings the card says Stripe is confirming, then that the subscription is active.
  2. **Renewal:** in the Stripe dashboard, Billing → Test clocks → the organisation's clock → advance past
     the period's end by a day. The card shows the next period's end.
  3. **Failed payment:** *Manage billing* → add the card `4000 0000 0000 0341` (it attaches, but charges
     fail) and make it the default; advance the clock past the next period's end. The subscription is
     payment overdue, and the plan stays Pro (BIL-01).
  4. **Cancellation:** *Manage billing* → cancel the subscription; it ends at the end of the period, which
     the card shows. Advance the clock past it.
  5. **Downgrade:** the subscription is cancelled and the plan is free: projects beyond three stay and
     work, and the projects page explains why none can be added (BIL-06).

  After each step, check the card, the projects page's plan line and the audit log's *Stripe:* entry.
  Deleting a test clock deletes its customer as well, while the organisation's billing row still names
  it; afterwards use another organisation, or reset local data (`docker compose down --volumes`). Set
  `STRIPE_TEST_CLOCKS=false` again when done. Results are recorded here during
  [P7-06](backlog.md#phase-7--billing-m2).
- **Recorded fixtures:** the billing worker's tests replay a subscription's recorded life
  (`apps/server/src/modules/billing/fixtures/subscription-lifecycle.json`). To record it again:
  `node --env-file=.env apps/server/scripts/record-stripe-fixtures.ts` (about a minute). It subscribes a
  customer on a test clock, renews, fails a payment and cancels, keeps each step's events and the
  subscription after it, replaces every Stripe ID with a placeholder, drops personal and account
  fields, refuses to write if any part of the account ID is left, and deletes the test clock with its
  objects.
- **Replay:** `stripe events resend <event_id>` — the API acknowledges it, logs that it was received
  before and doesn't enqueue it again; nothing changes (BIL-03).
- **Unprocessed events:** `SELECT id, type, received_at FROM app.stripe_events WHERE processed_at IS NULL
  ORDER BY received_at;` Their jobs are in the `billing.stripe-event` queue (§5), and a job that keeps
  failing ends in `billing.stripe-event.dead`.

## 5. Failure drills and job inspection

These are the manual versions of the automated tests, for demonstration and screenshots.

| Drill | Steps | Expected |
|---|---|---|
| Worker crash during an import (IMP-05) | Upload the large sample file; while the import shows `running`, run `docker compose kill worker`; then `docker compose start worker` | Within about a minute (the job's 30-second heartbeat, then maintenance) the import is retried and finishes once; counts equal an uninterrupted run; no partial data was ever visible |
| Concurrent imports (IMP-06) | Upload two overlapping files within a second | Both finish; the totals equal running them one after another |
| Rate change (RATE-03, CALC-05, ALR-02) | Lower a rate for a person on a project above 90% | "Recalculating", then new totals; the 90% alert resolves |
| Plan downgrade (BIL-06) | With 5 active projects on Pro, cancel in the billing portal | Everything readable; creating or reactivating a project is refused with an explanation |

Job state, with pg-boss 12.37.1's tables:

```sql
-- as app_owner (or the postgres superuser), locally:
--   docker compose exec postgres psql -U postgres -d project_budgets
SELECT name, state, count(*) FROM pgboss.job GROUP BY name, state ORDER BY name, state;
```

A job that keeps failing is retried (3 times, backing off from 5 seconds) and then lands in its queue's
dead letter queue, `import.process.dead` or `project.recalculate.dead`, as a `created` job with the same
data and the failed job's error (P6-08's test shows this):

```sql
SELECT name, source_name, created_on, data, source_output
FROM pgboss.job WHERE name LIKE '%.dead' ORDER BY created_on DESC;
```

A dead-lettered `project.recalculate` leaves its projects marked as recalculating with their previous
valuation; any later recalculation of them (a rate change, an import) clears the mark once the cause is
fixed. Dead-lettered imports are rare: the worker records an import that can't complete as `failed`.

An organisation's imports run in upload order, so a failed `import.process` job holds back that
organisation's later imports. The worker avoids this by recording an import that can't be completed as
`failed` and completing its job; a job is left failed only when even that didn't work (for example, the
database was unreachable). To find and clear one:

```sql
SELECT id, singleton_key AS organisation_id, data->>'importId' AS import_id, output
FROM pgboss.job WHERE name = 'import.process' AND state = 'failed';
-- after looking at it: mark the import failed so its uploader knows, then remove the job
UPDATE app.imports SET status = 'failed', error = 'The import could not be completed. Upload the file again.',
       finished_at = now() WHERE id = '<import_id>';
DELETE FROM pgboss.job WHERE name = 'import.process' AND id = '<job id>';
```

## 6. AWS session (M3)

### Once, at the start (P10-01)

```bash
aws sso login --profile poc
pnpm --filter infra cdk bootstrap aws://<account-id>/eu-central-1 aws://<account-id>/us-east-1 --profile poc
pnpm --filter infra cdk deploy DnsStack CertificateStack --profile poc
# add the printed NS records for "budgets" at the frontward-solutions.com DNS provider;
# this is the only change ever made to the parent domain
```

### Each session

```bash
aws sso login --profile poc
pnpm --filter infra cdk deploy --all --profile poc     # server image (linux/amd64), web build to S3, CloudFront invalidation
pnpm --filter infra run-task migrate --profile poc     # one-off ECS task as app_owner
pnpm --filter infra run-task seed --profile poc        # demo data
curl -fsS https://budgets.frontward-solutions.com/api/health/ready
```

Verify: sign in as each demo owner; run one import; check the dashboard; reload a deep link (a project
page) and check that an unknown `/api/...` path still returns a JSON 404, not the app's `index.html`; point a Stripe **test** webhook
endpoint at `https://budgets.frontward-solutions.com/api/billing/webhook` for the billing shots, and delete
that endpoint afterwards. Then capture the shot list.

End of session:

```bash
pnpm --filter infra cdk destroy EdgeStack AppStack DataStack NetworkStack --profile poc   # CloudFront takes a few minutes
aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=project-budgets-poc \
  --profile poc --query 'ResourceTagMappingList[].ResourceARN'
# expected: only the hosted zone (DnsStack) and the certificate (CertificateStack)
```

RDS is created without deletion protection and destroyed without a final snapshot: the data is synthetic and
the seed recreates it.

### End of project (P10-04)

1. Remove the NS records for `budgets` at the frontward-solutions.com DNS provider **first**. A delegation
   that points to a deleted hosted zone is a known subdomain-takeover pattern.
2. `pnpm --filter infra cdk destroy CertificateStack DnsStack --profile poc`.
3. Run the leftover check again: nothing tagged `project-budgets-poc` remains.

## 7. Troubleshooting

| Symptom | Likely cause |
|---|---|
| `migrate` fails with `password authentication failed` | The passwords in `.env` changed after the database volume was created; the init script runs only on an empty volume. `docker compose down -v` and start again |
| `/api/health/ready` answers 503 `migrations pending` | The `migrate` service failed or hasn't run (`docker compose logs migrate`), or a migration file changed after it was applied to the local database, for example when the end-of-file hook added a newline at commit. Reset with `docker compose down -v` |
| Queries return no rows although data exists | No tenant context in this transaction (TEN-02 working as designed); the code path isn't using the request transaction |
| `permission denied` on a table in the API | A migration added a table without grants for `app_runtime` |
| Stripe signature check always fails | The body was parsed before verification; the webhook route must receive the raw body |
| Testcontainers can't start PostgreSQL | Docker Desktop isn't running, or not enough memory is allocated to it |
| Port 5432 already in use | A local PostgreSQL is running; stop it or change the published port in `docker-compose.override.yml` |
| `cdk deploy` builds an image that won't start on Fargate | Image built for the wrong platform; the asset must target `linux/amd64` |
| Reloading a deep link returns 403 or 404 from S3 | The CloudFront Function for the deep-link fallback isn't attached to the default behaviour |
| API errors come back as the app's HTML with status 200 | The fallback was set up as a CloudFront custom error response, which also applies to `/api/*`; use the function (ADR-009) |
| The UI doesn't change after a deploy | `index.html` was cached; it must be served with `Cache-Control: no-cache` (hashed assets are cached for a year) |
| `/api/*` returns 502 or 504 through CloudFront | The VPC origin isn't deployed yet, or the ALB's security group doesn't allow CloudFront's service-managed group |
| Sign-in or sign-up answers 403 `INVALID_ORIGIN` locally | The page's origin is neither `BETTER_AUTH_URL` (http://localhost:3000) nor in `BETTER_AUTH_TRUSTED_ORIGINS` (http://localhost:5173 for `pnpm dev`) |
| `pnpm test:e2e` fails to sign in when run again at once (429) | Better Auth allows three sign-ins per ten seconds from one address, and each run signs in three times; wait ten seconds between runs |
| A `POST`, `PATCH` or `DELETE` to the API answers 403 `Invalid origin` | The request has no `Origin` header, or not the page's: from curl add `-H 'Origin: http://localhost:3000'` (CSRF check, [security](security.md) §5) |
| Sign-in works locally but not on AWS | Better Auth's base URL or trusted origin doesn't match `https://budgets.frontward-solutions.com` |
| Emails don't arrive locally | Check Mailpit at :8025; the API must point at `mailpit:1025` |
