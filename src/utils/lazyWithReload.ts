import { lazy, type ComponentType } from 'react';

/*
 * After a new version is deployed, a phone still running the old app asks for code files that no
 * longer exist, and a screen fails with "View failed to load". When that happens we reload the page
 * once, which fetches the new version. A reload is allowed at most once a minute, so a real outage
 * shows the error instead of reloading forever.
 */
const KEY = 'tanexpo.chunkReloadAt';
const RESUME = 'tanexpo.resumeTabs';

/** The open tab is remembered for this browser tab only, so a version reload comes back to it. */
export function rememberTab(kind: 'tourist' | 'provider', tab: string): void {
  try {
    sessionStorage.setItem(`tanexpo.tab.${kind}`, tab);
  } catch {
    /* no storage: the reload opens on Home */
  }
}

/** The tab to open after a version reload (else the fallback). Normal visits always start at Home. */
export function resumedTab<T extends string>(kind: 'tourist' | 'provider', allowed: readonly T[], fallback: T): T {
  try {
    if (sessionStorage.getItem(RESUME) !== '1') return fallback;
    const t = sessionStorage.getItem(`tanexpo.tab.${kind}`) as T | null;
    return t && allowed.includes(t) ? t : fallback;
  } catch {
    return fallback;
  }
}

export function clearResume(): void {
  try {
    sessionStorage.removeItem(RESUME);
  } catch {
    /* ignore */
  }
}

export function isChunkLoadError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '');
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch|ChunkLoadError|MIME type|Unable to preload/i.test(msg);
}

const HARD_KEY = 'tanexpo.chunkHardReloadAt';

function wait(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Makes sure the next page load gets the newest version: asks the service worker to look for a new
 * version and lets a waiting one take over. With `hard`, removes the service worker and its caches
 * instead (used when a reload alone did not help). Never takes longer than about 4 seconds.
 */
async function prepareFreshLoad(hard: boolean): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const work = (async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    if (hard) {
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      if ('caches' in window) {
        const names = await caches.keys();
        await Promise.all(names.filter((n) => /workbox|precache/i.test(n)).map((n) => caches.delete(n)));
      }
      return;
    }
    for (const r of regs) {
      await r.update().catch(() => undefined);
      const w = r.waiting || r.installing;
      if (w) w.postMessage({ type: 'SKIP_WAITING' });
    }
    if (regs.some((r) => r.waiting || r.installing)) await wait(800);
  })().catch(() => undefined);
  await Promise.race([work, wait(4000)]);
}

/**
 * Reloads for a new version. The first time it refreshes the service worker and reloads; if the
 * same problem comes back within a minute it removes the service worker and its caches, then
 * reloads once more. After that the error is shown, so a real outage never loops.
 * Returns true if a reload was started.
 */
export function reloadForNewVersion(): boolean {
  let hard = false;
  try {
    const now = Date.now();
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (now - last < 60_000) {
      const lastHard = Number(sessionStorage.getItem(HARD_KEY) || 0);
      if (now - lastHard < 10 * 60_000) return false;
      sessionStorage.setItem(HARD_KEY, String(now));
      hard = true;
    }
    sessionStorage.setItem(KEY, String(now));
    sessionStorage.setItem(RESUME, '1');
  } catch {
    // No storage: still reload once; the next failure within this page load will show the error.
  }
  void prepareFreshLoad(hard).then(() => window.location.reload());
  return true;
}

/** The "Reload App" button on error screens: fetch the newest version, then reload. */
export function reloadApp(): void {
  void prepareFreshLoad(false).then(() => window.location.reload());
}

export function lazyWithReload<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(() =>
    factory().catch((err) => {
      if (isChunkLoadError(err) && navigator.onLine !== false && reloadForNewVersion()) {
        return new Promise<{ default: T }>(() => {}); // the page is reloading
      }
      throw err;
    })
  );
}
