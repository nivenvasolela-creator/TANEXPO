import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';
import { Booking } from '../../types';

interface Quote {
  paidTZS: number;
  refundTZS: number;
  share: number;
  rule: string;
  daysUntilTrip: number | null;
}

/**
 * Cancel a booking. Before anything changes, the server says how much comes back and why
 * (the policy depends on who cancels and how close the trip is), and the person confirms.
 */
export const CancelBookingModal: React.FC<{ booking: Booking | null; onClose: () => void }> = ({ booking, onClose }) => {
  const { apiFetch, formatPrice, updateBookingStatus, refreshPrivateData, currentUser } = useApp();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useModalAccessibility(Boolean(booking), onClose);

  useEffect(() => {
    if (!booking) return;
    setQuote(null);
    setError('');
    setLoading(true);
    apiFetch(`/api/bookings/${booking.id}/cancellation-quote`)
      .then(async (res) => {
        const d = await res.json().catch(() => ({}));
        if (res.ok) setQuote(d);
        else setError(d.error || 'Could not work out the refund.');
      })
      .catch(() => setError('No connection. Check your internet and try again.'))
      .finally(() => setLoading(false));
  }, [booking?.id]);

  if (!booking) return null;
  const isOperator = currentUser?.role === 'provider';

  const confirm = async () => {
    setBusy(true);
    setError('');
    const r = await updateBookingStatus(booking.id, 'Cancelled');
    setBusy(false);
    if (!r.ok) {
      setError(r.error || 'Could not cancel the booking.');
      return;
    }
    void refreshPrivateData();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true" aria-label="Cancel booking">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="bg-[#FAF7F2] dark:bg-[#0D1511] rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 border border-[#E8DFC9] dark:border-[#23352A] shadow-2xl focus:outline-hidden"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-serif text-xl font-bold text-[#284435] dark:text-[#EDF3EF]">Cancel this booking?</h3>
            <p className="text-xs text-[#5E6B63] dark:text-[#9FB2A6] truncate" data-no-translate>
              {booking.listingTitle} · {booking.date} · {booking.referenceCode}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="min-h-[40px] min-w-[40px] rounded-full bg-white dark:bg-[#1A2820] flex items-center justify-center cursor-pointer shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading && <Loader2 className="w-6 h-6 animate-spin text-[#D97843] mx-auto" />}

        {quote && (
          <div className="rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] p-4 space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-[#5E6B63] dark:text-[#9FB2A6]">Paid so far</span>
              <span className="font-semibold whitespace-nowrap">{formatPrice(quote.paidTZS, false)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[#5E6B63] dark:text-[#9FB2A6]">{isOperator ? 'Refunded to the traveler' : 'You get back'}</span>
              <span className="font-bold text-[#284435] dark:text-[#EDF3EF] whitespace-nowrap">{formatPrice(quote.refundTZS, false)}</span>
            </div>
            <p className="text-xs text-[#6B7A72] dark:text-[#8DA195] pt-1 border-t border-[#F0EBE0] dark:border-[#23352A]">{quote.rule}</p>
            {quote.refundTZS > 0 && (
              <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">
                Refunds go back to the mobile money number that paid, usually within 3 working days.
              </p>
            )}
            {isOperator && (
              <p className="text-xs text-amber-800 dark:text-amber-300">
                The refund comes out of your share of this booking. Cancelling hurts your rating with travelers; message them first if you can.
              </p>
            )}
          </div>
        )}

        {error && (
          <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-300 flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 min-h-[48px] rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] font-semibold cursor-pointer">
            Keep booking
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={busy || loading || !quote}
            className="flex-1 min-h-[48px] rounded-2xl bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-bold cursor-pointer flex items-center justify-center gap-2"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Yes, cancel
          </button>
        </div>
      </div>
    </div>
  );
};
