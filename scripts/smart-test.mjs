// Smart layer checks: quote drafts at the operator's own prices (and learned from their quotes),
// pay links, next actions, traveler taste sync, book-again endpoints.
// Runs against a plain production server (BASE_URL, default port 3130).

const B = process.env.BASE_URL || 'http://localhost:3130/api';
let fails = 0;
let n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const call = async (method, path, body, token) => {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = {};
  try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, body: json, text };
};
const ts = Date.now();
const reg = async (role, extra = {}) => (await call('POST', '/auth/register', { name: role === 'tourist' ? 'Asha Traveler' : 'Op Smart', email: `s${role}${ts}${Math.floor(Math.random() * 1e6)}@ex.com`, password: 'Passw0rd#2026x', role, ...extra })).body;
const dateIn = (days) => new Date(Date.now() + days * 86_400_000 + 3 * 3600_000).toISOString().slice(0, 10);

const op = await reg('provider', { providerProfile: { businessName: 'Smart Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const op2 = await reg('provider', { providerProfile: { businessName: 'Other Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const tour = await reg('tourist');
const tour2 = await reg('tourist');
const listing = (await call('POST', '/listings', { title: 'Serengeti 3-Day Safari', priceTZS: 500000, unit: 'per person', duration: '3 days', category: 'safari', description: 'Big cats', inclusions: [], active: true }, op.token)).body.listing;
const lead = async (groupSize = 3, tok = tour.token) =>
  (await call('POST', '/leads', { listingId: listing.id, touristName: 'Asha Traveler', touristContact: '+255754000333', date: dateIn(40), groupSize }, tok)).body.lead;

// ---------------- Drafts ----------------
const l1 = await lead(3);
let r = await call('GET', `/leads/${l1.id}/quote-draft`, null, op.token);
ok(r.status === 200 && r.body.draft.total === 1500000 && r.body.draft.basis === 'package', `draft = listed price x 3 travelers (got ${r.body.draft?.total})`);
ok(r.body.draft.listingId === listing.id && /^\d{4}-\d{2}-\d{2}$/.test(r.body.draft.validUntil), 'draft names the package and a validity date');
ok((await call('GET', `/leads/${l1.id}/quote-draft`, null, tour.token)).status === 403, 'travelers cannot read drafts');
ok((await call('GET', `/leads/${l1.id}/quote-draft`, null, op2.token)).status === 403, "operators cannot read another operator's drafts");

// ---------------- Pay links ----------------
r = await call('POST', `/leads/${l1.id}/pay-link`, null, op.token);
ok(r.status === 409, 'no pay link before a quote exists');
r = await call('POST', `/leads/${l1.id}/send-draft`, null, op.token);
ok(r.status === 200 && r.body.lead.status === 'Negotiating' && r.body.lead.quote.total === 1500000, 'one tap sends the draft as the quote');
ok(r.body.lead.firstReplyMinutes !== undefined, 'first reply time is recorded');
const url = r.body.payLink.url;
const token = url.split('/pay/')[1];
ok(/\/pay\/[A-Za-z0-9_-]{20,40}$/.test(url), 'send returns a pay link');
ok(r.body.payLink.whatsapp.startsWith('https://wa.me/255754000333?text='), 'WhatsApp share opens a chat with the customer');
ok(decodeURIComponent(r.body.payLink.whatsapp).includes(url), 'the WhatsApp message carries the link');
ok((await call('POST', `/leads/${l1.id}/send-draft`, null, op2.token)).status === 403, "another operator cannot send it");
r = await call('POST', `/leads/${l1.id}/pay-link`, null, op.token);
ok(r.status === 200 && r.body.url === url, 'the same link is reused');

r = await call('GET', `/pay/${token}`);
ok(r.status === 200 && r.body.state === 'open' && r.body.quote.total === 1500000 && r.body.providerName === 'Smart Safaris', 'anyone with the link sees the quote');
ok(!r.text.includes('+255754000333') && r.body.firstName === 'Asha' && r.body.claimed === true && r.body.yours === false, 'no contact details, first name only');
ok((await call('GET', '/pay/notARealTokenButLongEnough12')).status === 404, 'unknown link: 404');
ok((await call('GET', '/pay/x')).status === 404, 'malformed link: 404');
r = await call('POST', `/pay/${token}/claim`, null, tour2.token);
ok(r.status === 403, "someone else cannot take the traveler's quote");
r = await call('POST', `/pay/${token}/claim`, null, op.token);
ok(r.status === 403, 'operators cannot claim pay links');
r = await call('POST', `/pay/${token}/claim`, null, tour.token);
ok(r.status === 200, 'the traveler opens their own link');
r = await call('GET', `/pay/${token}`, null, tour.token);
ok(r.body.yours === true, 'signed in, the link knows it is theirs');
r = await call('POST', '/bookings', { leadId: l1.id, paymentMethod: 'M-Pesa' }, tour.token);
ok(r.status === 201 && r.body.booking.amountTZS === 1500000, 'accepting books it at the quoted total');
const bookingId = r.body.booking.id;
r = await call('GET', `/pay/${token}`, null, tour.token);
ok(r.body.state === 'booked' && r.body.bookingId === bookingId, 'after booking the link shows the booking');
ok((await call('POST', `/leads/${l1.id}/send-draft`, null, op.token)).status === 409, 'a booked request cannot be re-quoted');

// ---------------- Learning how the operator really quotes ----------------
for (const size of [2, 4, 1]) {
  const l = await lead(size);
  const listed = 500000 * size;
  const res = await call('PUT', `/leads/${l.id}`, { quote: { basePrice: Math.round(listed * 0.9), extras: [], discount: 0, validUntil: dateIn(10) } }, op.token);
  if (res.status !== 200) console.log('quote failed', res.status, res.body);
}
const l5 = await lead(2);
r = await call('GET', `/leads/${l5.id}/quote-draft`, null, op.token);
ok(r.body.draft.basis === 'your_quotes' && r.body.draft.total === 900000 && r.body.draft.samples >= 3, `after 3 quotes at 90% the draft follows the operator (got ${r.body.draft?.total} ${r.body.draft?.basis})`);
ok(/last \d+ quotes/.test(r.body.draft.reason), 'draft explains where the price comes from');

// ---------------- Next actions ----------------
r = await call('GET', '/providers/me/next-actions', null, op.token);
const draftAction = r.body.actions?.find((a) => a.leadId === l5.id);
ok(r.status === 200 && draftAction && draftAction.kind === 'draft' && draftAction.draftTotal === 900000, 'operator sees "quote ready" for the waiting request');
ok(r.body.actions.some((a) => a.kind === 'photos'), 'and is nudged to add photos to a package without any');
ok(Array.isArray(r.body.insights), 'insights are returned');
ok((await call('GET', '/providers/me/next-actions', null, tour.token)).status === 403, 'travelers have no operator actions');

// ---------------- Taste ----------------
r = await call('PUT', '/me/prefs', { taste: { cats: { safari: 5, 'bad key!': 3, beach: -1 }, places: { serengeti: 2 }, months: { 7: 3 }, group: 4, evil: 'x' } }, tour.token);
ok(r.status === 200 && r.body.taste.cats.safari === 5 && !('bad key!' in r.body.taste.cats) && !('beach' in r.body.taste.cats) && !('evil' in r.body.taste) && r.body.taste.group === 4, 'taste is cleaned before it is stored');
r = await call('GET', '/me/prefs', null, tour.token);
ok(r.body.taste?.places?.serengeti === 2, 'taste follows the traveler to another phone');
ok((await call('PUT', '/me/prefs', { taste: 'nope' }, tour.token)).status === 400, 'invalid taste refused');
ok((await call('PUT', '/me/prefs', { taste: { cats: { a: 'x'.repeat(13000) } } }, tour.token)).status === 413, 'oversized data refused');
ok((await call('GET', '/me/prefs')).status === 401, 'taste needs sign-in');
r = await call('PUT', '/me/prefs', { taste: null }, tour.token);
ok(r.status === 200 && r.body.taste === null, 'traveler can wipe what was learned');

// ---------------- Book again ----------------
r = await call('GET', '/me/welcome-back', null, tour.token);
ok(r.status === 200 && Array.isArray(r.body.items), 'traveler welcome-back list');
await call('PUT', '/me/prefs', { offersOff: true }, tour.token);
r = await call('GET', '/me/welcome-back', null, tour.token);
ok(r.body.offersOff === true && r.body.items.length === 0, 'with offers off, nothing is shown');
r = await call('GET', '/providers/me/past-travelers', null, op.token);
ok(r.status === 200 && Array.isArray(r.body.travelers) && r.body.travelers.length === 0, 'no completed trips yet: no past travelers');
ok((await call('GET', '/providers/me/past-travelers', null, tour.token)).status === 403, 'travelers cannot list past travelers');
ok((await call('POST', `/providers/me/past-travelers/${bookingId}/sent`, null, op.token)).status === 404, 'only completed trips can be marked as invited');


// ---------------- Getting started ----------------
// Short sign-up: a business with just a name, a phone number and a password.
const quick = await call('POST', '/auth/register', { name: 'Quick Tours', phone: `+2557${String(ts).slice(-8)}`, password: 'Passw0rd#2026x', role: 'provider', acceptedLegalTerms: true });
ok(quick.status === 201 && quick.body.user.providerProfile.businessName === 'Quick Tours', 'a business can sign up with name, phone and password only');
r = await call('GET', '/providers/me/setup', null, quick.body.token);
const item = (res, id) => res.body.items?.find((i) => i.id === id);
ok(r.status === 200 && r.body.owner === true && item(r, 'account').done && !item(r, 'package').done && !item(r, 'business').done && r.body.percent < 30, `new operator starts the checklist near the beginning (${r.body.percent}%)`);
await call('POST', '/listings', { title: 'Quick day trip', priceTZS: 200000, unit: 'per group', duration: '1 day', category: 'safari', description: 'x', inclusions: [], active: true }, quick.body.token);
await call('PUT', '/auth/profile', { providerProfile: { about: 'Family guides from Karatu with fifteen years on the road.', location: 'Karatu', talaLicense: 'TALA/2026/0101' } }, quick.body.token);
r = await call('GET', '/providers/me/setup', null, quick.body.token);
ok(item(r, 'package').done && item(r, 'business').done && item(r, 'licence').done && !item(r, 'payout').done && !item(r, 'verified').done, 'checklist ticks itself as the operator adds a trip, about text and licence');
ok(item(r, 'twoStep').optional === true && r.body.total === r.body.items.filter((i) => !i.optional).length, 'optional steps do not count against the percentage');
ok((await call('GET', '/providers/me/setup', null, tour.token)).status === 403, 'travelers have no operator checklist');

// Traveler profile: only known fields, checked; consent date cannot be set by the browser.
const meBefore = (await call('GET', '/auth/me', null, tour.token)).body.user;
r = await call('PUT', '/auth/profile', { touristProfile: { vibes: ['wild', 'thrills', 'BAD KEY'], dreamPlaces: ['serengeti'], travelMonths: [7, 13, 'x', 8], travelParty: 'family', welcomeSteps: ['vibe', 'hack'], welcomeDoneAt: new Date().toISOString(), welcomeSkippedAt: '2999-01-01T00:00:00Z', legalConsentAt: '2000-01-01', isAdmin: true, interests: ['safari', 'mountain'] } }, tour.token);
const me = (await call('GET', '/auth/me', null, tour.token)).body.user.touristProfile;
ok(r.status === 200 && me.vibes.join() === 'wild,thrills' && me.dreamPlaces[0] === 'serengeti' && me.travelMonths.join() === '7,8' && me.travelParty === 'family', 'welcome answers are saved, bad values dropped');
ok(me.welcomeSteps.join() === 'vibe' && !!me.welcomeDoneAt && !me.welcomeSkippedAt && !('isAdmin' in me), 'unknown keys and future dates are refused');
ok(me.legalConsentAt === meBefore.touristProfile?.legalConsentAt, 'the consent date cannot be rewritten from the browser');

console.log(`${n - fails}/${n} smart checks passed`);
process.exit(fails ? 1 : 0);
