// Real-time sync + safe retries: live events reach the right people (and only them), passes end
// with the session, and a write sent twice with the same Idempotency-Key happens once.
// Runs against a plain production server (BASE_URL, default port 3130).

const B = process.env.BASE_URL || 'http://localhost:3130/api';
let fails = 0;
let n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const call = async (method, path, body, token, headers = {}) => {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = {};
  try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, body: json, text, headers: r.headers };
};
const ts = Date.now();
const reg = async (role, extra = {}) => (await call('POST', '/auth/register', { name: role === 'tourist' ? 'Rafiki Traveler' : 'Live Op', email: `rt${role}${ts}${Math.floor(Math.random() * 1e6)}@ex.com`, password: 'Passw0rd#2026x', role, ...extra })).body;
const dateIn = (days) => new Date(Date.now() + days * 86_400_000 + 3 * 3600_000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A minimal Server-Sent Events reader: collects every event until closed. */
function listen(query = '') {
  const ctl = new AbortController();
  const events = [];
  const state = { status: 0, closed: false };
  const ready = (async () => {
    try {
      const res = await fetch(B + '/events' + query, { signal: ctl.signal, headers: { accept: 'text/event-stream' } });
      state.status = res.status;
      state.type = res.headers.get('content-type') || '';
      if (res.status !== 200) { state.closed = true; return; }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.+)$/m.exec(block)?.[1];
          if (ev) events.push({ event: ev, data: data ? JSON.parse(data) : null });
        }
      }
    } catch {
      // aborted
    }
    state.closed = true;
  })();
  return {
    events,
    state,
    ready,
    close: () => ctl.abort(),
    kinds: () => new Set(events.filter((e) => e.event === 'change').flatMap((e) => e.data.kinds)),
    clear: () => { events.length = 0; }
  };
}
async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await sleep(100);
  }
  return fn();
}
const ticket = async (tok) => (await call('POST', '/events/ticket', null, tok)).body.ticket;

