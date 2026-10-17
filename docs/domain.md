# Domain Model and Rules

> Rule IDs are stable: tests, commits and other documents refer to rules by ID (for example `IMP-05`).

## 1. The product in one paragraph

An agency (the tenant) records its clients and projects, gives every project a budget, keeps hourly rates
for the people who work on its projects and imports their time entries from CSV. The system values every
time entry with the rate that applied on the day the work was done, shows how much of each budget is
consumed and how fast, and raises an alert when a project crosses 75%, 90% and 100% of its budget. On the
paid plan, AI can explain why a project's consumption changed, using only numbers the system has already
calculated.

The feature set is deliberately small. The complexity sits in the rules below, and every rule is backed by
a test.

## 2. Glossary

| Term | Meaning |
|---|---|
| **Organisation** | The tenant: one agency. Every business record belongs to exactly one organisation |
| **User** | A person who can sign in. One user can belong to several organisations |
| **Membership** | A user's access to one organisation, with exactly one role |
| **Role** | `owner`, `admin` or `member` (§4) |
| **Invitation** | An offer to join an organisation with a given role, sent to one email address |
| **Client** | A customer of the agency. Clients don't sign in |
| **Project** | Work for one client. It has a code unique within the organisation, a budget and a status (`active` or `archived`) |
| **Budget** | The amount of money a project may consume, in the organisation's currency |
| **Person** | Someone whose time is tracked, identified by email within the organisation. A person doesn't have to be a user |
| **Rate** | The hourly amount used to value a person's time against budgets, valid from an effective date. A **default rate** applies on every project; a **project rate** overrides it on one project. Whether an agency uses cost rates or billing rates is its own choice; the system treats both the same way |
| **Time entry** | Hours a person worked on a project on a date, with a description. Time entries come from imports |
| **Import** | One uploaded CSV file and the result of processing it |
| **Source** | A label chosen at upload, for example `toggl`. It scopes the external IDs in the file |
| **External ID** | The time entry's ID in the source system |
| **Valued amount** | Hours × the rate that applied on the entry's date |
| **Consumed budget** | The sum of the valued amounts of a project's entries |
| **Unvalued hours** | Hours with no applicable rate. They are never valued at zero |
| **Burn rate** | Average consumption per week over the last 28 days |
| **Runway** | Remaining budget ÷ burn rate: the weeks left at the current pace. It is **not** a forecast of when the work will be finished |
| **Alert** | A record that a project crossed a threshold: 75%, 90% or 100% of its budget |
| **Plan** | `free` or `pro`. The plan decides the limits (§8) |
| **Facts** | The calculated numbers given to AI for an explanation (§5, AI rules) |

## 3. Data model

```mermaid
erDiagram
    ORGANISATION ||--o{ MEMBERSHIP : has
    USER ||--o{ MEMBERSHIP : has
    ORGANISATION ||--o{ INVITATION : sends
    ORGANISATION ||--o{ CLIENT : has
    CLIENT ||--o{ PROJECT : has
    ORGANISATION ||--o{ PERSON : has
    PERSON ||--o{ RATE : has
    PROJECT ||--o{ RATE : "overrides (project rate)"
    PROJECT ||--o{ TIME_ENTRY : has
    PERSON ||--o{ TIME_ENTRY : works
    IMPORT ||--o{ TIME_ENTRY : "created or updated"
    IMPORT ||--o{ IMPORT_ROW_ERROR : reports
    PROJECT ||--|| PROJECT_TOTALS : "calculated into"
    PROJECT ||--o{ ALERT : raises
    ORGANISATION ||--o| SUBSCRIPTION : has
    PROJECT ||--o{ AI_EXPLANATION : explained
    ORGANISATION ||--o{ AUDIT_LOG : records
```

