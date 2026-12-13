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

/** Reloads once for a new version. Returns true if a reload was started. */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
    sessionStorage.setItem(RESUME, '1');
  } catch {
    // No storage: still reload once; the next failure within this page load will show the error.
  }
  window.location.reload();
  return true;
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
