import { Router, type Request, type Response } from 'express';
import { getDb, type DbQueryable } from './db.js';
import { requireAuth, requireRole, messageLimiter } from './auth.js';
import { postJournal, newId, bookingPaid } from './payments/service.js';
import { audit } from './migrations.js';

/**
 * Payments made outside TANEXPO (cash, bank transfer, M-Pesa straight to the operator).
 *
 * The operator (owner or staff) records the payment with a reference. Nothing changes in the
 * books until a TANEXPO admin approves it: the operator can never settle their own booking.
 * Approval, in one transaction:
 *   - adds the amount to the booking's paid totals (so the trip can be completed and reviewed),
 *   - books TANEXPO's commission on that part as owed by the operator
 *       debit operator_payable:<provider>   credit platform_fee_revenue
 *     (the money itself is with the operator, so no cash account moves; Money desk shows the
 *     operator as owing that fee),
 *   - keeps a transactions record for the operator's Financials, and an audit row.
 */
export const offlinePaymentsRouter = Router();

const METHODS = new Set(['cash', 'bank', 'mobile_money', 'card', 'other']);
const MAX_TZS = 10_000_000_000;
const nowIso = () => new Date().toISOString();

function memberProviderId(req: Request): number | null {
  const user = req.authUser!;
  if (user.role !== 'provider') return null;
  const pid = Number(user.providerProfile?.providerId ?? user.staffOf);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return t ? t.slice(0, max) : null;
}

function publicRow(r: any) {
  return {
    id: r.id,
    bookingId: Number(r.booking_id),
    providerId: Number(r.provider_id),
    amountTZS: Number(r.amount_tzs),
    method: r.method,
    reference: r.reference,
    paidOn: r.paid_on,
    note: r.note,
    status: r.status,
    feeTZS: r.fee_tzs == null ? null : Number(r.fee_tzs),
    reviewNote: r.review_note,
    reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
    ...(r.provider_name !== undefined ? { providerName: r.provider_name } : {}),
    ...(r.booking_data !== undefined
      ? {
          booking: {
            referenceCode: r.booking_data?.referenceCode ?? null,
            touristName: r.booking_data?.touristName ?? null,
            amountTZS: Number(r.booking_data?.amountTZS || 0),
            paidTZS: bookingPaid(r.booking_data).paidTZS,
            status: r.booking_data?.status ?? null,
            date: r.booking_data?.date ?? r.booking_data?.tripDate ?? null
          }
        }
      : {})
  };
}

/** The booking's total, fee and what is still unpaid. Null when the booking has no valid price. */
function bookingMoney(data: any, hasLegacyPayment: boolean) {
  const amountTotal = Math.round(Number(data?.amountTZS));
  const feeTotal = Math.round(Number(data?.commissionTZS));
  const operatorTotal = Math.round(Number(data?.netPayoutTZS));
  if (!(amountTotal > 0) || feeTotal < 0 || operatorTotal < 0 || feeTotal + operatorTotal !== amountTotal) return null;
  const paid = bookingPaid(data);
  // Bookings paid before running totals existed count as fully paid.
  const paidTZS = hasLegacyPayment && typeof data?.paidTZS !== 'number' ? amountTotal : paid.paidTZS;
  return { amountTotal, feeTotal, paidTZS, paidFeeTZS: paid.paidFeeTZS, remaining: Math.max(0, amountTotal - paidTZS) };
}

/** TANEXPO's fee on one part, in proportion; the part that completes the booking takes what is left. */
export function offlinePartFee(amount: number, m: { amountTotal: number; feeTotal: number; paidFeeTZS: number; remaining: number }): number {
  const left = Math.max(0, m.feeTotal - m.paidFeeTZS);
  if (amount >= m.remaining) return left;
  return Math.min(left, Math.max(0, Math.round((amount * m.feeTotal) / m.amountTotal)));
}

