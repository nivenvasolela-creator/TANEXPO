# Technical Implementation Blueprint

Turns the target architecture (`docs/architecture-target.png`) into engineering work.
Written 2026-12-08 against `main` at `c132bf2`. Working product name: ROVAYA / TANEXPO (undecided).

**How to read this.** Every section has two parts:

- **Today**: what the code does now, verified by reading or running it.
- **Target**: what we build, in the order of section 13. Nothing under Target exists yet unless marked.

Status marks: **[built]** tested in `npm test`, **[partial]** exists but incomplete or not live, **[planned]**.

---

## 1. Principles (do not break these)

1. **One modular server, one PostgreSQL.** Split a module into its own service only when real load or team size forces it, and write down why.
2. **The server decides money, ownership, verification and roles.** Never trust amounts, ids, statuses or flags from the client.
3. **Every tenant-owned row carries its tenant id**, and every query is scoped by it, enforced twice (application + database, section 5).
4. **Money is integers in minor units with a currency** (`amount_minor BIGINT`, `currency CHAR(3)`). No floats, ever.
5. **A booking is confirmed by the ledger, not by a status field** (section 7).
6. **AI drafts; people approve.** AI never sends, prices, confirms or invents availability on its own (section 8).
7. **Operators own their data.** Full export and deletion per business, always (section 12).
8. **Every claim is backed by a test or a dated plan.** No "military-grade", no uptime numbers we have not measured.

---

## 2. Stack

| Layer | Today | Target (and why) |
| :--- | :--- | :--- |
| Frontend | React 19, Vite, Tailwind 4, installable PWA **[built]** | Same. Add route-level code splitting as screens grow; keep the main bundle under the budget in section 11. |
| Backend | Node 22, Express, TypeScript, bundled with esbuild **[built]** | Same runtime. Restructure into modules (section 3). Add request schema validation at every route boundary. |
| Database | PostgreSQL (Supabase) or embedded PGlite for demos/tests, one `Db` interface **[built]** | Same. Add proper relational tables (section 4) and versioned migrations (numbered SQL files run on start, recorded in a `schema_migrations` table). |
| Media | Supabase Storage, type sniffed from bytes **[built]** | Same. Add image variants (thumbnails) generated on upload. |
| Jobs | In-process scheduler (`server/scheduler.ts`) **[partial]** | Postgres-backed job queue (`FOR UPDATE SKIP LOCKED` worker or pg-boss). Redis only if Postgres becomes the bottleneck. |
| AI | Gemini, server-side, structured output for forwarded messages **[partial]** (no live key tested) | Provider-agnostic AI module with schema validation, evaluation set and cost caps (section 8). |
| Hosting | Northflank free Sandbox (US-Central, 256 MB), auto-deploy from `main` **[built]** | Paid instance in a region closer to East Africa once pilots start; staging environment from a `staging` branch. |
| CI | Tests run locally (`npm test`, 125 checks) **[partial]** | GitHub Actions on every pull request: type-check, build, all suites on embedded DB and Postgres. Merge blocked on red. |
| Monitoring | None | Error tracking (Sentry or equivalent), structured logs, uptime check, alerts (section 10). |

New dependencies need a one-line reason in the pull request (project rule).

---

## 3. Modules and boundaries

**Today.** Almost all routes live in `server/api.ts` (2,679 lines) and `server/whatsapp.ts` (1,869 lines). Ownership checks are written inline in each route (31 checks).

**Target layout.** Move code module by module, never in one big rewrite. Each move is one pull request with its tests passing before and after.

```
server/
  core/        db, config, errors, request context (user, org, role, request id), validation
  modules/
    identity/      users, sessions, 2FA, password reset
    tenancy/       organizations, memberships, roles, permissions
    inbox/         conversations, messages, channel adapters (WhatsApp, email, web form)
    crm/           customers, enquiries (today: leads), follow-up tasks
    quotes/        quotes, line items, itinerary days, versions, PDF/share link
    bookings/      bookings, departures/capacity, state machine
    payments/      payment intents, provider adapters, webhooks, ledger, payouts, refunds
    catalog/       listings, media, categories, places
    marketplace/   public search, operator pages, enquiry intake
    reviews/       verified-trip reviews, responses, moderation
    notifications/ templates, delivery log, quiet hours
    ai/            prompts, schemas, evaluation, cost limits
    admin/         verification, moderation, support tools
    billing/       subscriptions, plans, entitlements (our own revenue)
  jobs/        queue, worker, scheduled jobs
```

