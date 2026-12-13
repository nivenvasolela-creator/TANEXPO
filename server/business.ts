import express, { Request, Response } from 'express';
import crypto from 'crypto';
import { getDb, databaseTlsStatus } from './db.js';
import { backupKeyConfigured } from './backup.js';
import { totpEncryptionOn } from './totp.js';
import { requireAuth, requireRole, messageLimiter, catalogWriteLimiter, hashPassword } from './auth.js';
import { getGatewayAdapter } from './payments/gateways.js';
import { idempotencyKeyFor, readPayer, startIntent } from './payments/routes.js';
import { ledgerSummary, markPayoutSentManually, markRefundPaid } from './payments/service.js';
import { billingSummary, loadBilling, planLimits, plans, saveBilling, getFreeCommissionRate } from './billing.js';
import { effectiveCommissionRate, FOUNDING_MONTHS, DEPOSIT_RATE, MEDIA_SHOOT_TZS, PROMOTION_SLOTS_PER_ACTIVITY, PROMOTION_WEEK_TZS, type PlanId } from '../src/utils/billing.js';
import { normalizePhone, isPlausibleEmail } from './phone.js';

/*
 * How TANEXPO earns, beyond the booking commission: operator plans (Pro/Business), staff logins,
 * Sponsored spots, photo/video shoots and partner offers. Plus the admin money desk where payouts
 * and refunds are sent by hand until the payment company's payout API is switched on.
 * The server decides every price, limit and permission.
 */

export const businessRouter = express.Router();

const nowIso = () => new Date().toISOString();
const ACTIVITIES = new Set(['safari', 'beach', 'mountain', 'culture', 'city', 'marine', 'cycling', 'art', 'food']);

/** The operator business this signed-in owner runs (staff logins are refused). Answers on failure. */
async function ownedProviderId(req: Request, res: Response): Promise<number | null> {
  const user = req.authUser!;
  if (user.role !== 'provider') {
    res.status(403).json({ error: 'Only operators can do this' });
    return null;
  }
  if (user.staffOf) {
    res.status(403).json({ error: 'Only the business owner can do this' });
    return null;
  }
  const pid = Number(user.providerProfile?.providerId);
  if (!Number.isInteger(pid) || pid <= 0) {
    res.status(403).json({ error: 'No operator business on this account' });
    return null;
  }
  const db = await getDb();
  const r = await db.query<any>('SELECT owner_user_id FROM providers WHERE id = $1', [pid]);
  if (!r.rows.length || (r.rows[0].owner_user_id && r.rows[0].owner_user_id !== user.id)) {
    res.status(403).json({ error: 'Only the business owner can do this' });
    return null;
  }
  return pid;
}

