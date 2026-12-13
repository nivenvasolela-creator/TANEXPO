/**
 * The signed-in person's own data (requests, bookings, payments, saved operators) kept on the
 * phone, so the app opens with it even without a connection. One copy, tagged with the user id;
 * it is wiped on sign-out, account deletion, or when someone else signs in.
 */
import type { Lead, Booking, Transaction } from '../types';

const KEY = 'tanexpo.private.v1';

export interface PrivateSnapshot {
  userId: string;
  leads: Lead[];
  bookings: Booking[];
  transactions: Transaction[];
  savedProviderIds: number[];
  savedAt: number;
}

export function loadPrivate(userId: string | null | undefined): PrivateSnapshot | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw) as PrivateSnapshot;
    if (snap?.userId !== userId) return null;
    return {
      userId,
      leads: Array.isArray(snap.leads) ? snap.leads : [],
      bookings: Array.isArray(snap.bookings) ? snap.bookings : [],
      transactions: Array.isArray(snap.transactions) ? snap.transactions : [],
      savedProviderIds: Array.isArray(snap.savedProviderIds) ? snap.savedProviderIds : [],
      savedAt: Number(snap.savedAt) || 0
    };
  } catch {
    return null;
  }
}

export function savePrivate(snap: Omit<PrivateSnapshot, 'savedAt'>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...snap, savedAt: Date.now() }));
  } catch {
    // Storage full: try once without the chat history, which is the bulky part.
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({ ...snap, leads: snap.leads.map((l) => ({ ...l, messages: (l.messages || []).slice(-5) })), savedAt: Date.now() })
      );
    } catch {
      // Give up quietly: the app still works online.
    }
  }
}

export function clearPrivate(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
