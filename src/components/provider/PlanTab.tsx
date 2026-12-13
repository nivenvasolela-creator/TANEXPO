import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Camera, Check, Download, Loader2, Megaphone, Trash2, UserPlus, Users } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from './PageHeader';
import { MobileMoneyPay, PayRequest } from '../shared/MobileMoneyPay';
import { categories } from '../../data/initialData';
import type { PlanInfo, PlanId } from '../../utils/billing';

interface BillingMe {
  plan: PlanId;
  activePlan: PlanId;
  planPaidUntil: string | null;
  foundingUntil: string | null;
  founding: boolean;
  commissionOverride: number | null;
  commissionRate: number;
  plans: PlanInfo[];
  isOwner: boolean;
  staff: { id: number; name: string; email: string; createdAt: string }[];
  promotions: { id: string; slot: string; weeks: number; status: string; startsAt: string | null; endsAt: string | null }[];
  serviceRequests: { id: string; kind: string; preferredDate: string | null; note: string; status: string; createdAt: string }[];
}

const card = 'bg-white dark:bg-[#152019] rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] p-5 space-y-3';
const btn = 'min-h-[44px] px-4 rounded-xl font-semibold text-sm cursor-pointer disabled:opacity-60';
const input = 'w-full min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-[#FAF7F2] dark:bg-[#101914] px-3 text-base';

const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/**
 * Operator "Plan & growth": what TANEXPO charges them and why, paid plans, Sponsored spots,
 * photo/video shoots, staff logins and spreadsheet downloads. The server decides every price.
 */
