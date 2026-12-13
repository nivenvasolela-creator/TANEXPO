// Offline payments (operator records, admin approves, ledger stays balanced) and the recovery
// backup drill: encrypted full backup -> restore into a FRESH database -> a second server on the
// restored data -> logins, bookings, payments and the ledger all survived.
// Server: PAYMENTS_GATEWAY=mock MOCK_PAYMENTS_SECRET=... BACKUP_ENCRYPTION_KEY=...
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';

const B = process.env.BASE_URL || 'http://localhost:3099/api';
const MOCK_SECRET = process.env.MOCK_PAYMENTS_SECRET || 'test-mock-secret-for-payments-suite';
const ADMIN = { email: process.env.ADMIN_SEED_EMAIL || 'admin@tanexpo.tz', password: process.env.ADMIN_SEED_PASSWORD || 'AdminStrongPassword123!' };
let fails = 0;
let n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const mkCall = (base) => async (method, p, body, token, headers = {}) => {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = {};
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* binary */ }
  return { status: r.status, body: json, raw: buf };
};
const call = mkCall(B);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ts = Date.now();
const PASSWORD = 'Passw0rd#2026x';
const reg = async (role, extra = {}) => {
  const email = `${role}${ts}${Math.floor(Math.random() * 1e6)}@ex.com`;
  const r = await call('POST', '/auth/register', { name: role + ' R', email, password: PASSWORD, role, ...extra });
  if (!r.body.token) console.log('register failed', r.status, r.body);
  return { token: r.body.token, email };
};
const today = new Date().toISOString().slice(0, 10);

