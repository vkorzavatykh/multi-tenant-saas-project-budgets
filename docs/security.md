# Security Model

## 1. What we protect

| Asset | Why it matters |
|---|---|
| Tenant data: clients, projects, budgets, people, rates, time entries, uploaded files | Rates and budgets are commercially sensitive; one tenant must never see another's |
| Accounts and sessions | Access to everything above |
| Roles and memberships | Decide who can change rates, budgets and billing |
| Billing state | Decides limits; must not be forgeable through fake webhooks |
| The audit log | Evidence of who changed what; must not be rewritable |
| AI spend | Real money per call; must have a hard ceiling |

All data in the repository, the seed and the screenshots is synthetic.

## 2. Trust boundaries

```mermaid
flowchart LR
    browser([Browser<br/>untrusted input]) -->|HTTPS, session cookie| edge[Edge<br/>CloudFront / nginx]
    edge -->|/api/*| api[API]
    stripe([Stripe]) -->|signed webhooks| api
    api -->|app_runtime, RLS| db[(PostgreSQL)]
    worker[Worker] -->|app_runtime, RLS| db
    worker -->|facts only| ai([AI provider])
    worker -->|API key| stripe2([Stripe API])
    files[(Uploaded CSV<br/>untrusted content)] --> worker
```

| Boundary | What crosses it | Control |
|---|---|---|
| Internet → edge | Every request | CloudFront is the only public entry point; the web app's S3 bucket is private (Origin Access Control); the ALB is internal and accepts traffic only from CloudFront's VPC origin (ADR-016) |
| Browser → API | Requests, uploads, the organisation ID in the URL | Session authentication, membership check, role permissions, input validation, size limits |
| Stripe → API | Webhooks | Signature verification on the raw body; event IDs stored (BIL-03, BIL-04) |
| API / worker → database | All queries | `app_runtime` role, RLS on every tenant table, transaction-scoped tenant context |
| Uploaded file → worker | CSV content | Streaming parser, size and row limits, strict per-row validation (IMP-04, IMP-08) |
| Worker → AI provider | Facts for one project | Facts built under the tenant context; no other tenant's data, no personal data beyond names already in the facts |
| AI provider → worker | Explanation text | Schema validation and the number check (AI-02); no tools, so the response can't trigger actions |

## 3. Identities and permissions

**Users.** Email and password through Better Auth (ADR-008). Sign-in needs a verified email address; the
link is sent on sign-up and is valid for one hour. The library rate-limits sign-in and sign-up per client
IP (sign-in: 3 attempts per 10 seconds). The IP comes from `X-Forwarded-For`, which the edge must set to
the client's address alone: nginx does so locally, and on AWS the CloudFront and ALB hops are configured
as trusted proxies (P10-02). Sessions are cookies: `HttpOnly`, `Secure` (outside local development),
`SameSite=Lax`, first-party thanks to the single origin (ADR-009).

**Roles in an organisation.** `owner`, `admin`, `member`, with the matrix in [domain](domain.md) §4. The API
checks the role on every endpoint (ACC-01); the UI hides actions only for convenience.

**Database roles** (ADR-007):

| Role | Owner of tables | `BYPASSRLS` | Used by |
|---|:---:|:---:|---|
| `app_owner` | yes | no | Migrations only |
| `app_runtime` | no | no | API and worker |

