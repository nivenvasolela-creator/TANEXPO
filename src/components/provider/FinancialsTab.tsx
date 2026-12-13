import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PageHeader, DemoPaymentsBadge } from './PageHeader';
import { 
  Banknote, 
  TrendingUp, 
  DollarSign, 
  ShieldCheck, 
  Smartphone, 
  Building2, 
  CheckCircle2, 
  Clock, 
  ArrowDownRight,
  ExternalLink
} from 'lucide-react';

const MOBILE_RAILS = ['M-Pesa', 'Mixx by Yas', 'Airtel Money', 'HaloPesa'];
const BANK_RAILS = ['CRDB Bank', 'NMB Bank', 'NBC Bank', 'Other bank'];

type Payout = { rail: string; account: string; accountName: string; updatedAt: string };

export const FinancialsTab: React.FC = () => {
  const { activeProviderId, transactions, bookings, formatPrice, paymentsMode, apiFetch } = useApp();

  const pTransactions = transactions.filter((t) => t.providerId === activeProviderId);
  // Money comes from what the server stored on each booking; cancelled trips do not count.
  const pBookings = bookings.filter((b) => b.providerId === activeProviderId && b.status !== 'Cancelled');
  const grossRevenue = pBookings.reduce((sum, b) => sum + (b.amountTZS || 0), 0);
  const totalCommission = pBookings.reduce((sum, b) => sum + (b.commissionTZS || 0), 0);
  const totalNet = pBookings.reduce((sum, b) => sum + (b.netPayoutTZS || 0), 0);
  const feePct = grossRevenue > 0 ? Math.round((totalCommission / grossRevenue) * 1000) / 10 : null;

  const [payout, setPayout] = useState<Payout | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [rail, setRail] = useState('M-Pesa');
  const [account, setAccount] = useState('');
  const [accountName, setAccountName] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [otpNeeded, setOtpNeeded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const isMobileRail = MOBILE_RAILS.includes(rail);

  useEffect(() => {
    let alive = true;
    setLoaded(false);
    apiFetch(`/api/providers/${activeProviderId}/payout-settings`, {}, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : { payout: null }))
      .then((d) => {
        if (!alive) return;
        setPayout(d.payout || null);
        setEditing(!d.payout);
        setLoaded(true);
      })
      .catch(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, [activeProviderId, apiFetch]);

  const startEdit = () => {
    setRail(payout?.rail || 'M-Pesa');
    setAccount(payout?.account || '');
    setAccountName(payout?.accountName || '');
    setPassword('');
    setError('');
    setEditing(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const r = await apiFetch(`/api/providers/${activeProviderId}/payout-settings`, {
        method: 'PUT',
        body: JSON.stringify(otpNeeded ? { rail, account, accountName, password, otp: otp.trim() } : { rail, account, accountName, password })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (d.needsOtp) setOtpNeeded(true);
        setError(d.error || 'Could not save. Try again.');
        return;
      }
      setOtp('');
      setPayout(d.payout);
      setEditing(false);
      setPassword('');
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  const card = 'bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A]';
  const muted = 'text-[#6B7A72] dark:text-[#8DA195]';
  const strong = 'text-[#284435] dark:text-[#EDF3EF]';
  const input =
    'w-full px-3.5 py-3 text-[15px] rounded-2xl border border-[#DED5C6] dark:border-[#2A3E31] bg-white dark:bg-[#101914] text-[#1F2A24] dark:text-[#EDF3EF] focus:outline-hidden focus:border-[#284435]';
  const maskedAccount = (a: string) => (a.length > 4 ? `•••• ${a.slice(-4)}` : a);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Financials"
        hint="What you earn, the TANEXPO fee and payouts."
        badge={paymentsMode === 'simulated' ? <DemoPaymentsBadge /> : undefined}
      />

      {/* Three numbers, all from the amounts stored on your bookings */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className={`${card} p-4`}>
          <span className={`block text-[13px] ${muted}`}>Trip value</span>
          <span className={`block mt-1 font-serif text-xl font-bold truncate ${strong}`}>{formatPrice(grossRevenue, false)}</span>
          <span className={`block text-xs ${muted}`}>{pBookings.length} {pBookings.length === 1 ? 'booking' : 'bookings'}</span>
        </div>
        <div className={`${card} p-4`}>
          <span className={`block text-[13px] ${muted}`}>{feePct !== null ? `TANEXPO fee (${feePct}%)` : 'TANEXPO fee'}</span>
          <span className="block mt-1 font-serif text-xl font-bold truncate text-[#D97843]">{formatPrice(totalCommission, false)}</span>
        </div>
        <div className={`${card} p-4`}>
          <span className={`block text-[13px] ${muted}`}>You receive</span>
          <span className="block mt-1 font-serif text-xl font-bold truncate text-emerald-800 dark:text-emerald-400">{formatPrice(totalNet, false)}</span>
        </div>
      </div>
      {paymentsMode === 'simulated' && (
        <p className={`-mt-3 px-1 text-xs ${muted}`}>Payments are in demo mode. Amounts are test figures.</p>
      )}

      {/* Where we send your money */}
      <section className={`${card} p-5 space-y-4`}>
        <div className="flex items-center justify-between gap-3">
          <h3 className={`font-serif text-lg font-bold ${strong}`}>Payout account</h3>
          {savedNotice && (
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />
              Saved
            </span>
          )}
        </div>

        {!loaded ? (
          <p className={`text-[13px] ${muted}`}>Loading...</p>
        ) : !editing && payout ? (
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-11 h-11 rounded-2xl bg-[#FAF7F2] dark:bg-[#101914] flex items-center justify-center shrink-0">
                {MOBILE_RAILS.includes(payout.rail) ? <Smartphone className="w-5 h-5 text-[#284435] dark:text-emerald-400" /> : <Building2 className="w-5 h-5 text-[#284435] dark:text-emerald-400" />}
              </span>
              <span className="min-w-0">
                <span className={`block text-[15px] font-bold ${strong}`} data-no-translate>{payout.rail} · {maskedAccount(payout.account)}</span>
                <span className={`block text-[13px] truncate ${muted}`} data-no-translate>{payout.accountName}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={startEdit}
              className="min-h-[44px] px-4 rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] text-[14px] font-bold text-[#284435] dark:text-[#EDF3EF] cursor-pointer"
            >
              Change
            </button>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-3">
            <p className={`text-[13px] ${muted}`}>Where TANEXPO sends your money after a trip starts.</p>
            <div className="space-y-1">
              <label htmlFor="payout-rail" className={`text-[13px] font-bold ${strong}`}>Mobile money or bank</label>
              <select id="payout-rail" value={rail} onChange={(e) => { setRail(e.target.value); setAccount(''); }} className={input}>
                <optgroup label="Mobile money">
                  {MOBILE_RAILS.map((r) => <option key={r} value={r}>{r}</option>)}
                </optgroup>
                <optgroup label="Bank">
                  {BANK_RAILS.map((r) => <option key={r} value={r}>{r}</option>)}
                </optgroup>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="payout-account" className={`text-[13px] font-bold ${strong}`}>{isMobileRail ? 'Mobile money number' : 'Account number'}</label>
              <input
                id="payout-account"
                required
                inputMode={isMobileRail ? 'tel' : 'numeric'}
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                placeholder={isMobileRail ? '0754 123 456' : 'Account number'}
                className={input}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="payout-name" className={`text-[13px] font-bold ${strong}`}>Name on the account</label>
              <input id="payout-name" required value={accountName} onChange={(e) => setAccountName(e.target.value)} className={input} />
            </div>
            <div className="space-y-1">
              <label htmlFor="payout-password" className={`text-[13px] font-bold ${strong}`}>Your TANEXPO password</label>
              <input
                id="payout-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={input}
              />
              <p className={`text-xs ${muted}`}>Needed so nobody else can change where your money goes.</p>
            </div>
            {otpNeeded && (
              <div className="space-y-1.5">
                <label htmlFor="payout-otp" className={`block text-[13px] font-semibold ${strong}`}>
                  Code from your authenticator app
                </label>
                <input
                  id="payout-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  className={input}
                />
              </div>
            )}
            {error && <p role="alert" className="text-[13px] font-semibold text-red-700 dark:text-red-400">{error}</p>}
            <div className="flex gap-2">
              {payout && (
                <button type="button" onClick={() => setEditing(false)} className="min-h-[48px] px-4 rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] text-[14px] font-bold text-[#284435] dark:text-[#EDF3EF] cursor-pointer">
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="flex-1 min-h-[48px] px-4 rounded-2xl bg-[#284435] dark:bg-emerald-800 hover:bg-[#1E332A] text-white text-[14px] font-bold cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save payout account'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Transaction Ledger Table */}
      <div className="bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] shadow-xs overflow-hidden transition-colors">
        <div className="p-6 border-b border-[#F0EBE0] dark:border-[#23352A] flex items-center justify-between">
          <div>
            <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF]">
              Disbursement & Settlement Ledger
            </h3>
            <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">
              Each booking with the TANEXPO fee and what you receive
            </p>
          </div>
          <span className="text-xs text-[#6B7A72] dark:text-[#8DA195] font-semibold">
            {pTransactions.length} Transactions
          </span>
        </div>

        {pTransactions.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#6B7A72] dark:text-[#8DA195]">
            No settled transactions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#FAF7F2] dark:bg-[#101914] text-[#6B7A72] dark:text-[#8DA195] uppercase font-bold text-[10px] tracking-wider border-b border-[#E8DFC9] dark:border-[#23352A]">
                  <th className="py-3 px-4">Ref / Tx ID</th>
                  <th className="py-3 px-4">Traveler</th>
                  <th className="py-3 px-4">Gross Amount</th>
                  <th className="py-3 px-4">TANEXPO fee</th>
                  <th className="py-3 px-4">Net Payout</th>
                  <th className="py-3 px-4">Rail</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EBE0] dark:divide-[#23352A] text-[#1F2A24] dark:text-[#EDF3EF]">
                {pTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#FAF7F2]/50 dark:hover:bg-[#1A2820]/50 transition-colors">
                    <td className="py-3 px-4 font-mono font-bold text-[#284435] dark:text-emerald-400">
                      {tx.id}
                      <span className="block text-[10px] text-[#8A9790] dark:text-[#6B7A72] font-normal">{tx.payoutRef}</span>
                    </td>
                    <td className="py-3 px-4 font-medium">
                      {tx.touristName}
                    </td>
                    <td className="py-3 px-4 font-bold text-[#284435] dark:text-[#EDF3EF]">
                      {formatPrice(tx.grossTZS, false)}
                    </td>
                    <td className="py-3 px-4 text-[#D97843] font-semibold">
                      -{formatPrice(tx.platformFeeTZS, false)}
                    </td>
                    <td className="py-3 px-4 text-emerald-800 dark:text-emerald-400 font-bold">
                      {formatPrice(tx.netTZS, false)}
                    </td>
                    <td className="py-3 px-4 text-[#4D5E55] dark:text-[#A7B9B0]">
                      {tx.paymentRail}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          tx.status === 'Paid'
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                            : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-400 border-amber-200 dark:border-amber-800'
                        }`}
                      >
                        {tx.status === 'Paid' ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        )}
                        <span>{tx.status}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[#6B7A72] dark:text-[#8DA195]">
                      {tx.date}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