| Table | Tenant-scoped | Key columns and constraints |
|---|:---:|---|
| `organisations` | — (the tenant itself) | `id`, `name`, `slug` (unique), `currency` (ISO 4217, fixed once rates exist), `time_zone` |
| `memberships` | yes | PK (`organisation_id`, `user_id`), `role` |
| `invitations` | yes | `email`, `role`, `token_hash`, `expires_at`, `accepted_at`, `revoked_at`, `invited_by` |
| `clients` | yes | `name` |
| `projects` | yes | `client_id`, `code` (unique per organisation; stored uppercase, so codes match whatever their case), `name`, `budget_amount` `numeric(14,2)` > 0, `status` |
| `people` | yes | `email` (unique per organisation, case-insensitive), `name` |
| `rates` | yes | `person_id`, `project_id` (null = default rate), `rate` `numeric(10,2)` > 0, `effective_from` `date`; unique (`person_id`, `project_id`, `effective_from`) |
| `time_entries` | yes | `project_id`, `person_id`, `work_date`, `hours` `numeric(5,2)`, `description`, `source`, `external_id`, `revision`, `rate_id` (null = unvalued), `valued_amount` `numeric(18,4)` (null = unvalued); unique (`organisation_id`, `source`, `external_id`) |
| `imports` | yes | `source`, `file_key`, `status`, row counts (`created`, `updated`, `unchanged`, `rejected`), `uploaded_by`, timestamps |
| `import_row_errors` | yes | `import_id`, `row_number`, `code`, `message` |
| `project_totals` | yes | `project_id` (PK), `consumed_amount`, `consumed_hours`, `unvalued_hours`, `calculated_at` |
| `alerts` | yes | `project_id`, `threshold`, `raised_at`, `resolved_at`, `acknowledged_by`, `acknowledged_at` |
| `subscriptions` | yes | PK `organisation_id` (one per organisation, BIL-07), `stripe_customer_id` (unique), `checkout_session_id`, `stripe_subscription_id`, `status`, `current_period_end`, `cancel_at`, `synced_at` |
| `stripe_events` | — (resolved to a tenant during processing) | `id` (Stripe event ID, PK), `type`, `received_at`, `processed_at` |
| `ai_explanations` | yes | `project_id`, `facts_hash`, `explanation` (JSON), `provider`, `model`, `cost`, `created_at` |
| `ai_usage` | yes | PK (`organisation_id`, `month`), `explanations_count` |
| `audit_log` | yes | `actor_user_id`, `action`, `entity`, `entity_id`, `data` (JSON), `created_at`; append-only (AUD-02) |
| Auth tables (users, sessions, accounts, verifications) | — | Owned by the auth library ([decisions](decisions.md), ADR-008) |

All IDs are UUIDs generated by the application. Every tenant-scoped table carries `organisation_id`, and
foreign keys between tenant tables include it, so a row can't reference a row of another organisation.

## 4. Roles and permissions

| Action | Owner | Admin | Member |
|---|:---:|:---:|:---:|
| View clients, projects, budgets, people and rates, consumption, alerts, imports | ✓ | ✓ | ✓ |
| View the members and their roles; leave the organisation | ✓ | ✓ | ✓ |
| Request an AI explanation (Pro plan) | ✓ | ✓ | ✓ |
| Manage clients, projects, budgets, people and rates | ✓ | ✓ | — |
| Upload imports | ✓ | ✓ | — |
| Acknowledge alerts | ✓ | ✓ | — |
| Invite and remove members and admins; change their roles | ✓ | ✓ | — |
| Grant or remove the owner role | ✓ | — | — |
| Start checkout, open the billing portal | ✓ | — | — |
| Read the audit log | ✓ | ✓ | — |
| Edit organisation settings (name, time zone; currency until rates exist) | ✓ | — | — |

## 5. Rules catalogue

Each rule names the kind of test that proves it. Tests carry the rule ID in their name, so
`grep IMP-05` finds the proof.

### Tenancy

| ID | Rule | Proof |
|---|---|---|
| TEN-01 | The organisation for a request comes from the URL and is used only if the signed-in user has a membership in it. Otherwise the API answers 404, as if the organisation didn't exist | API integration |
| TEN-02 | Every tenant-scoped table has an RLS policy. Without a tenant context, queries return no rows and writes fail | Database integration |
| TEN-03 | A record of another organisation can't be read or changed through the API, list filters, file downloads or background jobs, even with its exact ID. The answer is 404 | Isolation suite |
| TEN-04 | The tenant context is scoped to one transaction. A pooled connection never carries one request's tenant into another request | Database integration (pool reuse) |
| TEN-05 | A background job carries the organisation ID in its payload and runs under that tenant's context. Records of another organisation referenced in the payload aren't found | Worker integration |
| TEN-06 | Uploaded files are stored under the organisation's prefix and served only through the API, after the import record has been found under the tenant context | API integration |

### Access and invitations

| ID | Rule | Proof |
|---|---|---|
| ACC-01 | The API enforces the matrix in §4. The UI only hides what the user can't do | API integration, per endpoint |
| ACC-02 | An organisation always has at least one owner. The last owner can't leave, be removed or be demoted | Unit + API integration |
| ACC-03 | Only owners grant or remove the owner role. Admins manage admins and members | API integration |
| ACC-04 | A removed member loses access to that organisation at once and keeps access to their other organisations | API integration |
| INV-01 | An invitation is single-use and expires after 7 days | Unit |
| INV-02 | Only a signed-in user whose verified email matches the invitation (case-insensitive) can accept it | API integration |
| INV-03 | Inviting the same email again revokes the previous open invitation | API integration |
| INV-04 | An invitation can't grant a role the inviter couldn't assign directly (ACC-03) | API integration |
| INV-05 | Only a hash of the invitation token is stored | Unit |

