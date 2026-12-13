// Business checks: per-operator commission (founding deal, admin rate), deposits, cancellation
// refunds, the admin money desk, plans (Pro/Business), package limits, staff logins, downloads,
// Sponsored spots, shoot requests and partner offers.
// Runs against a server started with PAYMENTS_GATEWAY=mock, COMMISSION_RATE=0.15, FOUNDING_AUTO_SLOTS=1.
import crypto from 'crypto';

const B = process.env.BASE_URL || 'http://localhost:3120/api';
const ADMIN = { email: process.env.ADMIN_SEED_EMAIL || 'admin@tanexpo.tz', password: process.env.ADMIN_SEED_PASSWORD || 'AdminStrongPassword123!' };
let fails = 0;
let n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const call = async (method, path, body, token, headers = {}) => {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = {};
  try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, body: json, headers: r.headers };
};
const ts = Date.now();
const key = () => crypto.randomBytes(12).toString('hex');
const reg = async (role, extra = {}) => {
  const r = await call('POST', '/auth/register', { name: role + ' B', email: `${role}${ts}${Math.floor(Math.random() * 1e6)}@ex.com`, password: 'Passw0rd#2026x', role, ...extra });
  if (!r.body.token) console.log('register failed', r.status, r.body);
  return r.body;
};
const dateIn = (days) => new Date(Date.now() + days * 86_400_000 + 3 * 3600_000).toISOString().slice(0, 10);
const approve = async (intentId, token) => (await call('POST', `/payments/mock/${intentId}/approve`, null, token)).body.intent;

const admin = (await call('POST', '/auth/login', { emailOrPhone: ADMIN.email, password: ADMIN.password })).body.token;
ok(!!admin, 'admin signs in');

