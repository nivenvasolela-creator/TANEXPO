import express, { Request, Response } from 'express';
import { getDb } from '../db.js';
import { requireAuth, requireRole, messageLimiter } from '../auth.js';
import { normalizePhone } from '../phone.js';
import { getPaymentGateway } from '../config.js';
import { checkAzamLogin, GatewayRefusedError, getGatewayAdapter, MOBILE_RAILS, signMockPayload, webhookTokenMatches, type MobileRail } from './gateways.js';
import { applyGatewayEvent, bookingPaid, ledgerSummary, newId, publicIntent } from './service.js';
import { nextPaymentPart, type PayChoice } from '../../src/utils/billing.js';

export const paymentsRouter = express.Router();

/**
 * What happened recently, kept in memory for troubleshooting without server logs (no phone numbers,
 * no secrets): last payment request to the company and last callbacks from it.
 */
const diag: {
  lastStart: null | { at: string; outcome: string; ms: number; detail?: string };
  callbacks: { at: string; contentType: string; result: string; status?: string }[];
} = { lastStart: null, callbacks: [] };
const noteCallback = (req: Request, result: string) => {
  const b: any = req.body || {};
  diag.callbacks.unshift({
    at: nowIso(),
    contentType: String(req.headers['content-type'] || '').slice(0, 60),
    result,
    status: typeof b.transactionstatus === 'string' ? b.transactionstatus.slice(0, 20) : undefined
  });
  diag.callbacks.length = Math.min(diag.callbacks.length, 10);
};

/** Admin: health of the payment connection (no secrets): is login OK, are callbacks arriving? */
paymentsRouter.get('/status', requireAuth, requireRole('admin'), async (_req: Request, res: Response) => {
  const adapter = getGatewayAdapter();
  res.json({
    gateway: adapter?.name || 'none',
    env: adapter?.name === 'azampay' ? process.env.AZAMPAY_ENV || 'sandbox' : undefined,
    login: adapter?.name === 'azampay' ? await checkAzamLogin() : undefined,
    lastPaymentRequest: diag.lastStart,
    recentCallbacks: diag.callbacks
  });
});

const nowIso = () => new Date().toISOString();
const PENDING_WINDOW_MS = 2 * 60_000; // one "approve on your phone" request at a time per booking
/** Per paying account: prompts per hour, and different phone numbers per day. */
const MAX_PROMPTS_PER_HOUR = 10;
const MAX_NUMBERS_PER_DAY = 3;
const MAX_PROMPTS_PER_NUMBER_PER_HOUR = 5;

/**
 * Start a payment: the server sends a payment request to the traveler's phone.
 * Body: { bookingId, rail, msisdn }. Header: Idempotency-Key (a retry with the same key returns the
 * same request instead of charging twice). The amount always comes from the booking on the server.
 */
