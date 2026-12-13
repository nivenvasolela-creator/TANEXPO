import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Smartphone, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';

/**
 * Small mobile-money sheet for operator purchases (plans, Sponsored spots). The server sets the
 * price from `body`; this sheet only picks the network and number, sends the push to the phone
 * and waits for the payment company's answer.
 */

const NETWORKS = ['M-Pesa', 'Mixx by Yas', 'Airtel Money', 'HaloPesa'] as const;
const POLL_MS = 3000;
const POLL_LIMIT_MS = 3 * 60 * 1000;

export interface PayRequest {
  title: string;
  subtitle?: string;
  amountTZS: number;
  endpoint: string;
  body: Record<string, unknown>;
  successText: string;
}

function newKey(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function toE164(input: string): string | null {
  const digits = input.replace(/[^\d]/g, '');
  let local = '';
  if (digits.startsWith('255') && digits.length === 12) local = digits.slice(3);
  else if (digits.startsWith('0') && digits.length === 10) local = digits.slice(1);
  else if (digits.length === 9) local = digits;
  if (!/^[67]\d{8}$/.test(local)) return null;
  return `+255${local}`;
}

export const MobileMoneyPay: React.FC<{ request: PayRequest | null; onClose: (paid: boolean) => void }> = ({ request, onClose }) => {
  const { apiFetch, formatPrice, currentUser, paymentGateway } = useApp();
  const [network, setNetwork] = useState<string>('M-Pesa');
  const [phone, setPhone] = useState(currentUser?.phone || '');
  const [step, setStep] = useState<'details' | 'waiting' | 'success' | 'failed'>('details');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [intentId, setIntentId] = useState<string | null>(null);
  const [masked, setMasked] = useState('');
  const keyRef = useRef(newKey());
  const pollRef = useRef<number | null>(null);

  const stop = () => {
    if (pollRef.current !== null) window.clearInterval(pollRef.current);
    pollRef.current = null;
  };
  const close = () => {
    stop();
    onClose(step === 'success');
  };
  const dialogRef = useModalAccessibility(Boolean(request), close);

  useEffect(() => {
    if (!request) return;
    setStep('details');
    setError('');
    setIntentId(null);
    keyRef.current = newKey();
  }, [request]);
  useEffect(() => () => stop(), []);

  if (!request) return null;

  const handle = (it: any) => {
    if (it.status === 'succeeded') {
      stop();
      setStep('success');
    } else if (it.status === 'failed') {
      stop();
      setError(it.failureReason || 'The payment was not completed.');
      setStep('failed');
    } else if (it.status === 'needs_review' || it.status === 'duplicate_paid') {
      stop();
      setError('We received a payment that needs a manual check. Our team will contact you; do not pay again.');
      setStep('failed');
    }
  };

  const poll = (id: string) => {
    stop();
    const started = Date.now();
    pollRef.current = window.setInterval(async () => {
      if (Date.now() - started > POLL_LIMIT_MS) {
        stop();
        setError('No answer from your phone yet. If money left your account, it will show here soon; otherwise try again.');
        setStep('failed');
        return;
      }
      try {
        const r = await apiFetch(`/api/payments/intents/${encodeURIComponent(id)}`);
        if (r.ok) handle((await r.json()).intent || {});
      } catch {
        /* keep waiting */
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
      const r = await apiFetch(request.endpoint, {
        method: 'POST',
        headers: { 'Idempotency-Key': keyRef.current },
        body: JSON.stringify({ ...request.body, rail: network, msisdn })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.intent) {
        setError(d.error || 'Could not start the payment.');
        keyRef.current = newKey();
        return;
      }
      setIntentId(d.intent.id);
      setMasked(d.intent.msisdnMasked || '');
      if (d.intent.status === 'failed') {
        handle(d.intent);
        return;
      }
      setStep('waiting');
      poll(d.intent.id);
    } catch {
      setError('No connection. Check your internet and try again.');
    } finally {
      setBusy(false);
    }
  };

  const testAnswer = async (action: 'approve' | 'decline') => {
    if (!intentId) return;
    try {
      const r = await apiFetch(`/api/payments/mock/${encodeURIComponent(intentId)}/${action}`, { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (d.intent) handle(d.intent);
    } catch {
      /* polling picks it up */
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true" aria-label={request.title}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="bg-[#FAF7F2] dark:bg-[#0D1511] rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[92dvh] overflow-y-auto p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 border border-[#E8DFC9] dark:border-[#23352A] shadow-2xl focus:outline-hidden"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-serif text-xl font-bold text-[#284435] dark:text-[#EDF3EF]">{request.title}</h3>
            {request.subtitle && <p className="text-xs text-[#5E6B63] dark:text-[#9FB2A6]">{request.subtitle}</p>}
          </div>
          <button type="button" onClick={close} aria-label="Close" className="min-h-[40px] min-w-[40px] rounded-full bg-white dark:bg-[#1A2820] flex items-center justify-center cursor-pointer shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">To pay</span>
          <span className="text-2xl font-bold text-[#284435] dark:text-[#EDF3EF] whitespace-nowrap">{formatPrice(request.amountTZS, false)}</span>
        </div>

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
                      : 'border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019]'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
            <label className="block">
              <span className="text-sm font-semibold">Phone number</span>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0754 123 456"
                className="mt-1 w-full min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] px-3 text-base"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[48px] rounded-2xl bg-[#D97843] hover:bg-[#C2672F] disabled:opacity-60 text-white font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Smartphone className="w-5 h-5" />}
              {busy ? 'Sending request…' : `Pay ${formatPrice(request.amountTZS, false)}`}
            </button>
          </form>
        )}

        {step === 'waiting' && (
          <div className="text-center space-y-3 py-2">
            <Loader2 className="w-10 h-10 mx-auto animate-spin text-[#D97843]" />
            <p className="font-semibold">Approve on your phone</p>
            <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">{`Check ${masked} for the ${network} prompt and enter your PIN.`}</p>
            {paymentGateway === 'mock' && (
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => testAnswer('approve')} className="flex-1 min-h-[44px] rounded-xl bg-[#284435] text-white font-semibold cursor-pointer">
                  Test: approve
                </button>
                <button type="button" onClick={() => testAnswer('decline')} className="flex-1 min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] font-semibold cursor-pointer">
                  Test: decline
                </button>
              </div>
            )}
          </div>
        )}

        {step === 'success' && (
          <div className="text-center space-y-3 py-2">
            <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-600" />
            <p className="font-semibold text-lg">Payment received</p>
            <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">{request.successText}</p>
            <button type="button" onClick={close} className="w-full min-h-[48px] rounded-2xl bg-[#284435] text-white font-bold cursor-pointer">
              Done
            </button>
          </div>
        )}

        {step === 'failed' && (
          <button
            type="button"
            onClick={() => {
              keyRef.current = newKey();
              setError('');
              setStep('details');
            }}
            className="w-full min-h-[48px] rounded-2xl bg-[#D97843] text-white font-bold cursor-pointer"
          >
            Try again
          </button>
        )}
      </div>
    </div>
  );
};
