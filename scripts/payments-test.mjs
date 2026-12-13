// Payments checks against a server started with PAYMENTS_GATEWAY=mock and MOCK_PAYMENTS_SECRET set.
// Covers: server-decided amounts, idempotency, ownership, signed callbacks, duplicates, the fee/operator
// split, a balanced ledger, and payouts (sent at once, or waiting until the operator adds an account).
import crypto from 'crypto';

const B = process.env.BASE_URL || 'http://localhost:3114/api';
const MOCK_SECRET = process.env.MOCK_PAYMENTS_SECRET || 'test-mock-secret-for-payments-suite';
const ADMIN = { email: process.env.ADMIN_SEED_EMAIL || 'admin@tanexpo.tz', password: process.env.ADMIN_SEED_PASSWORD || 'TestAdmin-12345' };
let fails = 0;
let n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const call = async (method, path, body, token, headers = {}) => {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ts = Date.now();
const reg = async (role, extra = {}) => {
  const r = await call('POST', '/auth/register', { name: role + ' P', email: `${role}${ts}${Math.floor(Math.random() * 1e6)}@ex.com`, password: 'Passw0rd#2026x', role, ...extra });
  if (!r.body.token) console.log('register failed', r.status, r.body);
  return r.body.token;
};
const key = () => crypto.randomBytes(12).toString('hex');
const sign = (raw) => crypto.createHmac('sha256', MOCK_SECRET).update(raw).digest('hex');
const webhook = async (obj, signature) => {
  const raw = JSON.stringify(obj);
  const r = await fetch(B + '/payments/webhook/mock', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mock-signature': signature ?? sign(raw) }, body: raw });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

const cfg = await call('GET', '/config');
ok(cfg.body.paymentGateway === 'mock', 'server runs the mock payment company: ' + cfg.body.paymentGateway);

const pTok = await reg('provider', { providerProfile: { businessName: 'Pay Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const tTok = await reg('tourist');
const t2Tok = await reg('tourist');
const lst = (await call('POST', '/listings', { title: 'Pay Day Trip', priceTZS: 1000000, unit: 'per group', duration: '1 day', category: 'safari', description: 'Test package', inclusions: ['Guide'], exclusions: [], itinerary: [], active: true }, pTok)).body.listing;
const pid = lst.providerId;
const mkBooking = async (date) => {
  const lead = (await call('POST', '/leads', { providerId: pid, listingId: lst.id, groupSize: 2, date, touristName: 'Neema P', touristContact: '+255754000222' }, tTok)).body.lead;
  const b = await call('POST', '/bookings', { leadId: lead.id, paymentMethod: 'M-Pesa' }, tTok);
  if (!b.body.booking) console.log('booking failed', b.status, b.body);
  return b.body.booking;
};
const booking = await mkBooking('2027-06-01');
ok(booking?.paymentStatus === 'awaiting_payment', 'new booking waits for payment');
ok(booking?.amountTZS === 1000000 && booking?.commissionTZS === 150000 && booking?.netPayoutTZS === 850000, 'booking split 1,000,000 = 150,000 fee + 850,000 operator');

// Old "record a payment yourself" path is closed when a payment company is on
let r = await call('POST', '/transactions', { bookingId: booking.id, paymentRail: 'M-Pesa' }, tTok);
ok(r.status === 403, 'self-recorded payments refused ' + r.status);

// Starting a payment
r = await call('POST', '/payments/intents', { bookingId: booking.id, rail: 'M-Pesa', msisdn: '0754 123 456' }, tTok);
ok(r.status === 400, 'Idempotency-Key required ' + r.status);
r = await call('POST', '/payments/intents', { bookingId: booking.id, rail: 'M-Pesa', msisdn: '0754 123 456' }, t2Tok, { 'idempotency-key': key() });
ok(r.status === 403, 'another traveler cannot pay for this booking ' + r.status);
r = await call('POST', '/payments/intents', { bookingId: booking.id, rail: 'M-Pesa', msisdn: '0754 123 456' }, pTok, { 'idempotency-key': key() });
ok(r.status === 403, 'operator cannot start a payment for the traveler ' + r.status);
r = await call('POST', '/payments/intents', { bookingId: booking.id, rail: 'Bitcoin', msisdn: '0754 123 456' }, tTok, { 'idempotency-key': key() });
ok(r.status === 400, 'unknown network refused ' + r.status);
r = await call('POST', '/payments/intents', { bookingId: booking.id, rail: 'M-Pesa', msisdn: '+44 7700 900123' }, tTok, { 'idempotency-key': key() });
ok(r.status === 400, 'non-Tanzanian number refused ' + r.status);
const k1 = key();
r = await call('POST', '/payments/intents', { bookingId: booking.id, rail: 'M-Pesa', msisdn: '0754 123 456', amountTZS: 1 }, tTok, { 'idempotency-key': k1 });
ok(r.status === 201 && r.body.intent?.status === 'pending', 'payment request sent to phone ' + r.status);
const intent = r.body.intent;
ok(intent?.amountTZS === 1000000, `amount comes from the booking, not the client (got ${intent?.amountTZS})`);
ok(intent?.msisdnMasked && !intent.msisdnMasked.includes('123 456'), 'phone number masked in responses: ' + intent?.msisdnMasked);
r = await call('POST', '/payments/intents', { bookingId: booking.id, rail: 'M-Pesa', msisdn: '0754 123 456' }, tTok, { 'idempotency-key': k1 });
ok(r.body.intent?.id === intent.id && r.body.replay === true, 'retry with the same key returns the same request (no double charge)');
r = await call('POST', '/payments/intents', { bookingId: booking.id, rail: 'M-Pesa', msisdn: '0754 123 456' }, tTok, { 'idempotency-key': key() });
ok(r.status === 409, 'a second request while one waits on the phone is refused ' + r.status);
r = await call('GET', `/payments/intents/${intent.id}`, null, t2Tok);
ok(r.status === 403, 'other traveler cannot read the payment ' + r.status);
r = await call('GET', `/payments/intents/${intent.id}`, null, pTok);
ok(r.status === 200, 'booking operator can read the payment status');

// Callbacks
r = await webhook({ type: 'collection', eventId: 'forged1', intentId: intent.id, status: 'success', amount: 1000000, reference: 'X' }, 'deadbeef');
ok(r.status === 401, 'unsigned / forged callback refused ' + r.status);
r = await webhook({ type: 'collection', eventId: 'short1', intentId: intent.id, status: 'success', amount: 1000, reference: 'R-SHORT' });
ok(r.body.result === 'amount_mismatch', 'wrong amount is flagged, booking not marked paid: ' + r.body.result);
let st = (await call('GET', `/payments/intents/${intent.id}`, null, tTok)).body.intent;
ok(st.status === 'needs_review', 'mismatched payment held for review: ' + st.status);

// A clean payment on a second booking (no payout account yet)
const booking2 = await mkBooking('2027-07-01');
const i2 = (await call('POST', '/payments/intents', { bookingId: booking2.id, rail: 'Airtel Money', msisdn: '0689 555 444' }, tTok, { 'idempotency-key': key() })).body.intent;
r = await call('POST', `/payments/mock/${i2.id}/approve`, {}, t2Tok);
ok(r.status === 404, 'other traveler cannot approve this payment ' + r.status);
r = await call('POST', `/payments/mock/${i2.id}/approve`, {}, tTok);
ok(r.status === 200 && r.body.intent?.status === 'succeeded', 'traveler approves on phone -> payment succeeded ' + r.body.intent?.status);
const dupEvent = { type: 'collection', eventId: `${i2.id}:approve`, intentId: i2.id, status: 'success', amount: 1000000, reference: 'DUP' };
r = await webhook(dupEvent);
ok(r.body.result === 'duplicate', 'same callback twice is ignored: ' + r.body.result);
r = await webhook({ ...dupEvent, eventId: 'late-fail', status: 'failure' });
ok(r.body.result === 'ignored', 'late "failed" after success does not undo it: ' + r.body.result);

const bookings = (await call('GET', '/bookings', null, tTok)).body.bookings || [];
ok(bookings.find((b) => b.id === booking2.id)?.paymentStatus === 'paid', 'booking marked paid');
const txs = (await call('GET', '/transactions', null, pTok)).body.transactions || [];
const t = txs.find((x) => x.bookingId === booking2.id);
ok(t && t.grossTZS === 1000000 && t.platformFeeTZS === 150000 && t.netTZS === 850000, 'operator sees the payment with fee and share');
ok(t?.status === 'Processing', 'operator share waiting (no payout account yet): ' + t?.status);
let payouts = (await call('GET', '/payments/payouts', null, pTok)).body.payouts || [];
ok(payouts.length === 1 && payouts[0].status === 'waiting_for_account' && payouts[0].amountTZS === 850000, 'payout of 850,000 waits for an account: ' + payouts[0]?.status);

// Operator adds a payout account -> the waiting share goes out
r = await call('PUT', `/providers/${pid}/payout-settings`, { rail: 'M-Pesa', account: '0754 777 888', accountName: 'Pay Safaris Ltd', password: 'Passw0rd#2026x' }, pTok);
ok(r.status === 200, 'operator saves M-Pesa payout account');
await sleep(800);
payouts = (await call('GET', '/payments/payouts', null, pTok)).body.payouts || [];
ok(payouts[0]?.status === 'sent' && payouts[0]?.accountMasked === '•••• 7888', 'waiting payout sent to the new account: ' + payouts[0]?.status);
const t2 = ((await call('GET', '/transactions', null, pTok)).body.transactions || []).find((x) => x.bookingId === booking2.id);
ok(t2?.status === 'Paid', 'operator sees the share as paid out');

// A third payment, with the account already saved: payout goes out immediately
const booking3 = await mkBooking('2027-08-01');
const i3 = (await call('POST', '/payments/intents', { bookingId: booking3.id, rail: 'HaloPesa', msisdn: '0621 333 222' }, tTok, { 'idempotency-key': key() })).body.intent;
await call('POST', `/payments/mock/${i3.id}/approve`, {}, tTok);
await sleep(800);
payouts = (await call('GET', '/payments/payouts', null, pTok)).body.payouts || [];
ok(payouts.find((p) => p.bookingId === booking3.id)?.status === 'sent', 'payout sent straight after payment');

// Declined payment, then a new request works
const booking4 = await mkBooking('2027-09-01');
// Same number as before: one account may prompt at most 3 different numbers a day.
const i4 = (await call('POST', '/payments/intents', { bookingId: booking4.id, rail: 'Mixx by Yas', msisdn: '0689 555 444' }, tTok, { 'idempotency-key': key() })).body.intent;
r = await call('POST', `/payments/mock/${i4.id}/decline`, {}, tTok);
ok(r.body.intent?.status === 'failed' && /declined/.test(r.body.intent?.failureReason || ''), 'declined on phone -> failed with reason');
r = await call('POST', '/payments/intents', { bookingId: booking4.id, rail: 'Mixx by Yas', msisdn: '0754 123 456' }, tTok, { 'idempotency-key': key() });
ok(r.status === 201, 'traveler can try again after a decline');
r = await call('POST', '/payments/intents', { bookingId: booking2.id, rail: 'M-Pesa', msisdn: '0754 123 456' }, tTok, { 'idempotency-key': key() });
ok(r.status === 409, 'already-paid booking cannot be paid again ' + r.status);

// A phone the company rejects
// (a different traveler: this one has already used its 3 numbers for today)
const lead5 = (await call('POST', '/leads', { providerId: pid, listingId: lst.id, groupSize: 2, date: '2027-10-01', touristName: 'Juma P', touristContact: '+255754000333' }, t2Tok)).body.lead;
const booking5 = (await call('POST', '/bookings', { leadId: lead5.id, paymentMethod: 'M-Pesa' }, t2Tok)).body.booking;
r = await call('POST', '/payments/intents', { bookingId: booking5.id, rail: 'M-Pesa', msisdn: '0754 000 000' }, t2Tok, { 'idempotency-key': key() });
ok(r.body.intent?.status === 'failed', 'request the company refuses is marked failed, not left hanging');

// The books
const adminTok = (await call('POST', '/auth/login', { emailOrPhone: ADMIN.email, password: ADMIN.password })).body.token;
r = await call('GET', '/payments/ledger', null, pTok);
ok(r.status === 403, 'operators cannot read the platform ledger ' + r.status);
const led = (await call('GET', '/payments/ledger', null, adminTok)).body;
const bal = (a) => led.accounts?.find((x) => x.account === a)?.balanceTZS ?? 0;
ok(led.balanced === true, 'every journal balances (debits = credits)');
ok(bal('gateway_cash:mock') === 300000, `payment company holds only TANEXPO's fees after payouts: ${bal('gateway_cash:mock')} (2 x 150,000)`);
ok(bal('platform_fee_revenue') === -300000, `fee revenue 300,000: ${-bal('platform_fee_revenue')}`);
ok(bal(`operator_payable:${pid}`) === 0, `nothing owed to the operator after payouts: ${bal(`operator_payable:${pid}`)}`);

console.log(fails ? `${fails} of ${n} FAILED` : `=== ALL ${n} PAYMENT CHECKS PASSED ===`);
process.exit(fails ? 1 : 0);
