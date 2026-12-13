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

/** Last accepted step per user, so a code cannot be replayed (in memory, like the rate limiters). */
const lastStep = new Map<string, number>();

/** Checks a 6-digit code against the secret (one step of clock drift either way), once only. */
export function checkTotp(userId: string | number, secretB32: string | null | undefined, code: unknown, now = Date.now()): boolean {
  if (!secretB32 || typeof code !== 'string') return false;
  const c = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const step = Math.floor(now / 1000 / STEP_SECONDS);
  for (const s of [step, step - 1, step + 1]) {
    const expected = totpAt(secretB32, s);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) {
      if ((lastStep.get(String(userId)) ?? -1) >= s) return false;
      lastStep.set(String(userId), s);
      return true;
    }
  }
  return false;
}

/** For money-changing actions: if the user turned on two-step login, a fresh code is required. */
export async function requireTotpIfEnabled(userId: string | number, code: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = await getDb();
  const r = await db.query<any>('SELECT totp_secret, totp_enabled FROM users WHERE id = $1', [userId]);
  const u = r.rows[0];
  if (!u?.totp_enabled) return { ok: true };
  if (!code) return { ok: false, error: 'Enter the 6-digit code from your authenticator app' };
  return checkTotp(userId, u.totp_secret, code) ? { ok: true } : { ok: false, error: 'That code is wrong or expired. Try the newest code.' };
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
    await db.query('UPDATE users SET totp_secret = $1 WHERE id = $2', [secret, row.id]);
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
    if (!checkTotp(row.id, row.totp_secret, req.body?.code)) {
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
    if (!checkTotp(row.id, row.totp_secret, req.body?.code)) {
      res.status(400).json({ error: 'That code is wrong or expired. Try the newest code.' });
      return;
    }
    const db = await getDb();
    await db.query('UPDATE users SET totp_enabled = FALSE, totp_secret = NULL WHERE id = $1', [row.id]);
    res.json({ enabled: false });
  } catch {
    res.status(500).json({ error: 'Could not turn off two-step login' });
  }
});
