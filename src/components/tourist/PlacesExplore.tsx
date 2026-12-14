import React, { useMemo, useState } from 'react';
import { CalendarCheck, MapPin, Map as MapIcon, Users, ArrowRight, LocateFixed, Loader2, Scale } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { CategoryId, DestinationPlace } from '../../types';
import { DESTINATION_COORDINATES, LatLng, distanceKm, formatDistance } from '../../data/placeCoordinates';
import { photoProps } from '../../utils/images';
import { goodInMonth } from '../../utils/season';
import { openDiscover } from '../../hooks/uiStores';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export { goodInMonth };

export const PlacesExplore: React.FC = () => {
  const { destinations, categories, providers, setSelectedDestination, setTouristTab, setHomeCategory, setMapFocus, language } = useApp();
  const month = new Date().getMonth();
  const [category, setCategory] = useState<CategoryId | 'all'>('all');
  const [onlyNow, setOnlyNow] = useState(false);
  const [me, setMe] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState('');

  const places = useMemo(() => {
    const list = destinations
      .filter((d) => category === 'all' || d.categoryId === category)
      .map((d) => {
        const coords = DESTINATION_COORDINATES[d.id];
        return {
          d,
          now: goodInMonth(d.bestTimeToVisit, month),
          km: me && coords ? distanceKm(me, coords) : null,
          operators: providers.filter((p) => p.category === d.categoryId).length
        };
      })
      .filter((x) => !onlyNow || x.now);
    // Good-to-visit-now first; with a location, nearest first.
    return list.sort((a, b) => (me ? (a.km ?? 1e9) - (b.km ?? 1e9) : Number(b.now) - Number(a.now)));
  }, [destinations, category, onlyNow, me, providers, month]);

  const nowCount = destinations.filter((d) => goodInMonth(d.bestTimeToVisit, month)).length;

  const locate = () => {
    setLocError('');
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      setLocError('Location is not available on this connection.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setMe([pos.coords.latitude, pos.coords.longitude]);
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setLocError(err.code === err.PERMISSION_DENIED ? 'Location is blocked for this site in your browser settings.' : 'Your location is not available right now.');
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }
    );
  };

  const findOperators = (d: DestinationPlace) => {
    setHomeCategory(d.categoryId);
    setTouristTab('explore');
  };
  const showOnMap = (d: DestinationPlace) => {
    setMapFocus(`destination:${d.id}`);
    setTouristTab('map');
  };

  const chip = (active: boolean) =>
    `shrink-0 h-10 px-4 rounded-full text-[13px] font-semibold border cursor-pointer flex items-center gap-1.5 transition-colors ${
      active
        ? 'bg-[#284435] text-white border-[#284435]'
        : 'bg-white dark:bg-[#152019] text-[#284435] dark:text-[#EDF3EF] border-[#E8DFC9] dark:border-[#23352A] hover:border-[#CDBFA5]'
    }`;

  return (
    <div className="space-y-6 pb-6">
      <header className="pt-2 sm:pt-6 space-y-1.5">
        <h1 className="font-serif text-[34px] leading-[1.1] sm:text-5xl font-bold tracking-tight text-[#1F2A24] dark:text-[#EDF3EF]">Places to visit</h1>
        <p className="text-[15px] text-[#6B7A72] dark:text-[#8DA195]">
          {`${nowCount} of ${destinations.length} places are at their best in ${MONTH_NAMES[month]}.`}
        </p>
      </header>

      {/* The full country guide */}
      <button
        type="button"
        onClick={() => openDiscover()}
        className="group relative w-full h-44 sm:h-56 rounded-[28px] overflow-hidden text-left cursor-pointer bg-[#1C2C24]"
      >
        <img
          {...photoProps('/photos/kilimanjaro-summit', '(min-width: 1280px) 1200px, 100vw')}
          alt=""
          className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
        />
        <span className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/35 to-transparent" aria-hidden="true" />
        <span className="absolute inset-y-0 left-0 flex flex-col justify-end p-5 sm:p-7 text-white max-w-md">
          <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/80">Travel guide</span>
          <span className="mt-1 font-serif text-[28px] sm:text-4xl font-bold leading-tight">Discover Tanzania</span>
          <span className="mt-1 text-[14px] text-white/85">Every park, island, mountain and heritage site, with the best time to go.</span>
          <span className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-bold text-[#F2B27E]">
            Open the guide <ArrowRight className="w-4 h-4" />
          </span>
        </span>
      </button>

      {/* One row of filters */}
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
        <button type="button" aria-pressed={onlyNow} onClick={() => setOnlyNow((v) => !v)} className={chip(onlyNow)}>
          <CalendarCheck className="w-4 h-4" />
          Best in {MONTH_NAMES[month]}
        </button>
        <button type="button" aria-pressed={!!me} onClick={me ? () => setMe(null) : locate} className={chip(!!me)}>
          {locating ? <Loader2 className="w-4 h-4 animate-spin" /> : <LocateFixed className="w-4 h-4" />}
          Near me
        </button>
        <span className="shrink-0 w-px my-2 bg-[#E8DFC9] dark:bg-[#23352A]" aria-hidden="true" />
        {[{ id: 'all' as const, label: 'All places' }, ...categories
          // Only activities that have place guides, so a chip never shows an empty list.
          .filter((c) => destinations.some((d) => d.categoryId === c.id))
          .map((c) => ({ id: c.id, label: language === 'sw' && c.labelSw ? c.labelSw : c.label }))].map((c) => (
          <button key={c.id} type="button" aria-pressed={category === c.id} onClick={() => setCategory(c.id)} className={chip(category === c.id)}>
            {c.label}
          </button>
        ))}
      </div>
      {locError && <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-300">{locError}</p>}

      {places.length === 0 ? (
        <p className="p-6 rounded-3xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] text-sm text-[#6B7A72] dark:text-[#8DA195]">
          No places match. Try another filter.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {places.map(({ d, now, km, operators }) => (
            <article
              key={d.id}
              className="group bg-white dark:bg-[#152019] rounded-3xl border border-[#EDE5D5] dark:border-[#23352A] overflow-hidden hover:shadow-lg transition-shadow flex flex-col"
            >
              {/* The whole top opens the guide */}
              <button type="button" onClick={() => setSelectedDestination(d)} className="text-left cursor-pointer">
                <span className="block relative h-52 overflow-hidden bg-[#284435]">
                  {d.featuredImage && (
                    <img
                      {...photoProps(d.featuredImage, '(min-width: 1280px) 33vw, (min-width: 768px) 50vw, 100vw')}
                      alt=""
                      loading="lazy"
                      className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                    />
                  )}
                  <span className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                    {now && (
                      <span className="px-2.5 py-1 rounded-full bg-white/90 text-emerald-800 text-[11px] font-bold shadow-sm">
                        Great in {MONTH_NAMES[month]}
                      </span>
                    )}
                    {km !== null && (
                      <span className="px-2.5 py-1 rounded-full bg-white/90 text-[#1C2C24] text-[11px] font-bold shadow-sm">{formatDistance(km)} away</span>
                    )}
                  </span>
                </span>
                <span className="block p-4 pb-2 space-y-1">
                  <span className="block font-serif text-xl font-bold text-[#1F2A24] dark:text-[#EDF3EF] leading-snug">{d.name}</span>
                  <span className="flex items-center gap-1 text-[13px] text-[#6B7A72] dark:text-[#8DA195]">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{d.region}</span>
                  </span>
                  <span className="block pt-1 text-sm text-[#4D5E55] dark:text-[#B5C5BC] line-clamp-2">{d.tagline}</span>
                </span>
              </button>
              <div className="mt-auto px-4 pb-4 pt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => findOperators(d)}
                  className="flex-1 h-11 rounded-xl bg-[#284435] hover:bg-[#1E332A] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Users className="w-4 h-4" />
                  {operators > 0 ? `See ${operators} operator${operators === 1 ? '' : 's'}` : 'Find operators'}
                </button>
                <button
                  type="button"
                  onClick={() => showOnMap(d)}
                  aria-label={`Show ${d.name} on the map`}
                  className="w-11 h-11 rounded-xl border border-[#E8DFC9] dark:border-[#23352A] text-[#284435] dark:text-[#EDF3EF] flex items-center justify-center hover:bg-[#FAF7F2] dark:hover:bg-[#1A2820] cursor-pointer"
                >
                  <MapIcon className="w-[18px] h-[18px]" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* The rules that used to be their own tab */}
      <button
        type="button"
        onClick={() => setTouristTab('compliance')}
        className="w-full text-left p-5 rounded-3xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] flex items-center gap-4 hover:border-[#284435] dark:hover:border-[#3A5644] cursor-pointer"
      >
        <span className="w-11 h-11 rounded-2xl bg-[#FAF7F2] dark:bg-[#101914] flex items-center justify-center shrink-0">
          <Scale className="w-5 h-5 text-[#284435] dark:text-[#EDF3EF]" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block font-bold text-[#284435] dark:text-[#EDF3EF]">Before you travel</span>
          <span className="block text-xs text-[#6B7A72] dark:text-[#8DA195]">Paying in TZS, licensed operators, park rules and your data rights</span>
        </span>
        <ArrowRight className="w-5 h-5 text-[#6B7A72] shrink-0" />
      </button>
    </div>
  );
};
