import crypto from 'crypto';
import zlib from 'zlib';
import type { Db, DbQueryable } from './db.js';
import { syncIdSequences } from './db.js';
import { MIGRATIONS } from './migrations.js';

/**
 * Recovery backups: every table the business needs to come back after losing the database
 * (accounts with their password hashes, operators, bookings, payments, ledger, payouts, refunds,
 * plans, licences, audit log...). Because it holds password hashes and two-step secrets, the file is
 * always encrypted (AES-256-GCM, key derived from BACKUP_ENCRYPTION_KEY with scrypt): no key, no
 * recovery backup. Keep the key somewhere other than the backups (a password manager).
 *
 * Left out on purpose: sign-in sessions and passes (everyone signs in again), one-time codes,
 * idempotency keys and the real-time change log (all short-lived). Photos and videos live in
 * MEDIA_DIR or Supabase Storage and are NOT in this file.
 *
 * Restore (scripts/restore-backup.ts) only ever writes into an EMPTY database, never over live data.
 */

export const SKIPPED_TABLES = new Set([
  'app_sessions',
  'event_tickets',
  'change_log',
  'idempotency_keys',
  'whatsapp_pending_otps',
  'whatsapp_link_codes',
  'schema_migrations'
]);
/** Restored first (other tables point at users). */
const FIRST = ['users'];
const MAGIC = Buffer.from('TXBK1');

export interface BackupPayload {
  format: 'tanexpo-recovery';
  formatVersion: 1;
  schemaVersion: number;
  exportedAt: string;
  tables: Record<string, { columns: string[]; rows: unknown[][] }>;
}

export function backupKeyConfigured(): boolean {
  return (process.env.BACKUP_ENCRYPTION_KEY || '').trim().length >= 16;
}

function keyFrom(salt: Buffer): Buffer {
  const secret = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (secret.length < 16) throw new Error('BACKUP_ENCRYPTION_KEY must be set (16+ characters) for recovery backups');
  return crypto.scryptSync(secret, salt, 32);
}

