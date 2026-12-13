// Two-step secrets at rest and payout callbacks, against a real (embedded) Postgres.
// Run: npx tsx scripts/secrets-test.ts
import fs from 'fs';
import os from 'os';
import path from 'path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tanexpo-secrets-'));
process.env.PG_DATA_DIR = path.join(dir, 'pg');
delete process.env.DATABASE_URL;
delete process.env.TOTP_ENCRYPTION_KEY;
process.env.BACKUP_ENCRYPTION_KEY = 'test-backup-key-0123456789';
process.env.SEED_DEMO_CATALOG = 'false';

const { getDb } = await import('../server/db.js');
const { checkTotp, newTotpSecret, openTotpSecret, sealTotpSecret, totpAt, totpEncryptionOn } = await import('../server/totp.js');
const { applyGatewayEvent } = await import('../server/payments/service.js');

let n = 0;
let fails = 0;
const ok = (c: unknown, m: string) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const db = await getDb();
const now = Date.now();
const codeNow = (secret: string) => totpAt(secret, Math.floor(now / 30000));

// ---------- Two-step secrets ----------
ok(totpEncryptionOn(), 'a backup key turns on secret encryption');
const secret = newTotpSecret();
const sealed = sealTotpSecret(secret);
ok(sealed.startsWith('enc1:') && !sealed.includes(secret), 'stored secret is encrypted, not readable');
ok(openTotpSecret(sealed) === secret, 'the server can read it back');
ok(sealTotpSecret(secret) !== sealed, 'each sealing uses a fresh nonce');
const parts = sealed.split(':');
const flipped = [...parts.slice(0, 3), Buffer.from('X' + Buffer.from(parts[3], 'base64').toString('latin1').slice(1), 'latin1').toString('base64')].join(':');
ok(openTotpSecret(flipped) === null, 'a changed stored secret is rejected, not misread');

await db.query(`INSERT INTO users (id, name, role, created_at, totp_secret, totp_enabled) VALUES ('u-enc', 'Enc', 'provider', $1, $2, TRUE)`, [new Date().toISOString(), sealed]);
const code = codeNow(secret);
ok(await checkTotp('u-enc', sealed, code, now), 'a code from the encrypted secret is accepted');
ok(!(await checkTotp('u-enc', sealed, code, now)), 'the same code is refused the second time');
const step = (await db.query<any>(`SELECT totp_last_step FROM users WHERE id = 'u-enc'`)).rows[0].totp_last_step;
ok(Number(step) === Math.floor(now / 30000), 'the used code is recorded in the database (survives a restart)');
const r = await Promise.all([1, 2, 3].map(() => checkTotp('u-enc', sealed, codeNow(secret), now + 30000)));
ok(r.filter(Boolean).length <= 1, 'parallel tries with the next code: at most one accepted');

// Old unencrypted secret: still works, and is encrypted after its first use.
const legacy = newTotpSecret();
await db.query(`INSERT INTO users (id, name, role, created_at, totp_secret, totp_enabled) VALUES ('u-old', 'Old', 'provider', $1, $2, TRUE)`, [new Date().toISOString(), legacy]);
ok(await checkTotp('u-old', legacy, codeNow(legacy), now), 'an older unencrypted secret still works');
const after = (await db.query<any>(`SELECT totp_secret FROM users WHERE id = 'u-old'`)).rows[0].totp_secret;
ok(String(after).startsWith('enc1:') && openTotpSecret(after) === legacy, '...and is encrypted after that');

process.env.BACKUP_ENCRYPTION_KEY = 'a-different-key-9876543210';
ok(openTotpSecret(sealed) === null, 'with the wrong key the secret cannot be read');
ok(!(await checkTotp('u-enc', sealed, codeNow(secret), now + 60000)), 'and no code is accepted (fails closed)');
process.env.BACKUP_ENCRYPTION_KEY = 'test-backup-key-0123456789';

// ---------- Payout callbacks ----------
const at = new Date().toISOString();
await db.query(
  `INSERT INTO payment_intents (id, booking_id, provider_id, payer_user_id, idempotency_key, gateway, rail, msisdn, amount_tzs, fee_tzs, operator_tzs, status, created_at, updated_at)
   VALUES ('pi-1', 1, 7, 'u-t', 'k1', 'azampay', 'M-Pesa', '+255754000001', 100000, 12000, 88000, 'succeeded', $1, $1)`,
  [at]
);
await db.query(
  `INSERT INTO payouts (id, payment_intent_id, booking_id, provider_id, amount_tzs, status, created_at, updated_at)
   VALUES ('po-1', 'pi-1', 1, 7, 88000, 'manual', $1, $1)`,
  [at]
);
const payout = (eventKey: string, gatewayRef = 'REF-1', outcome: 'sent' | 'failed' = 'sent') =>
  ({ kind: 'payout' as const, eventKey, payoutId: 'po-1', outcome, gatewayRef });
const status = async () => (await db.query<any>(`SELECT status FROM payouts WHERE id = 'po-1'`)).rows[0].status;

ok((await applyGatewayEvent('mock', payout('e1'), {})) === 'unknown_reference', 'another payment company cannot report on this payout');
ok((await applyGatewayEvent('azampay', payout('e2'), {})) === 'ignored' && (await status()) === 'manual', 'a payout never handed over cannot be marked sent');
await db.query(`UPDATE payouts SET status = 'awaiting_confirmation', gateway_ref = 'REF-1' WHERE id = 'po-1'`);
ok((await applyGatewayEvent('azampay', payout('e3', 'REF-OTHER'), {})) === 'ignored', 'a report with the wrong reference changes nothing');
ok((await applyGatewayEvent('azampay', payout('e4', 'REF-1'), {})) === 'processed' && (await status()) === 'sent', 'the right company and reference confirm it');
ok((await applyGatewayEvent('azampay', payout('e5', 'REF-1', 'failed'), {})) === 'ignored' && (await status()) === 'sent', 'a late "failed" cannot undo a sent payout');
ok((await applyGatewayEvent('azampay', payout('e4', 'REF-1'), {})) === 'duplicate', 'a repeated callback is ignored');
const journals = (await db.query<any>(`SELECT COUNT(DISTINCT journal_id)::int AS n FROM ledger_entries WHERE journal_id = 'payout:po-1'`)).rows[0].n;
ok(journals === 1, 'the payout is booked in the ledger exactly once');

console.log(`${n - fails}/${n} secrets and payout-callback checks passed`);
process.exit(fails ? 1 : 0);
