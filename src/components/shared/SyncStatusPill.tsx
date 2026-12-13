import React, { useEffect, useRef, useState } from 'react';
import { CloudOff, RefreshCw, AlertTriangle, Check, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';

/**
 * One quiet pill under the top bar, shown only when it matters:
 *  - offline: changes are kept on the phone;
 *  - sending: the outbox is catching up;
 *  - could not send: the server refused something (with the reason), never dropped silently;
 *  - back online: for a moment, once everything is sent.
 */
export const SyncStatusPill: React.FC = () => {
  const { syncStatus, currentUser } = useApp();
  const { online, pending, failed, dismissFailed, retryNow } = syncStatus;
  const [showFailed, setShowFailed] = useState(false);
  const [justBack, setJustBack] = useState(false);
  const wasOffline = useRef(!online);

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      setJustBack(false);
      return;
    }
    if (wasOffline.current && pending === 0) {
      wasOffline.current = false;
      setJustBack(true);
      const t = window.setTimeout(() => setJustBack(false), 2500);
      return () => window.clearTimeout(t);
    }
  }, [online, pending]);

  const signedIn = Boolean(currentUser && currentUser.role !== 'guest');
  const base =
    'pointer-events-auto max-w-[min(92vw,420px)] flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold shadow-lg border';

  let pill: React.ReactNode = null;
  if (!online) {
    pill = (
      <div role="status" className={`${base} bg-[#1F2A24] text-white border-white/10`}>
        <CloudOff className="w-4 h-4 shrink-0 text-[#F6DA8C]" aria-hidden="true" />
        <span>
          {signedIn ? "You're offline. Changes are saved and will send when you're back." : "You're offline. Showing what was saved on this phone."}
        </span>
        {pending > 0 && (
          <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5">{pending === 1 ? '1 waiting' : `${pending} waiting`}</span>
        )}
      </div>
    );
  } else if (failed.length > 0) {
    pill = (
      <button
        type="button"
        onClick={() => setShowFailed(true)}
        className={`${base} bg-amber-50 dark:bg-amber-950 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-800 cursor-pointer`}
      >
        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{failed.length === 1 ? '1 change could not be sent' : `${failed.length} changes could not be sent`}</span>
        <span className="underline shrink-0">See why</span>
      </button>
    );
  } else if (pending > 0) {
    pill = (
      <button
        type="button"
        onClick={retryNow}
        className={`${base} bg-white dark:bg-[#152019] text-[#284435] dark:text-[#EDF3EF] border-[#E8DFC9] dark:border-[#23352A] cursor-pointer`}
        aria-label="Sending saved changes. Tap to try now."
      >
        <RefreshCw className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
        <span>{pending === 1 ? 'Sending 1 saved change…' : `Sending ${pending} saved changes…`}</span>
      </button>
    );
  } else if (justBack) {
    pill = (
      <div role="status" className={`${base} bg-[#EAF3EC] dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800`}>
        <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Back online. Everything is up to date.</span>
      </div>
    );
  }

  return (
    <>
      {pill && (
        <div
          className="fixed left-0 right-0 z-40 flex justify-center px-4 pointer-events-none top-[calc(env(safe-area-inset-top)+68px)]"
          aria-live="polite"
        >
          {pill}
        </div>
      )}

      {showFailed && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Changes that could not be sent">
          <div className="sheet-up w-full sm:max-w-md bg-white dark:bg-[#0D1511] rounded-t-3xl sm:rounded-3xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 border border-[#E8DFC9] dark:border-[#23352A]">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF]">Could not be sent</h3>
              <button type="button" onClick={() => setShowFailed(false)} aria-label="Close" className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[#FAF7F2] dark:hover:bg-[#152019] cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-[#6B7A72] dark:text-[#8DA195]">
              The server did not accept these. Nothing else was lost; you can make the change again.
            </p>
            <ul className="space-y-2 max-h-[50dvh] overflow-y-auto">
              {failed.map((f) => (
                <li key={f.id} className="rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] bg-[#FAF7F2] dark:bg-[#152019] p-3">
                  <span className="block text-sm font-semibold text-[#1F2A24] dark:text-[#EDF3EF] break-words">{f.label}</span>
                  <span className="block text-xs text-amber-800 dark:text-amber-300 mt-1">{f.error}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => {
                dismissFailed();
                setShowFailed(false);
              }}
              className="w-full h-12 rounded-2xl bg-[#284435] hover:bg-[#1E332A] text-white text-sm font-bold cursor-pointer"
            >
              OK, got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
