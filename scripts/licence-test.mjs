// Licence record: who may change it, validation, a changed number removes Verified, expired
// licences block verification and lose Verified on the daily run.
const B = process.env.BASE_URL || 'http://localhost:3099/api';
const ADMIN = { email: process.env.ADMIN_SEED_EMAIL || 'admin@tanexpo.tz', password: process.env.ADMIN_SEED_PASSWORD || 'AdminStrongPassword123!' };
let fails = 0;
let n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const call = async (method, p, body, token) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const ts = Date.now();
const reg = async (role, extra = {}) => {
  const r = await call('POST', '/auth/register', { name: role + ' L', email: `${role}${ts}${Math.floor(Math.random() * 1e6)}@ex.com`, password: 'Passw0rd#2026x', role, ...extra });
  if (!r.body.token) console.log('register failed', r.status, r.body);
  return r.body;
};
const day = (d) => new Date(Date.now() + 3 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
const provider = async (id) => ((await call('GET', '/catalog')).body.providers || []).find((p) => p.id === id);

const admin = (await call('POST', '/auth/login', { emailOrPhone: ADMIN.email, password: ADMIN.password })).body.token;
const P = await reg('provider', { providerProfile: { businessName: 'Licence Safaris', primaryCategory: 'safari', location: 'Arusha', talaLicense: 'TTB/TO/2026/001' } });
const pid = P.user?.providerProfile?.providerId;
const T = await reg('tourist');
const P2 = await reg('provider', { providerProfile: { businessName: 'Other Co', primaryCategory: 'safari', location: 'Arusha' } });
ok(Number.isInteger(pid), 'operator registered with a licence number');

let r = await call('PUT', `/admin/providers/${pid}/verify`, { verified: true }, admin);
ok(r.status === 200, 'admin verifies the operator');

r = await call('GET', `/providers/${pid}/licence`, null, T.token);
ok(r.status === 403, 'traveler cannot read the licence record');
r = await call('PUT', `/providers/${pid}/licence`, { licenceNumber: 'X-1', expiresOn: day(300) }, P2.token);
ok(r.status === 403, 'another operator cannot change it');

const L = (body) => call('PUT', `/providers/${pid}/licence`, body, P.token);
r = await L({ licenceNumber: 'TTB/TO/2026/001' });
ok(r.status === 400, 'expiry date required');
r = await L({ licenceNumber: 'TTB/TO/2026/001', expiresOn: '2026-02-31' });
ok(r.status === 400, '31 February refused: ' + r.status);
r = await L({ licenceNumber: 'TTB/TO/2026/001', expiresOn: 'soon' });
ok(r.status === 400, 'non-date refused');
r = await L({ licenceNumber: 'TTB/TO/2026/001', issuedOn: day(10), expiresOn: day(300) });
ok(r.status === 400, 'issue date in the future refused');
r = await L({ licenceNumber: 'TTB/TO/2026/001', issuedOn: day(-10), expiresOn: day(-20) });
ok(r.status === 400, 'expiry before issue refused');
r = await L({ licenceNumber: 'TTB/TO/2026/001', expiresOn: day(4000) });
ok(r.status === 400, 'expiry 11 years away refused');

r = await L({ licenceNumber: 'ttb/to/2026/001', authority: 'Tanzania Tourist Board', licenceClass: 'Tour operator', issuedOn: day(-30), expiresOn: day(335) });
ok(r.status === 200 && r.body.licence?.state === 'valid' && r.body.verificationRemoved === false, 'same number (any case) with expiry saved; stays Verified');
ok((await provider(pid))?.verified === true, 'still Verified in the public catalog');
r = await L({ licenceNumber: 'TTB/TO/2026/001', expiresOn: day(40) });
ok(r.body.licence?.state === 'expiring' && r.body.licence?.daysLeft === 40, 'expiring soon shown with days left');

r = await L({ licenceNumber: 'TTB/TO/2027/999', expiresOn: day(335) });
ok(r.status === 200 && r.body.verificationRemoved === true, 'a NEW licence number removes Verified until checked');
let p = await provider(pid);
ok(p?.verified === false && !(p.badges || []).includes('Verified Operator'), 'catalog shows not Verified, badge gone');
r = await call('PUT', `/admin/providers/${pid}/verify`, { verified: true }, admin);
ok(r.status === 200, 'admin checks it and verifies again');

// The old profile form cannot be used to swap the number and keep Verified
r = await call('PUT', `/providers/${pid}`, { talaLicense: 'SWAPPED-123' }, P.token);
p = await provider(pid);
ok(r.status === 200 && p?.verified === false, 'changing the number through the profile also removes Verified');
r = await call('GET', `/providers/${pid}/licence`, null, P.token);
ok(r.body.licence?.licenceNumber === 'SWAPPED-123', 'licence record follows the profile number');
await call('PUT', `/admin/providers/${pid}/verify`, { verified: true }, admin);

// Expiry
r = await call('PUT', `/providers/${pid}/licence`, { licenceNumber: 'SWAPPED-123', expiresOn: day(-1) }, admin);
ok(r.status === 200 && r.body.licence?.state === 'expired', 'admin records that the licence expired yesterday');
r = await call('POST', '/admin/whatsapp/run-jobs', {}, admin);
ok(r.status === 200 && r.body.summary?.licencesExpired >= 1, 'daily run finds the expired licence: ' + JSON.stringify(r.body.summary));
p = await provider(pid);
ok(p?.verified === false, 'expired licence removed Verified automatically');
r = await call('POST', '/admin/whatsapp/run-jobs', {}, admin);
ok(r.body.summary?.licencesExpired === 0, 'expiry handled only once');
r = await call('PUT', `/admin/providers/${pid}/verify`, { verified: true }, admin);
ok(r.status === 409 && /expired/.test(r.body.error || ''), 'admin cannot verify with an expired licence: ' + r.body.error);
r = await L({ licenceNumber: 'SWAPPED-123', expiresOn: day(365) });
ok(r.status === 200 && r.body.licence?.state === 'valid', 'operator adds the renewed expiry');
r = await call('PUT', `/admin/providers/${pid}/verify`, { verified: true }, admin);
ok(r.status === 200 && (await provider(pid))?.verified === true, 'verified again after renewal');

console.log(fails ? `${fails} of ${n} checks FAILED` : `${n}/${n} licence checks passed`);
process.exit(fails ? 1 : 0);
