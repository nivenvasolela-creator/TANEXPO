import crypto from 'crypto';
import { getDb, type DbQueryable } from '../db.js';
import { getGatewayAdapter, PayoutUnsupportedError, type GatewayEvent } from './gateways.js';
import { refundShare, refundSplit, daysUntilTrip, PROMOTION_SLOTS_PER_ACTIVITY, type CancelledBy, type PlanId } from '../../src/utils/billing.js';
import { loadBilling, saveBilling } from '../billing.js';

/**
 * How money moves (the "two-track" split):
 *
 *   traveler pays 1,000,000 TZS ──► payment company
 *        ├─► 850,000 to the operator's payout account (payout, sent right after the payment)
 *        └─► 150,000 stays as TANEXPO's fee
 *
 * Every step is written to ledger_entries as a balanced journal (debits = credits), so the books
 * can always be checked against the payment company's statement.
 *
 * Accounts:
 *   gateway_cash:<gateway>      money the payment company holds for us
 *   operator_payable:<provider> owed to the operator (goes to 0 once the payout is sent)
 *   platform_fee_revenue        TANEXPO's fee
 *   refunds_payable             owed back to a traveler (cancellation or paying twice)
 *   platform_subscription_revenue  operators' Pro/Business plan payments
 *   platform_promotion_revenue     operators' Sponsored spots
 *
 * A booking can be paid in parts (a deposit, then the balance; or several pushes when the trip
 * costs more than mobile money allows in one payment). Each part carries its share of the fee.
 */

const nowIso = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(12).toString('hex')}`;

interface JournalLine {
  account: string;
  debit?: number;
  credit?: number;
}

/** Writes a balanced journal once. Re-posting the same journal id does nothing. */
export async function postJournal(tx: DbQueryable, journalId: string, memo: string, lines: JournalLine[]): Promise<void> {
  const debit = lines.reduce((s, l) => s + (l.debit || 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit || 0), 0);
  if (debit !== credit || debit <= 0) throw new Error(`Unbalanced journal ${journalId}: ${debit} != ${credit}`);
  const exists = await tx.query('SELECT 1 FROM ledger_entries WHERE journal_id = $1 LIMIT 1', [journalId]);
  if (exists.rows.length) return;
  const at = nowIso();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    await tx.query(
      `INSERT INTO ledger_entries (journal_id, line_no, account, debit_tzs, credit_tzs, memo, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [journalId, i + 1, l.account, l.debit || 0, l.credit || 0, memo, at]
    );
  }
}

export function publicIntent(row: any) {
  return {
    id: row.id,
    bookingId: row.booking_id,
    status: row.status as string,
    amountTZS: Number(row.amount_tzs),
    rail: row.rail,
    msisdnMasked: `${String(row.msisdn).slice(0, 4)} ••• ${String(row.msisdn).slice(-3)}`,
    failureReason: row.failure_reason || undefined,
    gateway: row.gateway,
    purpose: row.purpose || 'booking',
    part: row.meta?.part || undefined,
    createdAt: row.created_at
  };
}

/** What has been paid on a booking so far (older bookings paid in one go have no running totals). */
export function bookingPaid(data: any): { paidTZS: number; paidFeeTZS: number } {
  if (typeof data?.paidTZS === 'number') return { paidTZS: data.paidTZS, paidFeeTZS: Number(data.paidFeeTZS || 0) };
  if (data?.paymentStatus === 'paid') return { paidTZS: Number(data.amountTZS || 0), paidFeeTZS: Number(data.commissionTZS || 0) };
  return { paidTZS: 0, paidFeeTZS: 0 };
}

type EventResult = 'processed' | 'duplicate' | 'ignored' | 'unknown_reference' | 'amount_mismatch';

/**
 * Applies one verified callback. Safe to call any number of times with the same event:
 * the event key is stored first, so repeats (and out-of-order retries) change nothing.
 */