async function loadBooking(q: DbQueryable, bookingId: number, lock = false) {
  const r = await q.query<any>(`SELECT id, provider_id, data FROM bookings WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [bookingId]);
  if (!r.rows.length) return null;
  const legacy = await q.query('SELECT 1 FROM transactions WHERE booking_id = $1 LIMIT 1', [bookingId]);
  return { row: r.rows[0], data: r.rows[0].data || {}, hasLegacyPayment: legacy.rows.length > 0 };
}

// --- Operator: record a payment received outside TANEXPO -----------------------------------------

offlinePaymentsRouter.post('/bookings/:id/offline-payments', requireAuth, messageLimiter, async (req: Request, res: Response) => {
  const pid = memberProviderId(req);
  if (!pid) {
    res.status(403).json({ error: 'Only the operator of this booking can record a payment' });
    return;
  }
  const bookingId = Number(req.params.id);
  const body = req.body ?? {};
  const amount = Number(body.amountTZS);
  const method = String(body.method || '');
  const reference = cleanText(body.reference, 80);
  const note = cleanText(body.note, 300);
  const paidOnRaw = typeof body.paidOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.paidOn) ? body.paidOn : '';
  const paidOnDate = new Date(`${paidOnRaw || 'x'}T00:00:00Z`);
  const paidOn = paidOnRaw && !Number.isNaN(paidOnDate.getTime()) && paidOnDate.toISOString().slice(0, 10) === paidOnRaw ? paidOnRaw : '';
  if (!Number.isInteger(bookingId) || bookingId <= 0) {
    res.status(400).json({ error: 'Unknown booking' });
    return;
  }
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_TZS) {
    res.status(400).json({ error: 'Enter the amount received in whole shillings' });
    return;
  }
  if (!METHODS.has(method)) {
    res.status(400).json({ error: 'Choose how the money was paid' });
    return;
  }
  if (method !== 'cash' && !reference) {
    res.status(400).json({ error: 'Add the transaction or bank reference so TANEXPO can check it' });
    return;
  }
  // Allow one day ahead for time zones; nothing older than two years.
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const twoYearsAgo = new Date(Date.now() - 730 * 864e5).toISOString().slice(0, 10);
  if (!paidOn || paidOn > tomorrow || paidOn < twoYearsAgo || Number.isNaN(Date.parse(paidOn))) {
    res.status(400).json({ error: 'Enter the date the money was received' });
    return;
  }
  try {
    const db = await getDb();
    const result = await db.transaction(async (tx) => {
      const b = await loadBooking(tx, bookingId, true);
      if (!b || Number(b.row.provider_id) !== pid) return { status: 404, body: { error: 'Booking not found' } };
      if (b.data.status === 'Cancelled') return { status: 409, body: { error: 'This booking was cancelled' } };
      const m = bookingMoney(b.data, b.hasLegacyPayment);
      if (!m) return { status: 409, body: { error: 'This booking has no valid price yet' } };
      const pending = await tx.query<any>(
        `SELECT COALESCE(SUM(amount_tzs), 0) AS n FROM offline_payments WHERE booking_id = $1 AND status = 'submitted'`,
        [bookingId]
      );
      const waiting = Number(pending.rows[0]?.n || 0);
      if (amount > m.remaining - waiting) {
        const left = Math.max(0, m.remaining - waiting);
        return {
          status: 409,
          body: { error: left > 0 ? `Only ${left.toLocaleString('en-US')} TZS is still unpaid on this booking` : 'This booking is already paid' }
        };
      }
      if (reference) {
        const dup = await tx.query(
          `SELECT 1 FROM offline_payments WHERE provider_id = $1 AND LOWER(reference) = LOWER($2) AND status IN ('submitted', 'approved')`,
          [pid, reference]
        );
        if (dup.rows.length) return { status: 409, body: { error: 'A payment with this reference is already recorded' } };
      }
      const id = newId('ofp');
      const at = nowIso();
      await tx.query(
        `INSERT INTO offline_payments (id, booking_id, provider_id, submitted_by, amount_tzs, method, reference, paid_on, note, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'submitted', $10, $10)`,
        [id, bookingId, pid, req.authUser!.id, amount, method, reference, paidOn, note, at]
      );
      await audit(tx, {
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.staffOf ? 'staff' : 'provider',
        action: 'offline_payment.submitted',
        entity: 'offline_payment',
        entityId: id,
        providerId: pid,
        detail: { bookingId, amountTZS: amount, method }
      });
      const row = (await tx.query<any>('SELECT * FROM offline_payments WHERE id = $1', [id])).rows[0];
      return { status: 201, body: { offlinePayment: publicRow(row) } };
    });
    res.status(result.status).json(result.body);
  } catch (err: any) {
    if (err?.code === '23505') {
      res.status(409).json({ error: 'A payment with this reference is already recorded' });
      return;
    }
    console.error('Offline payment submit failed:', err?.message || 'unknown');
    res.status(500).json({ error: 'Could not record the payment' });
  }
});

offlinePaymentsRouter.get('/providers/me/offline-payments', requireAuth, async (req: Request, res: Response) => {
  const pid = memberProviderId(req);
  if (!pid) {
    res.status(403).json({ error: 'Only operators can see this' });
    return;
  }
  try {
    const db = await getDb();
    const r = await db.query<any>(
      `SELECT o.*, b.data AS booking_data FROM offline_payments o LEFT JOIN bookings b ON b.id = o.booking_id
       WHERE o.provider_id = $1 ORDER BY o.created_at DESC LIMIT 200`,
      [pid]
    );
    res.json({ offlinePayments: r.rows.map(publicRow) });
  } catch {
    res.status(500).json({ error: 'Could not load payments' });
  }
});

offlinePaymentsRouter.post('/offline-payments/:id/withdraw', requireAuth, async (req: Request, res: Response) => {
  const pid = memberProviderId(req);
  if (!pid) {
    res.status(403).json({ error: 'Only operators can do this' });
    return;
  }
  try {
    const db = await getDb();
    const done = await db.transaction(async (tx) => {
      const r = await tx.query<any>(
        `UPDATE offline_payments SET status = 'withdrawn', updated_at = $1 WHERE id = $2 AND provider_id = $3 AND status = 'submitted' RETURNING id`,
        [nowIso(), String(req.params.id), pid]
      );
      if (!r.rows.length) return false;
      await audit(tx, {
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.staffOf ? 'staff' : 'provider',
        action: 'offline_payment.withdrawn',
        entity: 'offline_payment',
        entityId: String(req.params.id),
        providerId: pid
      });
      return true;
    });
    if (!done) res.status(409).json({ error: 'Only a payment still waiting for checking can be withdrawn' });
    else res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Could not withdraw the payment' });
  }
});

// --- Admin: check and approve or reject --------------------------------------------------------

const adminOnly = [requireAuth, requireRole('admin')];

offlinePaymentsRouter.get('/admin/offline-payments', ...adminOnly, async (req: Request, res: Response) => {
  const status = ['submitted', 'approved', 'rejected', 'withdrawn'].includes(String(req.query.status)) ? String(req.query.status) : 'submitted';
  try {
    const db = await getDb();
    const r = await db.query<any>(
      `SELECT o.*, p.name AS provider_name, b.data AS booking_data FROM offline_payments o
       LEFT JOIN providers p ON p.id = o.provider_id LEFT JOIN bookings b ON b.id = o.booking_id
       WHERE o.status = $1 ORDER BY o.created_at ${status === 'submitted' ? 'ASC' : 'DESC'} LIMIT 200`,
      [status]
    );
    res.json({ offlinePayments: r.rows.map(publicRow) });
  } catch {
    res.status(500).json({ error: 'Could not load payments' });
  }
});

offlinePaymentsRouter.post('/admin/offline-payments/:id/approve', ...adminOnly, async (req: Request, res: Response) => {
  const note = cleanText(req.body?.note, 300);
  try {
    const db = await getDb();
    const result = await db.transaction(async (tx) => {
      const r = await tx.query<any>('SELECT * FROM offline_payments WHERE id = $1 FOR UPDATE', [String(req.params.id)]);
      const op = r.rows[0];
      if (!op) return { status: 404, body: { error: 'Not found' } };
      if (op.status !== 'submitted') return { status: 409, body: { error: `Already ${op.status}` } };
      const b = await loadBooking(tx, Number(op.booking_id), true);
      if (!b || Number(b.row.provider_id) !== Number(op.provider_id)) return { status: 409, body: { error: 'The booking no longer exists' } };
      if (b.data.status === 'Cancelled') return { status: 409, body: { error: 'The booking was cancelled: reject this instead' } };
      const m = bookingMoney(b.data, b.hasLegacyPayment);
      if (!m) return { status: 409, body: { error: 'The booking has no valid price' } };
      const amount = Number(op.amount_tzs);
      if (amount > m.remaining) {
        return { status: 409, body: { error: `Only ${m.remaining.toLocaleString('en-US')} TZS is still unpaid: reject this and ask the operator to correct it` } };
      }
      const fee = offlinePartFee(amount, m);
      const at = nowIso();
      const journalId = `offline:${op.id}`;
      if (fee > 0) {
        await postJournal(tx, journalId, `Commission on payment received by operator for booking ${op.booking_id}`, [
          { account: `operator_payable:${op.provider_id}`, debit: fee },
          { account: 'platform_fee_revenue', credit: fee }
        ]);
      }
      const paidTZS = m.paidTZS + amount;
      const paidFeeTZS = m.paidFeeTZS + fee;
      const fullyPaid = paidTZS >= m.amountTotal;
      await tx.query('UPDATE bookings SET data = $1 WHERE id = $2', [
        JSON.stringify({
          ...b.data,
          paidTZS,
          paidFeeTZS,
          paymentStatus: fullyPaid ? 'paid' : 'deposit_paid',
          paymentMethod: `offline_${op.method}`
        }),
        op.booking_id
      ]);
      const txRecord = {
        id: `TX-${String(op.id).slice(4, 14).toUpperCase()}`,
        part: fullyPaid && m.paidTZS === 0 ? 'full' : fullyPaid ? 'balance' : m.paidTZS === 0 ? 'deposit' : 'instalment',
        bookingId: Number(op.booking_id),
        providerId: Number(op.provider_id),
        touristName: b.data.touristName,
        grossTZS: amount,
        platformFeeTZS: fee,
        netTZS: amount - fee,
        paymentRail: `offline_${op.method}`,
        status: 'Received by operator',
        paymentRef: op.reference,
        offline: true,
        date: op.paid_on
      };
      await tx.query('INSERT INTO transactions (id, booking_id, provider_id, data) VALUES ($1, $2, $3, $4)', [
        txRecord.id,
        op.booking_id,
        op.provider_id,
        JSON.stringify(txRecord)
      ]);
      await tx.query(
        `UPDATE offline_payments SET status = 'approved', fee_tzs = $1, journal_id = $2, reviewed_by = $3, reviewed_at = $4, review_note = $5, updated_at = $4 WHERE id = $6`,
        [fee, fee > 0 ? journalId : null, req.authUser!.id, at, note, op.id]
      );
      await audit(tx, {
        actorUserId: req.authUser!.id,
        actorRole: 'admin',
        action: 'offline_payment.approved',
        entity: 'offline_payment',
        entityId: op.id,
        providerId: Number(op.provider_id),
        detail: { bookingId: Number(op.booking_id), amountTZS: amount, feeTZS: fee, fullyPaid }
      });
      return { status: 200, body: { success: true, feeTZS: fee, fullyPaid } };
    });
    res.status(result.status).json(result.body);
  } catch (err: any) {
    console.error('Offline payment approve failed:', err?.message || 'unknown');
    res.status(500).json({ error: 'Could not approve the payment' });
  }
});

offlinePaymentsRouter.post('/admin/offline-payments/:id/reject', ...adminOnly, async (req: Request, res: Response) => {
  const note = cleanText(req.body?.note, 300);
  if (!note) {
    res.status(400).json({ error: 'Say why, so the operator can correct it' });
    return;
  }
  try {
    const db = await getDb();
    const done = await db.transaction(async (tx) => {
      const r = await tx.query<any>(
        `UPDATE offline_payments SET status = 'rejected', reviewed_by = $1, reviewed_at = $2, review_note = $3, updated_at = $2
         WHERE id = $4 AND status = 'submitted' RETURNING provider_id`,
        [req.authUser!.id, nowIso(), note, String(req.params.id)]
      );
      if (!r.rows.length) return false;
      await audit(tx, {
        actorUserId: req.authUser!.id,
        actorRole: 'admin',
        action: 'offline_payment.rejected',
        entity: 'offline_payment',
        entityId: String(req.params.id),
        providerId: Number(r.rows[0].provider_id),
        detail: { note }
      });
      return true;
    });
    if (!done) res.status(409).json({ error: 'Only a payment waiting for checking can be rejected' });
    else res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Could not reject the payment' });
  }
});

