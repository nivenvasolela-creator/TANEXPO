import type { DbQueryable } from './db.js';
import {
  effectiveCommissionRate,
  effectivePlan,
  FOUNDING_MONTHS,
  planCatalog,
  type BillingState,
  type PlanId
} from '../src/utils/billing.js';

/**
 * Commission on the Free plan. COMMISSION_RATE keeps its old meaning (the standard rate);
 * the default is now 12% (it was a flat 15%).
 */
export function getFreeCommissionRate(): number {
  const raw = process.env.COMMISSION_RATE;
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) return parsed;
  }
  return 0.12;
}

/** How many of the first operators to sign up get the founding deal automatically (default 20). */
export function getFoundingAutoSlots(): number {
  const n = Number(process.env.FOUNDING_AUTO_SLOTS ?? 20);
  return Number.isInteger(n) && n >= 0 ? n : 20;
}

export function plans() {
  return planCatalog(getFreeCommissionRate());
}

export async function loadBilling(db: DbQueryable, providerId: number): Promise<BillingState> {
  const r = await db.query<any>('SELECT * FROM provider_billing WHERE provider_id = $1', [providerId]);
  const row = r.rows[0];
  return {
    plan: (row?.plan as PlanId) || 'free',
    planPaidUntil: row?.plan_paid_until || null,
    foundingUntil: row?.founding_until || null,
    commissionOverride: row?.commission_override === null || row?.commission_override === undefined ? null : Number(row.commission_override)
  };
}

export async function saveBilling(db: DbQueryable, providerId: number, b: BillingState): Promise<void> {
  await db.query(
    `INSERT INTO provider_billing (provider_id, plan, plan_paid_until, founding_until, commission_override, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (provider_id) DO UPDATE SET plan = EXCLUDED.plan, plan_paid_until = EXCLUDED.plan_paid_until,
       founding_until = EXCLUDED.founding_until, commission_override = EXCLUDED.commission_override, updated_at = EXCLUDED.updated_at`,
    [providerId, b.plan, b.planPaidUntil, b.foundingUntil, b.commissionOverride, new Date().toISOString()]
  );
}

export async function commissionRateFor(db: DbQueryable, providerId: number): Promise<number> {
  return effectiveCommissionRate(await loadBilling(db, providerId), getFreeCommissionRate());
}

/** Billing details for the operator's Plan page (and admins). */
export async function billingSummary(db: DbQueryable, providerId: number) {
  const b = await loadBilling(db, providerId);
  const now = new Date();
  const active = effectivePlan(b, now);
  return {
    plan: b.plan,
    activePlan: active,
    planPaidUntil: b.planPaidUntil,
    foundingUntil: b.foundingUntil,
    founding: !!b.foundingUntil && Date.parse(b.foundingUntil) >= now.getTime(),
    commissionOverride: b.commissionOverride,
    commissionRate: effectiveCommissionRate(b, getFreeCommissionRate(), now),
    plans: Object.values(plans())
  };
}

/** Gives a new operator the founding deal while founding places are left. */
export async function maybeEnrollFounding(db: DbQueryable, providerId: number): Promise<boolean> {
  const slots = getFoundingAutoSlots();
  if (slots <= 0) return false;
  const used = await db.query<any>('SELECT COUNT(*)::int AS n FROM provider_billing WHERE founding_until IS NOT NULL');
  if (Number(used.rows[0]?.n || 0) >= slots) return false;
  const b = await loadBilling(db, providerId);
  if (b.foundingUntil) return false;
  const until = new Date();
  until.setMonth(until.getMonth() + FOUNDING_MONTHS);
  await saveBilling(db, providerId, { ...b, foundingUntil: until.toISOString() });
  return true;
}

/** Limits that the server enforces for the operator's current plan. */
export async function planLimits(db: DbQueryable, providerId: number) {
  const b = await loadBilling(db, providerId);
  return plans()[effectivePlan(b)];
}
