import React from 'react';
import { useApp } from '../../context/AppContext';
import { ShieldCheck, ChevronRight, Plus, Star, CheckCircle2 } from 'lucide-react';

/**
 * Operator home. One job first: who needs a reply. Then four numbers and top packages.
 * Licence, currency and payment details live on their own pages.
 */
export const OverviewTab: React.FC = () => {
  const {
    activeProviderId,
    providers,
    leads,
    bookings,
    reviews,
    setProviderTab,
    setIsNewListingModalOpen,
    formatPrice,
    paymentsMode
  } = useApp();

  const provider = providers.find((p) => p.id === activeProviderId) || providers[0];
  if (!provider) {
    return (
      <div className="bg-white dark:bg-[#152019] p-8 rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] text-center text-xs text-[#6B7A72] dark:text-[#8DA195]">
        No operator profile loaded.
      </div>
    );
  }

  const pLeads = leads.filter((l) => l.providerId === activeProviderId);
  // Cancelled trips earn nothing; money comes from the amounts the server stored on each booking.
  const pBookings = bookings.filter((b) => b.providerId === activeProviderId && b.status !== 'Cancelled');
  const pReviews = reviews.filter((r) => r.providerId === activeProviderId);

  const openLeads = pLeads.filter((l) => l.status !== 'Booked' && l.status !== 'Lost');
  const newLeadsCount = pLeads.filter((l) => l.status === 'New').length;
  const needsReplyLeads = openLeads.filter((l) => {
    if (l.status === 'New') return true;
    const msgs = l.messages || [];
    return msgs.length > 0 && msgs[msgs.length - 1].sender === 'tourist';
  });

  const grossRevenue = pBookings.reduce((sum, b) => sum + b.amountTZS, 0);
  const netEarnings = pBookings.reduce((sum, b) => sum + (b.netPayoutTZS || 0), 0);

  const avgRating = pReviews.length > 0
    ? (pReviews.reduce((sum, r) => sum + r.rating, 0) / pReviews.length).toFixed(1)
    : provider.reviewsCount > 0 ? provider.rating.toFixed(1) : null;

  const packageRevenue: Record<string, number> = {};
  pBookings.forEach((b) => {
    packageRevenue[b.listingTitle] = (packageRevenue[b.listingTitle] || 0) + b.amountTZS;
  });
  const topPackages = Object.entries(packageRevenue).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const maxRevenue = Math.max(1, ...topPackages.map(([, v]) => v));

  const card = 'bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A]';
  const muted = 'text-[#6B7A72] dark:text-[#8DA195]';
  const strong = 'text-[#284435] dark:text-[#EDF3EF]';

  const stats: { label: string; value: string; sub?: string; tab: 'leads' | 'bookings' | 'financials' | 'reviews' }[] = [
    { label: 'Open leads', value: String(openLeads.length), sub: newLeadsCount ? `${newLeadsCount} new` : undefined, tab: 'leads' },
    { label: 'Bookings', value: String(pBookings.length), sub: pBookings.length ? `${formatPrice(grossRevenue, false)} total` : undefined, tab: 'bookings' },
    { label: 'Your payout', value: formatPrice(netEarnings, false), tab: 'financials' },
    { label: 'Rating', value: avgRating ?? 'New', sub: pReviews.length ? `${pReviews.length} reviews` : undefined, tab: 'reviews' }
  ];

  return (
    <div className="space-y-6">
      {/* Greeting */}
      <div className="flex items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 className={`font-serif text-[26px] leading-tight font-bold ${strong}`} data-no-translate>
            Karibu, {provider.name}
          </h2>
          <p className={`mt-1 flex items-center gap-1.5 text-[13px] ${provider.verified ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{provider.verified ? 'TALA licence verified' : 'Licence waiting for review'}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsNewListingModalOpen(true)}
          className="hidden lg:flex shrink-0 min-h-[44px] px-4 rounded-2xl bg-[#284435] dark:bg-emerald-800 hover:bg-[#1E332A] text-white text-[13px] font-bold items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4 text-[#E8B94A]" />
          <span>Add package</span>
        </button>
      </div>

      {/* Needs reply: the one thing that matters most */}
      <section className={`${card} overflow-hidden`}>
        <div className="flex items-center justify-between px-5 pt-5 pb-3">
          <h3 className={`font-serif text-lg font-bold ${strong}`}>
            Needs reply
            {needsReplyLeads.length > 0 && (
              <span className="ml-2 align-middle text-xs font-sans font-bold px-2 py-0.5 rounded-full bg-[#E8B94A] text-[#1E332A]">
                {needsReplyLeads.length}
              </span>
            )}
          </h3>
          {openLeads.length > 0 && (
            <button
              type="button"
              onClick={() => setProviderTab('leads')}
              className="text-[13px] font-semibold text-[#D97843] cursor-pointer min-h-[44px] px-1"
            >
              All leads
            </button>
          )}
        </div>

        {needsReplyLeads.length === 0 ? (
          <div className={`px-5 pb-5 flex items-center gap-2 text-[13px] ${muted}`}>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>All caught up. New requests also reach you on WhatsApp.</span>
          </div>
        ) : (
          <ul className="divide-y divide-[#F0EBE0] dark:divide-[#23352A] border-t border-[#F0EBE0] dark:border-[#23352A]">
            {needsReplyLeads.slice(0, 5).map((lead) => {
              const last = lead.messages?.length ? lead.messages[lead.messages.length - 1].text : lead.message;
              return (
                <li key={lead.id}>
                  <button
                    type="button"
                    onClick={() => setProviderTab('leads')}
                    className="w-full text-left px-5 py-3.5 flex items-center gap-3 hover:bg-[#FAF7F2] dark:hover:bg-[#101914] cursor-pointer"
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${lead.status === 'New' ? 'bg-[#D97843]' : 'bg-[#E8B94A]'}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={`text-[15px] font-bold truncate ${strong}`} data-no-translate>{lead.touristName}</span>
                        <span className={`text-xs shrink-0 ${muted}`}>
                          {lead.status === 'New' ? 'New request' : 'Replied'}
                        </span>
                      </span>
                      <span className={`block text-[13px] truncate ${muted}`}>
                        <span data-no-translate>{lead.listingTitle}</span> · {lead.groupSize} {lead.groupSize === 1 ? 'guest' : 'guests'}
                      </span>
                      {last && (
                        <span className="block text-[13px] text-[#4D5E55] dark:text-[#B5C5BC] truncate mt-0.5" data-no-translate>
                          “{last}”
                        </span>
                      )}
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#B5A98F] shrink-0" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Four numbers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => setProviderTab(s.tab)}
            className={`${card} text-left p-4 cursor-pointer hover:border-[#284435]/40 transition-colors`}
          >
            <span className={`block text-[13px] ${muted}`}>{s.label}</span>
            <span className={`block mt-1 font-serif text-xl font-bold truncate ${strong}`}>
              {s.label === 'Rating' && avgRating && <Star className="inline w-4 h-4 mr-1 -mt-1 fill-[#E8B94A] text-[#E8B94A]" />}
              {s.value}
            </span>
            {s.sub && <span className="block text-xs font-semibold text-[#D97843] mt-0.5">{s.sub}</span>}
          </button>
        ))}
      </div>
      {paymentsMode === 'simulated' && (
        <p className={`-mt-3 px-1 text-xs ${muted}`}>Payments are in demo mode. Amounts are test figures.</p>
      )}

      {/* Top packages */}
      {topPackages.length > 0 && (
        <section className={`${card} p-5 space-y-4`}>
          <div className="flex items-center justify-between">
            <h3 className={`font-serif text-lg font-bold ${strong}`}>Top packages</h3>
            <button
              type="button"
              onClick={() => setProviderTab('listings')}
              className="text-[13px] font-semibold text-[#D97843] cursor-pointer min-h-[44px] px-1"
            >
              Manage
            </button>
          </div>
          {topPackages.map(([title, rev]) => (
            <div key={title} className="space-y-1.5">
              <div className="flex justify-between gap-3 text-[13px]">
                <span className={`font-semibold truncate ${strong}`} data-no-translate>{title}</span>
                <span className={`font-bold shrink-0 ${strong}`}>{formatPrice(rev, false)}</span>
              </div>
              <div className="h-1.5 w-full bg-[#F0EBE0] dark:bg-[#101914] rounded-full overflow-hidden">
                <div className="h-full bg-[#D97843] rounded-full" style={{ width: `${Math.round((rev / maxRevenue) * 100)}%` }} />
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
};
