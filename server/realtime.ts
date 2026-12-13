import crypto from 'crypto';
import express, { Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { getDb } from './db.js';
import { getAuthUser, getAuthUserBySessionHash, hashSessionToken, requireAuth, AuthUser } from './auth.js';

/**
 * Real-time sync and safe retries.
 *
 * 1. Every change to the marketplace tables (leads, bookings, payments, packages, operators,
 *    reviews, saved operators) is noted by a database trigger in `change_log`, whoever made it:
 *    the app, the WhatsApp bot, the scheduler, a payment callback, or another server instance.
 * 2. A poller reads new notes about once a second (only while someone is listening) and tells the
 *    phones that care over Server-Sent Events (GET /api/events). Events name WHAT changed
 *    ("leads"), never the data: the phone then reloads through the normal, permission-checked API.
 * 3. Writes may carry an `Idempotency-Key`. The first answer is stored, so a phone that retries a
 *    request whose answer was lost on a bad network gets the same answer and nothing happens twice.
 */

/** Kinds anyone may hear about (public catalog). The rest go only to the people involved. */
const PUBLIC_KINDS = new Set(['listings', 'providers', 'reviews']);

// ---------------------------------------------------------------------------------------------
// Live connections

interface Listener {
  res: Response;
  key: string;
  userId: string | null;
  role: AuthUser['role'] | null;
  providerId: number | null;
  sessionHash: string | null;
}

const listeners = new Set<Listener>();
const MAX_TOTAL = Math.max(10, Number(process.env.REALTIME_MAX_CONNECTIONS) || 2000);
const MAX_PER_KEY = 6;
const HEARTBEAT_MS = 25_000;
const POLL_MS = Math.max(250, Number(process.env.REALTIME_POLL_MS) || 1000);
// A pass opens one stream, once, within 2 minutes: it travels in the URL (EventSource cannot send
// headers), so a copy left in some proxy's log is useless. Reconnects ask for a new pass.
const TICKET_TTL_MS = 2 * 60 * 1000;

let lastSeenId: number | null = null;
/** Ids just below the high-water mark that we already sent: a slow transaction can commit late. */
const recentIds = new Set<number>();
let pollTimer: NodeJS.Timeout | null = null;
let polling = false;

function providerIdOf(user: AuthUser): number | null {
  const pid = Number(user.providerProfile?.providerId ?? user.staffOf);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function cares(l: Listener, row: { kind: string; provider_id: number | null; user_id: string | null }): boolean {
  if (PUBLIC_KINDS.has(row.kind)) return true;
  if (!l.userId) return false;
  if (l.role === 'admin') return true;
  if (row.user_id && row.user_id === l.userId) return true;
  if (l.providerId && row.provider_id === l.providerId) return true;
  return false;
}

function send(l: Listener, event: string, data: unknown): void {
  try {
    l.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // The connection closed under us; its 'close' handler removes it.
  }
}

async function pollOnce(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const db = await getDb();
    if (lastSeenId === null) {
      const r = await db.query<{ id: number }>('SELECT COALESCE(MAX(id), 0)::int AS id FROM change_log');
      lastSeenId = Number(r.rows[0]?.id || 0);
      return;
    }
    // Look a little below the mark too: ids are handed out before commit, so a long transaction
    // can appear after a later one. Rows already sent are skipped.
    const rows = (
      await db.query<{ id: number; kind: string; provider_id: number | null; user_id: string | null }>(
        'SELECT id::int AS id, kind, provider_id, user_id FROM change_log WHERE id > $1 ORDER BY id LIMIT 2000',
        [Math.max(0, lastSeenId - 200)]
      )
    ).rows.filter((r) => !recentIds.has(Number(r.id)));
    if (!rows.length) return;
    for (const r of rows) {
      recentIds.add(Number(r.id));
      if (Number(r.id) > lastSeenId) lastSeenId = Number(r.id);
    }
    if (recentIds.size > 3000) {
      for (const id of recentIds) if (id < lastSeenId - 400) recentIds.delete(id);
    }
    for (const l of listeners) {
      const kinds = new Set<string>();
      for (const r of rows) if (cares(l, r)) kinds.add(r.kind);
      if (kinds.size) send(l, 'change', { kinds: [...kinds] });
    }
  } catch (err: any) {
    console.warn('[realtime] poll failed:', err?.message || err);
  } finally {
    polling = false;
  }
}

function ensurePolling(): void {
  if (pollTimer || !listeners.size) return;
  pollTimer = setInterval(() => {
    if (!listeners.size) {
      clearInterval(pollTimer!);
      pollTimer = null;
      lastSeenId = null;
      recentIds.clear();
      return;
    }
    void pollOnce();
  }, POLL_MS);
  pollTimer.unref?.();
  void pollOnce();
}

/** For tests and graceful shutdown. */
export function realtimeStats() {
  return { listeners: listeners.size, polling: Boolean(pollTimer) };
}

let housekeepingStarted = false;
function startHousekeeping(): void {
  if (housekeepingStarted) return;
  housekeepingStarted = true;
  const t = setInterval(async () => {
    try {
      const db = await getDb();
      await db.query(`DELETE FROM change_log WHERE created_at < now() - interval '1 hour'`);
      await db.query(`DELETE FROM event_tickets WHERE expires_at < now()`);
      await db.query(`DELETE FROM idempotency_keys WHERE created_at < now() - interval '48 hours'`);
    } catch (err: any) {
      console.warn('[realtime] housekeeping failed:', err?.message || err);
    }
  }, 10 * 60 * 1000);
  t.unref?.();
}

export const realtimeRouter = express.Router();

/** A pass for the live connection, valid while the sign-in session lasts (at most 12 hours). */
/** A phone needs a new pass about twice a day; 60 an hour is plenty and stops the table filling up. */
const ticketLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { keyGeneratorIpFallback: false },
  keyGenerator: (req: Request) => `ticket:${req.authUser?.id || 'anon'}`,
  message: { error: 'Too many live-update passes. Try again later.' }
});