// ---------------- Commission per operator ----------------
const op1 = await reg('provider', { providerProfile: { businessName: 'Founding Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const op2 = await reg('provider', { providerProfile: { businessName: 'Standard Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const tour = await reg('tourist');
const t = tour.token;
const mkListing = async (tok, title, price = 1000000, extra = {}) => (await call('POST', '/listings', { title, priceTZS: price, unit: 'per group', duration: '1 day', category: 'safari', description: 'x', inclusions: [], active: true, ...extra }, tok));
const l1 = (await mkListing(op1.token, 'Founding Trip')).body.listing;
const l2 = (await mkListing(op2.token, 'Standard Trip')).body.listing;
const mkBooking = async (listing, date, tok = t) => {
  const lead = (await call('POST', '/leads', { providerId: listing.providerId, listingId: listing.id, groupSize: 2, date, touristName: 'Asha B', touristContact: '+255754000333' }, tok)).body.lead;
  return (await call('POST', '/bookings', { leadId: lead.id, paymentMethod: 'M-Pesa' }, tok)).body.booking;
};
let b1 = await mkBooking(l1, dateIn(60));
let b2 = await mkBooking(l2, dateIn(60));
ok(b1.commissionTZS === 80000 && b1.netPayoutTZS === 920000, `first operator gets the founding deal: 8% (got ${b1.commissionTZS})`);
ok(b2.commissionTZS === 150000, `founding places are limited; next operator pays the standard rate (got ${b2.commissionTZS})`);
let me = await call('GET', '/billing/me', null, op1.token);
ok(me.status === 200 && me.body.founding === true && me.body.commissionRate === 0.08 && me.body.activePlan === 'free', 'operator sees their founding deal and 8% rate');
ok((await call('GET', '/billing/me', null, t)).status === 403, 'travelers cannot read operator billing');
let r = await call('PUT', `/admin/providers/${l2.providerId}/billing`, { commissionOverride: 0.05 }, op1.token);
ok(r.status === 403, 'operators cannot set commission ' + r.status);
r = await call('PUT', `/admin/providers/${l2.providerId}/billing`, { commissionOverride: 0.05 }, admin);
ok(r.status === 200 && r.body.billing.commissionRate === 0.05, 'admin sets a special rate');
const b2b = await mkBooking(l2, dateIn(61));
ok(b2b.commissionTZS === 50000, `new bookings use the special rate (got ${b2b.commissionTZS})`);
ok(b2.commissionTZS === 150000, 'existing bookings keep the rate they were made with');
await call('PUT', `/admin/providers/${l2.providerId}/billing`, { commissionOverride: null }, admin);

// ---------------- Deposits ----------------
r = await call('POST', '/payments/intents', { bookingId: b1.id, rail: 'M-Pesa', msisdn: '0754 111 222', choice: 'deposit' }, t, { 'idempotency-key': key() });
ok(r.status === 201 && r.body.intent.amountTZS === 300000 && r.body.intent.part === 'deposit', `deposit is 30% (got ${r.body.intent?.amountTZS})`);
await approve(r.body.intent.id, t);
let bk = (await call('GET', '/bookings', null, t)).body.bookings.find((x) => x.id === b1.id);
ok(bk.paymentStatus === 'deposit_paid' && bk.paidTZS === 300000 && bk.paidFeeTZS === 24000, `booking shows deposit paid with its share of the fee (got ${bk.paymentStatus} ${bk.paidTZS} ${bk.paidFeeTZS})`);
r = await call('PUT', `/bookings/${b1.id}`, { status: 'Completed' }, op1.token);
ok(r.status === 409, 'a trip cannot be completed with only a deposit ' + r.status);
r = await call('POST', '/payments/intents', { bookingId: b1.id, rail: 'M-Pesa', msisdn: '0754 111 222', choice: 'deposit' }, t, { 'idempotency-key': key() });
ok(r.status === 201 && r.body.intent.amountTZS === 700000 && r.body.intent.part === 'balance', `second payment is the balance (got ${r.body.intent?.amountTZS} ${r.body.intent?.part})`);
await approve(r.body.intent.id, t);
bk = (await call('GET', '/bookings', null, t)).body.bookings.find((x) => x.id === b1.id);
ok(bk.paymentStatus === 'paid' && bk.paidTZS === 1000000 && bk.paidFeeTZS === 80000, 'balance completes the booking; fees add up exactly');
r = await call('POST', '/payments/intents', { bookingId: b1.id, rail: 'M-Pesa', msisdn: '0754 111 222' }, t, { 'idempotency-key': key() });
ok(r.status === 409, 'paying a fully paid booking is refused ' + r.status);
let payouts = (await call('GET', '/payments/payouts', null, op1.token)).body.payouts.filter((p) => p.bookingId === b1.id);
ok(payouts.length === 2 && payouts.reduce((s, p) => s + p.amountTZS, 0) === 920000, 'operator gets a payout per payment, 920,000 in total');

// ---------------- Cancellation and refunds ----------------
// Traveler cancels 60 days out: full refund.
let q = await call('GET', `/bookings/${b1.id}/cancellation-quote`, null, t);
ok(q.status === 200 && q.body.refundTZS === 1000000 && q.body.share === 1, 'traveler sees a full refund 30+ days before');
ok((await call('GET', `/bookings/${b1.id}/cancellation-quote`, null, op2.token)).status === 403, 'other operators cannot see it');
r = await call('PUT', `/bookings/${b1.id}`, { status: 'Cancelled' }, t);
ok(r.status === 200 && r.body.refund?.refundTZS === 1000000 && r.body.booking.refundStatus === 'pending', 'cancelling queues the refund');
payouts = (await call('GET', '/payments/payouts', null, op1.token)).body.payouts.filter((p) => p.bookingId === b1.id);
ok(payouts.every((p) => p.status === 'cancelled' || p.amountTZS === 0), 'unsent payouts for a refunded booking are cancelled');
ok((await call('PUT', `/bookings/${b1.id}`, { status: 'Cancelled' }, t)).status === 409, 'a cancelled booking cannot be cancelled again');
ok((await call('PUT', `/bookings/${b1.id}`, { status: 'Upcoming' }, op1.token)).status === 409, 'and cannot be revived');

// Traveler cancels 10 days out: half back.
const b3 = await mkBooking(l2, dateIn(10));
r = await call('POST', '/payments/intents', { bookingId: b3.id, rail: 'Airtel Money', msisdn: '0688 111 222' }, t, { 'idempotency-key': key() });
await approve(r.body.intent.id, t);
q = await call('GET', `/bookings/${b3.id}/cancellation-quote`, null, t);
ok(q.body.share === 0.5 && q.body.refundTZS === 500000, `7-29 days: half refunded (got ${q.body.refundTZS})`);
q = await call('GET', `/bookings/${b3.id}/cancellation-quote`, null, op2.token);
ok(q.body.share === 1, 'if the operator cancels, the traveler always gets everything back');
r = await call('PUT', `/bookings/${b3.id}`, { status: 'Cancelled' }, op2.token);
ok(r.body.refund?.refundTZS === 1000000, 'operator cancellation refunds in full');

// Admin desk
let desk = await call('GET', '/admin/desk', null, admin);
ok(desk.status === 200 && desk.body.refunds.length >= 2, 'admin desk lists pending refunds');
ok((await call('GET', '/admin/desk', null, op1.token)).status === 403, 'only admins open the desk');
const rf = desk.body.refunds.find((x) => x.bookingId === b1.id);
ok(rf && rf.msisdn === '+255754111222' && rf.amountTZS === 1000000, 'refund shows the number to send it to');
ok((await call('POST', `/admin/refunds/${rf.id}/paid`, { reference: 'x' }, admin)).status === 400, 'a payment reference is required');
r = await call('POST', `/admin/refunds/${rf.id}/paid`, { reference: 'MPESA-RF-123' }, admin);
ok(r.status === 200, 'admin marks the refund sent');
ok((await call('POST', `/admin/refunds/${rf.id}/paid`, { reference: 'MPESA-RF-123' }, admin)).status === 409, 'a refund cannot be paid twice');
bk = (await call('GET', '/bookings', null, t)).body.bookings.find((x) => x.id === b1.id);
ok(bk.paymentStatus === 'refunded' && bk.refundStatus === 'refunded', 'traveler sees the booking refunded');
const led = (await call('GET', '/payments/ledger', null, admin)).body;
ok(led.balanced === true, 'books still balance after deposits and refunds');

// Payout sent by hand
const op3 = await reg('provider', { providerProfile: { businessName: 'Payout Safaris', primaryCategory: 'safari', location: 'Arusha' } });
await call('PUT', `/providers/${op3.user.providerProfile.providerId}/payout-settings`, { rail: 'M-Pesa', account: '0754 999 999', accountName: 'Payout Safaris', password: 'Passw0rd#2026x' }, op3.token);
const l3 = (await mkListing(op3.token, 'Payout Trip')).body.listing;
const b4 = await mkBooking(l3, dateIn(90));
r = await call('POST', '/payments/intents', { bookingId: b4.id, rail: 'M-Pesa', msisdn: '0754 111 222' }, t, { 'idempotency-key': key() });
await approve(r.body.intent.id, t);
await new Promise((res) => setTimeout(res, 300));
desk = await call('GET', '/admin/desk', null, admin);
const po = desk.body.payouts.find((p) => p.bookingId === b4.id);
ok(po && po.account && po.amountTZS === 850000, 'a payout the network refused waits on the desk with the full account number');
const csv = await fetch(B + '/admin/desk/payouts.csv', { headers: { authorization: 'Bearer ' + admin } });
ok(csv.status === 200 && (await csv.text()).includes(po.id), 'payouts download as a spreadsheet');
r = await call('POST', `/admin/payouts/${po.id}/sent`, { reference: 'MPESA-PO-555' }, admin);
ok(r.status === 200, 'admin marks the payout sent');
payouts = (await call('GET', '/payments/payouts', null, op3.token)).body.payouts.filter((p) => p.bookingId === b4.id);
ok(payouts[0]?.status === 'sent', 'operator sees the payout sent');

// ---------------- Plans ----------------
for (let i = 2; i <= 5; i++) await mkListing(op2.token, `Standard Trip ${i}`);
r = await mkListing(op2.token, 'Standard Trip 6');
ok(r.status === 403 && /5 active packages/.test(r.body.error), 'Free plan: a 6th active package is refused');
r = await mkListing(op2.token, 'Paused Trip', 1000000, { active: false });
ok(r.status === 201, 'a paused package can still be saved');
const exportFree = await fetch(B + '/billing/export/bookings.csv', { headers: { authorization: 'Bearer ' + op2.token } });
ok(exportFree.status === 403, 'downloads need Pro');
r = await call('POST', '/billing/subscribe', { plan: 'pro', period: 'month', rail: 'M-Pesa', msisdn: '0754 222 333' }, t, { 'idempotency-key': key() });
ok(r.status === 403, 'travelers cannot buy plans ' + r.status);
r = await call('POST', '/billing/subscribe', { plan: 'pro', period: 'month', rail: 'M-Pesa', msisdn: '0754 222 333' }, op2.token, { 'idempotency-key': key() });
ok(r.status === 201 && r.body.intent.amountTZS === 49000 && r.body.intent.purpose === 'subscription', 'Pro costs 49,000 TZS a month, paid by mobile money');
await approve(r.body.intent.id, op2.token);
me = await call('GET', '/billing/me', null, op2.token);
ok(me.body.activePlan === 'pro' && me.body.commissionRate === 0.1, `Pro is active and commission drops to 10% (got ${me.body.activePlan} ${me.body.commissionRate})`);
ok((await mkListing(op2.token, 'Standard Trip 6')).status === 201, 'Pro: unlimited packages');
const exportPro = await fetch(B + '/billing/export/bookings.csv', { headers: { authorization: 'Bearer ' + op2.token } });
ok(exportPro.status === 200 && (await exportPro.text()).includes('referenceCode'), 'Pro: bookings download');
r = await call('POST', '/billing/staff', { name: 'Juma', email: `staff${ts}@ex.com`, password: 'StaffPass#2026' }, op2.token);
ok(r.status === 403, 'staff logins need Business');
r = await call('POST', '/billing/subscribe', { plan: 'business', period: 'year', rail: 'M-Pesa', msisdn: '0754 222 333' }, op2.token, { 'idempotency-key': key() });
ok(r.body.intent?.amountTZS === 1490000, 'Business for a year costs 10 months: 1,490,000 TZS');
await approve(r.body.intent.id, op2.token);
me = await call('GET', '/billing/me', null, op2.token);
ok(me.body.activePlan === 'business' && me.body.commissionRate === 0.08, 'Business: 8% commission');
const staffEmail = `staff${ts}@ex.com`;
r = await call('POST', '/billing/staff', { name: 'Juma', email: staffEmail, password: 'StaffPass#2026' }, op2.token);
ok(r.status === 201, 'Business: owner adds a staff login');
const staff = (await call('POST', '/auth/login', { emailOrPhone: staffEmail, password: 'StaffPass#2026' })).body;
ok(!!staff.token, 'staff member signs in');
ok((await call('GET', '/leads', null, staff.token)).status === 200, 'staff can see the business leads');
ok((await call('PUT', `/providers/${l2.providerId}/payout-settings`, { rail: 'M-Pesa', account: '0754 000 999', accountName: 'Thief', password: 'StaffPass#2026' }, staff.token)).status === 403, 'staff cannot change the payout account');
ok((await call('POST', '/billing/subscribe', { plan: 'pro', rail: 'M-Pesa', msisdn: '0754 222 333' }, staff.token, { 'idempotency-key': key() })).status === 403, 'staff cannot buy plans');
ok((await call('POST', '/billing/staff', { name: 'X', email: `x${ts}@ex.com`, password: 'StaffPass#2026' }, staff.token)).status === 403, 'staff cannot add staff');
r = await call('DELETE', '/auth/account', { password: 'StaffPass#2026' }, staff.token);
ok(r.status === 200, 'a staff member can close their own login');
const stillThere = (await call('GET', '/catalog')).body.providers.find((p) => p.id === l2.providerId);
ok(stillThere && stillThere.name === 'Standard Safaris', '...without closing the business');

// ---------------- Sponsored spots ----------------
r = await call('POST', '/promotions', { slot: 'safari', weeks: 1, rail: 'M-Pesa', msisdn: '0754 222 333' }, op2.token, { 'idempotency-key': key() });
ok(r.status === 403, 'unverified operators cannot buy Sponsored spots');
await call('PUT', `/admin/providers/${l2.providerId}/verify`, { verified: true }, admin);
r = await call('POST', '/promotions', { slot: 'diving', weeks: 1, rail: 'M-Pesa', msisdn: '0754 222 333' }, op2.token, { 'idempotency-key': key() });
ok(r.status === 400, 'only real activities');
r = await call('POST', '/promotions', { slot: 'safari', weeks: 2, rail: 'M-Pesa', msisdn: '0754 222 333' }, op2.token, { 'idempotency-key': key() });
ok(r.status === 201 && r.body.intent.amountTZS === 70000, 'two weeks cost 70,000 TZS');
let sp = (await call('GET', '/promotions/active')).body.sponsored;
ok(!sp.some((x) => x.providerId === l2.providerId), 'not shown before payment');
await approve(r.body.intent.id, op2.token);
sp = (await call('GET', '/promotions/active')).body.sponsored;
ok(sp.some((x) => x.providerId === l2.providerId && x.slot === 'safari'), 'shown as Sponsored once paid');
r = await call('POST', '/promotions', { slot: 'safari', weeks: 1, rail: 'M-Pesa', msisdn: '0754 222 333' }, op2.token, { 'idempotency-key': key() });
ok(r.status === 409, 'one running spot per activity per operator');
await call('PUT', `/admin/providers/${l2.providerId}/hidden`, { hidden: true }, admin);
sp = (await call('GET', '/promotions/active')).body.sponsored;
ok(!sp.some((x) => x.providerId === l2.providerId), 'hidden operators are never sponsored');
await call('PUT', `/admin/providers/${l2.providerId}/hidden`, { hidden: false }, admin);

// ---------------- Shoot requests and partner offers ----------------
r = await call('POST', '/service-requests', { preferredDate: dateIn(14), note: 'Two Land Cruisers and our camp' }, op1.token);
ok(r.status === 201, 'operator requests a photo shoot');
ok((await call('POST', '/service-requests', { note: 'again' }, op1.token)).status === 409, 'one open request at a time');
desk = await call('GET', '/admin/desk', null, admin);
const sr = desk.body.serviceRequests.find((x) => x.providerName === 'Founding Safaris');
ok(!!sr, 'admin sees the shoot request');
ok((await call('PUT', `/admin/service-requests/${sr.id}`, { status: 'scheduled' }, admin)).status === 200, 'admin schedules it');
ok((await call('GET', '/partner-offers')).body.offers.length === 0, 'no partner offers until an admin adds a real one');
ok((await call('POST', '/admin/partner-offers', { kind: 'insurance', name: 'X', description: 'y', url: 'http://insecure' }, admin)).status === 400, 'partner links must be https');
r = await call('POST', '/admin/partner-offers', { kind: 'esim', name: 'Travel eSIM', description: 'Data from the moment you land', url: 'https://partner.example/tanexpo' }, admin);
ok(r.status === 201, 'admin adds a partner offer');
ok((await call('GET', '/partner-offers')).body.offers.length === 1, 'travelers see it');
await call('PUT', `/admin/partner-offers/${r.body.offer.id}`, { active: false }, admin);
ok((await call('GET', '/partner-offers')).body.offers.length === 0, 'and not once it is switched off');

// ---------------- Two-step login ----------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32dec = (str) => { let bits = 0, v = 0; const out = []; for (const ch of str) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
const totp = (secret, offset = 0) => {
  const step = Math.floor(Date.now() / 30000) + offset;
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32dec(secret)).update(c).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
};
ok((await call('POST', '/auth/2fa/setup', { password: 'Passw0rd#2026x' }, t)).status === 403, 'travelers do not get two-step login');
ok((await call('POST', '/auth/2fa/setup', { password: 'wrong-password' }, op3.token)).status === 401, 'setup needs the password');
r = await call('POST', '/auth/2fa/setup', { password: 'Passw0rd#2026x' }, op3.token);
const secret = r.body.secret;
ok(r.status === 200 && /^[A-Z2-7]{32}$/.test(secret) && r.body.otpauthUrl.startsWith('otpauth://totp/'), 'setup gives a key for the authenticator app');
ok((await call('POST', '/auth/2fa/enable', { code: '000000' }, op3.token)).status === 400, 'a wrong code does not turn it on');
r = await call('POST', '/auth/2fa/enable', { code: totp(secret, -1) }, op3.token);
ok(r.status === 200 && r.body.enabled === true, 'a correct code turns it on');
r = await call('POST', '/auth/login', { emailOrPhone: op3.user.email, password: 'Passw0rd#2026x' });
ok(r.status === 401 && r.body.needsOtp === true && !r.body.token, 'right password alone no longer signs in');
r = await call('POST', '/auth/login', { emailOrPhone: op3.user.email, password: 'Passw0rd#2026x', otp: '123456' });
ok(r.status === 401 && !r.body.token, 'a wrong code is refused');
const code0 = totp(secret, 0);
r = await call('POST', '/auth/login', { emailOrPhone: op3.user.email, password: 'Passw0rd#2026x', otp: code0 });
ok(r.status === 200 && !!r.body.token, 'password + code signs in');
r = await call('POST', '/auth/login', { emailOrPhone: op3.user.email, password: 'Passw0rd#2026x', otp: code0 });
ok(r.status === 401, 'the same code cannot be used twice');
const pp = { rail: 'M-Pesa', account: '0754 999 998', accountName: 'Payout Safaris', password: 'Passw0rd#2026x' };
r = await call('PUT', `/providers/${op3.user.providerProfile.providerId}/payout-settings`, pp, op3.token);
ok(r.status === 401 && r.body.needsOtp, 'changing the payout account needs a code too');
r = await call('PUT', `/providers/${op3.user.providerProfile.providerId}/payout-settings`, { ...pp, otp: totp(secret, 1) }, op3.token);
ok(r.status === 200, '...and works with one');

// ---------------- Error reports ----------------
ok((await call('POST', '/client-errors', { message: 'TypeError: x is undefined (call +255754123456)', url: '/' })).status === 204, 'the app can report an error from a phone');
desk = await call('GET', '/admin/desk', null, admin);
const rep = desk.body.errors.find((e) => e.source === 'client' && e.message.startsWith('TypeError'));
ok(rep && !rep.message.includes('754123456'), 'admin sees it, with phone numbers removed');
ok((await call('POST', '/client-errors', {})).status === 400, 'empty reports are refused');

// ---------------- Pages Google and link previews can read ----------------
const ROOT = B.replace(/\/api$/, '');
let page = await (await fetch(ROOT + '/places/serengeti')).text();
ok(page.includes('<title>Serengeti National Park') && page.includes('og:image') && page.includes('TouristAttraction'), 'place page has its own title, preview photo and structured data');
page = await (await fetch(ROOT + `/operators/${l2.providerId}`)).text();
ok(page.includes('Standard Safaris') && page.includes('TravelAgency'), 'operator page has its own title and structured data');
ok(!page.includes('+255754000333') && !page.includes('@ex.com'), 'operator page never shows contact details');
await call('PUT', `/admin/providers/${l2.providerId}/hidden`, { hidden: true }, admin);
page = await (await fetch(ROOT + `/operators/${l2.providerId}`)).text();
ok(!page.includes('Standard Safaris'), 'hidden operators get no page');
let sm = await (await fetch(ROOT + '/sitemap.xml')).text();
ok(sm.includes('/places/serengeti') && sm.includes(`/operators/${l1.providerId}<`) && !sm.includes(`/operators/${l2.providerId}<`), 'sitemap lists places and visible operators only');
await call('PUT', `/admin/providers/${l2.providerId}/hidden`, { hidden: false }, admin);
ok((await (await fetch(ROOT + '/robots.txt')).text()).includes('Sitemap:'), 'robots.txt points to the sitemap');
page = await (await fetch(ROOT + '/places/%3Cscript%3E')).text();
ok(!page.includes('<script>alert'), 'unknown places fall back to the normal app');

const finalLedger = (await call('GET', '/payments/ledger', null, admin)).body;
ok(finalLedger.balanced === true, 'books balance at the end');
desk = await call('GET', '/admin/desk', null, admin);
ok(desk.body.ledger.subscriptionsTZS === 49000 + 1490000 && desk.body.ledger.promotionsTZS === 70000, 'desk shows plan and Sponsored income');

console.log(fails ? `${fails} OF ${n} BUSINESS CHECKS FAILED` : `=== ALL ${n} BUSINESS CHECKS PASSED ===`);
process.exit(fails ? 1 : 0);
