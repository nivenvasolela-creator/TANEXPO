import crypto from 'crypto';
import type { Request } from 'express';
import { getPaymentGateway, type PaymentGateway } from '../config.js';

/**
 * A payment company ("gateway") as the rest of the app sees it. Each company's own API details
 * stay inside its adapter, so switching company means writing one new adapter, nothing else.
 */
export interface CollectionRequest {
  intentId: string; // our reference, sent to the company and echoed back in its callback
  amountTZS: number;
  msisdn: string; // +255XXXXXXXXX
  rail: MobileRail;
}
export interface PayoutRequest {
  payoutId: string;
  amountTZS: number;
  rail: string;
  account: string;
  accountName: string;
}
/** What a verified callback from the company means for us. */
export type GatewayEvent =
  | {
      kind: 'collection';
      eventKey: string; // unique per real-world event: used to ignore duplicates
      intentId: string;
      outcome: 'succeeded' | 'failed';
      amountTZS: number;
      gatewayRef: string;
      message?: string;
    }
  | {
      kind: 'payout';
      eventKey: string;
      payoutId: string;
      outcome: 'sent' | 'failed';
      gatewayRef: string;
      message?: string;
    };

export interface GatewayAdapter {
  readonly name: Exclude<PaymentGateway, 'none'>;
  /** Asks the traveler's phone to approve the payment. Resolves once the company accepted the request. */
  startCollection(req: CollectionRequest): Promise<{ gatewayRef: string }>;
  /**
   * Sends the operator's share. 'sent' = done now; 'pending' = the company will confirm in a callback.
   * Adapters that cannot pay out yet throw PayoutUnsupportedError, and the payout waits for a person.
   */
  startPayout(req: PayoutRequest): Promise<{ status: 'sent' | 'pending'; gatewayRef: string }>;
  /** Checks a callback really came from the company and turns it into an event, or returns null. */
  parseWebhook(req: Request): GatewayEvent | null | Promise<GatewayEvent | null>;
  /** Largest single payment the company accepts (TZS), if it has a limit. */
  readonly maxCollectionTZS?: number;
}

export class PayoutUnsupportedError extends Error {}
/** The company clearly said no (bad number, refused). Timeouts and network errors are NOT refusals:
 * the request may have reached the company, so the payment keeps waiting for its callback. */
export class GatewayRefusedError extends Error {}

export const MOBILE_RAILS = ['M-Pesa', 'Mixx by Yas', 'Airtel Money', 'HaloPesa'] as const;
export type MobileRail = (typeof MOBILE_RAILS)[number];

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** The secret part of the callback URL we register with the company: /api/payments/webhook/<gateway>/<token> */
export function webhookTokenMatches(token: string): boolean {
  const expected = (process.env.PAYMENTS_WEBHOOK_TOKEN || '').trim();
  return expected.length >= 24 && timingSafeEqualStr(token, expected);
}

// ---------------------------------------------------------------------------------------------
// Mock: behaves like a real company. The "phone approval" happens when someone calls
// /api/payments/mock/:id/approve (test mode only); the callback is HMAC-signed like real ones.
// ---------------------------------------------------------------------------------------------
const mockSecret = process.env.MOCK_PAYMENTS_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export function signMockPayload(raw: string): string {
  return crypto.createHmac('sha256', mockSecret).update(raw).digest('hex');
}

const mockAdapter: GatewayAdapter = {
  name: 'mock',
  async startCollection(req) {
    if (req.msisdn.endsWith('000000')) throw new GatewayRefusedError('Mock network: this number cannot receive payment requests');
    return { gatewayRef: `MOCK-C-${req.intentId}` };
  },
  async startPayout(req) {
    if (req.account.endsWith('999999')) throw new Error('Mock network: payout account rejected');
    return { status: 'sent', gatewayRef: `MOCK-P-${req.payoutId}` };
  },
  parseWebhook(req) {
    const raw: Buffer | undefined = (req as any).rawBody;
    const sig = String(req.get('x-mock-signature') || '');
    if (!raw || !sig || !timingSafeEqualStr(sig, signMockPayload(raw.toString('utf8')))) return null;
    const b = req.body || {};
    if (b.type === 'collection' && typeof b.intentId === 'string') {
      return {
        kind: 'collection',
        eventKey: `mock:${b.eventId}`,
        intentId: b.intentId,
        outcome: b.status === 'success' ? 'succeeded' : 'failed',
        amountTZS: Number(b.amount),
        gatewayRef: String(b.reference || ''),
        message: typeof b.message === 'string' ? b.message : undefined
      };
    }
    return null;
  }
};