export async function applyGatewayEvent(gateway: string, ev: GatewayEvent, payload: unknown): Promise<EventResult> {
  const db = await getDb();
  const payoutsToSend: string[] = [];
  const result = await db.transaction<EventResult>(async (tx) => {
    const seen = await tx.query('SELECT 1 FROM payment_webhook_events WHERE event_key = $1', [ev.eventKey]);
    if (seen.rows.length) return 'duplicate';
    let outcome: EventResult;
    if (ev.kind === 'collection') {
      outcome = await applyCollection(tx, gateway, ev, payoutsToSend);
    } else {
      outcome = await applyPayoutEvent(tx, gateway, ev);
    }
    await tx.query(
      'INSERT INTO payment_webhook_events (event_key, gateway, payload, result, received_at) VALUES ($1, $2, $3, $4, $5)',
      [ev.eventKey, gateway, JSON.stringify(payload ?? {}), outcome, nowIso()]
    );
    return outcome;
  });
  for (const id of payoutsToSend) void sendPayout(id).catch(() => undefined);
  return result;
}

async function applyCollection(
  tx: DbQueryable,
  gateway: string,
  ev: Extract<GatewayEvent, { kind: 'collection' }>,
  payoutsToSend: string[]
): Promise<EventResult> {
  const r = await tx.query<any>('SELECT * FROM payment_intents WHERE id = $1 FOR UPDATE', [ev.intentId]);
  const intent = r.rows[0];
  if (!intent || intent.gateway !== gateway) return 'unknown_reference';
  const amount = Number(intent.amount_tzs);
  const purpose = intent.purpose || 'booking';

  if (ev.outcome === 'failed') {
    if (intent.status !== 'pending') return 'ignored'; // a success already arrived: keep it
    await tx.query('UPDATE payment_intents SET status = $1, failure_reason = $2, updated_at = $3 WHERE id = $4', [
      'failed',
      (ev.message || 'The payment was not approved').slice(0, 200),
      nowIso(),
      intent.id
    ]);
    return 'processed';
  }

  // Success from here on.
  if (ev.amountTZS !== amount) {
    await tx.query('UPDATE payment_intents SET status = $1, failure_reason = $2, updated_at = $3 WHERE id = $4', [
      'needs_review',
      `Paid ${ev.amountTZS} TZS but ${amount} TZS was due`,
      nowIso(),
      intent.id
    ]);
    return 'amount_mismatch';
  }
  if (intent.status === 'succeeded' || intent.status === 'duplicate_paid') return 'ignored';

  if (purpose === 'subscription') return applySubscription(tx, gateway, intent, ev.gatewayRef);
  if (purpose === 'promotion') return applyPromotion(tx, gateway, intent, ev.gatewayRef);

  const b = await tx.query<any>('SELECT data FROM bookings WHERE id = $1 FOR UPDATE', [intent.booking_id]);
  const booking = b.rows[0]?.data || {};
  const already = bookingPaid(booking);
  if (booking.status === 'Cancelled' || already.paidTZS + amount > Math.round(Number(booking.amountTZS || 0))) {
    // Paid twice, or after the trip was cancelled: this money must go back to the traveler.
    const why = booking.status === 'Cancelled' ? 'Paid after the booking was cancelled' : 'Paid twice';
    await tx.query('UPDATE payment_intents SET status = $1, gateway_ref = $2, failure_reason = $3, updated_at = $4 WHERE id = $5', [
      'duplicate_paid',
      ev.gatewayRef,
      `${why}: refund due`,
      nowIso(),
      intent.id
    ]);
    await postJournal(tx, `collect:${intent.id}`, `Payment to refund ${intent.id}`, [
      { account: `gateway_cash:${gateway}`, debit: amount },
      { account: 'refunds_payable', credit: amount }
    ]);
    await insertRefund(tx, {
      bookingId: intent.booking_id,
      providerId: intent.provider_id,
      touristUserId: intent.payer_user_id,
      intent,
      amountTZS: amount,
      feeTZS: 0,
      operatorTZS: 0,
      reason: why
    });
    return 'processed';
  }

  const at = nowIso();
  await tx.query('UPDATE payment_intents SET status = $1, gateway_ref = $2, failure_reason = NULL, updated_at = $3 WHERE id = $4', [
    'succeeded',
    ev.gatewayRef,
    at,
    intent.id
  ]);
  const fee = Number(intent.fee_tzs);
  const operatorShare = Number(intent.operator_tzs);
  await postJournal(tx, `collect:${intent.id}`, `Payment for booking ${intent.booking_id}`, [
    { account: `gateway_cash:${gateway}`, debit: amount },
    { account: `operator_payable:${intent.provider_id}`, credit: operatorShare },
    { account: 'platform_fee_revenue', credit: fee }
  ]);

  // Update the booking's running totals, and keep a transactions record per payment for the app.
  const paidTZS = already.paidTZS + amount;
  const paidFeeTZS = already.paidFeeTZS + fee;
  const fullyPaid = paidTZS >= Math.round(Number(booking.amountTZS || 0));
  await tx.query('UPDATE bookings SET data = $1 WHERE id = $2', [
    JSON.stringify({ ...booking, paidTZS, paidFeeTZS, paymentStatus: fullyPaid ? 'paid' : 'deposit_paid', paymentMethod: intent.rail }),
    intent.booking_id
  ]);
  const payoutId = newId('po');
  const txRecord = {
    id: `TX-${intent.id.slice(3, 13).toUpperCase()}`,
    part: intent.meta?.part || 'full',
    bookingId: intent.booking_id,
    providerId: intent.provider_id,
    touristName: booking.touristName,
    grossTZS: amount,
    platformFeeTZS: fee,
    netTZS: operatorShare,
    paymentRail: intent.rail,
    status: 'Processing',
    payoutRef: payoutId,
    paymentRef: ev.gatewayRef,
    date: at.split('T')[0]
  };
  await tx.query('INSERT INTO transactions (id, booking_id, provider_id, data) VALUES ($1, $2, $3, $4)', [
    txRecord.id,
    intent.booking_id,
    intent.provider_id,
    JSON.stringify(txRecord)
  ]);

  // Queue the operator's share for their saved payout account.
  const acct = await tx.query<any>('SELECT rail, account, account_name FROM provider_payout_settings WHERE provider_id = $1', [
    intent.provider_id
  ]);
  const a = acct.rows[0];
  await tx.query(
    `INSERT INTO payouts (id, payment_intent_id, booking_id, provider_id, amount_tzs, rail, account, account_name, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
    [payoutId, intent.id, intent.booking_id, intent.provider_id, operatorShare, a?.rail ?? null, a?.account ?? null, a?.account_name ?? null, a ? 'pending' : 'waiting_for_account', at]
  );
  if (a) payoutsToSend.push(payoutId);
  return 'processed';
}

async function applyPayoutEvent(tx: DbQueryable, gateway: string, ev: Extract<GatewayEvent, { kind: 'payout' }>): Promise<EventResult> {
  const r = await tx.query<any>('SELECT * FROM payouts WHERE id = $1 FOR UPDATE', [ev.payoutId]);
  const p = r.rows[0];
  if (!p) return 'unknown_reference';
  // Only the payment company that holds this money may report on its payout.
  const owner = (await tx.query<any>('SELECT gateway FROM payment_intents WHERE id = $1', [p.payment_intent_id])).rows[0];
  if (!owner || owner.gateway !== gateway) return 'unknown_reference';
  // Only a payout we actually handed to them can be confirmed or failed. A report about a payout
  // that is still waiting, manual, or already settled changes nothing.
  if (p.status !== 'sending' && p.status !== 'awaiting_confirmation') return 'ignored';
  if (p.gateway_ref && ev.gatewayRef && String(p.gateway_ref) !== String(ev.gatewayRef)) return 'ignored';
  if (ev.outcome === 'sent') await markPayoutSent(tx, p, ev.gatewayRef);
  else
    await tx.query('UPDATE payouts SET status = $1, last_error = $2, updated_at = $3 WHERE id = $4', [
      'failed',
      (ev.message || 'Payout failed').slice(0, 200),
      nowIso(),
      p.id
    ]);
  return 'processed';
}

async function markPayoutSent(tx: DbQueryable, p: any, gatewayRef: string): Promise<void> {
  const gw = (await tx.query<any>('SELECT gateway FROM payment_intents WHERE id = $1', [p.payment_intent_id])).rows[0]?.gateway || 'unknown';
  await tx.query('UPDATE payouts SET status = $1, gateway_ref = $2, last_error = NULL, updated_at = $3 WHERE id = $4', [
    'sent',
    gatewayRef,
    nowIso(),
    p.id
  ]);
  await postJournal(tx, `payout:${p.id}`, `Payout to operator ${p.provider_id}`, [
    { account: `operator_payable:${p.provider_id}`, debit: Number(p.amount_tzs) },
    { account: `gateway_cash:${gw}`, credit: Number(p.amount_tzs) }
  ]);
  const t = await tx.query<any>('SELECT id, data FROM transactions WHERE booking_id = $1', [p.booking_id]);
  for (const row of t.rows) {
    await tx.query('UPDATE transactions SET data = $1 WHERE id = $2', [
      JSON.stringify({ ...row.data, status: 'Paid', payoutRef: gatewayRef || p.id }),
      row.id
    ]);
  }
}

/** Sends one queued payout. Claims it first so two workers can never send the same payout twice. */
export async function sendPayout(payoutId: string): Promise<string> {
  const adapter = getGatewayAdapter();
  if (!adapter) return 'no_gateway';
  const db = await getDb();
  const claim = await db.query<any>(
    `UPDATE payouts SET status = 'sending', attempts = attempts + 1, updated_at = $2
     WHERE id = $1 AND status IN ('pending', 'failed') AND attempts < 5 RETURNING *`,
    [payoutId, nowIso()]
  );
  const p = claim.rows[0];
  if (!p) return 'not_claimed';
  try {
    const r = await adapter.startPayout({
      payoutId: p.id,
      amountTZS: Number(p.amount_tzs),
      rail: p.rail,
      account: p.account,
      accountName: p.account_name
    });
    if (r.status === 'sent') {
      await db.transaction((tx) => markPayoutSent(tx, p, r.gatewayRef));
      return 'sent';
    }
    await db.query('UPDATE payouts SET status = $1, gateway_ref = $2, updated_at = $3 WHERE id = $4', [
      'awaiting_confirmation',
      r.gatewayRef,
      nowIso(),
      p.id
    ]);
    return 'awaiting_confirmation';
  } catch (err: any) {
    const manual = err instanceof PayoutUnsupportedError;
    await db.query('UPDATE payouts SET status = $1, last_error = $2, updated_at = $3 WHERE id = $4', [
      manual ? 'manual' : 'failed',
      String(err?.message || 'Payout failed').slice(0, 200),
      nowIso(),
      p.id
    ]);
    return manual ? 'manual' : 'failed';
  }
}

/** Called when an operator saves a payout account: payouts that were waiting for it go out now. */
export async function releaseWaitingPayouts(providerId: number): Promise<void> {
  const db = await getDb();
  const acct = (await db.query<any>('SELECT rail, account, account_name FROM provider_payout_settings WHERE provider_id = $1', [providerId])).rows[0];
  if (!acct) return;
  const r = await db.query<any>(
    `UPDATE payouts SET status = 'pending', rail = $2, account = $3, account_name = $4, updated_at = $5
     WHERE provider_id = $1 AND status = 'waiting_for_account' RETURNING id`,
    [providerId, acct.rail, acct.account, acct.account_name, nowIso()]
  );
  for (const row of r.rows) await sendPayout(row.id);
}

/** Retries failed payouts (up to 5 attempts each). Run by the scheduler. */
export async function retryPayouts(): Promise<number> {
  if (!getGatewayAdapter()) return 0;
  const db = await getDb();
  const r = await db.query<any>(
    `SELECT id FROM payouts WHERE status IN ('pending', 'failed') AND attempts < 5 AND updated_at < $1 ORDER BY created_at LIMIT 20`,
    [new Date(Date.now() - 5 * 60_000).toISOString()]
  );
  let sent = 0;
  for (const row of r.rows) if ((await sendPayout(row.id)) === 'sent') sent++;
  return sent;
}

/** Totals per account, and whether every journal balances. For admins and the daily check. */
export async function ledgerSummary() {
  const db = await getDb();
  const accounts = await db.query<any>(
    `SELECT account, SUM(debit_tzs)::bigint AS debit, SUM(credit_tzs)::bigint AS credit FROM ledger_entries GROUP BY account ORDER BY account`
  );
  const unbalanced = await db.query<any>(
    `SELECT journal_id FROM ledger_entries GROUP BY journal_id HAVING SUM(debit_tzs) <> SUM(credit_tzs)`
  );
  return {
    balanced: unbalanced.rows.length === 0,
    unbalancedJournals: unbalanced.rows.map((r) => r.journal_id),
    accounts: accounts.rows.map((r) => ({
      account: r.account,
      debitTZS: Number(r.debit),
      creditTZS: Number(r.credit),
      balanceTZS: Number(r.debit) - Number(r.credit)
    }))
  };
}

// ---------------------------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------------------------

interface RefundInput {
  bookingId: number;
  providerId: number;
  touristUserId: string | null;
  intent?: any;
  amountTZS: number;
  feeTZS: number;
  operatorTZS: number;
  reason: string;
}

/** Records money owed back to a traveler. Paid by hand from the admin desk (no refund API yet). */
export async function insertRefund(tx: DbQueryable, r: RefundInput): Promise<string> {
  let intent = r.intent;
  if (!intent && r.bookingId) {
    intent = (
      await tx.query<any>(
        `SELECT * FROM payment_intents WHERE booking_id = $1 AND status = 'succeeded' ORDER BY updated_at DESC LIMIT 1`,
        [r.bookingId]
      )
    ).rows[0];
  }
  const id = newId('rf');
  const at = nowIso();
  await tx.query(
    `INSERT INTO refunds (id, booking_id, provider_id, tourist_user_id, payment_intent_id, amount_tzs, fee_tzs, operator_tzs, reason, rail, msisdn, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', $12, $12)`,
    [id, r.bookingId, r.providerId, r.touristUserId, intent?.id ?? null, r.amountTZS, r.feeTZS, r.operatorTZS, r.reason.slice(0, 200), intent?.rail ?? null, intent?.msisdn ?? null, at]
  );
  return id;
}

/**
 * Cancelling a booking that has payments: works out the refund from the cancellation policy,
 * takes it back out of TANEXPO's fee and the operator's share (in proportion), shrinks any payout
 * not sent yet, and queues the refund. Runs inside the cancellation's transaction.
 */
export async function createCancellationRefund(
  tx: DbQueryable,
  bookingId: number,
  by: CancelledBy
): Promise<{ refundTZS: number; rule: string; share: number; refundId?: string }> {
  const row = (await tx.query<any>('SELECT provider_id, tourist_user_id, data FROM bookings WHERE id = $1 FOR UPDATE', [bookingId])).rows[0];
  if (!row) return { refundTZS: 0, rule: '', share: 0 };
  const data = row.data || {};
  const paid = bookingPaid(data);
  const { share, rule } = refundShare(by, daysUntilTrip(data.date));
  if (paid.paidTZS <= 0 || typeof data.paidTZS !== 'number') return { refundTZS: 0, rule, share };
  const split = refundSplit(paid.paidTZS, paid.paidFeeTZS, share);
  if (split.amountTZS <= 0) {
    await tx.query('UPDATE bookings SET data = $1 WHERE id = $2', [JSON.stringify({ ...data, refundTZS: 0, refundRule: rule }), bookingId]);
    return { refundTZS: 0, rule, share };
  }
  const refundId = await insertRefund(tx, {
    bookingId,
    providerId: row.provider_id,
    touristUserId: row.tourist_user_id,
    amountTZS: split.amountTZS,
    feeTZS: split.feeTZS,
    operatorTZS: split.operatorTZS,
    reason: `Cancelled by ${by}: ${rule}`
  });
  const lines: JournalLine[] = [];
  if (split.feeTZS > 0) lines.push({ account: 'platform_fee_revenue', debit: split.feeTZS });
  if (split.operatorTZS > 0) lines.push({ account: `operator_payable:${row.provider_id}`, debit: split.operatorTZS });
  lines.push({ account: 'refunds_payable', credit: split.amountTZS });
  await postJournal(tx, `refund:${refundId}`, `Refund for cancelled booking ${bookingId}`, lines);

  // Take the operator's part back from payouts that have not gone out yet. Anything already sent
  // stays as an amount the operator owes (shown on the admin desk).
  let remaining = split.operatorTZS;
  const payouts = await tx.query<any>(
    `SELECT id, amount_tzs, status FROM payouts WHERE booking_id = $1 AND status IN ('pending', 'waiting_for_account', 'manual', 'failed')
     ORDER BY created_at DESC FOR UPDATE`,
    [bookingId]
  );
  for (const p of payouts.rows) {
    if (remaining <= 0) break;
    const cut = Math.min(remaining, Number(p.amount_tzs));
    const left = Number(p.amount_tzs) - cut;
    await tx.query('UPDATE payouts SET amount_tzs = $1, status = $2, updated_at = $3 WHERE id = $4', [
      left,
      left === 0 ? 'cancelled' : p.status,
      nowIso(),
      p.id
    ]);
    remaining -= cut;
  }
  await tx.query('UPDATE bookings SET data = $1 WHERE id = $2', [
    JSON.stringify({ ...data, refundTZS: split.amountTZS, refundRule: rule, refundStatus: 'pending' }),
    bookingId
  ]);
  return { refundTZS: split.amountTZS, rule, share, refundId };
}

/** Admin: the refund was sent to the traveler (by hand, with the payment company's reference). */
export async function markRefundPaid(refundId: string, reference: string): Promise<'paid' | 'not_found' | 'not_pending'> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const r = (await tx.query<any>('SELECT * FROM refunds WHERE id = $1 FOR UPDATE', [refundId])).rows[0];
    if (!r) return 'not_found';
    if (r.status !== 'pending') return 'not_pending';
    const gw = r.payment_intent_id
      ? (await tx.query<any>('SELECT gateway FROM payment_intents WHERE id = $1', [r.payment_intent_id])).rows[0]?.gateway || 'manual'
      : 'manual';
    await tx.query('UPDATE refunds SET status = $1, reference = $2, updated_at = $3 WHERE id = $4', ['paid', reference, nowIso(), refundId]);
    await postJournal(tx, `refund_paid:${refundId}`, `Refund ${refundId} sent`, [
      { account: 'refunds_payable', debit: Number(r.amount_tzs) },
      { account: `gateway_cash:${gw}`, credit: Number(r.amount_tzs) }
    ]);
    if (String(r.reason).startsWith('Cancelled') && r.booking_id) {
      const b = (await tx.query<any>('SELECT data FROM bookings WHERE id = $1', [r.booking_id])).rows[0];
      if (b) {
        const paid = bookingPaid(b.data).paidTZS;
        await tx.query('UPDATE bookings SET data = $1 WHERE id = $2', [
          JSON.stringify({
            ...b.data,
            refundStatus: 'refunded',
            paymentStatus: Number(r.amount_tzs) >= paid ? 'refunded' : 'partially_refunded'
          }),
          r.booking_id
        ]);
      }
    }
    return 'paid';
  });
}

