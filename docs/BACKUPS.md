# Backups, restore and database changes

## What protects the data

| Layer | What it covers | Where |
|---|---|---|
| Recovery backup (this guide) | Everything the business needs: accounts with password hashes, operators, packages, requests, bookings, payments, ledger, payouts, refunds, plans, licences, audit log | Money desk > Security > Recovery backup |
| Supabase daily backups | Whole database, kept by Supabase | Supabase **Pro** plan only (free plan has none) |
| Photos and videos | NOT in the recovery backup | `MEDIA_DIR` disk or Supabase Storage: back up separately |

The old "backup export" (`GET /api/admin/backup`) is a readable data export without passwords. It cannot bring accounts back. Use the recovery backup for disaster recovery.

## Switch it on (once)

1. Make a long random phrase, for example 6+ random words, and save it in a password manager. This is the **backup key**. Lose it and the backups cannot be opened; keep it away from where the backup files are stored.
2. In Northflank add the environment variable `BACKUP_ENCRYPTION_KEY` = that phrase, and redeploy.
   The same key also encrypts two-step login secrets (unless `TOTP_ENCRYPTION_KEY` is set). Never change it without first setting `TOTP_ENCRYPTION_KEY` to the OLD value, or everyone with two-step login is locked out. A restored backup needs the same key on the new server for two-step login to keep working.
3. Money desk > Security now shows **Recovery backup**. Enter your password and press Download. You get a file `tanexpo-recovery-<date>.txbk` (encrypted with AES-256-GCM).

Take one **before every update to `main`** and at least **once a week**. Keep the last few files, for example in Google Drive.

## Restore (when the database is lost)

Restore only ever writes into an **empty** database. It refuses a database that already has bookings, operators or user accounts, so it cannot overwrite live data by mistake.

1. Create a new empty database (new Supabase project, or a new database on the same server).
2. On a computer with this repository:

```bash
npm ci
```

```bash
BACKUP_ENCRYPTION_KEY='your backup key' npx tsx scripts/restore-backup.ts tanexpo-recovery-XXXX.txbk --check
```

`--check` only opens the file and lists what is in it. Then restore:

```bash
BACKUP_ENCRYPTION_KEY='your backup key' DATABASE_URL='postgres://...new database...' npx tsx scripts/restore-backup.ts tanexpo-recovery-XXXX.txbk
```

It prints the number of rows per table and `Ledger balanced: yes`. A mismatch or an unbalanced ledger exits with an error.

3. Point Northflank's `DATABASE_URL` at the new database and redeploy. Everyone signs in again (sessions are not in the backup). Same passwords work.
4. Copy photos and videos back if they were lost too.

The drill runs in every test run (`scripts/recovery-test.mjs`): backup, restore into a fresh database, start a second server on it, check logins, payments, payouts, the ledger and new ids.

## Database changes (migrations)

`server/migrations.ts` holds numbered changes. Each runs once, inside a transaction, when the server starts, and is recorded in `schema_migrations`.

- A failed migration rolls back and the server does not start (the previous release keeps running on Northflank until the new one is healthy).
- A database already changed by a newer release is refused by an older release.
- Changes are forward-only and add things; they never drop data.
- Before deploying a release with a new migration: take a recovery backup.

Current list: 1 baseline, 2 audit_log, 3 offline_payments, 4 provider_licences.

## Database connection security

The server checks the database's certificate (TLS) when it connects:

- Supabase hosts: checked with Supabase's own public root certificate, which is built in.
- `DATABASE_CA_CERT` (PEM): used instead, strictly.
- Other hosts: the system's certificates.

If the check fails, the server **still starts** on an encrypted but unchecked connection, writes "Database certificate not verified" to Money desk > Errors, and Money desk > Security shows the state. Set `DATABASE_SSL_STRICT=true` to refuse to start instead (recommended once the live site shows "certificate is checked"). `DATABASE_SSL_VERIFY=off` turns the check off on purpose.
