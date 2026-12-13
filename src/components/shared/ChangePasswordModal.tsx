import React, { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useModalAccessibility } from '../../hooks/useModalAccessibility';

/**
 * Change password: the current one is required, and every other phone or computer signed in to
 * this account is signed out (this one stays signed in).
 */
export const ChangePasswordModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { apiFetch } = useApp();
  const ref = useModalAccessibility(open, onClose);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  if (!open) return null;

  const close = () => {
    setCurrent('');
    setNext('');
    setError('');
    setDone(false);
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (next.length < 8) {
      setError('The new password must be at least 8 characters');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch(
        '/api/auth/password',
        { method: 'PUT', body: JSON.stringify({ currentPassword: current, newPassword: next }) },
        { redirectOn401: false }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || 'Could not change the password');
      else setDone(true);
    } catch {
      setError('No connection. Try again when you are online.');
    } finally {
      setBusy(false);
    }
  };

  const field =
    'w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-[#DED5C6] dark:border-[#2A3E31] bg-white dark:bg-[#101914] text-[#1F2A24] dark:text-[#EDF3EF]';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Change password"
    >
      <div
        ref={ref}
        tabIndex={-1}
        className="bg-white dark:bg-[#152019] rounded-t-3xl sm:rounded-3xl max-w-md w-full p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 border border-[#E8DFC9] dark:border-[#23352A] shadow-2xl space-y-4 focus:outline-hidden"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-serif text-lg font-bold text-[#1F2A24] dark:text-[#EDF3EF] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#D97843]" />
            Change password
          </h3>
          <button
            type="button"
            onClick={close}
            className="min-h-[40px] min-w-[40px] rounded-full hover:bg-zinc-100 dark:hover:bg-[#1A2820] text-zinc-500 flex items-center justify-center cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {done ? (
          <>
            <p className="text-sm text-[#284435] dark:text-[#A7D7B9]">
              Password changed. Other phones and computers signed in to this account have been signed out.
            </p>
            <div className="flex justify-end">
              <button type="button" onClick={close} className="min-h-[44px] px-4 py-2 rounded-xl bg-[#284435] text-white text-sm font-semibold cursor-pointer">
                Done
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-xs text-[#4D5E55] dark:text-[#A7B9B0]">Other phones and computers signed in to this account will be signed out.</p>
            {error && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}
            <input
              type={show ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              placeholder="Current password"
              aria-label="Current password"
              className={field}
            />
            <input
              type={show ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              placeholder="New password (8 or more characters)"
              aria-label="New password"
              className={field}
            />
            <label className="flex items-center gap-2 text-xs text-[#4D5E55] dark:text-[#A7B9B0]">
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
              Show passwords
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={close}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-[#DED5C6] dark:border-[#2A3E31] text-sm font-semibold text-[#4D5E55] dark:text-[#A7B9B0] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#284435] hover:bg-[#1F3629] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
              >
                {busy ? 'Saving...' : 'Change password'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
