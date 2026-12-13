import { coverPhoto } from '../shared/MediaGallery';
import { photoProps } from '../../utils/images';
import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Provider } from '../../types';
import { Search, Star, ShieldCheck, Heart, ArrowRight, SlidersHorizontal, X, Check } from 'lucide-react';
import { openSearch } from '../../hooks/uiStores';
import { useTaste } from '../../personal/taste';
import { forYou, rankCategoryIds, rankPlaces, rankProviders } from '../../personal/rank';
import { goodInMonth } from '../../utils/season';
import { ForYouRow, WelcomeBack } from './ForYou';
import { TravelerChecklist } from '../onboarding/Checklists';

/**
 * Home: one search bar, then three calm rows: things to do, places, operators.
 * Everything else (map, laws, account prompts) lives in its own tab or appears when needed.
 */
/** Paid Sponsored spots (max 2 per activity, verified operators only), loaded once per visit. */
let sponsoredCache: { providerId: number; slot: string }[] | null = null;
function useSponsored() {
  const [list, setList] = useState(sponsoredCache || []);
  useEffect(() => {
    if (sponsoredCache) return;
    fetch('/api/promotions/active')
      .then((r) => (r.ok ? r.json() : { sponsored: [] }))
      .then((d) => {
        sponsoredCache = Array.isArray(d.sponsored) ? d.sponsored : [];
        setList(sponsoredCache);
      })
      .catch(() => {});
  }, []);
  return list;
}

