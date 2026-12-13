/**
 * Sends errors seen on this phone to the server's error list (admin Money desk > Errors), at most
 * 5 per visit. Only the message, a short stack and the page path are sent (no form data).
 */
let sent = 0;
const seen = new Set<string>();

export function reportError(message: unknown, stack?: unknown): void {
  try {
    const msg = String((message as any)?.message ?? message ?? '').slice(0, 300);
    if (!msg || sent >= 5 || seen.has(msg)) return;
    // Noise from browser extensions and cancelled loads, not our code.
    if (/ResizeObserver loop|Script error\.?$|chrome-extension:|moz-extension:/i.test(msg)) return;
    seen.add(msg);
    sent += 1;
    void fetch('/api/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msg, stack: String(stack ?? (message as any)?.stack ?? '').slice(0, 2000), url: location.pathname }),
      keepalive: true
    }).catch(() => {});
  } catch {
    /* never throw from the error reporter */
  }
}

export function installErrorReporting(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', (e) => reportError(e.error || e.message, e.error?.stack));
  window.addEventListener('unhandledrejection', (e) => reportError(e.reason, e.reason?.stack));
}
