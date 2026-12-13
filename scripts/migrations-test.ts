// Numbered migrations (server/migrations.ts): run once, in order, a failure rolls back and is not
// recorded, and a database migrated by a newer release is refused. Run: npx tsx scripts/migrations-test.ts
import { PGlite } from '@electric-sql/pglite';
import { runMigrations, MIGRATIONS, type Migration } from '../server/migrations.js';
import type { Db } from '../server/db.js';

let passed = 0;
const ok = (cond: unknown, name: string) => {
  if (!cond) {
    console.error('FAIL:', name);
    process.exit(1);
  }
  passed++;
};
const wrap = (pg: PGlite): Db => ({
  kind: 'pglite',
  query: async (sql, params) => ({ rows: (await pg.query<any>(sql, params as any[])).rows }),
  exec: async (sql) => {
    await pg.exec(sql);
  },
  transaction: (fn) =>
    pg.transaction((tx) =>
      fn({
        query: async (sql, params) => ({ rows: (await tx.query<any>(sql, params as any[])).rows }),
        exec: async (sql) => {
          await tx.exec(sql);
        }
      })
    ),
  close: () => pg.close()
} as Db);

const pg = new PGlite();
const db = wrap(pg);
// The app creates its base tables before migrations run; migration 5 updates providers.
await db.exec(`CREATE TABLE providers (id INTEGER PRIMARY KEY, category TEXT, name TEXT, owner_user_id TEXT, verified BOOLEAN, verification_status TEXT, data JSONB NOT NULL)`);
await db.query(`INSERT INTO providers VALUES (1, 'safari', 'Closed Operator', NULL, FALSE, '', '{"id":1,"name":"Closed Operator"}'),
  (2, 'safari', 'Real Safaris', 'usr-1', TRUE, '', '{"id":2,"name":"Real Safaris"}')`);
// Migration 6 puts a rule on bookings.
await db.exec(`CREATE TABLE bookings (id INTEGER PRIMARY KEY, lead_id INTEGER, status TEXT NOT NULL, data JSONB NOT NULL DEFAULT '{}')`);
await db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT)`);
const first = await runMigrations(db);
ok(first.length === MIGRATIONS.length, `fresh database gets all ${MIGRATIONS.length} migrations`);
ok((await runMigrations(db)).length === 0, 'second run applies nothing');
const recorded = (await db.query<any>('SELECT version FROM schema_migrations ORDER BY version')).rows.map((r) => r.version);
ok(JSON.stringify(recorded) === JSON.stringify(MIGRATIONS.map((m) => m.version)), 'every version recorded once');
const vis = (await db.query<any>(`SELECT id, data->>'hidden' AS h FROM providers ORDER BY id`)).rows;
ok(vis[0].h === 'true', 'an operator closed before automatic hiding is hidden by migration 5');
await db.query(`INSERT INTO bookings (id, lead_id, status) VALUES (1, 7, 'Upcoming'), (2, 7, 'Cancelled')`);
let dupRefused = false;
try {
  await db.query(`INSERT INTO bookings (id, lead_id, status) VALUES (3, 7, 'Upcoming')`);
} catch {
  dupRefused = true;
}
ok(dupRefused, 'migration 6: a second open booking for the same request is refused (a cancelled one does not count)');
ok(vis[1].h === null, 'a working operator is left as it was');
for (const t of ['audit_log', 'offline_payments', 'provider_licences']) {
  ok((await db.query<any>(`SELECT to_regclass($1) AS t`, [t])).rows[0].t, `table ${t} exists`);
}

const broken: Migration[] = [
  ...MIGRATIONS,
  {
    version: MIGRATIONS.length + 1,
    name: 'half_done',
    up: async (tx) => {
      await tx.exec('CREATE TABLE should_not_survive (id INT)');
      await tx.exec('SELECT * FROM table_that_does_not_exist');
    }
  }
];
let threw = false;
try {
  await runMigrations(db, broken);
} catch {
  threw = true;
}
ok(threw, 'a failing migration stops start-up');
ok(!(await db.query<any>(`SELECT to_regclass('should_not_survive') AS t`)).rows[0].t, 'its half-made changes are rolled back');
ok(!(await db.query<any>('SELECT 1 FROM schema_migrations WHERE version = $1', [MIGRATIONS.length + 1])).rows.length, 'and it is not recorded');

await db.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)', [99, 'from_the_future', new Date().toISOString()]);
threw = false;
try {
  await runMigrations(db);
} catch (e: any) {
  threw = /newer release/.test(e?.message);
}
ok(threw, 'a database migrated by a newer release is refused');

threw = false;
try {
  await runMigrations(wrap(new PGlite()), [MIGRATIONS[1]]);
} catch (e: any) {
  threw = /out of order/.test(e?.message);
}
ok(threw, 'a gap in the numbering is refused');

console.log(`${passed}/${passed} migration checks passed`);
process.exit(0);
