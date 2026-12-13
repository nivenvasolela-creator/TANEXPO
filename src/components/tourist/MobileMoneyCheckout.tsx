import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Smartphone, X, AlertTriangle, Ticket } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';
import { Booking } from '../../types';
import { DEPOSIT_RATE, nextPaymentPart, PayChoice } from '../../utils/billing';
import { PartnerOffers } from './PartnerOffers';

/**
 * Real mobile-money checkout (PAYMENTS_GATEWAY=mock or azampay).
 * The server decides the amount from the booking; this screen only picks the network and number,
 * starts a payment request ("push" to the phone) and waits for the payment company's answer.
 */

const NETWORKS = ['M-Pesa', 'Mixx by Yas', 'Airtel Money', 'HaloPesa'] as const;
type Network = (typeof NETWORKS)[number];

interface Intent {
  id: string;
  bookingId: number;
  status: string;
  amountTZS: number;
  rail: string;
  msisdnMasked: string;
  failureReason?: string;
  gateway: string;
  part?: string;
}

const POLL_MS = 3000;
const POLL_LIMIT_MS = 3 * 60 * 1000;

function newKey(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Accepts 0754 123 456, 754123456, +255 754 123 456, 255754123456. */
function toE164(input: string): string | null {
  const digits = input.replace(/[^\d]/g, '');
  let local = '';
  if (digits.startsWith('255') && digits.length === 12) local = digits.slice(3);
  else if (digits.startsWith('0') && digits.length === 10) local = digits.slice(1);
  else if (digits.length === 9) local = digits;
  if (!/^[67]\d{8}$/.test(local)) return null;
  return `+255${local}`;
}

export const MobileMoneyCheckout: React.FC = () => {
  const {
    checkoutLead,
    setCheckoutLead,
    ensureBookingForLead,
    refreshPrivateData,
    apiFetch,
    formatPrice,
    currentUser,
    paymentGateway,
    setActiveVoucher,
    bookings
  } = useApp();

  const [network, setNetwork] = useState<Network>('M-Pesa');
  const [phone, setPhone] = useState(currentUser?.phone || '');
  const [step, setStep] = useState<'details' | 'waiting' | 'success' | 'failed'>('details');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [intent, setIntent] = useState<Intent | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [choice, setChoice] = useState<PayChoice>('full');
  const keyRef = useRef<string>(newKey());
  const pollRef = useRef<number | null>(null);
  const startedRef = useRef<number>(0);

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const close = () => {
    stopPolling();
    setCheckoutLead(null);
    if (step === 'success' || step === 'waiting') void refreshPrivateData();
  };

  const dialogRef = useModalAccessibility(Boolean(checkoutLead), close);

  useEffect(() => () => stopPolling(), []);

  if (!checkoutLead) return null;

  const existingBooking = bookings.find((b) => b.leadId === checkoutLead.id && b.status !== 'Cancelled');
  const totalTZS = existingBooking?.amountTZS ?? checkoutLead.quote?.total ?? 0;
  const paidSoFar = existingBooking?.paidTZS ?? 0;
  const canDeposit = paidSoFar === 0 && totalTZS > 0;
  const part = nextPaymentPart(
    { amountTZS: totalTZS, commissionTZS: existingBooking?.commissionTZS ?? 0, paidTZS: paidSoFar, paidFeeTZS: existingBooking?.paidFeeTZS ?? 0 },
    canDeposit ? choice : 'full'
  );
  const amountTZS = intent?.amountTZS ?? part?.amountTZS ?? 0;
  const isBalance = paidSoFar > 0;

  const handleResult = (it: Intent) => {
    setIntent(it);
    if (it.status === 'succeeded') {
      stopPolling();
      setStep('success');
      void refreshPrivateData();
    } else if (it.status === 'failed') {
      stopPolling();
      setError(it.failureReason || 'The payment was not completed.');
      setStep('failed');
    } else if (it.status === 'needs_review' || it.status === 'duplicate_paid') {
      stopPolling();
      setError('We received a payment that needs a manual check. Our team will contact you; do not pay again.');
      setStep('failed');
    }
  };

  const startPolling = (id: string) => {
    stopPolling();
    startedRef.current = Date.now();
    pollRef.current = window.setInterval(async () => {
      if (Date.now() - startedRef.current > POLL_LIMIT_MS) {
        stopPolling();
        setError('No answer from your phone yet. If money left your account, it will show here soon; otherwise try again.');
        setStep('failed');
        return;
      }
      try {
        const res = await apiFetch(`/api/payments/intents/${encodeURIComponent(id)}`);
        if (!res.ok) return;
        const d = await res.json();
        if (d.intent) handleResult(d.intent);
      } catch {
        /* keep waiting; a slow network is normal */
      }
    }, POLL_MS);
  };

  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const msisdn = toE164(phone);
    if (!msisdn) {
      setError('Enter a Tanzanian mobile number, e.g. 0754 123 456');
      return;
    }
    setBusy(true);
    try {
      const b = await ensureBookingForLead(checkoutLead.id);
      if (!b.booking) {
        setError(b.error || 'Could not create the booking.');
        return;
      }
      setBooking(b.booking);
      const res = await apiFetch('/api/payments/intents', {
        method: 'POST',
        headers: { 'Idempotency-Key': keyRef.current },
        body: JSON.stringify({ bookingId: b.booking.id, rail: network, msisdn, choice: canDeposit ? choice : 'full' })
      });
      const d = await res.json().catch(() => ({}));
      if (res.status === 409 && d.intent) {
        // A request is already waiting on the phone: wait for that one instead of sending another.
        setIntent(d.intent);
        setStep('waiting');
        startPolling(d.intent.id);
        return;
      }
      if (!res.ok || !d.intent) {
        setError(d.error || 'Could not start the payment.');
        keyRef.current = newKey();
        return;
      }
      if (d.intent.status === 'failed') {
        setIntent(d.intent);
        setError(d.intent.failureReason || 'The payment company refused the request.');
        setStep('failed');
        return;
      }
      setIntent(d.intent);
      setStep('waiting');
      startPolling(d.intent.id);
    } catch {
      setError('No connection. Check your internet and try again.');
    } finally {
      setBusy(false);
    }
  };

  const tryAgain = () => {
    stopPolling();
    keyRef.current = newKey();
    setIntent(null);
    setError('');
    setStep('details');
  };

  const testAnswer = async (action: 'approve' | 'decline') => {
    if (!intent) return;
    try {
      const res = await apiFetch(`/api/payments/mock/${encodeURIComponent(intent.id)}/${action}`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (d.intent) handleResult(d.intent);
    } catch {
      /* polling will pick it up */
    }
  };

  const viewVoucher = () => {
    const paid = bookings.find((b) => b.id === (booking?.id ?? intent?.bookingId)) || booking;
    stopPolling();
    setCheckoutLead(null);
    if (paid) setActiveVoucher(paid);
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Pay with mobile money"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative bg-[#FAF7F2] dark:bg-[#0D1511] rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl border border-[#E8DFC9] dark:border-[#23352A] focus:outline-hidden"
      >
        <div className="p-5 bg-white dark:bg-[#152019] border-b border-[#E8DFC9] dark:border-[#23352A] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h3 className="font-serif text-xl font-bold text-[#284435] dark:text-[#EDF3EF]">Pay with mobile money</h3>
            <p className="text-xs text-[#5E6B63] dark:text-[#9FB2A6] truncate" data-no-translate>
              {checkoutLead.listingTitle} · {checkoutLead.providerName}
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] rounded-full bg-[#FAF7F2] dark:bg-[#1A2820] text-[#1F2A24] dark:text-[#EDF3EF] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4">
          <div className="space-y-1">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">Trip total</span>
              <span className="text-lg font-bold text-[#284435] dark:text-[#EDF3EF] whitespace-nowrap">{formatPrice(totalTZS, false)}</span>
            </div>
            {isBalance && (
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-[#5E6B63] dark:text-[#9FB2A6]">Already paid</span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">{formatPrice(paidSoFar, false)}</span>
              </div>
            )}
          </div>

          {step === 'details' && canDeposit && (
            <fieldset>
              <legend className="text-sm font-semibold text-[#1F2A24] dark:text-[#EDF3EF] mb-2">How much now?</legend>
              <div className="grid grid-cols-2 gap-2">
                {(['full', 'deposit'] as const).map((c) => {
                  const amt = c === 'full' ? totalTZS : Math.max(1, Math.round(totalTZS * DEPOSIT_RATE));
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setChoice(c)}
                      aria-pressed={choice === c}
                      className={`min-h-[56px] rounded-xl border px-2 py-2 text-left cursor-pointer ${
                        choice === c
                          ? 'border-[#284435] bg-[#284435] text-white dark:border-[#9FD3B4] dark:bg-[#9FD3B4] dark:text-[#0D1511]'
                          : 'border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] text-[#1F2A24] dark:text-[#EDF3EF]'
                      }`}
                    >
                      <span className="block text-xs font-semibold">{c === 'full' ? 'Pay in full' : 'Pay a 30% deposit'}</span>
                      <span className="block text-sm font-bold whitespace-nowrap">{formatPrice(amt, false)}</span>
                    </button>
                  );
                })}
              </div>
              {choice === 'deposit' && (
                <p className="text-xs text-[#5E6B63] dark:text-[#9FB2A6] mt-2">Pay the rest from My Requests any time before the trip.</p>
              )}
            </fieldset>
          )}

          {paymentGateway === 'mock' && (
            <p className="text-xs rounded-xl px-3 py-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300">
              Test mode: no real money moves.
            </p>
          )}

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-300 flex gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 'details' && (
            <form onSubmit={pay} className="space-y-4">
              <fieldset>
                <legend className="text-sm font-semibold text-[#1F2A24] dark:text-[#EDF3EF] mb-2">Network</legend>
                <div className="grid grid-cols-2 gap-2">
                  {NETWORKS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setNetwork(n)}
                      aria-pressed={network === n}
                      className={`min-h-[44px] rounded-xl border text-sm font-semibold cursor-pointer ${
                        network === n
                          ? 'border-[#284435] bg-[#284435] text-white dark:border-[#9FD3B4] dark:bg-[#9FD3B4] dark:text-[#0D1511]'
                          : 'border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] text-[#1F2A24] dark:text-[#EDF3EF]'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </fieldset>
              <label className="block">
                <span className="text-sm font-semibold text-[#1F2A24] dark:text-[#EDF3EF]">Phone number</span>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0754 123 456"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] px-3 text-base text-[#1F2A24] dark:text-[#EDF3EF]"
                />
              </label>
              <p className="text-xs text-[#5E6B63] dark:text-[#9FB2A6]">
                You will get a prompt on this phone. Enter your PIN there to approve. TANEXPO never asks for your PIN.
              </p>
              <details className="text-xs text-[#5E6B63] dark:text-[#9FB2A6]">
                <summary className="cursor-pointer font-semibold">Cancellation policy</summary>
                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                  <li>If the operator cancels: you get everything back.</li>
                  <li>You cancel 30 or more days before the trip: everything back.</li>
                  <li>7 to 29 days before: half back.</li>
                  <li>Less than 7 days before: no refund.</li>
                </ul>
              </details>
              <button
                type="submit"
                disabled={busy || amountTZS <= 0}
                className="w-full min-h-[48px] rounded-2xl bg-[#D97843] hover:bg-[#C2672F] disabled:opacity-60 text-white font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Smartphone className="w-5 h-5" />}
                {busy ? 'Sending request…' : isBalance ? `Pay balance ${formatPrice(amountTZS, false)}` : `Pay ${formatPrice(amountTZS, false)}`}
              </button>
            </form>
          )}

          {step === 'waiting' && intent && (
            <div className="text-center space-y-3 py-2">
              <Loader2 className="w-10 h-10 mx-auto animate-spin text-[#D97843]" />
              <p className="font-semibold text-[#1F2A24] dark:text-[#EDF3EF]">Approve on your phone</p>
              <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">
                {`Check ${intent.msisdnMasked} for the ${intent.rail} prompt and enter your PIN.`}
              </p>
              <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">The prompt can take up to a minute to arrive. Keep this screen open.</p>
              {paymentGateway === 'mock' && (
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => testAnswer('approve')}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#284435] text-white font-semibold cursor-pointer"
                  >
                    Test: approve
                  </button>
                  <button
                    type="button"
                    onClick={() => testAnswer('decline')}
                    className="flex-1 min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] text-[#1F2A24] dark:text-[#EDF3EF] font-semibold cursor-pointer"
                  >
                    Test: decline
                  </button>
                </div>
              )}
            </div>
          )}

          {step === 'success' && (
            <div className="text-center space-y-3 py-2">
              <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-600" />
              <p className="font-semibold text-lg text-[#1F2A24] dark:text-[#EDF3EF]">
                {intent?.part === 'deposit' ? 'Deposit received' : 'Payment received'}
              </p>
              <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">
                {intent?.part === 'deposit' || intent?.part === 'instalment'
                  ? 'Your trip is booked. Pay the rest from My Requests before the trip.'
                  : 'Your trip is booked. The operator has been told.'}
              </p>
              <button
                type="button"
                onClick={viewVoucher}
                className="w-full min-h-[48px] rounded-2xl bg-[#284435] text-white font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Ticket className="w-5 h-5" /> View voucher
              </button>
              <PartnerOffers />
            </div>
          )}

          {step === 'failed' && (
            <button
              type="button"
              onClick={tryAgain}
              className="w-full min-h-[48px] rounded-2xl bg-[#D97843] text-white font-bold cursor-pointer"
            >
              Try again
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
