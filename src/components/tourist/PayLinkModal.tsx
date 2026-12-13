import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, Loader2, ShieldCheck, Users, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';
import type { Lead } from '../../types';

interface PayView {
  leadId: number;
  state: 'open' | 'expired' | 'booked' | 'closed' | 'no_quote';
  claimed: boolean;
  yours: boolean;
  bookingId: number | null;
  providerName: string;
  providerVerified: boolean;
  listingTitle: string;
  date: string;
  groupSize: number;
  firstName: string;
  quote: { basePrice: number; extras: { id: string; title: string; amount: number }[]; discount: number; total: number; validUntil: string; note?: string } | null;
}

/**
 * Opened from a pay link an operator sent on WhatsApp (/pay/<token>): the quote, then one button.
 * Signing in (or a 1-minute sign-up) ties the quote to the traveler's account, so they get the
 * voucher, the cancellation policy and the right to review, then the usual mobile-money checkout.
 */
export const PayLinkModal: React.FC = () => {
  const { payLinkToken, closePayLink, apiFetch, formatPrice, currentUser, isGuest, startOnboarding, refreshPrivateData, setCheckoutLead, setTouristTab, setCurrentView, logout } = useApp();
  const [view, setView] = useState<PayView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => closePayLink(), [closePayLink]);
  const dialogRef = useModalAccessibility(Boolean(payLinkToken), close);
  const signedInTourist = !isGuest && currentUser?.role === 'tourist';

  useEffect(() => {
    if (!payLinkToken) return;
    setError('');
    apiFetch(`/api/pay/${payLinkToken}`, {}, { redirectOn401: false })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (r.ok) setView(d);
        else setError(d.error || 'This link is not valid.');
      })
      .catch(() => setError('No connection. Check your internet and try again.'));
  }, [payLinkToken, currentUser?.id, apiFetch]);

  if (!payLinkToken) return null;

  const confirmAndPay = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch(`/api/pay/${payLinkToken}/claim`, { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.lead) {
        setError(d.error || 'Could not open this quote.');
        return;
      }
      await refreshPrivateData();
      setCurrentView('tourist');
      setTouristTab('requests');
      closePayLink();
      setCheckoutLead(d.lead as Lead);
    } catch {
      setError('No connection. Nothing was charged.');
    } finally {
      setBusy(false);
    }
  };

  const goToTrip = () => {
    setCurrentView('tourist');
    setTouristTab('requests');
    closePayLink();
  };

  const q = view?.quote;
  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true" aria-label="Your quote">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="bg-[#FAF7F2] dark:bg-[#0D1511] rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[92dvh] overflow-y-auto p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 border border-[#E8DFC9] dark:border-[#23352A] shadow-2xl focus:outline-hidden"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#6B7A72] dark:text-[#8DA195]">{view?.firstName ? `Karibu, ${view.firstName}` : 'Your quote'}</p>
            <h3 className="font-serif text-xl font-bold text-[#284435] dark:text-[#EDF3EF] leading-snug" data-no-translate>
              {view?.listingTitle || 'Loading...'}
            </h3>
            {view && (
              <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-[#5E6B63] dark:text-[#9FB2A6]">
                <span data-no-translate>{view.providerName}</span>
                {view.providerVerified && (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Verified
                  </span>
                )}
              </p>
            )}
          </div>
          <button type="button" onClick={close} aria-label="Close" className="min-h-[40px] min-w-[40px] rounded-full bg-white dark:bg-[#1A2820] flex items-center justify-center cursor-pointer shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {!view && !error && <Loader2 className="w-6 h-6 animate-spin text-[#D97843] mx-auto" />}

        {view && (
          <div className="flex flex-wrap gap-2 text-[13px] text-[#1F2A24] dark:text-[#EDF3EF]">
            <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A]">
              <CalendarDays className="w-3.5 h-3.5" />
              <span data-no-translate>{view.date}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A]">
              <Users className="w-3.5 h-3.5" />
              {`${view.groupSize} travelers`}
            </span>
          </div>
        )}

        {q && (
          <div className="rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] p-4 space-y-2 text-sm">
            <Row label="Trip price" value={formatPrice(q.basePrice)} />
            {q.extras.map((x) => (
              <Row key={x.id} label={x.title} value={formatPrice(x.amount)} noTranslate />
            ))}
            {q.discount > 0 && <Row label="Discount" value={`- ${formatPrice(q.discount)}`} />}
            <div className="pt-2 border-t border-[#EDE5D5] dark:border-[#23352A]">
              <Row label="Total" value={formatPrice(q.total)} strong />
            </div>
            <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">{`Valid until ${q.validUntil}`}</p>
            {q.note && (
              <p className="text-xs text-[#4A5650] dark:text-[#B5C5BB] whitespace-pre-line" data-no-translate>
                {q.note}
              </p>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        )}

        {view?.state === 'open' && (
          <div className="space-y-2">
            {currentUser?.role === 'provider' || currentUser?.role === 'admin' ? (
              <>
                <p className="text-sm text-[#4A5650] dark:text-[#B5C5BB]">You are signed in as an operator. Sign out to pay as a traveler.</p>
                <button type="button" onClick={logout} className="w-full h-12 rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] font-bold cursor-pointer">
                  Sign out
                </button>
              </>
            ) : signedInTourist ? (
              view.claimed && !view.yours ? (
                <p className="text-sm text-[#4A5650] dark:text-[#B5C5BB]">This quote is linked to another account. Sign in with that account, or ask the operator for a new link.</p>
              ) : (
                <button
                  type="button"
                  onClick={() => void confirmAndPay()}
                  disabled={busy}
                  className="w-full h-12 rounded-2xl bg-[#284435] hover:bg-[#1E332A] text-white font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  Confirm and pay
                </button>
              )
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => startOnboarding('tourist_auth')}
                  className="w-full h-12 rounded-2xl bg-[#284435] hover:bg-[#1E332A] text-white font-bold cursor-pointer"
                >
                  Sign in to confirm
                </button>
                <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">
                  A free account keeps your voucher, receipts and booking in one place. It takes a minute.
                </p>
              </>
            )}
            <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">You can pay in full or a deposit first, and you will see the cancellation policy before you pay.</p>
          </div>
        )}

        {view?.state === 'booked' && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
              This trip is booked.
            </p>
            {view.yours ? (
              <button type="button" onClick={goToTrip} className="w-full h-12 rounded-2xl bg-[#284435] text-white font-bold cursor-pointer">
                See my trip
              </button>
            ) : (
              !signedInTourist && (
                <button type="button" onClick={() => startOnboarding('tourist_auth')} className="w-full h-12 rounded-2xl bg-[#284435] text-white font-bold cursor-pointer">
                  Sign in to see it
                </button>
              )
            )}
          </div>
        )}

        {view?.state === 'expired' && <p className="text-sm text-[#4A5650] dark:text-[#B5C5BB]">This quote has ended. Ask the operator for a new one.</p>}
        {view?.state === 'closed' && <p className="text-sm text-[#4A5650] dark:text-[#B5C5BB]">This request was closed by the operator.</p>}
        {view?.state === 'no_quote' && <p className="text-sm text-[#4A5650] dark:text-[#B5C5BB]">The operator has not set a price yet.</p>}
      </div>
    </div>
  );
};

const Row: React.FC<{ label: string; value: string; strong?: boolean; noTranslate?: boolean }> = ({ label, value, strong, noTranslate }) => (
  <div className={`flex items-baseline justify-between gap-3 ${strong ? 'font-bold text-base text-[#284435] dark:text-[#E8B94A]' : 'text-[#1F2A24] dark:text-[#EDF3EF]'}`}>
    <span className={strong ? '' : 'text-[#5E6B63] dark:text-[#9FB2A6]'} {...(noTranslate ? { 'data-no-translate': true } : {})}>
      {label}
    </span>
    <span className="tabular-nums">{value}</span>
  </div>
);
