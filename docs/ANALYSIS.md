# TANEXPO: what's wrong, what to fix, how to make money

Written 2026-12-12 after a full pass over the code and the live site (safarisync.site). Every point below comes from running the app or reading the code, not from guesses. Prices are proposals to test with operators, not final.

---

## 1. The short version

- **The product works end to end.** On the live site, a traveler can find an operator, request a quote and get one back, then pay with real (sandbox) mobile money. TANEXPO's cut and the operator's share are recorded automatically.
- **The biggest risks are not code.** They are:
  - leaked secrets that still need rotating
  - no refund/cancellation money flow
  - legal review not done
  - zero real operators using it yet
- **Money model:** keep the per-booking commission as the main income. Add a cheap monthly plan for the operator CRM/WhatsApp tools, plus paid "Featured" spots. Don't charge travelers yet.
- **Next 2 weeks:** rotate secrets, put the demo in front of 10 Arusha operators, and watch the success signals (CLAUDE.md section 2).

---

## 2. What's wrong (ranked)

### A. Must fix before real money moves

| # | Problem | Why it matters | Fix |
|---|---|---|---|
| 1 | **Secrets were pasted in chat**: DB password, Supabase secret key, admin password, AzamPay API key and callback token | Anyone with the chat log can read the database or fake payment callbacks | Rotate all five. 15 minutes in Supabase, Northflank and the AzamPay portal |
| 2 | **No refund flow.** A traveler can cancel a booking, but a *paid* booking has no refund path. The ledger only handles double payments (`refunds_payable`) | First cancelled paid trip = angry traveler + manual mess | Add a cancellation policy per package (e.g. full refund 30+ days out, 50% at 7-30, none under 7), an admin "Refund" button, and ledger entries that reverse fee + payout |
| 3 | **Payouts are manual.** AzamPay disbursement needs checksum fields they give each merchant | Someone has to send operators their money by hand | Ask AzamPay for the disburse credentials. Until then, a weekly payout run from the admin screen with a CSV export |
| 4 | **"TANEXPO won't hold money" is not true yet.** Collections land in TANEXPO's AzamPay wallet | Holding customer funds can need Bank of Tanzania approval | Ask AzamPay/Flutterwave/Selcom for **split settlement** (operator share goes straight to them). Get a lawyer's view (item 5) |
| 5 | **Legal pages are drafts**: Bank of Tanzania rules, Tourism Act claims, PDPA, terms | Real money plus personal data means real liability | One paid lawyer review. Register with the PDPC (data protection) |
| 6 | **No second factor for admin/operators** | One stolen password = payouts redirected | OTP over WhatsApp (already built for linking) when changing payout account and on admin login |

### B. Reliability (the site must not fall over in front of operators)

| # | Problem | Fix |
|---|---|---|
| 7 | Hosting is a **free 256 MB sandbox in US-Central**, about 250 ms from Dar | Move to an EU region (closest cheap option) on a paid tier, ~$5-10/month |
| 8 | **Free Supabase pauses after a week idle** and has no point-in-time backups | Supabase Pro ($25/month) once operators rely on it. Until then, the admin backup export weekly |
| 9 | **No error monitoring**: when something breaks we find out from users | Free Sentry plan + a free uptime checker (UptimeRobot) on `/api/health` |
| 10 | App **polls 5 endpoints every 10 s**: heavy on prepaid mobile data | Poll every 30-60 s and only while the tab is visible; later push via WhatsApp/websocket |
| 11 | Rate limits and OTP counters live in memory (reset on restart) | Fine for one server. Move to Postgres/Redis when running 2+ |
| 12 | Cloudflare Workers check fails on every commit | Disconnect that project in Cloudflare (Niven only) |

### C. Product and growth gaps

