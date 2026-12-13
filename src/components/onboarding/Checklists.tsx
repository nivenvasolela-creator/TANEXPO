import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';

/**
 * Checklists that tick themselves: each item is worked out from real data (the server's view
 * for operators, the profile + saves + requests for travelers), so doing the thing anywhere in
 * the app checks it off. A progress bar and a level name make it feel like a small game.
 */

interface Item {
  id: string;
  label: string;
  hint?: string;
  done: boolean;
  optional?: boolean;
  onGo?: () => void;
}

const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
};

function level(pct: number, names: [string, string, string, string]): string {
  if (pct >= 100) return names[3];
  if (pct >= 67) return names[2];
  if (pct >= 34) return names[1];
  return names[0];
}

const ProgressCard: React.FC<{
  storageKey: string;
  title: string;
  levelNames: [string, string, string, string];
  items: Item[];
  doneTitle: string;
  doneText: string;
}> = ({ storageKey, title, levelNames, items, doneTitle, doneText }) => {
  const [hidden, setHidden] = useState(() => store.get(`${storageKey}.hidden`) === '1');
  const [collapsed, setCollapsed] = useState(() => store.get(`${storageKey}.collapsed`) === '1');
  const [showAll, setShowAll] = useState(false);
  const counted = items.filter((i) => !i.optional);
  const done = counted.filter((i) => i.done).length;
  const pct = counted.length ? Math.round((done / counted.length) * 100) : 0;
  const todo = items.filter((i) => !i.done);
  const visible = showAll ? items : todo.slice(0, 3);

  if (hidden) return null;

  const hide = () => { store.set(`${storageKey}.hidden`, '1'); setHidden(true); };
  const toggleCollapsed = () => {
    const next = !collapsed;
    store.set(`${storageKey}.collapsed`, next ? '1' : '0');
    setCollapsed(next);
  };

  const bar = (
    <div className="h-2.5 rounded-full bg-[#EFE8DC] dark:bg-[#0F1A14] overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${title}: ${pct}%`}>
      <div className="h-full rounded-full bg-gradient-to-r from-[#D97843] via-[#E2B354] to-[#3E8E5E] transition-[width] duration-700 ease-out" style={{ width: `${Math.max(4, pct)}%` }} />
    </div>
  );

  if (pct >= 100 && !todo.some((i) => !i.optional)) {
    return (
      <div className="rounded-3xl bg-[#13201A] text-white p-5 flex items-center gap-4">
        <span className="w-12 h-12 shrink-0 rounded-full bg-[#E2B354] text-[#13201A] flex items-center justify-center pop-in">
          <Check className="w-6 h-6" strokeWidth={3} />
        </span>
        <div className="flex-1 min-w-0">
          <p className="font-serif text-lg font-bold">{doneTitle}</p>
          <p className="text-sm text-white/75">{doneText}</p>
        </div>
        <button type="button" onClick={hide} aria-label="Hide" className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-white/70 hover:bg-white/10 cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] p-4 sm:p-5 space-y-3">
      <div className="flex items-start gap-3">
        <button type="button" onClick={toggleCollapsed} aria-expanded={!collapsed} className="flex-1 min-w-0 text-left cursor-pointer">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-serif text-lg font-bold text-[#1C2C24] dark:text-[#EDF3EF]">{title}</p>
            <p className="text-sm font-bold text-[#D97843] tabular-nums shrink-0">{pct}%</p>
          </div>
          <p className="text-xs text-[#6B7A72] dark:text-[#8DA195] mb-2">
            {level(pct, levelNames)} · {done} of {counted.length} done
          </p>
          {bar}
        </button>
        <button type="button" onClick={toggleCollapsed} aria-label={collapsed ? 'Show checklist' : 'Hide checklist'} className="w-9 h-9 -mr-1 shrink-0 rounded-full flex items-center justify-center text-[#6B7A72] hover:bg-zinc-100 dark:hover:bg-white/5 cursor-pointer">
          <ChevronDown className={`w-5 h-5 transition-transform ${collapsed ? '' : 'rotate-180'}`} />
        </button>
      </div>

      {!collapsed && (
        <>
          <ul className="space-y-1.5">
            {visible.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={i.onGo}
                  disabled={!i.onGo || i.done}
                  className={`w-full min-h-[52px] px-3 py-2 rounded-2xl flex items-center gap-3 text-left transition-colors ${i.onGo && !i.done ? 'hover:bg-[#FAF7F2] dark:hover:bg-[#1B2C22] cursor-pointer' : 'cursor-default'}`}
                >
                  <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center ${i.done ? 'bg-[#3E8E5E] text-white pop-in' : 'border-2 border-dashed border-[#D9CEBF] dark:border-[#3A4F42]'}`}>
                    {i.done && <Check className="w-4 h-4" strokeWidth={3} />}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className={`block text-[14px] font-semibold ${i.done ? 'text-[#8A968F] line-through' : 'text-[#1C2C24] dark:text-[#EDF3EF]'}`}>
                      {i.label}{i.optional ? <span className="font-normal text-[#8A968F]"> (optional)</span> : null}
                    </span>
                    {i.hint && !i.done && <span className="block text-xs text-[#6B7A72] dark:text-[#8DA195]">{i.hint}</span>}
                  </span>
                  {i.onGo && !i.done && <ChevronRight className="w-4.5 h-4.5 text-[#B0A592] shrink-0" />}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2 pt-1">
            <button type="button" onClick={() => setShowAll((v) => !v)} className="text-xs font-bold text-[#284435] dark:text-[#E2B354] min-h-[36px] cursor-pointer">
              {showAll ? 'Show only what is left' : `See all ${items.length} steps`}
            </button>
            <button type="button" onClick={hide} className="text-xs font-semibold text-[#8A968F] min-h-[36px] cursor-pointer">
              Hide this
            </button>
          </div>
        </>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------

interface SetupResponse {
  items: { id: string; done: boolean; optional?: boolean }[];
  owner?: boolean;
}

export const OperatorChecklist: React.FC = () => {
  const { apiFetch, currentUser, setProviderTab, openWelcome, listings, providers, welcomeFlow } = useApp();
  const pid = currentUser?.providerProfile?.providerId;
  const [setup, setSetup] = useState<SetupResponse | null>(null);
  const mine = listings.filter((l) => l.providerId === pid).length;
  const provider = providers.find((p) => p.id === pid);
  const profileSig = JSON.stringify([currentUser?.providerProfile?.about, currentUser?.providerProfile?.talaLicense, currentUser?.providerProfile?.location]);

  // Re-check whenever something that could tick an item changes (and after the welcome steps close).
  useEffect(() => {
    if (!pid || welcomeFlow) return;
    let alive = true;
    apiFetch('/api/providers/me/setup', undefined, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d) setSetup(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, [pid, mine, provider?.verified, (provider as any)?.media?.length, profileSig, welcomeFlow, apiFetch]);

  const items = useMemo<Item[]>(() => {
    if (!setup) return [];
    const go = (tab: Parameters<typeof setProviderTab>[0]) => () => { setProviderTab(tab); window.scrollTo({ top: 0 }); };
    const meta: Record<string, Omit<Item, 'id' | 'done' | 'optional'>> = {
      account: { label: 'Create your account' },
      business: { label: 'Tell travelers about your business', hint: 'Your town and one line about your trips', onGo: () => openWelcome('operator', 'base') },
      package: { label: 'Add your first trip', hint: 'Travelers can request it straight away', onGo: () => openWelcome('operator', 'trip') },
      photos: { label: 'Add photos', hint: 'Travelers look at photos first', onGo: go('profile') },
      whatsapp: { label: 'Link your WhatsApp', hint: 'Get new requests on your phone in seconds', onGo: go('whatsapp') },
      licence: { label: 'Add your TALA licence number', hint: 'Needed for the Verified badge', onGo: go('profile') },
      payout: { label: 'Choose where payouts go', hint: 'M-Pesa, Mixx by Yas, Airtel Money, HaloPesa or bank', onGo: go('financials') },
      verified: { label: 'Get the Verified badge', hint: 'TANEXPO checks your licence, then this ticks itself' },
      twoStep: { label: 'Turn on two-step login', hint: 'Keeps your payouts safe', onGo: go('profile') }
    };
    return setup.items.filter((i) => meta[i.id]).map((i) => ({ id: i.id, done: i.done, optional: i.optional, ...meta[i.id] }));
  }, [setup, setProviderTab, openWelcome]);

  if (!setup || setup.owner === false || !pid) return null;
  return (
    <ProgressCard
      storageKey={`tanexpo.setup.${pid}`}
      title="Get ready for bookings"
      levelNames={['Getting started', 'On your way', 'Almost ready', 'Ready for bookings']}
      items={items}
      doneTitle="Ready for bookings 🎉"
      doneText="Your business is fully set up. Travelers can find, trust and pay you."
    />
  );
};

export const TravelerChecklist: React.FC = () => {
  const { currentUser, savedProviderIds, leads, openWelcome } = useApp();
  const tp = currentUser?.touristProfile;
  if (!currentUser || currentUser.role !== 'tourist' || !tp) return null;
  const steps = tp.welcomeSteps || [];
  const toOperators = () => document.getElementById('operators-directory')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const items: Item[] = [
    { id: 'vibe', label: 'Pick your travel vibe', hint: 'Adventure, beach, wildlife…', done: !!tp.vibes?.length || steps.includes('vibe'), onGo: () => openWelcome('traveler', 'vibe') },
    { id: 'places', label: 'Choose your dream places', done: !!tp.dreamPlaces?.length || steps.includes('places'), onGo: () => openWelcome('traveler', 'places') },
    { id: 'party', label: "Say who's coming and when", done: steps.includes('party'), onGo: () => openWelcome('traveler', 'party') },
    { id: 'home', label: 'Where you travel from', hint: 'Prices in your money', done: steps.includes('home'), onGo: () => openWelcome('traveler', 'home') },
    { id: 'save', label: 'Save an operator you like', hint: 'Tap the heart on any operator', done: savedProviderIds.length > 0, onGo: toOperators },
    { id: 'request', label: 'Ask an operator for a price', hint: 'Free, no payment until you accept', done: leads.length > 0, onGo: toOperators }
  ];
  return (
    <ProgressCard
      storageKey={`tanexpo.travelcheck.${currentUser.id}`}
      title="Your travel profile"
      levelNames={['New explorer 🌱', 'Adventurer 🧭', 'Trailblazer 🔥', 'Safari pro 🦁']}
      items={items}
      doneTitle="Safari pro 🦁"
      doneText="Your profile is complete. Your picks get better every time you explore."
    />
  );
};