### Rates

| ID | Rule | Proof |
|---|---|---|
| RATE-01 | A rate is valid from its effective date until the next rate in the same scope (the person's default, or the person on one project). A rate has only a start date, so a scope has no gaps or overlaps by construction. Two rates with the same scope and start date are rejected | Unit + database constraint |
| RATE-02 | An entry's rate is the person's project rate on the entry's date; otherwise the person's default rate on that date; otherwise there is none | Unit |
| RATE-03 | Adding, changing or deleting a rate recalculates every affected project ([M1](architecture.md#1-scope-and-milestones): in the request; M2: as a background job) | Integration |
| RATE-04 | A rate is positive and has at most 2 decimals | Unit |

### Import

| ID | Rule | Proof |
|---|---|---|
| IMP-01 | A row is identified by (organisation, source, external ID). A row without an external ID is rejected | Unit |
| IMP-02 | Importing a row again with identical content changes nothing. With different content it updates the entry (a correction) and increments its revision | Integration |
| IMP-03 | An import never deletes entries. Entries missing from a later file stay as they are | Integration |
| IMP-04 | Every row is validated (§6). Invalid rows are rejected with a row number, a code and a message; valid rows are applied | Unit + integration |
| IMP-05 | The valid rows of one import are applied in one transaction, together with the recalculation of the affected projects. After a crash either nothing or everything is applied, and a retry gives the same result | Failure test (worker stopped mid-job) |
| IMP-06 | Imports and recalculations of one organisation run one at a time. Two concurrent imports give the same result as running them one after another in upload order | Concurrency test |
| IMP-07 | A row that references an unknown or archived project, or an unknown person, is rejected. Imports never create projects or people | Unit |
| IMP-08 | A file is at most 10 MB and 100,000 rows; a larger file is rejected before processing | Integration |
| IMP-09 | When a correction moves an entry to another project, both projects are recalculated | Integration |

### Calculation

| ID | Rule | Proof |
|---|---|---|
| CALC-01 | Money and hours use decimal arithmetic. Hours and rates have at most 2 decimals, so a valued amount is exact with 4 decimals and nothing is rounded during calculation. Values are rounded to 2 decimals (half up) only for display | Unit, property-based |
| CALC-02 | An entry with no applicable rate stays unvalued: it counts in hours, not in money, and the project shows its unvalued hours. It is never valued at zero | Unit |
| CALC-03 | Consumed budget = the sum of valued amounts. Consumed % = consumed budget ÷ budget. A budget must be greater than zero | Unit |
| CALC-04 | Burn rate = consumption over the last 28 days, today included, ÷ 4 (per week). Runway = remaining budget ÷ burn rate, shown only when both are greater than zero. "Today" uses the organisation's time zone | Unit |
| CALC-05 | A project is recalculated atomically. A reader never sees a mix of old and new rates within one project | Integration |
| CALC-06 | The same entries and rates always give the same totals, whatever the import order | Property-based |

### Alerts

| ID | Rule | Proof |
|---|---|---|
| ALR-01 | After every recalculation, an alert is raised for each threshold (75%, 90%, 100%) the project has crossed and has no open alert for | Unit |
| ALR-02 | An open alert whose threshold is no longer crossed (after a correction or a rate change) is resolved automatically. If the project crosses the threshold again later, a new alert is raised | Unit + integration |
| ALR-03 | Alerts use valued amounts only. A project with unvalued hours shows a warning that its consumption may be understated | Unit |
| ALR-04 | Owners and admins can acknowledge an alert. Acknowledging doesn't resolve it | API integration |

### Billing and plans

| ID | Rule | Proof |
|---|---|---|
| BIL-01 | The effective plan is `pro` while the Stripe subscription is `active` or `past_due`, and `free` otherwise | Unit |
| BIL-02 | Stripe is the source of truth. For every relevant webhook, the worker fetches the subscription's current state from Stripe and stores it, so a replayed or out-of-order event can't move the state backwards | Integration with recorded fixtures |
| BIL-03 | Each Stripe event is stored by its ID and processed to completion at most once. A duplicate delivery is acknowledged and ignored | Integration |
| BIL-04 | A webhook with an invalid signature is rejected and not stored | Integration |
| BIL-05 | The plan limit is checked when a project is created or reactivated, in the same transaction, so two concurrent requests can't exceed it | Concurrency test |
| BIL-06 | Downgrade over the limit: nothing is deleted or hidden, and everything keeps working except creating or reactivating projects, until the organisation is within its limit again (by archiving projects or upgrading) | Integration |
| BIL-07 | Only owners start checkout or open the billing portal. An organisation has at most one subscription, so checkout isn't offered while one exists | API integration |

### AI explanations

| ID | Rule | Proof |
|---|---|---|
| AI-01 | AI receives only facts calculated for one project of one organisation, under that tenant's context. AI never computes money or hours | Integration |
| AI-02 | The response must match a schema, and every number in it must appear in the facts. Otherwise the explanation is rejected and the user sees that none is available | Unit (validator) + evaluation set |
| AI-03 | Time entry descriptions are untrusted data. They are passed as quoted data and AI has no tools, so instructions inside a description can affect at most the explanation text, which AI-02 still checks | Evaluation set with injection attempts |
| AI-04 | Pro plan only, up to 50 explanations per organisation per calendar month, counted atomically. An explanation for unchanged facts within 24 hours comes from the cache and isn't counted | Integration |
| AI-05 | When the AI provider is slow or unavailable, the rest of the product is unaffected and the explanation shows as unavailable | Failure test |

### Audit

| ID | Rule | Proof |
|---|---|---|
| AUD-01 | Membership, role, invitation, project, budget, rate, import and plan changes are written to the audit log in the same transaction as the change | Integration |
| AUD-02 | The audit log is append-only at the database level: the runtime role can insert rows but not update or delete them | Database integration |
| AUD-03 | Owners and admins read their organisation's audit log; nobody reads another organisation's | Isolation suite |

## 6. CSV import format

One fixed format. There is no column-mapping screen.

```csv
external_id,date,person_email,project_code,hours,description
T-10021,2026-09-14,anna@example.com,WEB-01,2.50,Checkout page fixes
```

- UTF-8, comma-separated, quoting as in RFC 4180, header row required and exactly as above.
- The **source** label is chosen at upload (lowercase letters, digits, `-`), not taken from the file.
- Rows are numbered as in a spreadsheet: row 1 is the header, row 2 the first entry. Each rejected row is
  reported once, with the first problem found in the order of the table below.

| Code | Rejected when |
|---|---|
| `MISSING_EXTERNAL_ID` | `external_id` is empty (IMP-01) |
| `DUPLICATE_IN_FILE` | The same `external_id` already appeared earlier in the file; the first occurrence wins |
| `INVALID_DATE` | `date` isn't a valid `YYYY-MM-DD` date |
| `INVALID_HOURS` | `hours` isn't a number, is ≤ 0 or > 24, or has more than 2 decimals |
| `UNKNOWN_PROJECT` / `ARCHIVED_PROJECT` | No project with that code, or the project is archived (IMP-07) |
| `UNKNOWN_PERSON` | No person with that email (IMP-07) |
| `DESCRIPTION_TOO_LONG` | `description` is longer than 1,000 characters |

## 7. Calculations

For one project:

```text
valued_amount(entry)  = entry.hours × rate(entry.person, entry.project, entry.work_date)   -- RATE-02, CALC-01
consumed_amount       = Σ valued_amount over valued entries                                -- CALC-03
unvalued_hours        = Σ hours over entries with no rate                                  -- CALC-02
consumed_percent      = consumed_amount ÷ budget_amount
burn_rate_per_week    = Σ valued_amount where work_date ∈ [today − 27, today] ÷ 4          -- CALC-04
runway_weeks          = (budget_amount − consumed_amount) ÷ burn_rate_per_week             -- only if both > 0
```

Display values are rounded to 2 decimals, half up. Percentages are shown with no decimals. The API's read
models (dashboard, project page, entries) send values rounded this way, so the rounding happens in one
place; the stored valuation stays exact. The project page's weekly consumption sums `valued_amount` per
week, Monday to Sunday.

## 8. Plans

| | Free | Pro |
|---|---|---|
| Active projects | up to 3 | no limit |
| Members | no limit | no limit |
| AI explanations | — | up to 50 per month |
| Price | 0 | EUR 19 a month, illustrative, in Stripe **test mode** only |

Archived projects don't count towards the limit. Seat-based pricing, trials and several paid plans are out
of scope.

## 9. Deliberately out of scope

Deleting entries through imports, editing entries by hand, column mapping for CSV, integrations with time
trackers, several currencies, revenue and margin, forecasting the remaining work, scope-change and
unbilled-work detection, a portal for the agency's clients, retainers and monthly budget periods, account
deletion and data export.

## 10. Review decisions (2026-10-09)

| Question | Decision |
|---|---|
| Default rates only, or default rates and project rates? | **Both.** Project rates make RATE-02 a real resolution rule |
| A CSV row with an unknown person | **Rejected** (IMP-07). Imports never create people |
| What members can do | **Read-only, plus AI explanations** (§4) |
| Plans | **Free:** up to 3 active projects. **Pro:** no project limit, up to 50 AI explanations a month (§8) |
| Alert thresholds | **Fixed** at 75%, 90% and 100% (ALR-01) |
