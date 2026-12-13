import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';
import { Booking } from '../../types';

export interface OfflinePayment {
  id: string;
  bookingId: number;
  amountTZS: number;
  method: 'cash' | 'bank' | 'mobile_money' | 'card' | 'other';
  reference: string | null;
  paidOn: string;
  note: string | null;
  status: 'submitted' | 'approved' | 'rejected' | 'withdrawn';
  feeTZS: number | null;
  reviewNote: string | null;
  createdAt: string;
  providerName?: string;
  booking?: { referenceCode: string | null; touristName: string | null; amountTZS: number; paidTZS: number; status: string | null; date: string | null };
}

export const PAYMENT_METHODS: { id: OfflinePayment['method']; label: string }[] = [
  { id: 'cash', label: 'Cash' },
  { id: 'bank', label: 'Bank transfer' },
  { id: 'mobile_money', label: 'Mobile money' },
  { id: 'card', label: 'Card machine' },
  { id: 'other', label: 'Other' }
];
export const methodLabel = (m: string) => PAYMENT_METHODS.find((x) => x.id === m)?.label || m;

/** "Paid via offline_bank" and friends, in plain words. */
export function paidViaLabel(method?: string): string {
  if (!method) return '';
  return method.startsWith('offline_') ? `${methodLabel(method.slice(8))} (to you)` : method;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * The operator records money the traveler paid them directly (cash, bank, M-Pesa to their own
 * number). It only counts once TANEXPO checks it; the server decides the fee and the totals.
 */
export const RecordPaymentModal: React.FC<{ booking: Booking | null; waitingTZS: number; onClose: () => void; onSaved: () => void }> = ({
  booking,
  waitingTZS,
  onClose,
  onSaved
}) => {
  const { apiFetch, formatPrice } = useApp();
  const dialogRef = useModalAccessibility(Boolean(booking), onClose);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<OfflinePayment['method']>('cash');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const unpaid = booking ? Math.max(0, Math.round(booking.amountTZS - (booking.paidTZS || 0) - waitingTZS)) : 0;

  useEffect(() => {
    if (!booking) return;
    setAmount(unpaid > 0 ? String(unpaid) : '');
    setMethod('cash');
    setReference('');
    setPaidOn(today());
    setNote('');
    setError('');
    setDone(false);
  }, [booking?.id]);

  if (!booking) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const amountTZS = Number(amount.replace(/[^\d]/g, ''));
    if (!amountTZS) {
      setError('Enter the amount you received.');
      return;
    }
    if (method !== 'cash' && !reference.trim()) {
      setError('Add the transaction or bank reference so TANEXPO can check it.');
      return;
    }
    setBusy(true);
    try {
      const r = await apiFetch(`/api/bookings/${booking.id}/offline-payments`, {
        method: 'POST',
        body: JSON.stringify({ amountTZS, method, reference: reference.trim() || undefined, paidOn, note: note.trim() || undefined })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setError(d.error || 'Could not record the payment.');
      else {
        setDone(true);
        onSaved();
      }
    } catch {
      setError('No connection. Recording a payment needs the internet; try again when you are back online.');
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] px-3 text-sm text-[#1F2A24] dark:text-[#EDF3EF]';

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true" aria-label="Record a payment">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="bg-[#FAF7F2] dark:bg-[#0D1511] rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[92dvh] overflow-y-auto p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 border border-[#E8DFC9] dark:border-[#23352A] shadow-2xl focus:outline-hidden"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-serif text-xl font-bold text-[#284435] dark:text-[#EDF3EF]">Record a payment</h3>
            <p className="text-xs text-[#5E6B63] dark:text-[#9FB2A6] truncate">
              <span data-no-translate>{booking.touristName} · {booking.referenceCode}</span>
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="min-h-[40px] min-w-[40px] rounded-full bg-white dark:bg-[#1A2820] flex items-center justify-center cursor-pointer shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {done ? (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-sm text-emerald-900 dark:text-emerald-200 flex gap-2">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>Sent to TANEXPO for checking. The booking shows it as paid once it is approved, usually within a day.</span>
            </div>
            <button type="button" onClick={onClose} className="w-full min-h-[48px] rounded-2xl bg-[#284435] text-white font-bold cursor-pointer">
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-xs text-[#5E6B63] dark:text-[#9FB2A6]">
              For money the traveler paid you directly. TANEXPO checks it before it counts, and the TANEXPO fee on it is added to what you owe.
            </p>
            <div className="text-xs flex justify-between gap-3 rounded-xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] p-3">
              <span className="text-[#5E6B63] dark:text-[#9FB2A6]">Still unpaid</span>
              <span className="font-semibold whitespace-nowrap">{formatPrice(unpaid, false)}</span>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Amount received (TZS)</span>
              <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
            </label>
            <div className="space-y-1">
              <span className="text-xs font-semibold block">How was it paid?</span>
              <div className="flex flex-wrap gap-2">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMethod(m.id)}
                    aria-pressed={method === m.id}
                    className={`min-h-[40px] px-3 rounded-full text-sm border cursor-pointer ${
                      method === m.id
                        ? 'bg-[#284435] text-white border-[#284435]'
                        : 'bg-white dark:bg-[#152019] border-[#E8DFC9] dark:border-[#23352A]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">{method === 'cash' ? 'Receipt number (optional)' : 'Transaction or bank reference'}</span>
              <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} className={field} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Date received</span>
              <input type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} className={field} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Note (optional)</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={field} />
            </label>
            {error && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-300 flex gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[48px] rounded-2xl bg-[#284435] hover:bg-[#1E332A] disabled:opacity-60 text-white font-bold cursor-pointer flex items-center justify-center gap-2"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              Send for checking
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
