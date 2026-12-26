// Quote follow-ups: the timing rules, then the real server with a quote back-dated in its database.
// Needs `npm run build` first (it starts dist/server.cjs).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tanexpo-follow-'));
process.env.PG_DATA_DIR = path.join(dir, 'pg');
delete process.env.DATABASE_URL;
process.env.SEED_DEMO_CATALOG = 'false';
const PORT = process.env.FOLLOWUP_TEST_PORT || '3127';
const B = `http://127.0.0.1:${PORT}/api`;

const { dueFollowUp } = await import('../src/utils/followUp.js');

let n = 0;
let fails = 0;
const ok = (c: boolean, m: string) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

const DAY = 86_400_000;
const now = Date.parse('2026-06-20T09:00:00Z');
const ago = (d: number) => new Date(now - d * DAY).toISOString();
const lead = (d: number, extra: any = {}) => ({ status: 'Negotiating', quote: { total: 1000, sentAt: ago(d), validUntil: '2026-06-30' }, ...extra });
ok(dueFollowUp(lead(1), now) === null, 'nothing on day 1');
ok(dueFollowUp(lead(2), now)?.step === 2 && dueFollowUp(lead(5), now)?.step === 5 && dueFollowUp(lead(10), now)?.step === 10, 'days 2, 5 and 10');
ok(dueFollowUp(lead(7), now)?.step === 5, 'a missed step is skipped, not queued');
ok(dueFollowUp(lead(31), now) === null, 'given up after 30 days');
ok(dueFollowUp(lead(3, { status: 'Booked' }), now) === null && dueFollowUp(lead(3, { status: 'Lost' }), now) === null, 'booked and closed requests are left alone');
ok(dueFollowUp(lead(3, { lastTouristMessageAt: ago(1) }), now) === null, 'the traveler wrote back: paused');
ok(dueFollowUp(lead(3, { lastTouristMessageAt: ago(4) }), now)?.step === 2, 'a message from before the quote does not count');
const l = lead(4);
ok(dueFollowUp({ ...l, followUp: { quoteSentAt: l.quote.sentAt, lastStep: 2, lastSentAt: ago(1) } }, now) === null, 'step already sent');
const l6 = lead(5);
ok(dueFollowUp({ ...l6, followUp: { quoteSentAt: l6.quote.sentAt, lastStep: 2, lastSentAt: ago(1) } }, now) === null, 'never two within 2 days');
ok(dueFollowUp({ ...l6, followUp: { quoteSentAt: l6.quote.sentAt, stopped: true } }, now) === null, 'stopped');
ok(dueFollowUp({ ...l6, followUp: { quoteSentAt: ago(9), stopped: true } }, now)?.step === 5, 'a new quote starts again');
ok(dueFollowUp({ ...lead(10), quote: { total: 1000, sentAt: ago(10), validUntil: '2026-06-01' } }, now)?.expired === true, 'an expired quote is marked');

let server: ChildProcess;
const start = async () => {
  server = spawn('node', ['dist/server.cjs'], { env: { ...process.env, NODE_ENV: 'production', PORT }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${B}/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not start');
};
const stop = () => new Promise<void>((r) => { server.once('exit', () => r()); server.kill(); });
const call = async (method: string, p: string, body?: unknown, token?: string): Promise<any> => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const reg = async (role: string, extra: object = {}) =>
  (await call('POST', '/auth/register', { name: role === 'tourist' ? 'Asha Traveler' : 'Op Follow', email: `f${role}${Math.floor(Math.random() * 1e9)}@ex.com`, password: 'Passw0rd#2026x', role, ...extra })).body;

await start();
try {
  const profile = { providerProfile: { businessName: 'Follow Safaris', primaryCategory: 'safari', location: 'Arusha' } };
  const op = await reg('provider', profile);
  const op2 = await reg('provider', profile);
  const tour = await reg('tourist');
  const listing = (await call('POST', '/listings', { title: 'Serengeti 3-Day Safari', priceTZS: 500000, unit: 'per person', duration: '3 days', category: 'safari', description: 'Big cats', inclusions: [], active: true }, op.token)).body.listing;
  const made = (await call('POST', '/leads', { listingId: listing.id, touristName: 'Asha Traveler', touristContact: '+255754000333', date: new Date(Date.now() + 40 * DAY).toISOString().slice(0, 10), groupSize: 2 }, tour.token)).body.lead;
  const id = made.id;
  await call('POST', `/leads/${id}/send-draft`, undefined, op.token);
  let r = await call('GET', `/leads/${id}/follow-up`, undefined, op.token);
  ok(r.status === 200 && r.body.followUp === null, 'a fresh quote has no follow-up');
  ok((await call('POST', `/leads/${id}/follow-up`, { action: 'sent' }, op.token)).status === 409, 'cannot record one that is not due');

  // Make the quote 3 days old.
  await stop();
  const { getDb } = await import('../server/db.js');
  const db = await getDb();
  await db.query(`UPDATE leads SET data = jsonb_set(data, '{quote,sentAt}', to_jsonb($1::text)) WHERE id = $2`, [new Date(Date.now() - 3 * DAY).toISOString(), id]);
  await (db as any).close?.();
  await start();

  r = await call('GET', `/leads/${id}/follow-up`, undefined, op.token);
  ok(r.body.followUp?.step === 2 && r.body.followUp.text.includes('/pay/') && r.body.followUp.whatsapp.startsWith('https://wa.me/255754000333?text='), 'day 2 message with the pay link, to the traveler');
  ok((await call('GET', `/leads/${id}/follow-up`, undefined, op2.token)).status === 403, "another operator cannot read it");
  ok((await call('POST', `/leads/${id}/follow-up`, { action: 'stop' }, op2.token)).status === 403, "or stop it");
  ok((await call('GET', `/leads/${id}/follow-up`, undefined, tour.token)).status === 403, 'travelers cannot');
  ok((await call('POST', `/leads/${id}/follow-up`, { action: 'x' }, op.token)).status === 400, 'unknown action refused');
  r = await call('GET', '/providers/me/next-actions', undefined, op.token);
  ok(r.body.actions.some((a: any) => a.kind === 'followup' && a.leadId === id), 'it shows in "Next for you"');
  r = await call('POST', `/leads/${id}/follow-up`, { action: 'sent' }, op.token);
  ok(r.status === 200 && r.body.followUp.lastStep === 2, 'sending is recorded');
  ok((await call('GET', `/leads/${id}/follow-up`, undefined, op.token)).body.followUp === null, 'and it goes quiet');
  r = await call('POST', `/leads/${id}/follow-up`, { action: 'stop' }, op.token);
  ok(r.status === 200 && r.body.followUp.stopped === true && r.body.followUp.lastStep === 2, 'reminders can be stopped');
} finally {
  await stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n - fails}/${n} follow-up checks passed`);
process.exit(fails ? 1 : 0);
