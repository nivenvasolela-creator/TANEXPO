import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';

interface Offer {
  id: string;
  kind: string;
  name: string;
  description: string;
  url: string;
}

let cache: Offer[] | null = null;

/**
 * Travel extras from partners (insurance, eSIM, airport transfers) that TANEXPO earns a referral
 * fee on. Shown after a booking is paid. Nothing shows until an admin adds a real partner.
 */
export const PartnerOffers: React.FC = () => {
  const [offers, setOffers] = useState<Offer[]>(cache || []);

  useEffect(() => {
    if (cache) return;
    fetch('/api/partner-offers')
      .then((r) => (r.ok ? r.json() : { offers: [] }))
      .then((d) => {
        cache = Array.isArray(d.offers) ? d.offers : [];
        setOffers(cache);
      })
      .catch(() => {});
  }, []);

  if (offers.length === 0) return null;
  return (
    <div className="text-left space-y-2 pt-2">
      <p className="text-xs font-semibold text-[#5E6B63] dark:text-[#9FB2A6]">Useful for your trip</p>
      {offers.map((o) => (
        <a
          key={o.id}
          href={o.url}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#152019] p-3"
        >
          <span className="min-w-0" data-no-translate>
            <span className="block text-sm font-semibold text-[#1F2A24] dark:text-[#EDF3EF]">{o.name}</span>
            <span className="block text-xs text-[#5E6B63] dark:text-[#9FB2A6]">{o.description}</span>
          </span>
          <ExternalLink className="w-4 h-4 shrink-0 text-[#D97843]" />
        </a>
      ))}
      <p className="text-[10px] text-[#8A9790]">Partner offers. TANEXPO may earn a small fee.</p>
    </div>
  );
};