const op = await reg('provider', { providerProfile: { businessName: 'Live Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const op2 = await reg('provider', { providerProfile: { businessName: 'Other Live Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const tour = await reg('tourist');
const tour2 = await reg('tourist');
const listing = (await call('POST', '/listings', { title: 'Ngorongoro Day Trip', priceTZS: 300000, unit: 'per person', duration: '1 day', category: 'safari', description: 'Crater', inclusions: [], active: true }, op.token)).body.listing;

// ---------------- Passes ----------------
ok((await call('POST', '/events/ticket')).status === 401, 'a live pass needs a signed-in user');
const opTicket = await ticket(op.token);
ok(typeof opTicket === 'string' && opTicket.length >= 30, 'signed-in users get a live pass');
const bad = listen('?ticket=notARealTicketAtAll1234567890');
await bad.ready;
ok(bad.state.status === 401, 'an unknown pass is refused (401)');

// ---------------- Who hears what ----------------
const sOp = listen('?ticket=' + opTicket);
const sOp2 = listen('?ticket=' + (await ticket(op2.token)));
const tourTicket = await ticket(tour.token);
const sTour = listen('?ticket=' + tourTicket);
const sTour2 = listen('?ticket=' + (await ticket(tour2.token)));
const sGuest = listen('');
ok(await waitFor(() => [sOp, sOp2, sTour, sTour2, sGuest].every((s) => s.events.some((e) => e.event === 'ready'))), 'every phone gets a "ready" event');
ok(sOp.state.type.startsWith('text/event-stream'), 'stream is text/event-stream');
ok(sOp.events.find((e) => e.event === 'ready')?.data.signedIn === true && sGuest.events.find((e) => e.event === 'ready')?.data.signedIn === false, 'the stream knows who is signed in');

const lead = (await call('POST', '/leads', { listingId: listing.id, touristName: 'Rafiki Traveler', touristContact: '+255754000444', date: dateIn(30), groupSize: 2 }, tour.token)).body.lead;
ok(Boolean(lead?.id), 'traveler sends a quote request');
ok(await waitFor(() => sOp.kinds().has('leads')), 'the operator hears about the new request within seconds');
ok(await waitFor(() => sTour.kinds().has('leads')), 'the traveler hears about it too (other phones of theirs)');
await sleep(1500);
ok(!sOp2.kinds().has('leads'), "another operator hears nothing about it");
ok(!sTour2.kinds().has('leads'), 'another traveler hears nothing about it');
ok(!sGuest.kinds().has('leads'), 'guests hear nothing about private requests');
ok(!JSON.stringify(sOp.events).includes('+255754000444') && !JSON.stringify(sOp.events).includes('Rafiki'), 'events carry no personal data');

[sOp, sOp2, sTour, sTour2, sGuest].forEach((s) => s.clear());
await call('PUT', `/leads/${lead.id}`, { newMessage: 'Habari! Yes, we have space.' }, op.token);
ok(await waitFor(() => sTour.kinds().has('leads')), "the traveler hears about the operator's reply right away");

[sOp, sOp2, sTour, sTour2, sGuest].forEach((s) => s.clear());
await call('POST', '/listings', { ...listing, priceTZS: 320000 }, op.token);
ok(await waitFor(() => sGuest.kinds().has('listings') && sTour2.kinds().has('listings')), 'a package change reaches everyone, guests included');

// ---------------- Idempotency ----------------
const key = 'test-key-' + ts;
const msg = { newMessage: 'Sent once, even if retried' };
const a = await call('PUT', `/leads/${lead.id}`, msg, tour.token, { 'Idempotency-Key': key });
const b = await call('PUT', `/leads/${lead.id}`, msg, tour.token, { 'Idempotency-Key': key });
ok(a.status === 200 && b.status === 200, 'same write twice: both answered 200');
ok(b.headers.get('idempotent-replayed') === 'true', 'the second answer is a replay');
let full = (await call('GET', `/leads/${lead.id}`, null, tour.token)).body.lead;
ok(full.messages.filter((m) => m.text === msg.newMessage).length === 1, 'the message was stored once, not twice');

const key2 = 'quote-req-' + ts;
const body = { listingId: listing.id, touristName: 'Rafiki Traveler', touristContact: '+255754000444', date: dateIn(45), groupSize: 3 };
const q1 = await call('POST', '/leads', body, tour.token, { 'Idempotency-Key': key2 });
const q2 = await call('POST', '/leads', body, tour.token, { 'Idempotency-Key': key2 });
ok(q1.status === q2.status && q1.body.lead?.id === q2.body.lead?.id, 'a quote request replayed from the outbox creates one request');
const mine = (await call('GET', '/leads', null, tour.token)).body.leads;
ok(mine.filter((l) => l.date === body.date).length === 1, 'only one request exists for that trip');

const otherUse = await call('PUT', `/leads/${lead.id}`, msg, tour.token, { 'Idempotency-Key': key2 });
ok(otherUse.status === 422, 'reusing a key for a different request is refused');
const sameKeyOtherUser = await call('PUT', `/leads/${lead.id}`, { newMessage: 'From the operator' }, op.token, { 'Idempotency-Key': key });
ok(sameKeyOtherUser.status === 200 && sameKeyOtherUser.headers.get('idempotent-replayed') !== 'true', 'keys are per user (no cross-user replays)');
ok((await call('PUT', `/leads/${lead.id}`, msg, tour.token, { 'Idempotency-Key': 'x' })).status === 400, 'malformed keys are refused');

const k403 = 'forbidden-' + ts;
const f1 = await call('PUT', `/leads/${lead.id}`, { newMessage: 'nope' }, tour2.token, { 'Idempotency-Key': k403 });
const f2 = await call('PUT', `/leads/${lead.id}`, { newMessage: 'nope' }, tour2.token, { 'Idempotency-Key': k403 });
ok(f1.status === 403 && f2.status === 403, 'a refused write stays refused on replay');

// Two copies at the same moment (double tap + retry): one runs, the other waits or replays.
const kPar = 'parallel-' + ts;
const par = await Promise.all([0, 1].map(() => call('PUT', `/leads/${lead.id}`, { newMessage: 'Parallel once' }, tour.token, { 'Idempotency-Key': kPar })));
ok(par.every((p) => p.status === 200 || (p.status === 409 && p.body.inProgress)), 'parallel copies: one runs, the other is told to retry or replays');
full = (await call('GET', `/leads/${lead.id}`, null, tour.token)).body.lead;
ok(full.messages.filter((m) => m.text === 'Parallel once').length === 1, 'parallel copies still store one message');

// Saved operators: an explicit wish replays safely
let s1 = await call('POST', '/saved', { providerId: op.body?.provider?.id || lead.providerId, saved: true }, tour.token);
let s2 = await call('POST', '/saved', { providerId: lead.providerId, saved: true }, tour.token);
ok(s1.body.isSaved === true && s2.body.isSaved === true && s2.body.savedProviderIds.filter((x) => x === lead.providerId).length === 1, 'saving twice keeps it saved (no toggle back)');
s1 = await call('POST', '/saved', { providerId: lead.providerId, saved: false }, tour.token);
s2 = await call('POST', '/saved', { providerId: lead.providerId, saved: false }, tour.token);
ok(s1.body.isSaved === false && s2.body.isSaved === false, 'removing twice keeps it removed');
s1 = await call('POST', '/saved', { providerId: lead.providerId }, tour.token);
ok(s1.body.isSaved === true, 'without "saved" it still toggles (older phones)');

// ---------------- A pass works once (it travels in the URL) ----------------
{
  const reuse = listen('?ticket=' + opTicket);
  await reuse.ready;
  ok(reuse.state.status === 401, 'a live pass opens only one stream, even for a signed-in user');
  reuse.close();
}

// ---------------- Sign-out ends the stream ----------------
sTour.clear();
await call('POST', '/auth/logout', null, tour.token);
ok(await waitFor(() => sTour.state.closed || sTour.events.some((e) => e.event === 'signed-out'), 30000), 'signing out ends the live stream (within one heartbeat)');
const again = listen('?ticket=' + tourTicket);
await again.ready;
ok(again.state.status === 401, 'old passes stop working after sign-out');

[sOp, sOp2, sTour, sTour2, sGuest].forEach((s) => s.close());
console.log(`${n - fails}/${n} realtime checks passed`);
process.exit(fails ? 1 : 0);