paymentsRouter.post('/intents', requireAuth, messageLimiter, async (req: Request, res: Response) => {
  try {
    const adapter = getGatewayAdapter();
    if (!adapter) {
      res.status(503).json({ error: 'Online payments are not switched on' });
      return;
    }
    const user = req.authUser!;
    const key = String(req.get('idempotency-key') || '').trim();
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) {
      res.status(400).json({ error: 'Idempotency-Key header is required' });
      return;
    }
    const db = await getDb();
    const same = await db.query<any>('SELECT * FROM payment_intents WHERE payer_user_id = $1 AND idempotency_key = $2', [user.id, key]);
    if (same.rows.length) {
      res.json({ intent: publicIntent(same.rows[0]), replay: true });
      return;
    }

    const body = req.body ?? {};
    const bookingId = Number.parseInt(String(body.bookingId), 10);
    const rail = String(body.rail || '') as MobileRail;
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      res.status(400).json({ error: 'Valid bookingId is required' });
      return;
    }
    if (!(MOBILE_RAILS as readonly string[]).includes(rail)) {
      res.status(400).json({ error: 'Choose M-Pesa, Mixx by Yas, Airtel Money or HaloPesa' });
      return;
    }
    const msisdn = normalizePhone(body.msisdn);
    if (!msisdn || !/^\+255[67]\d{8}$/.test(msisdn)) {
      res.status(400).json({ error: 'Enter a Tanzanian mobile number, e.g. 0754 123 456' });
      return;
    }

    const b = await db.query<any>('SELECT id, provider_id, tourist_user_id, data FROM bookings WHERE id = $1', [bookingId]);
    const booking = b.rows[0];
    if (!booking) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }
    if (user.role !== 'admin' && booking.tourist_user_id !== user.id) {
      res.status(403).json({ error: 'Forbidden: only the traveler can pay for this booking' });
      return;
    }
    if (booking.data?.status === 'Cancelled') {
      res.status(409).json({ error: 'This booking was cancelled' });
      return;
    }
    const amountTotal = Math.round(Number(booking.data?.amountTZS));
    const feeTotal = Math.round(Number(booking.data?.commissionTZS));
    const operatorTotal = Math.round(Number(booking.data?.netPayoutTZS));
    if (!(amountTotal > 0) || feeTotal < 0 || operatorTotal < 0 || feeTotal + operatorTotal !== amountTotal) {
      res.status(409).json({ error: 'This booking has no valid price. Ask the operator to send a quote.' });
      return;
    }
    const paidSoFar = bookingPaid(booking.data);
    const legacyPaid = await db.query('SELECT 1 FROM transactions WHERE booking_id = $1 LIMIT 1', [bookingId]);
    if (paidSoFar.paidTZS >= amountTotal || (legacyPaid.rows.length && typeof booking.data?.paidTZS !== 'number')) {
      res.status(409).json({ error: 'This booking is already paid' });
      return;
    }
    const waiting = await db.query<any>(
      `SELECT * FROM payment_intents WHERE booking_id = $1 AND status = 'pending' AND created_at > $2 ORDER BY created_at DESC LIMIT 1`,
      [bookingId, new Date(Date.now() - PENDING_WINDOW_MS).toISOString()]
    );
    if (waiting.rows.length) {
      res.status(409).json({ error: 'A payment request is already waiting on your phone. Approve it or wait 2 minutes.', intent: publicIntent(waiting.rows[0]) });
      return;
    }

    // Deposit (30%) or the rest; above the mobile-money limit the trip is paid in several pushes.
    const choice: PayChoice = body.choice === 'deposit' ? 'deposit' : 'full';
    const part = nextPaymentPart(
      { amountTZS: amountTotal, commissionTZS: feeTotal, paidTZS: paidSoFar.paidTZS, paidFeeTZS: paidSoFar.paidFeeTZS },
      choice,
      adapter.maxCollectionTZS
    );
    if (!part) {
      res.status(409).json({ error: 'This booking is already paid' });
      return;
    }
    const partName = paidSoFar.paidTZS === 0 ? (part.completes ? 'full' : choice === 'deposit' ? 'deposit' : 'instalment') : part.completes ? 'balance' : 'instalment';
    await startIntent(req, res, {
      key,
      bookingId,
      providerId: booking.provider_id,
      rail,
      msisdn,
      amount: part.amountTZS,
      fee: part.feeTZS,
      operatorShare: part.operatorTZS,
      purpose: 'booking',
      meta: { part: partName }
    });
  } catch {
    res.status(500).json({ error: 'Could not start the payment' });
  }
});

/** Validates the payer's network and number (shared by every kind of payment). */
export function readPayer(body: any): { rail: MobileRail; msisdn: string } | { error: string } {
  const rail = String(body?.rail || '') as MobileRail;
  if (!(MOBILE_RAILS as readonly string[]).includes(rail)) return { error: 'Choose M-Pesa, Mixx by Yas, Airtel Money or HaloPesa' };
  const msisdn = normalizePhone(body?.msisdn);
  if (!msisdn || !/^\+255[67]\d{8}$/.test(msisdn)) return { error: 'Enter a Tanzanian mobile number, e.g. 0754 123 456' };
  return { rail, msisdn };
}

/** Returns an earlier request made with the same Idempotency-Key, or an error, or the key to use. */
export async function idempotencyKeyFor(req: Request, res: Response): Promise<string | null> {
  const key = String(req.get('idempotency-key') || '').trim();
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) {
    res.status(400).json({ error: 'Idempotency-Key header is required' });
    return null;
  }
  const db = await getDb();
  const same = await db.query<any>('SELECT * FROM payment_intents WHERE payer_user_id = $1 AND idempotency_key = $2', [req.authUser!.id, key]);
  if (same.rows.length) {
    res.json({ intent: publicIntent(same.rows[0]), replay: true });
    return null;
  }
  return key;
}

/**
 * Creates a payment request and sends the push prompt to the payer's phone. The amount is always
 * decided by the caller on the server. Answers within a few seconds (the gateway can be slow).
 */