/** Admin: a payout was sent by hand (until the payment company's payout API is switched on). */
export async function markPayoutSentManually(payoutId: string, reference: string): Promise<'sent' | 'not_found' | 'not_allowed'> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const p = (await tx.query<any>('SELECT * FROM payouts WHERE id = $1 FOR UPDATE', [payoutId])).rows[0];
    if (!p) return 'not_found';
    if (!['manual', 'pending', 'failed'].includes(p.status) || !p.account || Number(p.amount_tzs) <= 0) return 'not_allowed';
    await markPayoutSent(tx, p, reference);
    await tx.query('UPDATE payouts SET reference = $1 WHERE id = $2', [reference, payoutId]);
    return 'sent';
  });
}

// ---------------------------------------------------------------------------------------------
// Operator plans and Sponsored spots (all of it is TANEXPO's income; no payout)
// ---------------------------------------------------------------------------------------------

async function markIntentSucceeded(tx: DbQueryable, intent: any, gatewayRef: string) {
  await tx.query('UPDATE payment_intents SET status = $1, gateway_ref = $2, failure_reason = NULL, updated_at = $3 WHERE id = $4', [
    'succeeded',
    gatewayRef,
    nowIso(),
    intent.id
  ]);
}

async function applySubscription(tx: DbQueryable, gateway: string, intent: any, gatewayRef: string): Promise<EventResult> {
  const amount = Number(intent.amount_tzs);
  const plan = (intent.meta?.plan as PlanId) || 'pro';
  const months = intent.meta?.period === 'year' ? 12 : 1;
  await markIntentSucceeded(tx, intent, gatewayRef);
  await postJournal(tx, `collect:${intent.id}`, `${plan} plan for operator ${intent.provider_id}`, [
    { account: `gateway_cash:${gateway}`, debit: amount },
    { account: 'platform_subscription_revenue', credit: amount }
  ]);
  const b = await loadBilling(tx, intent.provider_id);
  const now = new Date();
  // Renewing the same plan adds to the time left; switching plans starts the new one today.
  const current = b.plan === plan && b.planPaidUntil ? new Date(b.planPaidUntil) : now;
  const base = current > now ? current : now;
  base.setMonth(base.getMonth() + months);
  await saveBilling(tx, intent.provider_id, { ...b, plan, planPaidUntil: base.toISOString() });
  return 'processed';
}

