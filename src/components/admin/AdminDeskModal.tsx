import React, { useCallback, useEffect, useState } from 'react';
import { Download, Loader2, RefreshCw, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';
import { TwoFactorCard } from '../shared/TwoFactorCard';
import { OfflinePaymentsDesk } from './OfflinePaymentsDesk';
import { WhatsAppCheck } from './WhatsAppCheck';

/**
 * Admin money desk: payouts and refunds to send by hand (until the payment company's payout API
 * is switched on), income so far, each operator's commission deal, shoot requests, partner
 * offers and recent app errors. The server re-checks the admin role on every call.
 */

interface Desk {
  recoveryBackupReady?: boolean;
  twoStepSecretsEncrypted?: boolean;
  databaseTls?: { kind: string; mode: 'verified' | 'unverified' | 'none'; source: string; fallbackReason?: string };
  payouts: { id: string; bookingId: number; providerName: string; amountTZS: number; rail: string | null; account: string | null; accountName: string | null; status: string; lastError?: string; createdAt: string }[];
  refunds: { id: string; bookingId: number; bookingRef: string; providerName: string; amountTZS: number; reason: string; rail: string; msisdn: string; createdAt: string }[];
  ledger: { balanced: boolean; commissionTZS: number; subscriptionsTZS: number; promotionsTZS: number; refundsOwedTZS: number };
  operatorsOwingTZS: { providerId: number; owesTZS: number }[];
  operators: { id: number; name: string; verified: boolean; plan: string; planPaidUntil: string | null; foundingUntil: string | null; commissionOverride: number | null; commissionRate: number }[];
  serviceRequests: { id: string; providerName: string; providerPhone: string; preferredDate: string | null; note: string; status: string; createdAt: string }[];
  partnerOffers: { id: string; kind: string; name: string; description: string; url: string; active: boolean }[];
  errors: { id: number; source: string; message: string; url: string | null; created_at: string }[];
}

type Section = 'money' | 'offline' | 'operators' | 'shoots' | 'partners' | 'whatsapp' | 'errors' | 'security';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'money', label: 'Payouts & refunds' },
  { id: 'offline', label: 'Paid to operators' },
  { id: 'operators', label: 'Commission deals' },
  { id: 'shoots', label: 'Shoots' },
  { id: 'partners', label: 'Partner offers' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'errors', label: 'Errors' },
  { id: 'security', label: 'Security' }
];

const box = 'rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] p-4 space-y-2';
const input = 'min-h-[40px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-[#FAF7F2] dark:bg-[#101914] px-3 text-sm';
const small = 'min-h-[40px] px-3 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-60';