| # | Problem | Fix |
|---|---|---|
| 13 | **Google can't really read the site.** It is a single-page app, so operator and place pages have no server-rendered HTML | Pre-render place and operator pages (`/places/serengeti`, `/operators/123`) with real titles and descriptions. This is the free marketing channel for a marketplace |
| 14 | **Videos:** 40 MB limit, no compression. iPhone `.mov` (HEVC) won't play on many cheap Android phones | Short term: tell operators to share as MP4. Later: transcode with a video service (Cloudflare Stream or Mux, a few dollars/month) |
| 15 | Operator sign-up is 4 steps | Cut to name + phone + password. Ask for the TALA licence later, before verification |
| 16 | **No product analytics**, so we can't measure "operators come back" | Privacy-friendly counters (Plausible or a simple events table): sign-ups, quotes sent, bookings, WhatsApp replies |
| 17 | WhatsApp has never run against Meta. Gemini lead parsing has never had a live call | Start Meta business verification now (takes days) |
| 18 | Fake reviews still possible with a colluding traveler | Only allow reviews after a *real* payment (now possible with AzamPay) |
| 19 | Swahili was written by a non-native speaker | Selemani/Harrison read `src/i18n/swDictionary.ts` |
| 20 | Name is provisional (tanexpo.com taken; live on safarisync.site) | Decide before printing anything or applying for licences |
| 21 | Test operator "Media Test (delete me)" (id 102) is still on the live site | Fixed in this release: admin menu > Verify operators > **Hide** |

### D. Tech debt (not urgent)

- Every table stores a JSON `data` copy next to real columns, so two sources of truth can drift. Move to real columns step by step (`docs/BLUEPRINT.md`).
- `server/api.ts` is ~2,900 lines. Split it by area (auth, catalog, leads, bookings, admin) when next touched.
- Much of the older UI was generated by Gemini. Keep re-reading screens with fresh eyes (the calm-UI passes removed a lot).

---

## 3. What this release fixed and added

- **Full-screen photo viewer** (Apple Photos style): tap any place photo, package photo or business photo.
  - It opens the sharpest version: new uncropped 2048 px copies of every destination photo, instead of the small 1280 px crops.
  - Pinch or double-tap to zoom (up to 5x) and drag around.
  - Swipe sideways to change photo; swipe down or press back to close; tap to hide the controls.
  - Thumbnails along the bottom, keyboard and mouse-wheel support on laptops.
- **Business photos & videos** for operators (Profile page): up to 20 photos + 3 videos of their team, vehicles, camp or office.
  - Shown at the top of their public page and used as their card's cover photo.
  - Same safety rules as package media: owner only, file type checked from the bytes, location data stripped on the phone, files deleted when removed or when the account is closed.
- Operators can tap their own uploaded photos and videos to preview them full screen.
- **Admin "Hide operator"**: takes spam or test accounts off the public site with their packages and reviews. Nothing is deleted.
  - Hidden operators can't receive quote requests.
  - The owner and travelers who already booked still see them.
  - Only an admin can un-hide; editing the profile doesn't.
- Closed operator accounts are now hidden from the public automatically, and their business photos are deleted.

---

## 4. How TANEXPO makes money

### Principles
1. **Operators pay when they earn.** Commission on bookings paid through TANEXPO is fair and easy to explain: "no booking, no fee".
2. **The CRM/WhatsApp tools are the hook.** A small monthly plan pays for them and cuts the commission rate. That gives operators a reason to keep bookings on the platform.
3. **Travelers pay nothing at first.** Trust and the "pay safely on TANEXPO" habit matter more than a 2% fee.
4. **Everything is clearly labelled.** Sponsored spots say "Sponsored". Verified stays about the licence, never about who paid.

### The menu