**Module rules.**

- A module owns its tables. Other modules call its exported functions; they never write its tables directly.
- Every exported function takes a `ctx` with `{ userId, orgId, role, requestId }`, so tenant scoping cannot be forgotten.
- Cross-module side effects (send a WhatsApp alert when a booking is confirmed) go through an **outbox**: write an event row in the same transaction, and a worker delivers it. A message is never "sent" before the data it describes is committed.

---

## 4. Data model

### 4.1 Today

Twelve tables in the private `tanexpo` schema (RLS on, no policies; API roles have no access). Most business fields live in a `data JSONB` column, timestamps are `TEXT`, money is a JSON number in TZS. Ids come from Postgres sequences **[built]**.

The tenant today is the **provider** (`providers.id`); a business has exactly one user (`providers.owner_user_id`). There are no staff accounts.

### 4.2 Target entities

Core rule: every table that belongs to a business has `org_id BIGINT NOT NULL REFERENCES organizations(id)` and an index starting with `org_id`.

| Entity | Purpose | Key columns |
| :--- | :--- | :--- |
| `organizations` | A tourism business (the tenant). Replaces `providers` as the tenant. | `id`, `name`, `country`, `currency`, `licence_number`, `verification_status`, `created_at` |
| `users` | A person who can sign in | `id`, `email`, `phone_e164`, `password_hash`, `totp_secret_enc`, `created_at` |
| `memberships` | User belongs to an organization with a role | `org_id`, `user_id`, `role` (`owner`/`manager`/`agent`/`finance`), unique (`org_id`, `user_id`) |
| `customers` | A traveller in an operator's CRM. Belongs to the operator, not to us. | `org_id`, `name`, `phone_e164`, `email`, `country`, `traveller_user_id` (nullable link to a marketplace account) |
| `conversations` / `messages` | Unified inbox per customer and channel | `org_id`, `customer_id`, `channel` (`whatsapp`/`email`/`web`), `external_id` (unique per channel), `body`, `direction` |
| `enquiries` | A trip request (today: `leads`) | `org_id`, `customer_id`, `source`, `status`, `travel_start`, `group_size`, `budget_minor`, `currency`, `pickup_location`, `assigned_to` |
| `listings` | A package an operator sells | `org_id`, `title`, `category`, `price_minor`, `currency`, `pricing_unit`, `active` |
| `departures` | A dated run of a listing with seats (prevents overbooking) | `org_id`, `listing_id`, `starts_on`, `capacity`, `seats_held`, `seats_sold` |
| `quotes` | Versioned offer for an enquiry | `org_id`, `enquiry_id`, `version`, `status`, `valid_until`, `total_minor`, `currency`, `margin_minor` |
| `quote_items` | Line items (park fees, lodges, vehicle, guide, discounts) | `org_id`, `quote_id`, `kind`, `description`, `quantity`, `unit_minor`, `cost_minor` |
| `itinerary_days` | Day-by-day plan on a quote | `org_id`, `quote_id`, `day_number`, `title`, `notes`, `lodging` |
| `bookings` | An accepted quote | `org_id`, `quote_id`, `customer_id`, `departure_id`, `status`, `total_minor`, `deposit_minor`, `currency` |
| `payment_intents` | One attempt to collect money | `org_id`, `booking_id`, `amount_minor`, `currency`, `provider`, `provider_ref` (unique), `status`, `idempotency_key` (unique) |
| `ledger_entries` | Double-entry money record (append-only) | `org_id`, `journal_id`, `account`, `debit_minor`, `credit_minor`, `currency`, `booking_id`, `created_at` |
| `payouts` / `refunds` | Money out to operators / back to travellers | `org_id`, `amount_minor`, `status`, `provider_ref` |
| `reviews` | Verified-trip review | `org_id`, `booking_id` (unique), `rating`, `body`, `status` (`published`/`flagged`/`removed`) |
| `audit_log` | Who did what (append-only) | `org_id`, `actor_user_id`, `action`, `entity`, `entity_id`, `before`, `after`, `ip`, `at` |
| `outbox_events` | Side effects to deliver after commit | `id`, `org_id`, `type`, `payload`, `status`, `attempts`, `next_attempt_at` |
| `webhook_events` | Every inbound webhook, deduplicated | `provider`, `event_id` (unique), `payload`, `received_at`, `processed_at` |
| `subscriptions` | Our billing to operators | `org_id`, `plan`, `status`, `current_period_end` |

