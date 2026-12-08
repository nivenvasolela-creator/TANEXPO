# TANEXPO: project briefing for Claude Code

Read this first. Sections 1, 2 and 8 come from earlier chat sessions with Niven (founder/CTO); sections 3 to 7 describe the repo as of 2026-11-16. Verify against the repo before relying on anything that may have changed (run `git log` and `git status`).

## 1. Who and what

- **Niven**, 19, solo technical founder in Dar es Salaam, Tanzania. Also builds ALERA (AI credit scoring for East African MFIs/SACCOs) and Forge (founder OS). TANEXPO is a separate venture.
- **TANEXPO**: tourism marketplace for Tanzania. Co-founders: Niven (CTO), Selemani (CEO), Harrison (COO).
- **Problem**: tourism service providers (tour operators, lodges, guides) struggle to reach clients because tech adoption in the sector is low.
- **Two engines**:
  1. **Provider side (build and win this first)**: a CRM/dashboard so useful and friction-free that operators depend on it, plus a **WhatsApp layer** (alerts, a Monday digest, commands) because operators live in WhatsApp, not dashboards.
  2. **Tourist marketplace (second)**: discover providers/packages/places, compare, request quotes, book, review. Runs on the provider side's live inventory.
- **Launch**: Dar es Salaam and Arusha, safaris from Arusha first. Long-term: Africa, then global, becoming the software/cloud layer for tourism.
- **Funding**: pitch investors/donors plus bootstrap.
- **Possible long-term tie-in** (do not build now): operator transaction data could feed ALERA for operator financing.

## 2. Decisions already made (do not re-litigate without a reason)

- Start with **providers**, then tourists.
- **No Flutter.** Make the existing React web app responsive and an installable **PWA**; wrap with Capacitor later only if app-store/push is needed.
- UI direction: iOS 26 "Liquid Glass"-inspired, but glass ONLY on floating/navigation layers (top bar, bottom tab bar, sheets, FABs, price pills). Content stays on solid high-contrast surfaces. Must degrade to no-blur on low-end Android (`perf-lite` mode). Most users are on cheap Android over slow networks, so performance beats effects.
- **WhatsApp design**: ONE TANEXPO WhatsApp Business number on Meta's Cloud API. Mode A: we message operators (alerts, reminders, digests); they reply with simple commands. Mode B: operators forward a customer's message to our number and AI (Gemini, structured output, text treated strictly as data) turns it into a lead. Out of scope: connecting operators' own numbers (Embedded Signup), customer-facing WhatsApp chat, payments over WhatsApp. Business-initiated messages outside the 24h window need pre-approved templates. Meta business verification and template approval take days, so use a mock adapter in dev.
- **Contact-leakage defense**: operator contact shown to tourists only after a confirmed booking (default ON); on-platform reviews and payments are the moat.
- Sequence: WhatsApp-first CRM with 10-20 Arusha operators, then marketplace on their live inventory, then payments/escrow, then AI itinerary planning, then expansion.
- **Show a thin demo to operators before over-building.** Success signals: they ask "when can I start?", offer their real WhatsApp number, or ask about price. Compliments do not count.

## 3. Repo and stack

- GitHub: `nivenvasolela-creator/TANEXPO`, branch `main` (public). State described here: branch `claude/trusting-ride-17euiv` on 2026-11-16, built on `3faf797`. Check whether it has been merged before relying on this.
- Stack: React 19 + Vite + Tailwind 4 frontend (`src/`), installable PWA (`vite-plugin-pwa`); Express backend (`server.ts`, `server/api.ts`, `server/auth.ts`, `server/db.ts`, `server/whatsapp.ts`, `server/scheduler.ts`, `server/guards.ts`, `server/phone.ts`, `server/config.ts`, `server/media.ts`); embedded Postgres via **PGlite** or hosted Postgres (Supabase) via `pg`; Leaflet maps; Gemini SDK (server-side only).
- Features: tourist side (home, place/provider pages, compare, booking request, checkout, voucher, my requests, saved, reviews, compliance info). Provider side (overview, leads pipeline, WhatsApp tab, bookings, financials, listings editor, quote builder, reviews, profile/verification). English + Swahili, TZS + USD, legal pages (drafts), account deletion, admin backup export.
- Much of the code was generated through **Google AI Studio (Gemini)**. Two AI Studio apps exist: **FORGE** (a different project, never touch) and **TANEXPO**. Gemini's own reports and tests describe its own work; verify by running.
- Build/test: `npm ci`, `npx tsc --noEmit`, `npm run build`, `npm test` (runs all three suites, each against a fresh production-mode server). npm is the only lockfile.
- Docs: `docs/BLUEPRINT.md` (technical implementation blueprint: modules, target schema, tenant security, booking/payment state machines, AI rules, DR, execution order; read before structural work), `docs/architecture-target.png`, `docs/MAPS.md`, `docs/LAUNCH.md` (launch checklist with links), `README.md`, `DEPLOYMENT.md`, `docs/WHATSAPP_SETUP.md`, `docs/DEMO.md`. Local demo: `npm run build && npm run demo` (or `npm run demo:public` for a Cloudflare Tunnel link; settings in the uncommitted `.env.demo`).

