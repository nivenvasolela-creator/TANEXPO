# TANEXPO: what to do next (2026-12-14)

The app has most of the parts a tourism business needs: operator CRM, WhatsApp layer, quotes, bookings, mobile-money checkout, ledger, Money desk, travel guide. What is missing is mostly not code. It is real users, real accounts (Meta, AzamPay, hosting) and a lawyer. This list puts everything in the order that makes the business run smoothly, and says who does each item.

Who: **N** = Niven, **S/H** = Selemani or Harrison, **C** = Claude (code), **L** = lawyer.
Size: S = under a day, M = 1-3 days, L = a week or more.

---

## Stage 0: this week (safety and hygiene)

| # | What | Why | Who | Size |
|---|---|---|---|---|
| 0.1 | Rotate the 5 leaked secrets and turn on two-step login for admin | They were pasted in chat; anyone who saw them can get in | N | S |
| 0.2 | Set `BACKUP_ENCRYPTION_KEY`, download the first recovery backup, store it in Google Drive | Free Supabase has no restore; one bad day loses everything | N | S |
| 0.3 | Check Money desk > Security says "certificate is checked", then set `DATABASE_SSL_STRICT=true` | Confirms the database link cannot be intercepted | N | S |
| 0.4 | Set `COMMISSION_RATE=0.12`, `FOUNDING_AUTO_SLOTS=20`, `PUBLIC_BASE_URL=https://safarisync.site` | Live prices still follow old settings | N | S |
| 0.5 | Turn on branch protection for `main` (require the "test" check) | Nothing broken reaches the live site | N | S |
| 0.6 | Disconnect the Cloudflare Workers project from GitHub | Red X on every commit hides real failures | N | S |
| 0.7 | Free uptime monitor on `https://safarisync.site/api/health` (UptimeRobot) + `ALERT_WEBHOOK_URL` to a Discord/Slack channel | You hear about downtime before operators do | N | S |
| 0.8 | Submit `sitemap.xml` in Google Search Console | The 62 guide pages and operator pages start showing in Google | N | S |

## Stage 1: the operator demo (next 2-4 weeks): the most important stage

The app is ahead of its users. Nothing below Stage 2 matters until operators want it.

| # | What | Why | Who | Size |
|---|---|---|---|---|
| 1.1 | Get a SIM for the TANEXPO WhatsApp number and finish `docs/WHATSAPP_SETUP.md` steps 1-8 | WhatsApp is the hook for operators and has never run against Meta | N | S + waiting |
| 1.2 | Submit the message templates from Money desk > WhatsApp; wait for approval | Monday digest and reminders need approved templates | N | S + days |
| 1.3 | Show the demo to 10 Arusha operators (`docs/DEMO.md`). Sign each one up on their own phone in front of you | Watch where they get stuck; that is the real bug list | N + S/H | M |
| 1.4 | Write down, per operator: did they ask "when can I start?", give their real WhatsApp, or ask the price? | These are the only success signals; compliments do not count | N + S/H | S |
| 1.5 | Fix what the visits show (expect: sign-up wording, package entry, Swahili words) | Small fixes after real use beat big features before it | C | M |
| 1.6 | Native-speaker check of all Swahili (`src/i18n/swDictionary.ts`, bot replies) + translate the 61 guide descriptions | Swahili written by a non-native speaker will read oddly to operators | S/H, then C loads it | M |
| 1.7 | Help each operator add 3 packages with real photos (or use the photo shoot request) | Empty profiles kill the tourist side | N + operators | M |
| 1.8 | Weekly numbers page for the founders (see 4.1) | You need to know if usage grows without asking each operator | C | S |

## Stage 2: before real money moves (1-2 months)

