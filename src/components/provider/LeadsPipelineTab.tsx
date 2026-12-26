import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Lead, LeadStatus } from '../../types';
import { 
  Users, 
  Calendar, 
  Phone, 
  MessageSquare, 
  DollarSign, 
  ArrowRight, 
  Check, 
  X, 
  Send, 
  CheckCircle2, 
  Sparkles,
  ExternalLink,
  MessageCircle,
  ChevronDown,
  ChevronUp,
  MapPin,
  Search,
  MoreHorizontal
} from 'lucide-react';
import { MessageThread } from '../shared/MessageThread';
import { PageHeader } from './PageHeader';
import { FollowUpStrip, PayLinkShare, QuoteDraftStrip } from './SmartLeadBits';

type StageKey = 'open' | 'new' | 'contacted' | 'quoted' | 'booked' | 'lost';
const STAGES: { key: StageKey; label: string; match: (s: LeadStatus) => boolean }[] = [
  { key: 'open', label: 'Open', match: (s) => s !== 'Booked' && s !== 'Lost' },
  { key: 'new', label: 'New', match: (s) => s === 'New' },
  { key: 'contacted', label: 'Contacted', match: (s) => s === 'Contacted' },
  { key: 'quoted', label: 'Quote sent', match: (s) => s === 'Negotiating' },
  { key: 'booked', label: 'Booked', match: (s) => s === 'Booked' },
  { key: 'lost', label: 'Closed', match: (s) => s === 'Lost' }
];

