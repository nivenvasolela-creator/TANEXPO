import express, { Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from './db.js';
import { requireAuth, requireRole, verifyPassword, passwordCheckLimiter, codeCheckLimiter } from './auth.js';

/*
 * Two-step login with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy):
 * standard TOTP (RFC 6238: HMAC-SHA1, 30-second steps, 6 digits), built on node's crypto so no
 * new dependency. Offered to operators and admins, who control money (payout accounts, refunds).
 * A code is accepted once, within one step either side of now (phone clocks drift).
 */

const STEP_SECONDS = 30;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(s: string): Buffer {
  const clean = s.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totpAt(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32Decode(secretB32)).update(counter).digest();
  const offset = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, '0');
}

export function newTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/*
 * Secrets are stored encrypted (AES-256-GCM) as "enc1:<iv>:<tag>:<data>" with a key from
 * TOTP_ENCRYPTION_KEY, or else BACKUP_ENCRYPTION_KEY (16+ characters; a separate key is derived from
 * it). Without either, secrets are stored as before and Money desk > Security says so. Older
 * unencrypted secrets keep working and are encrypted the next time their code is accepted.
 */
function secretKey(): Buffer | null {
  const own = (process.env.TOTP_ENCRYPTION_KEY || '').trim();
  const backup = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  const base = own.length >= 16 ? own : backup.length >= 16 ? backup : '';
  if (!base) return null;
  return crypto.createHash('sha256').update(`tanexpo-totp-v1:${base}`).digest();
}

export function totpEncryptionOn(): boolean {
  return secretKey() !== null;
}

export function sealTotpSecret(secretB32: string): string {
  const key = secretKey();
  if (!key) return secretB32;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(secretB32, 'utf8'), c.final()]);
  return `enc1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

/** Plain secret from the stored value, or null if it cannot be read (key missing or changed). */
export function openTotpSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  if (!stored.startsWith('enc1:')) return stored;
  const key = secretKey();
  if (!key) return null;
  try {
    const [, iv, tag, data] = stored.split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Pure check: which 30-second step (now or one either side) this code belongs to, or null. */
export function matchTotpStep(secretB32: string, code: unknown, now = Date.now()): number | null {
  if (typeof code !== 'string') return null;
  const c = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const step = Math.floor(now / 1000 / STEP_SECONDS);
  for (const s of [step, step - 1, step + 1]) {
    if (crypto.timingSafeEqual(Buffer.from(totpAt(secretB32, s)), Buffer.from(c))) return s;
  }
  return null;
}

/**
 * Checks a 6-digit code for this person, once only: the step is recorded in the database in the
 * same statement that checks it was not used, so a code cannot be replayed, even in parallel or
 * after a restart. `stored` is the totp_secret column as read.
 */
export async function checkTotp(userId: string | number, stored: string | null | undefined, code: unknown, now = Date.now()): Promise<boolean> {
  const secret = openTotpSecret(stored);
  if (!secret) return false;
  const s = matchTotpStep(secret, code, now);
  if (s === null) return false;
  const db = await getDb();
  const r = await db.query<any>(
    'UPDATE users SET totp_last_step = $1 WHERE id = $2 AND COALESCE(totp_last_step, -1) < $1 RETURNING id',
    [s, userId]
  );
  if (!r.rows.length) return false;
  if (stored && !stored.startsWith('enc1:') && totpEncryptionOn()) {
    await db.query('UPDATE users SET totp_secret = $1 WHERE id = $2 AND totp_secret = $3', [sealTotpSecret(secret), userId, stored]);
  }
  return true;
}

/** For money-changing actions: if the user turned on two-step login, a fresh code is required. */
export async function requireTotpIfEnabled(userId: string | number, code: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = await getDb();
  const r = await db.query<any>('SELECT totp_secret, totp_enabled FROM users WHERE id = $1', [userId]);
  const u = r.rows[0];
  if (!u?.totp_enabled) return { ok: true };
  if (!code) return { ok: false, error: 'Enter the 6-digit code from your authenticator app' };
  return (await checkTotp(userId, u.totp_secret, code)) ? { ok: true } : { ok: false, error: 'That code is wrong or expired. Try the newest code.' };
}

export const twoFactorRouter = express.Router();
const allowed = [requireAuth, requireRole('provider', 'admin'), passwordCheckLimiter];

async function passwordOk(req: Request, res: Response): Promise<any | null> {
  const db = await getDb();
  const row = (await db.query<any>('SELECT id, email, phone, password_hash, totp_secret, totp_enabled FROM users WHERE id = $1', [req.authUser!.id])).rows[0];
  const pw = req.body?.password;
  if (!row || typeof pw !== 'string' || !(await verifyPassword(pw, row.password_hash)).valid) {
    res.status(401).json({ error: 'Wrong password' });
    return null;
  }
  return row;
}

twoFactorRouter.get('/auth/2fa', requireAuth, async (req: Request, res: Response) => {
  const db = await getDb();
  const r = await db.query<any>('SELECT totp_enabled FROM users WHERE id = $1', [req.authUser!.id]);
  res.json({ enabled: !!r.rows[0]?.totp_enabled });
});

/** Step 1: make a new secret (password required). It only takes effect once a code confirms it. */
twoFactorRouter.post('/auth/2fa/setup', ...allowed, async (req: Request, res: Response) => {
  try {
    const row = await passwordOk(req, res);
    if (!row) return;
    if (row.totp_enabled) {
      res.status(409).json({ error: 'Two-step login is already on. Turn it off first to set up a new phone.' });
      return;
    }
    const secret = newTotpSecret();
    const db = await getDb();
    await db.query('UPDATE users SET totp_secret = $1, totp_last_step = NULL WHERE id = $2', [sealTotpSecret(secret), row.id]);
    const label = encodeURIComponent(`TANEXPO:${row.email || row.phone || `user${row.id}`}`);
    res.json({ secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=TANEXPO&digits=6&period=30` });
  } catch {
    res.status(500).json({ error: 'Could not start two-step login setup' });
  }
});

