// Real-WhatsApp path, end to end, with a stand-in for Meta's Graph API.
//
// Starts a production server with WHATSAPP_ENABLED=true whose Graph calls go to a small fake
// Meta server in this script, and drives it with HMAC-signed webhook posts exactly as Meta does.
// Checks: linking by message (LINK code from the operator's own phone), the outgoing payloads,
// Meta error codes explained in plain words, delivery statuses, non-text messages, the admin
// WhatsApp check and template submission.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ADMIN_EMAIL = process.env.ADMIN_SEED_EMAIL || 'admin@tanexpo.tz';
const ADMIN_PASSWORD = process.env.ADMIN_SEED_PASSWORD || 'AdminStrongPassword123!';
const APP_SECRET = 'live-test-app-secret-987654';
const TOKEN = 'EAAG-test-system-user-token';
const PNID = '1098765432100';
const WABA = '2233445566778';
const PUBLIC_NUMBER = '+255 699 000 111';
const BAD_RECIPIENT = '255700999888'; // the fake Meta answers 131030 for this one

let passCount = 0;
const pass = (label) => {
  passCount += 1;
  console.log(`PASS [${label}]`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

// --- Fake Meta Graph API ---
const sent = []; // { path, auth, body }
const createdTemplates = [];
let outCounter = 0;
const graph = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const body = raw ? JSON.parse(raw) : null;
    const reply = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return reply(401, { error: { code: 190, message: 'bad token' } });
    if (req.method === 'POST' && url.pathname === `/v25.0/${PNID}/messages`) {
      sent.push({ body });
      if (body.to === BAD_RECIPIENT) return reply(400, { error: { code: 131030, message: 'Recipient phone number not in allowed list' } });
      return reply(200, { messaging_product: 'whatsapp', messages: [{ id: `wamid.out.${++outCounter}` }] });
    }
    if (req.method === 'GET' && url.pathname === `/v25.0/${PNID}`) {
      return reply(200, { display_phone_number: '+255 699 000 111', verified_name: 'TANEXPO', quality_rating: 'GREEN', name_status: 'APPROVED', id: PNID });
    }
    if (req.method === 'GET' && url.pathname === `/v25.0/${WABA}/message_templates`) {
      return reply(200, {
        data: [
          { name: 'tanexpo_new_lead', language: 'en', status: 'APPROVED', category: 'UTILITY' },
          { name: 'tanexpo_reminder', language: 'en', status: 'REJECTED', category: 'UTILITY', rejected_reason: 'INVALID_FORMAT' },
          ...createdTemplates.map((t) => ({ name: t.name, language: t.language, status: 'PENDING' }))
        ]
      });
    }
    if (req.method === 'POST' && url.pathname === `/v25.0/${WABA}/message_templates`) {
      createdTemplates.push(body);
      return reply(200, { id: String(createdTemplates.length), status: 'PENDING', category: body.category });
    }
    reply(404, { error: { code: 100, message: `no route ${req.method} ${url.pathname}` } });
  });
});
await new Promise((r) => graph.listen(0, '127.0.0.1', r));
const graphPort = graph.address().port;

