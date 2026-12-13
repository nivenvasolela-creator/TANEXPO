// Restores a TANEXPO recovery backup (.txbk) into an EMPTY database.
//
//   BACKUP_ENCRYPTION_KEY=... DATABASE_URL=postgres://... npx tsx scripts/restore-backup.ts backup.txbk
//   (without DATABASE_URL it restores into the embedded database at PG_DATA_DIR)
//
// Add --check to only decrypt and list what the file holds, without touching any database.
// It refuses to write into a database that already has bookings, operators or user accounts.
// Full steps: docs/BACKUPS.md
import fs from 'fs';
import { decryptBackup, restoreBackup, databaseFingerprint } from '../server/backup.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const checkOnly = args.includes('--check');
if (!file) {
  console.error('Usage: npx tsx scripts/restore-backup.ts <backup.txbk> [--check]');
  process.exit(2);
}
const payload = decryptBackup(fs.readFileSync(file));
console.log(`Backup from ${payload.exportedAt}, schema version ${payload.schemaVersion}`);
for (const [t, v] of Object.entries(payload.tables)) if (v.rows.length) console.log(`  ${t}: ${v.rows.length}`);
if (checkOnly) process.exit(0);

const { getDb } = await import('../server/db.js');
const db = await getDb();
const restored = await restoreBackup(db, payload);
const fp = await databaseFingerprint(db);
let mismatch = 0;
for (const [t, n] of Object.entries(restored)) {
  if (fp.counts[t] !== n) {
    console.error(`  MISMATCH ${t}: backup ${n}, database ${fp.counts[t]}`);
    mismatch++;
  }
}
console.log(`Restored ${Object.values(restored).reduce((a, b) => a + b, 0)} rows in ${Object.keys(restored).length} tables`);
console.log(`Ledger balanced: ${fp.ledgerBalanced ? 'yes' : 'NO'}`);
await db.close?.();
process.exit(mismatch || !fp.ledgerBalanced ? 1 : 0);
