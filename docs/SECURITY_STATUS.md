# TANEXPO security status (2026-12-15)

**Short answer:** the app's code is in good shape. Every attack we know how to test is blocked, and those tests run on every change. It is **not** "fully sealed", and no honest audit can say that about any live system. The biggest risks left are not in the code. They are settings and accounts only Niven can fix: leaked passwords not yet changed, test-mode payments, free hosting without backups.

## How this was checked

- 21 test suites on a production-mode copy, on both the embedded database and Postgres 16. about 580 checks, including 50 security and 43 attack ("pentest") checks.
- Dependency scan: `npm audit --omit=dev` finds 0 known vulnerabilities in what ships. 4 moderate ones sit in build-only tools (vite-plugin-pwa's glob/minimatch) that never reach the server or phones.
- Code sweep: HTML injection, `eval`, SQL built from user text, shell commands, weak random numbers for tokens, secrets in the phone bundle, open redirects, admin routes without an admin check.
- Whole git history scanned for passwords and keys (the repo is public): none found, only a deliberately fake test key.
- Live site, read only (nothing created): security headers, HTTPS redirect, admin and payment endpoints without login, hidden files, path tricks, cross-site requests.

## Found and fixed today

| Finding | Risk | Fix | Test |
|---|---|---|---|
| The live site served the server program (`/server.cjs`) and its full source map (`/server.cjs.map`), also via `/media/../server.cjs` | Medium: no secrets inside (they are read from Northflank at start-up), but it hands attackers a readable map of the server | Both are now refused (404), whatever the spelling (`%2E`, `..`, upper case); any `.map` file too | Attack check 13 |
| No `Permissions-Policy` header | Low: a hijacked page could not ask for the camera anyway, but defence in depth | Camera, microphone, payment, USB, serial and Bluetooth switched off for every page; location kept for "Near me" | Attack check 13 |

## Sealed (tested on every change)

- **Accounts:** scrypt-hashed passwords; hashed session tokens; login limits per account and connection, plus a per-account ceiling; two-step codes for operators and admins (encrypted, single use, survive restarts); changing email, phone or password needs the current password and signs out other sessions.
- **Who can do what:** the server checks role and ownership on every write; travelers cannot become operators or admins; staff can never touch payouts, billing or the business profile; all 14 admin routes check the admin role.
- **Money:** the server sets every amount; quotes and discounts are bounded; one booking per request is enforced by the database; `Idempotency-Key` stops double charges; payment callbacks are signature- or token-checked, stored first and amount-checked; payout callbacks must match a payout we sent; the ledger always balances; payment prompts are limited per account and per number.
- **Injection:** SQL always uses parameters; map popups and SEO pages escape every name; strict Content Security Policy (`script-src 'self'`, no inline scripts, `frame-ancestors 'none'`); prototype pollution blocked; a regex that could freeze the server is fixed.
- **Files:** uploads are type-checked from the file's bytes, size- and count-limited per package and per operator, stored outside the code, served with `nosniff` and a sandbox policy; GPS removed from photos on the phone.
- **Transport:** HTTPS forced (HSTS for a year, HTTP redirects); the database certificate must verify in production or the server will not start.
- **Data:** encrypted recovery backup (AES-256-GCM); operator contact details hidden from travelers until a confirmed booking; hidden or closed operators disappear from public pages and SEO; errors never show stack traces.
- **Live site checks:** HSTS, CSP, nosniff and referrer policy present; HTTP redirects to HTTPS; admin, payment-status, WhatsApp-admin and operator-setup endpoints answer 401 without login; `.env`, `.git`, `package.json` and source files are not served; no cross-site (CORS) access.

## Still open: Niven's actions (no code can fix these)

| # | Item | Risk | What to do |
|---|---|---|---|
| 1 | Database password, Supabase secret key, admin password, AzamPay secret and callback token were pasted in chat and are **not yet changed** | **Critical**: anyone who saw them can open the database | `docs/LAUNCH.md` step 1, today |
| 2 | Admin two-step login not confirmed on | High | Money desk > Security > turn on |
| 3 | Live site uses AzamPay **sandbox** with `paymentsMode: simulated`: a fake payment can mark a booking paid | High once real travelers book | Keep it a demo until `docs/LAUNCH.md` steps 3-5 are done |
| 4 | Free Supabase: no automatic backups, pauses after a week idle | High (data loss) | Set `BACKUP_ENCRYPTION_KEY`, download a backup before every deploy; Supabase Pro before real money |
| 5 | Not yet confirmed that Money desk > Security says "certificate is checked" | Medium | Look once, then set `DATABASE_SSL_STRICT=true` |
| 6 | Branch protection on `main` is off: a commit can reach the live site without passing the tests | Medium | GitHub > Settings > Branches > require the "test" check |
| 7 | Geoapify map key is visible in the browser (it has to be, to load map tiles) | Low (someone could use your free quota) | Geoapify dashboard: allow only `safarisync.site` |
| 8 | `SEED_DEMO_CATALOG=true` on the live site | Low (only seeds a brand-new empty database) | Set it to `false` in Northflank |
| 9 | Cloudflare Workers project still attached to the repo | Low (noise hides real failures) | Disconnect it in Cloudflare |

## Still open: code (planned, in `docs/NEXT_STEPS.md` stage 2)

| Item | Risk today | Why not done yet |
|---|---|---|
| No password reset | An operator who forgets their password is locked out | Needs an SMS or email provider account |
| Phone numbers not verified at sign-up; sign-up reveals whether an email is registered | Fake accounts; someone can check if an email uses TANEXPO | Same SMS provider |
| Lost two-step phone needs a database edit | Admin work, not a hole | Small admin screen, planned |
| Login tokens kept in the browser's storage, not HttpOnly cookies | Only matters if a script ever gets past the strict CSP | Needs CSRF protection on every route and the offline outbox: a planned change, not a quick fix |
| Rate limits and code counters live in memory | Reset on restart; fine on one server | Needs shared storage only when there is more than one server |
| A determined attacker with many connections can trigger the 50-per-15-min login ceiling on one account | Temporary lock-out, not a break-in | Two-step login is the real answer; it exists for operators and admins |
| Fake reviews still possible with a colluding account + simulated payment | Review trust | Closes itself once payments are real |

## Keep it sealed

- Every change through a PR; CI runs the security, attack and all other suites on both databases.
- Never paste secrets in chat; put them only in Northflank's environment settings.
- Re-run this audit after any big feature and before switching payments to live.
