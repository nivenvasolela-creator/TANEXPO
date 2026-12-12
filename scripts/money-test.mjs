// Money checks: server-side prices, pricing units, quote bounds, fee split, and the private payout account.
// Run by scripts/test-all.sh against a fresh server (BASE_URL).
const B = process.env.BASE_URL || "http://localhost:3113/api";
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const call = async (method, path, body, token) => {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const ts = Date.now();
const reg = async (role, extra = {}) => {
  const r = await call('POST', '/auth/register', { name: role + ' T', email: `${role}${ts}${Math.floor(Math.random() * 1e6)}@ex.com`, password: 'Passw0rd#2026x', role, ...extra });
  if (!r.body.token) console.log('register failed', r.status, r.body);
  return r.body;
};
const P = await reg('provider', { providerProfile: { businessName: 'Money Safaris', primaryCategory: 'safari', location: 'Arusha' } });
const P2 = await reg('provider', { providerProfile: { businessName: 'Other Co', primaryCategory: 'safari', location: 'Arusha' } });
const T = await reg('tourist');
const pTok = P.token, p2Tok = P2.token, tTok = T.token;

const lst = await call('POST', '/listings', { title: 'Vehicle Day Trip', priceTZS: 900000, unit: 'per vehicle (up to 6)', durationDays: 1, duration: '1 day', category: 'safari', description: 'Test package', inclusions: ['Guide'], exclusions: [], itinerary: [], active: true }, pTok);
ok(lst.status < 300, 'create per-vehicle package ' + lst.status + ' ' + (lst.body.error || ''));
const listing = lst.body.listing;
const pid = listing.providerId;
ok(!!pid, 'operator has a provider id ' + pid);
const mkLead = async (groupSize, date) => {
  const r = await call('POST', '/leads', { providerId: pid, listingId: listing.id, groupSize, date, touristName: 'Asha T', touristContact: '+255754000111', message: 'hi' }, tTok);
  if (!r.body.lead) console.log('lead failed', r.status, r.body);
  return r.body.lead;
};
const lead = await mkLead(4, '2027-03-10');
ok(!!lead, 'tourist sends lead');

const bk = await call('POST', '/bookings', { leadId: lead.id, paymentMethod: 'M-Pesa' }, pTok);
ok(bk.status < 300, 'operator books lead ' + bk.status + ' ' + (bk.body.error || ''));
const b = bk.body.booking || {};
ok(b.amountTZS === 900000, `4 people, 1 vehicle: amount 900,000 (got ${b.amountTZS})`);
ok(b.commissionTZS === 135000 && b.netPayoutTZS === 765000, `fee 135,000 / operator 765,000 (got ${b.commissionTZS} / ${b.netPayoutTZS})`);

const lead2 = await mkLead(2, '2027-04-01');
const vu = '2027-12-31';
let q = await call('PUT', `/leads/${lead2.id}`, { status: 'Negotiating', quote: { basePrice: 1000000, extras: [{ title: 'Park fees', amount: 200000 }], discount: 1300000, total: 1, validUntil: vu } }, pTok);
ok(q.status === 400, 'discount bigger than trip refused ' + q.status);
q = await call('PUT', `/leads/${lead2.id}`, { status: 'Negotiating', quote: { basePrice: 1e15, extras: [], discount: 0, total: 1, validUntil: vu } }, pTok);
ok(q.status === 400, 'absurd price refused ' + q.status);
q = await call('PUT', `/leads/${lead2.id}`, { status: 'Negotiating', quote: { basePrice: 1000000, extras: [{ title: 'Park fees', amount: 200000 }], discount: 50000, total: 5, validUntil: vu } }, pTok);
ok(q.status === 200 && q.body.lead?.quote?.total === 1150000, `server computes quote total 1,150,000, ignores client's 5 (got ${q.body.lead?.quote?.total})`);
const bk2 = (await call('POST', '/bookings', { leadId: lead2.id, paymentMethod: 'M-Pesa' }, pTok)).body.booking || {};
ok(bk2.amountTZS === 1150000 && bk2.commissionTZS === 172500 && bk2.netPayoutTZS === 977500, `booking uses quote 1,150,000 / 172,500 / 977,500 (got ${bk2.amountTZS}/${bk2.commissionTZS}/${bk2.netPayoutTZS})`);

const lead3 = await mkLead(1, '2027-05-01');
const bk3 = (await call('POST', '/bookings', { leadId: lead3.id, paymentMethod: 'M-Pesa', amountTZS: 1, commissionTZS: 0, netPayoutTZS: 1 }, pTok)).body.booking || {};
ok(bk3.amountTZS === 900000 && bk3.commissionTZS === 135000, `client-sent amounts ignored (got ${bk3.amountTZS}/${bk3.commissionTZS})`);

let r = await call('GET', `/providers/${pid}/payout-settings`, null, pTok);
ok(r.status === 200 && r.body.payout === null, 'no payout account yet');
r = await call('GET', `/providers/${pid}/payout-settings`, null, tTok); ok(r.status === 403, 'tourist cannot read payout account ' + r.status);
r = await call('GET', `/providers/${pid}/payout-settings`, null, p2Tok); ok(r.status === 403, 'other operator cannot read it ' + r.status);
r = await call('GET', `/providers/${pid}/payout-settings`); ok(r.status === 401, 'signed-out cannot read it ' + r.status);
r = await call('PUT', `/providers/${pid}/payout-settings`, { rail: 'M-Pesa', account: '0754 123 456', accountName: 'Money Safaris Ltd', password: 'wrong' }, pTok); ok(r.status === 403, 'wrong password refused ' + r.status);
r = await call('PUT', `/providers/${pid}/payout-settings`, { rail: 'M-Pesa', account: '12345', accountName: 'X', password: 'Passw0rd#2026x' }, pTok); ok(r.status === 400, 'bad phone refused ' + r.status);
r = await call('PUT', `/providers/${pid}/payout-settings`, { rail: 'Bitcoin', account: '0754123456', accountName: 'X', password: 'Passw0rd#2026x' }, pTok); ok(r.status === 400, 'unknown network refused ' + r.status);
r = await call('PUT', `/providers/${pid}/payout-settings`, { rail: 'M-Pesa', account: '0754 123 456', accountName: 'Money Safaris Ltd', password: 'Passw0rd#2026x' }, pTok);
ok(r.status === 200 && r.body.payout?.account === '+255754123456', 'saves M-Pesa number in +255 form ' + r.body.payout?.account);
r = await call('PUT', `/providers/${pid}/payout-settings`, { rail: 'CRDB Bank', account: '0150-1234-5678', accountName: 'Thief', password: 'Passw0rd#2026x' }, p2Tok); ok(r.status === 403, 'other operator cannot change it ' + r.status);
r = await call('GET', `/providers/${pid}/payout-settings`, null, pTok); ok(r.body.payout?.rail === 'M-Pesa' && r.body.payout?.accountName === 'Money Safaris Ltd', 'reads back unchanged');
const pub = await call('GET', `/providers/${pid}`);
const cat = await call('GET', '/catalog');
ok(!JSON.stringify(pub.body).includes('754123456') && !JSON.stringify(cat.body).includes('754123456'), 'payout number not in public data');
const cfg = await call('GET', '/config'); ok(cfg.body.commissionRate === 0.15, 'config sends fee rate ' + cfg.body.commissionRate);
console.log(fails ? `${fails} FAILED` : 'ALL MONEY CHECKS PASSED');
process.exit(fails ? 1 : 0);