Conventions: `TIMESTAMPTZ` for times, `BIGINT GENERATED ALWAYS AS IDENTITY` for internal ids, a random public id (for example a UUIDv7 or a short random string) for anything shown in URLs or shared links, `CHECK` constraints for every status column, and foreign keys everywhere.

### 4.3 Example DDL (the money core)

```sql
CREATE TABLE payment_intents (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id        TEXT NOT NULL UNIQUE,
  org_id           BIGINT NOT NULL REFERENCES organizations(id),
  booking_id       BIGINT NOT NULL REFERENCES bookings(id),
  amount_minor     BIGINT NOT NULL CHECK (amount_minor > 0),
  currency         CHAR(3) NOT NULL,
  provider         TEXT NOT NULL,
  provider_ref     TEXT UNIQUE,
  idempotency_key  TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL CHECK (status IN ('created','pending','succeeded','failed','expired','refunded','partially_refunded')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON payment_intents (org_id, booking_id);

CREATE TABLE ledger_entries (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         BIGINT NOT NULL REFERENCES organizations(id),
  journal_id     UUID NOT NULL,                 -- all rows of one money movement share it
  account        TEXT NOT NULL,                 -- see section 7.3
  debit_minor    BIGINT NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
  credit_minor   BIGINT NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
  currency       CHAR(3) NOT NULL,
  booking_id     BIGINT REFERENCES bookings(id),
  payment_intent_id BIGINT REFERENCES payment_intents(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((debit_minor = 0) <> (credit_minor = 0))
);
CREATE INDEX ON ledger_entries (org_id, booking_id);
-- Append-only: the app role gets INSERT and SELECT only, never UPDATE or DELETE.
-- A deferred constraint trigger checks that each journal_id balances (sum debits = sum credits).
```

### 4.4 Migration path from today

Use **expand, migrate, contract**, one table at a time, never a big-bang rewrite:

1. **Expand**: add the new table or columns next to the old ones (for example `organizations` with one row per existing provider, `org_id` on `leads`).
2. **Migrate**: write both, backfill old rows, read from the new one behind a flag; tests on both databases.
3. **Contract**: remove the old column or JSON field once nothing reads it.

---

## 5. Tenant security model

### 5.1 Today

- Ownership is checked in application code on every write and private read **[built]**; the security suite proves operator B cannot read or edit operator A's leads or bookings, and travellers cannot read each other's profiles.
- The app connects to Postgres as the table owner, so **database row-level security does not restrict the app itself**. It only blocks Supabase's public API roles, which also have no schema access **[built]**.
- Sessions: random token, stored hashed, 7-day expiry, sent as `Authorization: Bearer`, kept in the browser's `localStorage` **[built]**. Because the token is not a cookie, classic CSRF does not apply today, but any XSS could read it.
- Rate limits per connection, per user and per action; login limited per account+connection with a per-account ceiling **[built]**.

### 5.2 Target: two independent walls

**Wall 1: application.** Every module function requires `ctx.orgId` and filters by it. A shared repository helper refuses queries on tenant tables without it.

**Wall 2: database.** The app stops connecting as the owner:

```sql
CREATE ROLE tanexpo_app LOGIN PASSWORD '...' NOINHERIT;   -- not owner, no BYPASSRLS
GRANT USAGE ON SCHEMA tanexpo TO tanexpo_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA tanexpo TO tanexpo_app;
REVOKE UPDATE, DELETE ON ledger_entries, audit_log FROM tanexpo_app;   -- append-only

ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE enquiries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON enquiries
  USING (org_id = current_setting('app.org_id')::bigint)
  WITH CHECK (org_id = current_setting('app.org_id')::bigint);
```

