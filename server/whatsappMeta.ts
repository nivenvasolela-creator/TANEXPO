/*
 * Everything that talks to Meta's Graph API about the TANEXPO WhatsApp number itself: the API
 * address and version, plain-language meanings of Meta's error codes, the message templates
 * TANEXPO needs (submitted from the admin desk) and the admin health check.
 *
 * No business verification is needed for any of this: an unverified Meta business can use the
 * Cloud API with its own number and start conversations with up to 250 people a day, far more
 * than the 10-20 operators of the first launch.
 */

/** Meta retires Graph versions about two years after release (v21.0 stops on 2027-01-21). */
export const DEFAULT_GRAPH_VERSION = 'v25.0';

export function graphUrl(path: string): string {
  // WHATSAPP_GRAPH_URL exists only so the test suite can stand in for Meta.
  const base = (process.env.WHATSAPP_GRAPH_URL?.trim() || 'https://graph.facebook.com').replace(/\/+$/, '');
  const version = process.env.WHATSAPP_GRAPH_VERSION?.trim() || DEFAULT_GRAPH_VERSION;
  return `${base}/${version}/${path.replace(/^\/+/, '')}`;
}

export function waCredentials(): { phoneNumberId: string; accessToken: string; businessAccountId: string } {
  return {
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '',
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '',
    businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() || ''
  };
}

/** What Meta's most common WhatsApp error codes mean, and what to do about them. */
const META_ERRORS: Record<number, string> = {
  0: 'Meta could not log in with the access token. Make a new permanent System User token.',
  10: 'The access token is missing the whatsapp_business_messaging permission.',
  190: 'The access token has expired or is wrong. Use a permanent System User token, not the 24-hour test token.',
  200: 'The access token is missing a WhatsApp permission.',
  368: 'Meta has temporarily restricted this WhatsApp account. See WhatsApp Manager.',
  130429: 'Sending too fast for this number. It will recover by itself.',
  131026: 'The message could not be delivered: that number is not on WhatsApp, or the app is too old.',
  131030: 'That number is not on the allowed list. With Meta\'s free test number you must add each recipient under API Setup.',
  131031: 'This WhatsApp account is locked. See WhatsApp Manager.',
  131042: 'Meta needs a payment method for this message. Add a card in WhatsApp Manager > Payment settings.',
  131047: 'More than 24 hours since this operator last wrote to us, so only an approved template can be sent.',
  131048: 'Meta slowed this number down because of spam reports. Send fewer messages for a while.',
  131051: 'This kind of message is not supported.',
  131056: 'Too many messages to the same number in a short time.',
  132000: 'The template got the wrong number of values. The template text in Meta must match docs/WHATSAPP_SETUP.md exactly.',
  132001: 'That template does not exist in this language or is not approved yet. Check Admin > WhatsApp > Templates.',
  132005: 'A template value is too long.',
  132007: 'Meta refused the template wording.',
  132012: 'The template values are in the wrong format.',
  133010: 'The phone number is not registered with the Cloud API yet. Finish step 4 in docs/WHATSAPP_SETUP.md.'
};

export function explainMetaError(code: unknown, fallback?: unknown): string {
  const n = Number(code);
  if (Number.isFinite(n) && META_ERRORS[n]) return META_ERRORS[n];
  const text = String(fallback ?? '').replace(/\+?\d[\d\s-]{8,}\d/g, '[number]').slice(0, 160);
  return text || `Meta error ${Number.isFinite(n) ? n : 'unknown'}`;
}

export interface TemplateDef {
  name: string;
  category: 'UTILITY';
  example: string[];
  body: { en: string; sw: string };
}

/**
 * Templates are only used when an operator has not written to the TANEXPO number in the last 24
 * hours. Each value appears once ({{1}} .. {{n}}, in order) because Meta refuses repeated or
 * out-of-order variables, and no body starts or ends with a variable.
 */
export const REQUIRED_TEMPLATES: TemplateDef[] = [
  {
    name: 'tanexpo_new_lead',
    category: 'UTILITY',
    example: ['12', 'Sarah', '4', 'Serengeti 5-day safari', '2027-02-14', '12'],
    body: {
      en: 'New TANEXPO request #{{1}} from {{2}}: {{3}} guests, {{4}}, date {{5}}. Reply ACCEPT {{6}} to respond.',
      sw: 'Ombi jipya la TANEXPO #{{1}} kutoka kwa {{2}}: wageni {{3}}, {{4}}, tarehe {{5}}. Jibu KUBALI {{6}} kulishughulikia.'
    }
  },
  {
    name: 'tanexpo_weekly_digest',
    category: 'UTILITY',
    example: ['3', '1', '2'],
    body: {
      en: 'Your TANEXPO week: {{1}} new requests, {{2}} waiting for your reply, {{3}} trips in the next 7 days. Reply LEADS to see them.',
      sw: 'Wiki yako TANEXPO: maombi mapya {{1}}, {{2}} yanasubiri jibu lako, safari {{3}} ndani ya siku 7. Jibu MAOMBI kuyaona.'
    }
  },
  {
    name: 'tanexpo_reminder',
    category: 'UTILITY',
    example: ['request #12 from Sarah is still waiting for a reply'],
    body: {
      en: 'TANEXPO reminder: {{1}}. Reply LEADS to see your open requests.',
      sw: 'Kumbusho la TANEXPO: {{1}}. Jibu MAOMBI kuona maombi yaliyo wazi.'
    }
  }
];

