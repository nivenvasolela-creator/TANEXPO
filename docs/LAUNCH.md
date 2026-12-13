# TANEXPO launch checklist

## Before real money: the things only you can do (Dec 2026)

The app is built for launch. What is left needs your accounts, your signature or a lawyer. Do them in this order.

### 1. Rotate the five secrets that were pasted in chat (30 minutes, do it today)

These were pasted into chat sessions, so treat them as known to others. Make a new one of each, put it in Northflank (service > Environment), then delete the old one.

- [ ] Supabase database password: Supabase > Project `tanexpo` > Settings > Database > Reset password. Update `DATABASE_URL` in Northflank.
- [ ] Supabase secret key: Settings > API keys > create a new secret key, update `SUPABASE_SERVICE_ROLE_KEY`, then revoke the old key.
- [ ] Admin password: change `ADMIN_SEED_PASSWORD` in Northflank. On restart the old admin password stops working and admin sessions are signed out.
- [ ] AzamPay client secret and API token: AzamPay developer portal > your app > regenerate. Update `AZAMPAY_CLIENT_SECRET` and `AZAMPAY_API_KEY`.
- [ ] Callback link token: set a new random `PAYMENTS_WEBHOOK_TOKEN` (32+ characters) and give AzamPay the new callback URL (see `docs/PAYMENTS.md`).

Then turn on **two-step login** for the admin account: account menu > Money desk > Security.

### 1b. Backups and database security (15 minutes)

- [ ] Set `BACKUP_ENCRYPTION_KEY` in Northflank (a long random phrase; keep it in a password manager, not with the backups). Then Money desk > Security > Recovery backup > Download, and store the file in Google Drive. Repeat before every update and weekly. Details: `docs/BACKUPS.md`.
- [ ] After the next deploy, open Money desk > Security > Database connection. If it says "the database's certificate is checked", set `DATABASE_SSL_STRICT=true` in Northflank. If it says NOT checked, tell Claude what Money desk > Errors shows.

### 2. Set the new prices in Northflank (5 minutes)

- [ ] `COMMISSION_RATE=0.12` (or delete the variable: 12% is now the default). If it still says `0.15`, operators on the Free plan pay 15%.
- [ ] `FOUNDING_AUTO_SLOTS=20`: the first 20 operators to sign up get 8% for 12 months automatically. Set `0` to choose by hand in Money desk > Commission deals.
- [ ] Optional `PUBLIC_BASE_URL=https://safarisync.site` so shared links and the sitemap always use the main domain.
- [ ] Optional `ALERT_WEBHOOK_URL`: a Slack or Discord "incoming webhook" URL. Crashes and errors on users' phones are then sent there (at most one message per kind of error every 10 minutes). Without it, errors are still listed in Money desk > Errors.

### 3. Hosting that does not fall asleep (half a day, about USD 30-45/month)

The free Northflank sandbox (256 MB, US region) and free Supabase (pauses after a week idle, no point-in-time backups) are fine for demos, not for holding travelers' money.

