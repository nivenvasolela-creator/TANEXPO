import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Briefcase, Compass, Eye, EyeOff, Loader2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';
import { BrandMark } from '../shared/BrandMark';
import { lastSignInName } from '../../utils/signinMemory';
import { photoProps } from '../../utils/images';

/**
 * One short sheet to get in: create an account (name, phone or email, password) or sign in.
 * Everything else (what you like, where you want to go, your business details) is asked AFTER,
 * in the playful "get to know you" steps and the checklist, and can always be skipped.
 */

type Mode = 'signup' | 'signin';
type Role = 'traveler' | 'business';

const looksLikeTanzania = (contact: string) => {
  const digits = contact.replace(/[^\d+]/g, '');
  if (/^(\+?255|0)[67]\d{8}$/.test(digits)) return true;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Dar_es_Salaam';
  } catch {
    return false;
  }
};

function passwordScore(pw: string): number {
  if (pw.length < 8) return pw.length ? 1 : 0;
  let s = 2;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
  if (pw.length >= 12) s = Math.max(s, 3);
  return Math.min(4, s);
}
const SCORE_LABEL = ['', 'Too short', 'OK', 'Good', 'Strong'];
const SCORE_COLOR = ['bg-zinc-200', 'bg-red-400', 'bg-amber-400', 'bg-emerald-500', 'bg-emerald-600'];