Each request runs in a transaction that starts with `SET LOCAL app.org_id = <ctx.orgId>`. Even a bug that forgets the `WHERE org_id = ...` returns nothing from another tenant. Public marketplace reads use separate, explicitly reviewed views. Migrations run as the owner role; the app never does.

### 5.3 Roles and permissions

| Action | owner | manager | agent | finance | platform admin |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Read enquiries, customers, messages | yes | yes | assigned only | no | support access, logged |
| Send quotes | yes | yes | yes | no | no |
| Edit prices, listings | yes | yes | no | no | no |
| See payments, ledger, payouts | yes | yes | no | yes | logged |
| Issue refunds | yes | no | no | yes | no |
| Manage staff and billing | yes | no | no | no | no |
| Verify operators, moderate reviews | no | no | no | no | yes |

Permissions are checked in one place (`tenancy.can(ctx, action, resource)`), and every denial is tested.

### 5.4 Sessions and accounts (target)

- Session in an `HttpOnly; Secure; SameSite=Lax` cookie instead of `localStorage`, plus a CSRF token on every state-changing request (double-submit or synchronizer token). Bearer tokens stay only for the future partner API.
- TOTP two-factor login, required for owners, finance and platform admins before real money moves.
- Password reset by email or SMS code; all sessions revoked on password change.
- Session list ("signed in on these devices") with remote sign-out.

### 5.5 Proof

- **Cross-tenant test matrix**: for every tenant-owned endpoint, a test that org B gets 403 or 404 for org A's resource, generated from a route table so new routes cannot skip it.
- Database privilege test: connecting as `tanexpo_app` without `app.org_id` set returns zero rows from every tenant table.
- Audit log entries for logins, role changes, price changes, refunds, payouts, data exports and admin support access.
- Secrets live only in the host's secret store. Rotation runbook in `DEPLOYMENT.md`; rotate after any exposure.

---

## 6. Booking lifecycle

### 6.1 Today

Lead statuses `New → Contacted → Negotiating → Booked | Lost`; booking statuses `Upcoming → Completed | Cancelled` **[built]**. Guards stop bookings on Lost leads, duplicate bookings and expired quotes; a booking can only be completed after its trip date and with a recorded (simulated) payment **[built]**. There is no capacity model, so two travellers can book the last seat.

### 6.2 Target state machines

**Enquiry**: `new → contacted → quoted → won | lost` (also `spam`).

**Quote**: `draft → sent → accepted | declined | expired | superseded` (a new version supersedes the previous one).

**Booking**:

```
                  deposit paid             start date            end date
pending_deposit ───────────────▶ confirmed ──────────▶ in_progress ──────────▶ completed
     │   ▲                          │
     │   └─ deposit expired ─┐      ├── cancelled_by_traveller ─▶ refund per policy
     ▼                       │      ├── cancelled_by_operator ──▶ full refund
  expired ◀──────────────────┘      └── no_show
```

| Transition | Who | Guard |
| :--- | :--- | :--- |
| quote `sent → accepted` (creates booking `pending_deposit`) | traveller | quote not expired; departure has seats; seats are held for N hours |
| `pending_deposit → confirmed` | system only | ledger shows the deposit received (section 7), never a client call |
| `pending_deposit → expired` | job | hold time passed without deposit; seats released |
| `confirmed → cancelled_*` | traveller or operator | refund amount computed by the server from the stored policy |
| `confirmed → in_progress → completed` | job / operator | dates reached; completion unlocks the review |

Rules: transitions run in one transaction with `SELECT ... FOR UPDATE` on the booking and departure rows; each transition writes an audit entry and an outbox event (WhatsApp/email notifications). Seats: `seats_held + seats_sold <= capacity` enforced by a `CHECK` constraint, so overbooking is impossible even under concurrency.

---

## 7. Payments and the ledger

### 7.1 Today

Payments are **simulated** (`PAYMENTS_MODE=simulated`), and the UI says so. A traveller (or admin) records a payment; operators cannot mark their own bookings paid **[built]**. No money moves.

