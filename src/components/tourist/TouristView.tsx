import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { lazyWithReload } from '../../utils/lazyWithReload';
import { useApp } from '../../context/AppContext';
import {
  Compass,
  Bell,
  Heart,
  SlidersHorizontal,
  Map as MapIcon,
  Home,
  Mountain,
  Search,
  Sun,
  ShieldCheck
} from 'lucide-react';
import { FloatingTabBar, FloatingTab, RoundGlassButton } from '../shared/FloatingTabBar';
import { useBackLayer } from '../../hooks/navHistory';
import { useSwipeTabs } from '../../hooks/useSwipeTabs';
import { useCollapsingTitle, expandBars, OPEN_SEARCH_EVENT, OPEN_DISCOVER_EVENT } from '../../hooks/uiStores';

const TAB_ORDER = ['explore', 'places', 'map', 'requests', 'saved'] as const;
import { TouristHome } from './TouristHome';
import { ErrorBoundary } from '../ErrorBoundary';

const MyRequestsView = lazyWithReload(() =>
  import('./MyRequestsView').then((m) => ({ default: m.MyRequestsView }))
);
const PlacesExplore = lazyWithReload(() =>
  import('./PlacesExplore').then((m) => ({ default: m.PlacesExplore }))
);
const TouristMapView = lazyWithReload(() =>
  import('./TouristMapView').then((m) => ({ default: m.TouristMapView }))
);
const SavedProvidersView = lazyWithReload(() =>
  import('./SavedProvidersView').then((m) => ({ default: m.SavedProvidersView }))
);
const ComplianceInfoView = lazyWithReload(() =>
  import('./ComplianceInfoView').then((m) => ({ default: m.ComplianceInfoView }))
);
const ProviderDetailModal = lazyWithReload(() =>
  import('./ProviderDetailModal').then((m) => ({ default: m.ProviderDetailModal }))
);
const BookingRequestModal = lazyWithReload(() =>
  import('./BookingRequestModal').then((m) => ({ default: m.BookingRequestModal }))
);
const BookingVoucherModal = lazyWithReload(() =>
  import('./BookingVoucherModal').then((m) => ({ default: m.BookingVoucherModal }))
);
const PlaceDetailModal = lazyWithReload(() =>
  import('./PlaceDetailModal').then((m) => ({ default: m.PlaceDetailModal }))
);
const CompareModal = lazyWithReload(() =>
  import('./CompareModal').then((m) => ({ default: m.CompareModal }))
);
const MobileMoneyCheckout = lazyWithReload(() =>
  import('./MobileMoneyCheckout').then((m) => ({ default: m.MobileMoneyCheckout }))
);
const CheckoutModal = lazyWithReload(() =>
  import('./CheckoutModal').then((m) => ({ default: m.CheckoutModal }))
);
const WriteReviewModal = lazyWithReload(() =>
  import('./WriteReviewModal').then((m) => ({ default: m.WriteReviewModal }))
);

const loadSearchSheet = () => import('./SearchSheet');
const DiscoverTanzania = lazyWithReload(() =>
  import('./discover/DiscoverTanzania').then((m) => ({ default: m.DiscoverTanzania }))
);
const SearchSheet = lazyWithReload(() => loadSearchSheet().then((m) => ({ default: m.SearchSheet })));

const TabFallback: React.FC = () => (
  <div className="rounded-3xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] p-8 text-center text-xs text-[#6B7A72] dark:text-[#8DA195]">
    Loading section...
  </div>
);