export const TouristHome: React.FC = () => {
  const {
    categories,
    setTouristTab,
    homeCategory,
    setHomeCategory,
    catalogError,
    retryCatalog,
    destinations,
    providers,
    listings,
    savedProviderIds,
    toggleSaveProvider,
    setSelectedProvider,
    setSelectedDestination,
    comparedProviderIds,
    toggleCompareProvider,
    setIsCompareModalOpen,
    clearCompare,
    formatPrice,
    currentUser,
    isGuest,
    startOnboarding,
    catalogLoaded,
    language,
    t
  } = useApp();
  const sw = language === 'sw';

  // Shared with the Explore tab, whose "See operators" button sets it.
  const selectedCategory = homeCategory;
  const setSelectedCategory = setHomeCategory;

  // Arriving from Explore with a category: jump to the operator list.
  useEffect(() => {
    if (homeCategory === 'all') return;
    const timer = window.setTimeout(() => document.getElementById('operators-directory')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    return () => window.clearTimeout(timer);
    // Only on arrival; later category taps on Home keep the user where they are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sponsored = useSponsored();
  const sponsoredIds = new Set(
    sponsored.filter((s) => selectedCategory === 'all' || s.slot === selectedCategory).map((s) => s.providerId)
  );
  const matching = providers.filter(
    (p) => selectedCategory === 'all' || p.category === selectedCategory || sponsoredIds.has(p.id)
  );
  // Sponsored operators first (clearly labelled), then everyone else in the usual order.
  // What the app learned on this phone (needs a few taps before it changes anything).
  const { taste, strength } = useTaste();
  const personal = strength >= 3;
  // Verified operators before ones still waiting for their licence check (stable otherwise).
  const others = matching.filter((p) => !sponsoredIds.has(p.id)).sort((a, b) => Number(!!b.verified) - Number(!!a.verified));
  const filteredProviders = [...matching.filter((p) => sponsoredIds.has(p.id)), ...(personal ? rankProviders(others, listings, taste) : others)];
  const activeCategory = categories.find((c) => c.id === selectedCategory);
  const firstName = !isGuest && currentUser?.name ? currentUser.name.split(' ')[0] : '';
  const allPlaces = destinations.filter((d) => d.featuredImage);
  const places = personal ? rankPlaces(allPlaces, taste) : allPlaces;
  const picks = personal
    ? forYou({
        taste,
        providers,
        listings,
        places: allPlaces,
        categoryLabel: (id) => {
          const c = categories.find((x) => x.id === id);
          // "Mountain Climbing & Hiking" -> "mountain climbing": short enough for a label on a photo.
          return (sw && c?.labelSw ? c.labelSw : c?.label || id).split(/\s*&\s*/)[0].toLowerCase();
        },
        categoryPhoto: (id) => categories.find((x) => x.id === id)?.photo,
        bestThisMonth: (d, m) => goodInMonth(d.bestTimeToVisit, m - 1)
      })
    : [];

  const categoryPhoto = (p: Provider) => categories.find((c) => c.id === p.category)?.photo || '/photos/serengeti-plains';

  return (
    <div className="space-y-10 pb-10">
      {/* Greeting + the one search bar */}
      <section className="pt-2 sm:pt-6 space-y-4">
        <div className="space-y-1.5">
          <h1 className="font-serif text-[34px] leading-[1.1] sm:text-5xl font-bold tracking-tight text-[#1F2A24] dark:text-[#EDF3EF]">
            {firstName ? `Karibu, ${firstName}` : 'Discover Tanzania'}
          </h1>
          <p className="text-[15px] text-[#6B7A72] dark:text-[#8DA195]">Trips with licensed local operators, booked direct.</p>
        </div>
        <button
          type="button"
          onClick={openSearch}
          className="w-full max-w-2xl flex items-center gap-3 h-14 px-5 rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] shadow-[0_6px_24px_-12px_rgba(40,68,53,0.35)] text-left cursor-pointer hover:border-[#CDBFA5] transition-colors"
        >
          <Search className="w-5 h-5 text-[#284435] dark:text-[#E8B94A] shrink-0" strokeWidth={2.3} />
          <span className="text-[15px] text-[#8A9790] dark:text-[#7E9286] truncate">Search places, operators, trips...</span>
        </button>
      </section>

      {catalogError && providers.length === 0 && (
        <div role="alert" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-sm text-amber-900 dark:text-amber-200">
          <span>
            {typeof navigator !== 'undefined' && !navigator.onLine
              ? "You're offline. Connect to the internet, then tap Retry."
              : "Can't reach the TANEXPO server right now. If you opened a demo link, the demo may have stopped or moved to a new link: ask for the latest one."}
          </span>
          <button
            type="button"
            onClick={() => void retryCatalog()}
            className="min-h-[44px] px-5 rounded-xl bg-[#284435] hover:bg-[#1E332A] text-white text-sm font-bold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      <WelcomeBack />
      <TravelerChecklist />

      {picks.length >= 2 && <ForYouRow items={picks} />}

      {/* Things to do */}
      <section className="space-y-3">
        <SectionHead title={t('explore.by.exp', 'Things to do in Tanzania')} />
        <div
          role="list"
          className="-mx-3 px-3 sm:mx-0 sm:px-0 flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:none] lg:grid lg:grid-cols-5 lg:overflow-visible"
        >
          {[
            { id: 'all' as const, label: sw ? 'Zote' : 'All activities', places: sw ? 'Kila kitu, kote Tanzania' : 'Everything in Tanzania', photo: '/photos/serengeti-plains' },
            ...(personal ? rankCategoryIds(categories, taste) : categories).map((cat) => ({ id: cat.id, label: sw && cat.labelSw ? cat.labelSw : cat.label, places: cat.sub, photo: cat.photo }))
          ].map((tile) => {
            const isSelected = selectedCategory === tile.id;
            return (
              <button
                key={tile.id}
                role="listitem"
                type="button"
                aria-pressed={isSelected}
                aria-label={`${tile.label}: ${tile.places}`}
                onClick={() => setSelectedCategory(tile.id)}
                className={`group relative shrink-0 snap-start w-[40%] sm:w-[28%] lg:w-auto h-44 sm:h-52 overflow-hidden rounded-3xl text-left cursor-pointer bg-[#284435] transition-shadow ${
                  isSelected ? 'ring-3 ring-[#E8B94A] ring-offset-2 ring-offset-[#FAF7F2] dark:ring-offset-[#0D1511]' : ''
                }`}
              >
                {tile.photo && (
                  <img
                    {...photoProps(tile.photo, '(min-width: 1024px) 20vw, (min-width: 640px) 28vw, 40vw')}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                  />
                )}
                <span className="absolute inset-0 bg-linear-to-t from-black/85 via-black/15 to-transparent" />
                <span className="absolute left-3.5 right-3.5 bottom-3.5 text-white">
                  <span className="block font-serif font-bold text-[15px] leading-tight">{tile.label}</span>
                  <span className="block text-[11px] leading-snug mt-1 text-white/75 line-clamp-1">{tile.places}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Places to visit */}
      {places.length > 0 && (
        <section className="space-y-3">
          <SectionHead title="Places to visit" action={{ label: 'See all', onClick: () => { setTouristTab('places'); window.scrollTo({ top: 0 }); } }} />
          <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:none]">
            {places.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setSelectedDestination(d)}
                className="group shrink-0 snap-start w-[72%] sm:w-[42%] lg:w-[30%] text-left cursor-pointer"
              >
                <span className="block relative h-40 sm:h-48 rounded-3xl overflow-hidden bg-[#284435]">
                  <img
                    {...photoProps(d.featuredImage!, '(min-width: 1024px) 30vw, (min-width: 640px) 42vw, 72vw', [640])}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                  />
                </span>
                <span className="block mt-2 px-1 font-serif font-bold text-[15px] text-[#1F2A24] dark:text-[#EDF3EF] leading-snug line-clamp-1">{d.name}</span>
                <span className="block px-1 text-xs text-[#6B7A72] dark:text-[#8DA195] line-clamp-1">{d.region}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Verified operators */}
      <section id="operators-directory" className="space-y-4 scroll-mt-20">
        <div className="space-y-1.5">
          <SectionHead title={t('verified.operators', 'Local operators')} />
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7A72] dark:text-[#8DA195]">
            {activeCategory ? (
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className="inline-flex items-center gap-1.5 h-8 pl-3 pr-2 rounded-full bg-[#284435] text-white font-semibold cursor-pointer"
              >
                <span>{sw && activeCategory.labelSw ? activeCategory.labelSw : activeCategory.label}</span>
                <X className="w-3.5 h-3.5" aria-label="Show all" />
              </button>
            ) : null}
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              Verified = licence checked by TANEXPO
            </span>
          </div>
        </div>

        {!catalogLoaded ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5" aria-busy="true" aria-label="Loading operators">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="rounded-3xl overflow-hidden bg-white dark:bg-[#152019] border border-[#EDE5D5] dark:border-[#23352A]">
                <div className="h-44 bg-[#F3EFE6] dark:bg-[#1A2820]" />
                <div className="p-4 space-y-2">
                  <div className="h-4 w-2/3 rounded bg-[#EDE5D5] dark:bg-[#1A2820]" />
                  <div className="h-3 w-1/3 rounded bg-[#F3EFE6] dark:bg-[#1A2820]" />
                </div>
              </div>
            ))}
          </div>
        ) : providers.length === 0 ? (
          <div className="rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] p-10 text-center space-y-3">
            <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF]">No operators listed yet</h3>
            <p className="text-sm text-[#6B7A72] dark:text-[#8DA195]">Are you a licensed Tanzanian tour operator, mountain guide, or coastal host? Be the first to publish packages on TANEXPO.</p>
            <button type="button" onClick={() => startOnboarding('signup_provider')} className="h-11 px-5 bg-[#284435] text-white rounded-xl text-sm font-bold cursor-pointer">
              Join as an Operator
            </button>
          </div>
        ) : filteredProviders.length === 0 ? (
          <div className="rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] p-10 text-center space-y-3">
            <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF]">No operators found</h3>
            <button type="button" onClick={() => setSelectedCategory('all')} className="h-11 px-5 bg-[#284435] text-white rounded-xl text-sm font-bold cursor-pointer">
              Show all
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredProviders.map((provider) => {
              const providerListings = listings.filter((l) => l.providerId === provider.id && l.active);
              const minPrice = providerListings.length > 0 ? Math.min(...providerListings.map((l) => l.priceTZS)) : 0;
              const isSaved = savedProviderIds.includes(provider.id);
              const isCompared = comparedProviderIds.includes(provider.id);
              const cover = coverPhoto(provider.media) || providerListings.map((l) => coverPhoto(l.media)).find(Boolean);
              return (
                <article
                  key={provider.id}
                  className={`group relative rounded-3xl overflow-hidden bg-white dark:bg-[#152019] border transition-shadow hover:shadow-lg ${
                    isCompared ? 'border-[#284435] ring-2 ring-[#284435]/25' : 'border-[#EDE5D5] dark:border-[#23352A]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedProvider(provider)}
                    className="block w-full text-left cursor-pointer"
                  >
                    <span className="block relative h-48 overflow-hidden bg-[#284435]">
                      {cover ? (
                        <img src={cover} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                      ) : (
                        <img {...photoProps(categoryPhoto(provider), '(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw', [640])} alt="" loading="lazy" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                      )}
                      {sponsoredIds.has(provider.id) && (
                        <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/60 text-white text-[11px] font-semibold">
                          Sponsored
                        </span>
                      )}
                    </span>
                    <span className="block p-4 pb-3">
                      <span className="flex items-start justify-between gap-3">
                        <span className="font-serif text-lg font-bold text-[#1F2A24] dark:text-[#EDF3EF] leading-snug line-clamp-2">{provider.name}</span>
                        <span className="shrink-0 inline-flex items-center gap-1 pt-1 text-[13px] font-semibold text-[#1F2A24] dark:text-[#EDF3EF]">
                          <Star className="w-3.5 h-3.5 fill-[#E8B94A] text-[#E8B94A]" />
                          {provider.reviewsCount > 0 ? (
                            <>
                              {provider.rating.toFixed(1)}
                              <span className="font-normal text-[#8A9790]">({provider.reviewsCount})</span>
                            </>
                          ) : (
                            <span>New</span>
                          )}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-[#6B7A72] dark:text-[#8DA195]">
                        <span className="truncate">{provider.location}</span>
                        {provider.verified && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold shrink-0">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Verified
                            </span>
                          </>
                        )}
                      </span>
                      <span className="mt-3 flex items-center justify-between gap-3">
                        <span className="text-[13px] text-[#6B7A72] dark:text-[#8DA195]">
                          {minPrice > 0 ? (
                            <>
                              <span>From </span>
                              <span className="font-bold text-[15px] text-[#284435] dark:text-[#E8B94A]">{formatPrice(minPrice)}</span>
                            </>
                          ) : (
                            'On Request'
                          )}
                        </span>
                        <ArrowRight className="w-5 h-5 text-[#284435] dark:text-[#E8B94A] shrink-0 group-hover:translate-x-0.5 transition-transform" />
                      </span>
                    </span>
                  </button>

                  {/* Overlay actions on the photo */}
                  <div className="absolute top-3 right-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleCompareProvider(provider.id)}
                      aria-pressed={isCompared}
                      aria-label={isCompared ? `Remove ${provider.name} from comparison` : `Compare ${provider.name}`}
                      className={`h-9 px-3 rounded-full text-xs font-bold flex items-center gap-1 cursor-pointer shadow-sm ${
                        isCompared ? 'bg-[#284435] text-white' : 'bg-white/90 text-[#284435] hover:bg-white'
                      }`}
                    >
                      {isCompared && <Check className="w-3.5 h-3.5" />}
                      Compare
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSaveProvider(provider.id)}
                      aria-pressed={isSaved}
                      aria-label={isSaved ? `Remove ${provider.name} from saved` : `Save ${provider.name}`}
                      className="w-9 h-9 rounded-full bg-white/90 hover:bg-white flex items-center justify-center cursor-pointer shadow-sm"
                    >
                      <Heart className={`w-4 h-4 ${isSaved ? 'fill-red-500 text-red-500' : 'text-[#284435]'}`} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Compare dock: only while something is selected */}
      {comparedProviderIds.length > 0 && (
        <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-1.5rem)] bg-[#1C2C24]/95 glass text-white px-4 sm:px-5 py-2.5 rounded-full shadow-2xl border border-white/20 flex items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-2 text-xs shrink-0">
            <SlidersHorizontal className="w-4 h-4 text-[#E8B94A]" />
            <span>
              <strong>{comparedProviderIds.length}</strong> selected
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsCompareModalOpen(true)}
            className="min-h-[36px] px-4 py-1.5 rounded-full bg-[#E8B94A] hover:bg-[#D4A335] text-[#1C2C24] text-xs font-bold transition-colors cursor-pointer shrink-0"
          >
            {t('compare.btn', 'Compare')}
          </button>
          <button
            type="button"
            onClick={clearCompare}
            aria-label="Clear comparison list"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-zinc-300 hover:text-white rounded-full cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

const SectionHead: React.FC<{ title: string; action?: { label: string; onClick: () => void } }> = ({ title, action }) => (
  <div className="flex items-end justify-between gap-3">
    <h2 className="font-serif text-[22px] sm:text-2xl font-bold text-[#1F2A24] dark:text-[#EDF3EF] leading-tight">{title}</h2>
    {action && (
      <button type="button" onClick={action.onClick} className="shrink-0 text-sm font-semibold text-[#284435] dark:text-[#E8B94A] hover:underline cursor-pointer">
        {action.label}
      </button>
    )}
  </div>
);