- [ ] Move the app to a paid plan in an EU region close to Tanzania (Northflank paid, Render Starter in Frankfurt, or Fly.io in Johannesburg). Keep one instance (see CLAUDE.md, rate limiters are in memory).
- [ ] Supabase Pro (USD 25/month): no pausing, daily backups, point-in-time recovery add-on. Project region eu-central-1 is already right.
- [ ] Free uptime check: https://uptimerobot.com, monitor `https://safarisync.site/api/health` every 5 minutes, alerts to your phone. The endpoint answers 503 if the database is down.
- [ ] Disconnect the Cloudflare Workers project from the GitHub repo (it fails on every commit).
- [ ] Submit `https://safarisync.site/sitemap.xml` in Google Search Console (https://search.google.com/search-console). Place and operator pages now have their own titles, photos and descriptions.

### 4. AzamPay: split settlement and payouts (send this email)

Today TANEXPO receives the whole payment and pays operators by hand from the Money desk. That works for 10-20 operators, but holding other people's money may need a Bank of Tanzania licence (see step 5). Ask AzamPay (and, in parallel, Flutterwave Tanzania and Selcom) whether they can split each payment at source.

> Subject: TANEXPO merchant: split settlement and disbursement API
>
> Hello AzamPay team,
>
> TANEXPO (app name "TANEXPO ") is a tourism marketplace in Arusha and Dar es Salaam. Travelers pay tour operators through our checkout (mobile money, sandbox integration complete).
>
> 1. Split settlement: can one checkout be settled to two accounts, our commission (8-12%) to TANEXPO and the rest directly to the operator's mobile money or bank account? If yes, what does the operator need to register?
> 2. Disbursement: please send the checksum fields and production credentials for the disburse API so we can pay operators automatically.
> 3. Refunds: is there a refund or reversal API for a completed mobile money checkout, or should we refund by disbursement?
> 4. Callbacks: please confirm the public key endpoint used to verify signed callbacks in production.
> 5. Limits and fees: per-transaction and daily limits per network, and your fee per transaction.
>
> Thank you,
> Niven, CTO, TANEXPO

- [ ] Sent to AzamPay
- [ ] Sent the same questions to Flutterwave Tanzania and Selcom (compare fees and whether they split)

### 5. Lawyer (before switching `PAYMENTS_MODE=live`)

Ask a Tanzanian lawyer with fintech experience:

- [ ] Does collecting travelers' money and paying operators later make TANEXPO a payment service provider under the National Payment Systems Act 2015 (Bank of Tanzania)? If yes, is split settlement through a licensed PSP (step 4) enough to avoid it?
- [ ] Review the Privacy Policy and Terms (drafts in the app footer) against the Personal Data Protection Act 2022; register with the Personal Data Protection Commission if required.
- [ ] The cancellation policy shown before payment (full refund 30+ days before, half at 7-29 days, none under 7 days, full if the operator cancels): is it fair and enforceable, and who carries the refund when the operator was already paid?
- [ ] Tourism Act / TALA: anything TANEXPO itself needs as a booking platform.
- [ ] Sponsored listings and partner offers: the labels "Sponsored" and "TANEXPO may earn a small fee" are shown; confirm that is enough.
- [ ] Remove or confirm the claims in the app ("Registered in Dar es Salaam & Arusha", Bank of Tanzania TZS notes).
- [ ] Sign-up consent (since 2026-12-13): instead of a tick box, the button reads "Create account" with "By creating an account you agree to the Privacy Policy and Terms" right under it (both linked), and the consent time is stored. Confirm this is enough under the PDPA, or say if a tick box is needed.

### 6. Clean-up on the live site

- [ ] Hide the test operator "Media Test (delete me)" (id 102): account menu > Verify operators > Hide.
- [ ] Ask Selemani or Harrison to read the new Swahili screens (plans, deposits, cancellations, two-step login, the new sign-up sheet, "get to know you" steps and checklists).

---


Everything needed to take TANEXPO from this repository to operators' phones, in the order to do it. Steps 1 and 2 get a demo in front of operators. Step 4 (Meta) takes days of waiting, so start it today alongside them.

The links were written without being able to open them from the build environment. If one has moved, search for the page name given next to it.

## What to have ready

- [ ] A laptop with **Node.js 22** and **Git** (step 1)
- [ ] A **Visa or Mastercard** for hosting (step 2) and, later, WhatsApp message charges (step 4)
- [ ] **Company documents** for Meta: business registration certificate (BRELA), TIN, registered address, and a phone number or email on the company's own domain
- [ ] A **new SIM card** for the TANEXPO WhatsApp line. It must not already be on WhatsApp or WhatsApp Business.
- [ ] A list of **10 Arusha operators** to visit (Selemani and Harrison)
- [ ] A native Swahili speaker to read the bot replies and the Swahili template wording in `docs/WHATSAPP_SETUP.md`

## 1. Free demo from your laptop (today, no card)

Runs TANEXPO on your laptop and gives it a public `https://...trycloudflare.com` link that works on any phone. It stays up only while the laptop is on, online, and the window is open, and the link changes on each restart. Good for sitting next to an operator; not for leaving a link with them.

Install:

| What | Link |
| :--- | :--- |
| Node.js 22 (LTS) | https://nodejs.org/en/download |
| Git | https://git-scm.com/downloads |
| cloudflared (Cloudflare Tunnel) | https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/ |

cloudflared can also be installed from a terminal: `winget install --id Cloudflare.cloudflared` on Windows, `brew install cloudflared` on a Mac.

Then, in a terminal:

```bash
git clone https://github.com/nivenvasolela-creator/TANEXPO.git
```

```bash
cd TANEXPO
```

```bash
git checkout claude/trusting-ride-17euiv
```

```bash
npm ci
```

```bash
npm run build
```

```bash
npm run demo:public
```

The first run prints your admin login and saves it in `.env.demo` (never committed). The public link appears in a box a few seconds later. Data is kept in `.data/demo-pg`, so it survives restarts. Without cloudflared, `npm run demo` runs it on `http://localhost:3000` only.

## 2. Always-on demo, free: Supabase + Render free plan

Follow `docs/FREE_HOSTING.md`: wake the Supabase project, copy two values, then one click on
https://render.com/deploy?repo=https://github.com/nivenvasolela-creator/TANEXPO and paste them.
The database and package photos live in Supabase, the app runs on Render's free plan (it sleeps after
15 minutes without visitors and takes about a minute to wake), and the link stays the same.

## 3. Your own domain, with Cloudflare in front (when you are ready)