| Stream | What the operator gets | Proposed price | When |
|---|---|---|---|
| **Booking commission** | Leads, payments, payout, reviews | **Founding operators: 8%** for 12 months. Standard 12% (Free plan), 10% (Pro), 8% (Business). Today's code uses a flat 15% (`COMMISSION_RATE`) | Now (already built) |
| **Pro plan** | Unlimited packages, WhatsApp alerts + Monday digest, quote builder, stats, lower commission | **TZS 49,000 / month** (~$19), or TZS 490,000 / year (2 months free) | After 10 operators use the free version weekly |
| **Business plan** | Everything in Pro + 3 staff logins, own mini-site link, data export, priority support, 8% commission | **TZS 149,000 / month** (~$57) | When an operator asks for staff accounts |
| **Featured spot** | Top of an activity (e.g. Safari) or a place guide (e.g. Serengeti), labelled "Sponsored" | **TZS 35,000 / week** per slot, max 2 slots per page | Once there's real traveler traffic (500+ visits/week) |
| **Pay-per-lead** (alternative for operators who refuse commission) | A qualified quote request | **TZS 5,000 per lead**, charged only if they reply | Optional experiment |
| **Media service** | We photograph/film their vehicles and a real trip for their listings | **TZS 150,000** per shoot (Arusha), split with a local photographer | Any time; also helps listing quality |
| **Partner commissions** | Travel insurance, eSIMs, airport transfers, park-fee help offered at checkout | 5-15% from the partner, no cost to the operator | After payments are stable |
| **Traveler protection fee** | Escrow until the trip happens + refund guarantee | 2-3% added for the traveler, optional | Later, once refunds work (item 2) |
| **Operator financing (ALERA)** | Loans based on booking history | Referral fee | Long term only (CLAUDE.md section 1) |

### What the numbers could look like (illustrative)

- An average booking: 2 people x 3-day northern safari ≈ **TZS 3,900,000** (~$1,500). A 10% fee ≈ **TZS 390,000** per booking.
- With 20 operators x 3 platform bookings/month = 60 bookings, that's ≈ **TZS 23.4M/month** (~$9,000) in commission.
- Pro plans add 20 x 49,000 = **TZS 0.98M/month**.
- Commission is the real engine; plans mainly pay for WhatsApp/hosting and keep operators loyal. That's why plans *lower* the commission instead of adding to it.
- Mobile money takes at most **TZS 5,000,000 per payment** (AzamPay limit). Bigger trips need a deposit + balance (see build list below).

### How to build it (in order)

1. **Per-operator commission rate** (small).
   - Add `commission_rate` to providers, set by admin; booking creation reads it instead of the global `COMMISSION_RATE`.
   - Each booking already stores its own fee, so old bookings don't change.
   - This enables the 8% founding deal right away.
2. **Deposits** (medium).
   - "Pay 30% now, rest 14 days before the trip": two payment intents per booking.
   - The ledger already supports this shape. Needed for the 5M TZS mobile-money limit and normal safari practice.
3. **Refunds + cancellation policy** (medium). Item 2 above; required before charging a protection fee.
4. **Plans** (medium).
   - Tables: `plans` (id, name, monthly_tzs, commission_rate, limits) and `provider_subscriptions` (provider_id, plan_id, paid_until, payment_intent_id).
   - Monthly charge: an AzamPay push prompt (mobile money has no automatic card-style renewal). Send a WhatsApp reminder 3 days before `paid_until`, then a 7-day grace period, then fall back to Free.
   - A server-side `requirePlan('pro')` check guards each paid feature. The server decides, never the app.
5. **Featured spots** (small, once there's traffic).
   - `promotions` table (provider_id, slot, starts_at, ends_at, payment_intent_id).
   - The catalog puts active promotions first with a "Sponsored" label. Admin approves each one.
6. **Pricing page + billing screen** in the operator dashboard; invoices with TIN/VAT once TANEXPO is VAT-registered (ask the accountant).

### How to sell it to operators
- Lead with "free to start: your bookings, quotes and WhatsApp alerts in one place". Mention the commission only alongside payout ("we collect, keep 8%, send you the rest").
- Offer the **founding deal** (8% for 12 months, Pro free for 3 months) to the first 20 Arusha operators in exchange for weekly feedback.
- Ask the price question directly in demos. "When can I start?" and "how much?" are the signals that count.

---

## 5. The next 30 days

| Week | Do |
|---|---|
| 1 | Rotate the five secrets. Hide test operator 102. Start Meta business verification. Ask AzamPay for disbursement credentials + split settlement |
| 1-2 | Demo to 10 Arusha operators (`docs/DEMO.md`). Record who asks "when can I start / how much" |
| 2 | Build per-operator commission + founding deal. Error monitoring + uptime check. Slower polling |
| 3 | Refund/cancellation flow + deposits |
| 4 | Lawyer review of terms/privacy/payments wording. Decide the final name. Pre-rendered pages for Google |