export const PlanTab: React.FC = () => {
  const { apiFetch, formatPrice, providers, activeProviderId, paymentGateway } = useApp();
  const provider = providers.find((p) => p.id === activeProviderId);
  const [me, setMe] = useState<BillingMe | null>(null);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState<'month' | 'year'>('month');
  const [pay, setPay] = useState<PayRequest | null>(null);
  const [slot, setSlot] = useState('safari');
  const [weeks, setWeeks] = useState(1);
  const [shootDate, setShootDate] = useState('');
  const [shootNote, setShootNote] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const canPay = paymentGateway !== 'none';

  const load = useCallback(async () => {
    try {
      const r = await apiFetch('/api/billing/me');
      const d = await r.json().catch(() => ({}));
      if (r.ok) setMe(d);
      else setError(d.error || 'Could not load your plan.');
    } catch {
      setError('No connection. Check your internet and try again.');
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!me) {
    return (
      <div className="space-y-4">
        <PageHeader title="Plan & growth" hint="Your commission, plan and ways to get more bookings." />
        {error ? <p className="text-sm text-red-700">{error}</p> : <Loader2 className="w-6 h-6 animate-spin text-[#D97843]" />}
      </div>
    );
  }

  const active = me.plans.find((p) => p.id === me.activePlan)!;
  const promoPrice = 35_000;
  const shootPrice = 150_000;
  const openShoot = me.serviceRequests.find((r) => r.status === 'new' || r.status === 'scheduled');
  const livePromos = me.promotions.filter((p) => p.status === 'active');

  const download = async (kind: 'bookings' | 'leads') => {
    setNotice('');
    const r = await apiFetch(`/api/billing/export/${kind}.csv`);
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setNotice(d.error || 'Could not download.');
      return;
    }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tanexpo-${kind}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const requestShoot = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('shoot');
    setNotice('');
    const r = await apiFetch('/api/service-requests', { method: 'POST', body: JSON.stringify({ preferredDate: shootDate || undefined, note: shootNote }) });
    const d = await r.json().catch(() => ({}));
    setBusy('');
    if (!r.ok) setNotice(d.error || 'Could not send the request.');
    else {
      setShootNote('');
      setNotice('Request sent. We will call you to confirm the date.');
      void load();
    }
  };

  const addStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('staff');
    setNotice('');
    const r = await apiFetch('/api/billing/staff', { method: 'POST', body: JSON.stringify({ name: staffName, email: staffEmail, password: staffPassword }) });
    const d = await r.json().catch(() => ({}));
    setBusy('');
    if (!r.ok) setNotice(d.error || 'Could not add the staff login.');
    else {
      setStaffName('');
      setStaffEmail('');
      setStaffPassword('');
      setNotice('Staff login added. Share the email and password with them privately.');
      void load();
    }
  };

  const removeStaff = async (id: number) => {
    if (!window.confirm('Remove this staff login? They will be signed out.')) return;
    const r = await apiFetch(`/api/billing/staff/${id}`, { method: 'DELETE' });
    if (r.ok) void load();
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Plan & growth" hint="Your commission, plan and ways to get more bookings." />
      <MobileMoneyPay
        request={pay}
        onClose={(paid) => {
          setPay(null);
          if (paid) void load();
        }}
      />

      {notice && (
        <p role="status" className="text-sm rounded-xl px-3 py-2 bg-[#EAF3EC] dark:bg-emerald-950/40 border border-[#CDE3D4] dark:border-emerald-800">
          {notice}
        </p>
      )}

      {/* What TANEXPO charges */}
      <section className={card}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF]">{`${active.name} plan`}</h3>
          <span className="text-2xl font-bold text-[#D97843]">{pct(me.commissionRate)}</span>
        </div>
        <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">
          TANEXPO keeps this share of each booking paid through the app. You get the rest. Leads, quotes and WhatsApp alerts are free.
        </p>
        {me.founding && (
          <p className="text-sm flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
            <BadgeCheck className="w-4 h-4 shrink-0" />
            {`Founding operator: 8% until ${day(me.foundingUntil)}. Thank you for joining early.`}
          </p>
        )}
        {me.commissionOverride !== null && (
          <p className="text-sm text-emerald-800 dark:text-emerald-300">You have a special rate agreed with TANEXPO.</p>
        )}
        {me.activePlan !== 'free' && me.planPaidUntil && (
          <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">{`Paid until ${day(me.planPaidUntil)}.`}</p>
        )}
      </section>

      {/* Plans */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF]">Plans</h3>
          <div className="flex rounded-xl border border-[#E8DFC9] dark:border-[#23352A] overflow-hidden text-xs font-semibold" role="group" aria-label="Billing period">
            {(['month', 'year'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                aria-pressed={period === p}
                className={`px-3 min-h-[36px] cursor-pointer ${period === p ? 'bg-[#284435] text-white' : 'bg-white dark:bg-[#152019]'}`}
              >
                {p === 'month' ? 'Monthly' : 'Yearly (2 months free)'}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {me.plans.map((p) => {
            const price = period === 'year' ? p.yearlyTZS : p.monthlyTZS;
            const current = p.id === me.activePlan;
            return (
              <div key={p.id} className={`${card} ${current ? 'ring-2 ring-[#D97843]' : ''}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <h4 className="font-bold text-base">{p.name}</h4>
                  <span className="text-sm font-semibold">{`${pct(p.commissionRate)} commission`}</span>
                </div>
                <p className="text-xl font-bold text-[#284435] dark:text-[#EDF3EF]">
                  {price === 0 ? 'Free' : `${formatPrice(price, false)} / ${period === 'year' ? 'year' : 'month'}`}
                </p>
                <ul className="space-y-1 text-sm text-[#4D5E55] dark:text-[#A7B9B0]">
                  {p.perks.map((perk) => (
                    <li key={perk} className="flex gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{perk}</span>
                    </li>
                  ))}
                </ul>
                {p.id !== 'free' && me.isOwner && (
                  <button
                    type="button"
                    disabled={!canPay}
                    onClick={() =>
                      setPay({
                        title: `${p.name} plan`,
                        subtitle: period === 'year' ? 'One year' : 'One month',
                        amountTZS: price,
                        endpoint: '/api/billing/subscribe',
                        body: { plan: p.id, period },
                        successText: `${p.name} is on. Your new commission applies to bookings from now on.`
                      })
                    }
                    className={`${btn} w-full ${current ? 'border border-[#284435] text-[#284435] dark:text-[#EDF3EF]' : 'bg-[#D97843] hover:bg-[#C2672F] text-white'}`}
                  >
                    {current ? 'Extend' : `Choose ${p.name}`}
                  </button>
                )}
                {current && p.id === 'free' && <p className="text-xs font-semibold text-[#D97843]">Your plan</p>}
              </div>
            );
          })}
        </div>
        {!canPay && <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">Paid plans open when mobile money payments are switched on.</p>}
        {!me.founding && me.commissionOverride === null && (
        <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">
          A plan only pays for itself if you take bookings through TANEXPO. Rule of thumb: Pro saves money once you take more than about 2.5 million TZS a month.
        </p>
        )}
      </section>

      {/* Sponsored */}
      <section className={card}>
        <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF] flex items-center gap-2">
          <Megaphone className="w-5 h-5 text-[#D97843]" /> Sponsored spot
        </h3>
        <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">
          {`Show your business first, marked "Sponsored", when travelers browse an activity. ${formatPrice(promoPrice, false)} a week. Only 2 spots per activity, so it stays useful to travelers.`}
        </p>
        {livePromos.map((p) => (
          <p key={p.id} className="text-sm text-emerald-800 dark:text-emerald-300">
            {`Running in ${categories.find((c) => c.id === p.slot)?.label || p.slot} until ${day(p.endsAt)}.`}
          </p>
        ))}
        {!provider?.verified ? (
          <p className="text-sm text-amber-800 dark:text-amber-300">Sponsored spots are for verified operators. Add your TALA licence in Profile first.</p>
        ) : me.isOwner ? (
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2">
            <select value={slot} onChange={(e) => setSlot(e.target.value)} className={input} aria-label="Activity">
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className={input} aria-label="Weeks">
              {[1, 2, 3, 4].map((w) => (
                <option key={w} value={w}>
                  {w === 1 ? '1 week' : `${w} weeks`}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!canPay}
              onClick={() =>
                setPay({
                  title: 'Sponsored spot',
                  subtitle: `${categories.find((c) => c.id === slot)?.label || slot} · ${weeks === 1 ? '1 week' : `${weeks} weeks`}`,
                  amountTZS: promoPrice * weeks,
                  endpoint: '/api/promotions',
                  body: { slot, weeks },
                  successText: 'Your Sponsored spot is live now.'
                })
              }
              className={`${btn} bg-[#D97843] hover:bg-[#C2672F] text-white whitespace-nowrap`}
            >
              {`Pay ${formatPrice(promoPrice * weeks, false)}`}
            </button>
          </div>
        ) : null}
      </section>

      {/* Photo shoot */}
      <section className={card}>
        <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF] flex items-center gap-2">
          <Camera className="w-5 h-5 text-[#D97843]" /> Professional photos and video
        </h3>
        <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">
          {`Good photos get more quote requests. Our photographer shoots your vehicles, camp and team in Arusha or Dar es Salaam: ${formatPrice(shootPrice, false)}, paid on the day. We call you to agree the date.`}
        </p>
        {openShoot ? (
          <p className="text-sm text-emerald-800 dark:text-emerald-300">
            {openShoot.status === 'scheduled' ? 'Your shoot is scheduled. We will remind you the day before.' : 'Request received. We will call you to confirm the date.'}
          </p>
        ) : (
          <form onSubmit={requestShoot} className="space-y-2">
            <label className="block text-sm font-semibold">
              Preferred date (optional)
              <input type="date" value={shootDate} onChange={(e) => setShootDate(e.target.value)} className={`${input} mt-1`} />
            </label>
            <label className="block text-sm font-semibold">
              What should we shoot?
              <textarea
                value={shootNote}
                onChange={(e) => setShootNote(e.target.value)}
                maxLength={500}
                rows={2}
                placeholder="e.g. Two Land Cruisers, our camp near Karatu, the guides"
                className={`${input} mt-1 py-2`}
              />
            </label>
            <button type="submit" disabled={busy === 'shoot'} className={`${btn} bg-[#284435] text-white`}>
              Request a shoot
            </button>
          </form>
        )}
      </section>

      {/* Staff */}
      <section className={card}>
        <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF] flex items-center gap-2">
          <Users className="w-5 h-5 text-[#D97843]" /> Staff logins
        </h3>
        <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">
          Staff can answer leads, send quotes and manage bookings. They cannot change payouts, billing or your profile.
        </p>
        {me.staff.map((s) => (
          <div key={s.id} className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate" data-no-translate>
              {s.name} · {s.email}
            </span>
            {me.isOwner && (
              <button type="button" onClick={() => removeStaff(s.id)} aria-label={`Remove ${s.name}`} className="min-h-[40px] min-w-[40px] flex items-center justify-center text-red-700 cursor-pointer">
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        ))}
        {active.staffSeats === 0 ? (
          <p className="text-sm text-[#6B7A72] dark:text-[#8DA195]">Staff logins come with the Business plan.</p>
        ) : me.isOwner && me.staff.length < active.staffSeats ? (
          <form onSubmit={addStaff} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input value={staffName} onChange={(e) => setStaffName(e.target.value)} placeholder="Name" required className={input} aria-label="Staff name" />
            <input type="email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} placeholder="Email" required className={input} aria-label="Staff email" />
            <input
              type="password"
              value={staffPassword}
              onChange={(e) => setStaffPassword(e.target.value)}
              placeholder="Password (10+ characters)"
              minLength={10}
              required
              autoComplete="new-password"
              className={input}
              aria-label="Staff password"
            />
            <button type="submit" disabled={busy === 'staff'} className={`${btn} bg-[#284435] text-white sm:col-span-3 flex items-center justify-center gap-2`}>
              <UserPlus className="w-4 h-4" /> Add staff login
            </button>
          </form>
        ) : (
          <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">{`All ${active.staffSeats} staff logins are in use.`}</p>
        )}
      </section>

      {/* Downloads */}
      <section className={card}>
        <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF] flex items-center gap-2">
          <Download className="w-5 h-5 text-[#D97843]" /> Download your data
        </h3>
        {active.canExport ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => download('bookings')} className={`${btn} border border-[#E8DFC9] dark:border-[#23352A]`}>
              Bookings (CSV)
            </button>
            <button type="button" onClick={() => download('leads')} className={`${btn} border border-[#E8DFC9] dark:border-[#23352A]`}>
              Leads (CSV)
            </button>
          </div>
        ) : (
          <p className="text-sm text-[#6B7A72] dark:text-[#8DA195]">Spreadsheet downloads come with Pro and Business. They open in Excel or Google Sheets.</p>
        )}
      </section>
    </div>
  );
};