## 4. What is done (verified by running, 2026-11-16)

- Security pass: scrypt passwords, hashed session tokens, role lockdown, ownership checks on every write, server-computed money, rate limits, CSP with `frame-ancestors 'none'` by default in production.
- Hardening (2026-12-08, `scripts/hardening-test.mjs`): API-wide limit per connection (`API_RATE_LIMIT_PER_MIN`, default 3000/min because carrier NAT puts many phones on one IP; WhatsApp webhook excluded); per-user limits on quote requests (30/h), messages/status updates (300/h), reviews (20/h), catalog edits (200/h) and password checks such as account deletion (5/15 min); login limited per account+connection (10/15 min) plus a per-account ceiling across connections (50/15 min), so attackers cannot lock owners out. Ids come from Postgres sequences (`<table>_id_seq`, synced on start), not MAX(id)+1. `ADMIN_SEED_PASSWORD` is authoritative: changing it rotates the admin password and signs out admin sessions. Map pins/popups escape all text (`src/utils/html.ts`): operator names were injected unescaped into the Home map before. `wrangler` removed; `npm audit --omit=dev` is clean (4 moderate build-only advisories remain in vite-plugin-pwa's workbox/glob).
- Integrity: booking guards (Lost lead, duplicate booking, expired quote), E.164 phone normalization with unique index, `PAYMENTS_MODE=simulated|live`, non-destructive DB recovery, fail-fast DB init, no demo catalog in production unless `SEED_DEMO_CATALOG=true`.
- Payments stay simulated, and the UI says so: demo banners, no fake control-number instructions, no "licensed payment partner" claims while `PAYMENTS_MODE=simulated`.
- Reviews: need the tourist's own Completed booking; a tourist's booking can only be completed after its trip date AND with a recorded payment; only the tourist (or admin) can record a simulated payment.
- WhatsApp layer per section 2: Mode A alerts + commands, Mode B forward-to-lead, fixed reply to unlinked numbers, HMAC-verified webhook (production rejects everything without `WHATSAPP_APP_SECRET`), OTP linking, scheduler (Monday digest, reminders, quiet hours), templates outside the 24h window, dashboard preview simulator behind `ALLOW_WHATSAPP_SIMULATOR`.
- Tourist navigation (CEO's request, 2026-11-18): **Home** (internal tab id `explore`) = category photo cards + the list of operators; **Explore** (`places`, `PlacesExplore.tsx`) = places to visit with "great this month" badges parsed from each guide's best-time text, category/month/nearest filters, and buttons to the guide, the map (`mapFocus`) and filtered operators on Home (`homeCategory`); then Map, Requests, Saved. The old Laws tab (`compliance`) is reached from Explore ("Before you travel") and the footer.
- Tourist **Map** tab: Leaflet with free OpenStreetMap / Esri satellite / OpenTopoMap tiles, photo pins, category filters, Google Maps directions, and "Near me" (browser location, never sent to the server). Details and tile-usage limits: `docs/MAPS.md`.
- Real destination photos from Wikimedia Commons, hosted in `public/photos` (credits in `public/photos/credits.json`, shown via the footer "Photo credits" link). Re-import with `node scripts/import-photos.mjs <slot>`.
- UI: Liquid Glass (`.glass`, `.glass-capsule`, `.tab-lens` in `src/index.css`) only on floating chrome: top bar, floating capsule tab bars (tourist and operator), map controls. Solid fallbacks under `perf-lite` and `prefers-reduced-transparency`. Tab changes scroll to top.
- Package photos and videos: operators upload in the package editor (`ListingMediaManager`; photos resized and stripped of GPS on the phone, upload progress, cover photo). Server `server/media.ts`: owner-only, type sniffed from file bytes (JPEG/PNG/WebP, MP4/WebM/MOV), 8 MB photo / 40 MB video, 12 photos + 3 videos per package, stored in `MEDIA_DIR` (default next to PG_DATA_DIR) and served from `/media` with nosniff + sandbox CSP. Travelers see a swipeable gallery and full-screen viewer (`shared/MediaGallery.tsx`) and cover photos on operator cards.
- Quote request form (2026-11-18): budget auto-fills from package price x travelers per pricing unit (person/couple/vehicle/group) until the traveler types their own; optional pickup location (airport/hotel suggestions) saved on the lead and shown on the operator's lead card, quote builder and WhatsApp alert. A guest who signs in mid-request keeps their entries and their real name.
- Maps: both maps isolate their layers (`isolate`) so map controls never draw over dialogs. Optional `GEOAPIFY_API_KEY` (server env, sent via `/api/config`) switches the street layer to Geoapify OSM Bright (verified with a real key); without it, OpenStreetMap tiles. The List button sits above the map credit, which must stay visible. Leaflet kept over MapLibre for low-end Android (`docs/MAPS.md`).
- Database: `server/db.ts` exposes one `Db` interface (query/exec/transaction) over embedded PGlite (default) or hosted Postgres via `pg` when `DATABASE_URL` is set. Hosted tables live in schema `tanexpo` (`DATABASE_SCHEMA`), never `public`, because Supabase publishes `public` through its web API. Use `db.transaction()` for multi-statement changes (account deletion does). Media go to Supabase Storage when `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are set; `sb_secret_` keys are sent on the `apikey` header only. `TEST_PG_URL=postgres://user@host:port npm test` runs the suites against real Postgres (all pass on Postgres 16).
- `npm run demo` rebuilds automatically when sources are newer than `dist/`. `touch-action: manipulation` stops double-tap zoom on quick taps.
- Categories are ACTIVITIES, not regions (CEO + COO, Dec 2026): 9 things tourists come to Tanzania to do: Safari & Wildlife (`safari`), Mountain Climbing & Hiking (`mountain`), Beaches & Ocean Shores (`beach`), Scuba Diving & Snorkeling (`marine`), Cycling & Bike Tours (`cycling`), Culture & Tribes (`culture`), Art & Carvings (`art`, Makonde/Tingatinga), Food & Culinary (`food`), City Life (`city`). Minimal Home cards: name + 3 places (`sub`), swipeable row on phones, 5-column grid on laptops; Swahili `labelSw`. Map/Explore chips only show activities that have items. New ids are allowed in `server/api.ts` VALID_CATEGORIES and the WhatsApp parser. Cycling cover = a Tanzanian cycling marathon photo (Niven's request); Swahili names need a native speaker's check.
- Brand (2026-12-08): TANEXPO mark = a T rising out of Kilimanjaro's flat summit (snow line), an acacia cut-out and a flight swoosh, in Kilimanjaro Gold (#F6DA8C→#D9A848→#B07A26) on Deep Savanna #13201A. Source art in `public/brand/` (`tanexpo-mark.svg` full mark for 40px+, `tanexpo-icon*.svg` simplified for favicon/app icons, maskable variant inside the safe zone). `src/components/shared/BrandMark.tsx` renders it (header, onboarding, footer, voucher); "EXPO" in the wordmark is gold. Favicon/PWA/Apple PNGs are generated from the SVGs with `sharp` (devDependency, also used by `scripts/import-photos.mjs`; it came only via wrangler before). Brand sheet: `docs/brand/tanexpo-brand-sheet.png`. Name still provisional (tanexpo.com is taken).
- Admin: account menu > **Verify operators** lists operators with their TALA licence and toggles verification (server re-checks the admin role).
- Suites: 50 security, 29 integrity, 23 WhatsApp, 10 media, 6 hardening, 7 storage checks (all pass on the embedded DB and Postgres 16). Tourist and operator flows were also walked in a real browser, and every main screen was checked for overflow at 360, 768, 1024, 1280, 1440 and 1920px.

## 5. Not verified / needs a human

- Nothing has been run against Meta: template sending and live delivery are untested until business verification and template approval.
- No live Gemini call has been made (no key in the test environment). `GEMINI_MODEL` defaults to `gemini-3.8-flash`; confirm the model name with a real key.
- Swahili bot copy was written by a non-native speaker; Selemani or Harrison should read it.
- Legal claims in the UI (Bank of Tanzania TZS rules, Tourism Act, PDPA, "Registered in Dar es Salaam & Arusha") and the draft privacy policy/terms need a lawyer.
- LIVE since 2026-12-07 at https://site--tanexpo--wwwkrpy7wqjf.code.run/ : Northflank free Sandbox (combined service, buildpack, branch `main` auto-deploys, port 8080, region US-Central, 256 MB) with Supabase project `tanexpo` (tables in schema `tanexpo`, RLS on with no policies; the app connects as owner `postgres`). Verified in a phone browser: operators, photos, quote form, Geoapify map. Domain `safarisync.site` (Namecheap) not yet pointed at it. The DB password, Supabase secret key and admin password were pasted in chat: rotate them. Fallback: Render free plan via `render.yaml` (one-click https://render.com/deploy?repo=https://github.com/nivenvasolela-creator/TANEXPO; `docs/FREE_HOSTING.md`). Koyeb was dropped: no free compute plan any more. Not yet run against the real Supabase project (`tanexpo`, ref `tzucllooekayvrvprktr`, eu-central-1; free projects pause after ~a week idle) or Render. Supabase Storage was tested only against a stand-in of its documented API (`scripts/storage-test.mjs`). Server uses ~82 MB RAM (free plan: 512 MB). Docker and Fly.io files were removed on 2026-11-22 at Niven's request. The Supabase `forge` project belongs to Forge: never touch it.

## 6. Known open issues

1. Payments are simulated. Real mobile-money integration is the next big build after operator demos.
2. Login: fixed 2026-12-08 (per account+connection, plus a 50/15 min per-account ceiling). A determined distributed attacker can still trigger the ceiling; add a second factor for operators/admin before real money.
3. Fake reviews are harder but not impossible: a colluding traveler account plus a simulated payment still works until payments are real.
4. Without `DATABASE_URL`, PGlite is single-process: exactly ONE instance with a persistent disk. Ids use Postgres sequences (fixed 2026-12-08). Free Supabase has no point-in-time backups. Cloudflare Pages cannot run this server; a Cloudflare Workers project is still connected to the GitHub repo and fails on every commit until Niven disconnects it.
5. Rate limiters, WhatsApp sender limits and OTP attempt counters are in memory (reset on restart; fine for one instance).
6. The app polls five endpoints every 10 seconds while open, which is heavy on mobile data.
7. Operator sign-up is four steps; consider shortening it after watching operators use it.
8. No error monitoring. `.data/` files in git history from 2026-09-10 are demo data only (history purge optional).

## 7. Roadmap

Done: server integrity, deployment files, PWA shell, WhatsApp layer. Next, in order: (1) deploy a demo instance and show 10 Arusha operators (`docs/DEMO.md`); (2) Meta business verification + template approval, then switch on real WhatsApp; (3) lawyer review of legal pages; (4) real payments; (5) hosted Postgres; (6) AI itinerary planning; (7) expansion.
Out of scope for now: native apps, Embedded Signup, customer-facing WhatsApp chat.

## 8. How to work with Niven and this repo

- **Read-only unless he says otherwise.** He has said "go for it" for improvements before, but always state what you will change. Do not push to `main` without asking; prefer a branch + PR. Do not touch git history.
- Explain plainly; he is a fast-moving founder, not a security specialist. Lead with the decision or result, then the reasons. Be honest about gaps, including in AI-generated work (Gemini's reports describe its own work; verify by cloning and running).
- Never claim something is fixed or passing without running it.
- Testing: `npm install && npx tsc --noEmit && npm run build && npm test`. Rate limiters are in-memory, so each suite needs a FRESH server; `scripts/test-all.sh` does that.
- Shell gotcha: `pkill -f "server.cjs"` can match and kill your own shell. Use a bracket pattern like `pkill -f "dist/s[e]rver"` or kill by PID.
- Never put secrets in the frontend bundle; never log tokens/passwords/full phone numbers; do not add new dependencies without a one-line reason.
- Security rule of thumb for every feature: server decides money, ownership, verification, and roles; never trust client-supplied amounts, ids, or flags.
- Immediate next step: get the demo in front of operators (section 7).
