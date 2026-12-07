# Free hosting: Supabase + Northflank (or Render)

## In use (2026-12-07): Northflank free Sandbox + safarisync.site

Render's site did not load for Niven, so the app goes on Northflank's free Sandbox (always on, no
sleeping; asks for a card to prevent abuse). Checked on Northflank's pricing page and docs today.

1. Sign up at northflank.com with GitHub, pick the free Sandbox, link GitHub with access to TANEXPO.
2. Create a project, then **Create new > Service > Combined service** named `tanexpo`:
   repository `nivenvasolela-creator/TANEXPO`, branch `main`, build option **Buildpack** (default builder).
3. Runtime environment variables (paste as .env; the real secret values live only in Northflank):
   `NODE_ENV=production`, `PORT=8080`, `DATABASE_URL` (Supabase Session pooler URI with the password),
   `SUPABASE_URL=https://tzucllooekayvrvprktr.supabase.co`, `SUPABASE_SERVICE_ROLE_KEY` (sb_secret_...),
   `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, `GEOAPIFY_API_KEY`, `PAYMENTS_MODE=simulated`,
   `SEED_DEMO_CATALOG=true`, `ALLOW_WHATSAPP_SIMULATOR=true`, `WHATSAPP_ENABLED=false`.
   A `!` in the database password may stay as is (checked with the pg driver); `@ # / :` must be
   percent-encoded.
4. Networking: port **8080**, HTTP, **Public**. Create service; it builds and gives a `...code.run` address.
5. Domain `safarisync.site` (Namecheap): Northflank **Account settings > Domains > Add domain**, add the
   TXT record it shows in Namecheap **Advanced DNS** (delete Namecheap's parking records first), Verify.
   Then add the apex and `www` subdomains; in Namecheap add an **ALIAS** record for `@` and a **CNAME**
   for `www` with the targets Northflank shows (TTL 1 min). Verify, then link both to port 8080 under
   the service's **Configure > Networking > Custom domains**. HTTPS is automatic.

The Render route below still works for anyone who can reach render.com.

---

# Alternative: Supabase + Render (free plan)

A permanent link that works when your laptop is off, at no cost:

- **Supabase** (free plan) keeps the database and operators' package photos/videos.
- **Render** (free web service) runs the app, built straight from GitHub using `render.yaml`.

Checked 2026-12-07 on the providers' own pages. Koyeb was the earlier plan, but it no longer has a free
compute plan (paid plans start at USD 29/month), so it is not used.

Trade-offs of the free plans:

- **The app sleeps after 15 minutes with no visitors**; the next visit shows a Render loading page for
  about a minute while it wakes. Open the link yourself a minute before a demo.
- Render gives 750 free instance hours a month per workspace (sleeping does not use hours), which covers
  one app running all month. No card is needed; without one, Render suspends free services if the
  monthly bandwidth is used up.
- **Supabase pauses a free project after about a week with no activity.** Then the site says it can't
  reach the server until you press **Restore project** in the Supabase dashboard (nothing is lost).
- While the app sleeps, scheduled jobs (WhatsApp Monday digest, reminders) do not run. Real WhatsApp is off
  for the demo anyway.

## Step 1: Supabase (wake it and copy two values)

Project: https://supabase.com/dashboard/project/tzucllooekayvrvprktr (the `tanexpo` project, Frankfurt).
The app creates its own tables on first start in a separate schema called `tanexpo` (not `public`), so
they are not exposed through Supabase's public web API. The existing `signups` table is untouched.

1. If the project shows as paused, press **Restore project** and wait until it is active.
2. **Connect** (top of the page) > **Connection string** > **Session pooler** tab. Copy the URI and
   replace `[YOUR-PASSWORD]` with the database password (forgot it? **Project Settings > Database >
   Reset database password**). This is `DATABASE_URL`.
   - Use **Session pooler**, not "Direct connection" (needs IPv6) or the "Transaction pooler" (port 6543).
3. **Project Settings > API Keys**, tab **Publishable and secret API keys**: create or copy a **secret key**
   (`sb_secret_...`). This is `SUPABASE_SERVICE_ROLE_KEY`. Not the legacy `service_role` key: Supabase
   stops accepting legacy keys at the end of 2026.

These two values are full-access secrets. Paste them only into Render's form, never into chat or code.

## Step 2: Render (one click)

1. Open https://render.com/deploy?repo=https://github.com/nivenvasolela-creator/TANEXPO and sign in with
   GitHub (create the account if needed; no card required).
2. Render reads `render.yaml` and shows one free web service, `tanexpo`, in Frankfurt. Fill in:
   - `DATABASE_URL`: the Session pooler URI from step 1
   - `SUPABASE_SERVICE_ROLE_KEY`: the `sb_secret_...` key
   - `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD`: your admin login (12+ characters)
   - `GEOAPIFY_API_KEY`: your Geoapify map key (or leave empty for OpenStreetMap tiles)
3. Click **Deploy Blueprint**. The first build takes a few minutes. The address appears on the service
   page: `https://tanexpo-xxxx.onrender.com`.
4. In the Geoapify dashboard, restrict the map key to that address.

Every push to `main` redeploys automatically.

## Step 3: Check it

1. Open the address on a phone on mobile data. Operators and photos should load.
2. Sign in with `ADMIN_SEED_EMAIL`; the account menu shows **Verify operators**.
3. Register a test operator and upload a package photo (it goes to Supabase Storage).
4. In Render, **Manual Deploy > Deploy latest commit**, then confirm the operator and photo are still there.

If the deploy fails, the Render logs name the problem. `[DB FATAL] Cannot use DATABASE_URL` means the
database is paused, the password is wrong, or the connection string is not the Session pooler one.

## Other hosts

Nothing here is Render-specific. Any Node.js 22 host works with the same build command
(`npm ci --include=dev && npm run build`), start command (`node dist/server.cjs`), health check
(`/api/health`) and the environment variables in `render.yaml`, because the data lives in Supabase.
Northflank's free Sandbox (always on, no sleeping) is an alternative but asks for a payment card.
