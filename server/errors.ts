import express, { Request, Response } from 'express';
import { getDb } from './db.js';

/*
 * Error monitoring without a paid service: server crashes and errors from travelers' phones are
 * kept in `app_errors` (the newest 500), listed on the admin Money desk, and, when
 * ALERT_WEBHOOK_URL is set (a Slack, Discord or similar incoming webhook), sent as a short
 * alert at most once every 10 minutes per kind of error. Messages are trimmed and never include
 * request bodies, tokens or phone numbers.
 */

const KEEP = 500;
const ALERT_EVERY_MS = 10 * 60 * 1000;
const lastAlert = new Map<string, number>();

const clip = (v: unknown, n: number) => String(v ?? '').replace(/\+?\d[\d\s-]{8,}\d/g, '[number]').slice(0, n);

async function alert(source: string, message: string): Promise<void> {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url || !/^https:\/\//.test(url)) return;
  const sig = `${source}:${message.slice(0, 80)}`;
  const now = Date.now();
  if (now - (lastAlert.get(sig) || 0) < ALERT_EVERY_MS) return;
  lastAlert.set(sig, now);
  if (lastAlert.size > 200) lastAlert.clear();
  const text = `TANEXPO ${source} error: ${message.slice(0, 200)}`;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `text` for Slack-style hooks, `content` for Discord.
      body: JSON.stringify({ text, content: text }),
      signal: AbortSignal.timeout(5000)
    });
  } catch {
    /* alerting must never break the app */
  }
}

export async function recordError(source: 'server' | 'client', message: unknown, detail?: unknown, url?: unknown): Promise<void> {
  const msg = clip(message, 300) || 'Unknown error';
  try {
    const db = await getDb();
    await db.query('INSERT INTO app_errors (source, message, detail, url, created_at) VALUES ($1, $2, $3, $4, $5)', [
      source,
      msg,
      clip(detail, 2000) || null,
      clip(url, 300) || null,
      new Date().toISOString()
    ]);
    await db.query('DELETE FROM app_errors WHERE id <= (SELECT MAX(id) FROM app_errors) - $1', [KEEP]);
  } catch {
    /* the database itself may be the problem; the console still has it */
  }
  void alert(source, msg);
}

export const errorsRouter = express.Router();

/** Small per-connection limit so a broken phone in a loop cannot flood the table. */
const hits = new Map<string, { n: number; reset: number }>();
function allow(ip: string): boolean {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.reset < now) {
    if (hits.size > 5000) hits.clear();
    hits.set(ip, { n: 1, reset: now + 10 * 60 * 1000 });
    return true;
  }
  h.n += 1;
  return h.n <= 20;
}

/** Errors seen in the app on someone's phone (sent by the app itself; no login needed). */
errorsRouter.post('/client-errors', async (req: Request, res: Response) => {
  if (!allow(req.ip || 'unknown')) {
    res.status(429).json({ error: 'Too many reports' });
    return;
  }
  const b = req.body ?? {};
  if (typeof b.message !== 'string' || !b.message.trim()) {
    res.status(400).json({ error: 'message is required' });
    return;
  }
  await recordError('client', b.message, b.stack, b.url);
  res.status(204).end();
});