async function applyPromotion(tx: DbQueryable, gateway: string, intent: any, gatewayRef: string): Promise<EventResult> {
  const amount = Number(intent.amount_tzs);
  const promo = (await tx.query<any>('SELECT * FROM promotions WHERE id = $1 FOR UPDATE', [intent.meta?.promotionId])).rows[0];
  await markIntentSucceeded(tx, intent, gatewayRef);
  const now = nowIso();
  const taken = promo
    ? Number(
        (
          await tx.query<any>(
            `SELECT COUNT(*)::int AS n FROM promotions WHERE slot = $1 AND status = 'active' AND ends_at > $2 AND id <> $3`,
            [promo.slot, now, promo.id]
          )
        ).rows[0]?.n || 0
      )
    : 0;
  if (!promo || taken >= PROMOTION_SLOTS_PER_ACTIVITY) {
    // Someone else took the last place while this payment was being approved: give the money back.
    await postJournal(tx, `collect:${intent.id}`, `Sponsored spot not available ${intent.id}`, [
      { account: `gateway_cash:${gateway}`, debit: amount },
      { account: 'refunds_payable', credit: amount }
    ]);
    await insertRefund(tx, {
      bookingId: 0,
      providerId: intent.provider_id,
      touristUserId: intent.payer_user_id,
      intent,
      amountTZS: amount,
      feeTZS: 0,
      operatorTZS: 0,
      reason: 'Sponsored spot was full when the payment arrived'
    });
    if (promo) await tx.query("UPDATE promotions SET status = 'refunded' WHERE id = $1", [promo.id]);
    return 'processed';
  }
  await postJournal(tx, `collect:${intent.id}`, `Sponsored spot for operator ${intent.provider_id}`, [
    { account: `gateway_cash:${gateway}`, debit: amount },
    { account: 'platform_promotion_revenue', credit: amount }
  ]);
  const ends = new Date(Date.now() + Number(promo.weeks) * 7 * 86_400_000).toISOString();
  await tx.query("UPDATE promotions SET status = 'active', starts_at = $1, ends_at = $2 WHERE id = $3", [now, ends, promo.id]);
  return 'processed';
}
