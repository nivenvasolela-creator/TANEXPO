import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { clearTaste, setPersonalOff, useTaste } from '../../personal/taste';

/** Preferences: the "made for you" switch, a forget button, and book-again offers (travelers). */
export const PersonalPrefs: React.FC = () => {
  const { currentUser, isGuest, apiFetch } = useApp();
  const { off, strength } = useTaste();
  const signedInTourist = !isGuest && currentUser?.role === 'tourist';
  const [offersOff, setOffersOff] = useState<boolean | null>(null);
  const [cleared, setCleared] = useState(false);

  useEffect(() => {
    if (!signedInTourist) return;
    apiFetch('/api/me/prefs', {}, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setOffersOff(!!d.offersOff))
      .catch(() => {});
  }, [signedInTourist, apiFetch]);

  if (currentUser?.role === 'provider' || currentUser?.role === 'admin') return null;

  const toggleOffers = () => {
    const next = !offersOff;
    setOffersOff(next);
    void apiFetch('/api/me/prefs', { method: 'PUT', body: JSON.stringify({ offersOff: next }) }).catch(() => {});
  };

  const row = 'w-full flex items-center justify-between gap-2 p-2 rounded-xl bg-[#FAF7F2] dark:bg-[#0D1511] hover:bg-[#F3EFE6] dark:hover:bg-[#1A2820] border border-[#E8DFC9] dark:border-[#23352A] text-left transition-colors cursor-pointer';
  const pill = (on: boolean) =>
    `px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${on ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300' : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'}`;

  return (
    <div className="space-y-1.5">
      <span className="text-[11px] font-semibold text-[#52645A] dark:text-[#B5C5BC] flex items-center gap-1.5">
        <Sparkles className="w-3.5 h-3.5 text-[#E8B94A]" />
        Made for you
      </span>
      <button type="button" onClick={() => setPersonalOff(!off)} aria-pressed={!off} className={row}>
        <div>
          <p className="font-semibold text-[#1F2A24] dark:text-[#EDF3EF] text-xs">Learn what I like</p>
          <p className="text-[10px] text-[#6B7A72] dark:text-[#8DA195]">Puts trips you are likely to love first. Kept on your phone and your account only.</p>
        </div>
        <span className={pill(!off)}>{off ? 'OFF' : 'ON'}</span>
      </button>
      {!off && strength > 0 && (
        <button
          type="button"
          onClick={() => {
            clearTaste();
            setCleared(true);
          }}
          className="w-full text-left px-2 py-1 text-[11px] font-semibold text-[#8C3A27] dark:text-[#F08C75] cursor-pointer"
        >
          Forget what TANEXPO learned
        </button>
      )}
      {cleared && strength === 0 && <p className="px-2 text-[10px] text-[#6B7A72] dark:text-[#8DA195]">Done. Starting fresh.</p>}
      {signedInTourist && offersOff !== null && (
        <button type="button" onClick={toggleOffers} aria-pressed={!offersOff} className={row}>
          <div>
            <p className="font-semibold text-[#1F2A24] dark:text-[#EDF3EF] text-xs">"Travel again" ideas</p>
            <p className="text-[10px] text-[#6B7A72] dark:text-[#8DA195]">Once a year, operators you travelled with may invite you back.</p>
          </div>
          <span className={pill(!offersOff)}>{offersOff ? 'OFF' : 'ON'}</span>
        </button>
      )}
    </div>
  );
};