export const OnboardingFlow: React.FC = () => {
  const {
    isOnboardingOpen,
    closeOnboarding,
    onboardingStep,
    continueAsGuest,
    registerTourist,
    registerProvider,
    login,
    guestPendingAction,
    openLegalDoc,
    language
  } = useApp();

  const [mode, setMode] = useState<Mode>('signup');
  const [role, setRole] = useState<Role>('traveler');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpNeeded, setOtpNeeded] = useState(false);
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const dialogRef = useModalAccessibility(isOnboardingOpen, closeOnboarding);

  // Each time the sheet opens, pick the face that fits: a returning phone goes to "Sign in".
  useEffect(() => {
    if (!isOnboardingOpen) return;
    const remembered = lastSignInName();
    const signin = onboardingStep === 'signin' || (onboardingStep === 'auto' && !!remembered);
    setMode(signin ? 'signin' : 'signup');
    setRole(onboardingStep === 'signup_provider' ? 'business' : 'traveler');
    if (signin && remembered) setContact(remembered);
    setError('');
    setOtpNeeded(false);
    setOtp('');
    setPassword('');
  }, [isOnboardingOpen, onboardingStep]);

  if (!isOnboardingOpen) return null;

  const isWelcome = onboardingStep === 'welcome';
  const score = passwordScore(password);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const c = contact.trim();
    const isEmail = c.includes('@');
    if (!c) return setError('Enter your phone number or email.');
    if (!isEmail && c.replace(/\D/g, '').length < 9) return setError('Enter a phone number like 0754 123 456, or an email.');

    if (mode === 'signin') {
      if (!password) return setError('Enter your password.');
      setBusy(true);
      const res = await login(c, 'tourist', password, otpNeeded ? otp.trim() : undefined);
      setBusy(false);
      if (!res.ok) {
        if (res.needsOtp) setOtpNeeded(true);
        setError(res.error || 'Wrong phone/email or password.');
      }
      return;
    }

    if (!name.trim()) return setError(role === 'business' ? 'What is your business called?' : 'What should we call you?');
    if (password.length < 8) return setError('Use at least 8 characters for your password.');

    setBusy(true);
    const contactField = isEmail ? { email: c } : { phone: c };
    const res =
      role === 'business'
        ? await registerProvider({
            businessName: name.trim(),
            providerTypes: ['Tour operator'],
            primaryCategory: 'safari',
            location: 'Arusha',
            region: 'Northern Circuit',
            ...contactField,
            password,
            about: '',
            acceptedLegalTerms: true
          })
        : await (() => {
            const local = looksLikeTanzania(c);
            return registerTourist({
              name: name.trim(),
              ...contactField,
              password,
              touristType: local ? 'domestic' : 'international',
              homeCountry: local ? 'Tanzania' : 'International',
              currency: local ? 'TZS' : 'USD',
              language,
              acceptedLegalTerms: true
            });
          })();
    setBusy(false);
    if (!res.ok) setError(res.error || 'Could not create your account. Please try again.');
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setError('');
    setOtpNeeded(false);
    if (m === 'signin' && !contact) setContact(lastSignInName());
    window.setTimeout(() => firstField.current?.focus(), 30);
  };

  const field = 'w-full h-12 px-4 rounded-2xl bg-white dark:bg-[#0F1A14] border border-[#D9CEBF] dark:border-[#2A3D31] text-[15px] text-[#1C2C24] dark:text-[#EDF3EF] placeholder:text-zinc-400 focus:outline-hidden focus:ring-2 focus:ring-[#284435] dark:focus:ring-[#E2B354]';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 animate-fade-in" role="presentation">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'signin' ? 'Sign in' : 'Create your account'}
        className="relative w-full sm:max-w-md max-h-[94dvh] overflow-y-auto bg-[#FAF7F2] dark:bg-[#111C16] text-[#1F2A24] dark:text-[#EDF3EF] rounded-t-[28px] sm:rounded-[28px] shadow-2xl focus:outline-hidden sheet-up"
      >
        {isWelcome ? (
          <div className="relative h-44 sm:h-48 overflow-hidden rounded-t-[28px]">
            <img {...photoProps('/photos/serengeti-balloon', '(min-width: 640px) 448px, 100vw', [640])} alt="" className="absolute inset-0 w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#13201A] via-[#13201A]/50 to-transparent" />
            <div className="absolute left-5 right-5 bottom-4 text-white">
              <div className="flex items-center gap-2 mb-2">
                <BrandMark size={30} />
                <span className="font-serif font-bold text-lg">TAN<span className="text-[#E9903A]">EXPO</span></span>
              </div>
              <p className="font-serif text-2xl font-bold leading-tight">Tanzania, your way.</p>
              <p className="text-sm text-white/80">Trips with licensed local operators, booked direct.</p>
            </div>
          </div>
        ) : (
          <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden="true">
            <span className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-600" />
          </div>
        )}

        <button
          type="button"
          onClick={closeOnboarding}
          aria-label="Close"
          className={`absolute top-3 right-3 w-10 h-10 rounded-full flex items-center justify-center cursor-pointer ${isWelcome ? 'bg-black/35 text-white' : 'text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-white/10'}`}
        >
          <X className="w-5 h-5" />
        </button>

        <form onSubmit={submit} className="px-5 sm:px-7 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4" noValidate>
          {!isWelcome && (
            <div className="pr-10">
              <h2 className="font-serif text-2xl font-bold">{mode === 'signin' ? 'Welcome back' : 'Create your account'}</h2>
              <p className="text-sm text-[#5C6B63] dark:text-[#A7B9B0]">
                {mode === 'signin' ? 'Sign in to see your trips and messages.' : 'Takes 30 seconds. You can add the rest later.'}
              </p>
            </div>
          )}

          {guestPendingAction && (
            <p className="text-sm rounded-2xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-200 px-3.5 py-2.5">
              We will pick up right where you left off.
            </p>
          )}

          {mode === 'signup' && (
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Account type">
              {([
                ['traveler', "I'm traveling", Compass],
                ['business', 'I run a tourism business', Briefcase]
              ] as const).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={role === id}
                  onClick={() => setRole(id)}
                  className={`min-h-[52px] px-3 py-2 rounded-2xl border-2 text-left text-[13px] font-semibold leading-tight flex items-center gap-2 cursor-pointer transition-all ${
                    role === id
                      ? 'border-[#284435] dark:border-[#E2B354] bg-[#EAF3EC] dark:bg-[#1B2C22]'
                      : 'border-[#E2D8C8] dark:border-[#2A3D31] bg-white dark:bg-[#0F1A14] text-[#52645A] dark:text-[#A7B9B0]'
                  }`}
                >
                  <Icon className={`w-4.5 h-4.5 shrink-0 ${role === id ? 'text-[#D97843]' : ''}`} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm rounded-2xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/50 text-red-700 dark:text-red-300 px-3.5 py-2.5">
              {error}
            </p>
          )}

          <div className="space-y-3">
            {mode === 'signup' && (
              <input
                ref={firstField}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete={role === 'business' ? 'organization' : 'name'}
                placeholder={role === 'business' ? 'Business name' : 'Your name'}
                aria-label={role === 'business' ? 'Business name' : 'Your name'}
                maxLength={120}
                className={field}
              />
            )}
            <div>
              <input
                ref={mode === 'signin' ? firstField : undefined}
                type="text"
                inputMode="email"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={role === 'business' && mode === 'signup' ? 'WhatsApp number or email' : 'Phone number or email'}
                aria-label="Phone number or email"
                maxLength={120}
                className={field}
              />
              {role === 'business' && mode === 'signup' && (
                <p className="text-xs text-[#6B7A72] dark:text-[#8DA195] mt-1.5 px-1">Your WhatsApp number lets new requests reach you fast.</p>
              )}
            </div>
            <div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  placeholder={mode === 'signin' ? 'Password' : 'Password (8+ characters)'}
                  aria-label="Password"
                  maxLength={128}
                  className={`${field} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1 w-10 h-10 rounded-xl flex items-center justify-center text-zinc-500 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              {mode === 'signup' && password.length > 0 && (
                <div className="flex items-center gap-2 mt-2 px-1" aria-live="polite">
                  <div className="flex-1 grid grid-cols-4 gap-1">
                    {[1, 2, 3, 4].map((i) => (
                      <span key={i} className={`h-1.5 rounded-full transition-colors duration-300 ${i <= score ? SCORE_COLOR[score] : 'bg-zinc-200 dark:bg-zinc-700'}`} />
                    ))}
                  </div>
                  <span className="text-xs font-semibold text-[#5C6B63] dark:text-[#A7B9B0] w-16 text-right">{SCORE_LABEL[score]}</span>
                </div>
              )}
            </div>
            {mode === 'signin' && otpNeeded && (
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                placeholder="6-digit code from your authenticator app"
                aria-label="Code from your authenticator app"
                autoFocus
                className={`${field} tracking-widest`}
              />
            )}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full h-12 rounded-2xl bg-[#284435] hover:bg-[#1E332A] dark:bg-[#E2B354] dark:text-[#13201A] disabled:opacity-70 text-white font-bold text-[15px] flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.99]"
          >
            {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : null}
            <span>{busy ? 'One moment…' : mode === 'signin' ? 'Sign in' : 'Create account'}</span>
            {!busy && <ArrowRight className="w-4.5 h-4.5" />}
          </button>

          {mode === 'signup' && (
            <p className="text-xs text-center text-[#6B7A72] dark:text-[#8DA195] leading-relaxed">
              By creating an account you agree to the{' '}
              <button type="button" onClick={() => openLegalDoc('privacy')} className="underline font-semibold cursor-pointer">Privacy Policy</button>{' '}
              and{' '}
              <button type="button" onClick={() => openLegalDoc('terms')} className="underline font-semibold cursor-pointer">Terms</button>.
            </p>
          )}

          <p className="text-sm text-center">
            {mode === 'signup' ? (
              <>
                <span className="text-[#6B7A72] dark:text-[#8DA195]">Already have an account? </span>
                <button type="button" onClick={() => switchMode('signin')} className="font-bold text-[#284435] dark:text-[#E2B354] cursor-pointer">Sign in</button>
              </>
            ) : (
              <>
                <span className="text-[#6B7A72] dark:text-[#8DA195]">New to TANEXPO? </span>
                <button type="button" onClick={() => switchMode('signup')} className="font-bold text-[#284435] dark:text-[#E2B354] cursor-pointer">Create an account</button>
              </>
            )}
          </p>

          <div className="flex items-center gap-3 text-xs text-zinc-400" aria-hidden="true">
            <span className="flex-1 h-px bg-[#E2D8C8] dark:bg-[#2A3D31]" /><span>or</span><span className="flex-1 h-px bg-[#E2D8C8] dark:bg-[#2A3D31]" />
          </div>
          <button
            type="button"
            onClick={() => continueAsGuest()}
            className="w-full h-11 rounded-2xl border border-[#D9CEBF] dark:border-[#2A3D31] text-sm font-semibold text-[#284435] dark:text-[#EDF3EF] cursor-pointer"
          >
            Look around first
          </button>
        </form>
      </div>
    </div>
  );
};
