/**
 * Money rules shared by the server (which decides) and the app (which explains them).
 * The server always recomputes; nothing here is trusted when it comes from a browser.
 */

export type PlanId = 'free' | 'pro' | 'business';

export interface PlanInfo {
  id: PlanId;
  name: string;
  monthlyTZS: number;
  /** Paying for a year costs 10 months. */
  yearlyTZS: number;
  /** Commission TANEXPO keeps from each paid booking on this plan (before any founding deal). */
  commissionRate: number;
  /** Active packages allowed (null = unlimited). */
  maxActivePackages: number | null;
  /** Extra staff logins besides the owner. */
  staffSeats: number;
  /** Can download bookings and leads as a spreadsheet (CSV). */
  canExport: boolean;
  perks: string[];
}

export function planCatalog(freeRate = 0.12): Record<PlanId, PlanInfo> {
  return {
    free: {
      id: 'free',
      name: 'Free',
      monthlyTZS: 0,
      yearlyTZS: 0,
      commissionRate: freeRate,
      maxActivePackages: 5,
      staffSeats: 0,
      canExport: false,
      perks: ['Leads, quotes and bookings', 'WhatsApp alerts', 'Up to 5 active packages', 'Mobile money payments and payouts']
    },
    pro: {
      id: 'pro',
      name: 'Pro',
      monthlyTZS: 49_000,
      yearlyTZS: 490_000,
      commissionRate: Math.min(freeRate, 0.1),
      maxActivePackages: null,
      staffSeats: 0,
      canExport: true,
      perks: ['Everything in Free', 'Unlimited packages', 'Lower commission: 10%', 'Download bookings and leads (CSV)']
    },
    business: {
      id: 'business',
      name: 'Business',
      monthlyTZS: 149_000,
      yearlyTZS: 1_490_000,
      commissionRate: Math.min(freeRate, 0.08),
      maxActivePackages: null,
      staffSeats: 3,
      canExport: true,
      perks: ['Everything in Pro', 'Lowest commission: 8%', '3 staff logins', 'Priority support']
    }
  };
}

export const FOUNDING_RATE = 0.08;
export const FOUNDING_MONTHS = 12;
/** Days a lapsed plan keeps working before it falls back to Free. */
export const PLAN_GRACE_DAYS = 7;
export const PROMOTION_WEEK_TZS = 35_000;
export const PROMOTION_SLOTS_PER_ACTIVITY = 2;
export const MEDIA_SHOOT_TZS = 150_000;
/** Share of the trip paid up front when the traveler chooses "pay a deposit". */
export const DEPOSIT_RATE = 0.3;

export interface BillingState {
  plan: PlanId;
  planPaidUntil: string | null;
  foundingUntil: string | null;
  commissionOverride: number | null;
}

/** The plan that applies right now (a lapsed plan keeps working for a short grace period). */
export function effectivePlan(b: BillingState, now = new Date()): PlanId {
  if (b.plan === 'free' || !b.planPaidUntil) return 'free';
  const until = Date.parse(b.planPaidUntil) + PLAN_GRACE_DAYS * 86_400_000;
  return until >= now.getTime() ? b.plan : 'free';
}

/** Commission rate for an operator's next booking: the lowest that applies to them. */
export function effectiveCommissionRate(b: BillingState, freeRate: number, now = new Date()): number {
  if (b.commissionOverride !== null && b.commissionOverride !== undefined && Number.isFinite(b.commissionOverride)) {
    return Math.min(1, Math.max(0, b.commissionOverride));
  }
  const plans = planCatalog(freeRate);
  let rate = plans[effectivePlan(b, now)].commissionRate;
  if (b.foundingUntil && Date.parse(b.foundingUntil) >= now.getTime()) rate = Math.min(rate, FOUNDING_RATE);
  return rate;
}

/** Splits an amount into TANEXPO's fee and the operator's share (whole shillings, adds up exactly). */
export function splitAmount(amountTZS: number, rate: number): { feeTZS: number; operatorTZS: number } {
  const feeTZS = Math.round(amountTZS * rate);
  return { feeTZS, operatorTZS: amountTZS - feeTZS };
}

export type PayChoice = 'deposit' | 'full';

/**
 * How much the next payment for a booking is. A deposit is only possible as the first payment;
 * anything above the mobile-money limit is paid in several pushes (each at most `maxPerPayment`).
 * Fee and operator share are taken in proportion, and the last payment takes whatever is left so
 * the totals always match the booking exactly.
 */
export function nextPaymentPart(
  booking: { amountTZS: number; commissionTZS: number; paidTZS?: number; paidFeeTZS?: number },
  choice: PayChoice,
  maxPerPayment?: number
): { amountTZS: number; feeTZS: number; operatorTZS: number; completes: boolean } | null {
  const total = Math.round(booking.amountTZS);
  const paid = Math.round(booking.paidTZS || 0);
  const remaining = total - paid;
  if (!(remaining > 0)) return null;
  let part = remaining;
  if (choice === 'deposit' && paid === 0) part = Math.max(1, Math.round(total * DEPOSIT_RATE));
  if (maxPerPayment && part > maxPerPayment) part = maxPerPayment;
  const completes = part >= remaining;
  const totalFee = Math.round(booking.commissionTZS);
  const paidFee = Math.round(booking.paidFeeTZS || 0);
  const feeTZS = completes ? totalFee - paidFee : Math.round((totalFee * part) / total);
  return { amountTZS: part, feeTZS, operatorTZS: part - feeTZS, completes };
}

/** Whole days from today (Dar es Salaam) to the trip date; negative once the trip has started. */
export function daysUntilTrip(tripDate: string, now = new Date()): number | null {
  const t = Date.parse(`${String(tripDate).slice(0, 10)}T00:00:00+03:00`);
  if (Number.isNaN(t)) return null;
  const today = Date.parse(`${new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10)}T00:00:00+03:00`);
  return Math.round((t - today) / 86_400_000);
}

export type CancelledBy = 'traveler' | 'operator' | 'admin';

/**
 * Cancellation policy (shown to travelers before they pay):
 *  - operator or TANEXPO cancels: full refund;
 *  - traveler cancels 30+ days before the trip: full refund;
 *  - 7 to 29 days before: half back;
 *  - under 7 days: no refund.
 */
export function refundShare(by: CancelledBy, days: number | null): { share: number; rule: string } {
  if (by !== 'traveler') return { share: 1, rule: 'Cancelled by the operator or TANEXPO: full refund' };
  if (days === null || days >= 30) return { share: 1, rule: '30 or more days before the trip: full refund' };
  if (days >= 7) return { share: 0.5, rule: '7 to 29 days before the trip: half refunded' };
  return { share: 0, rule: 'Less than 7 days before the trip: no refund' };
}

/** Refund of what was paid, split back into TANEXPO's fee and the operator's share. */
export function refundSplit(paidTZS: number, paidFeeTZS: number, share: number) {
  const amountTZS = Math.round(paidTZS * share);
  const feeTZS = Math.round(paidFeeTZS * share);
  return { amountTZS, feeTZS, operatorTZS: amountTZS - feeTZS };
}
