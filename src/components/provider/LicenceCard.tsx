import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { useApp } from '../../context/AppContext';

interface Licence {
  authority: string | null;
  licenceClass: string | null;
  licenceNumber: string;
  issuedOn: string | null;
  expiresOn: string | null;
  daysLeft: number | null;
  state: 'valid' | 'expiring' | 'expired' | 'no_expiry';
}

/**
 * The operator's tourism licence with its expiry date. TANEXPO reminds them 60, 30 and 7 days
 * before it runs out, and the Verified badge is removed if it expires. Owner only.
 */
export const LicenceCard: React.FC<{ providerId: number; fallbackNumber?: string }> = ({ providerId, fallbackNumber }) => {
  const { apiFetch, refreshData } = useApp();
  const [allowed, setAllowed] = useState(true);
  const [licence, setLicence] = useState<Licence | null>(null);
  const [form, setForm] = useState({ licenceNumber: '', authority: '', licenceClass: '', issuedOn: '', expiresOn: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    apiFetch(`/api/providers/${providerId}/licence`)
      .then(async (r: Response) => {
        if (!live) return;
        if (r.status === 403) {
          setAllowed(false);
          return;
        }
        const d = await r.json().catch(() => ({}));
        const l: Licence | null = d.licence || null;
        setLicence(l);
        setForm({
          licenceNumber: l?.licenceNumber || (fallbackNumber && fallbackNumber !== 'TALA-PENDING-REVIEW' ? fallbackNumber : ''),
          authority: l?.authority || '',
          licenceClass: l?.licenceClass || '',
          issuedOn: l?.issuedOn || '',
          expiresOn: l?.expiresOn || ''
        });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [providerId]);

  if (!allowed) return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await apiFetch(`/api/providers/${providerId}/licence`, {
        method: 'PUT',
        body: JSON.stringify({ ...form, issuedOn: form.issuedOn || undefined })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setMsg({ ok: false, text: d.error || 'Could not save the licence.' });
      else {
        setLicence(d.licence);
        setMsg({
          ok: true,
          text: d.verificationRemoved
            ? 'Saved. Because the licence number changed, TANEXPO will check it again before your Verified badge comes back.'
            : 'Saved. We will remind you before it expires.'
        });
        void refreshData();
      }
    } catch {
      setMsg({ ok: false, text: 'No connection. Try again when you are back online.' });
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full px-3 min-h-[40px] text-xs rounded-xl border border-[#DED5C6] dark:border-[#2A3E31] bg-white dark:bg-[#101914] text-[#1F2A24] dark:text-[#EDF3EF] focus:outline-hidden';
  const label = 'text-xs font-bold text-[#284435] dark:text-[#EDF3EF]';

  return (
    <form onSubmit={save} className="bg-white dark:bg-[#152019] p-5 sm:p-8 rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] shadow-xs space-y-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="w-5 h-5 text-[#284435] dark:text-emerald-400" />
        <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF]">Tourism licence</h3>
      </div>
      {licence?.state === 'expired' && (
        <p role="alert" className="text-xs rounded-xl p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-300">
          {`Expired on ${licence.expiresOn}. Travelers no longer see you as Verified. Add the renewed licence below.`}
        </p>
      )}
      {licence?.state === 'expiring' && (
        <p className="text-xs rounded-xl p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
          {`Expires on ${licence.expiresOn} (${licence.daysLeft} days). Renew it in time to keep your Verified badge.`}
        </p>
      )}
      {licence?.state === 'valid' && <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">{`Valid until ${licence.expiresOn}.`}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="space-y-1 block">
          <span className={label}>Licence number *</span>
          <input required value={form.licenceNumber} onChange={(e) => setForm({ ...form, licenceNumber: e.target.value })} maxLength={80} className={`${field} font-mono`} />
        </label>
        <label className="space-y-1 block">
          <span className={label}>Expires on *</span>
          <input required type="date" value={form.expiresOn} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} className={field} />
        </label>
        <label className="space-y-1 block">
          <span className={label}>Issued by</span>
          <input value={form.authority} onChange={(e) => setForm({ ...form, authority: e.target.value })} maxLength={120} placeholder="As written on the licence" className={field} />
        </label>
        <label className="space-y-1 block">
          <span className={label}>Licence type or class</span>
          <input value={form.licenceClass} onChange={(e) => setForm({ ...form, licenceClass: e.target.value })} maxLength={80} placeholder="e.g. Tour operator" className={field} />
        </label>
        <label className="space-y-1 block">
          <span className={label}>Issued on</span>
          <input type="date" value={form.issuedOn} onChange={(e) => setForm({ ...form, issuedOn: e.target.value })} className={field} />
        </label>
      </div>
      {msg && (
        <p role="status" className={`text-xs flex gap-1.5 ${msg.ok ? 'text-emerald-800 dark:text-emerald-300' : 'text-red-700 dark:text-red-400'}`}>
          {msg.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{msg.text}</span>
        </p>
      )}
      <div className="flex justify-end">
        <button type="submit" disabled={busy} className="min-h-[42px] px-5 rounded-xl bg-[#284435] dark:bg-emerald-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-60">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          Save licence
        </button>
      </div>
    </form>
  );
};
