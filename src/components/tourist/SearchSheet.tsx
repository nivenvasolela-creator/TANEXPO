import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, MapPin, Building2, Package, Clock, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';
import { photoProps } from '../../utils/images';
import { coverPhoto } from '../shared/MediaGallery';
import { categories } from '../../data/initialData';

const RECENT_KEY = 'tanexpo_recent_searches';
const POPULAR = ['Serengeti', 'Kilimanjaro', 'Zanzibar', 'Ngorongoro', 'Diving', 'Migration'];

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveRecent(q: string) {
  const v = q.trim();
  if (v.length < 2) return;
  try {
    const next = [v, ...readRecent().filter((x) => norm(x) !== norm(v))].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked */
  }
}

/**
 * Search at the bottom: a sheet whose search field sits at the BOTTOM, under the thumb, and stays
 * above the phone keyboard. Results (places, operators, packages) fill the space above it.
 */
export const SearchSheet: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const {
    destinations,
    providers,
    listings,
    setSelectedDestination,
    setSelectedProvider,
    setTouristTab,
    setHomeCategory,
    formatPrice,
    language
  } = useApp();
  const sw = language === 'sw';
  const dialogRef = useModalAccessibility(true, onClose);
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [recent, setRecent] = useState<string[]>(readRecent);
  // The sheet lives inside the VISIBLE part of the screen (above the keyboard). Modern Android Chrome
  // and iOS Safari overlay the keyboard without shrinking the page, so sizing to the full screen and
  // pushing up by the keyboard height pushed the top of the sheet off-screen and froze the list.
  const [vp, setVp] = useState<{ top: number; height: number } | null>(null);
  const [dragY, setDragY] = useState(0);
  const dragRef = useRef<{ startY: number; startT: number } | null>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    const update = () =>
      setVp(vv ? { top: vv.offsetTop, height: vv.height } : { top: 0, height: window.innerHeight });
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  useEffect(() => {
    // Focus after the slide-up finishes, so the keyboard and the animation do not fight.
    const id = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 340);
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(id);
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, []);

  // Like Spotlight: starting to scroll the results puts the keyboard away so you can see them.
  const dismissKeyboard = () => {
    if (document.activeElement === inputRef.current) inputRef.current?.blur();
  };

  // Pull the grabber down to close (Apple sheet behaviour).
  const onGrabStart = (e: React.PointerEvent) => {
    dragRef.current = { startY: e.clientY, startT: Date.now() };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onGrabMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    setDragY(Math.max(0, e.clientY - dragRef.current.startY));
  };
  const onGrabEnd = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    const velocity = dragY / Math.max(1, Date.now() - d.startT);
    if (dragY > 120 || (velocity > 0.5 && dragY > 30)) onClose();
    else setDragY(0);
  };

  const isPhone = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches;
  const sheetHeight = vp ? (isPhone ? Math.max(260, Math.min(vp.height - 12, vp.height * 0.94)) : Math.min(vp.height * 0.8, 720)) : undefined;

  const query = norm(q.trim());
  const results = useMemo(() => {
    if (query.length < 2) return null;
    const words = query.split(/\s+/).filter(Boolean);
    const hit = (...fields: (string | undefined)[]) => {
      const hay = norm(fields.filter(Boolean).join(' '));
      return words.every((w) => hay.includes(w));
    };
    const providerById = new Map(providers.map((p) => [p.id, p]));
    return {
      places: destinations.filter((d) => hit(d.name, d.region, d.tagline, d.categoryId)).slice(0, 5),
      operators: providers.filter((p) => hit(p.name, p.location, p.region, p.tagline, p.about, p.category)).slice(0, 5),
      packages: listings
        .filter((l) => l.active && providerById.has(l.providerId) && hit(l.title, l.description, l.category, l.duration))
        .slice(0, 6)
        .map((l) => ({ listing: l, provider: providerById.get(l.providerId)! }))
    };
  }, [query, destinations, providers, listings]);

  const total = results ? results.places.length + results.operators.length + results.packages.length : 0;

  const pick = (fn: () => void) => {
    saveRecent(q);
    onClose();
    // Open the result after this sheet's close has started, so back returns to the page.
    window.setTimeout(fn, 0);
  };

  const sectionTitle = 'px-1 pt-4 pb-2 text-[11px] font-bold uppercase tracking-wider text-[#6B7A72] dark:text-[#8DA195]';
  const row =
    'w-full min-h-[56px] flex items-center gap-3 p-2 rounded-2xl text-left bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] hover:border-[#D97843] cursor-pointer';

  return (
    <div
      className="fixed inset-x-0 z-50 bg-black/45 flex items-end sm:items-center justify-center animate-fade-in"
      style={vp ? { top: vp.top, height: vp.height } : { top: 0, bottom: 0 }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={sw ? 'Tafuta' : 'Search'}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="sheet-up relative w-full sm:max-w-xl flex flex-col bg-[#FAF7F2] dark:bg-[#0D1511] rounded-t-[28px] sm:rounded-[28px] shadow-2xl border border-[#E8DFC9] dark:border-[#23352A] overflow-hidden focus:outline-hidden"
        style={{
          height: sheetHeight ?? '88dvh',
          transform: dragY ? `translate3d(0, ${dragY}px, 0)` : undefined,
          transition: dragRef.current ? 'none' : 'transform 260ms cubic-bezier(0.2, 0.9, 0.2, 1)'
        }}
      >
        <div
          className="pt-2.5 pb-2 flex justify-center touch-none cursor-grab"
          aria-hidden="true"
          onPointerDown={onGrabStart}
          onPointerMove={onGrabMove}
          onPointerUp={onGrabEnd}
          onPointerCancel={onGrabEnd}
        >
          <span className="w-10 h-1.5 rounded-full bg-[#D9CEBF] dark:bg-[#2A3E31]" />
        </div>

        {/* Results scroll above the field */}
        <div
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-4 [-webkit-overflow-scrolling:touch] touch-pan-y"
          data-no-swipe
          onTouchMove={dismissKeyboard}
          onWheel={dismissKeyboard}
        >
          {!results && (
            <>
              {recent.length > 0 && (
                <>
                  <div className="flex items-center justify-between">
                    <p className={sectionTitle}>{sw ? 'Ulizotafuta' : 'Recent'}</p>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          localStorage.removeItem(RECENT_KEY);
                        } catch {
                          /* storage blocked */
                        }
                        setRecent([]);
                      }}
                      className="pt-3 text-[11px] font-semibold text-[#D97843] cursor-pointer"
                    >
                      {sw ? 'Futa' : 'Clear'}
                    </button>
                  </div>
                  <div className="space-y-1">
                    {recent.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setQ(r)}
                        className="w-full min-h-[44px] flex items-center gap-3 px-2 rounded-xl text-left text-sm text-[#1F2A24] dark:text-[#EDF3EF] hover:bg-white dark:hover:bg-[#152019] cursor-pointer"
                      >
                        <Clock className="w-4 h-4 text-[#8A9790]" />
                        <span className="flex-1 truncate">{r}</span>
                        <ArrowUpRight className="w-4 h-4 text-[#8A9790]" />
                      </button>
                    ))}
                  </div>
                </>
              )}

              <p className={sectionTitle}>{sw ? 'Zinazotafutwa sana' : 'Popular'}</p>
              <div className="flex flex-wrap gap-2">
                {POPULAR.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setQ(p)}
                    className="min-h-[40px] px-3.5 rounded-full bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] text-[13px] font-semibold text-[#284435] dark:text-[#E2ECE5] cursor-pointer"
                  >
                    {p}
                  </button>
                ))}
              </div>

              <p className={sectionTitle}>{sw ? 'Shughuli' : 'Things to do'}</p>
              <div className="grid grid-cols-3 gap-2">
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      pick(() => {
                        setHomeCategory(c.id);
                        setTouristTab('explore');
                      })
                    }
                    className="min-h-[72px] p-2 rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] flex flex-col items-center justify-center gap-1 text-center cursor-pointer"
                  >
                    <span className="text-xl" aria-hidden="true">
                      {c.emoji}
                    </span>
                    <span className="text-[11px] font-semibold leading-tight text-[#1F2A24] dark:text-[#EDF3EF] line-clamp-2">
                      {sw && c.labelSw ? c.labelSw : c.label}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          {results && total === 0 && (
            <div className="py-16 text-center">
              <Search className="w-8 h-8 mx-auto text-[#C9BFAF]" />
              <p className="mt-3 text-sm font-semibold text-[#1F2A24] dark:text-[#EDF3EF]">
                {sw ? `Hakuna matokeo ya "${q.trim()}"` : `Nothing found for "${q.trim()}"`}
              </p>
              <p className="mt-1 text-xs text-[#6B7A72] dark:text-[#8DA195]">
                {sw ? 'Jaribu jina la hifadhi, mji au shughuli.' : 'Try a park, a town or an activity.'}
              </p>
            </div>
          )}

          {results && results.places.length > 0 && (
            <>
              <p className={sectionTitle}>{sw ? 'Maeneo' : 'Places'}</p>
              <div className="space-y-2">
                {results.places.map((d) => (
                  <button key={d.id} type="button" className={row} onClick={() => pick(() => setSelectedDestination(d))}>
                    {d.featuredImage ? (
                      <img {...photoProps(d.featuredImage, '56px', [400])} alt="" className="w-12 h-12 rounded-xl object-cover shrink-0" />
                    ) : (
                      <span className="w-12 h-12 rounded-xl bg-[#EAF3EC] flex items-center justify-center shrink-0">
                        <MapPin className="w-5 h-5 text-[#284435]" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-[#1F2A24] dark:text-[#EDF3EF] truncate">{d.name}</span>
                      <span className="block text-xs text-[#6B7A72] dark:text-[#8DA195] truncate">
                        {d.region} · {d.tagline}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          {results && results.operators.length > 0 && (
            <>
              <p className={sectionTitle}>{sw ? 'Waendeshaji' : 'Operators'}</p>
              <div className="space-y-2">
                {results.operators.map((p) => {
                  const cover =
                    coverPhoto(p.media) ||
                    listings
                      .filter((l) => l.providerId === p.id)
                      .map((l) => coverPhoto(l.media))
                      .find(Boolean);
                  return (
                    <button key={p.id} type="button" className={row} onClick={() => pick(() => setSelectedProvider(p))}>
                      {cover ? (
                        <img src={cover} alt="" loading="lazy" className="w-12 h-12 rounded-xl object-cover shrink-0" />
                      ) : (
                        <span className="w-12 h-12 rounded-xl bg-[#284435] text-[#E8B94A] flex items-center justify-center shrink-0">
                          <Building2 className="w-5 h-5" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 text-sm font-bold text-[#1F2A24] dark:text-[#EDF3EF]">
                          <span className="truncate">{p.name}</span>
                          {p.verified && <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                        </span>
                        <span className="block text-xs text-[#6B7A72] dark:text-[#8DA195] truncate">{p.location}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {results && results.packages.length > 0 && (
            <>
              <p className={sectionTitle}>{sw ? 'Vifurushi' : 'Packages'}</p>
              <div className="space-y-2">
                {results.packages.map(({ listing, provider }) => {
                  const cover = coverPhoto(listing.media);
                  return (
                    <button key={listing.id} type="button" className={row} onClick={() => pick(() => setSelectedProvider(provider))}>
                      {cover ? (
                        <img src={cover} alt="" loading="lazy" className="w-12 h-12 rounded-xl object-cover shrink-0" />
                      ) : (
                        <span className="w-12 h-12 rounded-xl bg-[#FAF0E9] flex items-center justify-center shrink-0">
                          <Package className="w-5 h-5 text-[#D97843]" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-[#1F2A24] dark:text-[#EDF3EF] truncate">{listing.title}</span>
                        <span className="block text-xs text-[#6B7A72] dark:text-[#8DA195] truncate">
                          {provider.name} · {listing.duration}
                        </span>
                      </span>
                      <span className="text-xs font-bold text-[#284435] dark:text-[#A3E6C0] shrink-0">
                        {formatPrice(listing.priceTZS, false)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* The field lives at the bottom, under the thumb */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveRecent(q);
            setRecent(readRecent());
            inputRef.current?.blur();
          }}
          className="px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[#E8DFC9] dark:border-[#23352A] bg-[#FAF7F2] dark:bg-[#0D1511]"
        >
          <div className="flex items-center gap-2">
            <label className="flex-1 min-w-0 flex items-center gap-2 min-h-[50px] px-4 rounded-full bg-white dark:bg-[#152019] border border-[#DED5C6] dark:border-[#2A3E31] focus-within:border-[#D97843]">
              <Search className="w-5 h-5 text-[#6B7A72] shrink-0" />
              <input
                ref={inputRef}
                data-focus-ring="parent"
                type="search"
                enterKeyHint="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={sw ? 'Tafuta maeneo, waendeshaji, safari...' : 'Search places, operators, trips...'}
                aria-label={sw ? 'Tafuta' : 'Search'}
                className="flex-1 min-w-0 bg-transparent! border-0 outline-hidden focus-visible:outline-none [&::-webkit-search-cancel-button]:appearance-none text-[16px] text-[#1F2A24] dark:text-[#EDF3EF] placeholder:text-[#8A9790]"
              />
              {q && (
                <button type="button" onClick={() => setQ('')} aria-label={sw ? 'Futa' : 'Clear'} className="p-1 rounded-full text-[#6B7A72] cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              )}
            </label>
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 min-h-[50px] px-2 text-sm font-semibold text-[#284435] dark:text-[#E2ECE5] cursor-pointer"
            >
              {sw ? 'Funga' : 'Cancel'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
