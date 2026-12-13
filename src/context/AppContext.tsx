import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { clearResume, rememberTab, resumedTab } from '../utils/lazyWithReload';
import {
  Category,
  Provider,
  ListingPackage,
  Lead,
  Booking,
  Review,
  Transaction,
  LeadStatus,
  Quote,
  Language,
  DestinationPlace,
  LeadMessage,
  User,
  UserRole,
  TouristType,
  TouristProfile,
  ProviderProfile,
  OnboardingStep,
  GuestPendingAction,
  CategoryId
} from '../types';
import {
  categories,
  COMMISSION_RATE,
  TZS_TO_USD_RATE
} from '../data/initialData';
import { initialDestinations } from '../data/destinationsData';
import { translations } from '../data/translations';
import { track, trackMonth, rememberGroup, mergeTaste, getTaste, onTasteChange, isPersonalOff, SIGNAL } from '../personal/taste';
import { rememberSignInName, forgetSignInName } from '../utils/signinMemory';
import {
  enqueue,
  flushOutbox,
  pendingFor,
  failedFor,
  reportFailed,
  dismissFailed as dismissFailedItems,
  onOutboxChange,
  newIdempotencyKey,
  isRetryable,
  wakeOutbox,
  clearOutbox,
  FailedItem
} from '../sync/outbox';
import { loadPrivate, savePrivate, clearPrivate } from '../sync/privateCache';

/** Connection and offline-outbox state, for the small status pill. */
export interface SyncStatus {
  online: boolean;
  /** Live updates are connected (changes arrive within seconds). */
  live: boolean;
  /** Changes made on this phone that are waiting to be sent. */
  pending: number;
  failed: FailedItem[];
  dismissFailed: () => void;
  retryNow: () => void;
}

type WriteResult =
  | { status: 'sent'; res: Response; data: any }
  | { status: 'queued' }
  | { status: 'refused'; error: string; httpStatus: number };

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  user?: User;
  /** Sign-in: the password was right and the account needs its authenticator code. */
  needsOtp?: boolean;
}

