// When a sent quote goes quiet: which follow-up is due. Shared by the server (which decides)
// and the operator's screen (so it only asks for the message when one is due).

export const FOLLOW_UP_DAYS = [2, 5, 10] as const;
export type FollowUpStep = (typeof FOLLOW_UP_DAYS)[number];

export interface FollowUpRecord {
  /** Which quote these belong to: a new quote starts the sequence again. */
  quoteSentAt: string;
  lastStep?: number;
  lastSentAt?: string;
  stopped?: boolean;
}

export interface DueFollowUp {
  step: FollowUpStep;
  /** The quote's date has passed: offer a new one, not the old pay link. */
  expired: boolean;
}

const DAY_MS = 86_400_000;
/** After this long the quote is history; no more reminders. */
const GIVE_UP_DAYS = 30;
const MIN_GAP_MS = 2 * DAY_MS;

export function dueFollowUp(
  lead: {
    status?: string;
    quote?: { total?: number; sentAt?: string; validUntil?: string } | null;
    followUp?: FollowUpRecord | null;
    lastTouristMessageAt?: string;
  },
  now: number = Date.now()
): DueFollowUp | null {
  const q = lead.quote;
  if (!q || !(Number(q.total) > 0) || lead.status === 'Booked' || lead.status === 'Lost') return null;
  const sent = Date.parse(String(q.sentAt || ''));
  if (!sent) return null;
  // The traveler wrote after the quote: that needs a real answer, not a reminder.
  if (Date.parse(String(lead.lastTouristMessageAt || '')) > sent) return null;

  const done = lead.followUp && lead.followUp.quoteSentAt === q.sentAt ? lead.followUp : null;
  if (done?.stopped) return null;

  const days = Math.floor((now - sent) / DAY_MS);
  if (days > GIVE_UP_DAYS) return null;
  // A missed step is skipped: only the latest one that has come due.
  const step = [...FOLLOW_UP_DAYS].reverse().find((d) => d <= days);
  if (!step || step <= (done?.lastStep || 0)) return null;
  if (done?.lastSentAt && now - Date.parse(done.lastSentAt) < MIN_GAP_MS) return null;

  const todayDar = new Date(now + 3 * 3_600_000).toISOString().slice(0, 10);
  return { step, expired: typeof q.validUntil === 'string' && q.validUntil < todayDar };
}