| # | What | Why | Who | Size |
|---|---|---|---|---|
| 2.1 | Lawyer: payment service rules (Bank of Tanzania), PDPA registration, Terms/Privacy, cancellation policy, claims shown in the app (full list in `docs/LAUNCH.md` step 5) | Holding travelers' money may need a licence | L | M + waiting |
| 2.2 | Send the AzamPay email (in `docs/LAUNCH.md` step 4) and ask Flutterwave and Selcom the same | Split settlement means you never hold operators' money | N | S + waiting |
| 2.3 | Paid hosting: Northflank paid (512 MB+, EU region) + Supabase Pro | Free tiers sleep, pause and have no backups | N | S + ~USD 30-45/month |
| 2.4 | Password reset by SMS (Africa's Talking or Beem) or email | Today a forgotten password locks an operator out for good | C (needs an SMS account from N) | M |
| 2.5 | Verify phone numbers at sign-up with a one-time code (same SMS provider) | Stops fake accounts and fake reviews | C | S |
| 2.6 | Admin screen to clear two-step login for a lost phone (with audit row) | Today it needs a database edit | C | S |
| 2.7 | AzamPay production keys; one real 1,000 TZS payment end to end, callback seen, refund by hand, written up | Proves real money works before travelers rely on it | N + C | S + waiting |
| 2.8 | Switch the live site off the AzamPay sandbox (`PAYMENTS_MODE=live`) only after 2.1, 2.3 and 2.7 | Sandbox payments currently mark bookings paid | N | S |
| 2.9 | Move booking status and amounts into real database columns with checks (audit item E10) | Money rules inside JSON are easier to break | C | M |
| 2.10 | Sign-in tokens in HttpOnly cookies + CSRF protection | Harder to steal a session if a script ever gets in | C | M |
| 2.11 | Email or SMS receipt + voucher after payment | Travelers expect proof outside the app | C | S |

## Stage 3: run the business smoothly (the "software counterpart" for the team)

These turn the app into the tool the three founders run TANEXPO with day to day.

| # | What | Why | Who | Size |
|---|---|---|---|---|
| 3.1 | **Founders' dashboard** in the Money desk: sign-ups, active operators, leads, median reply time, quotes sent, bookings, money collected, fees earned, per week | One screen tells you if the business is working | C | M |
| 3.2 | **Operator pipeline** for the team: which operators were visited, signed up, linked WhatsApp, added packages, got a first booking; notes and next step | Selling to operators is the main job right now; keep it in one place, not in heads | C | M |
| 3.3 | **Support inbox**: travelers and operators report a problem in the app; admin sees, replies and closes it | Problems now arrive by phone call and get lost | C | M |
| 3.4 | **Disputes and refunds flow**: traveler opens a dispute on a booking; admin sees both sides, chat history and payments; decision writes the refund | Cancellations will happen; a clear process protects trust | C | M |
| 3.5 | **Verification queue**: licence document upload, admin approve/reject with reason, reminders (builds on the licence record) | "Verified" is the promise to travelers | C | S |
| 3.6 | **Review moderation**: report a review, admin hides with reason, operator reply stays | Stops abuse without deleting honest bad reviews | C | S |
| 3.7 | **Automatic payouts** once AzamPay sends the disburse details (or split settlement) | Paying by hand does not scale past ~20 operators | C | M |
| 3.8 | **Monthly statement per operator** (bookings, fees, payouts) as PDF/CSV, sent on WhatsApp | Operators need it for their own books and tax | C | S |
| 3.9 | **Commission invoices** for payments made outside TANEXPO (recorded offline) and a way to collect them | Today the fee is recorded as owed but not collected | C | M |
| 3.10 | **Exchange rate** for USD prices from a daily source, stored with each booking | USD totals must not drift | C | S |

## Stage 4: grow the tourist side (after operators are active)

| # | What | Why | Who | Size |
|---|---|---|---|---|
| 4.1 | Simple private analytics (own events table, no third-party trackers): searches, guide views, quote requests, drop-off points | Know which places and screens bring bookings | C | S |
| 4.2 | Card payments for foreign tourists (Flutterwave, Pesapal, DPO or TurnStay) with USD settlement | Most safari travelers pay by card, not mobile money | N picks provider, C builds | L |
| 4.3 | Web push notifications in the PWA ("your quote arrived") | Travelers leave the tab; push brings them back without an app store | C | M |
| 4.4 | Trip planner: pick places from the guide, get a suggested route and days, send as one quote request to several operators | Turns the Discover guide into leads | C | L |
| 4.5 | Compare quotes side by side for one request | Travelers ask 2-3 operators; help them choose on the platform | C | M |
| 4.6 | Photos for the 9 guide places that have none (operators' own photos with permission) | Plain cards look unfinished | N + operators, C imports | S |
| 4.7 | Availability and holds for lodges and vehicles (audit item E13) | Needed before lodges join; prevents double booking | C | L |

## Stage 5: later (only when the gates in `docs/STRATEGY_AUDIT.md` are met)

- Zanzibar and Dar es Salaam operators, then Kenya (KES, M-Pesa Daraja, Kenyan licensing).
- AI itinerary planning on real inventory (Gemini, text treated as data, prices always from operators).
- Capacitor app-store wrapper, only if push or store presence is really needed.
- Operator financing with ALERA, using their booking history (with their consent).

---

## Keep doing every time

- Download the encrypted recovery backup before every deploy.
- Every change goes through a PR with green checks; tests on both databases.
- New English text gets Swahili (`node scripts/i18n-extract.mjs --missing` must say 0).
- After a deploy, open the app on a real cheap Android phone over mobile data.
- Never put secrets in chat; use Northflank's environment settings.
