import React, { useState, useRef, useEffect, useCallback, Suspense } from 'react';
import { lazyWithReload } from '../utils/lazyWithReload';
import { PersonalPrefs } from './shared/PersonalPrefs';
import { useApp } from '../context/AppContext';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import { ChangePasswordModal } from './shared/ChangePasswordModal';
import { PWAInstallButton } from './pwa/PWAControls';

const AdminDeskModal = lazyWithReload(() =>
  import('./admin/AdminDeskModal').then((m) => ({ default: m.AdminDeskModal }))
);
const AdminVerifyModal = lazyWithReload(() =>
  import('./admin/AdminVerifyModal').then((m) => ({ default: m.AdminVerifyModal }))
);
import { 
  Compass, 
  Briefcase, 
  Bell,
  SlidersHorizontal,
  User as UserIcon,
  LogOut,
  Sparkles,
  ChevronDown,
  Settings2,
  Languages,
  Coins,
  RotateCcw,
  ShieldCheck,
  Check,
  Sun,
  Moon,
  Trash2,
  X,
  Wallet,
  KeyRound
} from 'lucide-react';
import { BrandMark } from './shared/BrandMark';
import { useCompactTitle, useScrollCompact } from '../hooks/uiStores';

export const Header: React.FC = () => {
  const {
    currentView,
    leads,
    showUSDApprox,
    setShowUSDApprox,
    resetAllData,
    touristTab,
    setTouristTab,
    setProviderTab,
    language,
    setLanguage,
    comparedProviderIds,
    setIsCompareModalOpen,
    currentUser,
    startOnboarding,
    logout,
    isDomesticTourist,
    isGuest,
    theme,
    toggleTheme,
    seedDemoCatalog,
    deleteAccount,
    t
  } = useApp();

  const compactTitle = useCompactTitle();
  const barsCompact = useScrollCompact();
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isAdminVerifyOpen, setIsAdminVerifyOpen] = useState(false);
  const closeAdminVerify = useCallback(() => setIsAdminVerifyOpen(false), []);
  const [isAdminDeskOpen, setIsAdminDeskOpen] = useState(false);
  const closeAdminDesk = useCallback(() => setIsAdminDeskOpen(false), []);
  const [isPreferencesOpen, setIsPreferencesOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const userMenuRef = useRef<HTMLDivElement>(null);
  const preferencesRef = useRef<HTMLDivElement>(null);
  const deleteDialogRef = useModalAccessibility(isDeleteModalOpen, () => setIsDeleteModalOpen(false));

  // Close dropdowns when clicking outside or pressing Escape
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
      if (preferencesRef.current && !preferencesRef.current.contains(event.target as Node)) {
        setIsPreferencesOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsUserMenuOpen(false);
        setIsPreferencesOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  // Handle Logo Click: stays strictly in the user's role space
  const handleLogoClick = () => {
    if (currentView === 'tourist') {
      setTouristTab('explore');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setProviderTab('overview');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <>
    {isAdminVerifyOpen && currentUser?.role === 'admin' && (
      <Suspense fallback={null}>
        <AdminVerifyModal onClose={closeAdminVerify} />
      </Suspense>
    )}
    {isAdminDeskOpen && currentUser?.role === 'admin' && (
      <Suspense fallback={null}>
        <AdminDeskModal onClose={closeAdminDesk} />
      </Suspense>
    )}
    <header className="sticky top-0 z-40 glass glass-bar border-b transition-colors">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-2 sm:gap-4">
        {/* Brand & Workspace Indicator */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button 
            type="button"
            onClick={handleLogoClick}
            className="min-h-[44px] cursor-pointer group flex items-center gap-2 bg-transparent border-none p-0"
            title={currentView === 'tourist' ? 'Explore Tanzania' : 'Provider Dashboard'}
          >
            <span className={`inline-flex transition-transform duration-300 ${barsCompact ? 'scale-90' : ''}`}>
              <BrandMark size={38} />
            </span>
            {/* Collapsing title: the section's big heading takes the wordmark's place once it scrolls away */}
            <span className="relative grid">
              <span
                className={`title-swap col-start-1 row-start-1 font-serif font-bold text-xl sm:text-2xl tracking-tight text-[#284435] dark:text-[#EDF3EF] ${
                  compactTitle ? 'is-out' : ''
                }`}
              >
                TAN<span className="text-[#B4591A] dark:text-[#E9903A]">EXPO</span>
              </span>
              <span
                aria-live="polite"
                className={`title-swap col-start-1 row-start-1 self-center font-sans font-bold text-[15px] sm:text-base text-[#1F2A24] dark:text-[#EDF3EF] whitespace-nowrap truncate max-w-[46vw] sm:max-w-none text-left ${
                  compactTitle ? '' : 'is-in-from-below'
                }`}
              >
                {compactTitle ?? ''}
              </span>
            </span>
          </button>

          {/* Strict Role Workspace Pill */}
          <div className="hidden sm:flex items-center">
            {currentView === 'tourist' ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] text-xs font-semibold text-[#284435] dark:text-[#E2ECE5] shadow-2xs">
                <Compass className="w-3.5 h-3.5 text-[#D97843]" />
                <span>{t('tab.explorer', 'Explorer')}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#284435] dark:bg-[#1F3327] text-white text-xs font-semibold shadow-2xs border border-transparent dark:border-[#2E4537]">
                <Briefcase className="w-3.5 h-3.5 text-[#E8B94A]" />
                <span>{t('tab.provider', 'Operator OS')}</span>
              </span>
            )}
            {seedDemoCatalog && (
              <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                Demo data
              </span>
            )}
          </div>
        </div>

        {/* Right Navigation Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* In-app PWA Install Prompt */}
          <PWAInstallButton compact />

          {/* Comparison Action (Traveler Only) */}
          {comparedProviderIds.length > 0 && currentView === 'tourist' && (
            <button
              type="button"
              onClick={() => setIsCompareModalOpen(true)}
              aria-label={`Compare ${comparedProviderIds.length} providers`}
              className="hidden sm:flex min-h-[38px] items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#E8B94A] hover:bg-[#D4A335] text-[#1C2C24] text-xs font-bold shadow-xs cursor-pointer transition-all"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{t('compare', 'Compare')} ({comparedProviderIds.length})</span>
            </button>
          )}

          {/* Tourist My Requests Tab Button */}
          {currentView === 'tourist' && (
            <button
              type="button"
              onClick={() => setTouristTab('requests')}
              aria-label={t('tab.requests', 'My Requests')}
              className={`hidden md:flex min-h-[38px] items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                touristTab === 'requests'
                  ? 'bg-[#284435] dark:bg-[#1F3327] text-white border-[#284435] dark:border-[#2E4537]'
                  : 'bg-white dark:bg-[#152019] text-[#284435] dark:text-[#E2ECE5] border-[#DED5C6] dark:border-[#23352A] hover:bg-[#F3EFE6] dark:hover:bg-[#1A2820]'
              }`}
            >
              <Bell className="w-3.5 h-3.5 text-[#D97843]" />
              <span>{t('tab.requests', 'My Requests')}</span>
              {leads.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-[#D97843] text-white text-[10px] font-bold">
                  {leads.length}
                </span>
              )}
            </button>
          )}

          {/* Direct Dark Mode Toggle Button */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            title={theme === 'dark' ? 'Light Theme' : 'Dark Theme'}
            className="hidden sm:flex w-10 h-10 rounded-xl items-center justify-center border border-[#DED5C6] dark:border-[#23352A] bg-white dark:bg-[#152019] text-[#52645A] dark:text-[#E8B94A] hover:text-[#1F2A24] dark:hover:text-[#EDF3EF] hover:bg-zinc-50 dark:hover:bg-[#1A2820] transition-all cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#E8B94A]" />
            ) : (
              <Moon className="w-4 h-4 text-[#284435]" />
            )}
          </button>

          {/* Preferences / System Settings Popover */}
          <div className="relative" ref={preferencesRef}>
            <button
              type="button"
              onClick={() => {
                setIsPreferencesOpen(!isPreferencesOpen);
                setIsUserMenuOpen(false);
              }}
              aria-label="System Preferences"
              aria-expanded={isPreferencesOpen}
              title="Preferences (Currency, Language, Legal & Reset)"
              className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-all cursor-pointer ${
                isPreferencesOpen
                  ? 'bg-[#284435] dark:bg-[#1F3327] text-white border-[#284435] dark:border-[#2E4537]'
                  : 'bg-white dark:bg-[#152019] text-[#52645A] dark:text-[#9DB0A4] hover:text-[#1F2A24] dark:hover:text-[#EDF3EF] border-[#DED5C6] dark:border-[#23352A] hover:bg-zinc-50 dark:hover:bg-[#1A2820]'
              }`}
            >
              <Settings2 className="w-4 h-4" />
            </button>

            {isPreferencesOpen && (
              <div className="absolute right-0 mt-2 w-72 sm:w-80 bg-white dark:bg-[#152019] rounded-2xl shadow-xl border border-[#D9CEBF] dark:border-[#23352A] p-3.5 z-50 text-xs animate-fade-in space-y-3.5">
                <div className="flex items-center justify-between border-b border-[#E8DFC9] dark:border-[#23352A] pb-2.5">
                  <span className="font-bold text-[#1F2A24] dark:text-[#EDF3EF] text-xs uppercase tracking-wider">Preferences</span>
                  <span className="text-[10px] text-[#6B7A72] dark:text-[#8DA195]">TANEXPO System</span>
                </div>

                {/* Language Switcher */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-[#52645A] dark:text-[#B5C5BC] flex items-center gap-1.5">
                    <Languages className="w-3.5 h-3.5 text-[#D97843]" />
                    Language
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setLanguage('en')}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        language === 'en'
                          ? 'bg-[#284435] dark:bg-[#1F3327] text-white border-[#284435] dark:border-[#2E4537]'
                          : 'bg-[#FAF7F2] dark:bg-[#0D1511] text-[#52645A] dark:text-[#B5C5BC] border-[#E8DFC9] dark:border-[#23352A] hover:bg-[#F3EFE6] dark:hover:bg-[#1A2820]'
                      }`}
                    >
                      <span data-no-translate>🇬🇧 English</span>
                      {language === 'en' && <Check className="w-3 h-3 text-[#E8B94A]" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLanguage('sw')}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        language === 'sw'
                          ? 'bg-[#284435] dark:bg-[#1F3327] text-white border-[#284435] dark:border-[#2E4537]'
                          : 'bg-[#FAF7F2] dark:bg-[#0D1511] text-[#52645A] dark:text-[#B5C5BC] border-[#E8DFC9] dark:border-[#23352A] hover:bg-[#F3EFE6] dark:hover:bg-[#1A2820]'
                      }`}
                    >
                      <span data-no-translate>🇹🇿 Kiswahili</span>
                      {language === 'sw' && <Check className="w-3 h-3 text-[#E8B94A]" />}
                    </button>
                  </div>
                </div>

                {/* Currency Display Toggle */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-[#52645A] dark:text-[#B5C5BC] flex items-center gap-1.5">
                    <Coins className="w-3.5 h-3.5 text-[#E8B94A]" />
                    Currency Display
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowUSDApprox(!showUSDApprox)}
                    className="w-full flex items-center justify-between p-2 rounded-xl bg-[#FAF7F2] dark:bg-[#0D1511] hover:bg-[#F3EFE6] dark:hover:bg-[#1A2820] border border-[#E8DFC9] dark:border-[#23352A] text-left transition-colors cursor-pointer"
                  >
                    <div>
                      <p className="font-semibold text-[#1F2A24] dark:text-[#EDF3EF] text-xs">
                        USD Estimates ({showUSDApprox ? 'Visible' : 'Hidden'})
                      </p>
                      <p className="text-[10px] text-[#6B7A72] dark:text-[#8DA195]">
                        Mandatory settlement remains in Tanzanian Shillings (TZS)
                      </p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      showUSDApprox ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300' : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                    }`}>
                      {showUSDApprox ? 'ON' : 'OFF'}
                    </span>
                  </button>
                </div>

                <PersonalPrefs />

                {/* Theme (the separate moon button is hidden on phones) */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-[#52645A] dark:text-[#B5C5BC] flex items-center gap-1.5">
                    <Moon className="w-3.5 h-3.5 text-[#D97843]" />
                    Theme
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['light', 'dark'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={theme === mode}
                        onClick={() => {
                          if (theme !== mode) toggleTheme();
                        }}
                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                          theme === mode
                            ? 'bg-[#284435] dark:bg-[#1F3327] text-white border-[#284435] dark:border-[#2E4537]'
                            : 'bg-[#FAF7F2] dark:bg-[#0D1511] text-[#52645A] dark:text-[#B5C5BC] border-[#E8DFC9] dark:border-[#23352A] hover:bg-[#F3EFE6] dark:hover:bg-[#1A2820]'
                        }`}
                      >
                        {mode === 'light' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                        {mode === 'light' ? 'Light' : 'Dark'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Reset State Action (Admin only) */}
                {currentUser?.role === 'admin' && (
                  <div className="pt-1 border-t border-[#E8DFC9] dark:border-[#23352A]">
                    <button
                      type="button"
                      onClick={() => {
                        setIsPreferencesOpen(false);
                        resetAllData();
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-semibold text-[#8C3A27] dark:text-[#F08C75] hover:bg-[#FAF0E9] dark:hover:bg-[#2A1D17] transition-colors cursor-pointer border border-transparent hover:border-[#EBD0BC] dark:hover:border-[#4A2D22]"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Demo State</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* User Account / Profile */}
          {currentUser && !isGuest ? (
            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setIsUserMenuOpen(!isUserMenuOpen);
                  setIsPreferencesOpen(false);
                }}
                aria-label="Account menu"
                aria-expanded={isUserMenuOpen}
                className="min-h-[40px] flex items-center gap-2 px-2.5 sm:px-3 py-1.5 bg-white dark:bg-[#152019] border border-[#DED5C6] dark:border-[#23352A] rounded-xl text-xs font-semibold text-[#1C2C24] dark:text-[#EDF3EF] hover:bg-zinc-50 dark:hover:bg-[#1A2820] cursor-pointer transition-colors shadow-2xs"
              >
                <div className="w-6 h-6 rounded-full bg-[#284435] dark:bg-[#1F3327] text-[#E8B94A] flex items-center justify-center font-bold text-xs shrink-0">
                  {currentUser.name.charAt(0)}
                </div>
                <span className="hidden md:inline max-w-[100px] truncate">{currentUser.name.split(' ')[0]}</span>
                <ChevronDown className="w-3 h-3 text-zinc-500 dark:text-zinc-400" />
              </button>

              {isUserMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white dark:bg-[#152019] rounded-2xl shadow-xl border border-[#D9CEBF] dark:border-[#23352A] py-2 z-50 text-xs animate-fade-in">
                  <div className="px-3.5 py-2 border-b border-zinc-100 dark:border-[#23352A]">
                    <p className="font-bold text-[#1C2C24] dark:text-[#EDF3EF] truncate">{currentUser.name}</p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{currentUser.email || currentUser.phone || 'Active Session'}</p>
                    <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      {currentUser.role === 'admin'
                        ? 'Admin'
                        : currentUser.role === 'provider'
                        ? 'Tour Operator' 
                        : (isDomesticTourist ? 'Domestic Tourist' : 'International Tourist')}
                    </span>
                  </div>

                  {currentUser.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        setIsAdminVerifyOpen(true);
                      }}
                      className="w-full min-h-[40px] text-left px-3.5 py-2 hover:bg-zinc-50 dark:hover:bg-[#1A2820] text-[#284435] dark:text-emerald-300 font-bold flex items-center gap-2 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Verify operators</span>
                    </button>
                  )}
                  {currentUser.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        setIsAdminDeskOpen(true);
                      }}
                      className="w-full min-h-[40px] text-left px-3.5 py-2 hover:bg-zinc-50 dark:hover:bg-[#1A2820] text-[#284435] dark:text-emerald-300 font-bold flex items-center gap-2 cursor-pointer"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>Money desk</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      startOnboarding();
                    }}
                    className="w-full min-h-[40px] text-left px-3.5 py-2 hover:bg-zinc-50 dark:hover:bg-[#1A2820] text-zinc-700 dark:text-[#EDF3EF] flex items-center gap-2 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#D97843]" />
                    <span>Switch Role / Account</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      setIsPasswordModalOpen(true);
                    }}
                    className="w-full min-h-[40px] text-left px-3.5 py-2 hover:bg-zinc-50 dark:hover:bg-[#1A2820] text-zinc-700 dark:text-[#EDF3EF] flex items-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-[#D97843]" />
                    <span>Change password</span>
                  </button>

                  {currentUser.role !== 'admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        setDeletePassword('');
                        setDeleteError('');
                        setIsDeleteModalOpen(true);
                      }}
                      className="w-full min-h-[40px] text-left px-3.5 py-2 hover:bg-red-50 dark:hover:bg-red-950/30 text-red-700 dark:text-red-400 flex items-center gap-2 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete My Account</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      logout();
                    }}
                    className="w-full min-h-[40px] text-left px-3.5 py-2 hover:bg-red-50 dark:hover:bg-red-950/30 text-red-700 dark:text-red-400 flex items-center gap-2 cursor-pointer border-t border-zinc-100 dark:border-[#23352A] mt-1"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => startOnboarding()}
              className="min-h-[40px] px-3 sm:px-4 py-1.5 rounded-xl bg-[#284435] hover:bg-[#1E332A] text-white text-xs font-semibold shadow-xs cursor-pointer transition-all flex items-center gap-1.5"
            >
              <UserIcon className="w-3.5 h-3.5 text-[#E8B94A]" />
              <span>{t('nav.signin', 'Sign In')}</span>
            </button>
          )}
        </div>
      </div>

      <ChangePasswordModal open={isPasswordModalOpen} onClose={() => setIsPasswordModalOpen(false)} />
      {isDeleteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Delete My Account"
        >
          <div
            ref={deleteDialogRef}
            tabIndex={-1}
            className="bg-white dark:bg-[#152019] rounded-t-3xl sm:rounded-3xl max-w-md w-full p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 border border-[#E8DFC9] dark:border-[#23352A] shadow-2xl space-y-4 focus:outline-hidden"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-red-700 dark:text-red-400">
                Delete My Account
              </h3>
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-full hover:bg-zinc-100 dark:hover:bg-[#1A2820] text-zinc-500 flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#4D5E55] dark:text-[#A7B9B0] leading-relaxed">
              This permanently removes your login credentials, active sessions, saved operators, and unbooked inquiries. Any past confirmed booking records are anonymized. Enter your password to confirm.
            </p>
            {deleteError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                {deleteError}
              </div>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setDeleteError('');
                setIsDeleting(true);
                const res = await deleteAccount(deletePassword);
                setIsDeleting(false);
                if (!res.ok) {
                  setDeleteError(res.error || 'Could not delete account');
                } else {
                  setIsDeleteModalOpen(false);
                }
              }}
              className="space-y-3"
            >
              <input
                type="password"
                required
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Confirm current password"
                aria-label="Confirm current password"
                className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-[#DED5C6] dark:border-[#2A3E31] bg-white dark:bg-[#101914] text-[#1F2A24] dark:text-[#EDF3EF]"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-[#DED5C6] dark:border-[#2A3E31] text-xs font-semibold text-[#4D5E55] dark:text-[#A7B9B0] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDeleting}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {isDeleting ? 'Deleting...' : 'Permanently Delete'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </header>
    </>
  );
};
