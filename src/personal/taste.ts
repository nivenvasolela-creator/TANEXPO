import { useSyncExternalStore } from 'react';

/**
 * The quiet "knows you" layer for travelers. It learns from what someone does in the app
 * (activities they open, places, operators, saves, requests, travel months) and uses it to put
 * the most relevant things first. No pop-ups, no streaks, no notifications.
 *
 * - Lives on the phone (localStorage). Guests' activity never leaves the device.
 * - When a traveler is signed in, a compact summary (scores only, no history) syncs to their
 *   account so it follows them to another phone.
 * - Older interests fade (half-life 30 days), so it follows how someone changes.
 * - One switch turns it off; one button wipes it (Preferences).
 */

export type TasteKind = 'cats' | 'places' | 'providers' | 'months';

export interface Taste {
  v: 1;
  cats: Record<string, number>;
  places: Record<string, number>;
  providers: Record<string, number>;
  months: Record<string, number>;
  group?: number;
  updatedAt: string;
}

const KEY = 'tanexpo.taste.v1';
const OFF_KEY = 'tanexpo.personal.off';
const HALF_LIFE_DAYS = 30;
const MAX_KEYS = 60;

/** How much each kind of action says about someone. */
export const SIGNAL = {
  view: 1,
  category: 1.5,
  search: 1,
  save: 3,
  request: 5,
  book: 8
} as const;

const empty = (): Taste => ({ v: 1, cats: {}, places: {}, providers: {}, months: {}, updatedAt: new Date().toISOString() });

function read(): Taste {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty();
    const t = JSON.parse(raw);
    if (t?.v !== 1) return empty();
    return { ...empty(), ...t };
  } catch {
    return empty();
  }
}

let state: Taste = typeof window === 'undefined' ? empty() : read();
let off = typeof window === 'undefined' ? false : (() => { try { return localStorage.getItem(OFF_KEY) === '1'; } catch { return false; } })();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or blocked: keep it in memory */
  }
}

/** Fade everything by the time since the last update. */
function decayed(t: Taste, now = Date.now()): Taste {
  const days = (now - Date.parse(t.updatedAt)) / 86_400_000;
  if (!(days > 0.01)) return t;
  const f = Math.pow(0.5, days / HALF_LIFE_DAYS);
  const fade = (m: Record<string, number>) => {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(m)) if (v * f >= 0.05) out[k] = Math.round(v * f * 100) / 100;
    return out;
  };
  return { ...t, cats: fade(t.cats), places: fade(t.places), providers: fade(t.providers), months: fade(t.months), updatedAt: new Date(now).toISOString() };
}

function trim(m: Record<string, number>): Record<string, number> {
  const entries = Object.entries(m);
  if (entries.length <= MAX_KEYS) return m;
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_KEYS));
}

export function track(kind: TasteKind, id: string | number | undefined | null, weight: number = SIGNAL.view): void {
  if (off || id === undefined || id === null || id === '' || id === 'all') return;
  const key = String(id).toLowerCase().slice(0, 40);
  if (!/^[a-z0-9-]+$/.test(key)) return;
  const t = decayed(state);
  t[kind] = trim({ ...t[kind], [key]: Math.min(1000, (t[kind][key] || 0) + weight) });
  state = t;
  save();
  emit();
}

/** A travel date the person asked about: remember the month (1-12). */
export function trackMonth(date: string | undefined, weight: number = SIGNAL.request): void {
  const m = /^\d{4}-(\d{2})-\d{2}$/.exec(String(date || ''))?.[1];
  if (m) track('months', String(Number(m)), weight);
}

export function rememberGroup(n: number): void {
  if (off || !(n >= 1 && n <= 100)) return;
  state = { ...state, group: Math.floor(n) };
  save();
  emit();
}

export function getTaste(): Taste {
  return state;
}

export function isPersonalOff(): boolean {
  return off;
}

export function setPersonalOff(value: boolean): void {
  off = value;
  try {
    if (value) localStorage.setItem(OFF_KEY, '1');
    else localStorage.removeItem(OFF_KEY);
  } catch {
    /* ignore */
  }
  if (value) clearTaste();
  emit();
}

export function clearTaste(): void {
  state = empty();
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  emit();
}

/** Merge what the account knows (another phone) with this phone: keep the stronger signal. */
export function mergeTaste(remote: Partial<Taste> | null | undefined): void {
  if (off || !remote || typeof remote !== 'object') return;
  const t = decayed(state);
  const r = remote.updatedAt ? decayed({ ...empty(), ...remote } as Taste) : ({ ...empty(), ...remote } as Taste);
  for (const k of ['cats', 'places', 'providers', 'months'] as TasteKind[]) {
    const merged = { ...t[k] };
    for (const [key, v] of Object.entries(r[k] || {})) if (Number(v) > (merged[key] || 0)) merged[key] = Number(v);
    t[k] = trim(merged);
  }
  if (!t.group && r.group) t.group = r.group;
  state = t;
  save();
  emit();
}

/** How much someone has used the app: below ~3 there is nothing to personalise yet. */
export function signalStrength(t: Taste = state): number {
  const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
  return sum(t.cats) + sum(t.places) + sum(t.providers);
}

export function topKeys(m: Record<string, number>, n = 3): string[] {
  return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Re-render when the taste changes. Returns the current taste (decay applied on read). */
export function useTaste(): { taste: Taste; off: boolean; strength: number } {
  useSyncExternalStore(subscribe, () => version, () => 0);
  return { taste: state, off, strength: off ? 0 : signalStrength(state) };
}

export function onTasteChange(l: () => void): () => void {
  return subscribe(l);
}
