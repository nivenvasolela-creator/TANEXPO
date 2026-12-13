# Offline saving and real-time sync

How TANEXPO keeps working on a bad connection, never loses what someone typed, and keeps the
traveler and operator screens in step within about a second.

## What people see

- **Offline:** a dark pill under the top bar: "You're offline. Changes are saved and will send
  when you're back", with how many changes are waiting. The app still opens (service worker),
  with operators, packages and photos already seen, plus the person's own requests, bookings,
  payments and saved operators.
- **Things that work offline:** quote requests ("Saved on your phone", shown in My Requests as
  "Waiting to send"), chat messages ("Waiting to send" on the bubble), lead status changes,
  sending a quote, saving/removing an operator, profile and business page edits, replying to a
  review, deleting a package.
- **Things that need a connection** (they say so instead of pretending): paying, booking,
  cancelling, writing a review, creating or editing a package with photos.
- **Back online:** the waiting changes go out by themselves, in the order they were made
  ("Sending N saved changes…", then "Back online. Everything is up to date.").
- **If the server refuses one** (e.g. the request was closed meanwhile): an amber pill
  "1 change could not be sent · See why" lists it with the server's reason. Nothing is dropped
  silently.
- **Real time:** a traveler's request appears on the operator's dashboard, and the operator's
  reply in the traveler's chat, in under a second (measured 0.8 s locally), with no refresh.
  Package, price, operator and review changes reach every open phone, guests included.

## How it works

| Piece | Where |
| --- | --- |
| Outbox (waiting writes, in order, per user) | `src/sync/outbox.ts`, localStorage `tanexpo.outbox.v1` |
| Phone copy of the person's own data | `src/sync/privateCache.ts`, localStorage `tanexpo.private.v1` (wiped on sign-out) |
| Sending, queuing, live connection | `src/context/AppContext.tsx` (`sendOrQueue`, `flushNow`, live-updates effect) |
| Status pill | `src/components/shared/SyncStatusPill.tsx` |
| Change log triggers + tables | `server/realtimeSchema.ts` |
| Live stream, passes, idempotency | `server/realtime.ts` |
| Tests | `scripts/realtime-test.mjs` (31 checks, in `npm test`) |

1. **Never twice.** Every write from the outbox carries an `Idempotency-Key` that stays the same
   on every retry. The server stores the first answer per user and key (`idempotency_keys`, kept
   48 h) and replays it, so a request whose answer was lost on the network is not applied again.
   Server errors (5xx/429/408) are not remembered, so a later retry can still succeed. A copy
   that arrives while the first is still running gets 409 "still working" and is retried.
   Payments (`/api/payments`) keep their own stricter idempotency; sign-in is never replayed.
2. **In order.** A new change goes behind any that are still waiting. The outbox stops at the
   first item that cannot go yet, so a later change never overtakes an earlier one. While
   changes are waiting, the phone keeps showing its own version of requests and saved operators.
3. **Who hears what.** A Postgres trigger on leads, bookings, transactions, listings, providers,
   reviews and saved operators writes one row per change to `change_log` (kind, operator id,
   traveler id; no content). Because it is a trigger, changes made by the WhatsApp bot, the
   scheduler, payment callbacks or a second server instance are seen too. The server reads new
   rows about once a second, only while someone is connected, and sends each phone the KINDS
   that concern it over Server-Sent Events (`GET /api/events`): the operator and staff of that
   business, the traveler on it, and admins; catalog kinds go to everyone. The phone then reloads
   through the normal permission-checked API. Events never carry data.
4. **Passes.** EventSource cannot send an Authorization header, so a signed-in phone first gets
   a pass (`POST /api/events/ticket`, stored hashed, 12 h, tied to the sign-in session). Signing
   out or closing the account ends the stream within one heartbeat (25 s). Max 6 streams per
   person (or IP for guests), 2,000 per server (`REALTIME_MAX_CONNECTIONS`).
5. **Battery and data.** The stream closes when the app goes to the background and reconnects
   (and catches up once) when it comes back. With the stream on, the old 30 s refresh runs only
   every 2 minutes as a safety net.

## Limits worth knowing

- localStorage holds about 5 MB; if the phone copy does not fit, older chat messages are trimmed
  from it (the server keeps everything).
- Changes waiting on a phone belong to the person who made them; they stay on that phone after
  sign-out and go out the next time that person signs in there.
- With several server instances each one polls `change_log` (one cheap query per second while
  someone is connected). Rows older than 1 hour are deleted.
- Some hosting proxies cut idle connections; the 25 s heartbeat keeps the stream open, and the
  browser reconnects by itself after 3 s if it drops.
