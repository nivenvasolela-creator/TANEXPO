import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BadgeCheck, Compass, Scale, Search, X } from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { useModalAccessibility } from '../../../hooks/useModalAccessibility';
import { DISCOVER_PLACES, type DiscoverPlace, type RegionId, type ThemeId } from '../../../data/discoverPlaces';
import { DISCOVER_REGIONS, DISCOVER_THEMES, MONTH_NOTES, TRAVEL_TIPS } from '../../../data/discoverGuide';
import type { CategoryId } from '../../../types';
import { photoProps } from '../../../utils/images';
import { ShareButton } from '../../shared/ShareButton';
import { DiscoverPlaceSheet } from './DiscoverPlaceSheet';
import { MONTHS_LONG, MONTHS_SHORT, PlacePhoto, REGION_TINT } from './discoverUi';

const HERO = '/photos/kilimanjaro-summit';
const PREVIEW = 8; // cards per theme before "Show all"

/**
 * "Discover Tanzania": a magazine-style guide to every place in the country worth a trip,
 * opened from Explore (or the shared /discover link). It leads into the rest of the app: each
 * place sheet links to real operators, the full guide where one exists, and directions.
 */
export const DiscoverTanzania: React.FC<{ onClose: () => void; initialPlaceId?: string | null }> = ({ onClose, initialPlaceId }) => {
  const { categories, language, setHomeCategory, setTouristTab } = useApp();
  const ref = useModalAccessibility(true, onClose);
  const scroller = useRef<HTMLDivElement>(null);
  const month = new Date().getMonth();

  const [region, setRegion] = useState<RegionId | null>(null);
  const [activity, setActivity] = useState<CategoryId | null>(null);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Partial<Record<ThemeId, boolean>>>({});
  const [open, setOpen] = useState<DiscoverPlace | null>(() => DISCOVER_PLACES.find((p) => p.id === initialPlaceId) || null);
  const [scrolled, setScrolled] = useState(false);

  // The page scrolls itself; the app behind it stays still.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      DISCOVER_PLACES.filter(
        (p) =>
          (!region || p.region === region) &&
          (!activity || p.activities.includes(activity)) &&
          (!q || `${p.name} ${p.area} ${p.status} ${p.keywords.join(' ')}`.toLowerCase().includes(q))
      ),
    [region, activity, q]
  );
  const filtering = Boolean(region || activity || q);
  const unescoCount = DISCOVER_PLACES.filter((p) => p.unesco).length;
  const goodNowCount = DISCOVER_PLACES.filter((p) => p.bestMonths.includes(month + 1)).length;
  const activityLabel = (id: CategoryId) => {
    const c = categories.find((x) => x.id === id);
    return c ? (language === 'sw' && c.labelSw ? c.labelSw : c.label) : id;
  };
  const activities = categories.filter((c) => DISCOVER_PLACES.some((p) => p.activities.includes(c.id)));

  const jump = (id: string) => {
    const el = scroller.current?.querySelector(`#${id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const chooseRegion = (id: RegionId) => {
    setRegion((r) => (r === id ? null : id));
    window.setTimeout(() => jump('dt-parks'), 50);
  };
  const clearFilters = () => {
    setRegion(null);
    setActivity(null);
    setQuery('');
  };
  const seeOperators = (place: DiscoverPlace) => {
    setOpen(null);
    setHomeCategory(place.activities[0]);
    setTouristTab('explore');
    onClose();
  };

  const card = (p: DiscoverPlace, wide = false) => (
    <button
      key={p.id}
      type="button"
      onClick={() => setOpen(p)}
      className={`group text-left cursor-pointer snap-start shrink-0 ${wide ? 'w-full' : 'w-[78%] xs:w-[62%] sm:w-auto'} focus-visible:outline-2 focus-visible:outline-[#D97843] rounded-[22px]`}
    >
      <span className="block relative rounded-[22px] overflow-hidden">
        <PlacePhoto place={p} sizes="(min-width: 1280px) 25vw, (min-width: 640px) 33vw, 78vw" className="aspect-[4/3] transition-transform duration-700 group-hover:scale-[1.03]" />
        <span className="absolute left-2.5 top-2.5 flex flex-wrap gap-1.5">
          {p.unesco && <span className="px-2 py-1 rounded-full bg-white/90 text-[10px] font-bold text-[#1F4E7A]">UNESCO</span>}
          {p.bestMonths.includes(month + 1) && <span className="px-2 py-1 rounded-full bg-white/90 text-[10px] font-bold text-emerald-800">{`Good in ${MONTHS_SHORT[month]}`}</span>}
        </span>
      </span>
      <span className="block pt-3 px-0.5">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8A968F]">
          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: REGION_TINT[p.region].dot }} aria-hidden="true" />
          <span className="truncate">{p.status}</span>
        </span>
        <span className="block mt-1 font-serif text-[19px] leading-snug font-bold text-[#1F2A24] dark:text-[#EDF3EF]" data-no-translate>{p.name}</span>
        <span className="block mt-0.5 text-[13px] text-[#6B7A72] dark:text-[#8DA195] line-clamp-1" data-no-translate>{p.area}</span>
      </span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-[48] bg-[#FAF7F2] dark:bg-[#0D1511]">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Discover Tanzania"
        tabIndex={-1}
        className="h-full focus:outline-hidden"
      >
        <div
          ref={scroller}
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 280)}
          className="h-full overflow-y-auto overscroll-contain"
        >
          {/* Floating top bar: back, title once scrolled, share */}
          <div className="fixed top-0 inset-x-0 z-10 pointer-events-none pt-[max(0.75rem,env(safe-area-inset-top))] px-3 sm:px-6">
            <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
              <button type="button" onClick={onClose} aria-label="Back" className="pointer-events-auto w-11 h-11 rounded-full glass glass-capsule text-[#1F2A24] dark:text-white flex items-center justify-center cursor-pointer">
                <ArrowLeft className="w-5 h-5" />
              </button>
              <span className={`pointer-events-auto px-4 h-11 rounded-full glass glass-capsule flex items-center font-serif font-bold text-[#1F2A24] dark:text-white transition-opacity duration-300 ${scrolled ? 'opacity-100' : 'opacity-0'}`} aria-hidden={!scrolled}>
                Discover Tanzania
              </span>
              <ShareButton path="/discover" title="Discover Tanzania · TANEXPO" className="pointer-events-auto w-11 h-11 rounded-full glass glass-capsule text-[#1F2A24] dark:text-white flex items-center justify-center cursor-pointer" />
            </div>
          </div>

          {/* ---------------------------------------------------------------- Hero */}
          <header className="relative h-[78dvh] min-h-[520px] max-h-[760px] overflow-hidden bg-[#1C2C24]">
            <img {...photoProps(HERO, '100vw')} alt="" fetchPriority="high" className="absolute inset-0 w-full h-full object-cover" />
            <span className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/10 to-black/75" aria-hidden="true" />
            <div className="absolute inset-x-0 bottom-0 px-5 sm:px-8 pb-10 sm:pb-14">
              <div className="max-w-6xl mx-auto text-white">
                <p className="text-[12px] font-bold uppercase tracking-[0.22em] text-white/80">TANEXPO travel guide</p>
                <h1 className="mt-3 font-serif text-[44px] leading-[1.02] sm:text-7xl font-bold tracking-tight">Discover Tanzania</h1>
                <p className="mt-3 text-lg sm:text-2xl text-white/90 font-serif italic">One country. Extraordinary worlds.</p>
                <dl className="mt-7 flex flex-wrap gap-x-8 gap-y-3">
                  {[
                    [String(DISCOVER_PLACES.length), 'places'],
                    ['4', 'regions'],
                    [String(unescoCount), 'UNESCO World Heritage sites'],
                    [String(goodNowCount), `at their best in ${MONTHS_LONG[month]}`]
                  ].map(([n, l]) => (
                    <div key={l}>
                      <dt className="sr-only">{l}</dt>
                      <dd className="flex items-baseline gap-2">
                        <span className="font-serif text-3xl font-bold">{n}</span>
                        <span className="text-[13px] text-white/80">{l}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </header>

          <main className="max-w-6xl mx-auto px-4 sm:px-8 pb-28">
            {/* Search + section shortcuts */}
            <div className="-mt-7 relative z-[1]">
              <label className="flex items-center gap-3 h-14 px-5 rounded-full bg-white dark:bg-[#152019] shadow-lg border border-[#EDE5D5] dark:border-[#23352A]">
                <Search className="w-5 h-5 text-[#6B7A72] shrink-0" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search parks, islands, towns..."
                  aria-label="Search places in Tanzania"
                  className="flex-1 min-w-0 bg-transparent text-[16px] text-[#1F2A24] dark:text-[#EDF3EF] placeholder:text-[#8A968F] outline-hidden"
                />
                {query && (
                  <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7A72] cursor-pointer">
                    <X className="w-4 h-4" />
                  </button>
                )}
              </label>
              <nav aria-label="Sections" className="mt-4 -mx-4 px-4 scroll-px-4 sm:mx-0 sm:px-0 sm:scroll-px-0 flex gap-2 overflow-x-auto [scrollbar-width:none]" data-no-swipe>
                {[['dt-regions', 'Regions'], ...DISCOVER_THEMES.map((t) => [`dt-${t.id}`, t.title.split(' and ')[0]]), ['dt-plan', 'Plan your trip']].map(([id, label]) => (
                  <button key={id} type="button" onClick={() => jump(id)} className="shrink-0 h-10 px-4 rounded-full bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] text-[13px] font-semibold text-[#284435] dark:text-[#EDF3EF] cursor-pointer hover:border-[#284435]">
                    {label}
                  </button>
                ))}
              </nav>
            </div>

            {/* ---------------------------------------------------------------- Regions */}
            <section id="dt-regions" className="pt-14 scroll-mt-20" aria-labelledby="dt-regions-title">
              <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-[#D97843]">Explore by region</p>
              <h2 id="dt-regions-title" className="mt-2 font-serif text-[32px] sm:text-5xl font-bold leading-tight text-[#1F2A24] dark:text-[#EDF3EF]">Four Tanzanias in one</h2>
              <p className="mt-2 max-w-2xl text-[15px] text-[#6B7A72] dark:text-[#8DA195]">Tanzania is big: most trips focus on one or two regions. Tap a region to see only its places.</p>
              <div className="mt-6 -mx-4 px-4 scroll-px-4 sm:mx-0 sm:px-0 sm:scroll-px-0 flex sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-4 overflow-x-auto snap-x snap-mandatory [scrollbar-width:none]" data-no-swipe>
                {DISCOVER_REGIONS.map((r) => {
                  const count = DISCOVER_PLACES.filter((p) => p.region === r.id).length;
                  const active = region === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => chooseRegion(r.id)}
                      aria-pressed={active}
                      className={`group relative shrink-0 w-[80%] xs:w-[64%] sm:w-auto snap-start h-[340px] sm:h-[380px] rounded-[26px] overflow-hidden text-left cursor-pointer ${active ? 'ring-4 ring-[#D97843] ring-offset-2 ring-offset-[#FAF7F2] dark:ring-offset-[#0D1511]' : ''}`}
                      style={{ backgroundImage: `linear-gradient(135deg, ${REGION_TINT[r.id].from}, ${REGION_TINT[r.id].to})` }}
                    >
                      <img {...photoProps(r.photo, '(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 80vw')} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
                      <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" aria-hidden="true" />
                      <span className="absolute inset-x-0 bottom-0 p-5 text-white">
                        <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-white/80">
                          <span className="w-2 h-2 rounded-full" style={{ background: REGION_TINT[r.id].dot }} aria-hidden="true" />
                          {r.tagline}
                        </span>
                        <span className="block mt-1.5 font-serif text-2xl font-bold leading-tight">{r.name}</span>
                        <span className="block mt-1.5 text-[13px] text-white/85 line-clamp-3">{r.blurb}</span>
                        <span className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-bold">
                          {active ? 'Showing this region' : `${count} places`}
                          <ArrowRight className="w-4 h-4" />
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Active filters */}
            {filtering && (
              <div className="sticky top-[max(4.25rem,calc(env(safe-area-inset-top)+3.75rem))] z-[2] mt-8 flex items-center gap-2 flex-wrap p-2 pl-4 rounded-full bg-[#284435] text-white shadow-lg w-fit max-w-full" role="status">
                <span className="text-[13px] font-semibold">
                  {`${filtered.length} ${filtered.length === 1 ? 'place' : 'places'}`}
                  {region ? ` · ${DISCOVER_REGIONS.find((r) => r.id === region)!.name}` : ''}
                  {activity ? ` · ${activityLabel(activity)}` : ''}
                  {q ? ` · "${query.trim()}"` : ''}
                </span>
                <button type="button" onClick={clearFilters} className="h-8 px-3 rounded-full bg-white/15 hover:bg-white/25 text-[12px] font-bold flex items-center gap-1 cursor-pointer">
                  <X className="w-3.5 h-3.5" /> Clear
                </button>
              </div>
            )}

            {/* ---------------------------------------------------------------- Themes */}
            {DISCOVER_THEMES.map((t) => {
              const list = filtered.filter((p) => p.theme === t.id);
              const all = expanded[t.id] || filtering;
              const shown = all ? list : list.slice(0, PREVIEW);
              return (
                <section key={t.id} id={`dt-${t.id}`} className="pt-14 scroll-mt-20" aria-labelledby={`dt-${t.id}-title`}>
                  <div className="flex items-end justify-between gap-4">
                    <div>
                      <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-[#D97843]">{t.subtitle}</p>
                      <h2 id={`dt-${t.id}-title`} className="mt-2 font-serif text-[28px] sm:text-4xl font-bold leading-tight text-[#1F2A24] dark:text-[#EDF3EF]">{t.title}</h2>
                    </div>
                    <span className="shrink-0 text-[13px] font-semibold text-[#6B7A72]">{list.length}</span>
                  </div>
                  {list.length === 0 ? (
                    <p className="mt-5 p-5 rounded-3xl bg-white dark:bg-[#152019] border border-[#EDE5D5] dark:border-[#23352A] text-[14px] text-[#6B7A72]">Nothing here for this filter.</p>
                  ) : (
                    <>
                      <div className="mt-6 -mx-4 px-4 scroll-px-4 sm:mx-0 sm:px-0 sm:scroll-px-0 flex sm:grid sm:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-x-5 sm:gap-y-8 overflow-x-auto sm:overflow-visible snap-x snap-mandatory [scrollbar-width:none]" data-no-swipe>
                        {shown.map((p) => card(p))}
                      </div>
                      {!all && list.length > PREVIEW && (
                        <button
                          type="button"
                          onClick={() => setExpanded((e) => ({ ...e, [t.id]: true }))}
                          className="mt-6 h-11 px-5 rounded-full border border-[#284435] text-[#284435] dark:text-[#EDF3EF] dark:border-[#3A5644] text-[14px] font-bold cursor-pointer hidden sm:inline-flex items-center gap-2"
                        >
                          {`Show all ${list.length}`} <ArrowRight className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                </section>
              );
            })}

            {/* ---------------------------------------------------------------- Plan */}
            <section id="dt-plan" className="pt-16 scroll-mt-20" aria-labelledby="dt-plan-title">
              <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-[#D97843]">Travel planning</p>
              <h2 id="dt-plan-title" className="mt-2 font-serif text-[32px] sm:text-5xl font-bold leading-tight text-[#1F2A24] dark:text-[#EDF3EF]">Plan your trip</h2>

              <h3 className="mt-8 text-[13px] font-bold uppercase tracking-[0.14em] text-[#8A968F]">What do you want to do?</h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {activities.map((c) => {
                  const n = DISCOVER_PLACES.filter((p) => p.activities.includes(c.id)).length;
                  const active = activity === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setActivity(active ? null : c.id);
                        if (!active) window.setTimeout(() => jump('dt-parks'), 50);
                      }}
                      className={`h-11 px-4 rounded-full border text-[14px] font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                        active ? 'bg-[#284435] border-[#284435] text-white' : 'bg-white dark:bg-[#152019] border-[#E8DFC9] dark:border-[#23352A] text-[#284435] dark:text-[#EDF3EF] hover:border-[#284435]'
                      }`}
                    >
                      {activityLabel(c.id)}
                      <span className={`text-[12px] ${active ? 'text-white/75' : 'text-[#8A968F]'}`}>{n}</span>
                    </button>
                  );
                })}
              </div>

              <h3 className="mt-10 text-[13px] font-bold uppercase tracking-[0.14em] text-[#8A968F]">Month by month</h3>
              <div className="mt-3 -mx-4 px-4 scroll-px-4 sm:mx-0 sm:px-0 sm:scroll-px-0 flex sm:grid sm:grid-cols-3 lg:grid-cols-4 gap-3 overflow-x-auto snap-x [scrollbar-width:none]" data-no-swipe>
                {MONTH_NOTES.map((note, i) => {
                  const n = DISCOVER_PLACES.filter((p) => p.bestMonths.includes(i + 1)).length;
                  const now = i === month;
                  return (
                    <div
                      key={i}
                      className={`shrink-0 w-[62%] xs:w-[46%] sm:w-auto snap-start p-4 rounded-[20px] border ${
                        now ? 'bg-[#284435] border-[#284435] text-white' : 'bg-white dark:bg-[#152019] border-[#EDE5D5] dark:border-[#23352A]'
                      }`}
                    >
                      <p className={`flex items-center justify-between text-[12px] font-bold uppercase tracking-[0.14em] ${now ? 'text-white/80' : 'text-[#D97843]'}`}>
                        {MONTHS_LONG[i]}
                        {now && <span className="px-2 py-0.5 rounded-full bg-white/20 text-[10px] normal-case tracking-normal">Now</span>}
                      </p>
                      <p className={`mt-2 text-[14px] leading-snug ${now ? 'text-white' : 'text-[#33433A] dark:text-[#D2DED6]'}`}>{note}</p>
                      <p className={`mt-3 text-[12px] font-semibold ${now ? 'text-white/75' : 'text-[#8A968F]'}`}>{`${n} places at their best`}</p>
                    </div>
                  );
                })}
              </div>

              <h3 className="mt-10 text-[13px] font-bold uppercase tracking-[0.14em] text-[#8A968F]">Good to know</h3>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {TRAVEL_TIPS.map((tip) => (
                  <div key={tip.title} className="p-5 rounded-[20px] bg-white dark:bg-[#152019] border border-[#EDE5D5] dark:border-[#23352A]">
                    <p className="font-serif text-lg font-bold text-[#1F2A24] dark:text-[#EDF3EF]">{tip.title}</p>
                    <p className="mt-1.5 text-[14px] leading-relaxed text-[#4D5E55] dark:text-[#B5C5BC]">{tip.body}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* ---------------------------------------------------------------- Book */}
            <section className="mt-16 relative rounded-[28px] overflow-hidden bg-[#1C2C24]" aria-labelledby="dt-book-title">
              <img {...photoProps('/photos/serengeti-balloon', '(min-width: 1152px) 1152px, 100vw')} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover opacity-60" />
              <span className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/50 to-transparent" aria-hidden="true" />
              <div className="relative p-7 sm:p-12 max-w-xl text-white">
                <Compass className="w-8 h-8 text-[#E9903A]" />
                <h2 id="dt-book-title" className="mt-3 font-serif text-3xl sm:text-4xl font-bold leading-tight">Ready to go?</h2>
                <p className="mt-2 text-[15px] text-white/85">Tell local operators where you want to go and when. They reply with a quote you can compare, and you pay safely in the app.</p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setHomeCategory('all');
                      setTouristTab('explore');
                      onClose();
                    }}
                    className="h-12 px-6 rounded-2xl bg-[#D97843] hover:bg-[#C26532] text-white text-[15px] font-bold flex items-center gap-2 cursor-pointer"
                  >
                    See local operators <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTouristTab('compliance');
                      onClose();
                    }}
                    className="h-12 px-5 rounded-2xl bg-white/15 hover:bg-white/25 text-white text-[14px] font-bold flex items-center gap-2 cursor-pointer"
                  >
                    <Scale className="w-4 h-4" /> Before you travel
                  </button>
                </div>
              </div>
            </section>

            <footer className="mt-10 flex flex-col sm:flex-row sm:items-center gap-2 justify-between text-[12px] text-[#8A968F]">
              <p className="flex items-center gap-1.5"><BadgeCheck className="w-4 h-4" /> Facts checked in December 2026. Seasons and access can change: confirm with your operator.</p>
              <p>Photos: Wikimedia Commons contributors (see Photo credits in the footer).</p>
            </footer>
          </main>
        </div>
      </div>

      {open && <DiscoverPlaceSheet place={open} onClose={() => setOpen(null)} onSeeOperators={seeOperators} />}
    </div>
  );
};