/** Owner or staff of an operator business. */
function memberProviderId(req: Request): number | null {
  const user = req.authUser!;
  if (user.role !== 'provider') return null;
  const pid = Number(user.providerProfile?.providerId);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function requireGateway(res: Response): boolean {
  if (!getGatewayAdapter()) {
    res.status(503).json({ error: 'Online payments are not switched on yet' });
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Prices (public)
// ---------------------------------------------------------------------------------------------

businessRouter.get('/billing/plans', (_req: Request, res: Response) => {
  res.json({
    plans: Object.values(plans()),
    promotionWeekTZS: PROMOTION_WEEK_TZS,
    promotionSlotsPerActivity: PROMOTION_SLOTS_PER_ACTIVITY,
    mediaShootTZS: MEDIA_SHOOT_TZS,
    depositRate: DEPOSIT_RATE,
    foundingMonths: FOUNDING_MONTHS
  });
});

// ---------------------------------------------------------------------------------------------
// Operator: plan, staff, Sponsored spots, shoot requests
// ---------------------------------------------------------------------------------------------

businessRouter.get('/billing/me', requireAuth, requireRole('provider'), async (req: Request, res: Response) => {
  try {
    const pid = memberProviderId(req);
    if (!pid) {
      res.status(403).json({ error: 'No operator business on this account' });
      return;
    }
    const db = await getDb();
    const [summary, staff, promos, requests] = await Promise.all([
      billingSummary(db, pid),
      db.query<any>('SELECT id, name, email, created_at FROM users WHERE staff_of_provider = $1 ORDER BY created_at', [pid]),
      db.query<any>("SELECT id, slot, weeks, status, starts_at, ends_at FROM promotions WHERE provider_id = $1 AND status <> 'pending_payment' ORDER BY created_at DESC LIMIT 20", [pid]),
      db.query<any>('SELECT id, kind, preferred_date, note, status, created_at FROM service_requests WHERE provider_id = $1 ORDER BY created_at DESC LIMIT 20', [pid])
    ]);
    res.json({
      ...summary,
      isOwner: !req.authUser!.staffOf,
      staff: staff.rows.map((u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.created_at })),
      promotions: promos.rows.map((p) => ({ id: p.id, slot: p.slot, weeks: p.weeks, status: p.status, startsAt: p.starts_at, endsAt: p.ends_at })),
      serviceRequests: requests.rows.map((r) => ({ id: r.id, kind: r.kind, preferredDate: r.preferred_date, note: r.note, status: r.status, createdAt: r.created_at }))
    });
  } catch {
    res.status(500).json({ error: 'Could not load your plan' });
  }
});

/** Pay for Pro or Business (one month, or a year for the price of 10 months) with mobile money. */
businessRouter.post('/billing/subscribe', requireAuth, requireRole('provider'), messageLimiter, async (req: Request, res: Response) => {
  try {
    if (!requireGateway(res)) return;
    const pid = await ownedProviderId(req, res);
    if (!pid) return;
    const plan = String(req.body?.plan || '') as PlanId;
    const period = req.body?.period === 'year' ? 'year' : 'month';
    const info = plans()[plan];
    if (!info || plan === 'free') {
      res.status(400).json({ error: 'Choose the Pro or Business plan' });
      return;
    }
    const payer = readPayer(req.body);
    if ('error' in payer) {
      res.status(400).json({ error: payer.error });
      return;
    }
    const key = await idempotencyKeyFor(req, res);
    if (!key) return;
    const amount = period === 'year' ? info.yearlyTZS : info.monthlyTZS;
    await startIntent(req, res, {
      key,
      bookingId: 0,
      providerId: pid,
      rail: payer.rail,
      msisdn: payer.msisdn,
      amount,
      fee: amount,
      operatorShare: 0,
      purpose: 'subscription',
      meta: { plan, period }
    });
  } catch {
    res.status(500).json({ error: 'Could not start the payment' });
  }
});

/** Business plan: add a staff login (they can handle leads, quotes and bookings, not payouts or billing). */
businessRouter.post('/billing/staff', requireAuth, requireRole('provider'), catalogWriteLimiter, async (req: Request, res: Response) => {
  try {
    const pid = await ownedProviderId(req, res);
    if (!pid) return;
    const db = await getDb();
    const limits = await planLimits(db, pid);
    const count = Number((await db.query<any>('SELECT COUNT(*)::int AS n FROM users WHERE staff_of_provider = $1', [pid])).rows[0]?.n || 0);
    if (count >= limits.staffSeats) {
      res.status(403).json({
        error: limits.staffSeats === 0 ? 'Staff logins come with the Business plan.' : `Your plan includes ${limits.staffSeats} staff logins.`
      });
      return;
    }
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!name || name.length > 120) {
      res.status(400).json({ error: 'Name is required (max 120 characters)' });
      return;
    }
    if (email.length > 200 || !isPlausibleEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address' });
      return;
    }
    if (password.length < 10) {
      res.status(400).json({ error: 'Password must be at least 10 characters' });
      return;
    }
    const exists = await db.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [email]);
    if (exists.rows.length) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }
    const prov = (await db.query<any>('SELECT name FROM providers WHERE id = $1', [pid])).rows[0];
    const id = `usr-staff-${crypto.randomBytes(8).toString('hex')}`;
    await db.query(
      `INSERT INTO users (id, email, phone, password_hash, name, role, tourist_profile, provider_profile, created_at, staff_of_provider)
       VALUES ($1, $2, NULL, $3, $4, 'provider', NULL, $5, $6, $7)`,
      [id, email, await hashPassword(password), name, JSON.stringify({ providerId: pid, businessName: prov?.name || '', staff: true }), nowIso(), pid]
    );
    res.status(201).json({ staff: { id, name, email } });
  } catch {
    res.status(500).json({ error: 'Could not add the staff login' });
  }
});

