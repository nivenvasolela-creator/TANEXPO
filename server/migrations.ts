import type { Db, DbQueryable } from './db.js';

/**
 * Numbered database changes. The schema that existed before this file (the idempotent
 * CREATE TABLE IF NOT EXISTS block in db.ts) is version 1, "baseline". Every later change goes
 * here as a new entry with the next number, never edits an entry that has shipped, and runs
 * once inside its own transaction; schema_migrations records what ran and when.
 *
 * Rules (docs/STRATEGY_AUDIT.md, E4):
 *  - Forward only and additive where possible (add tables/columns, never drop data).
 *  - Take a backup (Money desk > Security > Download recovery backup) before deploying one.
 *  - A failed migration rolls back and stops the server from starting, so nothing half-applies.
 */
export interface Migration {
  version: number;
  name: string;
  up: (tx: DbQueryable) => Promise<void>;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'baseline',
    up: async () => {
      // Created by initSchemaAndSeed in db.ts before migrations existed.
    }
  },
  {
    version: 2,
    name: 'audit_log',
    up: async (tx) => {
      await tx.exec(`
        CREATE TABLE IF NOT EXISTS audit_log (
          id BIGSERIAL PRIMARY KEY,
          at TEXT NOT NULL,
          actor_user_id TEXT,
          actor_role TEXT,
          action TEXT NOT NULL,
          entity TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          provider_id INTEGER,
          detail JSONB NOT NULL DEFAULT '{}'::jsonb
        );
        CREATE INDEX IF NOT EXISTS audit_log_entity_idx ON audit_log (entity, entity_id);
        CREATE INDEX IF NOT EXISTS audit_log_provider_idx ON audit_log (provider_id);
      `);
    }
  },
  {
    version: 3,
    name: 'offline_payments',
    up: async (tx) => {
      await tx.exec(`
        CREATE TABLE IF NOT EXISTS offline_payments (
          id TEXT PRIMARY KEY,
          booking_id INTEGER NOT NULL,
          provider_id INTEGER NOT NULL,
          submitted_by TEXT NOT NULL,
          amount_tzs BIGINT NOT NULL CHECK (amount_tzs > 0 AND amount_tzs <= 10000000000),
          method TEXT NOT NULL CHECK (method IN ('cash', 'bank', 'mobile_money', 'card', 'other')),
          reference TEXT,
          paid_on TEXT NOT NULL,
          note TEXT,
          status TEXT NOT NULL CHECK (status IN ('submitted', 'approved', 'rejected', 'withdrawn')),
          fee_tzs BIGINT,
          journal_id TEXT,
          reviewed_by TEXT,
          reviewed_at TEXT,
          review_note TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS offline_payments_booking_idx ON offline_payments (booking_id);
        CREATE INDEX IF NOT EXISTS offline_payments_status_idx ON offline_payments (status);
        CREATE UNIQUE INDEX IF NOT EXISTS offline_payments_reference_uniq
          ON offline_payments (provider_id, LOWER(reference))
          WHERE reference IS NOT NULL AND status IN ('submitted', 'approved');
      `);
    }
  },
  {
    version: 4,
    name: 'provider_licences',
    up: async (tx) => {
      await tx.exec(`
        CREATE TABLE IF NOT EXISTS provider_licences (
          provider_id INTEGER PRIMARY KEY,
          authority TEXT,
          licence_class TEXT,
          licence_number TEXT NOT NULL,
          issued_on TEXT,
          expires_on TEXT,
          updated_by TEXT,
          updated_at TEXT NOT NULL,
          last_reminder_days INTEGER,
          expired_at TEXT
        );
        CREATE INDEX IF NOT EXISTS provider_licences_expiry_idx ON provider_licences (expires_on);
      `);
    }
  },
  {
    version: 5,
    name: 'hide_closed_operators',
    up: async (tx) => {
      // Accounts closed before closing hid the operator automatically stayed on the public site
      // as "Closed Operator" (five did on the live site in Dec 2026). Hide them; data is kept.
      await tx.exec(`
        UPDATE providers
           SET data = jsonb_set(data, '{hidden}', 'true'::jsonb, true)
         WHERE owner_user_id IS NULL
           AND name = 'Closed Operator'
           AND COALESCE(data->>'hidden', 'false') <> 'true';
      `);
    }
  },
  {
    version: 6,
    name: 'one_booking_per_request',
    up: async (tx) => {
      // Two "accept quote" taps sent at the same moment could both pass the app's check and make
      // two bookings for one request. The database now refuses the second. Older duplicates (if a
      // database has any) are left as they are and the rule is skipped there, so startup never fails.
      const dup = await tx.query<any>(
        `SELECT lead_id FROM bookings WHERE lead_id IS NOT NULL AND status <> 'Cancelled'
          GROUP BY lead_id HAVING COUNT(*) > 1 LIMIT 1`
      );
      if (dup.rows.length) {
        console.warn('[DB] Some requests already have two open bookings; the one-booking rule was not added.');
        return;
      }
      await tx.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS bookings_one_open_per_lead
          ON bookings (lead_id) WHERE lead_id IS NOT NULL AND status <> 'Cancelled';
      `);
    }
  },
  {
    version: 7,
    name: 'totp_last_step',
    up: async (tx) => {
      // The last accepted two-step code per person, kept in the database so a used code stays
      // used after a restart (it was only in memory).
      await tx.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT');
    }
  }
];

/** Applies every migration not yet recorded, in order, each in its own transaction. */
export async function runMigrations(database: Db, list: Migration[] = MIGRATIONS): Promise<number[]> {
  for (let i = 0; i < list.length; i++) {
    if (list[i].version !== i + 1) throw new Error(`Migration list out of order at ${list[i].name}`);
  }
  await database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const done = new Set((await database.query<any>('SELECT version FROM schema_migrations')).rows.map((r) => Number(r.version)));
  const newest = done.size ? Math.max(...done) : 0;
  if (newest > list.length) {
    // The database was migrated by a newer release: refuse rather than run old code against it.
    throw new Error(`Database is at migration ${newest}, this release only knows ${list.length}. Deploy the newer release.`);
  }
  const applied: number[] = [];
  for (const m of list) {
    if (done.has(m.version)) continue;
    await database.transaction(async (tx) => {
      await m.up(tx);
      await tx.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)', [
        m.version,
        m.name,
        new Date().toISOString()
      ]);
    });
    applied.push(m.version);
    console.log(`[DB] Migration ${m.version} (${m.name}) applied`);
  }
  return applied;
}

/** Writes one audit row. Inside the caller's transaction when given one. */
export async function audit(
  q: DbQueryable,
  entry: { actorUserId?: string | null; actorRole?: string | null; action: string; entity: string; entityId: string | number; providerId?: number | null; detail?: unknown }
): Promise<void> {
  await q.query(
    `INSERT INTO audit_log (at, actor_user_id, actor_role, action, entity, entity_id, provider_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      new Date().toISOString(),
      entry.actorUserId ?? null,
      entry.actorRole ?? null,
      entry.action,
      entry.entity,
      String(entry.entityId),
      entry.providerId ?? null,
      JSON.stringify(entry.detail ?? {})
    ]
  );
}
