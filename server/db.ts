import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { SUPABASE_ROOT_CA_2021 } from './supabaseCa.js';
import fs from 'fs';
import path from 'path';
import {
  initialProviders,
  initialListings,
  initialLeads,
  initialBookings,
  initialReviews,
  initialTransactions
} from '../src/data/initialData.js';
import { hashPassword, verifyPassword } from './auth.js';
import { isSeedDemoCatalogEnabled } from './config.js';
import { normalizePhone, maskPhone } from './phone.js';
import { installRealtimeSchema } from './realtimeSchema.js';
import { runMigrations } from './migrations.js';

/**
 * One small interface over two databases:
 *  - Hosted Postgres (Supabase) when DATABASE_URL is set. Used on free web hosts, whose disks are
 *    wiped on restart, and safe with more than one app instance.
 *  - Embedded PGlite in PG_DATA_DIR otherwise (laptop demos and the test suites).
 * Both are real Postgres, so the SQL is the same. Use transaction() for multi-statement changes:
 * with a connection pool, separate BEGIN/COMMIT calls could run on different connections.
 */
export interface DbQueryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<void>;
}
export interface Db extends DbQueryable {
  readonly kind: 'pglite' | 'postgres';
  transaction<T>(fn: (tx: DbQueryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function wrapPglite(instance: PGlite): Db {
  return {
    kind: 'pglite',
    query: async (sql, params) => ({ rows: (await instance.query<any>(sql, params as any[])).rows }),
    exec: async (sql) => {
      await instance.exec(sql);
    },
    transaction: (fn) =>
      instance.transaction((tx) =>
        fn({
          query: async (sql, params) => ({ rows: (await tx.query<any>(sql, params as any[])).rows }),
          exec: async (sql) => {
            await tx.exec(sql);
          }
        })
      ),
    close: () => instance.close()
  };
}

// COUNT(*) and other BIGINT results arrive as text from the pg driver; PGlite gives numbers.
// Every id in this schema is INTEGER or TEXT, so parsing them as numbers is safe here.
pg.types.setTypeParser(20, (v: string) => parseInt(v, 10));

/** How the connection to a hosted database is protected; shown on the admin Money desk. */
export interface DbTlsStatus {
  /** verified: the server's certificate was checked; unverified: encrypted but not checked; none: no TLS (local). */
  mode: 'verified' | 'unverified' | 'none';
  /** Where the trusted certificate came from. */
  source: 'DATABASE_CA_CERT' | 'supabase-ca' | 'system-ca' | 'none';
  /** Set when verification failed and the server fell back to an unchecked connection. */
  fallbackReason?: string;
}
let dbTlsStatus: DbTlsStatus = { mode: 'none', source: 'none' };
export function databaseTlsStatus(): DbTlsStatus {
  return { ...dbTlsStatus };
}

const TLS_ERROR_CODES = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_UNTRUSTED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'HOSTNAME_MISMATCH'
]);
export function isTlsVerificationError(err: any): boolean {
  if (TLS_ERROR_CODES.has(String(err?.code || ''))) return true;
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('self-signed certificate') || msg.includes('unable to verify') || msg.includes("hostname/ip does not match");
}

export interface PostgresPoolPlan {
  config: pg.PoolConfig;
  tls: DbTlsStatus;
  /** True when a failed certificate check may fall back to an unchecked (still encrypted) connection. */
  mayFallBack: boolean;
}

/**
 * Pool options from DATABASE_URL. Hosted databases always use TLS and, by default, check the
 * server's certificate: DATABASE_CA_CERT (PEM) if set (strict), Supabase's own public root CA for
 * *.supabase.com/.co hosts, the system CAs otherwise.
 * Production never downgrades: a certificate that cannot be verified stops the server, and
 * DATABASE_SSL_VERIFY=off or sslmode=disable for a remote database are refused (an encrypted but
 * unchecked connection can be intercepted by anyone who can impersonate the database).
 * Outside production the server may fall back to an unchecked connection and report it, unless
 * DATABASE_SSL_STRICT=true; DATABASE_SSL_VERIFY=off skips the check on purpose.
 */
export function postgresPoolPlan(databaseUrl: string, opts: { insecure?: boolean } = {}): PostgresPoolPlan {
  const url = new URL(databaseUrl);
  const host = url.hostname.toLowerCase();
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(host);
  const sslMode = url.searchParams.get('sslmode');
  // The driver reads sslmode from the URL and would override the ssl options below.
  url.searchParams.delete('sslmode');
  const ca = process.env.DATABASE_CA_CERT?.trim();
  const verifyOff = /^(off|false|0|no)$/i.test(process.env.DATABASE_SSL_VERIFY?.trim() || '');
  const strict = /^(true|1|yes)$/i.test(process.env.DATABASE_SSL_STRICT?.trim() || '');
  const isSupabase = /(^|\.)supabase\.(co|com)$/.test(host);
  const production = process.env.NODE_ENV === 'production';
  if (production && !isLocal && !ca) {
    if (verifyOff) throw new Error('DATABASE_SSL_VERIFY=off is not allowed in production. Remove it, or set DATABASE_CA_CERT.');
    if (sslMode === 'disable') throw new Error('sslmode=disable is not allowed for a remote database in production.');
  }
  const canFallBack = !strict && !production;

  let ssl: pg.PoolConfig['ssl'] = false;
  let tls: DbTlsStatus = { mode: 'none', source: 'none' };
  let mayFallBack = false;
  if (ca) {
    // An explicitly given certificate is always strict.
    ssl = { ca, rejectUnauthorized: true };
    tls = { mode: 'verified', source: 'DATABASE_CA_CERT' };
  } else if (isLocal || sslMode === 'disable') {
    ssl = false;
  } else if ((verifyOff || opts.insecure) && !(production && !isLocal)) {
    ssl = { rejectUnauthorized: false };
    tls = { mode: 'unverified', source: 'none' };
  } else if (isSupabase) {
    ssl = { ca: SUPABASE_ROOT_CA_2021, rejectUnauthorized: true };
    tls = { mode: 'verified', source: 'supabase-ca' };
    mayFallBack = canFallBack;
  } else {
    ssl = { rejectUnauthorized: true };
    tls = { mode: 'verified', source: 'system-ca' };
    mayFallBack = canFallBack;
  }
  return {
    config: {
      connectionString: url.toString(),
      ssl,
      max: Math.max(1, Math.min(20, Number(process.env.DB_POOL_MAX) || 5)),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000
    },
    tls,
    mayFallBack
  };
}

/** Kept for callers that only need the pool options. */
export function postgresPoolConfig(databaseUrl: string): pg.PoolConfig {
  return postgresPoolPlan(databaseUrl).config;
}

function wrapPostgres(pool: pg.Pool): Db {
  const viaClient = (client: pg.PoolClient): DbQueryable => ({
    query: async (sql, params) => ({ rows: (await client.query(sql, params as any[])).rows }),
    exec: async (sql) => {
      await client.query(sql);
    }
  });
  return {
    kind: 'postgres',
    query: async (sql, params) => ({ rows: (await pool.query(sql, params as any[])).rows }),
    exec: async (sql) => {
      await pool.query(sql);
    },
    transaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(viaClient(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end()
  };
}

/**
 * Supabase publishes the `public` schema through its web API to anyone holding the project's
 * public key, so the app's tables (users with password hashes, sessions, leads) live in their own
 * schema, which that API does not expose. Needs a session connection (Supabase's "Session pooler"
 * URL or the direct one), not the transaction pooler on port 6543.
 */
function postgresSchema(): string {
  const schema = (process.env.DATABASE_SCHEMA?.trim() || 'tanexpo').toLowerCase();
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema) || schema === 'public') {
    throw new Error('DATABASE_SCHEMA must be a plain lowercase name other than "public"');
  }
  return schema;
}

let db: Db | null = null;
let dbPromise: Promise<Db> | null = null;

export async function getDb(): Promise<Db> {
  if (db) return db;
  if (dbPromise) return dbPromise;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    dbPromise = (async () => {
      const schema = postgresSchema();
      const openPool = (config: pg.PoolConfig) => {
        const p = new pg.Pool(config);
        // A dropped idle connection must not crash the server; the pool replaces it.
        p.on('error', (err) => console.error('[DB] Idle Postgres connection error:', err.message));
        // Every connection works in the app's own schema. Queued before any other query on it.
        p.on('connect', (client) => {
          client.query(`SET search_path TO "${schema}"`).catch((err) => console.error('[DB] search_path:', err.message));
        });
        return p;
      };
      const plan = postgresPoolPlan(databaseUrl);
      let pool = openPool(plan.config);
      let wrapped = wrapPostgres(pool);
      dbTlsStatus = plan.tls;
      try {
        try {
          await wrapped.exec(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
        } catch (err: any) {
          if (!plan.mayFallBack || !isTlsVerificationError(err)) {
            if (isTlsVerificationError(err)) {
              console.error(`[DB SECURITY] Database certificate could not be verified (${String(err?.code || err?.message).slice(0, 160)}). Refusing to connect. Set DATABASE_CA_CERT to the database's CA certificate.`);
            }
            throw err;
          }
          // Keep the site up on an encrypted but unchecked connection, and say so loudly.
          const reason = String(err?.code || err?.message || 'certificate check failed').slice(0, 160);
          console.error(`[DB SECURITY] Database certificate could not be verified (${reason}); continuing WITHOUT verification. Set DATABASE_CA_CERT, or DATABASE_SSL_STRICT=true to refuse.`);
          await pool.end().catch(() => {});
          pool = openPool(postgresPoolPlan(databaseUrl, { insecure: true }).config);
          wrapped = wrapPostgres(pool);
          dbTlsStatus = { mode: 'unverified', source: plan.tls.source, fallbackReason: reason };
          await wrapped.exec(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
        }
        await initSchemaAndSeed(wrapped);
        // Second lock on top of the private schema: row level security with no policies, so the
        // Supabase API roles see nothing even if they were ever granted access. The app connects as
        // the tables' owner, which RLS does not restrict. Idempotent; covers tables added later.
        await wrapped.exec(`DO $$
          DECLARE t record;
          BEGIN
            FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = '${schema}' LOOP
              EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', '${schema}', t.tablename);
            END LOOP;
          END $$;`);
      } catch (err: any) {
        await pool.end().catch(() => {});
        // Never fall back to a local database here: data would silently go to a throwaway disk.
        console.error('[DB FATAL] Cannot use DATABASE_URL:', err?.message || err);
        throw err;
      }
      db = wrapped;
      return wrapped;
    })().catch((err) => {
      dbPromise = null;
      throw err;
    });
    return dbPromise;
  }

  dbPromise = (async () => {
    const isProd = process.env.NODE_ENV === 'production';
    const dataDir = process.env.PG_DATA_DIR || path.join(process.cwd(), '.data', 'pg');
    let instance: PGlite | undefined;
    try {
      fs.mkdirSync(path.dirname(dataDir), { recursive: true });
      instance = new PGlite(dataDir);
      await initSchemaAndSeed(wrapPglite(instance));
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      const isCatalogOrDirErr =
        err?.code === '23505' ||
        msg.includes('pg_type_typname_nsp_index') ||
        msg.includes('postmaster.pid') ||
        msg.includes('PG_VERSION') ||
        msg.includes('failed to initialize') ||
        msg.toLowerCase().includes('corrupt');

      await instance?.close().catch(() => {});

      let canRenameDir = false;
      try {
        canRenameDir = Boolean(isCatalogOrDirErr && dataDir && fs.existsSync(dataDir) && fs.statSync(dataDir).isDirectory());
      } catch {
        canRenameDir = false;
      }

      if (canRenameDir) {
        const backupDir = `${dataDir}.corrupt-${Date.now()}`;
        console.error(
          `[DB CRITICAL] Damaged PGlite data directory detected (${msg}). Renaming to "${backupDir}" (preserving data, never deleting).`
        );
        try {
          fs.renameSync(dataDir, backupDir);
          fs.mkdirSync(path.dirname(dataDir), { recursive: true });
          instance = new PGlite(dataDir);
          await initSchemaAndSeed(wrapPglite(instance));
        } catch (retryErr: any) {
          await instance?.close().catch(() => {});
          if (isProd) {
            console.error('[DB FATAL] Cannot recover PGlite in production:', retryErr);
            throw retryErr;
          }
          console.warn('Fallback to in-memory PGlite in non-production due to persistent error:', retryErr);
          instance = new PGlite();
          await initSchemaAndSeed(wrapPglite(instance));
        }
      } else {
        if (isProd) {
          console.error('[DB FATAL] PGlite initialization failed in production:', err);
          throw err;
        }
        console.warn('Fallback to in-memory PGlite in non-production due to directory/init error:', err);
        instance = new PGlite();
        await initSchemaAndSeed(wrapPglite(instance));
      }
    }

    db = wrapPglite(instance);
    return db;
  })().catch((err) => {
    dbPromise = null;
    throw err;
  });

  return dbPromise;
}

/**
 * Unique ids under concurrency: one sequence per table with numeric ids, kept at or above the
 * highest id already stored (seeded rows use fixed ids). Replaces SELECT MAX(id)+1, which gave two
 * simultaneous requests the same id. Operator-registered providers start at 100, as before.
 */
export const ID_SEQUENCES: Record<string, number> = { providers: 99, listings: 0, leads: 0, bookings: 0, reviews: 0 };

export async function syncIdSequences(database: DbQueryable): Promise<void> {
  for (const [table, floor] of Object.entries(ID_SEQUENCES)) {
    const seq = `${table}_id_seq`;
    await database.exec(`CREATE SEQUENCE IF NOT EXISTS ${seq}`);
    await database.query(
      `SELECT setval('${seq}', GREATEST(
         (SELECT COALESCE(MAX(id), 0) FROM ${table}),
         (SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END FROM ${seq}),
         ${floor},
         1
       ), true)`
    );
  }
}

async function initSchemaAndSeed(database: Db) {
  // Create base tables in Postgres
  await database.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      phone TEXT,
      password_hash TEXT,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      tourist_profile JSONB,
      provider_profile JSONB,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT
    );

    CREATE TABLE IF NOT EXISTS providers (
      id INTEGER PRIMARY KEY,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      owner_user_id TEXT,
      verified BOOLEAN NOT NULL DEFAULT FALSE,
      verification_status TEXT NOT NULL DEFAULT 'application_submitted',
      data JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS listings (
      id INTEGER PRIMARY KEY,
      provider_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      data JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY,
      provider_id INTEGER NOT NULL,
      tourist_user_id TEXT,
      status TEXT NOT NULL,
      data JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY,
      provider_id INTEGER NOT NULL,
      tourist_user_id TEXT,
      listing_id INTEGER,
      lead_id INTEGER,
      status TEXT NOT NULL,
      data JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY,
      provider_id INTEGER NOT NULL,
      tourist_user_id TEXT,
      booking_id INTEGER,
      booking_ref TEXT,
      data JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      booking_id INTEGER NOT NULL,
      provider_id INTEGER NOT NULL,
      data JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_providers (
      user_id TEXT NOT NULL,
      provider_id INTEGER NOT NULL,
      PRIMARY KEY (user_id, provider_id)
    );
    CREATE TABLE IF NOT EXISTS whatsapp_messages (
      id TEXT PRIMARY KEY,
      wamid TEXT UNIQUE,
      direction TEXT NOT NULL,
      wa_phone TEXT NOT NULL,
      phone_masked TEXT NOT NULL,
      role TEXT,
      provider_id INTEGER,
      lead_id INTEGER,
      body TEXT NOT NULL,
      parsed_intent JSONB,
      status TEXT NOT NULL DEFAULT 'received',
      last_inbound_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS whatsapp_pending_otps (
      provider_id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL,
      wa_phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS whatsapp_link_codes (
      provider_id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL,
      code_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_payout_settings (
      provider_id INTEGER PRIMARY KEY,
      rail TEXT NOT NULL,
      account TEXT NOT NULL,
      account_name TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Payments: one row per "please pay" request sent to a traveler's phone
    CREATE TABLE IF NOT EXISTS payment_intents (
      id TEXT PRIMARY KEY,
      booking_id INTEGER NOT NULL,
      provider_id INTEGER NOT NULL,
      payer_user_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      gateway TEXT NOT NULL,
      rail TEXT NOT NULL,
      msisdn TEXT NOT NULL,
      amount_tzs BIGINT NOT NULL,
      fee_tzs BIGINT NOT NULL,
      operator_tzs BIGINT NOT NULL,
      status TEXT NOT NULL,
      gateway_ref TEXT,
      failure_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (payer_user_id, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS payment_intents_booking_idx ON payment_intents (booking_id);

    -- Every callback from the payment company, stored once (duplicates are ignored)
    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      event_key TEXT PRIMARY KEY,
      gateway TEXT NOT NULL,
      payload JSONB NOT NULL,
      result TEXT NOT NULL,
      received_at TEXT NOT NULL
    );

    -- Double-entry money records: every journal's debits equal its credits
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id SERIAL PRIMARY KEY,
      journal_id TEXT NOT NULL,
      line_no INTEGER NOT NULL,
      account TEXT NOT NULL,
      debit_tzs BIGINT NOT NULL DEFAULT 0,
      credit_tzs BIGINT NOT NULL DEFAULT 0,
      memo TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (journal_id, line_no)
    );

    -- The operator's share, sent to their payout account
    CREATE TABLE IF NOT EXISTS payouts (
      id TEXT PRIMARY KEY,
      payment_intent_id TEXT UNIQUE NOT NULL,
      booking_id INTEGER NOT NULL,
      provider_id INTEGER NOT NULL,
      amount_tzs BIGINT NOT NULL,
      rail TEXT,
      account TEXT,
      account_name TEXT,
      status TEXT NOT NULL,
      gateway_ref TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Plan, commission and founding deal per operator (private: owner + admin only)
    CREATE TABLE IF NOT EXISTS provider_billing (
      provider_id INTEGER PRIMARY KEY,
      plan TEXT NOT NULL DEFAULT 'free',
      plan_paid_until TEXT,
      founding_until TEXT,
      commission_override NUMERIC,
      updated_at TEXT NOT NULL
    );

    -- Money going back to a traveler (cancellation, duplicate payment); paid by hand until the
    -- payment company offers refunds/disbursements
    CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY,
      booking_id INTEGER NOT NULL,
      provider_id INTEGER NOT NULL,
      tourist_user_id TEXT,
      payment_intent_id TEXT,
      amount_tzs BIGINT NOT NULL,
      fee_tzs BIGINT NOT NULL DEFAULT 0,
      operator_tzs BIGINT NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      rail TEXT,
      msisdn TEXT,
      status TEXT NOT NULL,
      reference TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS refunds_booking_idx ON refunds (booking_id);

    -- Paid "Sponsored" spots at the top of an activity
    CREATE TABLE IF NOT EXISTS promotions (
      id TEXT PRIMARY KEY,
      provider_id INTEGER NOT NULL,
      slot TEXT NOT NULL,
      weeks INTEGER NOT NULL,
      status TEXT NOT NULL,
      starts_at TEXT,
      ends_at TEXT,
      payment_intent_id TEXT,
      created_at TEXT NOT NULL
    );

    -- Requests from operators for TANEXPO services (e.g. a photo/video shoot)
    CREATE TABLE IF NOT EXISTS service_requests (
      id TEXT PRIMARY KEY,
      provider_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      preferred_date TEXT,
      note TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Partner offers (insurance, eSIM, transfers) shown to travelers after booking
    CREATE TABLE IF NOT EXISTS partner_offers (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      url TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TEXT NOT NULL
    );

    -- Errors from the app and the server, so problems are seen before users report them
    CREATE TABLE IF NOT EXISTS app_errors (
      id SERIAL PRIMARY KEY,
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      detail TEXT,
      url TEXT,
      created_at TEXT NOT NULL
    );

    -- What TANEXPO learned about a traveler's taste (synced from their phone) and their choices
    CREATE TABLE IF NOT EXISTS user_prefs (
      user_id TEXT PRIMARY KEY,
      taste JSONB,
      offers_off BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TEXT NOT NULL
    );

    -- "Book again": past trips coming round again, one row per booking per year
    CREATE TABLE IF NOT EXISTS rebook_suggestions (
      id TEXT PRIMARY KEY,
      booking_id INTEGER NOT NULL,
      provider_id INTEGER NOT NULL,
      tourist_user_id TEXT,
      year INTEGER NOT NULL,
      trip_date TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (booking_id, year)
    );

    CREATE TABLE IF NOT EXISTS notification_log (
      id TEXT PRIMARY KEY,
      notification_key TEXT UNIQUE NOT NULL,
      channel TEXT NOT NULL,
      recipient_masked TEXT NOT NULL,
      lead_id INTEGER,
      provider_id INTEGER,
      sent_at TEXT NOT NULL
    );
  `);

  // Idempotent migrations for existing .data/pg databases
  await database.exec(`
    ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS expires_at TEXT;

    ALTER TABLE providers ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
    ALTER TABLE providers ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE providers ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'application_submitted';
    ALTER TABLE providers ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
    ALTER TABLE providers ADD COLUMN IF NOT EXISTS whatsapp_opt_in BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE providers ADD COLUMN IF NOT EXISTS whatsapp_paused BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE providers ADD COLUMN IF NOT EXISTS whatsapp_verified_at TEXT;

    ALTER TABLE leads ADD COLUMN IF NOT EXISTS tourist_user_id TEXT;
    ALTER TABLE leads ADD COLUMN IF NOT EXISTS pay_token TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_pay_token ON leads (pay_token) WHERE pay_token IS NOT NULL;

    ALTER TABLE payment_intents ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'booking';
    ALTER TABLE payment_intents ADD COLUMN IF NOT EXISTS meta JSONB;
    ALTER TABLE payouts ADD COLUMN IF NOT EXISTS reference TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_of_provider INTEGER;

    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS tourist_user_id TEXT;
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS listing_id INTEGER;
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS lead_id INTEGER;

    ALTER TABLE reviews ADD COLUMN IF NOT EXISTS tourist_user_id TEXT;
    ALTER TABLE reviews ADD COLUMN IF NOT EXISTS booking_id INTEGER;
    ALTER TABLE reviews ADD COLUMN IF NOT EXISTS booking_ref TEXT;

    CREATE INDEX IF NOT EXISTS idx_providers_whatsapp_number
      ON providers (whatsapp_number) WHERE whatsapp_number IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_phone_created
      ON whatsapp_messages (wa_phone, created_at DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_booking_id_unique
      ON reviews (booking_id) WHERE booking_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_booking_ref_unique
      ON reviews (booking_ref) WHERE booking_ref IS NOT NULL;
  `);

  // Backfill bookings.lead_id idempotently
  await database.query(
    `UPDATE bookings
     SET lead_id = (data->>'leadId')::integer
     WHERE lead_id IS NULL AND (data->>'leadId') ~ '^[0-9]+$'`
  );

  // Invalidate any legacy sessions missing expires_at or containing unhashed raw tokens
  await database.query(
    `DELETE FROM app_sessions WHERE expires_at IS NULL OR token !~ '^[0-9a-f]{64}$'`
  );

  // Seed admin account strictly via environment variables (never hardcoded, never via API)
  const adminEmail = process.env.ADMIN_SEED_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_SEED_PASSWORD;
  if (adminEmail && adminPassword && adminPassword.length >= 8) {
    const existingAdmin = await database.query<any>(
      'SELECT id FROM users WHERE LOWER(email) = $1',
      [adminEmail]
    );
    if (existingAdmin.rows.length === 0) {
      const adminHash = await hashPassword(adminPassword);
      await database.query(
        `INSERT INTO users (id, email, phone, password_hash, name, role, tourist_profile, provider_profile, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          'usr-admin-seed-1',
          adminEmail,
          null,
          adminHash,
          'TANEXPO Admin',
          'admin',
          null,
          null,
          new Date().toISOString()
        ]
      );
    } else {
      // ADMIN_SEED_PASSWORD is the source of truth: changing it (e.g. after it leaked) rotates the
      // admin password on the next start and signs out every existing admin session.
      const adminRow = await database.query<any>("SELECT id, password_hash FROM users WHERE LOWER(email) = $1 AND role = 'admin'", [adminEmail]);
      const row = adminRow.rows[0];
      const { valid } = row?.password_hash ? await verifyPassword(adminPassword, row.password_hash) : { valid: false };
      if (row && !valid) {
        await database.query("UPDATE users SET password_hash = $1 WHERE id = $2 AND role = 'admin'", [
          await hashPassword(adminPassword),
          row.id
        ]);
        await database.query('DELETE FROM app_sessions WHERE user_id = $1', [row.id]);
        console.warn('[SECURITY] Admin password changed from ADMIN_SEED_PASSWORD; existing admin sessions were signed out.');
      }
    }
  }

  const seedDemo = isSeedDemoCatalogEnabled();
  // The demo catalog is only ever added to a brand-new database (schema_migrations is created at the
  // end of the first start). Once a database has been used, clearing every operator must not bring
  // the invented demo operators back on the next restart, even with SEED_DEMO_CATALOG=true.
  const freshDatabase = !(await database.query<any>("SELECT to_regclass('schema_migrations') AS t")).rows[0]?.t;

  // Seed demo users ONLY in non-production environments when demo seeding is enabled and passwords come from env
  if (process.env.NODE_ENV !== 'production' && seedDemo) {
    const demoTouristPwd = process.env.DEMO_TOURIST_PASSWORD;
    const demoProviderPwd = process.env.DEMO_PROVIDER_PASSWORD;

    if (demoTouristPwd && demoTouristPwd.length >= 8) {
      const existingTourist = await database.query<any>(
        'SELECT id FROM users WHERE id = $1 OR LOWER(email) = $2',
        ['usr-tourist-demo-1', 'tourist@tanexpo.co.tz']
      );
      if (existingTourist.rows.length === 0) {
        const touristHash = await hashPassword(demoTouristPwd);
        await database.query(
          `INSERT INTO users (id, email, phone, password_hash, name, role, tourist_profile, provider_profile, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            'usr-tourist-demo-1',
            'tourist@tanexpo.co.tz',
            '+255700123456',
            touristHash,
            'Sarah Jenkins',
            'tourist',
            JSON.stringify({
              touristType: 'international',
              homeCountry: 'United Kingdom',
              preferredCurrency: 'USD',
              preferredLanguage: 'en',
              travelParty: 'couple',
              interests: ['safari', 'beach', 'mountain'],
              budgetPreference: 'midrange'
            }),
            null,
            new Date().toISOString()
          ]
        );
      }
    }

    if (demoProviderPwd && demoProviderPwd.length >= 8) {
      const existingProvider = await database.query<any>(
        'SELECT id FROM users WHERE id = $1 OR LOWER(email) = $2',
        ['usr-provider-demo-1', 'info@kiliwildsafaris.co.tz']
      );
      if (existingProvider.rows.length === 0) {
        const providerHash = await hashPassword(demoProviderPwd);
        await database.query(
          `INSERT INTO users (id, email, phone, password_hash, name, role, tourist_profile, provider_profile, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            'usr-provider-demo-1',
            'info@kiliwildsafaris.co.tz',
            '+255754882109',
            providerHash,
            'Baraka Mushi',
            'provider',
            null,
            JSON.stringify({
              businessName: 'Kilimanjaro Wild Safaris',
              legalName: 'Kilimanjaro Wild Safaris Ltd.',
              providerTypes: ['tour_operator'],
              primaryCategory: 'safari',
              location: 'Arusha',
              region: 'Arusha Region (Northern Safari Circuit)',
              phone: '+255 754 882 109',
              email: 'info@kiliwildsafaris.co.tz',
              talaLicense: 'MNRT/TALA/2021/0491',
              verificationStatus: 'tanexpo_verified',
              setupCompleteness: 100,
              about:
                'Based at the foot of Mount Meru in Arusha, we are a 100% Tanzanian family-owned safari specialist.',
              languages: ['English', 'Swahili', 'German', 'French'],
              providerId: 1
            }),
            new Date().toISOString()
          ]
        );
      }
    }
  }

  // Idempotent phone normalization migration for existing users
  const usersWithPhones = await database.query<any>(
    'SELECT id, phone FROM users WHERE phone IS NOT NULL'
  );
  for (const row of usersWithPhones.rows) {
    const norm = normalizePhone(row.phone);
    if (norm && norm !== row.phone) {
      const conflict = await database.query<any>(
        'SELECT id FROM users WHERE phone = $1 AND id <> $2',
        [norm, row.id]
      );
      if (conflict.rows.length === 0) {
        await database.query('UPDATE users SET phone = $1 WHERE id = $2', [norm, row.id]);
      } else {
        console.warn(
          `[DB Migration] Skipped phone normalization for user ${row.id} (${maskPhone(row.phone)}) due to duplicate phone conflict.`
        );
      }
    }
  }

  try {
    await database.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_unique ON users (phone) WHERE phone IS NOT NULL'
    );
  } catch (idxErr) {
    console.warn('[DB Migration] Could not create unique index on users.phone:', idxErr);
  }

  // Seed public catalog and demo operational records ONLY when SEED_DEMO_CATALOG is enabled
  const providersEmpty = Number((await database.query<any>('SELECT COUNT(*) as count FROM providers')).rows[0]?.count || 0) === 0;
  if (seedDemo && providersEmpty && !freshDatabase) {
    console.log('[DB] SEED_DEMO_CATALOG is on but this database is already in use, so the demo catalog was not added.');
  }
  if (seedDemo && freshDatabase) {
    if (providersEmpty) {
      for (const p of initialProviders) {
        const ownerId = p.id === 1 && process.env.NODE_ENV !== 'production' ? 'usr-provider-demo-1' : null;
        await database.query(
          `INSERT INTO providers (id, category, name, owner_user_id, verified, verification_status, data)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            p.id,
            p.category,
            p.name,
            ownerId,
            Boolean(p.verified),
            p.verified ? 'tanexpo_verified' : 'application_submitted',
            JSON.stringify(p)
          ]
        );
      }
    } else if (process.env.NODE_ENV !== 'production') {
      await database.query(
        `UPDATE providers SET owner_user_id = $1 WHERE id = 1 AND owner_user_id IS NULL`,
        ['usr-provider-demo-1']
      );
    }

    const listCheck = await database.query<any>('SELECT COUNT(*) as count FROM listings');
    if (Number(listCheck.rows[0]?.count || 0) === 0) {
      for (const l of initialListings) {
        await database.query(
          'INSERT INTO listings (id, provider_id, category, title, data) VALUES ($1, $2, $3, $4, $5)',
          [l.id, l.providerId, l.category, l.title, JSON.stringify(l)]
        );
      }
    }

    const revCheck = await database.query<any>('SELECT COUNT(*) as count FROM reviews');
    if (Number(revCheck.rows[0]?.count || 0) === 0) {
      for (const r of initialReviews) {
        await database.query(
          'INSERT INTO reviews (id, provider_id, data) VALUES ($1, $2, $3)',
          [r.id, r.providerId, JSON.stringify(r)]
        );
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      const leadCheck = await database.query<any>('SELECT COUNT(*) as count FROM leads');
      if (Number(leadCheck.rows[0]?.count || 0) === 0) {
        for (const ld of initialLeads) {
          await database.query(
            'INSERT INTO leads (id, provider_id, tourist_user_id, status, data) VALUES ($1, $2, $3, $4, $5)',
            [ld.id, ld.providerId, null, ld.status, JSON.stringify(ld)]
          );
        }
      }

      const bkCheck = await database.query<any>('SELECT COUNT(*) as count FROM bookings');
      if (Number(bkCheck.rows[0]?.count || 0) === 0) {
        for (const b of initialBookings) {
          const touristUid = b.id === 1001 ? 'usr-tourist-demo-1' : null;
          await database.query(
            'INSERT INTO bookings (id, provider_id, tourist_user_id, status, data) VALUES ($1, $2, $3, $4, $5)',
            [b.id, b.providerId, touristUid, b.status, JSON.stringify(b)]
          );
        }
      }

      const txCheck = await database.query<any>('SELECT COUNT(*) as count FROM transactions');
      if (Number(txCheck.rows[0]?.count || 0) === 0) {
        for (const tx of initialTransactions) {
          await database.query(
            'INSERT INTO transactions (id, booking_id, provider_id, data) VALUES ($1, $2, $3, $4)',
            [tx.id, tx.bookingId, tx.providerId, JSON.stringify(tx)]
          );
        }
      }

      const savedCheck = await database.query<any>('SELECT COUNT(*) as count FROM saved_providers');
      if (Number(savedCheck.rows[0]?.count || 0) === 0) {
        await database.query(
          'INSERT INTO saved_providers (user_id, provider_id) VALUES ($1, 1), ($1, 2), ($1, 3)',
          ['usr-tourist-demo-1']
        );
      }
    }
  }

  await syncIdSequences(database);
  await installRealtimeSchema(database);
  await runMigrations(database);
}