export const TouristView: React.FC = () => {
  const {
    touristTab,
    setTouristTab,
    leads,
    savedProviderIds,
    comparedProviderIds,
    isCompareModalOpen,
    setIsCompareModalOpen,
    selectedProvider,
    inquiryPackage,
    activeVoucher,
    selectedDestination,
    checkoutLead,
    paymentGateway,
    reviewingBooking,
    setHomeCategory,
    language,
    t
  } = useApp();

  const sw = language === 'sw';
  const contentRef = useRef<HTMLDivElement>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setIsSearchOpen(false), []);
  // Fetch the search screen in the background once the page is idle, so the first tap opens it instantly.
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    const id = w.requestIdleCallback ? w.requestIdleCallback(() => void loadSearchSheet()) : window.setTimeout(() => void loadSearchSheet(), 2500);
    return () => {
      if (!w.requestIdleCallback) window.clearTimeout(id);
    };
  }, []);

  useEffect(() => {
    const open = () => setIsSearchOpen(true);
    window.addEventListener(OPEN_SEARCH_EVENT, open);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, open);
  }, []);

  // "Discover Tanzania" guide: opened from Explore, or by a shared /discover[/<place>] link.
  const [discover, setDiscover] = useState<{ placeId: string | null } | null>(() => {
    if (typeof window === 'undefined') return null;
    const m = window.location.pathname.match(/^\/discover(?:\/([a-z0-9-]+))?\/?$/);
    if (!m) return null;
    window.history.replaceState(window.history.state, '', '/');
    return { placeId: m[1] || null };
  });
  const closeDiscover = useCallback(() => setDiscover(null), []);
  useEffect(() => {
    const open = (e: Event) => setDiscover({ placeId: ((e as CustomEvent).detail as string | null) || null });
    window.addEventListener(OPEN_DISCOVER_EVENT, open);
    return () => window.removeEventListener(OPEN_DISCOVER_EVENT, open);
  }, []);

  // A new tab starts at the top instead of keeping the previous tab's scroll position.
  useEffect(() => {
    window.scrollTo({ top: 0 });
    expandBars();
  }, [touristTab]);

  // Back button / back swipe on another tab returns to Home instead of leaving the app.
  useBackLayer(touristTab !== 'explore', () => setTouristTab('explore'), 0);

  // Swipe between tabs (not on the map: dragging there pans the map).
  const slideDir = useSwipeTabs(contentRef, TAB_ORDER, touristTab, setTouristTab, touristTab !== 'map');

  // The section's big title moves into the top bar once it scrolls away.
  const compactTitles: Record<string, string> = {
    explore: sw ? 'Gundua Tanzania' : 'Discover Tanzania',
    places: sw ? 'Maeneo' : 'Places to visit',
    requests: sw ? 'Maombi yangu' : 'My requests',
    saved: sw ? 'Vipendwa' : 'Saved',
    compliance: sw ? 'Kabla ya safari' : 'Before you travel'
  };
  useCollapsingTitle(contentRef, compactTitles[touristTab] ?? null, touristTab);

  const negotiatingCount = leads.filter((l) => l.status === 'Negotiating').length;
  const requestsCount = leads.length;
  const savedCount = savedProviderIds.length;
  const quotesReady = negotiatingCount;

  const mobileTabs: FloatingTab<(typeof TAB_ORDER)[number]>[] = [
    {
      id: 'explore',
      label: t('nav.home', 'Home'),
      icon: Home,
      anim: 'pop',
      shortcuts: [
        { label: sw ? 'Tafuta' : 'Search', icon: Search, onSelect: () => setIsSearchOpen(true) },
        { label: sw ? 'Safari na Wanyamapori' : 'Safari & Wildlife', icon: Compass, onSelect: () => { setHomeCategory('safari'); setTouristTab('explore'); } },
        { label: sw ? 'Kupanda Milima' : 'Mountain climbing', icon: Mountain, onSelect: () => { setHomeCategory('mountain'); setTouristTab('explore'); } },
        { label: sw ? 'Fukwe na Pwani' : 'Beaches', icon: Sun, onSelect: () => { setHomeCategory('beach'); setTouristTab('explore'); } }
      ]
    },
    {
      id: 'places',
      label: t('nav.explore', 'Explore'),
      icon: Mountain,
      anim: 'drop',
      shortcuts: [
        { label: sw ? 'Maeneo kwenye ramani' : 'Places on the map', icon: MapIcon, onSelect: () => setTouristTab('map') },
        { label: sw ? 'Kabla ya safari' : 'Before you travel', icon: ShieldCheck, onSelect: () => setTouristTab('compliance') }
      ]
    },
    { id: 'map', label: t('nav.map', 'Map'), icon: MapIcon, anim: 'drop' },
    {
      id: 'requests',
      label: t('nav.requests', 'Requests'),
      icon: Bell,
      anim: 'wiggle',
      badge: requestsCount,
      shortcuts: [
        {
          label: quotesReady > 0 ? (sw ? `Bei tayari (${quotesReady})` : `Quotes ready (${quotesReady})`) : sw ? 'Maombi yangu' : 'My requests',
          icon: Bell,
          onSelect: () => setTouristTab('requests')
        },
        ...(comparedProviderIds.length > 0
          ? [{ label: `${t('compare', 'Compare')} (${comparedProviderIds.length})`, icon: SlidersHorizontal, onSelect: () => setIsCompareModalOpen(true) }]
          : []),
        { label: sw ? 'Tafuta safari mpya' : 'Find a new trip', icon: Search, onSelect: () => setIsSearchOpen(true) }
      ]
    },
    {
      id: 'saved',
      label: t('saved', 'Saved'),
      icon: Heart,
      anim: 'beat',
      badge: savedCount,
      badgeClass: 'bg-[#284435] dark:bg-[#E8B94A] text-white dark:text-[#1C2C24]',
      shortcuts:
        comparedProviderIds.length > 0
          ? [{ label: `${t('compare', 'Compare')} (${comparedProviderIds.length})`, icon: SlidersHorizontal, onSelect: () => setIsCompareModalOpen(true) }]
          : undefined
    }
  ];

  return (
    <div className="space-y-6">
      {/* Desktop Top Tourist Tabs */}
      <div className="hidden md:flex items-center justify-between gap-4 border-b border-[#E8DFC9] dark:border-[#23352A] pb-3 transition-colors">
        <div className="flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setTouristTab('explore')}
            className={`min-h-[40px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              touristTab === 'explore'
                ? 'bg-[#284435] dark:bg-[#1F3327] text-white shadow-xs border border-transparent dark:border-[#2E4537]'
                : 'text-[#6B7A72] dark:text-[#8DA195] hover:text-[#1F2A24] dark:hover:text-[#EDF3EF] hover:bg-white dark:hover:bg-[#152019]'
            }`}
          >
            <Home className="w-4 h-4" />
            <span>{t('nav.home', 'Home')}</span>
          </button>

          <button
            type="button"
            onClick={() => setTouristTab('places')}
            className={`min-h-[40px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              touristTab === 'places'
                ? 'bg-[#284435] dark:bg-[#1F3327] text-white shadow-xs border border-transparent dark:border-[#2E4537]'
                : 'text-[#6B7A72] dark:text-[#8DA195] hover:text-[#1F2A24] dark:hover:text-[#EDF3EF] hover:bg-white dark:hover:bg-[#152019]'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span>{t('nav.explore', 'Explore')}</span>
          </button>

          <button
            type="button"
            onClick={() => setTouristTab('map')}
            className={`min-h-[40px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              touristTab === 'map'
                ? 'bg-[#284435] dark:bg-[#1F3327] text-white shadow-xs border border-transparent dark:border-[#2E4537]'
                : 'text-[#6B7A72] dark:text-[#8DA195] hover:text-[#1F2A24] dark:hover:text-[#EDF3EF] hover:bg-white dark:hover:bg-[#152019]'
            }`}
          >
            <MapIcon className="w-4 h-4" />
            <span>{t('nav.map', 'Map')}</span>
          </button>

          <button
            type="button"
            onClick={() => setTouristTab('requests')}
            className={`min-h-[40px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              touristTab === 'requests'
                ? 'bg-[#284435] dark:bg-[#1F3327] text-white shadow-xs border border-transparent dark:border-[#2E4537]'
                : 'text-[#6B7A72] dark:text-[#8DA195] hover:text-[#1F2A24] dark:hover:text-[#EDF3EF] hover:bg-white dark:hover:bg-[#152019]'
            }`}
          >
            <Bell className="w-4 h-4 text-[#D97843]" />
            <span>{t('my.requests', 'My Requests')}</span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                touristTab === 'requests'
                  ? 'bg-[#D97843] text-white'
                  : 'bg-[#EAF3EC] dark:bg-[#12281D] text-[#284435] dark:text-[#A3E6C0]'
              }`}
            >
              {requestsCount}
            </span>
            {negotiatingCount > 0 && (
              <span className="w-2 h-2 rounded-full bg-[#D97843]" title="Quote ready" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setTouristTab('saved')}
            className={`min-h-[40px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              touristTab === 'saved'
                ? 'bg-[#284435] dark:bg-[#1F3327] text-white shadow-xs border border-transparent dark:border-[#2E4537]'
                : 'text-[#6B7A72] dark:text-[#8DA195] hover:text-[#1F2A24] dark:hover:text-[#EDF3EF] hover:bg-white dark:hover:bg-[#152019]'
            }`}
          >
            <Heart className="w-4 h-4 text-red-500" />
            <span>{t('saved', 'Saved')} ({savedCount})</span>
          </button>

        </div>

        {comparedProviderIds.length > 0 && (
          <button
            type="button"
            onClick={() => setIsCompareModalOpen(true)}
            className="min-h-[40px] flex items-center gap-1.5 text-xs font-bold text-[#284435] dark:text-[#EDF3EF] bg-white dark:bg-[#152019] hover:bg-[#FAF7F2] dark:hover:bg-[#1A2820] px-3 py-1.5 rounded-xl border border-[#DED5C6] dark:border-[#23352A] cursor-pointer shadow-2xs"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#D97843]" />
            <span>{t('compare', 'Compare')} ({comparedProviderIds.length})</span>
          </button>
        )}
      </div>

      {/* Main Content: swipe left/right to change tab on phones; the new tab slides in */}
      <div ref={contentRef}>
        <div key={touristTab} className={slideDir ? `tab-in-${slideDir}` : ''}>
          <ErrorBoundary fallbackTitle="View failed to load">
            <Suspense fallback={<TabFallback />}>
              {touristTab === 'explore' && <TouristHome />}
              {touristTab === 'places' && <PlacesExplore />}
              {touristTab === 'map' && <TouristMapView />}
              {touristTab === 'requests' && <MyRequestsView />}
              {touristTab === 'saved' && <SavedProvidersView />}
              {touristTab === 'compliance' && <ComplianceInfoView />}
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>

      {/* Mobile: floating glass tab bar + search at the bottom */}
      <FloatingTabBar
        ariaLabel="Tourist mobile navigation"
        className="md:hidden"
        tabs={mobileTabs}
        activeIndex={TAB_ORDER.indexOf(touristTab as (typeof TAB_ORDER)[number])}
        onSelect={(id) => setTouristTab(id)}
        holdHint={sw ? 'Bonyeza na ushikilie kichupo kupata njia za mkato' : 'Tip: press and hold a tab for shortcuts'}
        accessory={
          <RoundGlassButton label={sw ? 'Tafuta' : 'Search'} onClick={() => setIsSearchOpen(true)}>
            <Search className="w-[22px] h-[22px]" strokeWidth={2.3} />
          </RoundGlassButton>
        }
      />
      {isSearchOpen && (
        <Suspense fallback={null}>
          <SearchSheet onClose={closeSearch} />
        </Suspense>
      )}

      {discover && (
        <ErrorBoundary fallbackTitle="Guide failed to load">
          <Suspense fallback={null}>
            <DiscoverTanzania onClose={closeDiscover} initialPlaceId={discover.placeId} />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Conditionally Mounted Lazy Modal Overlays */}
      <ErrorBoundary fallbackTitle="Dialog failed to load">
        <Suspense fallback={null}>
          {selectedProvider && <ProviderDetailModal />}
          {inquiryPackage && <BookingRequestModal />}
          {activeVoucher && <BookingVoucherModal />}
          {selectedDestination && <PlaceDetailModal />}
          {isCompareModalOpen && comparedProviderIds.length > 0 && <CompareModal />}
          {checkoutLead && (paymentGateway !== 'none' ? <MobileMoneyCheckout /> : <CheckoutModal />)}
          {reviewingBooking && <WriteReviewModal />}
        </Suspense>
      </ErrorBoundary>
    </div>
  );
};
