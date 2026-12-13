import { Router, type Request, type Response } from 'express';
import { getDb, type DbQueryable } from './db.js';
import { requireAuth, catalogWriteLimiter } from './auth.js';
import { audit } from './migrations.js';
import { notifyProviderOnce } from './whatsapp.js';

/**
 * Operator licences. Tanzania's tourism licence categories and the issuing body's current name are
 * not yet confirmed by a lawyer (docs/STRATEGY_AUDIT.md, section B), so authority and class are
 * free text. What the server enforces:
 *   - only the business owner or an admin can change it;
 *   - changing the licence number of a Verified operator removes Verified until an admin checks again;
 *   - an admin cannot verify an operator whose recorded licence has expired;
 *   - reminders 60, 30 and 7 days before expiry (WhatsApp, if linked);
 *   - on the day after expiry, Verified is removed automatically and the operator is told.
 * providers.data.talaLicense keeps the number too, for older screens.
 */
export const licencesRouter = Router();

const REMIND_DAYS = [60, 30, 7];
const dateOk = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; // no 31 February
};
const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};
const darToday = (now = new Date()) => new Date(now.getTime() + 3 * 3600e3).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);

export function publicLicence(r: any, today = darToday()) {
  if (!r) return null;
  const daysLeft = r.expires_on ? daysBetween(today, r.expires_on) : null;
  return {
    authority: r.authority,
    licenceClass: r.licence_class,
    licenceNumber: r.licence_number,
    issuedOn: r.issued_on,
    expiresOn: r.expires_on,
    daysLeft,
    state: daysLeft === null ? 'no_expiry' : daysLeft < 0 ? 'expired' : daysLeft <= 60 ? 'expiring' : 'valid',
    updatedAt: r.updated_at
  };
}

/** Owner of this operator business, or an admin. Staff logins cannot change the licence. */
async function canManage(req: Request, providerId: number): Promise<boolean> {
  const user = req.authUser!;
  if (user.role === 'admin') return true;
  if (user.role !== 'provider' || user.staffOf) return false;
  const db = await getDb();
  const r = await db.query<any>('SELECT owner_user_id FROM providers WHERE id = $1', [providerId]);
  return r.rows[0]?.owner_user_id === user.id;
}

licencesRouter.get('/providers/:id/licence', requireAuth, async (req: Request, res: Response) => {
  const pid = Number(req.params.id);
  if (!Number.isInteger(pid) || pid <= 0 || !(await canManage(req, pid))) {
    res.status(403).json({ error: 'Only the business owner can see this' });
    return;
  }
  const db = await getDb();
  const r = await db.query<any>('SELECT * FROM provider_licences WHERE provider_id = $1', [pid]);
  res.json({ licence: publicLicence(r.rows[0]) });
});