businessRouter.delete('/billing/staff/:userId', requireAuth, requireRole('provider'), async (req: Request, res: Response) => {
  try {
    const pid = await ownedProviderId(req, res);
    if (!pid) return;
    const db = await getDb();
    const r = await db.query<any>('SELECT id FROM users WHERE id = $1 AND staff_of_provider = $2', [String(req.params.userId), pid]);
    if (!r.rows.length) {
      res.status(404).json({ error: 'Staff login not found' });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.query('DELETE FROM app_sessions WHERE user_id = $1', [r.rows[0].id]);
      await tx.query('DELETE FROM users WHERE id = $1', [r.rows[0].id]);
    });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Could not remove the staff login' });
  }
});

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Quote everything; neutralise spreadsheet formulas.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};
const toCsv = (rows: Record<string, unknown>[], cols: string[]) =>
  [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n');

/** Pro and Business: download bookings or leads as a spreadsheet (CSV). */
businessRouter.get('/billing/export/:kind', requireAuth, requireRole('provider'), async (req: Request, res: Response) => {
  try {
    const pid = memberProviderId(req);
    if (!pid) {
      res.status(403).json({ error: 'No operator business on this account' });
      return;
    }
    const db = await getDb();
    if (!(await planLimits(db, pid)).canExport) {
      res.status(403).json({ error: 'Downloads come with the Pro and Business plans.' });
      return;
    }
    const kind = String(req.params.kind).replace(/\.csv$/, '');
    let csv: string;
    if (kind === 'bookings') {
      const r = await db.query<any>('SELECT data FROM bookings WHERE provider_id = $1 ORDER BY id DESC', [pid]);
      csv = toCsv(
        r.rows.map((x) => x.data),
        ['referenceCode', 'date', 'listingTitle', 'touristName', 'status', 'amountTZS', 'commissionTZS', 'netPayoutTZS', 'paidTZS', 'paymentStatus', 'createdAt']
      );
    } else if (kind === 'leads') {
      const r = await db.query<any>('SELECT data FROM leads WHERE provider_id = $1 ORDER BY id DESC', [pid]);
      csv = toCsv(
        r.rows.map((x) => ({ ...x.data, quoteTotal: x.data?.quote?.total })),
        ['id', 'createdAt', 'listingTitle', 'touristName', 'groupSize', 'date', 'status', 'budget', 'pickupLocation', 'quoteTotal']
      );
    } else {
      res.status(404).json({ error: 'Unknown download' });
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tanexpo-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('﻿' + csv);
  } catch {
    res.status(500).json({ error: 'Could not prepare the download' });
  }
});

/** Active Sponsored spots (public): shown first in their activity, labelled "Sponsored". */
businessRouter.get('/promotions/active', async (_req: Request, res: Response) => {
  try {
    const db = await getDb();
    const r = await db.query<any>(
      `SELECT p.provider_id, p.slot, p.ends_at FROM promotions p JOIN providers pr ON pr.id = p.provider_id
       WHERE p.status = 'active' AND p.ends_at > $1 AND COALESCE(pr.data->>'hidden', 'false') <> 'true'
       ORDER BY p.starts_at`,
      [nowIso()]
    );
    res.json({ sponsored: r.rows.map((x) => ({ providerId: x.provider_id, slot: x.slot, endsAt: x.ends_at })) });
  } catch {
    res.status(500).json({ error: 'Could not load sponsored operators' });
  }
});

/** Buy a Sponsored spot at the top of an activity, 1 to 4 weeks. Verified operators only. */
businessRouter.post('/promotions', requireAuth, requireRole('provider'), messageLimiter, async (req: Request, res: Response) => {
  try {
    if (!requireGateway(res)) return;
    const pid = await ownedProviderId(req, res);
    if (!pid) return;
    const slot = String(req.body?.slot || '');
    const weeks = Number(req.body?.weeks);
    if (!ACTIVITIES.has(slot)) {
      res.status(400).json({ error: 'Choose an activity' });
      return;
    }
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 4) {
      res.status(400).json({ error: 'Choose 1 to 4 weeks' });
      return;
    }
    const db = await getDb();
    const prov = (await db.query<any>('SELECT verified, data FROM providers WHERE id = $1', [pid])).rows[0];
    if (!prov?.verified || prov.data?.hidden === true) {
      res.status(403).json({ error: 'Sponsored spots are for verified operators. Ask TANEXPO to check your TALA licence first.' });
      return;
    }
    const taken = Number(
      (await db.query<any>(`SELECT COUNT(*)::int AS n FROM promotions WHERE slot = $1 AND status = 'active' AND ends_at > $2`, [slot, nowIso()])).rows[0]?.n || 0
    );
    if (taken >= PROMOTION_SLOTS_PER_ACTIVITY) {
      res.status(409).json({ error: 'Both Sponsored spots for this activity are taken right now. Try another activity or next week.' });
      return;
    }
    const mine = await db.query(`SELECT 1 FROM promotions WHERE provider_id = $1 AND slot = $2 AND status = 'active' AND ends_at > $3`, [pid, slot, nowIso()]);
    if (mine.rows.length) {
      res.status(409).json({ error: 'You already have a Sponsored spot running in this activity.' });
      return;
    }
    const payer = readPayer(req.body);
    if ('error' in payer) {
      res.status(400).json({ error: payer.error });
      return;
    }
    const key = await idempotencyKeyFor(req, res);
    if (!key) return;
    const promotionId = `pr_${crypto.randomBytes(10).toString('hex')}`;
    await db.query(
      `INSERT INTO promotions (id, provider_id, slot, weeks, status, created_at) VALUES ($1, $2, $3, $4, 'pending_payment', $5)`,
      [promotionId, pid, slot, weeks, nowIso()]
    );
    const amount = PROMOTION_WEEK_TZS * weeks;
    await startIntent(req, res, {
      key,
      bookingId: 0,
      providerId: pid,
      rail: payer.rail,
      msisdn: payer.msisdn,
      amount,
      fee: amount,
      operatorShare: 0,
      purpose: 'promotion',
      meta: { promotionId, slot, weeks }
    });
  } catch {
    res.status(500).json({ error: 'Could not start the payment' });
  }
});

/** Ask TANEXPO for a photo/video shoot of the operator's vehicles, camp or a real trip. */
businessRouter.post('/service-requests', requireAuth, requireRole('provider'), catalogWriteLimiter, async (req: Request, res: Response) => {
  try {
    const pid = memberProviderId(req);
    if (!pid) {
      res.status(403).json({ error: 'No operator business on this account' });
      return;
    }
    const preferredDate = String(req.body?.preferredDate || '').slice(0, 10);
    const note = String(req.body?.note || '').trim().slice(0, 600);
    if (preferredDate && !/^\d{4}-\d{2}-\d{2}$/.test(preferredDate)) {
      res.status(400).json({ error: 'Choose a valid date' });
      return;
    }
    const db = await getDb();
    const open = await db.query(`SELECT 1 FROM service_requests WHERE provider_id = $1 AND status IN ('new', 'scheduled')`, [pid]);
    if (open.rows.length) {
      res.status(409).json({ error: 'You already have a shoot request open. We will call you to confirm it.' });
      return;
    }
    const id = `sr_${crypto.randomBytes(10).toString('hex')}`;
    const at = nowIso();
    await db.query(
      `INSERT INTO service_requests (id, provider_id, kind, preferred_date, note, status, created_at, updated_at) VALUES ($1, $2, 'media_shoot', $3, $4, 'new', $5, $5)`,
      [id, pid, preferredDate || null, note || null, at]
    );
    res.status(201).json({ request: { id, kind: 'media_shoot', preferredDate: preferredDate || null, note, status: 'new', createdAt: at } });
  } catch {
    res.status(500).json({ error: 'Could not send the request' });
  }
});

/** Partner offers (public, only the ones an admin switched on). */
businessRouter.get('/partner-offers', async (_req: Request, res: Response) => {
  try {
    const db = await getDb();
    const r = await db.query<any>('SELECT id, kind, name, description, url FROM partner_offers WHERE active = TRUE ORDER BY created_at');
    res.json({ offers: r.rows });
  } catch {
    res.status(500).json({ error: 'Could not load offers' });
  }
});

// ---------------------------------------------------------------------------------------------
// Admin desk
// ---------------------------------------------------------------------------------------------

const adminOnly = [requireAuth, requireRole('admin')];

businessRouter.get('/admin/desk', ...adminOnly, async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const [payouts, refunds, ledger, providers, billing, requests, offers, errors] = await Promise.all([
      db.query<any>(
        `SELECT p.*, pr.name AS provider_name FROM payouts p LEFT JOIN providers pr ON pr.id = p.provider_id
         WHERE p.status IN ('pending', 'manual', 'failed', 'waiting_for_account', 'awaiting_confirmation', 'sending')
         ORDER BY p.created_at`
      ),
      db.query<any>(
        `SELECT r.*, pr.name AS provider_name, b.data->>'referenceCode' AS booking_ref FROM refunds r
         LEFT JOIN providers pr ON pr.id = r.provider_id LEFT JOIN bookings b ON b.id = r.booking_id
         WHERE r.status = 'pending' ORDER BY r.created_at`
      ),
      ledgerSummary(),
      db.query<any>('SELECT id, name, verified FROM providers ORDER BY id'),
      db.query<any>('SELECT * FROM provider_billing'),
      db.query<any>(
        `SELECT s.*, pr.name AS provider_name, pr.data->>'phone' AS provider_phone FROM service_requests s
         LEFT JOIN providers pr ON pr.id = s.provider_id WHERE s.status IN ('new', 'scheduled') ORDER BY s.created_at`
      ),
      db.query<any>('SELECT * FROM partner_offers ORDER BY created_at'),
      db.query<any>('SELECT * FROM app_errors ORDER BY id DESC LIMIT 50')
    ]);
    const billingBy = new Map(billing.rows.map((b) => [Number(b.provider_id), b]));
    const freeRate = getFreeCommissionRate();
    const owed = ledger.accounts
      .filter((a) => a.account.startsWith('operator_payable:') && a.balanceTZS > 0)
      .map((a) => ({ providerId: Number(a.account.split(':')[1]), owesTZS: a.balanceTZS }));
    const revenue = (name: string) => -(ledger.accounts.find((a) => a.account === name)?.balanceTZS || 0);
    res.json({
      databaseTls: { kind: db.kind, ...databaseTlsStatus() },
      twoStepSecretsEncrypted: totpEncryptionOn(),
      // Rate limits key on the visitor's address. If "seenIp" is a private 10.x / 172.16-31.x /
      // 192.168.x address, the host's proxy is hiding real visitors: raise TRUST_PROXY_HOPS.
      connection: {
        seenIp: req.ip || null,
        forwardedFor: String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean).length,
        trustProxyHops: Number(req.app.get('trust proxy')) || 0
      },
      recoveryBackupReady: backupKeyConfigured(),
      payouts: payouts.rows.map((p) => ({
        id: p.id,
        bookingId: p.booking_id,
        providerId: p.provider_id,
        providerName: p.provider_name,
        amountTZS: Number(p.amount_tzs),
        rail: p.rail,
        account: p.account,
        accountName: p.account_name,
        status: p.status,
        lastError: p.last_error,
        createdAt: p.created_at
      })),
      refunds: refunds.rows.map((r) => ({
        id: r.id,
        bookingId: r.booking_id,
        bookingRef: r.booking_ref,
        providerName: r.provider_name,
        amountTZS: Number(r.amount_tzs),
        reason: r.reason,
        rail: r.rail,
        msisdn: r.msisdn,
        createdAt: r.created_at
      })),
      ledger: {
        balanced: ledger.balanced,
        commissionTZS: revenue('platform_fee_revenue'),
        subscriptionsTZS: revenue('platform_subscription_revenue'),
        promotionsTZS: revenue('platform_promotion_revenue'),
        refundsOwedTZS: revenue('refunds_payable')
      },
      operatorsOwingTZS: owed,
      operators: providers.rows.map((p) => {
        const b = billingBy.get(Number(p.id));
        const state = {
          plan: (b?.plan || 'free') as PlanId,
          planPaidUntil: b?.plan_paid_until || null,
          foundingUntil: b?.founding_until || null,
          commissionOverride: b?.commission_override === null || b?.commission_override === undefined ? null : Number(b.commission_override)
        };
        return { id: p.id, name: p.name, verified: p.verified, ...state, commissionRate: effectiveCommissionRate(state, freeRate) };
      }),
      serviceRequests: requests.rows.map((s) => ({
        id: s.id,
        providerName: s.provider_name,
        providerPhone: s.provider_phone,
        preferredDate: s.preferred_date,
        note: s.note,
        status: s.status,
        createdAt: s.created_at
      })),
      partnerOffers: offers.rows,
      errors: errors.rows
    });
  } catch {
    res.status(500).json({ error: 'Could not load the desk' });
  }
});