const admin = (await call('POST', '/auth/login', { emailOrPhone: ADMIN.email, password: ADMIN.password })).body.token;
ok(!!admin, 'admin signs in');
const P = await reg('provider', { providerProfile: { businessName: 'Cash Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const P2 = await reg('provider', { providerProfile: { businessName: 'Other Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const T = await reg('tourist');
const lst = (await call('POST', '/listings', { title: 'Cash Day Trip', priceTZS: 1000000, unit: 'per group', duration: '1 day', category: 'safari', description: 'Test package', inclusions: ['Guide'], exclusions: [], itinerary: [], active: true }, P.token)).body.listing;
const pid = lst.providerId;
const mkBooking = async (date) => {
  const lead = (await call('POST', '/leads', { providerId: pid, listingId: lst.id, groupSize: 2, date, touristName: 'Neema R', touristContact: '+255754000333' }, T.token)).body.lead;
  const b = await call('POST', '/bookings', { leadId: lead.id, paymentMethod: 'M-Pesa' }, T.token);
  if (!b.body.booking) console.log('booking failed', b.status, b.body);
  return b.body.booking;
};
const booking = await mkBooking('2027-07-01');
ok(booking?.amountTZS === 1000000 && booking?.commissionTZS === 150000, 'booking 1,000,000 with 150,000 fee');
const op = (body, token = P.token, id = booking.id) => call('POST', `/bookings/${id}/offline-payments`, body, token);
const good = { amountTZS: 300000, method: 'bank', reference: 'CRDB-778812', paidOn: today, note: 'Deposit by bank' };

// --- Who may record, and what is accepted ---------------------------------------------------
let r = await op(good, T.token);
ok(r.status === 403, 'traveler cannot record an offline payment ' + r.status);
r = await op(good, P2.token);
ok(r.status === 404, "another operator cannot record on someone else's booking " + r.status);
r = await op({ ...good, amountTZS: 0 });
ok(r.status === 400, 'zero amount refused');
r = await op({ ...good, amountTZS: 1234.5 });
ok(r.status === 400, 'fractional shillings refused');
r = await op({ ...good, method: 'bitcoin' });
ok(r.status === 400, 'unknown method refused');
r = await op({ ...good, reference: '' });
ok(r.status === 400, 'bank payment needs a reference');
r = await op({ ...good, paidOn: '2099-01-01' });
ok(r.status === 400, 'future date refused');
r = await op({ ...good, paidOn: '2026-02-31' });
ok(r.status === 400, '31 February refused');
r = await op(good);
ok(r.status === 201 && r.body.offlinePayment?.status === 'submitted', 'operator records a 300,000 bank deposit ' + r.status);
const dep = r.body.offlinePayment;
r = await op({ ...good, reference: 'crdb-778812' });
ok(r.status === 409, 'same reference twice refused (any case) ' + r.status);
r = await op({ ...good, amountTZS: 800000, reference: 'CRDB-2' });
ok(r.status === 409 && /700,000/.test(r.body.error || ''), 'cannot record more than is unpaid (700,000 left after the waiting deposit): ' + r.body.error);

// Nothing moves until an admin approves
let mine = (await call('GET', '/providers/me/offline-payments', null, P.token)).body.offlinePayments || [];
ok(mine.length === 1 && mine[0].booking?.paidTZS === 0, 'operator sees it waiting; booking still unpaid');
r = await call('POST', `/admin/offline-payments/${dep.id}/approve`, {}, P.token);
ok(r.status === 403, 'operator cannot approve their own payment ' + r.status);
r = await call('POST', `/admin/offline-payments/${dep.id}/approve`, {}, T.token);
ok(r.status === 403, 'traveler cannot approve ' + r.status);
r = await call('GET', '/admin/offline-payments', null, P.token);
ok(r.status === 403, 'operator cannot list the admin queue');
r = await call('GET', '/admin/offline-payments', null, admin);
ok(r.status === 200 && r.body.offlinePayments.some((x) => x.id === dep.id && x.providerName === 'Cash Safaris'), 'admin sees it in the queue with the operator name');

r = await call('POST', `/admin/offline-payments/${dep.id}/approve`, { note: 'Seen on CRDB statement' }, admin);
ok(r.status === 200 && r.body.feeTZS === 45000 && r.body.fullyPaid === false, 'approval books 15% of the deposit (45,000) as TANEXPO fee: ' + JSON.stringify(r.body));
r = await call('POST', `/admin/offline-payments/${dep.id}/approve`, {}, admin);
ok(r.status === 409, 'approving twice refused');
r = await call('POST', `/offline-payments/${dep.id}/withdraw`, {}, P.token);
ok(r.status === 409, 'approved payment cannot be withdrawn');

let desk = (await call('GET', '/admin/desk', null, admin)).body;
ok(desk.ledger?.balanced === true, 'ledger balanced after approval');
ok((desk.operatorsOwingTZS || []).find((o) => o.providerId === pid)?.owesTZS === 45000, 'Money desk shows the operator owes the 45,000 fee');

// Balance in cash, no reference needed
r = await op({ amountTZS: 700000, method: 'cash', paidOn: today });
ok(r.status === 201, 'operator records the 700,000 cash balance');
r = await call('POST', `/admin/offline-payments/${r.body.offlinePayment.id}/approve`, {}, admin);
ok(r.status === 200 && r.body.feeTZS === 105000 && r.body.fullyPaid === true, 'balance takes the remaining fee exactly (105,000) and completes payment');
r = await op({ amountTZS: 1000, method: 'cash', paidOn: today });
ok(r.status === 409, 'nothing more can be recorded once fully paid');
mine = (await call('GET', '/providers/me/offline-payments', null, P.token)).body.offlinePayments || [];
ok(mine.every((x) => x.status === 'approved') && mine[0].booking?.paidTZS === 1000000, 'booking now shows 1,000,000 paid');
desk = (await call('GET', '/admin/desk', null, admin)).body;
ok(desk.ledger?.balanced === true && (desk.operatorsOwingTZS || []).find((o) => o.providerId === pid)?.owesTZS === 150000, 'operator owes exactly the 150,000 fee; ledger balanced');
const txs = (await call('GET', '/transactions', null, P.token)).body;
const txList = Array.isArray(txs) ? txs : txs.transactions || [];
ok(txList.filter((t) => t.bookingId === booking.id && t.offline).length === 2, 'two payment records appear in the operator financials');

// Reject and withdraw on another booking
const b2 = await mkBooking('2027-08-01');
r = await op({ ...good, reference: 'NMB-1' }, P.token, b2.id);
const rej = r.body.offlinePayment;
r = await call('POST', `/admin/offline-payments/${rej.id}/reject`, {}, admin);
ok(r.status === 400, 'reject needs a reason');
r = await call('POST', `/admin/offline-payments/${rej.id}/reject`, { note: 'Not on the statement' }, admin);
ok(r.status === 200, 'admin rejects with a reason');
r = await op({ ...good, reference: 'NMB-1' }, P.token, b2.id);
ok(r.status === 201, 'a rejected reference can be recorded again once corrected');
r = await call('POST', `/offline-payments/${r.body.offlinePayment.id}/withdraw`, {}, P2.token);
ok(r.status === 409, 'another operator cannot withdraw it');
r = await call('POST', `/offline-payments/${(await call('GET', '/providers/me/offline-payments', null, P.token)).body.offlinePayments.find((x) => x.status === 'submitted').id}/withdraw`, {}, P.token);
ok(r.status === 200, 'operator withdraws a waiting payment');

// One online (mock) payment too, so the backup carries intents, payouts and webhook events
const b3 = await mkBooking('2027-09-01');
r = await call('POST', '/payments/intents', { bookingId: b3.id, rail: 'M-Pesa', msisdn: '0754 123 456' }, T.token, { 'idempotency-key': crypto.randomBytes(8).toString('hex') });
const intent = r.body.intent;
const raw = JSON.stringify({ type: 'collection', eventId: 'rec-' + ts, intentId: intent?.id, status: 'success', amount: 1000000, reference: 'MP' + ts });
r = await fetch(B + '/payments/webhook/mock', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mock-signature': crypto.createHmac('sha256', MOCK_SECRET).update(raw).digest('hex') }, body: raw });
ok(r.status === 200, 'online mock payment completes');

// --- Recovery backup ------------------------------------------------------------------------
r = await call('POST', '/admin/backup/full', { password: PASSWORD }, P.token);
ok(r.status === 403, 'operator cannot download a recovery backup');
r = await call('POST', '/admin/backup/full', { password: 'wrong-password' }, admin);
ok(r.status === 401, 'recovery backup needs the admin password again');
r = await call('POST', '/admin/backup/full', { password: ADMIN.password }, admin);
ok(r.status === 200 && r.raw.subarray(0, 5).toString() === 'TXBK1', 'admin downloads an encrypted recovery backup');
ok(!r.raw.includes(Buffer.from('scrypt')) && !r.raw.includes(Buffer.from('Cash Safaris')), 'file is not readable without the key');
const before = (await call('GET', '/admin/desk', null, admin)).body;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-recovery-'));
const file = path.join(work, 'backup.txbk');
fs.writeFileSync(file, r.raw);
const restoreEnv = { ...process.env, NODE_ENV: 'production', ADMIN_SEED_EMAIL: ADMIN.email, ADMIN_SEED_PASSWORD: ADMIN.password };
delete restoreEnv.BASE_URL;
// Fresh target: a new Postgres database when the suite runs on Postgres, else a new embedded one.
if (process.env.SUITE_DATABASE_URL) {
  const u = new URL(process.env.SUITE_DATABASE_URL);
  const dbName = u.pathname.slice(1) + '_restored';
  const adminUrl = new URL(u); adminUrl.pathname = '/postgres';
  spawnSync('psql', [adminUrl.toString(), '-q', '-c', `DROP DATABASE IF EXISTS ${dbName}`, '-c', `CREATE DATABASE ${dbName}`]);
  u.pathname = '/' + dbName;
  restoreEnv.DATABASE_URL = u.toString();
} else {
  restoreEnv.DATABASE_URL = '';
  restoreEnv.PG_DATA_DIR = path.join(work, 'pg-restored');
}

let res = spawnSync('npx', ['tsx', 'scripts/restore-backup.ts', file, '--check'], { env: { ...restoreEnv, BACKUP_ENCRYPTION_KEY: 'a-completely-wrong-key-123' }, encoding: 'utf8' });
ok(res.status !== 0 && /Wrong BACKUP_ENCRYPTION_KEY/.test(res.stderr + res.stdout), 'wrong key cannot open the backup');
res = spawnSync('npx', ['tsx', 'scripts/restore-backup.ts', file], { env: restoreEnv, encoding: 'utf8' });
ok(res.status === 0 && /Ledger balanced: yes/.test(res.stdout), 'restore into a fresh database succeeds, counts match, ledger balanced');
if (res.status !== 0) console.log(res.stdout, res.stderr);
res = spawnSync('npx', ['tsx', 'scripts/restore-backup.ts', file], { env: restoreEnv, encoding: 'utf8' });
ok(res.status !== 0 && /not empty|already has user accounts/.test(res.stderr + res.stdout), 'restoring over a database with data is refused');

// A second server on the restored data
const port2 = Number(new URL(B).port) + 7;
const srv = spawn('node', ['dist/server.cjs'], { env: { ...restoreEnv, PORT: String(port2) }, stdio: 'ignore' });
const B2 = `http://127.0.0.1:${port2}/api`;
let up = false;
for (let i = 0; i < 60 && !up; i++) {
  try { up = (await fetch(B2 + '/health')).ok; } catch { /* not yet */ }
  if (!up) await sleep(500);
}
ok(up, 'server starts on the restored database');
const call2 = mkCall(B2);
try {
  const pLogin = await call2('POST', '/auth/login', { emailOrPhone: P.email, password: PASSWORD });
  ok(!!pLogin.body.token, 'operator signs in with the same password after restore');
  const old = await call2('GET', '/providers/me/offline-payments', null, P.token);
  ok(old.status === 401, 'old sign-in sessions are not carried over');
  const restored = (await call2('GET', '/providers/me/offline-payments', null, pLogin.body.token)).body.offlinePayments || [];
  ok(restored.length === mine.length + 2, `offline payments restored (${restored.length})`);
  const admin2 = (await call2('POST', '/auth/login', { emailOrPhone: ADMIN.email, password: ADMIN.password })).body.token;
  const after = (await call2('GET', '/admin/desk', null, admin2)).body;
  ok(after.ledger?.balanced === true && after.ledger?.commissionTZS === before.ledger?.commissionTZS, `ledger restored and balanced (fee income ${after.ledger?.commissionTZS})`);
  ok(JSON.stringify(after.operatorsOwingTZS) === JSON.stringify(before.operatorsOwingTZS), 'amounts operators owe are identical');
  ok(after.payouts.length === before.payouts.length, 'payouts restored');
  const cat = (await call2('GET', '/catalog')).body;
  ok((cat.listings || []).some((l) => l.id === lst.id), 'packages restored in the public catalog');
  const newLst = await call2('POST', '/listings', { title: 'After restore', priceTZS: 500000, unit: 'per group', duration: '1 day', category: 'safari', description: 'New', inclusions: [], exclusions: [], itinerary: [], active: true }, pLogin.body.token);
  ok(newLst.status === 201 && newLst.body.listing.id > lst.id, 'new records get fresh ids after restore (sequences synced)');
} finally {
  srv.kill();
}
fs.rmSync(work, { recursive: true, force: true });

console.log(fails ? `${fails} of ${n} checks FAILED` : `${n}/${n} recovery and offline-payment checks passed`);
process.exit(fails ? 1 : 0);