export const LeadsPipelineTab: React.FC = () => {
  const { 
    activeProviderId, 
    leads, 
    updateLeadStatus, 
    setQuoteBuilderLead, 
    markLeadBookedDirect,
    sendMessageOnLead,
    formatPrice
  } = useApp();

  const [filterSearch, setFilterSearch] = useState('');
  const [openChatLeadId, setOpenChatLeadId] = useState<number | null>(null);
  const [operatorReply, setOperatorReply] = useState<Record<number, string>>({});
  const [stage, setStage] = useState<StageKey>('open');
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpenId, setMoreOpenId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<{ id: number; text: string } | null>(null);

  const runStatus = async (leadId: number, status: LeadStatus) => {
    setMoreOpenId(null);
    setActionError(null);
    const r = await updateLeadStatus(leadId, status);
    if (!r.ok) setActionError({ id: leadId, text: r.error || 'Could not update this lead.' });
  };
  const runBooked = async (leadId: number) => {
    setMoreOpenId(null);
    setActionError(null);
    const booking = await markLeadBookedDirect(leadId);
    if (!booking) setActionError({ id: leadId, text: 'Could not create the booking. Check the quote has not expired, then try again.' });
  };

  const pLeads = leads.filter((l) => l.providerId === activeProviderId);


  const filteredLeads = pLeads.filter((l) => {
    if (!filterSearch) return true;
    return (
      l.touristName.toLowerCase().includes(filterSearch.toLowerCase()) ||
      l.listingTitle.toLowerCase().includes(filterSearch.toLowerCase()) ||
      (l.message && l.message.toLowerCase().includes(filterSearch.toLowerCase()))
    );
  });

  const handleSendOperatorReply = (leadId: number) => {
    const text = operatorReply[leadId];
    if (!text || !text.trim()) return;
    sendMessageOnLead(leadId, text.trim(), 'provider');
    setOperatorReply((prev) => ({ ...prev, [leadId]: '' }));
  };

  const stageCount = (k: StageKey) => filteredLeads.filter((l) => STAGES.find((x) => x.key === k)!.match(l.status)).length;
  const shown = filteredLeads
    .filter((l) => STAGES.find((x) => x.key === stage)!.match(l.status))
    .sort((a, b) => (a.status === 'New' ? 0 : 1) - (b.status === 'New' ? 0 : 1) || b.id - a.id);

  const muted = 'text-[#6B7A72] dark:text-[#8DA195]';
  const strong = 'text-[#284435] dark:text-[#EDF3EF]';
  const stageLabel: Record<LeadStatus, string> = {
    New: 'New', Contacted: 'Contacted', Negotiating: 'Quote sent', Booked: 'Booked', Lost: 'Closed'
  };
  const stageTone: Record<LeadStatus, string> = {
    New: 'bg-[#FAF0E9] text-[#C26735] dark:bg-[#342217] dark:text-[#F0A274]',
    Contacted: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
    Negotiating: 'bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300',
    Booked: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
    Lost: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400'
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Leads"
        count={pLeads.length}
        hint="Reply fast: quick replies win more trips."
        action={
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            aria-label="Search leads"
            aria-expanded={searchOpen}
            className={`w-11 h-11 rounded-full flex items-center justify-center border cursor-pointer ${searchOpen || filterSearch ? 'bg-[#284435] text-white border-[#284435]' : 'bg-white dark:bg-[#152019] border-[#E8DFC9] dark:border-[#23352A] text-[#284435] dark:text-[#EDF3EF]'}`}
          >
            <Search className="w-[18px] h-[18px]" />
          </button>
        }
      />

      {(searchOpen || filterSearch) && (
        <input
          type="search"
          autoFocus
          value={filterSearch}
          onChange={(e) => setFilterSearch(e.target.value)}
          placeholder="Search traveler or tour..."
          className="w-full px-4 py-3 text-[15px] rounded-2xl border border-[#DED5C6] dark:border-[#2A3E31] bg-white dark:bg-[#101914] text-[#1F2A24] dark:text-[#EDF3EF] focus:outline-hidden focus:border-[#284435]"
        />
      )}

      {/* Stage filter */}
      <div className="flex gap-2 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 pb-1" data-no-swipe>
        {STAGES.map((st) => {
          const n = stageCount(st.key);
          const active = stage === st.key;
          return (
            <button
              key={st.key}
              type="button"
              onClick={() => setStage(st.key)}
              aria-pressed={active}
              className={`shrink-0 min-h-[40px] px-3.5 rounded-full text-[13px] font-semibold border cursor-pointer transition-colors ${
                active
                  ? 'bg-[#284435] dark:bg-emerald-800 text-white border-transparent'
                  : 'bg-white dark:bg-[#152019] text-[#284435] dark:text-[#EDF3EF] border-[#E8DFC9] dark:border-[#23352A]'
              }`}
            >
              {st.label}
              <span className={`ml-1.5 ${active ? 'text-[#E8B94A]' : 'text-[#8A9790]'}`}>{n}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <div className={`bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] p-8 text-center text-[13px] ${muted}`}>
          {filterSearch ? 'No leads match your search.' : stage === 'open' ? 'No open leads.' : 'Nothing here yet.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
          {shown.map((lead) => {
            const isChatOpen = openChatLeadId === lead.id;
            const isMoreOpen = moreOpenId === lead.id;
            const isOpen = lead.status !== 'Booked' && lead.status !== 'Lost';
            const msgCount = lead.messages?.length || 0;
            const lastFromTraveler = msgCount > 0 && lead.messages![msgCount - 1].sender === 'tourist';

            return (
              <article
                key={lead.id}
                className="bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] p-4 space-y-3 text-[#1F2A24] dark:text-[#EDF3EF]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className={`font-serif font-bold text-[17px] leading-snug truncate ${strong}`} data-no-translate>{lead.touristName}</h3>
                    <p className={`text-[13px] truncate ${muted}`} data-no-translate>{lead.listingTitle}</p>
                  </div>
                  <span className={`shrink-0 text-xs font-bold px-2.5 py-1 rounded-full ${stageTone[lead.status]}`}>
                    {stageLabel[lead.status]}
                  </span>
                </div>

                <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] ${muted}`}>
                  <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5" />{lead.date}</span>
                  <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" />{lead.groupSize} {lead.groupSize === 1 ? 'guest' : 'guests'}</span>
                  {lead.budgetTZS && (
                    <span className="flex items-center gap-1 text-emerald-800 dark:text-emerald-400 font-semibold" data-no-translate>{lead.budgetTZS}</span>
                  )}
                  {lead.sourceChannel === 'whatsapp_forward' && (
                    <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><MessageCircle className="w-3.5 h-3.5" />WhatsApp</span>
                  )}
                </div>
                {lead.pickupLocation && (
                  <p className={`flex items-center gap-1 text-[13px] ${muted}`}>
                    <MapPin className="w-3.5 h-3.5 text-[#D97843] shrink-0" />
                    <span className="truncate">Pickup: <strong className={strong} data-no-translate>{lead.pickupLocation}</strong></span>
                  </p>
                )}

                {lead.message && (
                  <p className="text-[14px] leading-relaxed text-[#4D5E55] dark:text-[#B5C5BC] line-clamp-2" data-no-translate>
                    “{lead.message}”
                  </p>
                )}

                {lead.quote && (
                  <p className={`text-[13px] ${muted}`}>
                    Quote sent: <strong className={strong}>{formatPrice(lead.quote.total, false)}</strong> · Expires {lead.quote.validUntil}
                  </p>
                )}

                {isOpen && !lead.quote && <QuoteDraftStrip lead={lead} />}
                {isOpen && lead.quote && (
                  <FollowUpStrip lead={lead}>
                    <PayLinkShare leadId={lead.id} />
                  </FollowUpStrip>
                )}

                {isChatOpen && (
                  <MessageThread
                    messages={lead.messages}
                    viewerRole="provider"
                    counterpartName={lead.touristName}
                    draft={operatorReply[lead.id] || ''}
                    onDraftChange={(val) => setOperatorReply((prev) => ({ ...prev, [lead.id]: val }))}
                    onSend={() => handleSendOperatorReply(lead.id)}
                    placeholder="Reply to traveler..."
                    emptyText="No messages yet. Send a greeting or date confirmation."
                    inputAriaLabel={`Reply to ${lead.touristName}`}
                    compact
                  />
                )}

                {/* One main action, chat, and the rest behind "more" */}
                <div className="flex items-center gap-2 pt-1">
                  {isOpen && (
                    <button
                      type="button"
                      onClick={() => setQuoteBuilderLead(lead)}
                      className="flex-1 min-h-[44px] px-3 bg-[#D97843] hover:bg-[#C26735] text-white rounded-2xl text-[14px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      <span>{lead.quote ? 'Revise quote' : 'Write a quote'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpenChatLeadId(isChatOpen ? null : lead.id)}
                    aria-expanded={isChatOpen}
                    className={`${isOpen ? '' : 'flex-1'} relative min-h-[44px] px-4 rounded-2xl border text-[14px] font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                      isChatOpen
                        ? 'bg-[#284435] text-white border-transparent'
                        : 'bg-white dark:bg-[#101914] border-[#E8DFC9] dark:border-[#23352A] text-[#284435] dark:text-[#EDF3EF]'
                    }`}
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Chat{msgCount ? ` (${msgCount})` : ''}</span>
                    {lastFromTraveler && !isChatOpen && (
                      <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#D97843]" aria-hidden="true" />
                    )}
                  </button>
                  {isOpen && (
                    <button
                      type="button"
                      onClick={() => setMoreOpenId(isMoreOpen ? null : lead.id)}
                      aria-label="More actions"
                      aria-expanded={isMoreOpen}
                      className="w-11 h-11 shrink-0 rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#101914] text-[#284435] dark:text-[#EDF3EF] flex items-center justify-center cursor-pointer"
                    >
                      <MoreHorizontal className="w-5 h-5" />
                    </button>
                  )}
                </div>

                {actionError?.id === lead.id && (
                  <p role="alert" className="text-[13px] font-semibold text-red-700 dark:text-red-400">{actionError.text}</p>
                )}

                {isOpen && isMoreOpen && (
                  <div className="grid grid-cols-1 gap-1.5 pt-1">
                    {lead.status === 'New' && (
                      <button
                        type="button"
                        onClick={() => runStatus(lead.id, 'Contacted')}
                        className="min-h-[44px] px-4 rounded-2xl bg-[#FAF7F2] dark:bg-[#101914] text-[14px] font-semibold text-[#284435] dark:text-[#EDF3EF] flex items-center gap-2 cursor-pointer"
                      >
                        <ArrowRight className="w-4 h-4" />
                        <span>Mark contacted</span>
                      </button>
                    )}
                    {lead.touristContact && (
                      <a
                        href={`tel:${lead.touristContact.replace(/[^\d+]/g, '')}`}
                        className="min-h-[44px] px-4 rounded-2xl bg-[#FAF7F2] dark:bg-[#101914] text-[14px] font-semibold text-[#284435] dark:text-[#EDF3EF] flex items-center gap-2"
                      >
                        <Phone className="w-4 h-4" />
                        <span>Call <span data-no-translate>{lead.touristContact}</span></span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => runBooked(lead.id)}
                      className="min-h-[44px] px-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-[14px] font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>Mark as booked</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => runStatus(lead.id, 'Lost')}
                      className="min-h-[44px] px-4 rounded-2xl bg-[#FAF7F2] dark:bg-[#101914] text-[14px] font-semibold text-red-700 dark:text-red-400 flex items-center gap-2 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                      <span>Close as lost</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