const readReference = (req: Request, res: Response): string | null => {
  const ref = String(req.body?.reference || '').trim();
  if (ref.length < 3 || ref.length > 100) {
    res.status(400).json({ error: 'Enter the payment reference (3 to 100 characters)' });
    return null;
  }
  return ref;
};

businessRouter.post('/admin/payouts/:id/sent', ...adminOnly, async (req: Request, res: Response) => {
  const ref = readReference(req, res);
  if (!ref) return;
  const r = await markPayoutSentManually(String(req.params.id), ref);
  if (r === 'not_found') res.status(404).json({ error: 'Payout not found' });
  else if (r === 'not_allowed') res.status(409).json({ error: 'This payout cannot be marked sent (no account yet, already sent, or nothing to pay)' });
  else res.json({ success: true });
});

businessRouter.post('/admin/refunds/:id/paid', ...adminOnly, async (req: Request, res: Response) => {
  const ref = readReference(req, res);
  if (!ref) return;
  const r = await markRefundPaid(String(req.params.id), ref);
  if (r === 'not_found') res.status(404).json({ error: 'Refund not found' });
  else if (r === 'not_pending') res.status(409).json({ error: 'This refund was already handled' });
  else res.json({ success: true });
});

/** Admin: founding deal on/off, a special commission rate, or a plan given by hand. */
businessRouter.put('/admin/providers/:id/billing', ...adminOnly, async (req: Request, res: Response) => {
  try {
    const pid = Number(req.params.id);
    if (!Number.isInteger(pid) || pid <= 0) {
      res.status(400).json({ error: 'Invalid provider ID' });
      return;
    }
    const db = await getDb();
    if (!(await db.query('SELECT 1 FROM providers WHERE id = $1', [pid])).rows.length) {
      res.status(404).json({ error: 'Provider not found' });
      return;
    }
    const b = await loadBilling(db, pid);
    const body = req.body ?? {};
    if (typeof body.founding === 'boolean') {
      if (body.founding) {
        const until = new Date();
        until.setMonth(until.getMonth() + FOUNDING_MONTHS);
        b.foundingUntil = b.foundingUntil && Date.parse(b.foundingUntil) > Date.now() ? b.foundingUntil : until.toISOString();
      } else b.foundingUntil = null;
    }
    if (body.commissionOverride === null) b.commissionOverride = null;
    else if (body.commissionOverride !== undefined) {
      const v = Number(body.commissionOverride);
      if (!Number.isFinite(v) || v < 0 || v > 0.5) {
        res.status(400).json({ error: 'Commission must be between 0 and 0.5 (50%)' });
        return;
      }
      b.commissionOverride = v;
    }
    if (body.plan !== undefined) {
      if (!['free', 'pro', 'business'].includes(body.plan)) {
        res.status(400).json({ error: 'Unknown plan' });
        return;
      }
      b.plan = body.plan;
      const months = Number(body.months ?? 1);
      if (body.plan === 'free') b.planPaidUntil = null;
      else {
        const until = new Date();
        until.setMonth(until.getMonth() + (Number.isInteger(months) && months > 0 && months <= 24 ? months : 1));
        b.planPaidUntil = until.toISOString();
      }
    }
    await saveBilling(db, pid, b);
    res.json({ success: true, billing: await billingSummary(db, pid) });
  } catch {
    res.status(500).json({ error: 'Could not update billing' });
  }
});

