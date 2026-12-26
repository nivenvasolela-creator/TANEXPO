import React, { useEffect, useState } from 'react';
import { Check, Copy, Loader2, MessageCircle, Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { Lead } from '../../types';
import { dueFollowUp } from '../../utils/followUp';

interface Draft {
  listingTitle: string;
  total: number;
  travelers: number;
  validUntil: string;
  reason: string;
  basis: 'package' | 'your_quotes';
}
interface PayLink {
  url: string;
  text: string;
  whatsapp: string;
}

const draftCache = new Map<string, Draft | null>();

/** Opens WhatsApp with the message ready (the operator sends it from their own number). */
function openWhatsApp(href: string) {
  window.open(href, '_blank', 'noopener,noreferrer');
}

/**
 * "Quote ready" on a new request: the server prices it from the operator's own package (and how
 * they usually quote it). One tap sends it and hands back a pay link to forward on WhatsApp.
 */
export const QuoteDraftStrip: React.FC<{ lead: Lead }> = ({ lead }) => {
  const { apiFetch, formatPrice, refreshPrivateData } = useApp();
  const cacheKey = `${lead.id}:${lead.groupSize}:${lead.listingId}`;
  const [draft, setDraft] = useState<Draft | null | undefined>(draftCache.get(cacheKey));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<PayLink | null>(null);

  useEffect(() => {
    if (draftCache.has(cacheKey)) return;
    let alive = true;
    apiFetch(`/api/leads/${lead.id}/quote-draft`, {}, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : { draft: null }))
      .then((d) => {
        draftCache.set(cacheKey, d.draft || null);
        if (alive) setDraft(d.draft || null);
      })
      .catch(() => alive && setDraft(null));
    return () => {
      alive = false;
    };
  }, [cacheKey, apiFetch, lead.id]);

  if (sent) return <PayLinkShare link={sent} justSent />;
  if (!draft) return null;

  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch(`/api/leads/${lead.id}/send-draft`, { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || 'Could not send the quote.');
        return;
      }
      draftCache.delete(cacheKey);
      setSent(d.payLink);
      void refreshPrivateData();
    } catch {
      setError('No connection. Nothing was sent.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl bg-[#F6F1E4] dark:bg-[#1D2A21] border border-[#EADFC4] dark:border-[#2A3E31] p-3 space-y-2">
      <div className="flex items-start gap-2">
        <Sparkles className="w-4 h-4 mt-0.5 text-[#B07A26] dark:text-[#E8B94A] shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold text-[#284435] dark:text-[#EDF3EF]">
            {`Quote ready: ${formatPrice(draft.total, false)}`}
          </p>
          <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">
            <span data-no-translate>{draft.listingTitle}</span>
            {` · ${draft.travelers} guests · `}
            {draft.reason}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => void send()}
        disabled={busy}
        className="w-full min-h-[44px] rounded-xl bg-[#284435] hover:bg-[#1E332A] text-white text-[14px] font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
        Send this quote
      </button>
      {error && (
        <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
};

/** Share a quote's pay link: WhatsApp (to the customer's number when known) or copy. */
export const PayLinkShare: React.FC<{ link?: PayLink; leadId?: number; justSent?: boolean }> = ({ link: given, leadId, justSent }) => {
  const { apiFetch } = useApp();
  const [link, setLink] = useState<PayLink | null>(given || null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const getLink = async (): Promise<PayLink | null> => {
    if (link) return link;
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch(`/api/leads/${leadId}/pay-link`, { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || 'Could not make a pay link.');
        return null;
      }
      setLink(d);
      return d;
    } catch {
      setError('No connection.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    const l = await getLink();
    if (l) openWhatsApp(l.whatsapp);
  };
  const copy = async () => {
    const l = await getLink();
    if (!l) return;
    try {
      await navigator.clipboard.writeText(l.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(l.url);
    }
  };

  return (
    <div className={justSent ? 'rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 p-3 space-y-2' : 'space-y-1.5'}>
      {justSent && <p className="text-[14px] font-bold text-emerald-800 dark:text-emerald-300">Quote sent. Now send the customer the pay link:</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void share()}
          disabled={busy}
          className="flex-1 min-h-[44px] rounded-xl bg-[#1F8F4E] hover:bg-[#18743F] text-white text-[14px] font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />}
          Send pay link on WhatsApp
        </button>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label="Copy pay link message"
          className="w-11 min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-white dark:bg-[#101914] text-[#284435] dark:text-[#EDF3EF] flex items-center justify-center cursor-pointer"
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
      {error && <p className="text-xs font-semibold text-red-700 dark:text-red-400 break-all">{error}</p>}
    </div>
  );
};

interface FollowUp {
  step: number;
  expired: boolean;
  text: string;
  whatsapp: string;
}

/**
 * A quote that has gone quiet (2, 5 and 10 days): the message is ready, the operator sends it from
 * their own WhatsApp. Nothing is ever sent for them.
 */
export const FollowUpStrip: React.FC<{ lead: Lead; children: React.ReactNode }> = ({ lead, children }) => {
  const { apiFetch, refreshPrivateData } = useApp();
  const due = dueFollowUp(lead);
  const key = due ? `${lead.id}:${due.step}:${lead.quote?.sentAt}` : '';
  const [ready, setReady] = useState<{ key: string; value: FollowUp } | null>(null);
  const [doneKey, setDoneKey] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!key) return;
    let alive = true;
    apiFetch(`/api/leads/${lead.id}/follow-up`, {}, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d?.followUp) setReady({ key, value: d.followUp });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, apiFetch, lead.id]);

  // Otherwise the usual pay link button stays (the follow-up message carries the link itself).
  if (!due || !ready || ready.key !== key || doneKey === key) return <>{children}</>;

  const record = async (action: 'sent' | 'stop') => {
    setError('');
    try {
      const r = await apiFetch(`/api/leads/${lead.id}/follow-up`, { method: 'POST', body: JSON.stringify({ action }) });
      if (!r.ok) throw new Error();
      setDoneKey(key);
      void refreshPrivateData();
    } catch {
      setError('Could not save that.');
    }
  };

  return (
    <div className="rounded-2xl bg-[#F6F1E4] dark:bg-[#1D2A21] border border-[#EADFC4] dark:border-[#2A3E31] p-3 space-y-2">
      <p className="text-[14px] font-bold text-[#284435] dark:text-[#EDF3EF]">{`Time to follow up (day ${ready.value.step})`}</p>
      {ready.value.expired && (
        <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">Their quote has passed its date. Ask if they want a new one.</p>
      )}
      <p className="text-xs whitespace-pre-line break-words line-clamp-3 text-[#4D5E55] dark:text-[#B5C5BC]" data-no-translate>
        {ready.value.text}
      </p>
      <a
        href={ready.value.whatsapp}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => void record('sent')}
        className="w-full min-h-[44px] rounded-xl bg-[#1F8F4E] hover:bg-[#18743F] text-white text-[14px] font-bold flex items-center justify-center gap-2"
      >
        <MessageCircle className="w-4 h-4" />
        Send follow-up on WhatsApp
      </a>
      <button type="button" onClick={() => void record('stop')} className="w-full min-h-[36px] text-xs font-semibold text-[#6B7A72] dark:text-[#8DA195] cursor-pointer">
        Stop reminders
      </button>
      {error && (
        <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
};
