// Demo catalog seeding (server/db.ts): with SEED_DEMO_CATALOG=true the invented demo operators are
// added to a brand-new database only. Once the database is in use, removing every operator must not
// bring them back on the next start (the live site was cleared of test operators on 2026-12-13).
// Run: npx tsx scripts/seed-test.ts
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [, , mode, dir, step] = process.argv;

if (mode === 'child') {
  // One server start against the data dir, then report what is in it.
  const { getDb } = await import('../server/db.js');
  const db = await getDb();
  if (step === 'clear') {
    for (const t of ['reviews', 'listings', 'leads', 'bookings', 'transactions', 'saved_providers', 'providers']) {
      await db.query(`DELETE FROM ${t}`);
    }
  }
  const count = async (t: string) => Number((await db.query<any>(`SELECT COUNT(*) AS c FROM ${t}`)).rows[0].c);
  console.log(JSON.stringify({ providers: await count('providers'), listings: await count('listings'), reviews: await count('reviews') }));
  await db.close();
  process.exit(0);
}

let passed = 0;
const ok = (cond: unknown, name: string) => {
  if (!cond) {
    console.error('FAIL:', name);
    process.exit(1);
  }
  passed++;
};

const self = path.resolve(process.argv[1]);
const run = (dataDir: string, s: string) => {
  const out = execFileSync(process.execPath, ['--import', 'tsx', self, 'child', dataDir, s], {
    env: { ...process.env, NODE_ENV: 'production', SEED_DEMO_CATALOG: 'true', PG_DATA_DIR: dataDir, DATABASE_URL: '' },
    encoding: 'utf8'
  });
  return JSON.parse(out.trim().split('\n').pop()!);
};

const dataDir = mkdtempSync(path.join(tmpdir(), 'tanexpo-seed-'));
try {
  const first = run(dataDir, 'none');
  ok(first.providers > 0 && first.listings > 0, 'a brand-new database gets the demo catalog');
  const cleared = run(dataDir, 'clear');
  ok(cleared.providers === 0 && cleared.listings === 0 && cleared.reviews === 0, 'every operator removed');
  const restarted = run(dataDir, 'none');
  ok(restarted.providers === 0, 'a restart does not bring the demo operators back');
  ok(restarted.listings === 0 && restarted.reviews === 0, 'nor orphan demo packages or reviews');

} finally {
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(`${passed}/${passed} seed checks passed`);
process.exit(0);
