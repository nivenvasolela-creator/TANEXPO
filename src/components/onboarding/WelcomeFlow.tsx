import React, { useMemo, useState } from 'react';
import { ArrowRight, Check, Loader2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';
import { photoProps } from '../../utils/images';
import { track, rememberGroup, SIGNAL } from '../../personal/taste';
import type { CategoryId } from '../../types';

/**
 * "Get to know you": a few playful taps right after sign-up. Every step can be skipped, every
 * answer is saved as soon as you move on, and the same steps reopen later from the checklist.
 */

export const VIBES: { id: string; label: string; emoji: string; cats: CategoryId[]; photo: string }[] = [
  { id: 'wild', label: 'Wildlife up close', emoji: '🦁', cats: ['safari'], photo: '/photos/serengeti-lions' },
  { id: 'thrills', label: 'Thrills & adventure', emoji: '🧗', cats: ['mountain', 'cycling'], photo: '/photos/kilimanjaro-trek' },
  { id: 'chill', label: 'Chill & unwind', emoji: '🏝️', cats: ['beach'], photo: '/photos/zanzibar-beach' },
  { id: 'ocean', label: 'Under the sea', emoji: '🤿', cats: ['marine'], photo: '/photos/mafia-whaleshark' },
  { id: 'culture', label: 'People & culture', emoji: '🥁', cats: ['culture'], photo: '/photos/culture-maasai' },
  { id: 'romance', label: 'Romance', emoji: '💞', cats: ['beach', 'safari'], photo: '/photos/zanzibar-dhow' },
  { id: 'bucket', label: 'Once in a lifetime', emoji: '🎈', cats: ['safari', 'mountain'], photo: '/photos/serengeti-balloon' },
  { id: 'food', label: 'Food lover', emoji: '🍲', cats: ['food'], photo: '/photos/food-forodhani' },
  { id: 'art', label: 'Art & craft', emoji: '🎨', cats: ['art'], photo: '/photos/art-makonde' },
  { id: 'city', label: 'City nights', emoji: '🌆', cats: ['city'], photo: '/photos/city-dar' }
];

const PARTY = [
  { id: 'solo', label: 'Just me', emoji: '🧍', n: 1 },
  { id: 'couple', label: 'Two of us', emoji: '💑', n: 2 },
  { id: 'family', label: 'Family', emoji: '👨‍👩‍👧', n: 4 },
  { id: 'group', label: 'Friends', emoji: '👯', n: 6 }
] as const;

const BASES: { name: string; region: string }[] = [
  { name: 'Arusha', region: 'Northern Circuit' },
  { name: 'Moshi', region: 'Kilimanjaro & Meru' },
  { name: 'Karatu', region: 'Northern Circuit' },
  { name: 'Zanzibar', region: 'Zanzibar Archipelago' },
  { name: 'Dar es Salaam', region: 'Coastal & Marine' },
  { name: 'Mwanza', region: 'Lake Zone' },
  { name: 'Iringa', region: 'Southern Circuit' }
];

const TRIP_IDEAS: Record<string, string> = {
  safari: '3-day Serengeti & Ngorongoro safari',
  mountain: '7-day Kilimanjaro Machame climb',
  beach: 'Zanzibar beach & Stone Town tour',
  marine: 'Mafia Island whale shark snorkel',
  cycling: 'Arusha countryside bike tour',
  culture: 'Maasai village day visit',
  art: 'Tingatinga painting workshop',
  food: 'Stone Town food walk',
  city: 'Dar es Salaam city tour'
};

const DURATIONS = ['1 day', '2 days', '3 days', '5 days', '7 days'];

type Step = 'hello' | 'vibe' | 'places' | 'party' | 'home' | 'offer' | 'base' | 'trip' | 'done';
const TRAVELER_STEPS: Step[] = ['hello', 'vibe', 'places', 'party', 'home', 'done'];
const OPERATOR_STEPS: Step[] = ['hello', 'offer', 'base', 'trip', 'done'];

/** A selectable photo tile with a check that pops in. */
const PhotoTile: React.FC<{ photo: string; label: string; emoji?: string; on: boolean; onClick: () => void; tall?: boolean }> = ({ photo, label, emoji, on, onClick, tall }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={`relative overflow-hidden rounded-2xl text-left cursor-pointer transition-transform active:scale-[0.97] ${tall ? 'aspect-[4/5]' : 'aspect-square'} ${on ? 'ring-4 ring-[#E2B354] ring-offset-2 ring-offset-[#FAF7F2] dark:ring-offset-[#111C16]' : ''}`}
  >
    <img {...photoProps(photo, '50vw', [640])} alt="" loading="lazy" className={`absolute inset-0 w-full h-full object-cover transition-transform duration-500 ${on ? 'scale-110' : ''}`} />
    <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
    <span className="absolute left-2.5 right-2.5 bottom-2.5 text-white font-bold text-[14px] leading-tight drop-shadow">
      {emoji && <span className="block text-2xl mb-0.5" aria-hidden="true">{emoji}</span>}
      {label}
    </span>
    {on && (
      <span className="absolute top-2 right-2 w-7 h-7 rounded-full bg-[#E2B354] text-[#13201A] flex items-center justify-center pop-in shadow">
        <Check className="w-4.5 h-4.5" strokeWidth={3} />
      </span>
    )}
  </button>
);

const Chip: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode; big?: boolean }> = ({ on, onClick, children, big }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={`${big ? 'min-h-[64px] px-4 text-[15px]' : 'min-h-[42px] px-3.5 text-sm'} rounded-2xl border-2 font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.97] ${
      on
        ? 'border-[#284435] dark:border-[#E2B354] bg-[#EAF3EC] dark:bg-[#1B2C22] text-[#1C2C24] dark:text-white'
        : 'border-[#E2D8C8] dark:border-[#2A3D31] bg-white dark:bg-[#0F1A14] text-[#52645A] dark:text-[#A7B9B0]'
    }`}
  >
    {children}
  </button>
);

