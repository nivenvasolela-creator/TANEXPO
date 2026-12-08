// Security hardening checks: unique ids under concurrency, per-action rate limits, the API-wide
// limit, and admin password rotation from ADMIN_SEED_PASSWORD.
// Runs against the server npm test starts (BASE_URL); the rotation check starts its own servers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3099/api';
let passCount = 0;
const pass = (label) => { passCount += 1; console.log(`PASS [${label}]`); };
const ts = Date.now();

async function req(method, route, token, body, headers = {}, base = BASE_URL) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = null; }
  return { status: res.status, data, text, headers: res.headers };
}

async function main() {
  console.log(`=== TANEXPO hardening checks against ${BASE_URL} ===`);

  // 1. Unique ids under concurrency (was SELECT MAX(id)+1, which collided).
  const provs = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      req('POST', '/auth/register', '', {
        name: `Concurrent Op ${i}`,
        email: `conc_op_${i}_${ts}@example.com`,
        password: 'ProviderPass#2026',
        role: 'provider',
        providerProfile: { businessName: `Concurrent Safaris ${i}`, primaryCategory: 'safari', location: 'Arusha' }
      }, { 'X-Forwarded-For': `10.9.0.${i + 1}` })
    )
  );
  provs.forEach((r, i) => assert.equal(r.status, 201, `operator ${i}: ${r.text}`));
  const providerIds = provs.map((r) => Number(r.data.user.providerProfile.providerId));
  assert.equal(new Set(providerIds).size, 10, `operator ids must be unique: ${providerIds}`);
  assert.ok(providerIds.every((id) => id >= 100), 'operator-registered providers start at 100');
  pass('10 simultaneous operator sign-ups all succeed with unique ids');

  const op = provs[0].data;
  const listing = await req('POST', '/listings', op.token, {
    title: 'Concurrency Safari', priceTZS: 1000000, duration: '2 Days', category: 'safari', description: 'x', inclusions: []
  });
  assert.equal(listing.status, 201, listing.text);
  const listingId = listing.data.listing.id;

  const tourist = await req('POST', '/auth/register', '', {
    name: 'Busy Traveler', email: `busy_${ts}@example.com`, password: 'TouristPass#2026', role: 'tourist'
  }, { 'X-Forwarded-For': '10.9.1.1' });
  assert.equal(tourist.status, 201, tourist.text);
  const tToken = tourist.data.token;
  const leadBody = (i) => ({ listingId, touristName: 'Busy Traveler', touristContact: 'busy@example.com', date: '2027-05-01', groupSize: 2, message: `req ${i}` });

  const leads = await Promise.all(Array.from({ length: 25 }, (_, i) => req('POST', '/leads', tToken, leadBody(i))));
  leads.forEach((r, i) => assert.equal(r.status, 201, `lead ${i}: ${r.text}`));
  const leadIds = leads.map((r) => r.data.lead.id);
  assert.equal(new Set(leadIds).size, 25, `lead ids must be unique: ${leadIds}`);
  pass('25 simultaneous quote requests all succeed with unique ids');

  // 2. Quote-request spam limit: 30 per user per hour.
  for (let i = 25; i < 30; i++) {
    const r = await req('POST', '/leads', tToken, leadBody(i));
    assert.equal(r.status, 201, `lead ${i}: ${r.text}`);
  }
  const spam = await req('POST', '/leads', tToken, leadBody(31));
  assert.equal(spam.status, 429, `31st quote request in an hour should be 429, got ${spam.status}`);
  pass('The 31st quote request from one account in an hour is blocked (429)');

  // 3. Password guessing through account deletion: 5 tries per 15 minutes.
  const victim = await req('POST', '/auth/register', '', {
    name: 'Delete Guard', email: `delguard_${ts}@example.com`, password: 'RealPassword#2026', role: 'tourist'
  }, { 'X-Forwarded-For': '10.9.2.1' });
  assert.equal(victim.status, 201);
  for (let i = 0; i < 5; i++) {
    const r = await req('DELETE', '/auth/account', victim.data.token, { password: `Guess#${i}` });
    assert.notEqual(r.status, 200, 'wrong password must not delete the account');
    assert.notEqual(r.status, 429, `attempt ${i + 1} should not be rate-limited yet`);
  }
  const sixth = await req('DELETE', '/auth/account', victim.data.token, { password: 'RealPassword#2026' });
  assert.equal(sixth.status, 429, `6th password attempt should be 429, got ${sixth.status}`);
  pass('Password guessing via account deletion stops after 5 tries (429)');

  // 4. API-wide limit per connection, with standard RateLimit headers; webhook excluded.
  const first = await req('GET', '/config', '', undefined, { 'X-Forwarded-For': '10.9.3.1' });
  assert.equal(first.status, 200);
  const limitHeader = first.headers.get('ratelimit-limit') || first.headers.get('ratelimit-policy') || first.headers.get('ratelimit');
  assert.ok(limitHeader, 'API responses carry RateLimit headers');
  const limit = Number(first.headers.get('ratelimit-limit')) || 600;
  let blocked = null;
  for (let i = 0; i < limit + 5 && !blocked; i += 25) {
    const batch = await Promise.all(
      Array.from({ length: 25 }, () => req('GET', '/config', '', undefined, { 'X-Forwarded-For': '10.9.3.1' }))
    );
    blocked = batch.find((r) => r.status === 429) || null;
  }
  assert.ok(blocked, `a flood above ${limit} requests a minute from one connection gets 429`);
  const other = await req('GET', '/config', '', undefined, { 'X-Forwarded-For': '10.9.3.2' });
  assert.equal(other.status, 200, 'other connections are unaffected');
  const hook = await req('GET', '/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1', '', undefined, { 'X-Forwarded-For': '10.9.3.1' });
  assert.notEqual(hook.status, 429, 'the signed WhatsApp webhook is not caught by the API-wide limit');
  pass(`API-wide limit cuts off one connection above ${limit}/min; others and the webhook unaffected`);

  // 5. Admin password rotation from ADMIN_SEED_PASSWORD (own servers, embedded DB).
  await adminRotation();

  console.log(`=== ALL ${passCount} HARDENING CHECKS PASSED ===`);
}

