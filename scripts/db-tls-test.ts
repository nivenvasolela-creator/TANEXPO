// Database TLS rules (server/db.ts postgresPoolPlan). The fallback itself (server keeps running on
// an unchecked connection and reports it) was run against a real Postgres with its own CA; see
// docs/STRATEGY_AUDIT.md. Run: npx tsx scripts/db-tls-test.ts
import { X509Certificate } from 'crypto';
import { postgresPoolPlan, isTlsVerificationError } from '../server/db.js';
import { SUPABASE_ROOT_CA_2021 } from '../server/supabaseCa.js';

let passed = 0;
const ok = (cond: unknown, name: string) => {
  if (!cond) {
    console.error('FAIL:', name);
    process.exit(1);
  }
  passed++;
};
const clear = () => {
  delete process.env.DATABASE_CA_CERT;
  delete process.env.DATABASE_SSL_VERIFY;
  delete process.env.DATABASE_SSL_STRICT;
};

const cert = new X509Certificate(SUPABASE_ROOT_CA_2021);
ok(cert.subject.includes('Supabase Root 2021 CA') && cert.ca, 'bundled Supabase CA parses and is a CA');
ok(
  cert.fingerprint256 === '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA',
  'bundled Supabase CA has the published fingerprint'
);
ok(new Date(cert.validTo).getTime() > Date.now() + 90 * 864e5, 'Supabase CA valid for at least 90 more days');

clear();
const supa = postgresPoolPlan('postgres://u:p@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require');
ok((supa.config.ssl as any)?.rejectUnauthorized === true && (supa.config.ssl as any)?.ca === SUPABASE_ROOT_CA_2021, 'Supabase pooler host is verified with the Supabase CA');
ok(supa.tls.source === 'supabase-ca' && supa.mayFallBack, 'Supabase: verified, may fall back');
ok(!String(supa.config.connectionString).includes('sslmode'), 'sslmode removed from the driver URL');
ok(postgresPoolPlan('postgres://u:p@db.abcd.supabase.co:5432/postgres').tls.source === 'supabase-ca', 'direct Supabase host also uses the Supabase CA');
ok(postgresPoolPlan('postgres://u:p@evilsupabase.com:5432/x').tls.source === 'system-ca', 'look-alike host is not treated as Supabase');

const other = postgresPoolPlan('postgres://u:p@db.example.net:5432/x');
ok((other.config.ssl as any)?.rejectUnauthorized === true && other.tls.source === 'system-ca', 'other hosts verified with system CAs');

ok(postgresPoolPlan('postgres://u:p@127.0.0.1:5432/x').config.ssl === false, 'local database: no TLS');
ok(postgresPoolPlan('postgres://u:p@db.example.net:5432/x?sslmode=disable').config.ssl === false, 'sslmode=disable respected');

process.env.DATABASE_SSL_STRICT = 'true';
ok(!postgresPoolPlan('postgres://u:p@x.pooler.supabase.com/p').mayFallBack, 'strict mode never falls back');
clear();

process.env.DATABASE_CA_CERT = '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----';
const explicit = postgresPoolPlan('postgres://u:p@x.pooler.supabase.com/p');
ok(explicit.tls.source === 'DATABASE_CA_CERT' && !explicit.mayFallBack, 'explicit CA is strict');
clear();

process.env.DATABASE_SSL_VERIFY = 'off';
const off = postgresPoolPlan('postgres://u:p@x.pooler.supabase.com/p');
ok((off.config.ssl as any)?.rejectUnauthorized === false && off.tls.mode === 'unverified', 'DATABASE_SSL_VERIFY=off: encrypted, unchecked');
clear();

const insecure = postgresPoolPlan('postgres://u:p@x.pooler.supabase.com/p', { insecure: true });
ok((insecure.config.ssl as any)?.rejectUnauthorized === false, 'fallback pool keeps TLS on');

ok(isTlsVerificationError({ code: 'SELF_SIGNED_CERT_IN_CHAIN' }), 'self-signed chain is a TLS error');
ok(isTlsVerificationError({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' }), 'hostname mismatch is a TLS error');
ok(!isTlsVerificationError({ code: '28P01', message: 'password authentication failed' }), 'wrong password is NOT a TLS error (no fallback)');
ok(!isTlsVerificationError({ code: 'ECONNREFUSED' }), 'connection refused is NOT a TLS error');


// Production never downgrades.
clear();
process.env.NODE_ENV = 'production';
ok(!postgresPoolPlan('postgres://u:p@x.pooler.supabase.com/p').mayFallBack, 'production: Supabase never falls back');
ok(!postgresPoolPlan('postgres://u:p@db.example.net:5432/x').mayFallBack, 'production: other hosts never fall back');
process.env.DATABASE_SSL_VERIFY = 'off';
let threw = false;
try { postgresPoolPlan('postgres://u:p@x.pooler.supabase.com/p'); } catch { threw = true; }
ok(threw, 'production: DATABASE_SSL_VERIFY=off is refused');
ok(postgresPoolPlan('postgres://u:p@127.0.0.1:5432/x').config.ssl === false, 'production: local database still allowed');
clear();
threw = false;
try { postgresPoolPlan('postgres://u:p@db.example.net:5432/x?sslmode=disable'); } catch { threw = true; }
ok(threw, 'production: remote sslmode=disable is refused');
const prodInsecure = postgresPoolPlan('postgres://u:p@x.pooler.supabase.com/p', { insecure: true });
ok((prodInsecure.config.ssl as any)?.rejectUnauthorized === true, 'production: an insecure pool cannot be built for a remote database');
delete process.env.NODE_ENV;

console.log(`${passed}/${passed} database TLS checks passed`);