// ---------------------------------------------------------------------------------------------
// AzamPay (Tanzania). Written from AzamPay's public API description; NOT yet run against their
// sandbox. Before PAYMENTS_MODE=live: run the sandbox checklist in docs/PAYMENTS.md.
// ---------------------------------------------------------------------------------------------
const AZAM_PROVIDER: Record<MobileRail, string> = {
  'M-Pesa': 'Mpesa',
  'Mixx by Yas': 'Tigo',
  'Airtel Money': 'Airtel',
  HaloPesa: 'Halopesa'
};

function azamUrls() {
  const prod = process.env.AZAMPAY_ENV === 'production';
  return {
    auth: prod ? 'https://authenticator.azampay.co.tz' : 'https://authenticator-sandbox.azampay.co.tz',
    api: prod ? 'https://checkout.azampay.co.tz' : 'https://sandbox.azampay.co.tz'
  };
}

let azamToken: { value: string; expiresAt: number } | null = null;
async function azamAccessToken(): Promise<string> {
  if (azamToken && azamToken.expiresAt > Date.now() + 60_000) return azamToken.value;
  // AzamPay matches the app name exactly, including spaces (a name registered as "TANEXPO " fails
  // as "TANEXPO"). Hosting dashboards often trim values, so try the name as given, trimmed, and
  // trimmed + one trailing space.
  const raw = process.env.AZAMPAY_APP_NAME || '';
  const names = [...new Set([raw, raw.trim(), `${raw.trim()} `])];
  let lastStatus = 0;
  for (const appName of names) {
    const res = await fetch(`${azamUrls().auth}/AppRegistration/GenerateToken`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        appName,
        clientId: process.env.AZAMPAY_CLIENT_ID,
        clientSecret: process.env.AZAMPAY_CLIENT_SECRET
      }),
      signal: AbortSignal.timeout(15_000)
    });
    lastStatus = res.status;
    const body: any = await res.json().catch(() => ({}));
    const token = body?.data?.accessToken;
    if (res.ok && typeof token === 'string') {
      const exp = Date.parse(body?.data?.expire || '');
      azamToken = { value: token, expiresAt: Number.isFinite(exp) ? exp : Date.now() + 30 * 60_000 };
      return token;
    }
    if (res.status !== 423) break; // 423 = wrong details: try the next spelling; anything else: stop
  }
  throw new Error(`AzamPay login failed (${lastStatus})`);
}

/**
 * AzamPay signs every callback with RSA (SHA-256, PKCS#1 v1.5) over
 * {utilityref}{externalreference}{transactionstatus}{operator}. The public key comes from
 * GET {api}/azampay/v1/public-key?format=Pem; it is cached for a day and re-fetched once if a
 * signature does not verify (key rotation).
 */
