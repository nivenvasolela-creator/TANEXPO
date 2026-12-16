import { useEffect, useSyncExternalStore, RefObject } from 'react';
import { useRefElement } from './useRefElement';

/** Tiny external stores for chrome state, so scrolling never re-renders the whole app. */
function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    }
  };
}

/* ---------- Bars shrink while scrolling down, come back on scroll up ---------- */

const compactStore = createStore(false);
let lastY = 0;
let ticking = false;

if (typeof window !== 'undefined') {
  window.addEventListener(
    'scroll',
    () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        ticking = false;
        const y = window.scrollY;
        const nearBottom = window.innerHeight + y >= document.documentElement.scrollHeight - 8;
        if (y < 80) compactStore.set(false);
        else if (y > lastY + 6 && !nearBottom) compactStore.set(true);
        else if (y < lastY - 10) compactStore.set(false);
        lastY = y;
      });
    },
    { passive: true }
  );
}

export function useScrollCompact(): boolean {
  return useSyncExternalStore(compactStore.subscribe, compactStore.get, () => false);
}

export function expandBars() {
  compactStore.set(false);
}

/* ---------- Collapsing title: a section's big heading moves into the top bar ---------- */

const titleStore = createStore<string | null>(null);

export function useCompactTitle(): string | null {
  return useSyncExternalStore(titleStore.subscribe, titleStore.get, () => null);
}

const HEADER_HEIGHT = 64;

/**
 * Watches the first big heading (h1/h2) inside `containerRef`. Once it scrolls under the top bar,
 * the top bar shows `title`. Content is lazy-loaded, so it waits for the heading to appear.
 */
export function useCollapsingTitle(containerRef: RefObject<HTMLElement | null>, title: string | null, key: string) {
  const root = useRefElement(containerRef);
  useEffect(() => {
    if (!root || !title || typeof IntersectionObserver === 'undefined') {
      titleStore.set(null);
      return;
    }
    let io: IntersectionObserver | null = null;
    let mo: MutationObserver | null = null;

    const watch = (heading: Element) => {
      io = new IntersectionObserver(
        ([entry]) => {
          const scrolledPast = !entry.isIntersecting && entry.boundingClientRect.top < HEADER_HEIGHT;
          titleStore.set(scrolledPast ? title : null);
        },
        { rootMargin: `-${HEADER_HEIGHT}px 0px 0px 0px` }
      );
      io.observe(heading);
    };

    const find = () => root.querySelector('h1, h2');
    const first = find();
    if (first) watch(first);
    else {
      mo = new MutationObserver(() => {
        const h = find();
        if (h) {
          mo?.disconnect();
          mo = null;
          watch(h);
        }
      });
      mo.observe(root, { childList: true, subtree: true });
    }

    return () => {
      io?.disconnect();
      mo?.disconnect();
      titleStore.set(null);
    };
  }, [root, title, key]);
}

/** Opens the tourist search sheet from anywhere (Home's search bar, shortcuts). */
export const OPEN_SEARCH_EVENT = 'tanexpo:open-search';
export function openSearch() {
  window.dispatchEvent(new Event(OPEN_SEARCH_EVENT));
}

/** Opens the "Discover Tanzania" guide (optionally on one place) from anywhere. */
export const OPEN_DISCOVER_EVENT = 'tanexpo:open-discover';
export function openDiscover(placeId?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_DISCOVER_EVENT, { detail: placeId || null }));
}
