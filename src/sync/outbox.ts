/**
 * Offline outbox: writes made without a connection (or that hit a network error) are kept on the
 * phone and sent, in order, when the connection is back. Every write carries an Idempotency-Key
 * that stays the same on every retry, so a request whose answer was lost is never applied twice
 * (the server replays the first answer).
 *
 *  - 2xx: done, removed.
 *  - 4xx (the server refused it, e.g. the quote expired): moved to "could not send" and shown to
 *    the person, never silently dropped.
 *  - network error, 5xx, 408, 429, 409 "still working": kept, retried with a growing pause.
 *  - 401: kept for that person; sent once they sign in again.
 *
 * Items belong to the user who made them and are only sent with that user's sign-in.
 */

export interface OutboxItem {
  id: string;
  userId: string;
  method: 'POST' | 'PUT' | 'DELETE';
  url: string;
  body?: string;
  /** Short words for the person, e.g. "Message to Serengeti Safaris". */
  label: string;
  createdAt: number;
  attempts: number;
  serverErrors: number;
  nextAt: number;
}

export interface FailedItem {
  id: string;
  userId: string;
  label: string;
  error: string;
  at: number;
}

const QUEUE_KEY = 'tanexpo.outbox.v1';
const FAILED_KEY = 'tanexpo.outbox.failed.v1';
/** Server errors (not network errors) before giving up on an item and showing it as failed. */
const MAX_SERVER_ERRORS = 8;

let queue: OutboxItem[] = read<OutboxItem[]>(QUEUE_KEY, []);
let failed: FailedItem[] = read<FailedItem[]>(FAILED_KEY, []);
const listeners = new Set<() => void>();

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? JSON.parse(raw) : fallback;
    return Array.isArray(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function persist(): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    localStorage.setItem(FAILED_KEY, JSON.stringify(failed.slice(-30)));
  } catch {
    // Storage full or blocked: the queue still lives in memory for this visit.
  }
  listeners.forEach((fn) => fn());
}

// Another tab of the app changed the outbox: pick it up.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === QUEUE_KEY || e.key === FAILED_KEY) {
      queue = read(QUEUE_KEY, []);
      failed = read(FAILED_KEY, []);
      listeners.forEach((fn) => fn());
    }
  });
}

export function newIdempotencyKey(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return `tx-${crypto.randomUUID()}`;
  } catch {
    // not a secure context
  }
  return `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
}

export function onOutboxChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function pendingFor(userId: string | null | undefined): OutboxItem[] {
  return userId ? queue.filter((i) => i.userId === userId) : [];
}

export function failedFor(userId: string | null | undefined): FailedItem[] {
  return userId ? failed.filter((i) => i.userId === userId) : [];
}

export function enqueue(item: Omit<OutboxItem, 'createdAt' | 'attempts' | 'serverErrors' | 'nextAt'>): void {
  if (queue.some((q) => q.id === item.id)) return;
  queue.push({ ...item, createdAt: Date.now(), attempts: 0, serverErrors: 0, nextAt: 0 });
  persist();
}

export function reportFailed(userId: string, label: string, error: string): void {
  failed.push({ id: newIdempotencyKey(), userId, label, error, at: Date.now() });
  persist();
}

export function dismissFailed(userId: string): void {
  failed = failed.filter((f) => f.userId !== userId);
  persist();
}

/** Status codes worth trying again later (the request may not have been applied). */
export function isRetryable(status: number, body?: any): boolean {
  return status >= 500 || status === 408 || status === 429 || (status === 409 && Boolean(body?.inProgress));
}

let flushing: Promise<number> | null = null;

/**
 * Sends this user's waiting writes in order. Stops at the first one that cannot go yet, so a
 * later write never overtakes an earlier one. Returns how many were delivered.
 */
export function flushOutbox(
  userId: string,
  send: (item: OutboxItem) => Promise<Response>
): Promise<number> {
  if (flushing) return flushing;
  const run = (async () => {
    // Let the assignment below happen first: a run that ends without awaiting anything must not
    // leave a finished promise behind as "still flushing".
    await Promise.resolve();
    let delivered = 0;
    try {
      for (;;) {
        const item = queue.find((i) => i.userId === userId);
        if (!item) break;
        if (item.nextAt > Date.now()) break;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
        item.attempts++;
        let res: Response;
        try {
          res = await send(item);
        } catch {
          // No connection: wait, try again later (does not count against the item).
          item.nextAt = Date.now() + backoff(item.attempts);
          persist();
          break;
        }
        if (res.ok) {
          queue = queue.filter((i) => i.id !== item.id);
          delivered++;
          persist();
          continue;
        }
        const body = await res.json().catch(() => ({}));
        if (res.status === 401) {
          // Signed out on the server: keep it for when this person signs in again.
          item.nextAt = Date.now() + 60_000;
          persist();
          break;
        }
        if (isRetryable(res.status, body)) {
          item.serverErrors++;
          if (item.serverErrors < MAX_SERVER_ERRORS) {
            item.nextAt = Date.now() + backoff(item.attempts);
            persist();
            break;
          }
        }
        // Refused (or failing for a long time): tell the person, move on to the next one.
        queue = queue.filter((i) => i.id !== item.id);
        failed.push({
          id: item.id,
          userId: item.userId,
          label: item.label,
          error: (typeof body?.error === 'string' && body.error) || `Could not be sent (error ${res.status}).`,
          at: Date.now()
        });
        persist();
      }
    } finally {
      if (flushing === run) flushing = null;
    }
    return delivered;
  })();
  flushing = run;
  return run;
}

/** Time until the next try: 2 s, 4 s, 8 s ... capped at 2 minutes. */
function backoff(attempts: number): number {
  return Math.min(120_000, 1000 * 2 ** Math.min(attempts, 7));
}

/** Retry now (the connection just came back): clears the waiting times. */
export function wakeOutbox(): void {
  let changed = false;
  for (const i of queue) {
    if (i.nextAt) {
      i.nextAt = 0;
      changed = true;
    }
  }
  if (changed) persist();
}

/** Forget one person's waiting writes (account deleted). */
export function clearOutbox(userId: string): void {
  queue = queue.filter((i) => i.userId !== userId);
  failed = failed.filter((i) => i.userId !== userId);
  persist();
}