let azamPublicKey: { pem: string; fetchedAt: number } | null = null;
async function azamGetPublicKey(force = false): Promise<string> {
  const configured = (process.env.AZAMPAY_PUBLIC_KEY || '').replace(/\\n/g, '\n').trim();
  if (configured) return configured; // a key AzamPay gave you directly wins
  if (!force && azamPublicKey && Date.now() - azamPublicKey.fetchedAt < 24 * 3600_000) return azamPublicKey.pem;
  const token = await azamAccessToken();
  const res = await fetch(`${azamUrls().api}/azampay/v1/public-key?format=Pem`, {
    headers: {
      authorization: `Bearer ${token}`,
      ...(process.env.AZAMPAY_API_KEY ? { 'x-api-key': process.env.AZAMPAY_API_KEY } : {})
    },
    signal: AbortSignal.timeout(15_000)
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || typeof body?.publicKey !== 'string') throw new Error(`AzamPay public key unavailable (${res.status})`);
  azamPublicKey = { pem: body.publicKey, fetchedAt: Date.now() };
  return body.publicKey;
}

export function verifyAzamSignature(b: Record<string, unknown>, pem: string): boolean {
  const sig = typeof b.signature === 'string' ? b.signature : '';
  if (!sig) return false;
  const data = `${b.utilityref ?? ''}${b.externalreference ?? ''}${b.transactionstatus ?? ''}${b.operator ?? ''}`;
  try {
    return crypto.verify('sha256', Buffer.from(data, 'utf8'), { key: pem, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(sig, 'base64'));
  } catch {
    return false;
  }
}

async function azamSignatureOk(b: Record<string, unknown>): Promise<boolean> {
  const production = process.env.AZAMPAY_ENV === 'production';
  if (typeof b.signature !== 'string' || !b.signature) {
    // Production callbacks must be signed. The sandbox may omit it; the URL token still guards it.
    return !production;
  }
  let pem: string;
  try {
    pem = await azamGetPublicKey();
  } catch (err: any) {
    // Checked 2026-12-12: the sandbox does not serve /azampay/v1/public-key (404). In the sandbox
    // the secret URL token is then the guard; in production an unverifiable callback is refused
    // (AzamPay retries callbacks; set AZAMPAY_PUBLIC_KEY if they give you the key directly).
    console.warn(JSON.stringify({ evt: 'azampay_public_key_unavailable', production, error: String(err?.message || err).slice(0, 200) }));
    return !production;
  }
  if (verifyAzamSignature(b, pem)) return true;
  if (process.env.AZAMPAY_PUBLIC_KEY) return false;
  try {
    return verifyAzamSignature(b, await azamGetPublicKey(true)); // key may have rotated
  } catch {
    return false;
  }
}

const azamAdapter: GatewayAdapter = {
  name: 'azampay',
  maxCollectionTZS: 5_000_000, // AzamPay MNO checkout: "Value range: 0 to 5,000,000"
  async startCollection(req) {
    let token: string;
    try {
      token = await azamAccessToken();
    } catch (err: any) {
      // No login = the request was never sent: a definite failure, not "maybe it went through".
      throw new GatewayRefusedError(String(err?.message || err));
    }
    const res = await fetch(`${azamUrls().api}/azampay/mno/checkout`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        ...(process.env.AZAMPAY_API_KEY ? { 'x-api-key': process.env.AZAMPAY_API_KEY } : {})
      },
      body: JSON.stringify({
        accountNumber: req.msisdn.replace(/^\+/, ''),
        amount: req.amountTZS,
        currency: 'TZS',
        externalId: req.intentId,
        provider: AZAM_PROVIDER[req.rail]
      }),
      signal: AbortSignal.timeout(60_000) // the sandbox took 36-38 s per request on 2026-12-12
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || body?.success !== true) {
      const msg = typeof body?.message === 'string' ? body.message : `AzamPay refused the request (${res.status})`;
      // 5xx = AzamPay trouble: the request may still be processed, so do not call it a refusal.
      throw res.status >= 500 ? new Error(msg) : new GatewayRefusedError(msg);
    }
    return { gatewayRef: String(body?.transactionId || '') };
  },
  async startPayout() {
    // AzamPay has a disburse API, but it needs a checksum whose fields AzamPay gives each merchant.
    // Until that is confirmed with AzamPay, payouts wait for a person.
    throw new PayoutUnsupportedError('Automatic AzamPay payouts are not switched on yet');
  },
  async parseWebhook(req) {
    // Defences: secret token in the callback URL (checked by the route), RSA signature,
    // the reference must match one of our pending requests, and the amount must match.
    const b = (req.body || {}) as Record<string, unknown>;
    // utilityref carries our externalId; fall back to externalreference if AzamPay swaps them.
    const pick = (v: unknown) => (typeof v === 'string' && v.startsWith('pi_') ? v : '');
    const intentId = pick(b.utilityref) || pick(b.externalreference) || (typeof b.utilityref === 'string' ? b.utilityref : '');
    if (!intentId) return null;
    if (!(await azamSignatureOk(b))) return null;
    const status = String(b.transactionstatus || '').toLowerCase();
    const ref = String(b.reference || b.externalreference || b.transid || '');
    return {
      kind: 'collection',
      eventKey: `azampay:${ref || crypto.createHash('sha256').update(JSON.stringify(b)).digest('hex')}:${status}`,
      intentId,
      outcome: status === 'success' ? 'succeeded' : 'failed',
      amountTZS: Number(b.amount),
      gatewayRef: ref,
      message: typeof b.message === 'string' ? b.message : undefined
    };
  }
};

/** Can the server log in to AzamPay with its settings? Cached for 5 minutes. No secrets returned. */
let azamLoginCheck: { at: number; result: string } | null = null;
export async function checkAzamLogin(): Promise<string> {
  if (azamLoginCheck && Date.now() - azamLoginCheck.at < 5 * 60_000) return azamLoginCheck.result;
  let result = 'ok';
  try {
    azamToken = null;
    await azamAccessToken();
  } catch (err: any) {
    result = `failed: ${String(err?.message || err).slice(0, 120)}`;
  }
  azamLoginCheck = { at: Date.now(), result };
  return result;
}

export function getGatewayAdapter(): GatewayAdapter | null {
  const gw = getPaymentGateway();
  if (gw === 'mock') return mockAdapter;
  if (gw === 'azampay') return azamAdapter;
  return null;
}