interface AppContextType {
  // Localization & Language
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string, fallback?: string) => string;

  // Identity, Session & Roles
  currentUser: User | null;
  isOnboardingOpen: boolean;
  onboardingStep: OnboardingStep;
  guestPendingAction: GuestPendingAction | null;
  startOnboarding: (step?: OnboardingStep) => void;
  /** The short "get to know you" steps shown after sign-up (or later from the checklist). */
  welcomeFlow: { kind: 'traveler' | 'operator'; step?: string } | null;
  openWelcome: (kind: 'traveler' | 'operator', step?: string) => void;
  closeWelcome: () => void;
  closeOnboarding: () => void;
  setOnboardingStep: (step: OnboardingStep) => void;
  registerTourist: (data: {
    name: string;
    email?: string;
    phone?: string;
    password: string;
    touristType: TouristType;
    homeCountry: string;
    currency: 'TZS' | 'USD';
    language: Language;
    travelParty?: 'solo' | 'couple' | 'family' | 'group';
    interests?: string[];
    acceptedLegalTerms?: boolean;
  }) => Promise<AuthActionResult>;
  registerProvider: (data: {
    businessName: string;
    legalName?: string;
    providerTypes: string[];
    primaryCategory: CategoryId;
    location: string;
    region: string;
    phone?: string;
    email?: string;
    publicPhone?: string;
    publicEmail?: string;
    showContactAfterBooking?: boolean;
    password: string;
    talaLicense?: string;
    about: string;
    acceptedLegalTerms?: boolean;
    firstPackage?: {
      title: string;
      priceTZS: number;
      duration: string;
      inclusions: string[];
    };
  }) => Promise<AuthActionResult>;
  login: (emailOrPhone: string, role: UserRole, password: string, otp?: string) => Promise<AuthActionResult>;
  continueAsGuest: () => void;
  logout: () => void;
  deleteAccount: (password: string) => Promise<{ ok: boolean; error?: string }>;
  activeLegalDoc: 'privacy' | 'terms' | null;
  openLegalDoc: (doc: 'privacy' | 'terms') => void;
  closeLegalDoc: () => void;
  updateTouristProfile: (profile: Partial<TouristProfile>) => void;
  updateProviderBusinessProfile: (profile: Partial<ProviderProfile>) => void;
  requireAuth: (action: GuestPendingAction) => boolean;
  clearGuestPendingAction: () => void;
  isDomesticTourist: boolean;
  isInternationalTourist: boolean;
  isGuest: boolean;
  isProvider: boolean;

  // Runtime Config & Loading State
  catalogLoaded: boolean;
  /** Category filter on the Home operator list (set from Explore's "See operators"). */
  homeCategory: CategoryId | 'all';
  setHomeCategory: (c: CategoryId | 'all') => void;
  /** Item the Map tab should open on, e.g. "destination:serengeti". */
  mapFocus: string | null;
  setMapFocus: (key: string | null) => void;
  /** True when the operator list could not be loaded (shown to the user with a Retry button). */
  catalogError: boolean;
  retryCatalog: () => Promise<void>;
  refreshData: () => Promise<void>;
  paymentsMode: 'simulated' | 'live';
  commissionRate: number;
  paymentGateway: 'none' | 'mock' | 'azampay';
  refreshPrivateData: () => Promise<void>;
  ensureBookingForLead: (leadId: number) => Promise<{ booking?: Booking; error?: string }>;
  apiFetch: (url: string, options?: RequestInit, opts?: { redirectOn401?: boolean }) => Promise<Response>;
  seedDemoCatalog: boolean;
  /** Public Geoapify tiles key from the server, or null to use the free OpenStreetMap tiles. */
  geoapifyKey: string | null;

  // State
  categories: Category[];
  destinations: DestinationPlace[];
  providers: Provider[];
  listings: ListingPackage[];
  leads: Lead[];
  bookings: Booking[];
  reviews: Review[];
  transactions: Transaction[];
  savedProviderIds: number[];
  comparedProviderIds: number[];

  // Navigation & View State
  currentView: 'tourist' | 'provider';
  setCurrentView: (view: 'tourist' | 'provider') => void;
  touristTab: 'explore' | 'places' | 'map' | 'requests' | 'saved' | 'compliance';
  setTouristTab: (tab: 'explore' | 'places' | 'map' | 'requests' | 'saved' | 'compliance') => void;
  providerTab: 'overview' | 'leads' | 'listings' | 'bookings' | 'financials' | 'reviews' | 'profile' | 'whatsapp' | 'plan' | 'travelers';
  setProviderTab: (tab: 'overview' | 'leads' | 'listings' | 'bookings' | 'financials' | 'reviews' | 'profile' | 'whatsapp' | 'plan' | 'travelers') => void;
  activeProviderId: number;
  setActiveProviderId: (id: number) => void;
  showUSDApprox: boolean;
  setShowUSDApprox: (show: boolean) => void;

  // Modal / Selection State
  selectedProvider: Provider | null;
  setSelectedProvider: (p: Provider | null) => void;
  selectedDestination: DestinationPlace | null;
  setSelectedDestination: (d: DestinationPlace | null) => void;
  inquiryPackage: { provider: Provider; listing: ListingPackage } | null;
  setInquiryPackage: (item: { provider: Provider; listing: ListingPackage } | null) => void;
  activeVoucher: Booking | null;
  setActiveVoucher: (b: Booking | null) => void;
  quoteBuilderLead: Lead | null;
  setQuoteBuilderLead: (l: Lead | null) => void;
  editingListing: ListingPackage | null;
  setEditingListing: (l: ListingPackage | null) => void;
  isNewListingModalOpen: boolean;
  setIsNewListingModalOpen: (open: boolean) => void;
  isCompareModalOpen: boolean;
  setIsCompareModalOpen: (open: boolean) => void;
  checkoutLead: Lead | null;
  setCheckoutLead: (l: Lead | null) => void;
  /** A /pay/<token> link someone opened (quote to confirm and pay). */
  payLinkToken: string | null;
  closePayLink: () => void;
  reviewingBooking: Booking | null;
  setReviewingBooking: (b: Booking | null) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;

  // Comparison actions
  toggleCompareProvider: (providerId: number) => void;
  clearCompare: () => void;

  // Actions
  submitInquiry: (data: {
    providerId: number;
    providerName: string;
    listingId: number;
    listingTitle: string;
    touristName: string;
    touristContact: string;
    date: string;
    groupSize: number;
    budgetTZS?: string;
    pickupLocation?: string;
    message?: string;
  }) => Promise<{ lead?: Lead; queued?: boolean; error?: string }>;
  syncStatus: SyncStatus;
  updateLeadStatus: (leadId: number, status: LeadStatus) => Promise<{ ok: boolean; error?: string }>;
  sendQuote: (leadId: number, quote: Quote) => Promise<{ ok: boolean; error?: string }>;
  acceptQuote: (leadId: number) => Promise<Booking | null>;
  declineQuote: (leadId: number) => void;
  markLeadBookedDirect: (leadId: number) => Promise<Booking | null>;
  sendMessageOnLead: (leadId: number, text: string, sender: 'tourist' | 'provider') => void;
  processPaymentConfirmation: (
    leadId: number,
    paymentRail: Transaction['paymentRail'],
    accountOrPhone: string
  ) => Promise<Booking | null>;
  saveListing: (listingData: Omit<ListingPackage, 'id'> & { id?: number }) => Promise<ListingPackage | null>;
  /** Put an updated package (for example after a photo upload) into the local list. */
  replaceListing: (listing: ListingPackage) => void;
  /** Puts a provider record returned by the server into state (e.g. after a media upload). */
  replaceProvider: (provider: Provider) => void;
  deleteListing: (listingId: number) => void;
  addReviewResponse: (reviewId: number, response: string) => void;
  addReview: (review: Omit<Review, 'id' | 'date'>) => Promise<{ ok: boolean; error?: string }>;
  updateBookingStatus: (
    bookingId: number,
    status: 'Upcoming' | 'Completed' | 'Cancelled',
    driver?: string,
    vehicle?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  updateProviderProfile: (updated: Provider) => void;
  toggleSaveProvider: (providerId: number) => void;
  resetAllData: () => void;
  formatPrice: (amountTZS: number, includeUSD?: boolean) => string;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const STORAGE_KEYS = {
  LANGUAGE: 'tanexpo_language_v2',
  USER_SESSION: 'tanexpo_user_session_v3',
  INTRO_SEEN: 'tanexpo_intro_seen_v3',
  AUTH_TOKEN: 'tanexpo_auth_token'
};

/**
 * The service worker keeps the last catalog response for offline use. A signed-in traveler's
 * catalog can include contact details of operators they booked, so the copy is dropped
 * whenever the signed-in user changes.
 */
function clearCachedCatalog(): void {
  try {
    if (typeof caches !== 'undefined') {
      void caches.delete('tanexpo-public-catalog').catch(() => {});
    }
  } catch {
    // Cache Storage unavailable (private mode, old browser): nothing to clear.
  }
}

let swahiliLoaded = false;

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Language
  const [language, setLanguageState] = useState<Language>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.LANGUAGE);
    return saved === 'sw' || saved === 'en' ? saved : 'en';
  });

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
    localStorage.setItem(STORAGE_KEYS.LANGUAGE, lang);
  };

  // Swahili for everything on screen (src/i18n/domTranslator.ts). Loaded only when needed,
  // so English users never download the phrase list.
  useEffect(() => {
    let cancelled = false;
    document.documentElement.lang = language;
    if (language === 'sw') {
      swahiliLoaded = true;
      import('../i18n/domTranslator').then((m) => {
        if (!cancelled) m.enableSwahili();
      });
    } else if (swahiliLoaded) {
      import('../i18n/domTranslator').then((m) => m.disableSwahili());
    }
    return () => {
      cancelled = true;
    };
  }, [language]);

  const t = (key: string, fallback?: string): string => {
    const langDict = translations[language];
    if (langDict && langDict[key]) {
      return langDict[key];
    }
    const enDict = translations['en'];
    if (enDict && enDict[key]) {
      return enDict[key];
    }
    return fallback || key;
  };

  const destinations = initialDestinations;

  // Public catalog state (available to guests & authenticated users)
  const [providers, setProviders] = useState<Provider[]>([]);
  const [listings, setListings] = useState<ListingPackage[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState<boolean>(false);
  const [paymentsMode, setPaymentsMode] = useState<'simulated' | 'live'>('simulated');
  const [commissionRate, setCommissionRate] = useState<number>(COMMISSION_RATE);
  const [paymentGateway, setPaymentGateway] = useState<'none' | 'mock' | 'azampay'>('none');
  const [seedDemoCatalog, setSeedDemoCatalog] = useState<boolean>(false);
  const [geoapifyKey, setGeoapifyKey] = useState<string | null>(null);

  // Private role-scoped state (populated only after authenticated fetches)
  const [leads, setLeads] = useState<Lead[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [savedProviderIds, setSavedProviderIds] = useState<number[]>([]);
  const [comparedProviderIds, setComparedProviderIds] = useState<number[]>([]);

  // Identity, User Session & Onboarding
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.USER_SESSION);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return null;
      }
    }
    return null;
  });

  const [activeLegalDoc, setActiveLegalDoc] = useState<'privacy' | 'terms' | null>(() => {
    if (typeof window !== 'undefined') {
      if (window.location.pathname === '/privacy') return 'privacy';
      if (window.location.pathname === '/terms') return 'terms';
    }
    return null;
  });

  useEffect(() => {
    const onPopState = () => {
      if (window.location.pathname === '/privacy') setActiveLegalDoc('privacy');
      else if (window.location.pathname === '/terms') setActiveLegalDoc('terms');
      else setActiveLegalDoc(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openLegalDoc = (doc: 'privacy' | 'terms') => {
    setActiveLegalDoc(doc);
    if (typeof window !== 'undefined') {
      const target = doc === 'privacy' ? '/privacy' : '/terms';
      if (window.location.pathname !== target) {
        window.history.pushState({}, '', target);
      }
    }
  };

  const closeLegalDoc = () => {
    setActiveLegalDoc(null);
    if (
      typeof window !== 'undefined' &&
      (window.location.pathname === '/privacy' || window.location.pathname === '/terms' || window.location.pathname.startsWith('/pay/'))
    ) {
      window.history.pushState({}, '', '/');
    }
  };

  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(() => {
    if (
      typeof window !== 'undefined' &&
      (window.location.pathname === '/privacy' || window.location.pathname === '/terms')
    ) {
      return false;
    }
    const seen = localStorage.getItem(STORAGE_KEYS.INTRO_SEEN);
    const session = localStorage.getItem(STORAGE_KEYS.USER_SESSION);
    // A signed-in user (token present) never gets the first-run intro over their screen.
    const token = localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    return !seen && !session && !token;
  });

  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>('welcome');
  const [welcomeFlow, setWelcomeFlow] = useState<{ kind: 'traveler' | 'operator'; step?: string } | null>(null);
  const openWelcome = useCallback((kind: 'traveler' | 'operator', step?: string) => setWelcomeFlow({ kind, step }), []);
  const closeWelcome = useCallback(() => setWelcomeFlow(null), []);
  const [guestPendingAction, setGuestPendingAction] = useState<GuestPendingAction | null>(null);

  // UI state
  const [currentView, setCurrentView] = useState<'tourist' | 'provider'>(() => {
    const savedSession = localStorage.getItem(STORAGE_KEYS.USER_SESSION);
    if (savedSession) {
      try {
        const u = JSON.parse(savedSession);
        if (u.role === 'provider') return 'provider';
      } catch {}
    }
    return 'tourist';
  });

  // After an automatic reload into a new version, come back to the tab that was open.
  const [touristTab, setTouristTab] = useState<'explore' | 'places' | 'map' | 'requests' | 'saved' | 'compliance'>(() =>
    resumedTab('tourist', ['explore', 'places', 'map', 'requests', 'saved', 'compliance'] as const, 'explore')
  );
  const [providerTab, setProviderTab] = useState<
    'overview' | 'leads' | 'listings' | 'bookings' | 'financials' | 'reviews' | 'profile' | 'whatsapp' | 'plan'
  >(() =>
    resumedTab('provider', ['overview', 'leads', 'listings', 'bookings', 'financials', 'reviews', 'profile', 'whatsapp', 'plan'] as const, 'overview')
  );
  useEffect(() => clearResume(), []);
  useEffect(() => rememberTab('tourist', touristTab), [touristTab]);
  useEffect(() => rememberTab('provider', providerTab), [providerTab]);
  const [activeProviderId, setActiveProviderId] = useState<number>(() => {
    if (currentUser?.providerProfile?.providerId) {
      return currentUser.providerProfile.providerId;
    }
    return 1;
  });
  const [showUSDApprox, setShowUSDApprox] = useState<boolean>(true);

  // Modals / active selections
  const [selectedProvider, setSelectedProvider] = useState<Provider | null>(null);
  const [homeCategory, setHomeCategory] = useState<CategoryId | 'all'>('all');
  const [mapFocus, setMapFocus] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [selectedDestination, setSelectedDestination] = useState<DestinationPlace | null>(null);

  // Shared links (/places/<id>, /operators/<id>) open that page once the catalog is in. The
  // server already gave crawlers and link previews a readable copy of the same page.
  const deepLinkDone = useRef(false);
  useEffect(() => {
    if (deepLinkDone.current || typeof window === 'undefined') return;
    const m = window.location.pathname.match(/^\/(places|operators)\/([^/]+)\/?$/);
    if (!m) {
      deepLinkDone.current = true;
      return;
    }
    if (m[1] === 'places') {
      const d = initialDestinations.find((x) => x.id === decodeURIComponent(m[2]));
      if (d) setSelectedDestination(d);
    } else {
      if (!catalogLoaded) return;
      const p = providers.find((x) => x.id === Number(m[2]));
      if (p) setSelectedProvider(p);
    }
    deepLinkDone.current = true;
    window.history.replaceState(window.history.state, '', '/');
  }, [catalogLoaded, providers]);
  const [inquiryPackage, setInquiryPackage] = useState<{ provider: Provider; listing: ListingPackage } | null>(null);
  const [activeVoucher, setActiveVoucher] = useState<Booking | null>(null);
  const [quoteBuilderLead, setQuoteBuilderLead] = useState<Lead | null>(null);
  const [editingListing, setEditingListing] = useState<ListingPackage | null>(null);
  const [isNewListingModalOpen, setIsNewListingModalOpen] = useState<boolean>(false);
  const [isCompareModalOpen, setIsCompareModalOpen] = useState<boolean>(false);
  const [checkoutLead, setCheckoutLead] = useState<Lead | null>(null);
  // A pay link (/pay/<token>) survives signing in or signing up: kept for this tab until closed.
  const [payLinkToken, setPayLinkToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const m = window.location.pathname.match(/^\/pay\/([A-Za-z0-9_-]{20,40})\/?$/);
    try {
      if (m) {
        sessionStorage.setItem('tanexpo.payLink', m[1]);
        window.history.replaceState(window.history.state, '', '/');
        return m[1];
      }
      return sessionStorage.getItem('tanexpo.payLink');
    } catch {
      return m ? m[1] : null;
    }
  });
  const closePayLink = useCallback(() => {
    setPayLinkToken(null);
    try {
      sessionStorage.removeItem('tanexpo.payLink');
    } catch {
      /* ignore */
    }
  }, []);
  const [reviewingBooking, setReviewingBooking] = useState<Booking | null>(null);

  // Theme state
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('tanexpo_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return 'light';
  });

  useEffect(() => {
    localStorage.setItem('tanexpo_theme', theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  // Sync user session to localStorage
  useEffect(() => {
    if (currentUser) {
      localStorage.setItem(STORAGE_KEYS.USER_SESSION, JSON.stringify(currentUser));
    } else {
      localStorage.removeItem(STORAGE_KEYS.USER_SESSION);
    }
  }, [currentUser]);

  const clearPrivateState = useCallback(() => {
    setLeads([]);
    setBookings([]);
    setTransactions([]);
    setSavedProviderIds([]);
  }, []);

  const handleUnauthorized = useCallback(
    (redirectToLogin = true) => {
      localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
      localStorage.removeItem(STORAGE_KEYS.USER_SESSION);
      clearCachedCatalog();
      clearPrivate();
      hydratedFor.current = null;
      setCurrentUser(null);
      clearPrivateState();
      setCurrentView('tourist');
      if (redirectToLogin) {
        setOnboardingStep('signin');
        setIsOnboardingOpen(true);
      }
    },
    [clearPrivateState]
  );

  // ---------------- Offline copy, outbox and live updates ----------------
  const realUserId = currentUser && currentUser.role !== 'guest' ? currentUser.id : null;
  const realUserIdRef = useRef<string | null>(realUserId);
  realUserIdRef.current = realUserId;
  const [isOnline, setIsOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [liveConnected, setLiveConnected] = useState(false);
  const liveRef = useRef(false);
  liveRef.current = liveConnected;
  const [, setOutboxVersion] = useState(0);
  useEffect(() => onOutboxChange(() => setOutboxVersion((v) => v + 1)), []);

  // Open with the person's own requests and bookings from the phone, before (or without) the network.
  const hydratedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!realUserId || hydratedFor.current === realUserId) return;
    hydratedFor.current = realUserId;
    const snap = loadPrivate(realUserId);
    if (!snap) return;
    setLeads((prev) => (prev.length ? prev : snap.leads));
    setBookings((prev) => (prev.length ? prev : snap.bookings));
    setTransactions((prev) => (prev.length ? prev : snap.transactions));
    setSavedProviderIds((prev) => (prev.length ? prev : snap.savedProviderIds));
  }, [realUserId]);

  // Keep the phone copy up to date: a moment after changes settle, and at once when the app is
  // closed or put in the background (so nothing typed just before is missing next time).
  const latestPrivate = useRef<{ userId: string; leads: Lead[]; bookings: Booking[]; transactions: Transaction[]; savedProviderIds: number[] } | null>(null);
  useEffect(() => {
    if (!realUserId || hydratedFor.current !== realUserId) {
      latestPrivate.current = null;
      return;
    }
    latestPrivate.current = { userId: realUserId, leads, bookings, transactions, savedProviderIds };
    const t = window.setTimeout(() => {
      if (latestPrivate.current) savePrivate(latestPrivate.current);
    }, 300);
    return () => window.clearTimeout(t);
  }, [realUserId, leads, bookings, transactions, savedProviderIds]);
  useEffect(() => {
    const saveNow = () => {
      if (latestPrivate.current) savePrivate(latestPrivate.current);
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') saveNow();
    };
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', saveNow);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  useEffect(() => {
    const up = () => {
      setIsOnline(true);
      wakeOutbox();
    };
    const down = () => {
      setIsOnline(false);
      setLiveConnected(false);
    };
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  // Centralized fetch helper that attaches Bearer token and handles 401
  const apiFetch = useCallback(
    async (
      url: string,
      options: RequestInit = {},
      { redirectOn401 = true }: { redirectOn401?: boolean } = {}
    ): Promise<Response> => {
      const token = localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
      const headers = new Headers(options.headers || {});
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      const res = await fetch(url, { ...options, headers });
      if (res.status === 401 && !url.startsWith('/api/auth/login') && !url.startsWith('/api/auth/register')) {
        handleUnauthorized(redirectOn401);
      }
      return res;
    },
    [handleUnauthorized]
  );

  // Public config fetch
  const syncConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/config');
      if (!res.ok) return;
      const data = await res.json();
      if (data.paymentsMode === 'live' || data.paymentsMode === 'simulated') {
        setPaymentsMode(data.paymentsMode);
      }
      if (data.paymentGateway === 'mock' || data.paymentGateway === 'azampay' || data.paymentGateway === 'none') {
        setPaymentGateway(data.paymentGateway);
      }
      if (typeof data.commissionRate === 'number' && data.commissionRate >= 0 && data.commissionRate <= 1) {
        setCommissionRate(data.commissionRate);
      }
      if (typeof data.seedDemoCatalog === 'boolean') {
        setSeedDemoCatalog(data.seedDemoCatalog);
      }
      setGeoapifyKey(typeof data.geoapifyKey === 'string' && data.geoapifyKey ? data.geoapifyKey : null);
    } catch {
      // ignore non-fatal config error
    }
  }, []);

  // Public catalog fetch (safe for guests)
  const syncCatalog = useCallback(async () => {
    try {
      let res = await apiFetch('/api/catalog', {}, { redirectOn401: false });
      if (!res.ok) {
        // One quick retry: a slow tunnel or mobile network often fails the first attempt.
        await new Promise((r) => setTimeout(r, 1500));
        res = await apiFetch('/api/catalog', {}, { redirectOn401: false });
      }
      if (!res.ok) {
        setCatalogError(true);
        setCatalogLoaded(true);
        return;
      }
      const data = await res.json();
      setCatalogError(false);
      if (Array.isArray(data.providers)) setProviders(data.providers);
      if (Array.isArray(data.listings)) setListings(data.listings);
      if (Array.isArray(data.reviews)) setReviews(data.reviews);
      setCatalogLoaded(true);
    } catch (err) {
      console.warn('Catalog fetch error:', err);
      setCatalogError(true);
      setCatalogLoaded(true);
    }
  }, [apiFetch]);

  // Role-scoped authenticated data fetch
  const syncAuthenticatedData = useCallback(async () => {
    const token = localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    if (!token) {
      clearPrivateState();
      return;
    }

    try {
      const [leadsRes, bookingsRes, txRes, savedRes] = await Promise.all([
        apiFetch('/api/leads', {}, { redirectOn401: false }),
        apiFetch('/api/bookings', {}, { redirectOn401: false }),
        apiFetch('/api/transactions', {}, { redirectOn401: false }),
        apiFetch('/api/saved', {}, { redirectOn401: false })
      ]);

      // While this phone still has changes waiting to be sent, keep showing its own version of the
      // requests and saved list; the server's copy is taken once the outbox is empty.
      const holding = pendingFor(realUserIdRef.current).length > 0;
      if (leadsRes.ok) {
        const d = await leadsRes.json();
        if (Array.isArray(d.leads) && !holding) setLeads(d.leads);
      }
      if (bookingsRes.ok) {
        const d = await bookingsRes.json();
        if (Array.isArray(d.bookings)) setBookings(d.bookings);
      }
      if (txRes.ok) {
        const d = await txRes.json();
        if (Array.isArray(d.transactions)) setTransactions(d.transactions);
      }
      if (savedRes.ok) {
        const d = await savedRes.json();
        if (Array.isArray(d.savedProviderIds) && !holding) setSavedProviderIds(d.savedProviderIds);
      }
    } catch (err) {
      console.warn('Authenticated sync error:', err);
    }
  }, [apiFetch, clearPrivateState]);

  const syncAll = useCallback(async () => {
    await syncCatalog();
    const token = localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    if (token) {
      await syncAuthenticatedData();
    }
  }, [syncCatalog, syncAuthenticatedData]);

  /**
   * Every write that should survive a bad connection goes through here. It is sent straight away
   * when possible; on no connection or a server hiccup it waits in the outbox (same
   * Idempotency-Key on every try) and goes out, in order, when the connection is back.
   */
  const sendOrQueue = useCallback(
    async (method: 'POST' | 'PUT' | 'DELETE', url: string, body: unknown, label: string): Promise<WriteResult> => {
      const userId = realUserIdRef.current;
      const key = newIdempotencyKey();
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const queueIt = (): WriteResult => {
        if (!userId) return { status: 'refused', error: 'No connection. Nothing was changed.', httpStatus: 0 };
        enqueue({ id: key, userId, method, url, body: payload, label });
        return { status: 'queued' };
      };
      // Earlier changes are still waiting: this one goes behind them so the order is kept.
      if (userId && (pendingFor(userId).length > 0 || (typeof navigator !== 'undefined' && navigator.onLine === false))) {
        return queueIt();
      }
      let res: Response;
      try {
        res = await apiFetch(url, { method, body: payload, headers: { 'Idempotency-Key': key } }, { redirectOn401: false });
      } catch {
        return queueIt();
      }
      const data = await res.json().catch(() => null);
      if (res.ok) return { status: 'sent', res, data };
      if (isRetryable(res.status, data)) return queueIt();
      return { status: 'refused', error: (data && typeof data.error === 'string' && data.error) || 'Could not save this change.', httpStatus: res.status };
    },
    [apiFetch]
  );

  const flushNow = useCallback(async () => {
    const userId = realUserIdRef.current;
    if (!userId || !pendingFor(userId).length) return;
    const delivered = await flushOutbox(userId, (item) =>
      apiFetch(item.url, { method: item.method, body: item.body, headers: { 'Idempotency-Key': item.id } }, { redirectOn401: false })
    );
    if (delivered > 0 && !pendingFor(userId).length) {
      await syncAll();
    }
  }, [apiFetch, syncAll]);

  // Send waiting changes when the connection comes back, when the outbox changes, and every few
  // seconds while anything is waiting (each item has its own growing pause after a failure).
  useEffect(() => {
    if (!realUserId) return;
    void flushNow();
    const off = onOutboxChange(() => {
      window.setTimeout(() => void flushNow(), 50);
    });
    const id = window.setInterval(() => {
      if (pendingFor(realUserId).length) void flushNow();
    }, 5000);
    const onUp = () => void flushNow();
    window.addEventListener('online', onUp);
    return () => {
      off();
      window.clearInterval(id);
      window.removeEventListener('online', onUp);
    };
  }, [realUserId, flushNow]);

  // Live updates: the server says WHAT changed (requests, bookings, packages...) the moment it
  // changes, and the app reloads just that through the normal API. Falls back to polling.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let stopped = false;
    let retry = 0;
    let everConnected = false;
    let reconnectTimer: number | null = null;
    let debounce: number | null = null;
    let wantCatalog = false;
    let wantPrivate = false;

    const runSync = () => {
      debounce = null;
      if (wantCatalog) void syncCatalog();
      if (wantPrivate) void syncAuthenticatedData();
      wantCatalog = wantPrivate = false;
    };
    const close = () => {
      if (es) {
        es.close();
        es = null;
      }
      setLiveConnected(false);
    };
    const schedule = () => {
      if (stopped || reconnectTimer !== null) return;
      const wait = Math.min(60_000, 1500 * 2 ** Math.min(retry++, 6));
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, wait);
    };
    const connect = async () => {
      if (stopped || es) return;
      if (navigator.onLine === false || document.visibilityState === 'hidden') return;
      let query = '';
      if (localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)) {
        try {
          const r = await apiFetch('/api/events/ticket', { method: 'POST' }, { redirectOn401: false });
          if (r.ok) {
            const d = await r.json();
            if (typeof d.ticket === 'string') query = `?ticket=${encodeURIComponent(d.ticket)}`;
          } else if (r.status !== 401) {
            schedule();
            return;
          }
        } catch {
          schedule();
          return;
        }
      }
      if (stopped || es) return;
      const source = new EventSource(`/api/events${query}`);
      es = source;
      source.addEventListener('ready', () => {
        retry = 0;
        setLiveConnected(true);
        // Anything missed while disconnected is fetched once.
        if (everConnected) void syncAll();
        everConnected = true;
        void flushNow();
      });
      source.addEventListener('change', (e) => {
        try {
          const kinds: string[] = JSON.parse((e as MessageEvent).data).kinds || [];
          if (kinds.some((k) => k === 'listings' || k === 'providers' || k === 'reviews')) wantCatalog = true;
          if (kinds.some((k) => k === 'leads' || k === 'bookings' || k === 'transactions' || k === 'saved_providers')) wantPrivate = true;
        } catch {
          wantCatalog = wantPrivate = true;
        }
        if (debounce === null) debounce = window.setTimeout(runSync, 350);
      });
      source.addEventListener('signed-out', () => {
        close();
      });
      source.onerror = () => {
        setLiveConnected(false);
        // The browser reconnects by itself unless the server refused (pass expired): then start over.
        if (source.readyState === EventSource.CLOSED) {
          if (es === source) es = null;
          schedule();
        }
      };
    };

    const onVisible = () => {
      if (document.visibilityState === 'hidden') {
        // Phones in a pocket: no open connection draining the battery.
        close();
      } else if (!es) {
        retry = 0;
        void connect();
      }
    };
    const onOnline = () => {
      retry = 0;
      if (!es) void connect();
    };
    const onOffline = () => close();

    void connect();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      stopped = true;
      close();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (debounce !== null) window.clearTimeout(debounce);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [realUserId, apiFetch, syncAll, syncCatalog, syncAuthenticatedData, flushNow]);

  useEffect(() => {
    syncConfig();
    syncCatalog();

    const token = localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    if (token) {
      apiFetch('/api/auth/me', {}, { redirectOn401: false })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && data.user) {
            setCurrentUser(data.user);
            if (data.user.role === 'provider' && data.user.providerProfile?.providerId) {
              setActiveProviderId(data.user.providerProfile.providerId);
              setCurrentView('provider');
            }
            syncAuthenticatedData();
          } else {
            // Token invalid/expired: fall back to guest cleanly
            clearPrivateState();
          }
        })
        .catch(() => {});
    } else if (currentUser && currentUser.role !== 'guest') {
      // Stale session without token cannot access private endpoints
      setCurrentUser(null);
      clearPrivateState();
    }

    // Light on mobile data: refresh every 30 s only while the app is on screen, and straight away
    // when the person comes back to it (switching apps, unlocking the phone).
    // With live updates on, this is only a safety net: every 2 minutes instead of every 30 s.
    let tick = 0;
    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      tick++;
      if (liveRef.current && tick % 4 !== 0) return;
      syncAll();
    }, 30000);

    let lastFocusSync = 0;
    const handleFocus = () => {
      if (document.visibilityState === 'hidden' || Date.now() - lastFocusSync < 5000) return;
      lastFocusSync = Date.now();
      syncAll();
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [syncConfig, syncCatalog, syncAuthenticatedData, syncAll, apiFetch, clearPrivateState]);

  // Taste follows a signed-in traveler between phones: merge what the account knows, then send
  // a compact summary (scores only) a few seconds after it changes. Guests' taste stays on the phone.
  const tasteUserId = currentUser && currentUser.role === 'tourist' ? currentUser.id : null;
  useEffect(() => {
    if (!tasteUserId) return;
    let timer: number | null = null;
    let cancelled = false;
    apiFetch('/api/me/prefs', {}, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        if (isPersonalOff()) {
          if (d?.taste) void apiFetch('/api/me/prefs', { method: 'PUT', body: JSON.stringify({ taste: null }) }, { redirectOn401: false });
          return;
        }
        if (d?.taste) mergeTaste(d.taste);
        // What this phone learned before signing in (or before a reload) goes up too.
        else if (Object.keys(getTaste().cats).length) schedule();
      })
      .catch(() => {});
    const push = (keepalive = false) => {
      timer = null;
      const body = isPersonalOff() ? { taste: null } : { taste: getTaste() };
      void apiFetch('/api/me/prefs', { method: 'PUT', body: JSON.stringify(body), keepalive }, { redirectOn401: false }).catch(() => {});
    };
    function schedule() {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => push(), 4000);
    }
    // Leaving the app (or switching away) sends what is pending right away.
    const flush = (e: Event) => {
      if ((e.type === 'pagehide' || document.visibilityState === 'hidden') && timer !== null) {
        window.clearTimeout(timer);
        push(true);
      }
    };
    const off = onTasteChange(schedule);
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      cancelled = true;
      off();
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flush);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [tasteUserId, apiFetch]);

  // Session & Onboarding Methods
  const startOnboarding = (step: OnboardingStep = 'auto') => {
    setOnboardingStep(step);
    setIsOnboardingOpen(true);
  };

  const closeOnboarding = () => {
    setIsOnboardingOpen(false);
    localStorage.setItem(STORAGE_KEYS.INTRO_SEEN, 'true');
  };

  const continueAsGuest = () => {
    localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
    clearPrivateState();
    const guestUser: User = {
      id: `guest-${Date.now()}`,
      role: 'guest',
      name: 'Guest Traveler',
      email: '',
      createdAt: new Date().toISOString()
    };
    setCurrentUser(guestUser);
    setCurrentView('tourist');
    closeOnboarding();
  };

  const registerTourist = async (data: {
    name: string;
    email?: string;
    phone?: string;
    password: string;
    touristType: TouristType;
    homeCountry: string;
    currency: 'TZS' | 'USD';
    language: Language;
    travelParty?: 'solo' | 'couple' | 'family' | 'group';
    interests?: string[];
    acceptedLegalTerms?: boolean;
  }): Promise<AuthActionResult> => {
    try {
      const touristProfile: TouristProfile = {
        touristType: data.touristType,
        homeCountry: data.homeCountry,
        preferredCurrency: data.currency,
        preferredLanguage: data.language,
        travelParty: data.travelParty || 'couple',
        interests: data.interests || ['wildlife', 'scenery']
      };

      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(data.email ? { email: data.email } : {}),
          ...(data.phone ? { phone: data.phone } : {}),
          name: data.name,
          role: 'tourist',
          touristProfile,
          password: data.password,
          acceptedLegalTerms: Boolean(data.acceptedLegalTerms)
        })
      });

      const result = await res.json();
      if (!res.ok) {
        return { ok: false, error: result.error || 'Registration failed' };
      }

      if (result.token) {
        localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, result.token);
      }
      rememberSignInName(data.email || data.phone);
      setCurrentUser(result.user);
      setCurrentView('tourist');
      setLanguage(data.language);
      setShowUSDApprox(data.currency === 'USD' || data.touristType === 'international');
      closeOnboarding();
      await syncAuthenticatedData();

      if (guestPendingAction) {
        handleResumePendingAction(guestPendingAction);
        setGuestPendingAction(null);
      } else if (!payLinkToken) {
        // Nothing waiting: say hello and ask a few playful questions (each one skippable).
        setWelcomeFlow({ kind: 'traveler' });
      }

      return { ok: true, user: result.user };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error during registration' };
    }
  };

  const registerProvider = async (data: {
    businessName: string;
    legalName?: string;
    providerTypes: string[];
    primaryCategory: CategoryId;
    location: string;
    region: string;
    phone?: string;
    email?: string;
    publicPhone?: string;
    publicEmail?: string;
    showContactAfterBooking?: boolean;
    password: string;
    talaLicense?: string;
    about: string;
    acceptedLegalTerms?: boolean;
    firstPackage?: {
      title: string;
      priceTZS: number;
      duration: string;
      inclusions: string[];
    };
  }): Promise<AuthActionResult> => {
    try {
      const providerProfilePayload = {
        businessName: data.businessName,
        legalName: data.legalName,
        providerTypes: data.providerTypes,
        primaryCategory: data.primaryCategory,
        location: data.location,
        region: data.region,
        publicPhone: data.publicPhone || '',
        publicEmail: data.publicEmail || '',
        showContactAfterBooking: data.showContactAfterBooking !== false,
        talaLicense: data.talaLicense,
        about: data.about,
        languages: ['English', 'Swahili']
      };

      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(data.email ? { email: data.email } : {}),
          ...(data.phone ? { phone: data.phone } : {}),
          name: data.businessName,
          role: 'provider',
          providerProfile: providerProfilePayload,
          password: data.password,
          acceptedLegalTerms: Boolean(data.acceptedLegalTerms)
        })
      });

      const result = await res.json();
      if (!res.ok) {
        return { ok: false, error: result.error || 'Provider registration failed' };
      }

      if (result.token) {
        localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, result.token);
      }
      rememberSignInName(data.email || data.phone);
      const serverUser: User = result.user;
      const serverProviderId = serverUser.providerProfile?.providerId;

      if (data.firstPackage && serverProviderId) {
        await apiFetch('/api/listings', {
          method: 'POST',
          body: JSON.stringify({
            providerId: serverProviderId,
            title: data.firstPackage.title,
            priceTZS: data.firstPackage.priceTZS,
            duration: data.firstPackage.duration,
            unit: 'per person',
            description: `Signature itinerary offered directly by ${data.businessName}.`,
            inclusions:
              data.firstPackage.inclusions.length > 0
                ? data.firstPackage.inclusions
                : ['Professional Guide', 'Park Fees', 'Transport'],
            category: data.primaryCategory,
            active: true
          })
        });
      }

      setCurrentUser(serverUser);
      if (serverProviderId) {
        setActiveProviderId(serverProviderId);
      }
      setCurrentView('provider');
      setProviderTab('overview');
      closeOnboarding();
      await syncAll();
      setWelcomeFlow({ kind: 'operator' });

      return { ok: true, user: serverUser };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error during provider registration' };
    }
  };

  const login = async (
    emailOrPhone: string,
    _role: UserRole,
    password: string,
    otp?: string
  ): Promise<AuthActionResult> => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(otp ? { emailOrPhone, password, otp } : { emailOrPhone, password })
      });

      const data = await res.json();
      if (!res.ok || !data.token || !data.user) {
        return { ok: false, error: data.error || 'Invalid credentials', needsOtp: !!data.needsOtp };
      }

      localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, data.token);
      rememberSignInName(emailOrPhone);
      setCurrentUser(data.user);

      if (data.user.role === 'provider') {
        if (data.user.providerProfile?.providerId) {
          setActiveProviderId(data.user.providerProfile.providerId);
        }
        setCurrentView('provider');
      } else {
        setCurrentView('tourist');
      }

      closeOnboarding();
      await syncAll();

      if (data.user.role === 'tourist' && guestPendingAction) {
        handleResumePendingAction(guestPendingAction);
        setGuestPendingAction(null);
      }

      return { ok: true, user: data.user };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error during login' };
    }
  };

  const logout = () => {
    const token = localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    if (token) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      }).catch(() => {});
      localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
    }
    clearCachedCatalog();
    // The phone copy of private data goes; changes still waiting to be sent stay in the outbox
    // and go out the next time this person signs in on this phone.
    clearPrivate();
    hydratedFor.current = null;
    setCurrentUser(null);
    localStorage.removeItem(STORAGE_KEYS.USER_SESSION);
    clearPrivateState();
    setCurrentView('tourist');
    setTouristTab('explore');
  };

  const deleteAccount = async (password: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ password })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: result.error || 'Could not delete account' };
      }
      forgetSignInName();
      if (currentUser) clearOutbox(currentUser.id);
      clearPrivate();
      hydratedFor.current = null;
      localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
      localStorage.removeItem(STORAGE_KEYS.USER_SESSION);
      setCurrentUser(null);
      clearPrivateState();
      setCurrentView('tourist');
      setTouristTab('explore');
      await syncCatalog();
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error while deleting account' };
    }
  };

  const updateTouristProfile = (profileUpdate: Partial<TouristProfile>) => {
    if (!currentUser || !currentUser.touristProfile) return;
    const updated: User = {
      ...currentUser,
      touristProfile: {
        ...currentUser.touristProfile,
        ...profileUpdate
      }
    };
    setCurrentUser(updated);

    void sendOrQueue('PUT', '/api/auth/profile', { touristProfile: updated.touristProfile }, 'Your travel profile').then((r) => {
      if (r.status === 'refused') reportFailed(updated.id, 'Your travel profile', r.error);
    });
  };

  const updateProviderBusinessProfile = (profileUpdate: Partial<ProviderProfile>) => {
    if (!currentUser || !currentUser.providerProfile) return;
    const updatedProfile: ProviderProfile = {
      ...currentUser.providerProfile,
      ...profileUpdate,
      providerId: currentUser.providerProfile.providerId,
      verificationStatus: currentUser.providerProfile.verificationStatus
    };
    const updatedUser: User = {
      ...currentUser,
      name: updatedProfile.businessName,
      providerProfile: updatedProfile
    };
    setCurrentUser(updatedUser);

    void sendOrQueue('PUT', '/api/auth/profile', { providerProfile: updatedProfile }, 'Business profile').then((r) => {
      if (r.status === 'refused') reportFailed(updatedUser.id, 'Business profile', r.error);
    });

    setProviders((prev) =>
      prev.map((p) => {
        if (p.id === updatedProfile.providerId) {
          const updatedP = {
            ...p,
            name: updatedProfile.businessName,
            location: updatedProfile.location,
            region: updatedProfile.region,
            phone: updatedProfile.phone,
            email: updatedProfile.email,
            about: updatedProfile.about,
            talaLicense: updatedProfile.talaLicense || p.talaLicense,
            category: updatedProfile.primaryCategory || p.category
          };
          void sendOrQueue('PUT', `/api/providers/${p.id}`, updatedP, 'Business page').then((r) => {
            if (r.status === 'refused') reportFailed(updatedUser.id, 'Business page', r.error);
          });
          return updatedP;
        }
        return p;
      })
    );
  };

  const requireAuth = (action: GuestPendingAction): boolean => {
    const token = localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    if (currentUser && currentUser.role !== 'guest' && token) {
      return true;
    }
    setGuestPendingAction(action);
    startOnboarding('signup');
    return false;
  };

  const clearGuestPendingAction = () => {
    setGuestPendingAction(null);
  };

  const handleResumePendingAction = (action: GuestPendingAction) => {
    if (action.type === 'request_quote' && action.data) {
      setInquiryPackage(action.data);
    } else if (action.type === 'view_requests') {
      setTouristTab('requests');
    } else if (action.type === 'compare') {
      setIsCompareModalOpen(true);
    }
  };

  const isDomesticTourist = currentUser?.touristProfile?.touristType === 'domestic';
  const isInternationalTourist = currentUser?.touristProfile?.touristType === 'international';
  const isGuest = !currentUser || currentUser.role === 'guest';
  const isProvider = currentUser?.role === 'provider';

  const formatPrice = (amountTZS: number, includeUSD = true): string => {
    const formattedTZS = `TZS ${amountTZS.toLocaleString('en-US')}`;
    if (!includeUSD || !showUSDApprox) {
      return formattedTZS;
    }
    const approxUSD = Math.round(amountTZS / TZS_TO_USD_RATE);
    return `${formattedTZS} (~$${approxUSD.toLocaleString('en-US')} USD)`;
  };

  const toggleCompareProvider = (providerId: number) => {
    setComparedProviderIds((prev) => {
      if (prev.includes(providerId)) {
        return prev.filter((id) => id !== providerId);
      }
      if (prev.length >= 3) {
        return [prev[1], prev[2], providerId];
      }
      return [...prev, providerId];
    });
  };

  const clearCompare = () => {
    setComparedProviderIds([]);
    setIsCompareModalOpen(false);
  };

  const submitInquiry = async (data: {
    providerId: number;
    providerName: string;
    listingId: number;
    listingTitle: string;
    touristName: string;
    touristContact: string;
    date: string;
    groupSize: number;
    budgetTZS?: string;
    pickupLocation?: string;
    message?: string;
  }): Promise<{ lead?: Lead; queued?: boolean; error?: string }> => {
    const learn = () => {
      track('providers', data.providerId, SIGNAL.request);
      const cat = listings.find((l) => l.id === data.listingId)?.category;
      if (cat) track('cats', cat, SIGNAL.request);
      trackMonth(data.date);
      rememberGroup(data.groupSize);
    };
    const r = await sendOrQueue('POST', '/api/leads', data, `Quote request to ${data.providerName}`);
    if (r.status === 'sent' && r.data?.lead) {
      setLeads((prev) => [r.data.lead, ...prev.filter((l) => l.id !== r.data.lead.id)]);
      learn();
      return { lead: r.data.lead };
    }
    if (r.status === 'queued') {
      // Shown in My Requests straight away, marked "waiting to send"; replaced by the real one
      // once it reaches the operator.
      const now = new Date().toISOString();
      const temp: Lead = {
        ...data,
        id: -Date.now(),
        status: 'New',
        createdAt: now,
        lastUpdated: now,
        messages: [],
        pendingSync: true
      };
      setLeads((prev) => [temp, ...prev]);
      learn();
      return { lead: temp, queued: true };
    }
    return { error: r.status === 'refused' ? r.error : 'Could not send the request.' };
  };

  const updateLeadStatus = async (leadId: number, status: LeadStatus): Promise<{ ok: boolean; error?: string }> => {
    const before = leads.find((l) => l.id === leadId);
    setLeads((prev) =>
      prev.map((l) => (l.id === leadId ? { ...l, status, lastUpdated: new Date().toISOString() } : l))
    );
    if (leadId < 0) return { ok: false, error: 'This request is still waiting to be sent.' };
    const r = await sendOrQueue('PUT', `/api/leads/${leadId}`, { status }, `Request #${leadId}: ${status}`);
    if (r.status === 'refused') {
      // The server said no: put the lead back the way it was.
      if (before) setLeads((prev) => prev.map((l) => (l.id === leadId ? before : l)));
      return { ok: false, error: r.error || 'Could not update this lead.' };
    }
    if (r.status === 'sent' && r.data?.lead) setLeads((prev) => prev.map((l) => (l.id === leadId ? r.data.lead : l)));
    return { ok: true };
  };

  const sendQuote = async (leadId: number, quote: Quote): Promise<{ ok: boolean; error?: string }> => {
    const r = await sendOrQueue(
      'PUT',
      `/api/leads/${leadId}`,
      {
        status: 'Negotiating',
        quote,
        newMessage: `Official Custom Quote generated: TZS ${quote.total.toLocaleString()} (Valid until ${quote.validUntil}). ${quote.note || ''}`
      },
      `Quote for request #${leadId}`
    );
    if (r.status === 'refused') return { ok: false, error: r.error || 'Could not send the quote. Try again.' };
    if (r.status === 'sent' && r.data?.lead) {
      setLeads((prev) => prev.map((l) => (l.id === leadId ? r.data.lead : l)));
    } else if (r.status === 'queued') {
      // The server sets the final total when it arrives; until then show it as sent.
      setLeads((prev) =>
        prev.map((l) => (l.id === leadId ? { ...l, status: 'Negotiating', quote, lastUpdated: new Date().toISOString() } : l))
      );
    }
    return { ok: true };
  };

  const sendMessageOnLead = (leadId: number, text: string, sender: 'tourist' | 'provider') => {
    const clean = text.trim();
    if (!clean || leadId < 0) return;
    // Shown at once; marked as waiting until the server has it.
    const localId = `local-${Date.now().toString(36)}`;
    const optimistic: LeadMessage = { id: localId, sender, text: clean, timestamp: new Date().toISOString(), pendingSync: true };
    setLeads((prev) =>
      prev.map((l) => (l.id === leadId ? { ...l, messages: [...(l.messages || []), optimistic], lastUpdated: optimistic.timestamp } : l))
    );
    void sendOrQueue('PUT', `/api/leads/${leadId}`, { newMessage: clean }, `Message: "${clean.slice(0, 40)}"`).then((r) => {
      if (r.status === 'sent' && r.data?.lead) {
        setLeads((prev) => prev.map((l) => (l.id === leadId ? r.data.lead : l)));
      } else if (r.status === 'refused') {
        setLeads((prev) =>
          prev.map((l) => (l.id === leadId ? { ...l, messages: (l.messages || []).filter((m) => m.id !== localId) } : l))
        );
        if (realUserIdRef.current) reportFailed(realUserIdRef.current, `Message: "${clean.slice(0, 40)}"`, r.error);
      }
    });
  };

  /** Online payments: the booking exists first (waiting for payment), then the traveler pays for it. */
  const ensureBookingForLead = async (leadId: number): Promise<{ booking?: Booking; error?: string }> => {
    const existing = bookings.find((b) => b.leadId === leadId && b.status !== 'Cancelled');
    if (existing) return { booking: existing };
    const lead = leads.find((l) => l.id === leadId);
    if (!lead) return { error: 'Request not found' };
    try {
      const res = await apiFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          leadId: lead.id,
          listingId: lead.listingId,
          groupSize: lead.groupSize,
          date: lead.date,
          touristName: lead.touristName,
          touristContact: lead.touristContact,
          paymentMethod: 'M-Pesa',
          specialRequests: lead.message
        })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.booking) return { error: d.error || 'Could not create the booking. The quote may have expired.' };
      setBookings((prev) => [d.booking, ...prev]);
      setLeads((prev) => prev.map((l) => (l.id === leadId ? { ...l, status: 'Booked' } : l)));
      return { booking: d.booking };
    } catch {
      return { error: 'No connection. Nothing was booked.' };
    }
  };

  const processPaymentConfirmation = async (
    leadId: number,
    paymentRail: Transaction['paymentRail'],
    _accountOrPhone: string
  ): Promise<Booking | null> => {
    const lead = leads.find((l) => l.id === leadId);
    if (!lead) return null;

    try {
      const bookingRes = await apiFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          leadId: lead.id,
          listingId: lead.listingId,
          groupSize: lead.groupSize,
          date: lead.date,
          touristName: lead.touristName,
          touristContact: lead.touristContact,
          paymentMethod: paymentRail,
          specialRequests: lead.message
        })
      });

      if (!bookingRes.ok) return null;
      const bookingData = await bookingRes.json();
      const createdBooking: Booking = bookingData.booking;

      const txRes = await apiFetch('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: createdBooking.id,
          paymentRail
        })
      });

      if (txRes.ok) {
        const txData = await txRes.json();
        if (txData.transaction) {
          setTransactions((prev) => [txData.transaction, ...prev]);
        }
      }

      setBookings((prev) => [createdBooking, ...prev]);
      setLeads((prev) =>
        prev.map((l) =>
          l.id === leadId ? { ...l, status: 'Booked', lastUpdated: new Date().toISOString() } : l
        )
      );

      return createdBooking;
    } catch (e) {
      console.warn('Backend booking/payment error:', e);
      return null;
    }
  };

  const acceptQuote = async (leadId: number): Promise<Booking | null> => {
    return processPaymentConfirmation(leadId, 'M-Pesa', '+255 754 000 000');
  };

  const declineQuote = (leadId: number) => {
    updateLeadStatus(leadId, 'Lost');
  };

  const markLeadBookedDirect = async (leadId: number): Promise<Booking | null> => {
    return processPaymentConfirmation(leadId, 'CRDB Bank', 'Direct Provider Confirmation');
  };

  const replaceListing = useCallback((saved: ListingPackage) => {
    setListings((prev) => {
      const exists = prev.some((l) => l.id === saved.id);
      return exists ? prev.map((l) => (l.id === saved.id ? saved : l)) : [saved, ...prev];
    });
  }, []);

  const replaceProvider = useCallback((saved: Provider) => {
    setProviders((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
  }, []);

  const saveListing = async (
    listingData: Omit<ListingPackage, 'id'> & { id?: number }
  ): Promise<ListingPackage | null> => {
    try {
      const res = await apiFetch('/api/listings', {
        method: 'POST',
        body: JSON.stringify(listingData)
      });
      const result = res.ok ? await res.json() : null;
      if (result?.listing) {
        replaceListing(result.listing);
        return result.listing as ListingPackage;
      }
      return null;
    } catch (e) {
      console.warn('Backend save listing error:', e);
      return null;
    }
  };

  const deleteListing = (listingId: number) => {
    const before = listings;
    setListings((prev) => prev.filter((l) => l.id !== listingId));
    void sendOrQueue('DELETE', `/api/listings/${listingId}`, undefined, 'Delete a package').then((r) => {
      if (r.status === 'refused') {
        setListings(before);
        if (realUserIdRef.current) reportFailed(realUserIdRef.current, 'Delete a package', r.error);
      }
    });
  };

  const addReviewResponse = (reviewId: number, response: string) => {
    setReviews((prev) =>
      prev.map((r) => (r.id === reviewId ? { ...r, providerResponse: response } : r))
    );

    void sendOrQueue('POST', `/api/reviews/${reviewId}/response`, { responseText: response }, 'Reply to a review').then((r) => {
      if (r.status === 'refused' && realUserIdRef.current) reportFailed(realUserIdRef.current, 'Reply to a review', r.error);
    });
  };

  const addReview = async (
    reviewData: Omit<Review, 'id' | 'date'>
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch('/api/reviews', {
        method: 'POST',
        body: JSON.stringify(reviewData)
      });
      const result = await res.json();
      if (!res.ok) {
        return { ok: false, error: result.error || 'Failed to submit review' };
      }

      const savedRev: Review = result.review;
      setReviews((prev) => [savedRev, ...prev]);
      if (reviewData.bookingRef) {
        setBookings((prev) =>
          prev.map((b) =>
            b.referenceCode === reviewData.bookingRef ? { ...b, hasReview: true } : b
          )
        );
      }
      await syncCatalog();
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: e?.message || 'Network error submitting review' };
    }
  };

  const updateBookingStatus = async (
    bookingId: number,
    status: 'Upcoming' | 'Completed' | 'Cancelled',
    driver?: string,
    vehicle?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const previousBookings = bookings;
    setBookings((prev) =>
      prev.map((b) => {
        if (b.id !== bookingId) return b;
        return {
          ...b,
          status,
          ...(driver ? { assignedDriver: driver } : {}),
          ...(vehicle ? { vehicleReg: vehicle } : {})
        };
      })
    );

    try {
      const res = await apiFetch(`/api/bookings/${bookingId}`, {
        method: 'PUT',
        body: JSON.stringify({
          status,
          ...(driver ? { assignedDriver: driver } : {}),
          ...(vehicle ? { vehicleReg: vehicle } : {})
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBookings(previousBookings);
        return { ok: false, error: result.error || 'Failed to update booking status' };
      }
      if (result.booking) {
        setBookings((prev) => prev.map((b) => (b.id === bookingId ? result.booking : b)));
      }
      return { ok: true };
    } catch (e: any) {
      setBookings(previousBookings);
      return { ok: false, error: e?.message || 'Network error updating booking' };
    }
  };

  const updateProviderProfile = (updated: Provider) => {
    setProviders((prev) => prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
    void sendOrQueue('PUT', `/api/providers/${updated.id}`, updated, 'Business page').then((r) => {
      if (r.status === 'sent' && r.data?.provider) {
        setProviders((prev) => prev.map((p) => (p.id === r.data.provider.id ? r.data.provider : p)));
      } else if (r.status === 'refused' && realUserIdRef.current) {
        reportFailed(realUserIdRef.current, 'Business page', r.error);
      }
    });
  };

  const toggleSaveProvider = (providerId: number) => {
    if (!requireAuth({ type: 'save_provider', data: providerId })) {
      return;
    }

    const wish = !savedProviderIds.includes(providerId);
    setSavedProviderIds((prev) => (wish ? [...prev.filter((id) => id !== providerId), providerId] : prev.filter((id) => id !== providerId)));
    if (wish) {
      track('providers', providerId, SIGNAL.save);
      track('cats', providers.find((p) => p.id === providerId)?.category, SIGNAL.save);
    }
    const name = providers.find((p) => p.id === providerId)?.name || 'operator';
    // "saved: true/false" (not a toggle), so replaying it from the outbox is always right.
    void sendOrQueue('POST', '/api/saved', { providerId, saved: wish }, wish ? `Save ${name}` : `Remove ${name} from saved`).then((r) => {
      if (r.status === 'sent' && Array.isArray(r.data?.savedProviderIds) && pendingFor(realUserIdRef.current).length === 0) {
        setSavedProviderIds(r.data.savedProviderIds);
      } else if (r.status === 'refused') {
        setSavedProviderIds((prev) => (wish ? prev.filter((id) => id !== providerId) : [...prev, providerId]));
      }
    });
  };

  const syncStatus: SyncStatus = {
    online: isOnline,
    live: liveConnected,
    pending: pendingFor(realUserId).length,
    failed: failedFor(realUserId),
    dismissFailed: () => {
      if (realUserId) dismissFailedItems(realUserId);
    },
    retryNow: () => {
      wakeOutbox();
      void flushNow();
      void syncAll();
    }
  };

  const resetAllData = () => {
    apiFetch('/api/reset', { method: 'POST' })
      .then((res) => (res.ok ? res.json() : null))
      .then(() => syncAll())
      .catch((e) => console.warn('Backend reset error:', e));
  };

  return (
    <AppContext.Provider
      value={{
        language,
        setLanguage,
        t,
        currentUser,
        isOnboardingOpen,
        onboardingStep,
        welcomeFlow,
        openWelcome,
        closeWelcome,
        guestPendingAction,
        startOnboarding,
        closeOnboarding,
        setOnboardingStep,
        registerTourist,
        registerProvider,
        login,
        continueAsGuest,
        logout,
        deleteAccount,
        activeLegalDoc,
        openLegalDoc,
        closeLegalDoc,
        updateTouristProfile,
        updateProviderBusinessProfile,
        requireAuth,
        clearGuestPendingAction,
        isDomesticTourist,
        isInternationalTourist,
        isGuest,
        isProvider,
        catalogLoaded,
        paymentsMode,
        commissionRate,
        paymentGateway,
        refreshPrivateData: syncAuthenticatedData,
        ensureBookingForLead,
        apiFetch,
        seedDemoCatalog,
        geoapifyKey,
        categories,
        destinations,
        providers,
        listings,
        leads,
        bookings,
        reviews,
        transactions,
        savedProviderIds,
        comparedProviderIds,
        currentView,
        setCurrentView,
        touristTab,
        setTouristTab,
        refreshData: syncAll,
        catalogError,
        homeCategory,
        setHomeCategory: (c: CategoryId | 'all') => {
          track('cats', c, SIGNAL.category);
          setHomeCategory(c);
        },
        mapFocus,
        setMapFocus,
        retryCatalog: syncCatalog,
        providerTab,
        setProviderTab,
        activeProviderId,
        setActiveProviderId,
        showUSDApprox,
        setShowUSDApprox,
        selectedProvider,
        setSelectedProvider: (p: Provider | null) => {
          if (p) {
            track('providers', p.id, SIGNAL.view);
            track('cats', p.category, SIGNAL.view / 2);
          }
          setSelectedProvider(p);
        },
        selectedDestination,
        setSelectedDestination: (d: DestinationPlace | null) => {
          if (d) {
            track('places', d.id, SIGNAL.view);
            track('cats', d.categoryId, SIGNAL.view / 2);
          }
          setSelectedDestination(d);
        },
        inquiryPackage,
        setInquiryPackage,
        activeVoucher,
        setActiveVoucher,
        quoteBuilderLead,
        setQuoteBuilderLead,
        editingListing,
        setEditingListing,
        isNewListingModalOpen,
        setIsNewListingModalOpen,
        isCompareModalOpen,
        setIsCompareModalOpen,
        checkoutLead,
        setCheckoutLead,
        payLinkToken,
        closePayLink,
        reviewingBooking,
        setReviewingBooking,
        theme,
        toggleTheme,
        toggleCompareProvider,
        clearCompare,
        submitInquiry,
        syncStatus,
        updateLeadStatus,
        sendQuote,
        acceptQuote,
        declineQuote,
        markLeadBookedDirect,
        sendMessageOnLead,
        processPaymentConfirmation,
        saveListing,
        replaceListing,
        replaceProvider,
        deleteListing,
        addReviewResponse,
        addReview,
        updateBookingStatus,
        updateProviderProfile,
        toggleSaveProvider,
        resetAllData,
        formatPrice
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