### 7.2 Target flow

1. Server creates a `payment_intent` for the deposit or balance, with an **idempotency key** (retrying the same request never charges twice).
2. Traveller pays through a Tanzanian mobile-money / card provider (candidates to evaluate: Selcom, AzamPay, ClickPesa, DPO; decide on fees, settlement time, payout API and licensing).
3. Provider calls our **webhook**: verify the signature, store it in `webhook_events` (unique `event_id`, so duplicates are ignored), process it in a transaction.
4. On success: write a balanced ledger journal, then the booking moves to `confirmed` (section 6).
5. **Daily reconciliation job**: compare our ledger with the provider's settlement report; any mismatch raises an alert and blocks payouts for that operator until resolved.
6. Payouts to operators after the trip starts (or per agreed schedule), each a ledger journal plus a provider payout reference.

### 7.3 Ledger accounts

| Account | Meaning |
| :--- | :--- |
| `cash_in_transit:<provider>` | money the payment provider holds for us |
| `traveller_funds_held` | deposits held until the booking is due to the operator |
| `operator_payable:<org>` | owed to the operator |
| `platform_fee_revenue` | our commission |
| `provider_fees_expense` | the payment provider's fees |
| `refunds_payable` | refunds due to travellers |

Example, a 1,000,000 TZS deposit with 10% platform fee and 2% provider fee: debit `cash_in_transit` 980,000 and `provider_fees_expense` 20,000; credit `traveller_funds_held` 1,000,000. At payout: debit `traveller_funds_held` 1,000,000; credit `operator_payable` 900,000 and `platform_fee_revenue` 100,000.

### 7.4 Before switching `PAYMENTS_MODE=live`

- Legal decision on **who holds traveller funds** (us vs the payment provider vs the operator directly). Holding funds may require Bank of Tanzania authorisation; a lawyer must confirm the model first.
- Refund and cancellation policy per operator, shown before payment.
- Two-factor login for finance roles; payouts require a second approval above a threshold.
- End-to-end test against the provider's sandbox, including duplicate and out-of-order webhooks.

---

## 8. AI

**Today**: forwarded WhatsApp messages become leads through Gemini structured output, falling back to a keyword parser; the message text is treated strictly as data **[partial]** (never run with a live key).

**Target rules**

- **Schema-validated output**: every AI response is parsed against a strict schema; invalid output is rejected and logged, never partially used.
- **Facts come from the database**: prices, availability, park fees and policies are filled in by code from stored data. The model writes wording and structure only.
- **Tenant-scoped context**: a prompt only ever contains the current organization's data.
- **Prompt-injection defence**: customer text is wrapped as quoted data, the model has no tools that send, pay or change status, and outputs that try to are rejected.
- **Human approval** for anything sent to a customer or that changes money or bookings.
- **Evaluation set**: 50+ real, anonymised enquiries (English, Swahili, mixed) with expected extractions; run on every prompt or model change, and track accuracy.
- **Cost caps** per organization per month, with graceful fallback to the keyword parser.
- **Logging** of model, prompt version, latency and cost, without personal data.

First AI features, in order: (1) enquiry → structured lead (exists), (2) draft itinerary + quote from a template and the operator's own price list, (3) follow-up reminders for unanswered enquiries.

---

## 9. Integrations and background work

- **Outbox + worker** for every side effect (notifications, webhooks out, emails). Retries with exponential backoff; dead-letter after N attempts, visible in admin.
- **Inbound webhooks** (WhatsApp, payments) always: verify signature, store raw event, dedupe, process asynchronously, reply 200 fast.
- **Channel adapters** in `inbox/`: WhatsApp Cloud API **[partial]**, email (inbound parsing + outbound) **[planned]**, website enquiry form/widget operators can embed **[planned]**.
- **Scheduler** jobs move onto the queue: Monday digest, reminders, quote expiry, deposit expiry, reconciliation, backups check.

---

## 10. Observability and disaster recovery