licencesRouter.put('/providers/:id/licence', requireAuth, catalogWriteLimiter, async (req: Request, res: Response) => {
  const pid = Number(req.params.id);
  if (!Number.isInteger(pid) || pid <= 0 || !(await canManage(req, pid))) {
    res.status(403).json({ error: 'Only the business owner can change the licence' });
    return;
  }
  const body = req.body ?? {};
  const licenceNumber = clean(body.licenceNumber, 80);
  const authority = clean(body.authority, 120);
  const licenceClass = clean(body.licenceClass, 80);
  const issuedOn = body.issuedOn ? (dateOk(body.issuedOn) ? body.issuedOn : 'bad') : null;
  const expiresOn = body.expiresOn ? (dateOk(body.expiresOn) ? body.expiresOn : 'bad') : null;
  if (!licenceNumber || licenceNumber.length < 3) {
    res.status(400).json({ error: 'Enter the licence number' });
    return;
  }
  if (issuedOn === 'bad' || expiresOn === 'bad') {
    res.status(400).json({ error: 'Dates must be real dates' });
    return;
  }
  if (!expiresOn) {
    res.status(400).json({ error: 'Enter the date the licence expires' });
    return;
  }
  if (issuedOn && issuedOn > expiresOn) {
    res.status(400).json({ error: 'The licence cannot expire before it was issued' });
    return;
  }
  if (issuedOn && issuedOn > darToday()) {
    res.status(400).json({ error: 'The issue date cannot be in the future' });
    return;
  }
  if (daysBetween(darToday(), expiresOn) > 6 * 366) {
    res.status(400).json({ error: 'That expiry date is too far away; check it' });
    return;
  }
  try {
    const db = await getDb();
    const result = await db.transaction(async (tx) => {
      const p = await tx.query<any>('SELECT verified, verification_status, data FROM providers WHERE id = $1 FOR UPDATE', [pid]);
      if (!p.rows.length) return { status: 404, body: { error: 'Operator not found' } };
      const prev = (await tx.query<any>('SELECT * FROM provider_licences WHERE provider_id = $1', [pid])).rows[0];
      const previousNumber = prev?.licence_number ?? p.rows[0].data?.talaLicense ?? null;
      const numberChanged =
        !previousNumber || previousNumber === 'TALA-PENDING-REVIEW' ? false : previousNumber.toUpperCase() !== licenceNumber.toUpperCase();
      const isAdmin = req.authUser!.role === 'admin';
      const at = new Date().toISOString();
      await tx.query(
        `INSERT INTO provider_licences (provider_id, authority, licence_class, licence_number, issued_on, expires_on, updated_by, updated_at, last_reminder_days, expired_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, NULL)
         ON CONFLICT (provider_id) DO UPDATE SET authority = $2, licence_class = $3, licence_number = $4, issued_on = $5, expires_on = $6,
           updated_by = $7, updated_at = $8,
           last_reminder_days = CASE WHEN provider_licences.expires_on IS DISTINCT FROM $6 THEN NULL ELSE provider_licences.last_reminder_days END,
           expired_at = CASE WHEN provider_licences.expires_on IS DISTINCT FROM $6 THEN NULL ELSE provider_licences.expired_at END`,
        [pid, authority, licenceClass, licenceNumber, issuedOn, expiresOn, req.authUser!.id, at]
      );
      let unverified = false;
      const data = { ...(p.rows[0].data || {}), talaLicense: licenceNumber };
      if (numberChanged && p.rows[0].verified && !isAdmin) {
        // A new licence number has to be checked again before the operator shows as Verified.
        unverified = true;
        data.verified = false;
        data.badges = (data.badges || []).filter((b: string) => b !== 'Verified Operator');
        await tx.query(`UPDATE providers SET verified = FALSE, verification_status = 'under_review', data = $1 WHERE id = $2`, [JSON.stringify(data), pid]);
      } else {
        await tx.query('UPDATE providers SET data = $1 WHERE id = $2', [JSON.stringify(data), pid]);
      }
      await audit(tx, {
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'licence.updated',
        entity: 'provider_licence',
        entityId: pid,
        providerId: pid,
        detail: { numberChanged, expiresOn, unverified }
      });
      const row = (await tx.query<any>('SELECT * FROM provider_licences WHERE provider_id = $1', [pid])).rows[0];
      return { status: 200, body: { licence: publicLicence(row), verificationRemoved: unverified } };
    });
    res.status(result.status).json(result.body);
  } catch (err: any) {
    console.error('Licence update failed:', err?.message || 'unknown');
    res.status(500).json({ error: 'Could not save the licence' });
  }
});

/** For the admin verify screen: is the recorded licence expired? */
export async function licenceBlocksVerification(q: DbQueryable, providerId: number): Promise<string | null> {
  const r = await q.query<any>('SELECT expires_on FROM provider_licences WHERE provider_id = $1', [providerId]);
  const exp = r.rows[0]?.expires_on;
  if (exp && exp < darToday()) return `The recorded licence expired on ${exp}. Ask the operator to update it first.`;
  return null;
}

/**
 * Daily: reminders before expiry, and Verified removed once a licence has expired.
 * Expiry is applied whatever the hour; reminders follow the usual WhatsApp quiet hours.
 */
