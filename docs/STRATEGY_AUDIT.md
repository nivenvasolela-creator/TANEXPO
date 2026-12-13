# TANEXPO: current-state audit, evidence report and way forward

Written 2026-12-13 in answer to the strategy text and the "Master Engineering, Research & Product Intelligence Directive". No application code was changed to produce it. It is a living document: update the labels when something gets verified.

**Labels used**: VERIFIED FACT (checked against a source or the repo), MEASURED (observed by running or reading the code), ESTIMATE, HYPOTHESIS, RECOMMENDATION, UNKNOWN.

---

## 0. The decision in one paragraph

RECOMMENDATION: be a **Tanzania-only, Arusha-safari-first operator tool that collects money** for the next 6–12 months. The wedge is the WhatsApp CRM plus pay links (the operator sends a link from their own WhatsApp and the customer pays through TANEXPO). The tourist marketplace comes after real operators use it every week. Expansion to Kenya, East Africa or PAPSS-style cross-border rails only happens after the gates in section 6 are passed. Keep the current stack (React PWA, Express, Postgres) and grow it as a modular monolith. Do not rewrite it.

Why: the product already does more than a first customer needs. What it lacks is proof: no real operator has used it daily, no real money has moved, and no real WhatsApp message has gone through Meta. Every extra feature before that proof adds risk without adding evidence.

---

## A. Current-state audit (MEASURED, repo at `e824c3c`, 2026-12-13)

### What exists and works in tests

| Area | State |
|---|---|
| Stack | React 19 + Vite + Tailwind 4 PWA; Express/TypeScript server (~11,200 lines in `server/`); embedded PGlite or hosted Postgres (Supabase, schema `tanexpo`). |
| Live site | https://safarisync.site on the Northflank free Sandbox (256 MB, US-Central), auto-deploys from `main`. |
| Tests | 14 suites, about 380 checks (security, integrity, WhatsApp, live-WhatsApp against a fake Meta server, money, payments, business, smart, realtime, rebook, media, hardening, AzamPay signature, storage). All pass on the embedded database and on Postgres 16. They run **by hand only**. |
| Security | scrypt passwords, hashed sessions, ownership checks on writes, server-computed money, rate limits, CSP, HMAC-checked webhooks, two-step login (TOTP) for operators and admins. |
| Money | Integer TZS amounts, double-entry `ledger_entries`, idempotency keys, a mock gateway, and an AzamPay adapter tested in the sandbox (login and checkout only). `PAYMENTS_MODE=simulated` in production. |
| WhatsApp | Mode A (alerts, digest, commands) and Mode B (forward to lead); link-by-message (no business verification needed); admin health check. Never run against Meta itself. |
| Operator side | Leads pipeline, quote builder, draft quotes, pay links, bookings, financials, plans, payout account, past travelers, checklists. |
| Tourist side | Home, Explore, Map, search, quote requests, checkout, voucher, reviews (only after a completed, paid booking). |
| Offline/real time | Outbox with idempotency, private cache, Server-Sent Events (measured at 0.8 s in a two-browser test). |

### Gaps found (MEASURED unless marked)

1. **No CI.** There is no `.github/workflows`, so nothing stops a broken commit reaching `main`, which auto-deploys to production.
2. **Database TLS is not verified.** In `server/db.ts` (around line 68), without `DATABASE_CA` the connection uses `rejectUnauthorized: false`. Production, which connects to Supabase over the internet, therefore accepts any certificate.
3. **No versioned migrations.** The schema is created by idempotent `CREATE ... IF NOT EXISTS` blocks plus one-off fixes in `server/db.ts`. There is no record of which migration ran when, and no rollback.
4. **Core records are JSON blobs.** `listings`, `leads`, `bookings`, `reviews` and `transactions` store `data JSONB`, and the database cannot enforce relations or state rules inside them. This was acceptable for speed, but money-adjacent rules live only in code.
5. **The ledger is TZS-only**, with no currency column. This is fine for Tanzania but blocks USD card payments and expansion.
6. **No availability or inventory model.** Booking is request-to-quote-to-pay. There are no dates, no capacity and no holds, so double-booking a lodge room or vehicle is possible. Safari operators sell custom trips, so this is acceptable for the wedge, but not for lodges or instant booking.
7. **No offline-payment reconciliation.** Operators are paid in cash, by bank transfer and by M-Pesa outside the platform. There is no way to record such a payment with proof and admin approval, so the ledger only sees money that passes through TANEXPO.
8. **Licensing is a single TALA number plus an admin toggle.** There is no licence class, no expiry date, no document, and no reminder before expiry.
9. **Backups exist and restore has never been tested.** `GET /admin/backup` exports JSON. Free Supabase has no point-in-time recovery.
10. **Single small instance.** The server runs on 256 MB of free hosting. Rate limits, the WhatsApp sender counters and SSE are held in memory.
11. **A Cloudflare Workers build fails on every commit** (connected in the Cloudflare dashboard, not in the repo). It is noise that hides real failures.
12. **Leaked secrets have not been rotated** (the database password, the Supabase secret key and the admin password were pasted in an earlier chat).

