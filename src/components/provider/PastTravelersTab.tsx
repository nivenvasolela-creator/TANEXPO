import React, { useEffect, useState } from 'react';
import { Check, Copy, Loader2, MessageCircle, Repeat } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from './PageHeader';

interface Traveler {
  bookingId: number;
  name: string;
  trip: string;
  tripDate: string;
  inSeason: boolean;
  daysToAnniversary: number | null;
  sentThisYear: boolean;
  text: string;
  whatsapp: string;
  hasPhone: boolean;
}

/**
 * "Book again": everyone who completed a trip with this operator. Those whose trip was this time
 * last year come first with a ready message. The operator sends it from their own WhatsApp
 * (TANEXPO never messages travelers on WhatsApp), and travelers who switched offers off are not listed.
 */
export const PastTravelersTab: React.FC = () => {
  const { apiFetch } = useApp();
  const [list, setList] = useState<Traveler[] | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState<number | null>(null);

  useEffect(() => {
    apiFetch('/api/providers/me/past-travelers')
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (r.ok) setList(d.travelers || []);
        else setError(d.error || 'Could not load past travelers.');
      })
      .catch(() => setError('No connection.'));
  }, [apiFetch]);

  const markSent = (t: Traveler) => {
    setList((prev) => prev?.map((x) => (x.bookingId === t.bookingId ? { ...x, sentThisYear: true } : x)) || null);
    void apiFetch(`/api/providers/me/past-travelers/${t.bookingId}/sent`, { method: 'POST' }).catch(() => {});
  };
  const send = (t: Traveler) => {
    window.open(t.whatsapp, '_blank', 'noopener,noreferrer');
    markSent(t);
  };
  const copy = async (t: Traveler) => {
    try {
      await navigator.clipboard.writeText(t.text);
      setCopied(t.bookingId);
      window.setTimeout(() => setCopied(null), 2000);
      markSent(t);
    } catch {
      /* clipboard blocked: the WhatsApp button still works */
    }
  };

  const inSeason = (list || []).filter((t) => t.inSeason && !t.sentThisYear).length;
  const muted = 'text-[#6B7A72] dark:text-[#8DA195]';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Past travelers"
        count={list?.length}
        hint={inSeason ? `${inSeason} went with you this time last year. Invite them back.` : 'People who travelled with you. Invite them back when their season comes round.'}
      />

      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400 px-1">{error}</p>}
      {!list && !error && <Loader2 className="w-6 h-6 animate-spin text-[#D97843] mx-auto" />}

      {list && list.length === 0 && (
        <div className={`bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] p-8 text-center text-[13px] ${muted} space-y-2`}>
          <Repeat className="w-6 h-6 mx-auto text-[#B5A98F]" />
          <p>No completed trips yet. After a trip, the traveler appears here, and TANEXPO reminds you when their season comes round again.</p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
        {(list || []).map((t) => (
          <article key={t.bookingId} className="bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-serif font-bold text-[17px] text-[#284435] dark:text-[#EDF3EF] truncate" data-no-translate>{t.name}</h3>
                <p className={`text-[13px] truncate ${muted}`}>
                  <span data-no-translate>{t.trip}</span> · <span data-no-translate>{t.tripDate}</span>
                </p>
              </div>
              {t.sentThisYear ? (
                <span className="shrink-0 text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">Invited</span>
              ) : t.inSeason ? (
                <span className="shrink-0 text-xs font-bold px-2.5 py-1 rounded-full bg-[#FAF0E9] text-[#C26735] dark:bg-[#342217] dark:text-[#F0A274]">Their season</span>
              ) : null}
            </div>
            <p className="text-[13px] leading-relaxed text-[#4D5E55] dark:text-[#B5C5BC] bg-[#FAF7F2] dark:bg-[#101914] rounded-2xl p-3 whitespace-pre-line" data-no-translate>
              {t.text}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => send(t)}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1F8F4E] hover:bg-[#18743F] text-white text-[14px] font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                {t.hasPhone ? 'Send on WhatsApp' : 'Open WhatsApp'}
              </button>
              <button
                type="button"
                onClick={() => void copy(t)}
                aria-label="Copy message"
                className="w-11 min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#101914] text-[#284435] dark:text-[#EDF3EF] flex items-center justify-center cursor-pointer"
              >
                {copied === t.bookingId ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
};