async function graphFetch(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: any }> {
  const { accessToken } = waCredentials();
  try {
    const res = await fetch(graphUrl(path), {
      ...init,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...(init?.headers || {}) },
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    return { ok: false, status: 0, data: { error: { message: `Could not reach Meta: ${err?.name || 'network error'}` } } };
  }
}

function metaErr(r: { status: number; data: any }): string {
  return explainMetaError(r.data?.error?.code, r.data?.error?.error_user_msg || r.data?.error?.message || `HTTP ${r.status}`);
}

/** Admin health check: what is configured, what Meta says about the number, template approval. */
export async function whatsappHealth(): Promise<any> {
  const { phoneNumberId, accessToken, businessAccountId } = waCredentials();
  const appUrl = (process.env.APP_URL || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const config = {
    enabled: (process.env.WHATSAPP_ENABLED || '').trim().toLowerCase() === 'true',
    phoneNumberId: Boolean(phoneNumberId),
    accessToken: Boolean(accessToken),
    appSecret: Boolean(process.env.WHATSAPP_APP_SECRET?.trim()),
    verifyToken: Boolean(process.env.WHATSAPP_VERIFY_TOKEN?.trim()),
    businessAccountId: Boolean(businessAccountId),
    publicNumber: process.env.WHATSAPP_PUBLIC_NUMBER?.trim() || null,
    graphVersion: process.env.WHATSAPP_GRAPH_VERSION?.trim() || DEFAULT_GRAPH_VERSION,
    webhookUrl: appUrl ? `${appUrl}/api/whatsapp/webhook` : null
  };

  let phone: any = null;
  if (phoneNumberId && accessToken) {
    const r = await graphFetch(
      `${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`
    );
    phone = r.ok
      ? {
          ok: true,
          displayNumber: r.data.display_phone_number || null,
          name: r.data.verified_name || null,
          quality: r.data.quality_rating || null,
          codeVerification: r.data.code_verification_status || null,
          nameStatus: r.data.name_status || null
        }
      : { ok: false, error: metaErr(r) };
  }

  let templates: any = null;
  if (businessAccountId && accessToken) {
    const r = await graphFetch(
      `${encodeURIComponent(businessAccountId)}/message_templates?fields=name,language,status,category,rejected_reason&limit=200`
    );
    if (r.ok) {
      const found = Array.isArray(r.data?.data) ? r.data.data : [];
      templates = {
        ok: true,
        items: REQUIRED_TEMPLATES.flatMap((t) =>
          (['en', 'sw'] as const).map((lang) => {
            const m = found.find((f: any) => f?.name === t.name && f?.language === lang);
            return {
              name: t.name,
              lang,
              status: m ? String(m.status || 'UNKNOWN') : 'MISSING',
              ...(m?.rejected_reason && m.rejected_reason !== 'NONE' ? { reason: String(m.rejected_reason) } : {})
            };
          })
        )
      };
    } else {
      templates = { ok: false, error: metaErr(r) };
    }
  }

  return { config, phone, templates };
}

/** Submits every required template that Meta does not have yet. Meta reviews them, usually within minutes. */
export async function submitMissingTemplates(): Promise<{ results: any[]; error?: string }> {
  const { businessAccountId, accessToken } = waCredentials();
  if (!businessAccountId || !accessToken) {
    return { results: [], error: 'Set WHATSAPP_BUSINESS_ACCOUNT_ID and WHATSAPP_ACCESS_TOKEN on the server first.' };
  }
  const health = await whatsappHealth();
  if (!health.templates?.ok) return { results: [], error: health.templates?.error || 'Could not read templates from Meta.' };

  const results: any[] = [];
  for (const item of health.templates.items) {
    if (item.status !== 'MISSING') {
      results.push({ name: item.name, lang: item.lang, skipped: true, status: item.status });
      continue;
    }
    const def = REQUIRED_TEMPLATES.find((t) => t.name === item.name)!;
    const r = await graphFetch(`${encodeURIComponent(businessAccountId)}/message_templates`, {
      method: 'POST',
      body: JSON.stringify({
        name: def.name,
        language: item.lang,
        category: def.category,
        components: [{ type: 'BODY', text: def.body[item.lang as 'en' | 'sw'], example: { body_text: [def.example] } }]
      })
    });
    results.push(
      r.ok
        ? { name: def.name, lang: item.lang, ok: true, status: String(r.data?.status || 'PENDING') }
        : { name: def.name, lang: item.lang, ok: false, error: metaErr(r) }
    );
  }
  return { results };
}
