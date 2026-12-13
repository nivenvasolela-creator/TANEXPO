import React, { useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, ChevronRight, Clock, Image, Lightbulb, MessageCircle, Repeat, Sparkles, Wallet } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { Lead } from '../../types';

type Tab = 'leads' | 'bookings' | 'listings' | 'financials' | 'travelers';
interface Action {
  id: string;
  kind: 'reply' | 'draft' | 'expiring' | 'balance' | 'trip' | 'rebook' | 'photos' | 'payout' | 'replied';
  title: string;
  detail: string;
  tab: Tab;
}

const ICONS: Record<Action['kind'], React.ElementType> = {
  reply: MessageCircle,
  replied: MessageCircle,
  draft: Sparkles,
  expiring: Clock,
  balance: Wallet,
  trip: CalendarClock,
  rebook: Repeat,
  photos: Image,
  payout: Wallet
};

/**
 * The operator's "what now" list, worked out from their own requests, trips and packages,
 * most urgent first. Quiet when there is nothing to do.
 */
export const NextActions: React.FC<{ repliedLeads: Lead[] }> = ({ repliedLeads }) => {
  const { apiFetch, setProviderTab, leads, bookings } = useApp();
  const [actions, setActions] = useState<Action[] | null>(null);
  const [insights, setInsights] = useState<string[]>([]);

  // Refresh when requests or trips change.
  const fingerprint = `${leads.length}:${leads.filter((l) => l.status === 'New').length}:${bookings.length}`;
  useEffect(() => {
    let alive = true;
    apiFetch('/api/providers/me/next-actions', {}, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : { actions: [], insights: [] }))
      .then((d) => {
        if (!alive) return;
        setActions(d.actions || []);
        setInsights(d.insights || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [fingerprint, apiFetch]);

  // Travelers who wrote back (the server list covers new requests, not chat replies).
  const replied: Action[] = repliedLeads
    .filter((l) => l.status !== 'New')
    .slice(0, 3)
    .map((l) => ({ id: `replied-${l.id}`, kind: 'replied', title: `${l.touristName} wrote back`, detail: l.listingTitle, tab: 'leads' }));
  const list = [...(actions || []).filter((a) => a.kind === 'draft' || a.kind === 'reply'), ...replied, ...(actions || []).filter((a) => a.kind !== 'draft' && a.kind !== 'reply')].slice(0, 6);

  const card = 'bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A]';
  const muted = 'text-[#6B7A72] dark:text-[#8DA195]';
  const strong = 'text-[#284435] dark:text-[#EDF3EF]';

  return (
    <>
      <section className={`${card} overflow-hidden`}>
        <div className="flex items-center justify-between px-5 pt-5 pb-3">
          <h3 className={`font-serif text-lg font-bold ${strong}`}>
            Next for you
            {list.length > 0 && (
              <span className="ml-2 align-middle text-xs font-sans font-bold px-2 py-0.5 rounded-full bg-[#E8B94A] text-[#1E332A]">{list.length}</span>
            )}
          </h3>
        </div>
        {actions === null && replied.length === 0 ? (
          <div className="px-5 pb-5 space-y-2" aria-busy="true">
            <div className="h-4 w-2/3 rounded bg-[#F3EFE6] dark:bg-[#1A2820]" />
            <div className="h-4 w-1/2 rounded bg-[#F3EFE6] dark:bg-[#1A2820]" />
          </div>
        ) : list.length === 0 ? (
          <div className={`px-5 pb-5 flex items-center gap-2 text-[13px] ${muted}`}>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>All caught up. New requests also reach you on WhatsApp.</span>
          </div>
        ) : (
          <ul className="divide-y divide-[#F0EBE0] dark:divide-[#23352A] border-t border-[#F0EBE0] dark:border-[#23352A]">
            {list.map((a) => {
              const Icon = ICONS[a.kind];
              const hot = a.kind === 'draft' || a.kind === 'reply' || a.kind === 'replied';
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => setProviderTab(a.tab)}
                    className="w-full text-left px-5 py-3.5 flex items-center gap-3 hover:bg-[#FAF7F2] dark:hover:bg-[#101914] cursor-pointer"
                  >
                    <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${hot ? 'bg-[#FAF0E9] text-[#C26735] dark:bg-[#342217] dark:text-[#F0A274]' : 'bg-[#F3EFE6] text-[#284435] dark:bg-[#1A2820] dark:text-[#EDF3EF]'}`}>
                      <Icon className="w-4 h-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[15px] font-bold truncate ${strong}`}>{a.title}</span>
                      <span className={`block text-[13px] truncate ${muted}`}>{a.detail}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#B5A98F] shrink-0" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {insights.length > 0 && (
        <section className={`${card} p-5 space-y-2`}>
          <h3 className={`flex items-center gap-2 font-serif text-lg font-bold ${strong}`}>
            <Lightbulb className="w-4 h-4 text-[#B07A26] dark:text-[#E8B94A]" />
            What we noticed
          </h3>
          <ul className="space-y-1.5">
            {insights.map((i) => (
              <li key={i} className={`text-[14px] leading-snug ${muted}`}>
                {i}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
};
