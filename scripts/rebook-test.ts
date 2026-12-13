// Book-again job against a real (embedded) Postgres: which past trips come round again,
// once per year, never for travelers who switched offers off or for hidden operators.
import fs from 'fs';
import os from 'os';
import path from 'path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tanexpo-rebook-'));
process.env.PG_DATA_DIR = path.join(dir, 'pg');
delete process.env.DATABASE_URL;
process.env.SEED_DEMO_CATALOG = 'false';

const { getDb } = await import('../server/db.js');
const { createRebookSuggestions, isRebookSeason, daysToAnniversary } = await import('../server/smart.js');

let n = 0;
let fails = 0;
const ok = (c: boolean, m: string) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

ok(daysToAnniversary('2025-07-01', '2026-06-01') === 30, 'days to anniversary');
ok(daysToAnniversary('2025-02-28', '2026-03-01') === 364, 'anniversary already passed this year rolls to next year');
ok(isRebookSeason('2025-07-01', '2026-06-01'), '30 days before the anniversary of a trip a year ago: in season');
ok(!isRebookSeason('2025-07-01', '2026-06-25'), 'less than 2 weeks before: too late to plan, not in season');
ok(!isRebookSeason('2026-04-01', '2026-03-10'), 'a trip less than ~10 months old is never in season');
ok(!isRebookSeason('not-a-date', '2026-06-01'), 'bad dates are ignored');

const db = await getDb();
const today = '2026-06-01';
await db.query(`INSERT INTO providers (id, category, name, verified, verification_status, data) VALUES (901, 'safari', 'Rebook Safaris', TRUE, 'verified', '{}'), (902, 'safari', 'Hidden Safaris', TRUE, 'verified', '{"hidden": true}')`);
const booking = (id: number, pid: number, user: string, date: string, status = 'Completed') =>
  db.query('INSERT INTO bookings (id, provider_id, tourist_user_id, status, data) VALUES ($1, $2, $3, $4, $5)', [
    id, pid, user, status, JSON.stringify({ id, date, touristName: 'Asha', listingTitle: 'Serengeti', touristContact: '+255754000111' })
  ]);
await booking(9001, 901, 'u-in-season', '2025-07-01');
await booking(9002, 901, 'u-opted-out', '2025-07-02');
await booking(9003, 901, 'u-cancelled', '2025-07-03', 'Cancelled');
await booking(9004, 902, 'u-hidden-op', '2025-07-04');
await booking(9005, 901, 'u-out-of-season', '2025-12-01');
await db.query(`INSERT INTO user_prefs (user_id, offers_off, updated_at) VALUES ('u-opted-out', TRUE, $1)`, [new Date().toISOString()]);

let added = await createRebookSuggestions(undefined, today);
ok(added.get(901) === 1 && !added.has(902), `only the in-season, opted-in trip of a visible operator is picked (got ${JSON.stringify([...added])})`);
const rows = (await db.query<any>('SELECT booking_id, status, year FROM rebook_suggestions')).rows;
ok(rows.length === 1 && Number(rows[0].booking_id) === 9001 && rows[0].status === 'open' && Number(rows[0].year) === 2026, 'one open suggestion for this year');
added = await createRebookSuggestions(undefined, today);
ok(added.size === 0, 'running again the same year adds nothing');
added = await createRebookSuggestions(901, '2027-06-01');
ok(added.get(901) === 1, 'next year the same trip comes round again');

console.log(`${n - fails}/${n} rebook checks passed`);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