export async function startIntent(
  req: Request,
  res: Response,
  o: {
    key: string;
    bookingId: number;
    providerId: number;
    rail: MobileRail;
    msisdn: string;
    amount: number;
    fee: number;
    operatorShare: number;
    purpose: 'booking' | 'subscription' | 'promotion';
    meta?: Record<string, unknown>;
  }
): Promise<void> {
  {
    const adapter = getGatewayAdapter()!;
    const db = await getDb();
    const user = req.authUser!;
    const { key, bookingId, rail, msisdn } = o;
    const amount = o.amount;
    if (adapter.maxCollectionTZS && amount > adapter.maxCollectionTZS) {
      res.status(409).json({
        error: `Mobile money takes at most TZS ${adapter.maxCollectionTZS.toLocaleString('en-US')} per payment.`
      });
      return;
    }
    // A payment prompt lands on someone's phone. Stop one account from sending many, or sending them
    // to many different numbers (a stranger might approve a prompt they did not expect).
    if (user.role !== 'admin') {
      const recent = await db.query<any>(
        `SELECT COUNT(*) FILTER (WHERE created_at > $2)::int AS last_hour,
                COUNT(DISTINCT msisdn) FILTER (WHERE created_at > $3 AND msisdn <> $4)::int AS other_numbers
           FROM payment_intents WHERE payer_user_id = $1`,
        [user.id, new Date(Date.now() - 3600_000).toISOString(), new Date(Date.now() - 86400_000).toISOString(), msisdn]
      );
      const { last_hour = 0, other_numbers = 0 } = recent.rows[0] || {};
      if (Number(last_hour) >= MAX_PROMPTS_PER_HOUR) {
        res.status(429).json({ error: 'Too many payment requests. Please wait an hour and try again.' });
        return;
      }
      if (Number(other_numbers) >= MAX_NUMBERS_PER_DAY) {
        res.status(429).json({ error: `Payments from this account can go to at most ${MAX_NUMBERS_PER_DAY} phone numbers a day. Use a number you used before.` });
        return;
      }
      // And one phone is never flooded with prompts by many accounts (the payer's own are capped above).
      const toNumber = await db.query<any>(
        'SELECT COUNT(*)::int AS n FROM payment_intents WHERE msisdn = $1 AND created_at > $2 AND payer_user_id <> $3',
        [msisdn, new Date(Date.now() - 3600_000).toISOString(), user.id]
      );
      if (Number(toNumber.rows[0]?.n || 0) >= MAX_PROMPTS_PER_NUMBER_PER_HOUR) {
        res.status(429).json({ error: 'This phone number has had several payment requests in the last hour. Please wait and try again.' });
        return;
      }
    }
    const id = newId('pi');
    const at = nowIso();
    await db.query(
      `INSERT INTO payment_intents (id, booking_id, provider_id, payer_user_id, idempotency_key, gateway, rail, msisdn,
         amount_tzs, fee_tzs, operator_tzs, status, created_at, updated_at, purpose, meta)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', $12, $12, $13, $14)`,
      [id, bookingId, o.providerId, user.id, key, adapter.name, rail, msisdn, amount, o.fee, o.operatorShare, at, o.purpose, JSON.stringify(o.meta || {})]
    );
    // AzamPay's sandbox takes ~40 s to accept a request; phones on mobile data give up long before.
    // So the request runs in the background: answer within a few seconds either way, and the app
    // shows "Approve on your phone" and polls. Only a clear refusal marks the payment failed.
    const t0 = Date.now();
    const start = adapter
      .startCollection({ intentId: id, amountTZS: amount, msisdn, rail })
      .then(async (r) => {
        diag.lastStart = { at: nowIso(), outcome: 'accepted', ms: Date.now() - t0 };
        await db.query('UPDATE payment_intents SET gateway_ref = $1, updated_at = $2 WHERE id = $3 AND gateway_ref IS NULL', [
          r.gatewayRef,
          nowIso(),
          id
        ]);
      })
      .catch(async (err: any) => {
        const refused = err instanceof GatewayRefusedError;
        diag.lastStart = { at: nowIso(), outcome: refused ? 'refused' : 'no answer', ms: Date.now() - t0, detail: String(err?.message || err).slice(0, 120) };
        // Technical detail goes to the server log only (no phone number); the traveler gets a plain reason.
        console.warn(JSON.stringify({ evt: 'payment_start_failed', intent: id, gateway: adapter.name, refused, error: String(err?.message || err).slice(0, 200) }));
        if (!refused) return; // timeout / network: it may still go through; the callback decides
        await db.query(`UPDATE payment_intents SET status = 'failed', failure_reason = $1, updated_at = $2 WHERE id = $3 AND status = 'pending'`, [
          'The payment company did not accept the request. Check the number and network, or try again in a minute.',
          nowIso(),
          id
        ]);
      });
    await Promise.race([start, new Promise((r) => setTimeout(r, 8000))]);
    const row = (await db.query<any>('SELECT * FROM payment_intents WHERE id = $1', [id])).rows[0];
    res.status(201).json({ intent: publicIntent(row) });
  }
}