| What | Link |
| :--- | :--- |
| `.co.tz` domains (accredited registrars are listed by tzNIC) | https://www.tznic.or.tz |
| `.com` and other domains at cost | https://domains.cloudflare.com |
| Cloudflare account (free plan is enough) | https://dash.cloudflare.com/sign-up |
| Render custom domains | https://render.com/docs/custom-domains |

1. Buy the domain. Add it to Cloudflare (**Add a site**, free plan) and change the domain's nameservers at the registrar to the two Cloudflare gives you.
2. In Render, **Settings > Custom Domains**, add `app.yourdomain` (or the bare domain). Render shows the DNS record to create.
3. In Cloudflare **DNS**, create that record. Set **SSL/TLS** to **Full (strict)**.
4. Change `APP_URL` in Render to the new address.

Cloudflare only sits in front here. The app itself stays on Render (Cloudflare Pages and Workers cannot run it; see `DEPLOYMENT.md`).

## 4. Real WhatsApp (start today; Meta takes days)

Until this is done, the dashboard's WhatsApp tab shows a preview chat instead. Full technical detail: `docs/WHATSAPP_SETUP.md`.

| Step | Link |
| :--- | :--- |
| 1. Business portfolio (Meta Business Suite) | https://business.facebook.com |
| 2. Business verification (Security Center: upload BRELA certificate, TIN, address) | https://business.facebook.com/settings/security |
| 3. Developer app: **Create app > Business**, then add the **WhatsApp** product | https://developers.facebook.com/apps |
| Cloud API getting started guide | https://developers.facebook.com/docs/whatsapp/cloud-api/get-started |
| 4. Add the new SIM's number and request the display name "TANEXPO" | https://business.facebook.com/wa/manage/phone-numbers/ |
| 5. System user with a permanent access token (`whatsapp_business_messaging`, `whatsapp_business_management`) | https://business.facebook.com/settings/system-users |
| 6. Submit the four message templates (names and wording in `docs/WHATSAPP_SETUP.md`) | https://business.facebook.com/wa/manage/message-templates/ |
| 7. Add a payment method for business-initiated messages | https://business.facebook.com/billing_hub |
| Message pricing by country | https://developers.facebook.com/docs/whatsapp/pricing |

When verification and the templates are approved:

1. In the developer app, **WhatsApp > Configuration > Webhook**: callback `https://<your address>/api/whatsapp/webhook`, a verify token you choose, subscribe to `messages`.
2. In Render, set `WHATSAPP_ENABLED=true`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` (developer app **Settings > Basic**), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`. Then set `ALLOW_WHATSAPP_SIMULATOR=false`.
3. Link your own number in the dashboard's WhatsApp tab and send `HELP` from your phone. Then forward a real customer message.

Meta asks for a privacy policy URL: use `https://<your address>/privacy` (still a draft; see step 6).

## 5. Gemini key for reading forwarded messages (optional)

Without a key, forwarded customer messages are read by a built-in keyword parser, which handles the common cases. A key gives better extraction from messy messages.

| What | Link |
| :--- | :--- |
| Create an API key | https://aistudio.google.com/apikey |
| Model names (check `gemini-3.8-flash` exists; otherwise set `GEMINI_MODEL`) | https://ai.google.dev/gemini-api/docs/models |
| Terms, including how prompts on the free tier may be used | https://ai.google.dev/gemini-api/terms |

Forwarded messages contain customers' names and phone numbers. Read the terms on how free-tier data is used before turning this on with real customers; a paid tier may be needed.

Put the key in Render as `GEMINI_API_KEY`, or in `.env.demo` for the laptop demo.

## 6. Before real customers and real money (later)

| What | Link |
| :--- | :--- |
| Personal Data Protection Commission (data-controller registration under the PDPA) | https://www.pdpc.go.tz |
| A Tanzanian lawyer to review `/privacy`, `/terms` and the legal claims in the app | — |
| Hosted Postgres with backups (replaces the built-in database) | https://neon.tech or https://supabase.com |
| Error alerts | https://sentry.io |
| Uptime alerts (free) | https://uptimerobot.com |
| Mobile-money payment gateways to compare | https://www.selcom.net, https://azampay.co.tz, https://clickpesa.com, https://www.pesapal.com, https://openapiportal.m-pesa.com |

Order and reasons are in `CLAUDE.md` (sections 6 and 7).

## Secrets: where each one lives

Never put these in GitHub, in chat, or in the app's code. Each goes in Render's **Environment** settings (or `.env.demo` on the laptop).

| Secret | Where it comes from |
| :--- | :--- |
| `ADMIN_SEED_PASSWORD` | You choose it |
| `GEMINI_API_KEY` | Google AI Studio (step 5) |
| `WHATSAPP_APP_SECRET` | Meta developer app, Settings > Basic |
| `WHATSAPP_ACCESS_TOKEN` | Meta system user (step 4.5) |
| `WHATSAPP_VERIFY_TOKEN` | You choose it (any long random string) |
