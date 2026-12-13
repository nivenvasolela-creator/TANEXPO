import React, { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useApp } from '../../context/AppContext';

/**
 * Turn two-step login on or off. Uses any authenticator app (Google Authenticator, Microsoft
 * Authenticator, Authy). On a phone, "Open in authenticator app" adds the account in one tap;
 * on a computer, type the key into the app.
 */
export const TwoFactorCard: React.FC = () => {
  const { apiFetch } = useApp();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [step, setStep] = useState<'idle' | 'password' | 'confirm' | 'disable'>('idle');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [secret, setSecret] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch('/api/auth/2fa', {}, { redirectOn401: false })
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((d) => setEnabled(!!d.enabled))
      .catch(() => setEnabled(false));
  }, [apiFetch]);

  const call = async (path: string, body: unknown) => {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) }, { redirectOn401: false });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || 'That did not work.');
        return null;
      }
      return d;
    } catch {
      setError('No connection. Check your internet and try again.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    const d = await call('/api/auth/2fa/setup', { password });
    if (!d) return;
    setPassword('');
    setSecret(d.secret);
    setLink(d.otpauthUrl);
    setStep('confirm');
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const d = await call('/api/auth/2fa/enable', { code: code.trim() });
    if (!d) return;
    setCode('');
    setSecret('');
    setEnabled(true);
    setStep('idle');
  };

  const disable = async (e: React.FormEvent) => {
    e.preventDefault();
    const d = await call('/api/auth/2fa/disable', { password, code: code.trim() });
    if (!d) return;
    setPassword('');
    setCode('');
    setEnabled(false);
    setStep('idle');
  };

  if (enabled === null) return null;
  const input = 'w-full min-h-[44px] rounded-xl border border-[#E8DFC9] dark:border-[#23352A] bg-[#FAF7F2] dark:bg-[#101914] px-3 text-base';
  const btn = 'min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-60';

  return (
    <section className="bg-white dark:bg-[#152019] rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] p-5 space-y-3">
      <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF] flex items-center gap-2">
        {enabled ? <ShieldCheck className="w-5 h-5 text-emerald-600" /> : <KeyRound className="w-5 h-5 text-[#D97843]" />}
        Two-step login
      </h3>
      <p className="text-sm text-[#5E6B63] dark:text-[#9FB2A6]">
        {enabled
          ? 'On. Signing in and changing your payout account need a code from your authenticator app.'
          : 'Protect your money: after your password, TANEXPO also asks for a 6-digit code from an authenticator app on your phone.'}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}

      {!enabled && step === 'idle' && (
        <button type="button" onClick={() => setStep('password')} className={`${btn} bg-[#284435] text-white`}>
          Turn on
        </button>
      )}

      {!enabled && step === 'password' && (
        <form onSubmit={start} className="space-y-2">
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" className={input} aria-label="Your password" />
          <button type="submit" disabled={busy} className={`${btn} bg-[#284435] text-white`}>
            Continue
          </button>
        </form>
      )}

      {!enabled && step === 'confirm' && (
        <form onSubmit={confirm} className="space-y-3">
          <ol className="list-decimal pl-5 text-sm space-y-1 text-[#4D5E55] dark:text-[#A7B9B0]">
            <li>Install Google Authenticator or Microsoft Authenticator.</li>
            <li>Add TANEXPO with the button below, or type this key into the app.</li>
            <li>Enter the 6-digit code the app shows.</li>
          </ol>
          <a href={link} className={`${btn} inline-flex items-center border border-[#E8DFC9] dark:border-[#23352A]`}>
            Open in authenticator app
          </a>
          <p className="font-mono text-sm break-all bg-[#FAF7F2] dark:bg-[#101914] rounded-xl p-3 select-all" data-no-translate>
            {secret.replace(/(.{4})/g, '$1 ').trim()}
          </p>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="123456"
            className={`${input} tracking-widest`}
            aria-label="6-digit code"
          />
          <button type="submit" disabled={busy} className={`${btn} bg-[#284435] text-white`}>
            Turn on two-step login
          </button>
        </form>
      )}

      {enabled && step === 'idle' && (
        <button type="button" onClick={() => setStep('disable')} className={`${btn} border border-[#E8DFC9] dark:border-[#23352A]`}>
          Turn off
        </button>
      )}

      {enabled && step === 'disable' && (
        <form onSubmit={disable} className="space-y-2">
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" className={input} aria-label="Your password" />
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="6-digit code"
            className={input}
            aria-label="6-digit code"
          />
          <button type="submit" disabled={busy} className={`${btn} bg-red-700 text-white`}>
            Turn off two-step login
          </button>
        </form>
      )}
    </section>
  );
};