async function startServer(port, dataDir, adminPassword) {
  const env = { ...process.env, NODE_ENV: 'production', PORT: String(port), PG_DATA_DIR: dataDir, ADMIN_SEED_EMAIL: 'rotate@tanexpo.tz', ADMIN_SEED_PASSWORD: adminPassword };
  delete env.DATABASE_URL;
  const child = spawn(process.execPath, ['dist/server.cjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok).catch(() => false)) return { child, log: () => log };
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error(`server did not start:\n${log}`);
}

async function adminRotation() {
  const port = Number(process.env.HARDEN_PORT || 3097);
  const base = `http://127.0.0.1:${port}/api`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tanexpo-rotate-'));
  const dataDir = path.join(dir, 'pg');
  try {
    let s = await startServer(port, dataDir, 'FirstAdminPass#2026');
    const login1 = await req('POST', '/auth/login', '', { emailOrPhone: 'rotate@tanexpo.tz', password: 'FirstAdminPass#2026' }, {}, base);
    assert.equal(login1.status, 200, login1.text);
    const oldToken = login1.data.token;
    s.child.kill();
    await new Promise((r) => s.child.on('exit', r));

    s = await startServer(port, dataDir, 'SecondAdminPass#2026');
    try {
      const oldPw = await req('POST', '/auth/login', '', { emailOrPhone: 'rotate@tanexpo.tz', password: 'FirstAdminPass#2026' }, {}, base);
      assert.equal(oldPw.status, 401, 'the old admin password stops working');
      const newPw = await req('POST', '/auth/login', '', { emailOrPhone: 'rotate@tanexpo.tz', password: 'SecondAdminPass#2026' }, {}, base);
      assert.equal(newPw.status, 200, 'the new admin password works');
      const oldSession = await req('GET', '/auth/me', oldToken, undefined, {}, base);
      assert.equal(oldSession.status, 401, 'sessions from before the rotation are signed out');
      assert.ok(s.log().includes('Admin password changed from ADMIN_SEED_PASSWORD'));
      assert.ok(!s.log().includes('SecondAdminPass') && !s.log().includes('FirstAdminPass'), 'passwords never logged');
    } finally {
      s.child.kill();
      await new Promise((r) => s.child.on('exit', r));
    }
    pass('Changing ADMIN_SEED_PASSWORD rotates the admin password and signs out old admin sessions');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('HARDENING TEST FAILED:', err?.message || err);
  process.exit(1);
});