Both roles come from the PostgreSQL init script (`packages/db/docker/initdb/10-roles.sh`), not from a
migration: roles belong to the whole server and need passwords, and `app_owner` can't create roles. On RDS,
a bootstrap step with the master secret does the same ([M3](architecture.md#1-scope-and-milestones)).

**Service credentials.**

| Credential | Where it lives locally | Where it lives on AWS |
|---|---|---|
| Database passwords | `.env` (not committed; `.env.example` holds placeholders) | RDS-managed master secret (bootstrap only) and a runtime password, both in Secrets Manager |
| Better Auth secret | `.env` | Secrets Manager |
| Stripe secret key (test mode) and webhook signing secret | `.env` | Secrets Manager |
| OpenAI API key ([M3](architecture.md#1-scope-and-milestones)) | `.env` | Secrets Manager |

ECS tasks read secrets through task definition secret references; nothing secret is baked into the image
or written to logs. The Stripe client refuses any key that isn't a test-mode key (`sk_test_…` or
`rk_test_…`) before it makes a request, so a live key can't be used by mistake.

## 4. Tenant isolation in depth

Layer 1, the application (ADR-006):

1. The organisation ID in the URL is a request, not a fact.
2. The membership query runs with only `app.user_id` set. The `memberships` policies allow reading the
   user's own rows (`user_id = app.user_id`) only while no organisation is set, and the organisation's
   rows (`organisation_id = app.organisation_id`) once one is: a user sees their own memberships before a
   tenant is chosen, and only the members of that organisation after. Writes are allowed only inside the
   tenant.
3. Only after a membership is found does the API set `app.organisation_id`, for this transaction only.
4. Accepting an invitation is the one way in without a membership. The session's verified email address
   is set as `app.user_email`, and before a tenant is chosen the `invitations_invitee` policy shows only
   invitations addressed to it (case-insensitive). The token's hash finds the invitation; only then does
   its organisation become the context, to add the membership and mark the invitation used, with the
   invitation's row locked so it is used once (INV-01, INV-02). No `SECURITY DEFINER` function is
   involved (ADR-007).

Layer 2, the database:

- Every tenant table has RLS enabled and forced, with a policy on `organisation_id =
  nullif(current_setting('app.organisation_id', true), '')::uuid` for reads and writes (`USING` and
  `WITH CHECK`). `current_setting(..., true)` returns null while a session has never set the value, but an
  empty string once a transaction that set it has ended, as on a reused pooled connection; `nullif` makes
  both mean "no tenant", which matches no row, instead of failing the cast.
- `organisations`, the tenant itself, is readable as the current tenant, or, while no tenant is chosen,
  when the user has a membership in it. Writes need it to be the current tenant, so creating an
  organisation sets its new ID as the context first. `app_runtime` has no `DELETE` on it.
- Composite foreign keys include `organisation_id`, so a row can't point at another tenant's row even
  through a bug in the application.
- `app_runtime` can't bypass RLS (ADR-007).

Layer 3, the tests (the isolation suite, TEN-03):

- Two organisations. For **every** tenant endpoint, the suite (`apps/server/src/isolation.integration.test.ts`)
  calls it as the owner of organisation A, so no permission check can hide a leak: with B in the URL, and
  in A with B's IDs, it expects 404; A's lists never contain B's rows; and afterwards B is exactly as it
  was. The tenant endpoints are read from Nest's metadata, and a route-coverage test fails when one has no
  case in the suite.
- The same for file downloads and for jobs enqueued with B's IDs under A's context.
- A deliberately unfiltered query run as `app_runtime` returns only the current tenant's rows: RLS alone
  holds even when the application layer is wrong.
- A pool test runs requests for A and B on the same pooled connection and checks that no setting survives
  a transaction (TEN-04).

## 5. Input handling

- **Validation** at the API edge with schemas (DTOs); unknown fields are rejected.
- **Uploads:** multipart only, up to 10 MB, `.csv` with a text content type, parsed as a stream, at most
  100,000 rows (IMP-08). Files are stored under a server-generated key, never under the uploaded name.
- **Output:** user-provided text (names, descriptions, import errors) is rendered as text by React; no HTML
  rendering of user content.
- **Security headers:** `Content-Security-Policy` (scripts, styles and connections from the same origin
  only; `frame-ancestors 'none'`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy`. CloudFront sets them through a response headers policy, and nginx sets the same headers
  locally. Checkout and the billing portal are Stripe-hosted redirects, so no third-party script is allowed.
- **CSRF:** cookies are `SameSite=Lax`, state-changing requests require a JSON or multipart body and pass
  an `Origin` check. Better Auth does this for its own routes (`/api/auth/*`): with a cookie the origin
  must be trusted, sign-in and sign-up check any `Origin` they receive, and cross-site navigation logins
  are refused. Its checks are switched on explicitly, because Better Auth skips them by default under
  `NODE_ENV=test`; details in the [spike](spike.md) §4. For the API's own routes, `SameOriginGuard`
  refuses a state-changing request whose `Origin` isn't the web origin or a trusted one (403), and a
  body that isn't JSON or multipart (415). The one exception is the Stripe webhook, which Stripe's
  servers call without a session or an `Origin`: it is marked `@SignedRequest()` and checks a signature
  instead (§6). A test asserts that it is the only route so marked.
- **IDs** are UUIDs, but nothing relies on them being hard to guess; authorisation is always checked.

## 6. Stripe webhooks

- The endpoint reads the **raw** request body and verifies the `Stripe-Signature` header with the signing
  secret and Stripe's timestamp tolerance; anything invalid gets 400 and isn't stored (BIL-04). The JSON
  parser keeps a copy of the bytes as received for this; verifying a re-serialised body would fail.
- Events are stored by ID with `ON CONFLICT DO NOTHING`, so a replay is acknowledged and ignored (BIL-03).
  Only events that can change a subscription are stored, and live-mode events never are.
- The worker fetches the subscription from Stripe rather than trusting the payload (BIL-02), and applies it
  only if the subscription's metadata names the organisation its customer belongs to.
- The recorded events the tests replay are committed, so the recorder replaces every Stripe ID with a
  placeholder, drops personal and account fields, and refuses to write if any part of the account ID
  remains (Stripe builds object IDs from it).
- The Stripe customer ID → organisation mapping is set when the owner starts checkout, and the
  organisation ID is also kept in Stripe metadata as a cross-check.

## 7. AI-specific risks (M3)

| Risk | Mitigation | Rule |
|---|---|---|
| Prompt injection through time entry descriptions | Descriptions are passed as quoted, delimited data; the instruction says they're data; AI has no tools; the output must match a schema and the number check | AI-02, AI-03 |
| Wrong numbers presented as facts | Every number in the explanation must appear in the facts; otherwise the explanation is rejected | AI-02 |
| Cross-tenant data in a prompt | Facts are built with SQL under the tenant context, through RLS | AI-01 |
| Runaway cost | Pro plan only, 50 explanations per organisation per month, a 24-hour cache, and a monthly budget on the OpenAI project | AI-04 |
| Provider outage | Jobs time out, no retry storm, the rest of the product is unaffected | AI-05 |

## 8. Audit log

- Written in the same transaction as the change it records (AUD-01), so there's no change without an entry
  and no entry without a change.
- `app_runtime` has `INSERT` and `SELECT` on `audit_log`, but not `UPDATE` or `DELETE` (AUD-02).
- Readable by owners and admins of the same organisation only (AUD-03).

## 9. Repository and supply chain hygiene

- **No secrets in Git, ever.** gitleaks runs as a pre-commit hook from the first commit, because the
  whole history becomes public at publication. Only `.env.example` with placeholders is committed.
- Lockfile committed; dependencies pinned through it. `pnpm audit` has to report no known vulnerability
  before the repository is published ([P11-05](backlog.md#phase-11--documentation-packaging-publication-m3));
  from publication on, Dependabot reports new ones.
- GitHub Actions pinned by commit SHA, with `permissions: contents: read` at the top level of every
  workflow.
- Container images built from pinned base images; the application runs as a non-root user.

## 10. Threats considered

| Threat | Mitigation | Proof |
|---|---|---|
| A user reads another organisation's data by changing an ID in the URL | Membership check, RLS, 404 for foreign IDs | Isolation suite (TEN-01, TEN-03) |
| A forgotten `WHERE organisation_id` in new code | RLS blocks the rows anyway | Unfiltered-query test (ADR-006) |
| Tenant context leaks between pooled connections | Transaction-local settings | Pool test (TEN-04) |
| A job processes another tenant's records | Jobs run under the tenant context from the payload | TEN-05 |
| An admin makes themselves owner, or the last owner leaves | Role rules in the API; membership changes lock the organisation's row, so two at once can't remove the last owner | ACC-02, ACC-03 |
| An invitation is used by someone else | Verified email must match, enforced by an RLS policy on `app.user_email`; single use, with the row locked; expiry; token stored as a hash | INV-01 … INV-05 |
| A forged webhook grants the Pro plan | Signature verification; state fetched from Stripe | BIL-02, BIL-04 |
| A replayed webhook changes the state twice | Event IDs stored | BIL-03 |
| Two concurrent requests exceed the plan limit | Limit checked in the transaction with a lock | BIL-05 |
| A huge or malformed CSV exhausts memory | Streaming parser, size and row limits | IMP-08 |
| Audit records are altered | Insert-only grants | AUD-02 |
| Prompt injection, invented numbers, AI cost | See §7 | AI-01 … AI-05 |
| Someone calls the API directly, bypassing CloudFront | The ALB is internal; its security group allows only CloudFront's VPC origin | ADR-016; checked in [P10-03](backlog.md#phase-10--aws-deployment-m3) |
| The web app's bucket is read directly | S3 Block Public Access; only CloudFront reads it, through Origin Access Control | ADR-016 |
| A secret is committed | gitleaks pre-commit; GitHub push protection at publication | — |

## 11. Out of scope (this proof of concept)

Multi-factor authentication and SSO; account deletion and data export; a WAF and DDoS protection beyond
AWS defaults; antivirus scanning of uploads (only CSV is accepted and parsed as text); penetration testing;
compliance certifications; data retention policies.