/** Status of one payment request: the traveler who pays, the booking's operator, or an admin. */
paymentsRouter.get('/intents/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const row = (await db.query<any>('SELECT * FROM payment_intents WHERE id = $1', [String(req.params.id)])).rows[0];
    if (!row) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }
    const user = req.authUser!;
    let allowed = user.role === 'admin' || row.payer_user_id === user.id;
    if (!allowed && user.role === 'provider') {
      const p = await db.query<any>('SELECT owner_user_id FROM providers WHERE id = $1', [row.provider_id]);
      allowed = p.rows[0]?.owner_user_id === user.id;
    }
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    res.json({ intent: publicIntent(row) });
  } catch {
    res.status(500).json({ error: 'Could not load the payment' });
  }
});

/**
 * Callbacks from the payment company. URL registered with the company:
 *   https://<your domain>/api/payments/webhook/<gateway>/<PAYMENTS_WEBHOOK_TOKEN>
 * The mock gateway signs its callbacks instead (x-mock-signature).
 */
paymentsRouter.post('/webhook/:gateway/:token?', async (req: Request, res: Response) => {
  const adapter = getGatewayAdapter();
  if (!adapter || adapter.name !== req.params.gateway) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  if (adapter.name !== 'mock' && !webhookTokenMatches(String(req.params.token || ''))) {
    noteCallback(req, 'wrong link token');
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  const ev = await adapter.parseWebhook(req);
  if (!ev) {
    noteCallback(req, 'unreadable or bad signature');
    res.status(401).json({ error: 'Invalid callback' });
    return;
  }
  try {
    const result = await applyGatewayEvent(adapter.name, ev, req.body);
    noteCallback(req, result);
    console.log(JSON.stringify({ timestamp: nowIso(), event: 'payment_webhook', gateway: adapter.name, kind: ev.kind, result }));
    res.json({ received: true, result });
  } catch (err: any) {
    console.error('[payments] webhook failed:', err?.message || err);
    res.status(500).json({ error: 'Processing failed; please retry' });
  }
});

/**
 * Test mode only (PAYMENTS_GATEWAY=mock): stands in for the traveler approving or declining on
 * their phone. It sends a signed callback through the same webhook code a real company would use.
 */
paymentsRouter.post('/mock/:id/:action', requireAuth, async (req: Request, res: Response) => {
  if (getPaymentGateway() !== 'mock') {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  const action = req.params.action;
  if (action !== 'approve' && action !== 'decline') {
    res.status(400).json({ error: 'Use approve or decline' });
    return;
  }
  const db = await getDb();
  const row = (await db.query<any>('SELECT * FROM payment_intents WHERE id = $1', [String(req.params.id)])).rows[0];
  if (!row || (row.payer_user_id !== req.authUser!.id && req.authUser!.role !== 'admin')) {
    res.status(404).json({ error: 'Payment not found' });
    return;
  }
  const payload = JSON.stringify({
    type: 'collection',
    eventId: `${row.id}:${action}`,
    intentId: row.id,
    status: action === 'approve' ? 'success' : 'failure',
    amount: Number(row.amount_tzs),
    reference: `MOCKREF${Date.now()}`,
    message: action === 'approve' ? 'Approved on phone' : 'Payment was declined on the phone'
  });
  const port = (req.socket.localPort as number) || Number(process.env.PORT) || 3000;
  const r = await fetch(`http://127.0.0.1:${port}/api/payments/webhook/mock`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mock-signature': signMockPayload(payload) },
    body: payload
  });
  const updated = (await db.query<any>('SELECT * FROM payment_intents WHERE id = $1', [row.id])).rows[0];
  res.status(r.ok ? 200 : 502).json({ intent: publicIntent(updated) });
});

/** Admin: ledger totals and whether the books balance. */
paymentsRouter.get('/ledger', requireAuth, requireRole('admin'), async (_req: Request, res: Response) => {
  try {
    res.json(await ledgerSummary());
  } catch {
    res.status(500).json({ error: 'Could not load the ledger' });
  }
});

/** Operator: their payouts (status of each share sent to their account). */
paymentsRouter.get('/payouts', requireAuth, requireRole('provider', 'admin'), async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const user = req.authUser!;
    const rows =
      user.role === 'admin'
        ? await db.query<any>('SELECT * FROM payouts ORDER BY created_at DESC LIMIT 200')
        : await db.query<any>(
            'SELECT p.* FROM payouts p JOIN providers pr ON pr.id = p.provider_id WHERE pr.owner_user_id = $1 ORDER BY p.created_at DESC LIMIT 200',
            [user.id]
          );
    res.json({
      payouts: rows.rows.map((p) => ({
        id: p.id,
        bookingId: p.booking_id,
        amountTZS: Number(p.amount_tzs),
        rail: p.rail,
        accountMasked: p.account ? `•••• ${String(p.account).slice(-4)}` : null,
        status: p.status,
        createdAt: p.created_at,
        updatedAt: p.updated_at
      }))
    });
  } catch {
    res.status(500).json({ error: 'Could not load payouts' });
  }
});