businessRouter.put('/admin/service-requests/:id', ...adminOnly, async (req: Request, res: Response) => {
  const status = String(req.body?.status || '');
  if (!['new', 'scheduled', 'done', 'cancelled'].includes(status)) {
    res.status(400).json({ error: 'Unknown status' });
    return;
  }
  const db = await getDb();
  const r = await db.query('UPDATE service_requests SET status = $1, updated_at = $2 WHERE id = $3 RETURNING id', [status, nowIso(), String(req.params.id)]);
  if (!r.rows.length) res.status(404).json({ error: 'Request not found' });
  else res.json({ success: true });
});

businessRouter.post('/admin/partner-offers', ...adminOnly, async (req: Request, res: Response) => {
  const kind = String(req.body?.kind || '');
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const url = String(req.body?.url || '').trim();
  if (!['insurance', 'esim', 'transfer', 'other'].includes(kind) || !name || name.length > 80 || !description || description.length > 240) {
    res.status(400).json({ error: 'Kind, name (max 80) and description (max 240) are required' });
    return;
  }
  if (!/^https:\/\/[^\s]+$/.test(url) || url.length > 500) {
    res.status(400).json({ error: 'The partner link must start with https://' });
    return;
  }
  const db = await getDb();
  const id = `po_${crypto.randomBytes(8).toString('hex')}`;
  await db.query('INSERT INTO partner_offers (id, kind, name, description, url, active, created_at) VALUES ($1, $2, $3, $4, $5, TRUE, $6)', [
    id,
    kind,
    name,
    description,
    url,
    nowIso()
  ]);
  res.status(201).json({ offer: { id, kind, name, description, url, active: true } });
});