---

## B. Evidence report: claims in the strategy text

| Claim | Label | What the evidence says | What it means for TANEXPO |
|---|---|---|---|
| "lipa-py" library for Tanzanian mobile money | VERIFIED FACT (exists) / UNKNOWN (quality) | It is on PyPI ([pypi.org/project/lipa-py](https://pypi.org/project/lipa-py/)), MIT licence, early releases 0.1.x. The listed providers change between versions. The code and tests were not checked. | Not usable: our server is Node, not Python. Do not depend on it. |
| Detect the mobile network from the phone prefix (075 = M-Pesa, 071 = Tigo, 078 = Airtel) | HYPOTHESIS, unsafe | Tanzania has mobile number portability rules ([TCRA FAQ](https://tcra.go.tz/faq/frequent-asked-questions-on-numbering); [MNP regulations](https://ictpolicyafrica.org/en/document/alhhuue5lrq?page=4)), so a ported number keeps its old prefix. How much porting actually happens is UNKNOWN. | Keep what we have: the payer **chooses** their network, and the prefix only pre-selects it. Never route money on the prefix alone. |
| PAPSS covers Tanzania | VERIFIED FACT (partial) | PAPSS's June 2026 coverage document lists Tanzania with live participants, including NMB ([PAPSS coverage PDF](https://papss.com/wp-content/uploads/2026/06/PAPSS-PAYMENTS-NETWORK-COVERAGE_JUNE2026-1.pdf)). Bank of Tanzania's direct connection was reported as planned ([Daily News](https://dailynews.co.tz/tanzania-to-join-pan-african-payment-system-in-october/)); its current status is UNKNOWN. PAPSS says it connects 28 countries ([PAPSS, BEAC](https://papss.com/media/beac-joins-papss-connecting-payments-between-cemac-and-the-rest-of-africa/)). | These are bank-to-bank rails, not a checkout a tourist can use. Not relevant until cross-border operator payouts (year 2 or later). |
| PAPSSCARD | VERIFIED FACT | Launched June/July 2025 at the Afreximbank meetings, a joint venture with Mercury; early partners are in Rwanda and Nigeria ([ThisDay](https://www.thisdaylive.com/2025/07/01/in-major-feat-for-continent-first-pan-african-card-scheme-papsscard-launched/), [PAPSS](https://papss.com/?p=6525)). No Tanzanian issuer was found. | Ignore for now. |
| Pesalink–PAPSS link | VERIFIED FACT | Announced 26 Feb 2026: Pesalink became a PAPSS connectivity provider for more than 80 Kenyan institutions ([Capital FM](https://www.capitalfm.co.ke/business/2026/02/pesalink-papss-ink-deal-to-simplify-cross-border-payments/), [TechCabal](https://techcabal.com/2026/02/26/pesalink-taps-papss-network/)). | Kenya only. Relevant at the Kenya gate. |
| TurnStay (travel payments for African operators) | VERIFIED FACT (exists) / conflicting coverage | A Cape Town fintech that takes foreign card payments and pays out in local currency. It says it processed about US$60 m in H1 2026 for merchants in SA, Kenya, Tanzania, Botswana and Mauritius, with fees "from 1.6%" ([PhocusWire](https://www.phocuswire.com/interviews/startups/hot-25-travel-startups-2027-turnstay), [TechTrends KE](https://techtrendske.co.ke/2026/08/04/sa-fintech-turnstay-processes-60-5m-in-travel-payments-in-six-months/)). ITWeb lists a footprint without Tanzania ([ITWeb](https://www.itweb.co.za/article/turnstay-scales-from-start-up-to-r1bn-transactions/dgp45qaBljkvX9l8)). The numbers are the company's own. | **Important gap in our plan**: most safari clients are foreign and pay by card (ESTIMATE, to be confirmed with operators), but we only built mobile money. TurnStay is a possible partner for foreign card payments, or a competitor. Ask them. |
| Licensing by supplier type (TALA classes, fees) | UNKNOWN | Licensing comes from the Tourism Act 2008 (Cap. 65), Part VI ([tanzanialaws.com](https://www.tanzanialaws.com/tourism-act/)). A 2013 fact sheet says the licensing body is TTLB, formerly TALA, with yearly renewal and old fees (for example USD 2,000/5,000 for a tour operator, [HAT fact sheet](https://www.best-dialogue.org/wp-content/uploads/HAT-Fact-Sheet-2013-07.pdf)); those fees are out of date. Tourism (Fees and Charges) (Amendment) Regulations 2025 exist ([TRA PDF](https://www.tra.go.tz/images/uploads/regulations/Subsidiary_legislation_%28The_Tourism_%28Fees_and_Charges%29_%28Amendment%29_Regulations%2C_2025%29.pdf)). Current classes were not verified. | Licence fields should be **free-text class + number + expiry + document**, not a hard-coded list, until a lawyer or the Tanzania Tourist Board confirms the categories. Also: "TALA" in our UI may be an outdated name. Check it. |
| Selcom split payments | UNKNOWN | Secondary sources say Selcom does collections and disbursements ([comparison](https://mctaba.com/learn/tanzania/selcom-vs-clickpesa-vs-pesapal-vs-direct-api-tanzania)). No source documents split settlement. | Ask Selcom, AzamPay and ClickPesa the same written question (section E, task P3). |
| ClickPesa payouts | UNKNOWN | Official API docs were not found in this search. A community wrapper exists ([PyPI](https://pypi.org/project/tarxemo-django-clickpesa/)). | Same as above. |
| AzamPay | MEASURED | Our adapter logged in and created a checkout against the AzamPay sandbox (2026-12-12). We have not yet seen a callback sent by AzamPay, and the disburse checksum is unknown. | Still the first gateway to try. |
| Meta WhatsApp without business verification | VERIFIED FACT (earlier research, Meta docs) | 250 new business-initiated conversations per 24 h; no authentication templates; utility templates allowed; Graph v21 retired on 2027-01-21. | Enough for 10–50 operators. Verification becomes necessary at about 200 operators or when templates get blocked. |

---

## C. Target architecture

**Stays** (RECOMMENDATION): React PWA, Express, Postgres, one deployable unit (a modular monolith), Server-Sent Events, mobile money via adapters, the WhatsApp Cloud API through a single number.

**Changes, step by step and never as a rewrite:**
1. Versioned migrations (`schema_migrations` table with numbered files). The current idempotent blocks become migration 0001.
2. Verified database TLS (Supabase CA certificate).
3. A currency on every ledger line and payment intent (TZS stays the default).
4. Money-adjacent fields pulled out of JSON into real columns, one table at a time, starting with `bookings` (status, amounts, provider_id, tourist_id), behind tests.
5. Offline-payment records: the operator submits a payment with proof, an admin approves it, and only then is a ledger entry written.
6. A licence record with class, number, expiry and document, plus a reminder.
7. A second payment rail for foreign cards (provider to be decided after P3), behind the same `payment_intents` and ledger.

**Deferred** until a gate in section F is passed: availability/inventory holds (needed for lodges), multi-country tax and licensing, PAPSS/Pesalink, AI itinerary planning, native apps, splitting into microservices, Kubernetes, and moving to another framework (Next.js, NestJS and the like).

**Migration risk**: the hosted Supabase database already holds real data. Every schema change needs a backup taken first, a tested restore, and a forward-only migration that runs on a copy before production.

---

## D. Production-readiness assessment

| Capability | Status | Why |
|---|---|---|
| Real operators using the CRM | **Partially ready** | Works in tests and on the live site, but no operator has used it daily. Sign-up is short. |
| Real tourists browsing and requesting quotes | **Partially ready** | Works. The catalog is thin and the Swahili text has not been reviewed by a native speaker. |
| Real bookings | **Partially ready** | Quote → booking → voucher works. There is no inventory, so it suits custom safaris only. |
| Real payments (money in) | **Not ready** | `PAYMENTS_MODE=simulated`. AzamPay has only been tried in the sandbox; no real callback has been seen. No card rail for foreign tourists. |
| Payouts to operators | **Not ready** | Payouts are recorded and sent by hand; automatic disbursement is not built. Acceptable for under about 20 bookings a month if reconciled every week. |
| Refunds | **Partially ready** | Policy and ledger are done; the money goes back by hand. No dispute flow. |
| Personal data | **Partially ready** | Hashed secrets, phone masking in logs, account deletion. Lawyer review of the privacy policy (PDPA) is still needed, and leaked secrets are not yet rotated. |
| WhatsApp | **Not verified** | Built and tested against a stand-in; never run against Meta. |
| Traffic | **Not verified** | About 82 MB of RAM. Never load-tested. The free 256 MB instance has no backups or SLA. Expected to handle tens of operators (ESTIMATE). |
| Disaster recovery | **Not ready** | A backup export exists; restore has never been tested; free Supabase has no PITR. |
| Change safety | **Not ready** | No CI. Every merge to `main` deploys straight to production. |

---

## E. Prioritized backlog

**Status 2026-12-13:** E1 (CI), E2 (database TLS, with a reported fallback), E3 + E4 (recovery backup with a tested restore drill, numbered migrations), E5 (payments made outside TANEXPO) and E9 (licence record with expiry) are built and tested on branch `claude/trusting-ride-17euiv`. While doing E3 we found the old backup left out every money table and all password hashes, so it could not have restored the business. E6, E7, E11 and E12 need Niven.


P0 = before any real money or more than 10 operators. P1 = before 50 operators. P2 = before leaving Tanzania. Effort is in focused engineering days (ESTIMATE).

| # | Pri | Problem | Solution | Depends on | Acceptance criteria | Tests | Risk | Effort |
|---|---|---|---|---|---|---|---|---|
| E1 | P0 | Broken commits deploy to production | GitHub Actions: `npm ci`, `tsc`, `build`, `npm test` on every PR and on `main`; Niven turns on branch protection | none | A PR with a type error shows a red check; `main` cannot be merged red | The workflow itself; one deliberately failing PR | Low | 0.5 |
| E2 | P0 | Database TLS not verified | Ship the Supabase CA (public certificate, not a secret) and set `DATABASE_CA`; refuse to start in production without verification unless `DATABASE_SSL_INSECURE=true` is set on purpose | Supabase CA file | Connecting to a server with a wrong certificate fails; the live site still connects | Storage/db test with a self-signed Postgres | Medium (a wrong CA takes the site down, so roll out with the escape hatch) | 0.5 |
| E3 | P0 | Restore never tested | Write `scripts/restore-drill`: take a backup, restore it into an empty Postgres, compare row counts and ledger balance. Run it monthly | none | Restored database passes the integrity suite, ledger debits equal credits | The drill script in CI against local Postgres | Low | 1 |
| E4 | P0 | No migration history | `schema_migrations` table plus numbered SQL files; the current schema becomes 0001; startup applies pending files in a transaction | E3 | Fresh and existing databases end with the same schema (`pg_dump --schema-only` diff is empty) | Run on embedded, Postgres, and a copy of the live schema | Medium | 2 |
| E5 | P0 | Operators get paid outside the platform; the ledger is blind | Offline payment: operator records amount, method, reference and a photo; admin approves or rejects; approval writes a balanced ledger entry and an audit row. The operator can never mark their own booking settled | E4 | An unapproved record changes no balance; approval does; operators and staff cannot approve; every step is in the audit log | New suite: ownership, double-approval, amount limits, ledger balance | Medium | 3 |
| E6 | P0 | No real money test | AzamPay live: one real 1,000 TZS payment end to end, callback seen, ledger written, refund by hand, all written up | AzamPay contract; Niven | A real callback is stored and verified; amounts match; the procedure is in `docs/PAYMENTS.md` | A manual run with screenshots, then a test that replays the stored callback | High (real money), so keep a small amount and keep the switch off by default | 1 + waiting |
| E7 | P0 | WhatsApp never run against Meta | Niven completes `docs/WHATSAPP_SETUP.md` steps 1–8; check Money desk > WhatsApp | Niven: SIM, Meta app | One operator linked; an alert, a command and a forwarded message work on real phones | Manual run, recorded | Low | 0.5 + Niven |
| E8 | P1 | Foreign tourists cannot pay by card | Ask TurnStay, Flutterwave, Pesapal and DPO for cards plus USD settlement; add a `currency` column to the ledger first | Answers to P3; E4 | A USD card payment produces a balanced ledger in USD with a recorded exchange rate | Payments suite in two currencies | Medium | 3–5 |
| E9 | P1 | Licence is a single number | Licence record: authority, class (free text), number, issue/expiry dates, document; reminders at 60/30/7 days; Verified badge removed when the licence expires | E4 | An expired licence removes the badge automatically; documents are visible to the owner and admins only | New suite | Low | 2 |
| E10 | P1 | Money rules live inside JSON | Move `bookings` status and amounts into real columns with CHECK constraints | E4, E3 | Existing bookings migrate with equal totals; invalid states are rejected by the database | Money, payments and business suites unchanged and green | Medium | 3 |
| E11 | P1 | Free hosting, no backups, no SLA | Paid Northflank instance (512 MB+) and Supabase Pro (daily backups) before real money | Budget | Restore drill passes against the paid backup | E3 | Low | 0.5 + money |
| E12 | P1 | Cloudflare failure noise; leaked secrets | Niven disconnects the Workers project, rotates the 5 secrets, turns on admin 2FA | Niven | Main shows only green checks; old secrets fail | Manual | Low | Niven |
| E13 | P2 | Double booking for lodges and vehicles | Availability and holds model | Gate 2 | No overlapping confirmed bookings on one unit | New suite | High | 5+ |
| E14 | P2 | Kenya | KES currency, Kenyan licensing, M-Pesa Daraja, possibly Pesalink | Gate 3 | Separate country config; no Tanzanian assumptions in code | Full suite per country | High | 10+ |

---

## F. Five-year roadmap with gates

Each stage starts only when the previous gate is **measured**, not hoped. The numbers are HYPOTHESES to adjust once real data exists.

| Stage | Period (ESTIMATE) | Focus | Gate to move on |
|---|---|---|---|
| 0. Prove it works | now → Feb 2027 | E1–E7, demo to 10 Arusha operators | 10 operators linked on WhatsApp; at least 5 use it weekly for 4 weeks in a row; at least 1 asks about price; 1 real payment made end to end |
| 1. Prove they pay | → mid 2027 | Real payments (mobile money + cards), offline reconciliation, Pro plan | 30 active operators; 50 paid bookings through TANEXPO; ledger reconciles monthly with zero unexplained differences; at least 10 paying Pro operators or commission covering hosting |
| 2. Prove tourists come | 2027–2028 | Marketplace on real inventory, reviews, SEO, Zanzibar and Dar | 30% of bookings come from the marketplace, not operator links; monthly churn of operators under 5%; licence data verified for every listed operator |
| 3. Second country | 2028–2029 | Kenya (Pesalink/PAPSS relevant here), multi-currency, country config | Tanzania profitable per booking; one local partner in Kenya; legal review done |
| 4. Region and platform | 2029–2031 | East Africa, operator financing data (ALERA tie-in), APIs for others | Unit economics positive in 2 countries; audited financials |

---

## G. The five highest-impact next tasks

1. **E1 CI on GitHub Actions**: smallest change, protects everything else. Acceptance: a red check on a broken PR, green on `main`.
2. **E2 verified database TLS**: one config change plus a public CA file, with an escape hatch. Acceptance: a wrong certificate is refused; the live site stays up.
3. **E3 + E4 restore drill, then versioned migrations**: prerequisite for every schema change after this. Acceptance: restore passes integrity checks; the schema diff is empty.
4. **E5 offline-payment reconciliation**: the feature operators actually need on day one (most money will still move outside the platform at first). Acceptance: see the table; operators can never settle their own bookings.
5. **E6 + E7 first real payment and first real WhatsApp message**: mostly Niven's steps, with me on hand. Acceptance: callback and message seen in production logs and screenshots.

**Business questions to answer in parallel (no code):**
- P1. Ask 10 Arusha operators: how do their clients pay today (card, bank wire, M-Pesa, cash)? What percentage is foreign?
- P2. Ask the Tanzania Tourist Board or a lawyer: current licence categories, the licensing body's name (TTLB vs TALA), and expiry rules.
- P3. Send one written question to AzamPay, Selcom, ClickPesa, Pesapal, Flutterwave and TurnStay: "Can you collect from a tourist (mobile money and card) and automatically split the payment between us and an operator's account in Tanzania? Fees? Licence needed on our side?"
