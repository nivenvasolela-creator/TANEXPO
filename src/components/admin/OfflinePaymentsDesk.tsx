import React, { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { OfflinePayment, methodLabel } from '../provider/RecordPaymentModal';

const box = 'rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] p-4 space-y-2';
const small = 'min-h-[40px] px-3 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-60';

/**
 * Money desk > Paid to operators: payments a traveler made straight to an operator. Approving one
 * counts it on the booking and books TANEXPO's fee as owed by the operator. Check the reference
 * against what the operator or traveler can show (statement, M-Pesa SMS, receipt) first.
 */
export const OfflinePaymentsDesk: React.FC = () => {
  const { apiFetch, formatPrice } = useApp();
  const [status, setStatus] = useState<'submitted' | 'approved' | 'rejected'>('submitted');
  const [rows, setRows] = useState<OfflinePayment[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const r = await apiFetch(`/api/admin/offline-payments?status=${status}`);
      const d = await r.json().catch(() => ({}));
      if (r.ok) setRows(d.offlinePayments || []);
      else setError(d.error || 'Could not load payments.');
    } catch {
      setError('No connection.');
    }
  }, [apiFetch, status]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (id: string, action: 'approve' | 'reject') => {
    setBusy(id + action);
    setError('');
    try {
      const r = await apiFetch(`/api/admin/offline-payments/${id}/${action}`, { method: 'POST', body: JSON.stringify({ note: notes[id] || undefined }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setError(d.error || 'That did not work.');
      await load();
    } catch {
      setError('No connection.');
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <p className="text-xs text-[#6B7A72]">
        Money a traveler paid straight to the operator. Check the reference against a statement, M-Pesa message or receipt before approving. Approving counts it on the booking and adds TANEXPO's fee to what the operator owes.
      </p>
      <div className="flex gap-2">
        {(['submitted', 'approved', 'rejected'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            aria-pressed={status === s}
            className={`min-h-[36px] px-3 rounded-full text-xs font-semibold cursor-pointer border ${status === s ? 'bg-[#284435] text-white border-[#284435]' : 'border-[#E8DFC9] dark:border-[#23352A]'}`}
          >
            {s === 'submitted' ? 'To check' : s === 'approved' ? 'Approved' : 'Rejected'}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {rows.length === 0 && <p className="text-sm text-[#6B7A72]">Nothing here.</p>}
      {rows.map((o) => (
        <div key={o.id} className={box}>
          <div className="flex justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-sm truncate" data-no-translate>{o.providerName}</p>
              <p className="text-xs text-[#6B7A72]">
                <span data-no-translate>{o.booking?.referenceCode} · {o.booking?.touristName}</span>
                {` · trip ${formatPrice(o.booking?.amountTZS || 0, false)}, paid so far ${formatPrice(o.booking?.paidTZS || 0, false)}`}
              </p>
            </div>
            <p className="font-bold whitespace-nowrap">{formatPrice(o.amountTZS, false)}</p>
          </div>
          <p className="text-xs">
            {`${methodLabel(o.method)} · received ${o.paidOn}`}
            {o.reference && (
              <>
                {' · ref '}
                <span className="font-mono" data-no-translate>{o.reference}</span>
              </>
            )}
          </p>
          {o.note && <p className="text-xs text-[#6B7A72]" data-no-translate>{o.note}</p>}
          {o.status === 'approved' && o.feeTZS !== null && <p className="text-xs text-[#1F6B45]">{`Approved · TANEXPO fee ${formatPrice(o.feeTZS, false)}`}</p>}
          {o.status === 'rejected' && <p className="text-xs text-red-700 dark:text-red-400">{`Rejected: ${o.reviewNote || ''}`}</p>}
          {o.status === 'submitted' && (
            <div className="flex flex-wrap gap-2 pt-1">
              <input
                value={notes[o.id] || ''}
                onChange={(e) => setNotes({ ...notes, [o.id]: e.target.value })}
                placeholder="Note (needed to reject)"
                maxLength={300}
                className="flex-1 min-w-[160px] min-h-[40px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-[#FAF7F2] dark:bg-[#101914] px-3 text-sm"
              />
              <button type="button" disabled={!!busy} onClick={() => void act(o.id, 'approve')} className={`${small} bg-[#284435] text-white`}>
                Approve
              </button>
              <button type="button" disabled={!!busy || !(notes[o.id] || '').trim()} onClick={() => void act(o.id, 'reject')} className={`${small} border border-red-300 text-red-700 dark:text-red-400`}>
                Reject
              </button>
            </div>
          )}
        </div>
      ))}
    </>
  );
};
