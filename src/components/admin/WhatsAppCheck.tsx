import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Loader2, RefreshCw } from 'lucide-react';
import { useApp } from '../../context/AppContext';

/**
 * Admin > WhatsApp: is the real TANEXPO number set up correctly? Shows each server setting,
 * what Meta says about the number, template approval (with a button to submit missing ones),
 * whether Meta's webhook is reaching us, and how messages fared in the last 7 days.
 */

interface Check {
  config: {
    enabled: boolean;
    phoneNumberId: boolean;
    accessToken: boolean;
    appSecret: boolean;
    verifyToken: boolean;
    businessAccountId: boolean;
    publicNumber: string | null;
    graphVersion: string;
    webhookUrl: string | null;
  };
  phone: { ok: boolean; error?: string; displayNumber?: string; name?: string; quality?: string; nameStatus?: string } | null;
  templates: { ok: boolean; error?: string; items?: { name: string; lang: string; status: string; reason?: string }[] } | null;
  simulator: boolean;
  lastInboundAt: string | null;
  linkedOperators: number;
  sendsLast7Days: { status: string; count: number; meaning?: string }[];
}

const box = 'rounded-2xl bg-white dark:bg-[#152019] border border-[#E8DFC9] dark:border-[#23352A] p-4 space-y-2';
const small = 'min-h-[40px] px-3 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-60';
const muted = 'text-xs text-[#6B7A72] dark:text-[#8DA195]';

