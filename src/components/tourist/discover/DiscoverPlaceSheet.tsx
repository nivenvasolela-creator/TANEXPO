import React, { useMemo } from 'react';
import { BadgeCheck, BookOpen, Clock, Info, MapPin, Navigation, Plane, Star, Users, X } from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { useModalAccessibility } from '../../../hooks/useModalAccessibility';
import type { DiscoverPlace } from '../../../data/discoverPlaces';
import { regionById } from '../../../data/discoverGuide';
import type { Provider } from '../../../types';
import { ShareButton } from '../../shared/ShareButton';
import { MonthBar, PlacePhoto, REGION_TINT } from './discoverUi';

/** Operators who likely go to this place: their activity matches and their name/location mentions it. */
export function operatorsFor(place: DiscoverPlace, providers: Provider[]): Provider[] {
  const words = place.keywords.map((k) => k.toLowerCase());
  return providers
    .filter((p) => place.activities.includes(p.category))
    .filter((p) => {
      const text = `${p.name} ${p.location || ''} ${p.region || ''}`.toLowerCase();
      return words.some((w) => text.includes(w));
    })
    .sort((a, b) => Number(Boolean(b.verified)) - Number(Boolean(a.verified)) || (b.rating || 0) - (a.rating || 0));
}

export const DiscoverPlaceSheet: React.FC<{ place: DiscoverPlace; onClose: () => void; onSeeOperators: (place: DiscoverPlace) => void }> = ({ place, onClose, onSeeOperators }) => {
  const { providers, categories, destinations, setSelectedProvider, setSelectedDestination, language } = useApp();
  const ref = useModalAccessibility(true, onClose);
  const region = regionById(place.region);
  const month = new Date().getMonth();
  const goodNow = place.bestMonths.includes(month + 1);
  const operators = useMemo(() => operatorsFor(place, providers).slice(0, 3), [place, providers]);
  const guide = place.guideId ? destinations.find((d) => d.id === place.guideId) : undefined;
  const directions = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name}, Tanzania`)}`;
  const activityLabel = (id: string) => {
    const c = categories.find((x) => x.id === id);
    return c ? (language === 'sw' && c.labelSw ? c.labelSw : c.label) : id;
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center sm:p-6 animate-fade-in" onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="discover-place-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full sm:max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden bg-white dark:bg-[#152019] rounded-t-[28px] sm:rounded-[28px] shadow-2xl focus:outline-hidden"
      >
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div className="relative">
          <PlacePhoto place={place} sizes="(min-width: 640px) 672px, 100vw" className="h-60 sm:h-72" eager />
          <span className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/25 pointer-events-none" aria-hidden="true" />
          <span className="absolute top-2.5 left-1/2 -translate-x-1/2 w-10 h-1.5 rounded-full bg-white/70 sm:hidden" aria-hidden="true" />
          <div className="absolute top-3 right-3 flex gap-2">
            <ShareButton path={`/discover/${place.id}`} title={`${place.name} · Discover Tanzania`} className="w-10 h-10 rounded-full glass glass-capsule text-[#1F2A24] dark:text-white flex items-center justify-center cursor-pointer" />
            <button type="button" onClick={onClose} aria-label="Close" className="w-10 h-10 rounded-full glass glass-capsule text-[#1F2A24] dark:text-white flex items-center justify-center cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="absolute left-5 right-5 bottom-4 text-white">
            <p className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-white/85">
              <span className="w-2 h-2 rounded-full" style={{ background: REGION_TINT[place.region].dot }} aria-hidden="true" />
              {region.name}
            </p>
            <h2 id="discover-place-title" className="font-serif text-[28px] sm:text-4xl font-bold leading-tight" data-no-translate>{place.name}</h2>
          </div>
        </div>

        <div className="p-5 sm:p-7 space-y-6">
          <div className="flex flex-wrap gap-2">
            <span className="px-3 py-1.5 rounded-full bg-[#F3EEE3] dark:bg-[#1F2E25] text-[12px] font-bold text-[#284435] dark:text-[#CFE0D5]">{place.status}</span>
            {place.unesco && (
              <span className="px-3 py-1.5 rounded-full bg-[#E9F1FB] dark:bg-[#18283A] text-[12px] font-bold text-[#1F4E7A] dark:text-[#A9CBEA] flex items-center gap-1">
                <BadgeCheck className="w-3.5 h-3.5" /> UNESCO World Heritage
              </span>
            )}
            {goodNow && <span className="px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-[12px] font-bold text-emerald-800 dark:text-emerald-300">Good time to go now</span>}
          </div>

          <p className="text-[16px] leading-relaxed text-[#33433A] dark:text-[#D2DED6]" data-no-translate>{place.blurb}</p>

          {place.note && (
            <p className="flex gap-2.5 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 text-[13px] text-amber-900 dark:text-amber-200">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span data-no-translate>{place.note}</span>
            </p>
          )}

          <section aria-labelledby="dp-highlights">
            <h3 id="dp-highlights" className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#8A968F] mb-2.5">Highlights</h3>
            <ul className="space-y-2">
              {place.highlights.map((h) => (
                <li key={h} className="flex gap-2.5 text-[15px] text-[#1F2A24] dark:text-[#EDF3EF]">
                  <Star className="w-4 h-4 mt-0.5 shrink-0 text-[#D97843]" />
                  <span data-no-translate>{h}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="dp-when" className="space-y-3">
            <h3 id="dp-when" className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#8A968F]">When to go</h3>
            <MonthBar months={place.bestMonths} current={month} />
            <p className="flex gap-2 text-[14px] text-[#33433A] dark:text-[#D2DED6]">
              <Clock className="w-4 h-4 mt-0.5 shrink-0 text-[#6B7A72]" />
              <span data-no-translate>{place.best}</span>
            </p>
          </section>

          <section aria-labelledby="dp-where" className="space-y-2">
            <h3 id="dp-where" className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#8A968F]">Getting there</h3>
            <p className="flex gap-2 text-[14px] text-[#33433A] dark:text-[#D2DED6]">
              <MapPin className="w-4 h-4 mt-0.5 shrink-0 text-[#6B7A72]" />
              <span data-no-translate>{place.area}</span>
            </p>
            <p className="flex gap-2 text-[14px] text-[#33433A] dark:text-[#D2DED6]">
              <Plane className="w-4 h-4 mt-0.5 shrink-0 text-[#6B7A72]" />
              <span data-no-translate>{place.access}</span>
            </p>
          </section>

          <div className="flex flex-wrap gap-2">
            {place.activities.map((a) => (
              <span key={a} className="px-3 py-1.5 rounded-full border border-[#E8DFC9] dark:border-[#23352A] text-[12px] font-semibold text-[#4D5E55] dark:text-[#B5C5BC]">{activityLabel(a)}</span>
            ))}
          </div>

          {/* Operators: only real ones that match; otherwise the honest empty state. */}
          <section aria-labelledby="dp-ops" className="space-y-3">
            <h3 id="dp-ops" className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#8A968F]">Local operators</h3>
            {operators.length > 0 ? (
              <ul className="space-y-2">
                {operators.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedProvider(p)}
                      className="w-full flex items-center gap-3 p-3 rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] hover:border-[#284435] text-left cursor-pointer"
                    >
                      <span className="w-10 h-10 rounded-xl bg-[#284435] text-white font-bold flex items-center justify-center shrink-0" aria-hidden="true">{p.name.charAt(0)}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block font-bold text-[#1F2A24] dark:text-[#EDF3EF] truncate" data-no-translate>{p.name}</span>
                        <span className="block text-[12px] text-[#6B7A72] truncate" data-no-translate>{p.location}</span>
                      </span>
                      {p.verified && <BadgeCheck className="w-5 h-5 text-emerald-700 shrink-0" aria-label="Verified" />}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[14px] text-[#6B7A72] dark:text-[#8DA195]">No operator lists this place yet. Ask local operators for a quote and they will plan it for you.</p>
            )}
          </section>
        </div>

        </div>

        {/* Actions stay in reach of the thumb: outside the scrolling area, so content never shows under them. */}
        <div className="shrink-0 p-4 sm:px-7 bg-white dark:bg-[#152019] shadow-[0_-8px_24px_-12px_rgba(25,44,35,0.25)] border-t border-[#EDE5D5] dark:border-[#23352A] flex gap-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => onSeeOperators(place)}
            className="flex-1 h-12 rounded-2xl bg-[#284435] hover:bg-[#1E332A] text-white text-[15px] font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Users className="w-[18px] h-[18px]" />
            Find operators
          </button>
          {guide && (
            <button
              type="button"
              onClick={() => setSelectedDestination(guide)}
              className="h-12 px-4 rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] text-[#284435] dark:text-[#EDF3EF] text-[14px] font-bold flex items-center gap-2 cursor-pointer"
            >
              <BookOpen className="w-[18px] h-[18px]" />
              Full guide
            </button>
          )}
          <a
            href={directions}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Directions to ${place.name}`}
            className="w-12 h-12 rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] text-[#284435] dark:text-[#EDF3EF] flex items-center justify-center"
          >
            <Navigation className="w-[18px] h-[18px]" />
          </a>
        </div>
      </div>
    </div>
  );
};
