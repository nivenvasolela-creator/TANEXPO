import crypto from 'crypto';
import { getDb, type DbQueryable } from '../db.js';
import { getGatewayAdapter, PayoutUnsupportedError, type GatewayEvent } from './gateways.js';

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
 *   refunds_payable             a traveler paid twice for one booking: must be refunded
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
    createdAt: row.created_at
  };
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
      outcome = await applyPayoutEvent(tx, ev);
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

  const paid = await tx.query('SELECT id FROM transactions WHERE booking_id = $1 LIMIT 1', [intent.booking_id]);
  if (paid.rows.length) {
    // The booking was already paid through another request: this money must go back to the traveler.
    await tx.query('UPDATE payment_intents SET status = $1, gateway_ref = $2, failure_reason = $3, updated_at = $4 WHERE id = $5', [
      'duplicate_paid',
      ev.gatewayRef,
      'Booking was already paid: refund due',
      nowIso(),
      intent.id
    ]);
    await postJournal(tx, `collect:${intent.id}`, `Duplicate payment ${intent.id}`, [
      { account: `gateway_cash:${gateway}`, debit: amount },
      { account: 'refunds_payable', credit: amount }
    ]);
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

  // Mark the booking paid, and keep the existing transactions record that the rest of the app reads.
  const b = await tx.query<any>('SELECT data FROM bookings WHERE id = $1', [intent.booking_id]);
  const booking = b.rows[0]?.data || {};
  await tx.query('UPDATE bookings SET data = $1 WHERE id = $2', [
    JSON.stringify({ ...booking, paymentStatus: 'paid', paymentMethod: intent.rail }),
    intent.booking_id
  ]);
  const payoutId = newId('po');
  const txRecord = {
    id: `TX-${intent.id.slice(3, 13).toUpperCase()}`,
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

async function applyPayoutEvent(tx: DbQueryable, ev: Extract<GatewayEvent, { kind: 'payout' }>): Promise<EventResult> {
  const r = await tx.query<any>('SELECT * FROM payouts WHERE id = $1 FOR UPDATE', [ev.payoutId]);
  const p = r.rows[0];
  if (!p) return 'unknown_reference';
  if (p.status === 'sent') return 'ignored';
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