const Row: React.FC<{ ok: boolean; label: string; hint?: string; code?: boolean }> = ({ ok, label, hint, code }) => (
  <div className="flex items-start gap-2 text-sm">
    {ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 text-emerald-600 shrink-0" /> : <Circle className="w-4 h-4 mt-0.5 text-amber-600 shrink-0" />}
    <div>
      <p className={code ? 'font-mono text-xs break-all' : undefined} {...(code ? { 'data-no-translate': true } : {})}>
        {label}
      </p>
      {!ok && hint && <p className={muted}>{hint}</p>}
    </div>
  </div>
);

const STATUS_CLS: Record<string, string> = {
  APPROVED: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  PENDING: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  REJECTED: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
  MISSING: 'bg-[#FAF7F2] text-[#6B7A72] dark:bg-[#101914]'
};

export const WhatsAppCheck: React.FC = () => {
  const { apiFetch } = useApp();
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitNote, setSubmitNote] = useState('');

  const load = useCallback(async () => {
    setError('');
    setBusy(true);
    try {
      const r = await apiFetch('/api/whatsapp/admin/check');
      const d = await r.json().catch(() => ({}));
      if (r.ok) setCheck(d);
      else setError(d.error || 'Could not check WhatsApp.');
    } catch {
      setError('No connection.');
    } finally {
      setBusy(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitTemplates = async () => {
    setBusy(true);
    setSubmitNote('');
    try {
      const r = await apiFetch('/api/whatsapp/admin/templates', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setSubmitNote(d.error || 'Could not submit templates.');
      else {
        const done = (d.results || []).filter((x: any) => x.ok).length;
        const failed = (d.results || []).filter((x: any) => x.ok === false);
        setSubmitNote(
          failed.length
            ? `Sent ${done}. Not accepted: ${failed.map((f: any) => `${f.name} (${f.lang}): ${f.error}`).join('; ')}`
            : `Sent ${done} to Meta for review. Approval usually takes minutes, sometimes a day.`
        );
      }
    } catch {
      setSubmitNote('No connection.');
    } finally {
      setBusy(false);
      void load();
    }
  };

  if (!check) {
    return error ? <p className="text-sm text-red-700">{error}</p> : <Loader2 className="w-5 h-5 animate-spin text-[#6B7A72]" />;
  }
  const c = check.config;
  const missing = (check.templates?.items || []).filter((t) => t.status === 'MISSING').length;
  const allApproved = Boolean(check.templates?.ok && check.templates.items?.every((t) => t.status === 'APPROVED'));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {c.enabled ? 'WhatsApp is ON' : check.simulator ? 'WhatsApp is in preview mode (no real messages)' : 'WhatsApp is OFF'}
        </p>
        <button type="button" disabled={busy} onClick={() => void load()} className={`${small} border border-[#E8DFC9] dark:border-[#23352A] flex items-center gap-1.5`}>
          <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} /> Check again
        </button>
      </div>

      <div className={box}>
        <p className="text-sm font-bold">Server settings</p>
        <Row ok={c.enabled} code label="WHATSAPP_ENABLED=true" hint="Set it last, once everything below is ticked." />
        <Row ok={c.phoneNumberId} code label="WHATSAPP_PHONE_NUMBER_ID" hint="From Meta: WhatsApp > API Setup." />
        <Row ok={c.accessToken} code label="WHATSAPP_ACCESS_TOKEN" hint="A permanent System User token (the 24-hour test token stops working)." />
        <Row ok={c.businessAccountId} code label="WHATSAPP_BUSINESS_ACCOUNT_ID" hint="From Meta: WhatsApp > API Setup. Needed for templates." />
        <Row ok={c.appSecret} code label="WHATSAPP_APP_SECRET" hint="From Meta: App settings > Basic. Without it every webhook is refused." />
        <Row ok={c.verifyToken} code label="WHATSAPP_VERIFY_TOKEN" hint="Any long random text; type the same in Meta's webhook settings." />
        <Row ok={Boolean(c.publicNumber)} code label={`WHATSAPP_PUBLIC_NUMBER${c.publicNumber ? `: ${c.publicNumber}` : ''}`} hint="The TANEXPO WhatsApp number operators message, e.g. +255 7XX XXX XXX." />
        <p className={muted}>
          Webhook address for Meta: <span className="font-mono break-all" data-no-translate>{c.webhookUrl || 'set APP_URL first'}</span> · API {c.graphVersion}
        </p>
      </div>

      <div className={box}>
        <p className="text-sm font-bold">The number at Meta</p>
        {!check.phone && <p className={muted}>Set the phone number ID and access token to check.</p>}
        {check.phone && !check.phone.ok && <p className="text-sm text-red-700">{check.phone.error}</p>}
        {check.phone?.ok && (
          <p className="text-sm" data-no-translate>
            {check.phone.displayNumber} · {check.phone.name || 'no display name yet'} · quality {check.phone.quality || '?'}
            {check.phone.nameStatus ? ` · name ${check.phone.nameStatus}` : ''}
          </p>
        )}
        <Row
          ok={Boolean(check.lastInboundAt)}
          label={check.lastInboundAt ? `Webhook works: last message in ${new Date(check.lastInboundAt).toLocaleString('en-GB')}` : 'No message has reached TANEXPO yet'}
          hint="Send HELP from your own phone to the TANEXPO number. If it never shows here, check the webhook address and the messages subscription in Meta."
        />
        <p className={muted}>
          {check.linkedOperators === 1 ? '1 operator linked' : `${check.linkedOperators} operators linked`}
        </p>
      </div>

      <div className={box}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-bold">Message templates</p>
          {check.templates?.ok && missing > 0 && (
            <button type="button" disabled={busy} onClick={() => void submitTemplates()} className={`${small} bg-[#284435] text-white`}>
              Submit {missing} to Meta
            </button>
          )}
        </div>
        <p className={muted}>
          Used only when an operator has not written to TANEXPO for 24 hours. Replies inside 24 hours need no template.
        </p>
        {!check.templates && <p className={muted}>Set WHATSAPP_BUSINESS_ACCOUNT_ID and the access token to check.</p>}
        {check.templates && !check.templates.ok && <p className="text-sm text-red-700">{check.templates.error}</p>}
        {check.templates?.ok && (
          <div className="space-y-1.5">
            {check.templates.items!.map((t) => (
              <div key={`${t.name}-${t.lang}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-mono text-xs" data-no-translate>
                  {t.name} · {t.lang}
                </span>
                <span className={`px-2 py-0.5 rounded-md text-xs font-bold ${STATUS_CLS[t.status] || STATUS_CLS.PENDING}`} data-no-translate>
                  {t.status}
                  {t.reason ? ` (${t.reason})` : ''}
                </span>
              </div>
            ))}
            {allApproved && <p className="text-xs text-emerald-700">All templates approved.</p>}
          </div>
        )}
        {submitNote && <p className="text-sm">{submitNote}</p>}
      </div>

      <div className={box}>
        <p className="text-sm font-bold">Messages sent in the last 7 days</p>
        {check.sendsLast7Days.length === 0 && <p className={muted}>None yet.</p>}
        {check.sendsLast7Days.map((s) => (
          <div key={s.status} className="text-sm">
            <span className="font-mono text-xs" data-no-translate>
              {s.status}
            </span>{' '}
            <span className="font-bold">{s.count}</span>
            {s.meaning && <p className={muted}>{s.meaning}</p>}
          </div>
        ))}
      </div>
    </div>
  );
};