export const AdminDeskModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { apiFetch, formatPrice } = useApp();
  const ref = useModalAccessibility(true, onClose);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [section, setSection] = useState<Section>('money');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [rates, setRates] = useState<Record<number, string>>({});
  const [offer, setOffer] = useState({ kind: 'insurance', name: '', description: '', url: '' });

  const load = useCallback(async () => {
    setError('');
    try {
      const r = await apiFetch('/api/admin/desk');
      const d = await r.json().catch(() => ({}));
      if (r.ok) setDesk(d);
      else setError(d.error || 'Could not load the desk.');
    } catch {
      setError('No connection.');
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (key: string, path: string, method: string, body?: unknown) => {
    setBusy(key);
    setError('');
    try {
      const r = await apiFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setError(d.error || 'That did not work.');
      else await load();
    } catch {
      setError('No connection.');
    } finally {
      setBusy('');
    }
  };

  const downloadPayouts = async () => {
    const r = await apiFetch('/api/admin/desk/payouts.csv');
    if (!r.ok) return;
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tanexpo-payouts.csv';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const owedBy = (id: number) => desk?.operatorsOwingTZS.find((o) => o.providerId === id)?.owesTZS || 0;

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-stretch sm:items-center justify-center sm:p-6" role="dialog" aria-modal="true" aria-label="Money desk">
      <div
        ref={ref}
        tabIndex={-1}
        className="bg-[#FAF7F2] dark:bg-[#0D1511] sm:rounded-3xl w-full max-w-3xl max-h-[100dvh] sm:max-h-[92dvh] flex flex-col overflow-hidden border border-[#E8DFC9] dark:border-[#23352A] focus:outline-hidden"
      >
        <div className="p-4 bg-white dark:bg-[#152019] border-b border-[#E8DFC9] dark:border-[#23352A] flex items-center justify-between gap-3 shrink-0">
          <h3 className="font-serif text-xl font-bold text-[#284435] dark:text-[#EDF3EF]">Money desk</h3>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => void load()} aria-label="Refresh" className="min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center cursor-pointer">
              <RefreshCw className="w-4 h-4" />
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="min-h-[40px] min-w-[40px] rounded-full bg-[#FAF7F2] dark:bg-[#1A2820] flex items-center justify-center cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto px-4 py-2 shrink-0" data-no-swipe>
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSection(s.id)}
              aria-pressed={section === s.id}
              className={`shrink-0 min-h-[36px] px-3 rounded-full text-xs font-semibold cursor-pointer ${
                section === s.id ? 'bg-[#284435] text-white' : 'bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="overflow-y-auto flex-1 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-4">
          {error && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {error}
            </p>
          )}
          {!desk && !error && <Loader2 className="w-6 h-6 animate-spin text-[#D97843]" />}

          {desk && section === 'money' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  ['Commission earned', desk.ledger.commissionTZS],
                  ['Plans', desk.ledger.subscriptionsTZS],
                  ['Sponsored', desk.ledger.promotionsTZS],
                  ['Refunds to send', desk.ledger.refundsOwedTZS]
                ].map(([label, v]) => (
                  <div key={label as string} className={box}>
                    <span className="block text-[11px] text-[#6B7A72] dark:text-[#8DA195]">{label}</span>
                    <span className="block font-bold whitespace-nowrap">{formatPrice(v as number, false)}</span>
                  </div>
                ))}
              </div>
              {!desk.ledger.balanced && <p className="text-sm font-bold text-red-700">The books do not balance. Stop sending money and check the ledger.</p>}

              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold">{`Refunds to send (${desk.refunds.length})`}</h4>
              </div>
              {desk.refunds.length === 0 && <p className="text-sm text-[#6B7A72]">Nothing to refund.</p>}
              {desk.refunds.map((r) => (
                <div key={r.id} className={box}>
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <span className="font-semibold" data-no-translate>
                      {r.bookingRef} · {r.providerName}
                    </span>
                    <span className="font-bold whitespace-nowrap">{formatPrice(r.amountTZS, false)}</span>
                  </div>
                  <p className="text-sm" data-no-translate>
                    {r.rail} {r.msisdn}
                  </p>
                  <p className="text-xs text-[#6B7A72]">{r.reason}</p>
                  <div className="flex gap-2">
                    <input
                      className={`${input} flex-1 min-w-0`}
                      placeholder="Mobile money reference"
                      value={refs[r.id] || ''}
                      onChange={(e) => setRefs((p) => ({ ...p, [r.id]: e.target.value }))}
                      aria-label="Refund reference"
                    />
                    <button
                      type="button"
                      disabled={busy === r.id}
                      onClick={() => send(r.id, `/api/admin/refunds/${encodeURIComponent(r.id)}/paid`, 'POST', { reference: refs[r.id] || '' })}
                      className={`${small} bg-[#284435] text-white`}
                    >
                      Mark sent
                    </button>
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between gap-2 pt-2">
                <h4 className="font-bold">{`Payouts to operators (${desk.payouts.length})`}</h4>
                <button type="button" onClick={downloadPayouts} className={`${small} border border-[#E8DFC9] dark:border-[#23352A] flex items-center gap-1.5`}>
                  <Download className="w-4 h-4" /> CSV
                </button>
              </div>
              {desk.payouts.length === 0 && <p className="text-sm text-[#6B7A72]">No payouts waiting.</p>}
              {desk.payouts.map((p) => (
                <div key={p.id} className={box}>
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <span className="font-semibold" data-no-translate>
                      {p.providerName}
                    </span>
                    <span className="font-bold whitespace-nowrap">{formatPrice(p.amountTZS, false)}</span>
                  </div>
                  {p.account ? (
                    <p className="text-sm" data-no-translate>
                      {p.rail} {p.account} · {p.accountName}
                    </p>
                  ) : (
                    <p className="text-sm text-amber-800 dark:text-amber-300">The operator has not saved a payout account yet.</p>
                  )}
                  <p className="text-xs text-[#6B7A72]">{`Status: ${p.status}${p.lastError ? ` · ${p.lastError}` : ''}`}</p>
                  {p.account && (
                    <div className="flex gap-2">
                      <input
                        className={`${input} flex-1 min-w-0`}
                        placeholder="Mobile money or bank reference"
                        value={refs[p.id] || ''}
                        onChange={(e) => setRefs((x) => ({ ...x, [p.id]: e.target.value }))}
                        aria-label="Payout reference"
                      />
                      <button
                        type="button"
                        disabled={busy === p.id}
                        onClick={() => send(p.id, `/api/admin/payouts/${encodeURIComponent(p.id)}/sent`, 'POST', { reference: refs[p.id] || '' })}
                        className={`${small} bg-[#284435] text-white`}
                      >
                        Mark sent
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}

          {desk && section === 'operators' && (
            <>
              <p className="text-xs text-[#6B7A72]">Founding = 8% for 12 months. A special rate overrides everything (e.g. 0.05 for 5%).</p>
              {desk.operators.map((o) => (
                <div key={o.id} className={box}>
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <span className="font-semibold" data-no-translate>
                      {o.name}
                    </span>
                    <span className="font-bold">{`${Math.round(o.commissionRate * 1000) / 10}%`}</span>
                  </div>
                  <p className="text-xs text-[#6B7A72]">
                    {`Plan: ${o.plan}${o.foundingUntil ? ' · founding' : ''}${o.commissionOverride !== null ? ' · special rate' : ''}${owedBy(o.id) > 0 ? ` · owes ${formatPrice(owedBy(o.id), false)}` : ''}`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy === `f${o.id}`}
                      onClick={() => send(`f${o.id}`, `/api/admin/providers/${o.id}/billing`, 'PUT', { founding: !o.foundingUntil })}
                      className={`${small} border border-[#E8DFC9] dark:border-[#23352A]`}
                    >
                      {o.foundingUntil ? 'Remove founding' : 'Give founding'}
                    </button>
                    <input
                      className={`${input} w-24`}
                      inputMode="decimal"
                      placeholder="0.10"
                      value={rates[o.id] ?? (o.commissionOverride !== null ? String(o.commissionOverride) : '')}
                      onChange={(e) => setRates((r) => ({ ...r, [o.id]: e.target.value }))}
                      aria-label="Special rate"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = (rates[o.id] ?? '').trim();
                        void send(`r${o.id}`, `/api/admin/providers/${o.id}/billing`, 'PUT', { commissionOverride: v === '' ? null : Number(v) });
                      }}
                      className={`${small} bg-[#284435] text-white`}
                    >
                      Save rate
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}

          {desk && section === 'shoots' && (
            <>
              {desk.serviceRequests.length === 0 && <p className="text-sm text-[#6B7A72]">No shoot requests.</p>}
              {desk.serviceRequests.map((s) => (
                <div key={s.id} className={box}>
                  <p className="text-sm font-semibold" data-no-translate>
                    {s.providerName} {s.providerPhone ? `· ${s.providerPhone}` : ''}
                  </p>
                  <p className="text-xs text-[#6B7A72]" data-no-translate>
                    {s.preferredDate || 'Any date'} · {s.note}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(['scheduled', 'done', 'cancelled'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={s.status === st}
                        onClick={() => send(s.id + st, `/api/admin/service-requests/${encodeURIComponent(s.id)}`, 'PUT', { status: st })}
                        className={`${small} border border-[#E8DFC9] dark:border-[#23352A]`}
                      >
                        {st === 'scheduled' ? 'Scheduled' : st === 'done' ? 'Done' : 'Cancel'}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}

          {desk && section === 'partners' && (
            <>
              <form
                className={box}
                onSubmit={(e) => {
                  e.preventDefault();
                  void send('offer', '/api/admin/partner-offers', 'POST', offer).then(() => setOffer({ kind: 'insurance', name: '', description: '', url: '' }));
                }}
              >
                <p className="text-xs text-[#6B7A72]">Only add partners you have a signed referral deal with. Travelers see these after paying.</p>
                <select className={input} value={offer.kind} onChange={(e) => setOffer({ ...offer, kind: e.target.value })} aria-label="Kind">
                  <option value="insurance">Travel insurance</option>
                  <option value="esim">eSIM / data</option>
                  <option value="transfer">Airport transfer</option>
                  <option value="other">Other</option>
                </select>
                <input className={`${input} w-full`} placeholder="Name" value={offer.name} onChange={(e) => setOffer({ ...offer, name: e.target.value })} aria-label="Name" />
                <input className={`${input} w-full`} placeholder="One line for travelers" value={offer.description} onChange={(e) => setOffer({ ...offer, description: e.target.value })} aria-label="Description" />
                <input className={`${input} w-full`} placeholder="https://partner-link" value={offer.url} onChange={(e) => setOffer({ ...offer, url: e.target.value })} aria-label="Link" />
                <button type="submit" className={`${small} bg-[#284435] text-white`}>
                  Add offer
                </button>
              </form>
              {desk.partnerOffers.map((o) => (
                <div key={o.id} className={box}>
                  <p className="text-sm font-semibold" data-no-translate>
                    {o.name} · {o.kind}
                  </p>
                  <p className="text-xs text-[#6B7A72] break-all" data-no-translate>
                    {o.url}
                  </p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => send(o.id, `/api/admin/partner-offers/${o.id}`, 'PUT', { active: !o.active })} className={`${small} border border-[#E8DFC9] dark:border-[#23352A]`}>
                      {o.active ? 'Switch off' : 'Switch on'}
                    </button>
                    <button type="button" onClick={() => send(o.id, `/api/admin/partner-offers/${o.id}`, 'DELETE')} className={`${small} text-red-700`}>
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}

          {section === 'security' && desk?.databaseTls && (
            <div className={box}>
              <p className="font-semibold text-sm">Database connection</p>
              {desk.databaseTls.kind !== 'postgres' ? (
                <p className="text-sm text-[#6B7A72]">Built-in database on this server (no network connection to protect).</p>
              ) : desk.databaseTls.mode === 'verified' ? (
                <p className="text-sm text-[#1F6B45] dark:text-[#7FD3A4]">Encrypted and the database's certificate is checked.</p>
              ) : desk.databaseTls.mode === 'unverified' ? (
                <p className="text-sm text-[#B4591A]">
                  Encrypted, but the database's certificate is NOT checked
                  {desk.databaseTls.fallbackReason ? ' (the check failed, so the server continued without it)' : ''}. Set{' '}
                  <span className="font-mono" data-no-translate>DATABASE_CA_CERT</span> or ask Claude to look at it.
                </p>
              ) : (
                <p className="text-sm text-[#B4591A]">Not encrypted. Only acceptable for a database on the same machine.</p>
              )}
            </div>
          )}
          {section === 'security' && desk && (
            <div className={box}>
              <p className="font-semibold text-sm">Two-step login secrets</p>
              {desk.twoStepSecretsEncrypted ? (
                <p className="text-sm text-[#1F6B45] dark:text-[#7FD3A4]">Stored encrypted.</p>
              ) : (
                <p className="text-sm text-[#B4591A]">
                  Stored without encryption. Set <span className="font-mono" data-no-translate>BACKUP_ENCRYPTION_KEY</span> (or{' '}
                  <span className="font-mono" data-no-translate>TOTP_ENCRYPTION_KEY</span>) on the server.
                </p>
              )}
            </div>
          )}
          {section === 'security' && desk && <RecoveryBackupCard ready={Boolean(desk.recoveryBackupReady)} />}
          {section === 'security' && <TwoFactorCard />}
          {section === 'whatsapp' && <WhatsAppCheck />}
          {section === 'offline' && <OfflinePaymentsDesk />}

          {desk && section === 'errors' && (
            <>
              {desk.errors.length === 0 && <p className="text-sm text-[#6B7A72]">No errors recorded.</p>}
              {desk.errors.map((e) => (
                <div key={e.id} className={box}>
                  <p className="text-xs text-[#6B7A72]" data-no-translate>
                    {new Date(e.created_at).toLocaleString('en-GB')} · {e.source}
                  </p>
                  <p className="text-sm break-words" data-no-translate>
                    {e.message}
                  </p>
                  {e.url && (
                    <p className="text-xs text-[#6B7A72] break-all" data-no-translate>
                      {e.url}
                    </p>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/** Encrypted full backup (accounts, bookings, payments, ledger). Restore steps: docs/BACKUPS.md. */
const RecoveryBackupCard: React.FC<{ ready: boolean }> = ({ ready }) => {
  const { apiFetch } = useApp();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const download = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await apiFetch('/api/admin/backup/full', { method: 'POST', body: JSON.stringify({ password }) });
      if (!r.ok) {
        setMsg(((await r.json().catch(() => ({}))) as any).error || 'Backup failed.');
        return;
      }
      const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'tanexpo-recovery.txbk';
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      setPassword('');
      setMsg('Downloaded. Keep it somewhere safe, away from the key.');
    } catch {
      setMsg('No connection.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={box}>
      <p className="font-semibold text-sm">Recovery backup</p>
      {ready ? (
        <>
          <p className="text-xs text-[#6B7A72]">
            Everything needed to bring TANEXPO back if the database is lost: accounts, bookings, payments, the ledger. The file is encrypted; photos and videos are not included. Take one before every update and at least once a week.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
              autoComplete="current-password"
              className={`${input} flex-1 min-w-[160px]`}
            />
            <button type="button" disabled={busy || !password} onClick={() => void download()} className={`${small} bg-[#284435] text-white`}>
              Download
            </button>
          </div>
        </>
      ) : (
        <p className="text-xs text-[#B4591A]">
          Not switched on. Set <span className="font-mono" data-no-translate>BACKUP_ENCRYPTION_KEY</span> on the server (a long random phrase kept in a password manager), then reload.
        </p>
      )}
      {msg && <p className="text-xs" role="status">{msg}</p>}
    </div>
  );
};