| Need | Target |
| :--- | :--- |
| Errors | Error tracking with release tags and alerts on new errors |
| Logs | Structured JSON logs with request id, org id and user id (never tokens, passwords or full phone numbers) |
| Metrics | Request rate, error rate, p95 latency per route, queue depth, failed webhooks |
| Uptime | External check of `/api/health` every minute, alert after 2 failures |
| Backups | Point-in-time recovery (Supabase paid tier) or nightly `pg_dump` to separate storage, plus media bucket backup |
| Restore drill | Monthly: restore yesterday's backup into a scratch database and run the test suite against it. Record the time taken. |
| Targets | RPO 24 h now → 5 min with PITR; RTO 4 h. Write them down only once a drill has met them. |
| Runbooks | Rotate secrets, restore database, payment-provider outage, WhatsApp outage |

---

## 11. Performance and load targets

| Measure | Today (measured 2026-12-08) | Target |
| :--- | :--- | :--- |
| Main app download | 105 KB gzip JS + 16 KB CSS; map code 42 KB gzip, loaded only on map screens | Main bundle stays under 150 KB gzip |
| Server memory | ~82 MB under light load | Under 50% of the instance's memory at target load |
| API latency | not measured | p95 under 300 ms for reads at 50 requests/second on one instance (load test with k6 or autocannon) |
| Mobile data | app polls 5 endpoints every 10 s while open | Poll only the active screen, back off when idle, or use server push |
| Low-end Android | `perf-lite` mode, no blur | First screen usable within 3 s on a mid-range Android over 3G (measure with Lighthouse throttling) |

---

## 12. Data ownership and portability

- Operators can export everything that belongs to their organization (customers, enquiries, quotes, bookings, payments, reviews) as CSV and JSON at any time.
- Closing an organization deletes or anonymises its data after a grace period, except records the law requires us to keep (financial records), which are listed in the privacy policy.
- Travellers can export and delete their own accounts (deletion **[built]**).
- We compete on the workflow being better, not on making data hard to take out.

---

## 13. Execution order

Each item is a pull request with tests. The exit condition must be met before the next phase starts.

### Phase 0: prove operators need it (0–3 months)

1. Honest demo: visible "Demo" label on phones; no fake licence numbers or review counts.
2. CI on GitHub Actions (all suites, both databases) and error tracking.
3. Automated backups + first restore drill.
4. `organizations` + `memberships` (expand phase), each existing provider becomes an organization with one owner.
5. Quote builder v2: `quotes`, `quote_items`, `itinerary_days`, versioning, shareable link + PDF.
6. WhatsApp live (after Meta verification), first email channel into the inbox.
7. Operator interviews (10), then 3–5 pilot operators.

**Exit**: 3–5 operators using it weekly for real enquiries.

### Phase 1: make money move (3–9 months)

1. Cookie sessions + CSRF, password reset, two-factor login.
2. App database role + forced RLS policies (section 5.2) and the cross-tenant test matrix.
3. Booking state machine with departures and capacity.
4. Payment provider integration, ledger, reconciliation, refunds, payouts (after the legal decision in 7.4).
5. Audit log, outbox + job queue.
6. Subscriptions for operators.

**Exit**: real deposits completed, reconciled to the cent, and paid out.

### Phase 2: scale Tanzania, enter East Africa (9–24 months)

Staff roles and assignment, partner API, per-country configuration (currency, languages, tax, licence rules, payment providers), staging environment, load testing to the section 11 targets.

**Exit**: reliable operation for dozens of operators; first operators outside Tanzania.

### Phase 3: later

Analytics warehouse, channel managers and OTA connections, more business types (lodges, transport, activities). Financing with ALERA is a **separate financial-services initiative** (credit risk, licensing and capital), not a feature of this codebase.

---

## 14. Open decisions (owners: the founders)

| Decision | Why it matters | Needed by |
| :--- | :--- | :--- |
| Final brand name (trademark + domain cleared) | Everything public depends on it | Before marketing spend |
| Payment provider(s) and who holds traveller funds | Licensing, fees, refund handling | Start of Phase 1 |
| Pricing: free pilot, then subscription level | Revenue model and billing build | End of Phase 0 |
| Hosting region and paid tier | Latency for East Africa, backups | Before pilots go live |
| Refund/cancellation policy template | Shown before every payment | Before live payments |