businessRouter.put('/admin/partner-offers/:id', ...adminOnly, async (req: Request, res: Response) => {
  if (typeof req.body?.active !== 'boolean') {
    res.status(400).json({ error: 'active must be true or false' });
    return;
  }
  const db = await getDb();
  const r = await db.query('UPDATE partner_offers SET active = $1 WHERE id = $2 RETURNING id', [req.body.active, String(req.params.id)]);
  if (!r.rows.length) res.status(404).json({ error: 'Offer not found' });
  else res.json({ success: true });
});

businessRouter.delete('/admin/partner-offers/:id', ...adminOnly, async (req: Request, res: Response) => {
  const db = await getDb();
  await db.query('DELETE FROM partner_offers WHERE id = $1', [String(req.params.id)]);
  res.json({ success: true });
});

/** Admin: payouts waiting to be sent, as a spreadsheet for the bank/mobile-money bulk upload. */
businessRouter.get('/admin/desk/payouts.csv', ...adminOnly, async (_req: Request, res: Response) => {
  const db = await getDb();
  const r = await db.query<any>(
    `SELECT p.*, pr.name AS provider_name FROM payouts p LEFT JOIN providers pr ON pr.id = p.provider_id
     WHERE p.status IN ('pending', 'manual', 'failed') AND p.account IS NOT NULL AND p.amount_tzs > 0 ORDER BY p.created_at`
  );
  const csv = toCsv(
    r.rows.map((p) => ({
      payoutId: p.id,
      operator: p.provider_name,
      rail: p.rail,
      account: p.rail && /pesa|mixx|airtel|halo/i.test(p.rail) ? normalizePhone(p.account) || p.account : p.account,
      accountName: p.account_name,
      amountTZS: Number(p.amount_tzs),
      bookingId: p.booking_id,
      createdAt: p.created_at
    })),
    ['payoutId', 'operator', 'rail', 'account', 'accountName', 'amountTZS', 'bookingId', 'createdAt']
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="tanexpo-payouts-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + csv);
});