const Burst: React.FC = () => (
  <div className="relative h-24 flex items-center justify-center" aria-hidden="true">
    {['✨', '🎉', '🌍', '🦒', '⭐', '🌴'].map((e, i) => (
      <span key={i} className="burst-bit absolute text-2xl" style={{ ['--bx' as any]: `${Math.cos((i / 6) * Math.PI * 2) * 70}px`, ['--by' as any]: `${Math.sin((i / 6) * Math.PI * 2) * 40 - 10}px`, animationDelay: `${i * 40}ms` }}>
        {e}
      </span>
    ))}
    <span className="w-20 h-20 rounded-full bg-[#284435] dark:bg-[#E2B354] text-[#E2B354] dark:text-[#13201A] flex items-center justify-center pop-in shadow-lg">
      <Check className="w-10 h-10" strokeWidth={3} />
    </span>
  </div>
);

export const WelcomeFlow: React.FC = () => {
  const {
    welcomeFlow,
    closeWelcome,
    currentUser,
    destinations,
    categories,
    updateTouristProfile,
    updateProviderBusinessProfile,
    setLanguage,
    language,
    setShowUSDApprox,
    apiFetch,
    refreshData,
    setTouristTab,
    setProviderTab
  } = useApp();
  const kind = welcomeFlow?.kind || 'traveler';
  const steps = kind === 'operator' ? OPERATOR_STEPS : TRAVELER_STEPS;
  const [step, setStep] = useState<Step>(() => (welcomeFlow?.step as Step) && steps.includes(welcomeFlow!.step as Step) ? (welcomeFlow!.step as Step) : 'hello');
  const tp = currentUser?.touristProfile;
  const pp = currentUser?.providerProfile;

  // Traveler answers (start from anything already saved, so reopening keeps them)
  const [vibes, setVibes] = useState<string[]>(tp?.vibes || []);
  const [places, setPlaces] = useState<string[]>(tp?.dreamPlaces || []);
  const [party, setParty] = useState<string>(tp?.welcomeSteps?.includes('party') ? tp?.travelParty || '' : '');
  const [months, setMonths] = useState<number[]>(tp?.travelMonths || []);
  const [local, setLocal] = useState<boolean | null>(tp?.welcomeSteps?.includes('home') ? tp?.touristType === 'domestic' : null);
  const [country, setCountry] = useState(tp?.homeCountry && !['Tanzania', 'International'].includes(tp.homeCountry) ? tp.homeCountry : '');

  // Operator answers
  const [offers, setOffers] = useState<string[]>(pp?.primaryCategory ? [pp.primaryCategory] : []);
  const [base, setBase] = useState<string>(pp?.location || '');
  const [otherBase, setOtherBase] = useState('');
  const [about, setAbout] = useState(pp?.about || '');
  const [tripTitle, setTripTitle] = useState('');
  const [tripPrice, setTripPrice] = useState('');
  const [tripUnit, setTripUnit] = useState<'per person' | 'per group'>('per person');
  const [tripDays, setTripDays] = useState('3 days');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [published, setPublished] = useState(false);

  const close = () => {
    if (kind === 'traveler' && tp && !tp.welcomeDoneAt && !tp.welcomeSkippedAt) {
      updateTouristProfile({ welcomeSkippedAt: new Date().toISOString() });
    }
    closeWelcome();
  };
  const dialogRef = useModalAccessibility(!!welcomeFlow, close);

  // Travelers are greeted by first name; a business by its whole name ("Karibu, Arusha!" read oddly).
  const firstName = kind === 'traveler' ? (currentUser?.name || '').split(' ')[0] : (currentUser?.name || '').trim();
  const idx = steps.indexOf(step);
  const questionSteps = steps.filter((s) => s !== 'hello' && s !== 'done');
  const qIdx = questionSteps.indexOf(step);
  const next = () => setStep(steps[Math.min(steps.length - 1, idx + 1)]);
  const toggle = <T,>(list: T[], v: T, set: (x: T[]) => void) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const doneSteps = (s: string) => [...new Set([...(tp?.welcomeSteps || []), s])];

  const vibeCats = useMemo(() => [...new Set(VIBES.filter((v) => vibes.includes(v.id)).flatMap((v) => v.cats))], [vibes]);
  const placeOptions = useMemo(() => {
    const withPhoto = destinations.filter((d) => d.featuredImage);
    return [...withPhoto].sort((a, b) => Number(vibeCats.includes(b.categoryId)) - Number(vibeCats.includes(a.categoryId))).slice(0, 12);
  }, [destinations, vibeCats]);
  const monthOptions = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      return { m: d.getMonth() + 1, label: d.toLocaleString(language === 'sw' ? 'sw-TZ' : 'en-GB', { month: 'short' }) };
    });
  }, [language]);

  // --- Save each answer as you go ---
  const saveTraveler = (s: Step) => {
    if (!tp) return;
    if (s === 'vibe' && vibes.length) {
      vibeCats.forEach((c) => track('cats', c, SIGNAL.save));
      updateTouristProfile({ vibes, interests: vibeCats, welcomeSteps: doneSteps('vibe') });
    }
    if (s === 'places' && places.length) {
      places.forEach((p) => track('places', p, SIGNAL.save));
      updateTouristProfile({ dreamPlaces: places, welcomeSteps: doneSteps('places') });
    }
    if (s === 'party' && (party || months.length)) {
      const p = PARTY.find((x) => x.id === party);
      if (p) rememberGroup(p.n);
      months.forEach((m) => track('months', String(m), SIGNAL.save));
      updateTouristProfile({ ...(p ? { travelParty: p.id } : {}), travelMonths: months, welcomeSteps: doneSteps('party') });
    }
    if (s === 'home' && local !== null) {
      setShowUSDApprox(!local);
      updateTouristProfile({
        touristType: local ? 'domestic' : 'international',
        homeCountry: local ? 'Tanzania' : country.trim() || 'International',
        preferredCurrency: local ? 'TZS' : 'USD',
        preferredLanguage: language,
        welcomeSteps: doneSteps('home'),
        welcomeDoneAt: new Date().toISOString()
      });
    }
  };

  const saveOperator = async (s: Step): Promise<boolean> => {
    if (!pp) return true;
    if (s === 'offer' && offers.length) {
      updateProviderBusinessProfile({ primaryCategory: offers[0] as CategoryId });
    }
    if (s === 'base') {
      const name = base === 'Other' ? otherBase.trim() : base;
      const region = BASES.find((b) => b.name === name)?.region || pp.region;
      if (name || about.trim()) {
        updateProviderBusinessProfile({ ...(name ? { location: name, region } : {}), ...(about.trim() ? { about: about.trim() } : {}) });
      }
    }
    if (s === 'trip' && !published) {
      const price = Number(tripPrice.replace(/[^\d]/g, ''));
      if (!tripTitle.trim() && !price) return true; // nothing typed: treat as skip
      if (!tripTitle.trim()) { setError('Give your trip a name.'); return false; }
      if (!(price >= 1000)) { setError('Add a price in TZS (for example 450,000).'); return false; }
      setBusy(true);
      setError('');
      try {
        const res = await apiFetch('/api/listings', {
          method: 'POST',
          body: JSON.stringify({
            providerId: pp.providerId,
            title: tripTitle.trim(),
            priceTZS: price,
            duration: tripDays,
            unit: tripUnit,
            description: `${tripTitle.trim()} with ${pp.businessName}.`,
            inclusions: [],
            category: (offers[0] as CategoryId) || pp.primaryCategory,
            active: true
          })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) { setError(body.error || 'Could not save the trip. You can add it later in Packages.'); return false; }
        setPublished(true);
        await refreshData();
      } finally {
        setBusy(false);
      }
    }
    return true;
  };

  const onNext = async () => {
    if (kind === 'traveler') saveTraveler(step);
    else if (!(await saveOperator(step))) return;
    next();
  };

  const finish = () => {
    if (kind === 'traveler' && tp && !tp.welcomeDoneAt) updateTouristProfile({ welcomeDoneAt: new Date().toISOString() });
    closeWelcome();
    if (kind === 'traveler') setTouristTab('explore');
    else setProviderTab('overview');
    window.scrollTo({ top: 0 });
  };

  if (!welcomeFlow) return null;

  const priceNum = Number(tripPrice.replace(/[^\d]/g, ''));
  const answered =
    (step === 'vibe' && vibes.length > 0) ||
    (step === 'places' && places.length > 0) ||
    (step === 'party' && (!!party || months.length > 0)) ||
    (step === 'home' && local !== null) ||
    (step === 'offer' && offers.length > 0) ||
    (step === 'base' && (!!base || about.trim().length > 0)) ||
    (step === 'trip' && (!!tripTitle.trim() || priceNum > 0));

  const title: Record<Step, string> = {
    hello: '',
    vibe: "What's your travel vibe?",
    places: 'Where are you dreaming of?',
    party: "Who's coming, and when?",
    home: 'Where are you travelling from?',
    offer: 'What do you offer?',
    base: 'Where are you based?',
    trip: 'Add your first trip',
    done: ''
  };
  const sub: Record<Step, string> = {
    hello: '',
    vibe: 'Pick as many as you like.',
    places: 'Tap the places that make you say "wow".',
    party: 'Helps us suggest the right trips and group prices.',
    home: 'So prices show in the money you think in.',
    offer: 'Pick everything you run. The first one is your main activity.',
    base: 'Travelers search by town.',
    trip: 'Travelers can request it straight away. You can change it any time.',
    done: ''
  };

  return (
    <div className="fixed inset-0 z-[55] bg-[#FAF7F2] dark:bg-[#111C16] text-[#1C2C24] dark:text-[#EDF3EF] animate-fade-in" role="presentation">
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Get to know you" className="h-full flex flex-col max-w-xl mx-auto focus:outline-hidden">
        {/* Top: progress + later */}
        <div className="px-5 pt-[calc(0.9rem+env(safe-area-inset-top))] pb-3 flex items-center gap-3 shrink-0">
          {step !== 'hello' && step !== 'done' ? (
            <>
              <div className="flex-1 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${questionSteps.length}, 1fr)` }} aria-label={`Step ${qIdx + 1} of ${questionSteps.length}`}>
                {questionSteps.map((s, i) => (
                  <span key={s} className="h-1.5 rounded-full bg-[#E2D8C8] dark:bg-[#2A3D31] overflow-hidden">
                    <span className={`block h-full rounded-full bg-[#D97843] transition-all duration-500 ${i <= qIdx ? 'w-full' : 'w-0'}`} />
                  </span>
                ))}
              </div>
              <span className="text-xs font-bold text-[#6B7A72] dark:text-[#8DA195] tabular-nums">{qIdx + 1}/{questionSteps.length}</span>
            </>
          ) : (
            <span className="flex-1" />
          )}
          {step !== 'done' && (
            <button type="button" onClick={close} aria-label="Do this later" className="h-10 px-3 rounded-full text-sm font-semibold text-[#52645A] dark:text-[#A7B9B0] flex items-center gap-1 cursor-pointer">
              Later <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div key={step} className="flex-1 overflow-y-auto px-5 pb-4 step-in">
          {step === 'hello' && (
            <div className="min-h-full flex flex-col justify-center text-center py-6 space-y-5">
              <div className="text-6xl wave" aria-hidden="true">👋</div>
              <h1 className="font-serif text-3xl font-bold">Karibu{firstName ? `, ${firstName}` : ''}!</h1>
              <p className="text-[15px] text-[#52645A] dark:text-[#A7B9B0] max-w-sm mx-auto">
                {kind === 'traveler'
                  ? 'Four quick taps and TANEXPO starts showing trips made for you. Skip anything you like.'
                  : `Let's get ${pp?.businessName || 'your business'} ready for its first request. Three quick steps, skip anything.`}
              </p>
              <div className="grid grid-cols-3 gap-2 max-w-sm mx-auto w-full text-xs font-semibold text-[#52645A] dark:text-[#A7B9B0]">
                {(kind === 'traveler'
                  ? [['🎯', 'Your vibe'], ['📍', 'Dream places'], ['🗓️', 'Who & when']]
                  : [['🧭', 'What you offer'], ['📍', 'Your town'], ['🚙', 'First trip']]
                ).map(([e, l]) => (
                  <span key={l} className="rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] py-3 px-1">
                    <span className="block text-2xl mb-1" aria-hidden="true">{e}</span>{l}
                  </span>
                ))}
              </div>
            </div>
          )}

          {step !== 'hello' && step !== 'done' && (
            <div className="mb-4">
              <h2 className="font-serif text-[26px] leading-tight font-bold">{title[step]}</h2>
              <p className="text-sm text-[#5C6B63] dark:text-[#A7B9B0] mt-1">{sub[step]}</p>
            </div>
          )}

          {step === 'vibe' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {VIBES.map((v) => (
                <PhotoTile key={v.id} photo={v.photo} label={v.label} emoji={v.emoji} on={vibes.includes(v.id)} onClick={() => toggle(vibes, v.id, setVibes)} />
              ))}
            </div>
          )}

          {step === 'places' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {placeOptions.map((d) => (
                <PhotoTile key={d.id} photo={d.featuredImage!} label={d.name} on={places.includes(d.id)} onClick={() => toggle(places, d.id, setPlaces)} tall />
              ))}
            </div>
          )}

          {step === 'party' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-2.5">
                {PARTY.map((p) => (
                  <Chip key={p.id} big on={party === p.id} onClick={() => setParty(party === p.id ? '' : p.id)}>
                    <span className="text-2xl" aria-hidden="true">{p.emoji}</span>{p.label}
                  </Chip>
                ))}
              </div>
              <div>
                <p className="text-sm font-bold mb-2">When could you go?</p>
                <div className="flex flex-wrap gap-2">
                  {monthOptions.map((o) => (
                    <Chip key={o.m} on={months.includes(o.m)} onClick={() => toggle(months, o.m, setMonths)}>{o.label}</Chip>
                  ))}
                  <Chip on={false} onClick={() => setMonths([])}>I'm flexible</Chip>
                </div>
              </div>
            </div>
          )}

          {step === 'home' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-2.5">
                <Chip big on={local === true} onClick={() => setLocal(true)}><span className="text-2xl" aria-hidden="true">🇹🇿</span>I live in Tanzania</Chip>
                <Chip big on={local === false} onClick={() => setLocal(false)}><span className="text-2xl" aria-hidden="true">✈️</span>Visiting from abroad</Chip>
              </div>
              {local === false && (
                <input value={country} onChange={(e) => setCountry(e.target.value)} maxLength={80} placeholder="Which country? (optional)" aria-label="Your country" autoComplete="country-name" className="w-full h-12 px-4 rounded-2xl bg-white dark:bg-[#0F1A14] border border-[#D9CEBF] dark:border-[#2A3D31] text-[15px] focus:outline-hidden focus:ring-2 focus:ring-[#284435]" />
              )}
              <div>
                <p className="text-sm font-bold mb-2">Language</p>
                <div className="grid grid-cols-2 gap-2">
                  <Chip on={language === 'en'} onClick={() => setLanguage('en')}>English</Chip>
                  <Chip on={language === 'sw'} onClick={() => setLanguage('sw')}>Kiswahili</Chip>
                </div>
              </div>
            </div>
          )}

          {step === 'offer' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {categories.map((c) => (
                <PhotoTile key={c.id} photo={c.photo || '/photos/serengeti-plains'} label={c.label} emoji={c.emoji} on={offers.includes(c.id)} onClick={() => toggle(offers, c.id, setOffers)} />
              ))}
            </div>
          )}

          {step === 'base' && (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-2">
                {[...BASES.map((b) => b.name), 'Other'].map((n) => (
                  <Chip key={n} on={base === n} onClick={() => setBase(base === n ? '' : n)}>{n}</Chip>
                ))}
              </div>
              {base === 'Other' && (
                <input value={otherBase} onChange={(e) => setOtherBase(e.target.value)} maxLength={100} placeholder="Your town" aria-label="Your town" className="w-full h-12 px-4 rounded-2xl bg-white dark:bg-[#0F1A14] border border-[#D9CEBF] dark:border-[#2A3D31] text-[15px] focus:outline-hidden focus:ring-2 focus:ring-[#284435]" />
              )}
              <div>
                <p className="text-sm font-bold mb-2">In one sentence, what makes your trips special?</p>
                <textarea value={about} onChange={(e) => setAbout(e.target.value)} maxLength={600} rows={3} placeholder="e.g. Family-run since 2010, our guides grew up next to Tarangire." aria-label="About your business" className="w-full px-4 py-3 rounded-2xl bg-white dark:bg-[#0F1A14] border border-[#D9CEBF] dark:border-[#2A3D31] text-[15px] focus:outline-hidden focus:ring-2 focus:ring-[#284435]" />
                <p className="text-xs text-[#6B7A72] dark:text-[#8DA195] mt-1">{about.trim().length < 20 ? 'A few more words and travelers will trust you faster.' : 'Great, travelers will see this on your page.'}</p>
              </div>
            </div>
          )}

          {step === 'trip' && (
            <div className="space-y-4">
              {published ? (
                <p className="rounded-2xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-200 px-4 py-3 text-sm font-semibold">Saved. Travelers can now request "{tripTitle}".</p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    {[...new Set([...(offers.length ? offers : [pp?.primaryCategory || 'safari'])])].slice(0, 3).map((c) => TRIP_IDEAS[c]).filter(Boolean).map((idea) => (
                      <Chip key={idea} on={tripTitle === idea} onClick={() => setTripTitle(idea)}>{idea}</Chip>
                    ))}
                  </div>
                  <input value={tripTitle} onChange={(e) => setTripTitle(e.target.value)} maxLength={140} placeholder="Trip name" aria-label="Trip name" className="w-full h-12 px-4 rounded-2xl bg-white dark:bg-[#0F1A14] border border-[#D9CEBF] dark:border-[#2A3D31] text-[15px] focus:outline-hidden focus:ring-2 focus:ring-[#284435]" />
                  <div className="grid grid-cols-[1fr_auto] gap-2">
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-[#6B7A72]">TZS</span>
                      <input value={priceNum ? priceNum.toLocaleString('en-US') : tripPrice} onChange={(e) => setTripPrice(e.target.value)} inputMode="numeric" placeholder="450,000" aria-label="Price in TZS" className="w-full h-12 pl-14 pr-4 rounded-2xl bg-white dark:bg-[#0F1A14] border border-[#D9CEBF] dark:border-[#2A3D31] text-[15px] font-bold focus:outline-hidden focus:ring-2 focus:ring-[#284435]" />
                    </div>
                    <div className="grid grid-cols-2 gap-1 rounded-2xl bg-[#EFE8DC] dark:bg-[#0F1A14] p-1">
                      {(['per person', 'per group'] as const).map((u) => (
                        <button key={u} type="button" aria-pressed={tripUnit === u} onClick={() => setTripUnit(u)} className={`px-2.5 rounded-xl text-xs font-bold cursor-pointer ${tripUnit === u ? 'bg-white dark:bg-[#1B2C22] shadow-sm' : 'text-[#6B7A72]'}`}>{u}</button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {DURATIONS.map((d) => <Chip key={d} on={tripDays === d} onClick={() => setTripDays(d)}>{d}</Chip>)}
                  </div>
                </>
              )}
              {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
            </div>
          )}

          {step === 'done' && (
            <div className="min-h-full flex flex-col justify-center text-center py-6 space-y-4">
              <Burst />
              <h1 className="font-serif text-3xl font-bold">
                {kind === 'traveler' ? `Your Tanzania is ready${firstName ? `, ${firstName}` : ''}!` : "You're on TANEXPO!"}
              </h1>
              <p className="text-[15px] text-[#52645A] dark:text-[#A7B9B0] max-w-sm mx-auto">
                {kind === 'traveler'
                  ? 'Home now shows trips picked for you. The more you explore, the better it gets.'
                  : 'Your checklist on Overview shows what is left: photos, WhatsApp, licence and payouts. Each one wins you more bookings.'}
              </p>
              {kind === 'traveler' && (vibes.length > 0 || places.length > 0) && (
                <div className="flex flex-wrap justify-center gap-2 max-w-sm mx-auto">
                  {VIBES.filter((v) => vibes.includes(v.id)).map((v) => (
                    <span key={v.id} className="px-3 py-1.5 rounded-full bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] text-sm font-semibold">{v.emoji} {v.label}</span>
                  ))}
                  {destinations.filter((d) => places.includes(d.id)).map((d) => (
                    <span key={d.id} className="px-3 py-1.5 rounded-full bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] text-sm font-semibold" data-no-translate>📍 {d.name}</span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom actions */}
        <div className="px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] shrink-0 border-t border-[#EDE5D6] dark:border-[#1F2E25] space-y-2">
          {step === 'hello' && (
            <>
              <button type="button" onClick={next} className="w-full h-13 min-h-[52px] rounded-2xl bg-[#D97843] hover:bg-[#C26532] text-white font-bold text-[16px] flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]">
                Let's go <ArrowRight className="w-5 h-5" />
              </button>
              <button type="button" onClick={close} className="w-full h-11 rounded-2xl text-sm font-semibold text-[#52645A] dark:text-[#A7B9B0] cursor-pointer">
                Skip, I'll explore first
              </button>
            </>
          )}
          {step !== 'hello' && step !== 'done' && (
            <div className="flex items-center gap-2">
              <button type="button" onClick={next} disabled={busy} className="h-12 px-4 rounded-2xl text-sm font-semibold text-[#52645A] dark:text-[#A7B9B0] cursor-pointer">
                Skip
              </button>
              <button
                type="button"
                onClick={onNext}
                disabled={busy}
                className={`flex-1 h-12 rounded-2xl font-bold text-[15px] flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.99] ${
                  answered ? 'bg-[#284435] dark:bg-[#E2B354] text-white dark:text-[#13201A]' : 'bg-[#E2D8C8] dark:bg-[#2A3D31] text-[#52645A] dark:text-[#A7B9B0]'
                }`}
              >
                {busy && <Loader2 className="w-5 h-5 animate-spin" />}
                {step === 'trip' && !published && answered ? 'Save trip' : 'Next'}
                {!busy && <ArrowRight className="w-4.5 h-4.5" />}
              </button>
            </div>
          )}
          {step === 'done' && (
            <button type="button" onClick={finish} className="w-full min-h-[52px] rounded-2xl bg-[#284435] dark:bg-[#E2B354] text-white dark:text-[#13201A] font-bold text-[16px] flex items-center justify-center gap-2 cursor-pointer">
              {kind === 'traveler' ? 'Show me my picks' : 'Open my dashboard'} <ArrowRight className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