realtimeRouter.post('/events/ticket', requireAuth, ticketLimiter, async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const ticket = crypto.randomBytes(24).toString('base64url');
    await db.query(
      'INSERT INTO event_tickets (ticket_hash, session_hash, expires_at) VALUES ($1, $2, $3)',
      [hashSessionToken(ticket), hashSessionToken(req.authUser!.token), new Date(Date.now() + TICKET_TTL_MS).toISOString()]
    );
    res.json({ ticket, expiresInSeconds: TICKET_TTL_MS / 1000 });
  } catch {
    res.status(500).json({ error: 'Could not start live updates' });
  }
});

realtimeRouter.get('/events', async (req: Request, res: Response) => {
  startHousekeeping();
  let user: AuthUser | null = null;
  let sessionHash: string | null = null;
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  if (ticket) {
    try {
      const db = await getDb();
      const r = await db.query<{ session_hash: string }>(
        'DELETE FROM event_tickets WHERE ticket_hash = $1 AND expires_at > now() RETURNING session_hash',
        [hashSessionToken(ticket)]
      );
      sessionHash = r.rows[0]?.session_hash || null;
      user = sessionHash ? await getAuthUserBySessionHash(sessionHash) : null;
    } catch {
      user = null;
    }
    if (!user) {
      // The phone asks for a new pass (or carries on as a guest) when it sees this.
      res.status(401).json({ error: 'Live updates pass expired' });
      return;
    }
  }

  const key = user ? `u:${user.id}` : `ip:${req.ip}`;
  let sameKey = 0;
  for (const l of listeners) if (l.key === key) sameKey++;
  if (listeners.size >= MAX_TOTAL || sameKey >= MAX_PER_KEY) {
    res.status(429).json({ error: 'Too many live connections' });
    return;
  }

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  req.socket.setTimeout?.(0);
  req.socket.setKeepAlive?.(true);

  const listener: Listener = {
    res,
    key,
    userId: user?.id ?? null,
    role: user?.role ?? null,
    providerId: user ? providerIdOf(user) : null,
    sessionHash
  };
  listeners.add(listener);
  // Reconnect after 3 s if the line drops; tell the phone it is live.
  res.write(`retry: 3000\n`);
  send(listener, 'ready', { signedIn: Boolean(user) });
  ensurePolling();

  const heartbeat = setInterval(async () => {
    try {
      res.write(`: ping\n\n`);
      if (listener.sessionHash) {
        // Signed out or account closed since: end the stream.
        const still = await getAuthUserBySessionHash(listener.sessionHash).catch(() => undefined);
        if (still === null) {
          send(listener, 'signed-out', {});
          res.end();
        } else if (still) {
          listener.providerId = providerIdOf(still);
          listener.role = still.role;
        }
      }
    } catch {
      // ignore
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  req.on('close', () => {
    clearInterval(heartbeat);
    listeners.delete(listener);
  });
});

// ---------------------------------------------------------------------------------------------
// Idempotency-Key: the same write, sent twice, happens once.

const KEY_RE = /^[A-Za-z0-9_.:-]{8,120}$/;

export function idempotency() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = req.get('Idempotency-Key');
    if (!key || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    // Payments keep their own idempotency (amount checks, gateway calls). Account answers (sign-in,
    // two-step secrets, passwords) and backups are never stored.
    if (req.path.startsWith('/payments') || req.path.startsWith('/auth/') || req.path.startsWith('/admin/backup')) {
      return next();
    }
    if (!KEY_RE.test(key)) {
      res.status(400).json({ error: 'Invalid Idempotency-Key' });
      return;
    }
    let user: AuthUser | null = null;
    try {
      user = await getAuthUser(req);
    } catch {
      user = null;
    }
    if (!user) return next(); // requireAuth on the route answers 401

    const db = await getDb();
    const path = req.path.slice(0, 300);
    let inserted = false;
    try {
      const r = await db.query(
        `INSERT INTO idempotency_keys (user_id, key, method, path) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, key) DO NOTHING RETURNING key`,
        [user.id, key, req.method, path]
      );
      inserted = r.rows.length > 0;
    } catch {
      return next(); // never block a write because of this table
    }

    if (!inserted) {
      const r = await db.query<any>(
        'SELECT method, path, status_code, body FROM idempotency_keys WHERE user_id = $1 AND key = $2',
        [user.id, key]
      );
      const row = r.rows[0];
      if (!row) return next();
      if (row.method !== req.method || row.path !== path) {
        res.status(422).json({ error: 'This Idempotency-Key was used for a different request' });
        return;
      }
      if (row.status_code == null) {
        res.setHeader('Retry-After', '2');
        res.status(409).json({ error: 'Still working on this request', inProgress: true });
        return;
      }
      res.setHeader('Idempotent-Replayed', 'true');
      res.status(row.status_code).json(row.body ?? {});
      return;
    }

    let captured: unknown = null;
    const json = res.json.bind(res);
    res.json = (body: any) => {
      captured = body;
      return json(body);
    };
    res.on('finish', () => {
      const status = res.statusCode;
      // Server errors are not remembered, so a retry can succeed later.
      const done =
        status >= 500 || status === 429 || status === 408
          ? db.query('DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2', [user!.id, key])
          : db.query('UPDATE idempotency_keys SET status_code = $3, body = $4 WHERE user_id = $1 AND key = $2', [
              user!.id,
              key,
              status,
              captured === null || JSON.stringify(captured).length > 200_000 ? null : JSON.stringify(captured)
            ]);
      done.catch(() => {});
    });
    next();
  };
}
