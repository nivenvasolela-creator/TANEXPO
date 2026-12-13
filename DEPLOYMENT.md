# TANEXPO Production Deployment Guide

## Architecture Constraints (Read Before Deploying)

1. **Cloudflare Workers & Cloudflare Pages Are Not Supported for the Full App**
   - They only serve static files and cannot run the Node.js Express server (`dist/server.cjs`). The old `wrangler.jsonc` was removed; disconnect any Cloudflare Workers/Pages project from the GitHub repo, or it reports a failed check on every commit.
   - Deploy TANEXPO as a **Node.js (>= 22) web service** with persistent disk storage (or an external managed Postgres database).

2. **Single-Instance Requirement for Embedded PGlite (`replicas = 1`)**
   - Embedded PGlite writes directly to `PG_DATA_DIR` on local disk and holds an exclusive lock.
   - **Never run more than 1 replica** against PGlite. To scale horizontally (`replicas > 1`), follow the [Migrating from PGlite to Managed Postgres](#migrating-from-pglite-to-managed-postgres) section below.

3. **Lockfile Standardization**
   - `package-lock.json` is the only lockfile and the build runs `npm ci`. If a tool regenerates `bun.lock`, delete it before committing.

---

## Production Build & Local Smoke Test

This is what the host runs. Use bash (Git Bash on Windows):

```bash
npm ci --include=dev && npm run build
```

```bash
NODE_ENV=production PAYMENTS_MODE=simulated SEED_DEMO_CATALOG=true PG_DATA_DIR=./.data/smoke-pg ADMIN_SEED_EMAIL="admin@yourdomain.co.tz" ADMIN_SEED_PASSWORD="replace-with-strong-password" node dist/server.cjs
```

Verify health in a second terminal:

```bash
curl -f http://127.0.0.1:3000/api/health
```

---

## Deploying the demo

**Use `docs/FREE_HOSTING.md`: Supabase + Render's free plan, deployed from `render.yaml`.** With `DATABASE_URL` set, the app uses hosted Postgres (tables in the `tanexpo` schema) instead of the embedded database, so it runs on hosts that wipe their disk, and with `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` package photos/videos go to Supabase Storage.

### Without Supabase: embedded database on a persistent disk (paid)

The app can also keep its database in `PG_DATA_DIR` on a disk that survives restarts (for example a paid Render instance with a disk mounted at `/var/data` and `PG_DATA_DIR=/var/data/pg`, without `DATABASE_URL`). Free instances cannot do this: their disk is wiped on every restart. Exactly one instance may run against an embedded database.

### What must stay true on any host

- Without `DATABASE_URL`: one instance only, never autoscaled, with a persistent disk (`PG_DATA_DIR` on it).
- `NODE_ENV=production`, health check `GET /api/health`, Node.js 22, build `npm ci --include=dev && npm run build`, start `node dist/server.cjs`.
- Demo flags: `PAYMENTS_MODE=simulated`, `SEED_DEMO_CATALOG=true`, `ALLOW_WHATSAPP_SIMULATOR=true`, `WHATSAPP_ENABLED=false`. For a site real travelers use, set `SEED_DEMO_CATALOG=false`, and turn the simulator off once real WhatsApp is live.
- HTTPS (Render provides it). The app installs as a phone app (PWA) only over HTTPS.

### After the first deploy

1. Open the site on a phone on mobile data. Sign in as the admin.
2. Register a test operator, open the WhatsApp tab, link a number and forward the sample message.
3. Restart the service once and confirm the operator still exists (this proves the data is kept).

### Photos and videos

With `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (the free setup), operators' package photos and videos go to a public Supabase Storage bucket, `listing-media`. Without them they are stored next to the embedded database, in the `media` folder beside `PG_DATA_DIR` (override with `MEDIA_DIR`), so that disk must persist too. Per package: up to 12 photos (about 0.5 MB each after phone-side resizing) and 3 videos (up to 40 MB each). The admin backup export covers the database only.

## Backups & Restore

**For disaster recovery use the encrypted recovery backup: see [docs/BACKUPS.md](docs/BACKUPS.md)** (needs `BACKUP_ENCRYPTION_KEY`; Money desk > Security > Recovery backup; restore with `scripts/restore-backup.ts`, tested in every test run). The export below is a readable data export without passwords and cannot restore accounts.

### Exporting a Sanitized Database Backup

Authenticated `admin` users can download a gzipped JSON snapshot of all application tables (`users` without `password_hash`, `providers`, `listings`, `leads`, `bookings`, `reviews`, `transactions`, `saved_providers`):

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  https://your-domain.com/api/admin/backup \
  -o "tanexpo-backup-$(date +%F).json.gz"
```

Verify archive integrity:

```bash
gzip -t tanexpo-backup-*.json.gz && zcat tanexpo-backup-*.json.gz | head -c 300
```

### Volume Snapshot Recovery (PGlite)

For full disaster recovery (including password hashes and active sessions), rely on Render's daily disk snapshots of `/var/data`. If PGlite encounters catalog corruption on startup, TANEXPO automatically renames the damaged folder to `<PG_DATA_DIR>.corrupt-<timestamp>` without deleting any files.

---

## Migrating from PGlite to Managed Postgres (Neon / Supabase / Cloud SQL)

1. Provision a PostgreSQL 16+ database and add `pg` (`npm install pg && npm install -D @types/pg`).
2. Replace `new PGlite(dataDir)` in `server/db.ts` with a `pg.Pool({ connectionString: process.env.DATABASE_URL })` wrapper implementing `.query(sql, params)` and `.exec(sql)`.
3. Keep the schema SQL in `initSchemaAndSeed()` (standard Postgres `CREATE TABLE IF NOT EXISTS ...` and `JSONB` columns).
4. Migrate existing data by exporting from `/api/admin/backup` (or dumping from PGlite via `pg_dump` / script) and inserting into the managed Postgres tables.
5. Remove the single-instance (`replicas=1`) restriction once `DATABASE_URL` points to managed Postgres.

---

## Pre-Go-Live Security & Compliance Checklist

- [ ] `NODE_ENV=production` and `SEED_DEMO_CATALOG=false` verified on `/api/config`.
- [ ] `PAYMENTS_MODE=live` **only** after integrating real mobile-money / card partner webhooks (currently out of scope — simulated checkout is blocked in `live` mode).
- [ ] `ALLOW_DEMO_RESET` unset or `false`.
- [ ] `ALLOW_FRAME_ANCESTORS` unset (defaults to `'none'` in production) unless intentionally embedded on a trusted domain.
- [ ] `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD` set to strong unique credentials; demo passwords removed.
- [ ] `/privacy` and `/terms` reviewed and approved by Tanzanian legal counsel (Personal Data Protection Act, 2022 & Tourism Act No. 29 of 2008).
- [ ] Daily disk snapshots enabled for `/var/data` and `/api/admin/backup` tested.