// --- TANEXPO server with WhatsApp switched on ---
const port = 3600 + Math.floor(Math.random() * 300);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tanexpo-walive-'));
const logs = [];
const child = spawn(process.execPath, ['dist/server.cjs'], {
  env: {
    ...process.env,
    DATABASE_URL: process.env.SUITE_DATABASE_URL || '',
    NODE_ENV: 'production',
    PORT: String(port),
    PG_DATA_DIR: path.join(tmpDir, 'pg'),
    ADMIN_SEED_EMAIL: ADMIN_EMAIL,
    ADMIN_SEED_PASSWORD: ADMIN_PASSWORD,
    WHATSAPP_ENABLED: 'true',
    ALLOW_WHATSAPP_SIMULATOR: 'false',
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: 'live-verify',
    WHATSAPP_PHONE_NUMBER_ID: PNID,
    WHATSAPP_ACCESS_TOKEN: TOKEN,
    WHATSAPP_BUSINESS_ACCOUNT_ID: WABA,
    WHATSAPP_PUBLIC_NUMBER: PUBLIC_NUMBER,
    WHATSAPP_GRAPH_URL: `http://127.0.0.1:${graphPort}`,
    WHATSAPP_GRAPH_VERSION: '',
    WHATSAPP_QUIET_HOURS: 'off',
    APP_URL: 'https://example.test',
    GEMINI_API_KEY: ''
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
child.stdout.on('data', (d) => logs.push(String(d)));
child.stderr.on('data', (d) => logs.push(String(d)));
const base = `http://127.0.0.1:${port}/api`;

async function req(method, route, token = '', body) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

let wamidN = 0;
async function hook(value) {
  const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'messages', value }] }] });
  const sig = `sha256=${crypto.createHmac('sha256', APP_SECRET).update(payload).digest('hex')}`;
  const r = await fetch(`${base}/whatsapp/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: payload });
  assert.equal(r.status, 200);
}
const textFrom = (from, body, extra = {}) =>
  hook({ messaging_product: 'whatsapp', metadata: { phone_number_id: PNID }, messages: [{ id: `wamid.in.${++wamidN}`, from: from.replace('+', ''), type: 'text', text: { body }, ...extra }] });
const sentTo = (num) => sent.filter((s) => s.body.to === num.replace('+', ''));

async function operator(tag) {
  const r = await req('POST', '/auth/register', '', {
    name: `Op ${tag}`,
    email: `walive_${tag}_${Date.now()}@example.com`,
    password: 'ProviderPass#2026',
    role: 'provider',
    providerProfile: { businessName: `Live ${tag} Safaris`, primaryCategory: 'safari', location: 'Arusha' }
  });
  assert.equal(r.status, 201, r.text);
  const l = await req('POST', '/listings', r.json.token, { title: '3-Day Serengeti Safari', priceTZS: 2400000, duration: '3 Days', category: 'safari', description: 'x', inclusions: ['4x4'] });
  assert.equal(l.status, 201, l.text);
  return { token: r.json.token, listingId: l.json.listing.id };
}

try {
  await until(async () => {
    if (child.exitCode !== null) throw new Error(`server exited:\n${logs.join('')}`);
    try {
      return (await fetch(`${base}/health`)).ok;
    } catch {
      return false;
    }
  }, 'server start', 20000);

  const s = String(Date.now()).slice(-6);
  const phoneA = `+255744${s}`;
  const phoneB = `+255745${s}`;
  const A = await operator('a');
  const B = await operator('b');

  // --- Linking by message ---
  const st = await req('GET', '/whatsapp/status', A.token);
  assert.equal(st.json.linkByMessage, true);
  assert.equal(st.json.businessNumber, '+255699000111');
  assert.equal(st.json.linked, false);
  pass('Status offers linking by message and shows the TANEXPO number');

  const t = await req('POST', '/auth/register', '', { name: 'Tia Traveler', email: `walive_t_${s}@example.com`, password: 'TouristPass#2026', role: 'tourist' });
  assert.equal((await req('POST', '/whatsapp/link/start', t.json.token)).status, 403);
  pass('Travelers cannot start WhatsApp linking (403)');

  const start = await req('POST', '/whatsapp/link/start', A.token);
  assert.equal(start.status, 200, start.text);
  assert.match(start.json.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(start.json.waLink, `https://wa.me/255699000111?text=${encodeURIComponent(`LINK ${start.json.code}`)}`);
  pass('Operator gets a one-time code and a wa.me link that fills in "LINK <code>"');

  await textFrom(phoneA, 'LINK ZZZZ-ZZZZ');
  await until(() => sentTo(phoneA).some((m) => m.body.text?.body.includes('not valid')), 'invalid-code reply');
  assert.equal((await req('GET', '/whatsapp/status', A.token)).json.linked, false);
  pass('A wrong code links nothing and gets a plain reply');

  await textFrom(phoneA, `link ${start.json.code.replace('-', '').toLowerCase()}`);
  const welcome = await until(() => sentTo(phoneA).find((m) => m.body.text?.body.includes('Karibu TANEXPO')), 'welcome');
  assert.equal(welcome.body.type, 'text', 'Inside the 24h window replies are free text, not templates');
  const stA = await req('GET', '/whatsapp/status', A.token);
  assert.equal(stA.json.linked, true);
  assert.match(stA.json.maskedNumber, /\*/);
  pass('Sending the code from WhatsApp links that exact number (lowercase, no dash also works) and replies with free text');

  await textFrom(phoneB, `LINK ${start.json.code}`);
  await until(() => sentTo(phoneB).some((m) => m.body.text?.body.includes('not valid')), 'reuse refused');
  pass('A used code cannot be used again from another phone');

  const startB = await req('POST', '/whatsapp/link/start', B.token);
  await textFrom(phoneA, `LINK ${startB.json.code}`);
  await until(() => sentTo(phoneA).some((m) => m.body.text?.body.includes('already connected')), 'conflict reply');
  assert.equal((await req('GET', '/whatsapp/status', B.token)).json.linked, false);
  pass('A number already linked to one business cannot be taken by another');

  // --- Alert on a real request goes out through the Graph API ---
  const date = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const lead = await req('POST', '/leads', t.json.token, { listingId: A.listingId, touristName: 'Tia Traveler', touristContact: 'tia@example.com', date, groupSize: 2, message: 'Space?' });
  assert.equal(lead.status, 201, lead.text);
  const alert = await until(() => sentTo(phoneA).find((m) => m.body.text?.body.includes(`#${lead.json.lead.id}`)), 'lead alert');
  assert.equal(alert.body.messaging_product, 'whatsapp');
  pass('A traveler request reaches the operator through the Graph API (v25.0, Bearer token)');

  await textFrom(phoneA, 'LEADS');
  await until(() => sentTo(phoneA).some((m) => m.body.text?.body.includes(`#${lead.json.lead.id}`) && m !== alert), 'LEADS reply');
  pass('Operator commands from WhatsApp are answered');

  // --- Non-text message ---
  await hook({ messages: [{ id: `wamid.in.${++wamidN}`, from: phoneA.replace('+', ''), type: 'audio', audio: { id: 'a1' } }] });
  await until(() => sentTo(phoneA).some((m) => m.body.text?.body.includes('only read text')), 'voice-note hint');
  pass('A voice note from an operator gets a short "text only" hint');

  // --- Delivery statuses ---
  const alertWamid = `wamid.out.${sent.indexOf(alert) + 1}`;
  await hook({ statuses: [{ id: alertWamid, status: 'delivered', recipient_id: phoneA.replace('+', '') }] });
  await hook({ statuses: [{ id: alertWamid, status: 'read', recipient_id: phoneA.replace('+', '') }] });
  await hook({ statuses: [{ id: alertWamid, status: 'delivered', recipient_id: phoneA.replace('+', '') }] });
  const adminLogin = await req('POST', '/auth/login', '', { emailOrPhone: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  const admin = adminLogin.json.token;
  assert.ok(admin, adminLogin.text);
  await until(async () => (await req('GET', '/whatsapp/admin/check', admin)).json.sendsLast7Days.some((x) => x.status === 'read'), 'read status');
  await sleep(400);
  const afterRead = (await req('GET', '/whatsapp/admin/check', admin)).json.sendsLast7Days;
  assert.ok(!afterRead.some((x) => x.status === 'delivered'), 'A late "delivered" must not overwrite "read"');
  pass('Delivery reports are recorded (sent -> delivered -> read, never back)');

  // --- Meta errors in plain words ---
  await textFrom('+' + BAD_RECIPIENT, 'Hello there');
  await until(() => sentTo('+' + BAD_RECIPIENT).length > 0, 'signpost attempt');
  const check = await until(async () => {
    const c = await req('GET', '/whatsapp/admin/check', admin);
    return c.json.sendsLast7Days.find((x) => x.status === 'failed_meta_131030') ? c : null;
  }, 'failed status');
  assert.match(check.json.sendsLast7Days.find((x) => x.status === 'failed_meta_131030').meaning, /allowed list/);
  await hook({ statuses: [{ id: 'wamid.out.1', status: 'failed', errors: [{ code: 131026, title: 'Message undeliverable' }] }] });
  const desk = await until(async () => {
    const d = await req('GET', '/admin/desk', admin);
    return (d.json?.errors || []).some((e) => /not on WhatsApp/.test(e.message)) ? d : null;
  }, 'desk error');
  assert.ok(desk.json.errors.some((e) => /allowed list/.test(e.message)));
  assert.ok(!JSON.stringify(desk.json.errors).includes(BAD_RECIPIENT), 'No full phone numbers in the error log');
  pass('Meta error codes are saved and shown on the Money desk in plain words, without phone numbers');

  // --- Admin check + templates ---
  assert.equal((await req('GET', '/whatsapp/admin/check', A.token)).status, 403);
  const c = check.json;
  assert.equal(c.config.enabled, true);
  assert.equal(c.config.graphVersion, 'v25.0');
  assert.equal(c.config.webhookUrl, 'https://example.test/api/whatsapp/webhook');
  assert.equal(c.phone.ok, true);
  assert.equal(c.phone.quality, 'GREEN');
  assert.equal(c.linkedOperators, 1);
  assert.ok(c.lastInboundAt);
  const items = c.templates.items;
  assert.equal(items.length, 6);
  assert.equal(items.find((i) => i.name === 'tanexpo_new_lead' && i.lang === 'en').status, 'APPROVED');
  assert.equal(items.find((i) => i.name === 'tanexpo_reminder' && i.lang === 'en').reason, 'INVALID_FORMAT');
  assert.equal(items.filter((i) => i.status === 'MISSING').length, 4);
  pass('Admin WhatsApp check shows settings, the number, template approval and webhook arrivals (admins only)');

  const sub = await req('POST', '/whatsapp/admin/templates', admin);
  assert.equal(sub.status, 200, sub.text);
  assert.equal(createdTemplates.length, 4, 'Only missing templates are submitted');
  const nl = createdTemplates.find((x) => x.name === 'tanexpo_new_lead' && x.language === 'sw');
  assert.equal(nl.category, 'UTILITY');
  const bodyText = nl.components[0].text;
  const vars = [...bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  assert.deepEqual(vars, [1, 2, 3, 4, 5, 6], 'Variables used once each, in order');
  assert.equal(nl.components[0].example.body_text[0].length, 6);
  for (const tpl of createdTemplates) {
    const text = tpl.components[0].text;
    assert.ok(!/^\s*\{\{/.test(text) && !/\}\}\s*$/.test(text), `${tpl.name}: no variable at start or end`);
  }
  pass('Missing templates are submitted to Meta with examples, variables in order, none at the start or end');

  console.log(`\nAll ${passCount} live-WhatsApp checks passed.`);
} catch (err) {
  console.error(err);
  console.error(logs.join('').slice(-3000));
  process.exitCode = 1;
} finally {
  child.kill();
  graph.close();
}