/** Step 2: confirm with a code from the app. */
twoFactorRouter.post('/auth/2fa/enable', requireAuth, requireRole('provider', 'admin'), codeCheckLimiter, async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const row = (await db.query<any>('SELECT id, totp_secret, totp_enabled FROM users WHERE id = $1', [req.authUser!.id])).rows[0];
    if (!row?.totp_secret) {
      res.status(400).json({ error: 'Start the setup first' });
      return;
    }
    if (row.totp_enabled) {
      res.json({ enabled: true });
      return;
    }
    if (!(await checkTotp(row.id, row.totp_secret, req.body?.code))) {
      res.status(400).json({ error: 'That code is wrong or expired. Try the newest code.' });
      return;
    }
    await db.query('UPDATE users SET totp_enabled = TRUE WHERE id = $1', [row.id]);
    res.json({ enabled: true });
  } catch {
    res.status(500).json({ error: 'Could not turn on two-step login' });
  }
});

/** Turn off: password AND a current code (so a stolen password alone cannot remove it). */
twoFactorRouter.post('/auth/2fa/disable', ...allowed, async (req: Request, res: Response) => {
  try {
    const row = await passwordOk(req, res);
    if (!row) return;
    if (!row.totp_enabled) {
      res.json({ enabled: false });
      return;
    }
    if (!(await checkTotp(row.id, row.totp_secret, req.body?.code))) {
      res.status(400).json({ error: 'That code is wrong or expired. Try the newest code.' });
      return;
    }
    const db = await getDb();
    await db.query('UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_last_step = NULL WHERE id = $1', [row.id]);
    res.json({ enabled: false });
  } catch {
    res.status(500).json({ error: 'Could not turn off two-step login' });
  }
});