export async function runLicenceJobs(now = new Date()): Promise<{ reminders: number; expired: number }> {
  const db = await getDb();
  const today = darToday(now);
  let reminders = 0;
  let expired = 0;
  const rows = (await db.query<any>(`SELECT * FROM provider_licences WHERE expires_on IS NOT NULL`)).rows;
  for (const r of rows) {
    const pid = Number(r.provider_id);
    const days = daysBetween(today, r.expires_on);
    if (days < 0 && !r.expired_at) {
      const changed = await db.transaction(async (tx) => {
        const p = await tx.query<any>('SELECT verified, data FROM providers WHERE id = $1 FOR UPDATE', [pid]);
        if (!p.rows.length) return false;
        const data = { ...(p.rows[0].data || {}), verified: false };
        data.badges = (data.badges || []).filter((b: string) => b !== 'Verified Operator' && b !== 'TALA Licensed');
        if (p.rows[0].verified) {
          await tx.query(`UPDATE providers SET verified = FALSE, verification_status = 'licence_expired', data = $1 WHERE id = $2`, [
            JSON.stringify(data),
            pid
          ]);
        }
        await tx.query('UPDATE provider_licences SET expired_at = $1 WHERE provider_id = $2', [now.toISOString(), pid]);
        await audit(tx, { action: 'licence.expired', entity: 'provider_licence', entityId: pid, providerId: pid, detail: { expiresOn: r.expires_on, wasVerified: Boolean(p.rows[0].verified) } });
        return true;
      });
      if (changed) {
        expired += 1;
        await notifyProviderOnce({
          notificationKey: `licence_expired:${pid}:${r.expires_on}`,
          providerId: pid,
          ignoreQuietHours: false,
          body: (lang) =>
            lang === 'sw'
              ? `Leseni yako (${r.licence_number}) imeisha muda tarehe ${r.expires_on}, hivyo alama ya "Verified" imeondolewa. Weka leseni mpya kwenye TANEXPO > Wasifu.`
              : `Your licence (${r.licence_number}) expired on ${r.expires_on}, so the Verified badge was removed. Add the renewed licence in TANEXPO > Profile.`,
          template: (lang) => ({
            name: 'tanexpo_reminder',
            lang,
            params: [lang === 'sw' ? 'leseni yako imeisha muda; weka leseni mpya kwenye TANEXPO' : 'your licence has expired; add the renewed licence in TANEXPO']
          })
        }).catch(() => undefined);
      }
      continue;
    }
    // The nearest reminder step not yet sent (60, then 30, then 7 days before).
    const step = REMIND_DAYS.filter((d) => days >= 0 && days <= d).sort((a, b) => a - b)[0];
    if (step === undefined || (r.last_reminder_days !== null && Number(r.last_reminder_days) <= step)) continue;
    const result = await notifyProviderOnce({
      notificationKey: `licence_reminder:${pid}:${r.expires_on}:${step}`,
      providerId: pid,
      body: (lang) =>
        lang === 'sw'
          ? `Kumbusho: leseni yako (${r.licence_number}) inaisha tarehe ${r.expires_on} (siku ${days}). Ihuishe mapema na uweke tarehe mpya kwenye TANEXPO > Wasifu ili alama ya "Verified" ibaki.`
          : `Reminder: your licence (${r.licence_number}) expires on ${r.expires_on} (${days} day${days === 1 ? '' : 's'}). Renew it in time and add the new date in TANEXPO > Profile to keep your Verified badge.`,
      template: (lang) => ({
        name: 'tanexpo_reminder',
        lang,
        params: [lang === 'sw' ? `leseni yako inaisha tarehe ${r.expires_on}` : `your licence expires on ${r.expires_on}`]
      })
    }).catch(() => ({ sent: false }));
    if (result.sent) {
      reminders += 1;
      await db.query('UPDATE provider_licences SET last_reminder_days = $1 WHERE provider_id = $2', [step, pid]);
    }
  }
  return { reminders, expired };
}