export function encryptBackup(payload: BackupPayload): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(salt), iv);
  cipher.setAAD(MAGIC);
  const body = Buffer.concat([cipher.update(zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'))), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function decryptBackup(file: Buffer): BackupPayload {
  if (file.length < 50 || !file.subarray(0, 5).equals(MAGIC)) throw new Error('Not a TANEXPO recovery backup');
  const salt = file.subarray(5, 21);
  const iv = file.subarray(21, 33);
  const tag = file.subarray(33, 49);
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFrom(salt), iv);
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(tag);
  let plain: Buffer;
  try {
    plain = Buffer.concat([decipher.update(file.subarray(49)), decipher.final()]);
  } catch {
    throw new Error('Wrong BACKUP_ENCRYPTION_KEY, or the file was changed');
  }
  const payload = JSON.parse(zlib.gunzipSync(plain).toString('utf8'));
  if (payload?.format !== 'tanexpo-recovery' || payload?.formatVersion !== 1) throw new Error('Unknown backup format');
  return payload;
}

async function appTables(q: DbQueryable): Promise<string[]> {
  const r = await q.query<any>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`
  );
  return r.rows.map((x) => String(x.table_name)).filter((t) => !SKIPPED_TABLES.has(t));
}

async function columnsOf(q: DbQueryable, table: string): Promise<{ name: string; type: string }[]> {
  const r = await q.query<any>(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position`,
    [table]
  );
  return r.rows.map((x) => ({ name: String(x.column_name), type: String(x.data_type) }));
}

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Unexpected name ${s}`);
  return `"${s}"`;
};

export async function createBackup(db: Db): Promise<BackupPayload> {
  // One transaction so every table is read at the same moment.
  return db.transaction(async (tx) => {
    const tables: BackupPayload['tables'] = {};
    for (const t of await appTables(tx)) {
      const cols = (await columnsOf(tx, t)).map((c) => c.name);
      const r = await tx.query<any>(`SELECT ${cols.map(ident).join(', ')} FROM ${ident(t)}`);
      tables[t] = { columns: cols, rows: r.rows.map((row) => cols.map((c) => (row[c] === undefined ? null : row[c]))) };
    }
    const sv = await tx.query<any>('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations');
    return {
      format: 'tanexpo-recovery',
      formatVersion: 1,
      schemaVersion: Number(sv.rows[0]?.v || 0),
      exportedAt: new Date().toISOString(),
      tables
    };
  });
}

/** Row counts and whether the ledger balances: used to compare a backup with its restore. */
export async function databaseFingerprint(q: DbQueryable): Promise<{ counts: Record<string, number>; ledgerBalanced: boolean }> {
  const counts: Record<string, number> = {};
  for (const t of await appTables(q)) {
    counts[t] = Number((await q.query<any>(`SELECT COUNT(*) AS n FROM ${ident(t)}`)).rows[0]?.n || 0);
  }
  const unb = await q.query<any>(
    'SELECT journal_id FROM ledger_entries GROUP BY journal_id HAVING SUM(debit_tzs) <> SUM(credit_tzs) LIMIT 1'
  );
  return { counts, ledgerBalanced: unb.rows.length === 0 };
}

/**
 * Loads a backup into a database whose schema the server has just created. Refuses when the
 * target already holds business data (anything beyond the seeded admin account).
 */
export async function restoreBackup(db: Db, payload: BackupPayload): Promise<Record<string, number>> {
  if (payload.schemaVersion > MIGRATIONS.length) {
    throw new Error(`Backup is from a newer release (schema ${payload.schemaVersion}); restore with that release`);
  }
  return db.transaction(async (tx) => {
    const target = await appTables(tx);
    for (const t of target) {
      if (t === 'users' || t === 'app_errors' || t === 'notification_log' || t === 'audit_log') continue;
      const n = Number((await tx.query<any>(`SELECT COUNT(*) AS n FROM ${ident(t)}`)).rows[0]?.n || 0);
      if (n > 0) throw new Error(`Target database is not empty (${t} has ${n} rows). Restore only into a fresh database.`);
    }
    const nonAdmin = Number((await tx.query<any>(`SELECT COUNT(*) AS n FROM users WHERE role <> 'admin'`)).rows[0]?.n || 0);
    if (nonAdmin > 0) throw new Error('Target database already has user accounts. Restore only into a fresh database.');

    const order = [...FIRST.filter((t) => payload.tables[t]), ...Object.keys(payload.tables).filter((t) => !FIRST.includes(t))];
    const restored: Record<string, number> = {};
    for (const t of order) {
      if (!target.includes(t)) throw new Error(`Backup has a table this release does not know: ${t}`);
    }
    // Clear what the fresh start seeded (admin account, logs) so the backup's rows win.
    for (const t of [...order].reverse()) await tx.exec(`DELETE FROM ${ident(t)}`);
    for (const t of order) {
      const { columns, rows } = payload.tables[t];
      const known = new Map((await columnsOf(tx, t)).map((c) => [c.name, c.type]));
      const keep = columns.map((c, i) => ({ c, i })).filter(({ c }) => known.has(c));
      if (!keep.length) continue;
      const sql = `INSERT INTO ${ident(t)} (${keep.map(({ c }) => ident(c)).join(', ')}) VALUES (${keep.map((_, j) => `$${j + 1}`).join(', ')})`;
      for (const row of rows) {
        const values = keep.map(({ c, i }) => {
          const v = row[i];
          const type = known.get(c);
          if (v !== null && (type === 'jsonb' || type === 'json')) return JSON.stringify(v);
          return v;
        });
        await tx.query(sql, values);
      }
      restored[t] = rows.length;
    }
    // Keep generated ids ahead of the restored rows.
    const serials = await tx.query<any>(
      `SELECT table_name, column_name, pg_get_serial_sequence(quote_ident(table_name), column_name) AS seq
       FROM information_schema.columns WHERE table_schema = current_schema() AND column_default LIKE 'nextval(%'`
    );
    for (const s of serials.rows) {
      if (!s.seq || !target.includes(s.table_name)) continue;
      await tx.query(
        `SELECT setval($1, GREATEST((SELECT COALESCE(MAX(${ident(s.column_name)}), 0) FROM ${ident(s.table_name)}), 1), true)`,
        [s.seq]
      );
    }
    await syncIdSequences(tx);
    return restored;
  });
}
