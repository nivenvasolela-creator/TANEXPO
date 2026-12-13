import React, { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { photoProps } from '../../utils/images';
import type { ForYouItem } from '../../personal/rank';

/** "Picked for you": a short row, each card saying why it is there. Appears only after a few taps. */
export const ForYouRow: React.FC<{ items: ForYouItem[] }> = ({ items }) => {
  const { setSelectedProvider, setSelectedDestination, setInquiryPackage, formatPrice } = useApp();
  const open = (i: ForYouItem) => {
    if (i.kind === 'place' && i.place) setSelectedDestination(i.place);
    else if (i.provider && i.listing) setInquiryPackage({ provider: i.provider, listing: i.listing });
    else if (i.provider) setSelectedProvider(i.provider);
  };
  return (
    <section className="space-y-3" aria-label="Picked for you">
      <h2 className="flex items-center gap-2 font-serif text-[22px] sm:text-2xl font-bold text-[#1F2A24] dark:text-[#EDF3EF] leading-tight">
        <Sparkles className="w-5 h-5 text-[#B07A26] dark:text-[#E8B94A]" />
        Picked for you
      </h2>
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:none]" data-no-swipe>
        {items.map((i) => (
          <button key={i.key} type="button" onClick={() => open(i)} className="group shrink-0 snap-start w-[62%] sm:w-[34%] lg:w-[23%] text-left cursor-pointer">
            <span className="block relative h-32 sm:h-36 rounded-3xl overflow-hidden bg-[#284435]">
              {i.photo &&
                (i.photo.startsWith('/photos/') ? (
                  <img {...photoProps(i.photo, '(min-width: 1024px) 23vw, (min-width: 640px) 34vw, 62vw', [640])} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                ) : (
                  <img src={i.photo} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                ))}
              <span className="absolute left-2.5 bottom-2.5 max-w-[calc(100%-1.25rem)] px-2.5 py-1 rounded-full bg-black/60 text-white text-[11px] font-semibold truncate">{i.reason}</span>
            </span>
            <span className="block mt-2 px-1 font-serif font-bold text-[15px] text-[#1F2A24] dark:text-[#EDF3EF] leading-snug line-clamp-1" data-no-translate={i.kind === 'package' ? true : undefined}>
              {i.title}
            </span>
            <span className="block px-1 text-xs text-[#6B7A72] dark:text-[#8DA195] line-clamp-1">
              <span data-no-translate={i.kind === 'package' ? true : undefined}>{i.subtitle}</span>
              {i.priceTZS ? ` · ${formatPrice(i.priceTZS, false)}` : ''}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
};

interface WelcomeItem {
  id: string;
  providerId: number;
  providerName: string;
  trip: string;
  tripDate: string;
}

/** For signed-in travelers whose trip was this time last year. Easy to dismiss, never repeated. */
export const WelcomeBack: React.FC = () => {
  const { currentUser, isGuest, apiFetch, providers, setSelectedProvider } = useApp();
  const [items, setItems] = useState<WelcomeItem[]>([]);
  const userId = !isGuest && currentUser?.role === 'tourist' ? currentUser.id : null;

  useEffect(() => {
    if (!userId) {
      setItems([]);
      return;
    }
    apiFetch('/api/me/welcome-back', {}, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setItems(d.items || []))
      .catch(() => {});
  }, [userId, apiFetch]);

  const item = items[0];
  if (!item) return null;
  const provider = providers.find((p) => p.id === item.providerId);
  const dismiss = () => {
    setItems((prev) => prev.slice(1));
    void apiFetch(`/api/me/welcome-back/${item.id}/dismiss`, { method: 'POST' }).catch(() => {});
  };

  return (
    <section className="relative rounded-3xl bg-[#13201A] text-white p-5 pr-12 space-y-2 overflow-hidden">
      <button type="button" onClick={dismiss} aria-label="Dismiss" className="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer">
        <X className="w-4 h-4" />
      </button>
      <p className="text-xs font-semibold text-[#E8B94A]">Welcome back</p>
      <p className="font-serif text-lg font-bold leading-snug">
        {'A year ago you did '}
        <span data-no-translate>{item.trip}</span>
        {' with '}
        <span data-no-translate>{item.providerName}</span>.
      </p>
      <p className="text-sm text-white/75">Same season, new adventure? They would love to host you again.</p>
      {provider && (
        <button type="button" onClick={() => setSelectedProvider(provider)} className="mt-1 h-10 px-4 rounded-full bg-[#E8B94A] text-[#13201A] text-sm font-bold cursor-pointer">
          See their trips
        </button>
      )}
    </section>
  );
};
