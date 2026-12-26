import express, { Request, Response } from 'express';
import crypto from 'crypto';
import zlib from 'zlib';
import { getDb } from './db.js';
import {
  hashPassword,
  verifyPassword,
  generateToken,
  hashSessionToken,
  getSessionExpiryIso,
  getAuthUser,
  requireAuth,
  requireRole,
  loginRateLimiter,
  loginAccountRateLimiter,
  loginAccountGlobalLimiter,
  registerRateLimiter,
  leadCreateLimiter,
  messageLimiter,
  reviewLimiter,
  passwordCheckLimiter,
  catalogWriteLimiter
} from './auth.js';
import {
  getPaymentsMode,
  getPaymentGateway,
  isSeedDemoCatalogEnabled,
  isWhatsAppEnabled,
  getDarTodayStr,
  getGeoapifyKey
} from './config.js';
import { normalizePhone, isPlausibleEmail } from './phone.js';
import { whatsappRouter, notifyOperatorNewLead } from './whatsapp.js';
import { runScheduledJobs } from './scheduler.js';
import { mediaRouter, removeListingMediaFiles } from './media.js';
import {
  initialProviders,
  initialListings,
  initialLeads,
  initialBookings,
  initialReviews,
  initialTransactions
} from '../src/data/initialData.js';
import { estimateTripTZS } from '../src/utils/pricing.js';
import { commissionRateFor, getFreeCommissionRate, maybeEnrollFounding, planLimits } from './billing.js';
import { twoFactorRouter, checkTotp, requireTotpIfEnabled } from './totp.js';
import { businessRouter } from './business.js';
import { offlinePaymentsRouter } from './offlinePayments.js';
import { licencesRouter, licenceBlocksVerification } from './licences.js';
import { backupKeyConfigured, createBackup, encryptBackup } from './backup.js';
import { audit } from './migrations.js';
import { errorsRouter } from './errors.js';
import { smartRouter, cleanTouristPatch } from './smart.js';
import { bookingPaid, createCancellationRefund } from './payments/service.js';
import { daysUntilTrip, refundShare, refundSplit, type CancelledBy } from '../src/utils/billing.js';
import { paymentsRouter } from './payments/routes.js';
import { releaseWaitingPayouts } from './payments/service.js';

export const apiRouter = express.Router();

const VALID_CATEGORIES = new Set(['safari', 'beach', 'mountain', 'culture', 'city', 'marine', 'cycling', 'art', 'food']);
const VALID_LEAD_STATUSES = new Set(['New', 'Contacted', 'Negotiating', 'Booked', 'Lost']);
const VALID_BOOKING_STATUSES = new Set(['Upcoming', 'Completed', 'Cancelled']);
const VALID_PAYMENT_RAILS = new Set([
  'M-Pesa',
  'Tigo Pesa',
  'Mixx by Yas',
  'Airtel Money',
  'HaloPesa',
  'CRDB Bank',
  'NMB Bank'
]);
const VALID_VERIFICATION_STATUSES = new Set([
  'application_submitted',
  'under_review',
  'tanexpo_verified',
  'incomplete'
]);

function isNonEmptyString(val: unknown, maxLen = 500): val is string {
  return typeof val === 'string' && val.trim().length > 0 && val.trim().length <= maxLen;
}

function isOptionalString(val: unknown, maxLen = 2000): boolean {
  return val === undefined || val === null || (typeof val === 'string' && val.length <= maxLen);
}

function parsePositiveInt(val: unknown): number | null {
  const num = Number(val);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function isValidEmail(val: string): boolean {
  return isPlausibleEmail(val);
}

function getUserProviderId(user: NonNullable<Request['authUser']>): number | null {
  const pid = user.providerProfile?.providerId;
  return parsePositiveInt(pid);
}

const textField = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.length <= max ? v.trim() : undefined;
const textList = (v: unknown, maxItems: number, maxLen: number): string[] | undefined =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && !!x.trim() && x.length <= maxLen).map((x) => x.trim()).slice(0, maxItems)
    : undefined;

/**
 * Only the fields the business-profile form edits, each with a length limit. Anything else the
 * browser sends (junk, or fields the server manages: providerId, verification, WhatsApp link,
 * consent dates, staff flag) is dropped, so a profile cannot be used to fill the database.
 */
function cleanProviderPatch(pp: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!pp || typeof pp !== 'object') return out;
  const set = (k: string, v: unknown) => {
    if (v !== undefined) out[k] = v;
  };
  set('businessName', textField(pp.businessName, 120) || undefined);
  set('legalName', textField(pp.legalName, 140));
  set('providerTypes', textList(pp.providerTypes, 10, 60));
  if (VALID_CATEGORIES.has(pp.primaryCategory)) out.primaryCategory = pp.primaryCategory;
  set('location', textField(pp.location, 100));
  set('region', textField(pp.region, 120));
  set('phone', textField(pp.phone, 40));
  set('email', textField(pp.email, 120));
  set('talaLicense', textField(pp.talaLicense, 80));
  if (Number.isFinite(Number(pp.setupCompleteness))) out.setupCompleteness = Math.max(0, Math.min(100, Math.round(Number(pp.setupCompleteness))));
  set('about', textField(pp.about, 2500));
  set('fleetInfo', textField(pp.fleetInfo, 400));
  set('languages', textList(pp.languages, 10, 40));
  if (typeof pp.showContactAfterBooking === 'boolean') out.showContactAfterBooking = pp.showContactAfterBooking;
  return out;
}

/** Ends every session of a user except the one making the request (after a password or email change). */
async function endOtherSessions(userId: string, keepToken: string | undefined): Promise<void> {
  const db = await getDb();
  if (keepToken) {
    await db.query('DELETE FROM app_sessions WHERE user_id = $1 AND token <> $2', [userId, hashSessionToken(keepToken)]);
  } else {
    await db.query('DELETE FROM app_sessions WHERE user_id = $1', [userId]);
  }
  await db.query('DELETE FROM event_tickets WHERE session_hash NOT IN (SELECT token FROM app_sessions)').catch(() => undefined);
}

/** The Free plan allows a few active packages; Pro and Business are unlimited. */
async function packageLimitError(providerId: number, exceptListingId: number | null): Promise<string | null> {
  const db = await getDb();
  const limits = await planLimits(db, providerId);
  if (limits.maxActivePackages === null) return null;
  const r = await db.query<any>(
    `SELECT COUNT(*)::int AS n FROM listings WHERE provider_id = $1 AND COALESCE(data->>'active', 'true') <> 'false' AND id <> $2`,
    [providerId, exceptListingId ?? 0]
  );
  if (Number(r.rows[0]?.n || 0) < limits.maxActivePackages) return null;
  return `The Free plan includes ${limits.maxActivePackages} active packages. Pause one, or upgrade to Pro for unlimited packages.`;
}

/** Every package (active or paused) can hold photos and videos: a ceiling per operator. */
const MAX_PACKAGES_PER_OPERATOR = 60;

function isFutureBookingDate(dateStr: unknown): boolean {
  if (typeof dateStr !== 'string') return false;
  const trimmed = dateStr.trim();
  if (!trimmed) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed > getDarTodayStr();
  }
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) return false;
  const darTodayEndMs = Date.parse(`${getDarTodayStr()}T23:59:59+03:00`);
  return parsedMs > darTodayEndMs;
}

async function getViewerPermittedProviderIds(req: Request): Promise<Set<number> | 'all'> {
  const authUser = await getAuthUser(req);
  if (!authUser) return new Set();
  if (authUser.role === 'admin') return 'all';

  const permitted = new Set<number>();
  if (authUser.role === 'provider') {
    const pid = getUserProviderId(authUser);
    if (pid) permitted.add(pid);
  }
  if (authUser.role === 'tourist') {
    const db = await getDb();
    const res = await db.query<any>(
      `SELECT DISTINCT provider_id FROM bookings WHERE tourist_user_id = $1 AND status <> 'Cancelled'`,
      [authUser.id]
    );
    for (const row of res.rows) {
      const pid = Number(row.provider_id);
      if (Number.isInteger(pid) && pid > 0) permitted.add(pid);
    }
  }
  return permitted;
}

function sanitizeProviderForViewer(provider: any, permittedIds: Set<number> | 'all'): any {
  if (!provider || typeof provider !== 'object') return provider;
  const showAfterBooking = provider.showContactAfterBooking !== false;
  if (!showAfterBooking) {
    return { ...provider, showContactAfterBooking: false };
  }
  if (permittedIds === 'all' || permittedIds.has(Number(provider.id))) {
    return { ...provider, showContactAfterBooking: true };
  }
  return {
    ...provider,
    phone: '',
    email: '',
    showContactAfterBooking: true
  };
}

/**
 * Public catalog with hidden operators removed. An admin can hide an operator (spam, test
 * accounts, a licence problem): they disappear from the public site with their packages and
 * reviews, but their data stays. Admins, the owner and travelers with a booking still see them.
 */
function buildVisibleCatalog(
  providerRows: any[],
  listingRows: any[],
  reviewRows: any[],
  permittedIds: Set<number> | 'all'
) {
  const hiddenIds = new Set<number>();
  for (const r of providerRows) {
    const pid = Number(r.data?.id);
    if (r.data?.hidden === true && permittedIds !== 'all' && !permittedIds.has(pid)) hiddenIds.add(pid);
  }
  return {
    providers: providerRows
      .filter((r) => !hiddenIds.has(Number(r.data?.id)))
      .map((r) => sanitizeProviderForViewer(r.data, permittedIds)),
    listings: listingRows.map((r) => r.data).filter((l) => !hiddenIds.has(Number(l?.providerId))),
    reviews: reviewRows.map((r) => r.data).filter((rv) => !hiddenIds.has(Number(rv?.providerId)))
  };
}

// --- AUTHENTICATION ROUTES ---

// Register Tourist or Provider (never Admin)
apiRouter.post('/auth/register', registerRateLimiter, async (req: Request, res: Response) => {
  try {
    const { email, phone, password, name, role, touristProfile, providerProfile } = req.body ?? {};

    if (!isNonEmptyString(name, 120)) {
      res.status(400).json({ error: 'Name is required (max 120 characters)' });
      return;
    }

    if (role === 'admin') {
      res.status(403).json({ error: 'Admin accounts cannot be registered via API' });
      return;
    }

    if (role !== 'tourist' && role !== 'provider') {
      res.status(400).json({ error: 'Role must be either tourist or provider' });
      return;
    }

    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password is required and must be at least 8 characters' });
      return;
    }

    const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
    const rawPhone = typeof phone === 'string' && phone.trim() ? phone.trim() : null;
    let normalizedPhone: string | null = null;

    if (rawPhone) {
      normalizedPhone = normalizePhone(rawPhone);
      if (!normalizedPhone) {
        res.status(400).json({ error: 'Invalid phone number format. Use +255XXXXXXXXX or 07XXXXXXXX.' });
        return;
      }
    }

    if (!normalizedEmail && !normalizedPhone) {
      res.status(400).json({ error: 'Email or phone number is required' });
      return;
    }

    if (normalizedEmail && !isValidEmail(normalizedEmail)) {
      res.status(400).json({ error: 'Invalid email format' });
      return;
    }

    const db = await getDb();

    if (normalizedEmail) {
      const existing = await db.query<any>(
        'SELECT id FROM users WHERE LOWER(email) = $1',
        [normalizedEmail]
      );
      if (existing.rows.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }
    }

    if (normalizedPhone) {
      const existingPhone = await db.query<any>(
        'SELECT id FROM users WHERE phone = $1',
        [normalizedPhone]
      );
      if (existingPhone.rows.length > 0) {
        res.status(409).json({ error: 'An account with this phone number already exists' });
        return;
      }
    }

    const userId = 'usr_' + crypto.randomUUID();
    const pwdHash = await hashPassword(password);
    const createdAt = new Date().toISOString();

    let sanitizedTouristProfile = null;
    let sanitizedProviderProfile = null;
    let newProviderInsert: ((tx: any) => Promise<void>) | null = null;

    const legalConsentAt = (req.body as any)?.acceptedLegalTerms === true ? createdAt : undefined;

    if (role === 'tourist') {
      const tp = touristProfile && typeof touristProfile === 'object' ? touristProfile : {};
      sanitizedTouristProfile = {
        touristType: tp.touristType === 'domestic' ? 'domestic' : 'international',
        homeCountry: isNonEmptyString(tp.homeCountry, 80) ? tp.homeCountry.trim() : 'Tanzania',
        preferredCurrency: tp.preferredCurrency === 'TZS' ? 'TZS' : 'USD',
        preferredLanguage: tp.preferredLanguage === 'sw' ? 'sw' : 'en',
        travelParty: ['solo', 'couple', 'family', 'group'].includes(tp.travelParty)
          ? tp.travelParty
          : 'couple',
        interests: textList(tp.interests, 10, 40) || ['safari'],
        ...(legalConsentAt ? { legalConsentAt } : {}),
        ...(tp.budgetPreference && ['budget', 'midrange', 'luxury'].includes(tp.budgetPreference)
          ? { budgetPreference: tp.budgetPreference }
          : {})
      };
    }

    if (role === 'provider') {
      const pp = providerProfile && typeof providerProfile === 'object' ? providerProfile : {};
      const category = VALID_CATEGORIES.has(pp.primaryCategory) ? pp.primaryCategory : 'safari';
      const businessName = isNonEmptyString(pp.businessName, 120)
        ? pp.businessName.trim()
        : name.trim();
      const location = isNonEmptyString(pp.location, 100) ? pp.location.trim() : 'Arusha';
      const region = isNonEmptyString(pp.region, 120) ? pp.region.trim() : 'Northern Circuit';
      const talaLicense = isNonEmptyString(pp.talaLicense, 80)
        ? pp.talaLicense.trim()
        : undefined;

      // Server-generated unique provider ID (>= 100); ignore any client-supplied providerId
      const nextIdRes = await db.query<any>(
        "SELECT nextval('providers_id_seq')::int AS next_id"
      );
      const pId = Number(nextIdRes.rows[0]?.next_id || 100);

      // New providers ALWAYS start unverified; only admin can verify
      const initialVerificationStatus = talaLicense ? 'application_submitted' : 'incomplete';

      const showContactAfterBooking = pp.showContactAfterBooking === false ? false : true;
      const publicPhone = isNonEmptyString(pp.publicPhone, 40) ? (normalizePhone(pp.publicPhone) || pp.publicPhone.trim()) : '';
      const publicEmail = isNonEmptyString(pp.publicEmail, 120) && isValidEmail(pp.publicEmail) ? pp.publicEmail.trim().toLowerCase() : '';

      sanitizedProviderProfile = {
        businessName,
        legalName: isNonEmptyString(pp.legalName, 140) ? pp.legalName.trim() : `${businessName} Ltd.`,
        providerTypes: textList(pp.providerTypes, 10, 60) || ['Tour operator'],
        primaryCategory: category,
        location,
        region,
        phone: publicPhone,
        email: publicEmail,
        showContactAfterBooking,
        talaLicense,
        verificationStatus: initialVerificationStatus,
        setupCompleteness: talaLicense ? 85 : 65,
        about: isNonEmptyString(pp.about, 2000) ? pp.about.trim() : '',
        fleetInfo: isNonEmptyString(pp.fleetInfo, 300) ? pp.fleetInfo.trim() : undefined,
        languages: textList(pp.languages, 10, 40)?.length ? textList(pp.languages, 10, 40)! : ['English', 'Swahili'],
        ...(legalConsentAt ? { legalConsentAt } : {}),
        providerId: pId
      };

      const newProviderObj = {
        id: pId,
        category,
        name: businessName,
        tagline: `${region} Tour Operator`,
        location,
        region,
        rating: 5.0,
        reviewsCount: 0,
        tripsCompleted: 0,
        verified: false,
        talaLicense: talaLicense || 'TALA-PENDING-REVIEW',
        languages: sanitizedProviderProfile.languages,
        about:
          sanitizedProviderProfile.about ||
          `Welcome to ${businessName}. Licensed Tanzanian tourism operator.`,
        phone: publicPhone,
        email: publicEmail,
        showContactAfterBooking,
        establishedYear: new Date().getFullYear(),
        badges: [
          'Newly Registered',
          talaLicense ? 'TALA Application Submitted' : 'Verification Pending'
        ],
        officeAddress: `${location}, ${region}, Tanzania`
      };

      newProviderInsert = async (tx: any) => {
        await tx.query(
          `INSERT INTO providers (id, category, name, owner_user_id, verified, verification_status, data)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            pId,
            newProviderObj.category,
            newProviderObj.name,
            userId,
            false,
            initialVerificationStatus,
            JSON.stringify(newProviderObj)
          ]
        );
        await maybeEnrollFounding(tx, pId);
      };
    }

    // The business and its owner's account are created together or not at all.
    await db.transaction(async (tx) => {
    if (newProviderInsert) await newProviderInsert(tx);
    await tx.query(
      `INSERT INTO users (id, email, phone, password_hash, name, role, tourist_profile, provider_profile, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        userId,
        normalizedEmail,
        normalizedPhone,
        pwdHash,
        name.trim(),
        role,
        sanitizedTouristProfile ? JSON.stringify(sanitizedTouristProfile) : null,
        sanitizedProviderProfile ? JSON.stringify(sanitizedProviderProfile) : null,
        createdAt
      ]
    );
    });

    const token = generateToken();
    const tokenHash = hashSessionToken(token);
    const expiresAt = getSessionExpiryIso();
    await db.query(
      'INSERT INTO app_sessions (token, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
      [tokenHash, userId, createdAt, expiresAt]
    );

    const user = {
      id: userId,
      email: normalizedEmail || undefined,
      phone: normalizedPhone || undefined,
      name: name.trim(),
      role,
      touristProfile: sanitizedTouristProfile || undefined,
      providerProfile: sanitizedProviderProfile || undefined,
      createdAt
    };

    res.status(201).json({ token, user });
  } catch (err: any) {
    console.error('Error in /api/auth/register:', err?.message || 'unknown error');
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Login with email/phone + required password
apiRouter.post('/auth/login', loginRateLimiter, loginAccountGlobalLimiter, loginAccountRateLimiter, async (req: Request, res: Response) => {
  try {
    const { emailOrPhone, password } = req.body ?? {};

    if (!isNonEmptyString(emailOrPhone, 150) || typeof password !== 'string' || password.length === 0) {
      res.status(400).json({ error: 'Email or phone and password are required' });
      return;
    }

    const db = await getDb();
    const trimmed = emailOrPhone.trim();
    const isEmailInput = trimmed.includes('@');
    let userRes;

    if (isEmailInput) {
      userRes = await db.query<any>(
        'SELECT * FROM users WHERE LOWER(email) = $1',
        [trimmed.toLowerCase()]
      );
    } else {
      const normalizedPhone = normalizePhone(trimmed);
      if (!normalizedPhone) {
        await verifyPassword(password, null);
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }
      userRes = await db.query<any>(
        'SELECT * FROM users WHERE phone = $1',
        [normalizedPhone]
      );
    }

    if (!userRes.rows.length) {
      // Timing-safe dummy check
      await verifyPassword(password, null);
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const row = userRes.rows[0];
    const { valid, needsRehash } = await verifyPassword(password, row.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    // Two-step login: the password was right, now the authenticator code must be too.
    if (row.totp_enabled) {
      const otp = req.body?.otp;
      if (!otp) {
        res.status(401).json({ needsOtp: true, error: 'Enter the 6-digit code from your authenticator app' });
        return;
      }
      if (!(await checkTotp(row.id, row.totp_secret, String(otp)))) {
        res.status(401).json({ needsOtp: true, error: 'That code is wrong or expired. Try the newest code.' });
        return;
      }
    }

    // Transparently migrate legacy unsalted SHA-256 hash to scrypt on successful login
    if (needsRehash) {
      const upgradedHash = await hashPassword(password);
      await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [upgradedHash, row.id]);
    }

    const token = generateToken();
    const tokenHash = hashSessionToken(token);
    const nowIso = new Date().toISOString();
    const expiresAt = getSessionExpiryIso();
    await db.query(
      'INSERT INTO app_sessions (token, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
      [tokenHash, row.id, nowIso, expiresAt]
    );

    const user = {
      id: row.id,
      email: row.email,
      phone: row.phone,
      name: row.name,
      role: row.role,
      touristProfile: row.tourist_profile,
      providerProfile: row.provider_profile,
      createdAt: row.created_at
    };

    res.json({ token, user });
  } catch (err: any) {
    console.error('Error in /api/auth/login:', err?.message || 'unknown error');
    res.status(500).json({ error: 'Login failed' });
  }
});

// Get current user session
apiRouter.get('/auth/me', async (req: Request, res: Response) => {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      res.status(401).json({ user: null, error: 'Authentication required' });
      return;
    }
    const { token: _t, ...safeUser } = user;
    res.json({ user: safeUser });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to load session' });
  }
});

// Logout & invalidate session
apiRouter.post('/auth/logout', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token) {
        const db = await getDb();
        await db.query('DELETE FROM app_sessions WHERE token = $1', [hashSessionToken(token)]);
      }
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: 'Logout failed' });
  }
});

// Change password: needs the current one; every other signed-in phone is signed out.
apiRouter.put('/auth/password', requireAuth, passwordCheckLimiter, async (req: Request, res: Response) => {
  try {
    const authUser = req.authUser!;
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'The new password must be 8 to 128 characters' });
      return;
    }
    const db = await getDb();
    const row = (await db.query<any>('SELECT password_hash FROM users WHERE id = $1', [authUser.id])).rows[0];
    if (!row || typeof currentPassword !== 'string' || !(await verifyPassword(currentPassword, row.password_hash)).valid) {
      res.status(403).json({ error: 'Your current password is not right' });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ error: 'Choose a password you have not used here' });
      return;
    }
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(newPassword), authUser.id]);
    await endOtherSessions(authUser.id, authUser.token);
    await audit(db, { actorUserId: authUser.id, actorRole: authUser.role, action: 'account.password_changed', entity: 'user', entityId: authUser.id }).catch(() => undefined);
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Could not change the password' });
  }
});

// Update authenticated user's profile
apiRouter.put('/auth/profile', requireAuth, catalogWriteLimiter, async (req: Request, res: Response) => {
  try {
    const user = req.authUser!;
    const { touristProfile, providerProfile } = req.body ?? {};
    const db = await getDb();

    if (touristProfile !== undefined) {
      if (typeof touristProfile !== 'object' || touristProfile === null) {
        res.status(400).json({ error: 'Invalid touristProfile payload' });
        return;
      }
      const mergedTourist = {
        ...(user.touristProfile || {}),
        ...cleanTouristPatch(touristProfile)
      };
      await db.query('UPDATE users SET tourist_profile = $1 WHERE id = $2', [
        JSON.stringify(mergedTourist),
        user.id
      ]);
    }

    if (providerProfile !== undefined) {
      if (typeof providerProfile !== 'object' || providerProfile === null) {
        res.status(400).json({ error: 'Invalid providerProfile payload' });
        return;
      }
      if (user.role === 'tourist') {
        res.status(403).json({ error: 'Only operators have a business profile' });
        return;
      }
      const existingProviderProfile = user.providerProfile || {};
      const mergedProvider = {
        ...existingProviderProfile,
        ...cleanProviderPatch(providerProfile),
        // Never let non-admin overwrite providerId or verificationStatus
        providerId: existingProviderProfile.providerId,
        verificationStatus:
          user.role === 'admin' && VALID_VERIFICATION_STATUSES.has(providerProfile.verificationStatus)
            ? providerProfile.verificationStatus
            : existingProviderProfile.verificationStatus
      };
      await db.query('UPDATE users SET provider_profile = $1 WHERE id = $2', [
        JSON.stringify(mergedProvider),
        user.id
      ]);
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// Delete / anonymize authenticated user's own account (Tanzania PDPA erasure support)
apiRouter.delete('/auth/account', requireAuth, passwordCheckLimiter, async (req: Request, res: Response) => {
  try {
    const authUser = req.authUser!;
    if (authUser.role === 'admin') {
      res.status(403).json({ error: 'Admin accounts cannot be deleted via self-service' });
      return;
    }

    const password = (req.body as any)?.password;
    if (typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Current password confirmation is required to delete your account' });
      return;
    }

    const db = await getDb();
    const userRes = await db.query<any>('SELECT id, password_hash FROM users WHERE id = $1', [authUser.id]);
    if (!userRes.rows.length) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    const { valid } = await verifyPassword(password, userRes.rows[0].password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Incorrect password' });
      return;
    }

    // Business-profile photos can show people; their files are removed once the account is gone.
    let profileMediaToRemove: any = null;
    // One transaction: either all personal data is removed or nothing changes.
    await db.transaction(async (tx) => {
      await tx.query('DELETE FROM app_sessions WHERE user_id = $1', [authUser.id]);
      await tx.query('DELETE FROM saved_providers WHERE user_id = $1', [authUser.id]);
      await tx.query('DELETE FROM user_prefs WHERE user_id = $1', [authUser.id]);
      await tx.query('DELETE FROM rebook_suggestions WHERE tourist_user_id = $1', [authUser.id]);

      if (authUser.role === 'provider' && !authUser.staffOf) {
        const pid = getUserProviderId(authUser);
        if (pid) {
          const pRes = await tx.query<any>('SELECT data FROM providers WHERE id = $1', [pid]);
          if (pRes.rows.length) {
            const cleaned = {
              ...pRes.rows[0].data,
              name: 'Closed Operator',
              phone: '',
              email: '',
              about: 'This operator account has been closed.',
              showContactAfterBooking: true,
              media: [],
              // Off the public site; travelers with a booking still see it in their trips.
              hidden: true
            };
            profileMediaToRemove = pRes.rows[0].data;
            await tx.query(
              'UPDATE providers SET name = $1, owner_user_id = NULL, verified = FALSE, data = $2 WHERE id = $3',
              ['Closed Operator', JSON.stringify(cleaned), pid]
            );
          }
          await tx.query('DELETE FROM provider_payout_settings WHERE provider_id = $1', [pid]);
          // Staff logins belong to the business: they end with it (they could read travelers' data).
          await tx.query('DELETE FROM app_sessions WHERE user_id IN (SELECT id FROM users WHERE staff_of_provider = $1)', [pid]);
          await tx.query('DELETE FROM users WHERE staff_of_provider = $1', [pid]);
          const lRes = await tx.query<any>('SELECT id, data FROM listings WHERE provider_id = $1', [pid]);
          for (const row of lRes.rows) {
            const inactiveListing = { ...row.data, active: false };
            await tx.query('UPDATE listings SET data = $1 WHERE id = $2', [JSON.stringify(inactiveListing), row.id]);
          }
        }
      }

      // Remove unbooked leads for this user; anonymize booked leads, bookings, and reviews
      await tx.query("DELETE FROM leads WHERE tourist_user_id = $1 AND status <> 'Booked'", [authUser.id]);

      const bookedLeads = await tx.query<any>('SELECT id, data FROM leads WHERE tourist_user_id = $1', [authUser.id]);
      for (const row of bookedLeads.rows) {
        const anonLead = {
          ...row.data,
          touristName: 'Deleted User',
          touristContact: ''
        };
        await tx.query('UPDATE leads SET tourist_user_id = NULL, data = $1 WHERE id = $2', [
          JSON.stringify(anonLead),
          row.id
        ]);
      }

      const userBookings = await tx.query<any>('SELECT id, data FROM bookings WHERE tourist_user_id = $1', [authUser.id]);
      for (const row of userBookings.rows) {
        const anonBooking = {
          ...row.data,
          touristName: 'Deleted User',
          touristContact: ''
        };
        await tx.query('UPDATE bookings SET tourist_user_id = NULL, data = $1 WHERE id = $2', [
          JSON.stringify(anonBooking),
          row.id
        ]);
      }

      const userReviews = await tx.query<any>('SELECT id, data FROM reviews WHERE tourist_user_id = $1', [authUser.id]);
      for (const row of userReviews.rows) {
        const anonReview = {
          ...row.data,
          touristName: 'Former Traveler'
        };
        await tx.query('UPDATE reviews SET tourist_user_id = NULL, data = $1 WHERE id = $2', [
          JSON.stringify(anonReview),
          row.id
        ]);
      }

      await tx.query('DELETE FROM users WHERE id = $1', [authUser.id]);
    });
    if (profileMediaToRemove) removeListingMediaFiles(profileMediaToRemove);

    res.json({ success: true, message: 'Account deleted and personal data removed' });
  } catch (err: any) {
    console.error('Error in DELETE /api/auth/account:', err?.message || 'unknown error');
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

// --- PUBLIC CONFIG, HEALTH & CATALOG ENDPOINTS ---

apiRouter.get('/config', (_req: Request, res: Response) => {
  res.json({
    paymentsMode: getPaymentsMode(),
    seedDemoCatalog: isSeedDemoCatalogEnabled(),
    whatsappEnabled: isWhatsAppEnabled(),
    geoapifyKey: getGeoapifyKey(),
    commissionRate: getFreeCommissionRate(),
    paymentGateway: getPaymentGateway()
  });
});

apiRouter.get('/health', async (_req: Request, res: Response) => {
  try {
    const db = await getDb();
    await db.query('SELECT 1');
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'error' });
  }
});

apiRouter.get('/catalog', async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const [providersRes, listingsRes, reviewsRes, permittedIds] = await Promise.all([
      db.query<any>('SELECT data FROM providers ORDER BY id ASC'),
      db.query<any>('SELECT data FROM listings ORDER BY id ASC'),
      db.query<any>('SELECT data FROM reviews ORDER BY id DESC'),
      getViewerPermittedProviderIds(req)
    ]);

    res.json(buildVisibleCatalog(providersRes.rows, listingsRes.rows, reviewsRes.rows, permittedIds));
  } catch (err: any) {
    console.error('Error fetching catalog:', err?.message || 'unknown error');
    res.status(500).json({ error: 'Failed to fetch catalog' });
  }
});

// Keep /state strictly scoped to public catalog data (no private leads/bookings/transactions/saved)
apiRouter.get('/state', async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const [providersRes, listingsRes, reviewsRes, permittedIds] = await Promise.all([
      db.query<any>('SELECT data FROM providers ORDER BY id ASC'),
      db.query<any>('SELECT data FROM listings ORDER BY id ASC'),
      db.query<any>('SELECT data FROM reviews ORDER BY id DESC'),
      getViewerPermittedProviderIds(req)
    ]);

    res.json(buildVisibleCatalog(providersRes.rows, listingsRes.rows, reviewsRes.rows, permittedIds));
  } catch (err: any) {
    console.error('Error fetching state:', err?.message || 'unknown error');
    res.status(500).json({ error: 'Failed to fetch catalog state' });
  }
});

// --- USER ENTITY REST ENDPOINTS (Self or Admin only; GET /users removed) ---

apiRouter.get('/users/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const authUser = req.authUser!;
    if (authUser.id !== id && authUser.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: cannot access another user profile' });
      return;
    }

    const db = await getDb();
    const result = await db.query<any>(
      'SELECT id, email, phone, name, role, tourist_profile, provider_profile, created_at FROM users WHERE id = $1',
      [id]
    );
    if (!result.rows.length) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const row = result.rows[0];
    res.json({
      user: {
        id: row.id,
        email: row.email,
        phone: row.phone,
        name: row.name,
        role: row.role,
        touristProfile: row.tourist_profile,
        providerProfile: row.provider_profile,
        createdAt: row.created_at
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

apiRouter.put('/users/:id', requireAuth, catalogWriteLimiter, async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const authUser = req.authUser!;
    if (authUser.id !== id && authUser.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: cannot modify another user profile' });
      return;
    }

    const { name, email, phone, touristProfile, providerProfile } = req.body ?? {};
    if (name !== undefined && !isNonEmptyString(name, 120)) {
      res.status(400).json({ error: 'Invalid name' });
      return;
    }
    if (email !== undefined && email !== null && (!isNonEmptyString(email, 150) || !isValidEmail(email))) {
      res.status(400).json({ error: 'Invalid email address' });
      return;
    }

    let nextNormalizedPhone: string | null | undefined = undefined;
    if (phone !== undefined) {
      if (phone === null || phone === '') {
        nextNormalizedPhone = null;
      } else {
        const parsed = normalizePhone(phone);
        if (!parsed) {
          res.status(400).json({ error: 'Invalid phone number format' });
          return;
        }
        nextNormalizedPhone = parsed;
      }
    }

    const db = await getDb();
    const existingRes = await db.query<any>('SELECT * FROM users WHERE id = $1', [id]);
    if (!existingRes.rows.length) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const existingRow = existingRes.rows[0];

    if (nextNormalizedPhone) {
      const phoneConflict = await db.query<any>(
        'SELECT id FROM users WHERE phone = $1 AND id <> $2',
        [nextNormalizedPhone, id]
      );
      if (phoneConflict.rows.length > 0) {
        res.status(409).json({ error: 'An account with this phone number already exists' });
        return;
      }
    }

    let nextTouristProfile = existingRow.tourist_profile;
    if (touristProfile !== undefined) {
      if (typeof touristProfile !== 'object' || touristProfile === null) {
        res.status(400).json({ error: 'Invalid touristProfile' });
        return;
      }
      nextTouristProfile = { ...(existingRow.tourist_profile || {}), ...cleanTouristPatch(touristProfile) };
    }

    let nextProviderProfile = existingRow.provider_profile;
    if (providerProfile !== undefined) {
      if (typeof providerProfile !== 'object' || providerProfile === null) {
        res.status(400).json({ error: 'Invalid providerProfile' });
        return;
      }
      if (existingRow.role === 'tourist') {
        res.status(403).json({ error: 'Only operators have a business profile' });
        return;
      }
      const existingPp = existingRow.provider_profile || {};
      nextProviderProfile = {
        ...existingPp,
        ...cleanProviderPatch(providerProfile),
        providerId: existingPp.providerId,
        verificationStatus:
          authUser.role === 'admin' && VALID_VERIFICATION_STATUSES.has(providerProfile.verificationStatus)
            ? providerProfile.verificationStatus
            : existingPp.verificationStatus
      };
    }

    const nextEmail = email !== undefined ? (email ? email.trim().toLowerCase() : null) : existingRow.email;
    const finalPhone = nextNormalizedPhone !== undefined ? nextNormalizedPhone : existingRow.phone;
    if (!nextEmail && !finalPhone) {
      res.status(400).json({ error: 'Keep an email or a phone number to sign in with' });
      return;
    }
    if (nextEmail && nextEmail !== (existingRow.email || null)) {
      const emailConflict = await db.query<any>('SELECT id FROM users WHERE LOWER(email) = $1 AND id <> $2', [nextEmail, id]);
      if (emailConflict.rows.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }
    }
    // The sign-in email or phone is what an account is recovered with: changing your own needs your
    // password, so a phone left signed in (or a stolen session) cannot take the account over.
    const signInChanged = nextEmail !== (existingRow.email || null) || finalPhone !== (existingRow.phone || null);
    if (signInChanged && authUser.id === id) {
      const pw = (req.body as any)?.currentPassword;
      if (typeof pw !== 'string' || !(await verifyPassword(pw, existingRow.password_hash)).valid) {
        res.status(403).json({ error: 'Enter your current password to change your sign-in email or phone' });
        return;
      }
    }

    await db.query(
      `UPDATE users
       SET name = COALESCE($1, name),
           email = $2,
           phone = $3,
           tourist_profile = $4,
           provider_profile = $5
       WHERE id = $6`,
      [
        name ? name.trim() : null,
        nextEmail,
        finalPhone,
        nextTouristProfile ? JSON.stringify(nextTouristProfile) : null,
        nextProviderProfile ? JSON.stringify(nextProviderProfile) : null,
        id
      ]
    );

    if (signInChanged) {
      await endOtherSessions(id, authUser.id === id ? authUser.token : undefined);
      await audit(db, { actorUserId: authUser.id, actorRole: authUser.role, action: 'account.signin_changed', entity: 'user', entityId: id }).catch(() => undefined);
    }

    const userRes = await db.query<any>(
      'SELECT id, email, phone, name, role, tourist_profile, provider_profile, created_at FROM users WHERE id = $1',
      [id]
    );
    const row = userRes.rows[0];
    res.json({
      success: true,
      user: {
        id: row.id,
        email: row.email,
        phone: row.phone,
        name: row.name,
        role: row.role,
        touristProfile: row.tourist_profile,
        providerProfile: row.provider_profile,
        createdAt: row.created_at
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// --- PROVIDER ENTITY REST ENDPOINTS ---

apiRouter.get('/providers', async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const [result, permittedIds] = await Promise.all([
      db.query<any>('SELECT data FROM providers ORDER BY id ASC'),
      getViewerPermittedProviderIds(req)
    ]);
    res.json({ providers: buildVisibleCatalog(result.rows, [], [], permittedIds).providers });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch providers' });
  }
});

apiRouter.get('/providers/:id', async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid provider ID' });
      return;
    }
    const db = await getDb();
    const [result, permittedIds] = await Promise.all([
      db.query<any>('SELECT data FROM providers WHERE id = $1', [id]),
      getViewerPermittedProviderIds(req)
    ]);
    if (!result.rows.length || buildVisibleCatalog(result.rows, [], [], permittedIds).providers.length === 0) {
      res.status(404).json({ error: 'Provider not found' });
      return;
    }
    res.json({ provider: sanitizeProviderForViewer(result.rows[0].data, permittedIds) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch provider' });
  }
});

apiRouter.post(
  '/providers',
  requireAuth,
  requireRole('provider', 'admin'),
  catalogWriteLimiter,
  async (req: Request, res: Response) => {
    try {
      const authUser = req.authUser!;
      const body = req.body ?? {};

      if (!isNonEmptyString(body.name, 140)) {
        res.status(400).json({ error: 'Provider name is required (max 140 characters)' });
        return;
      }
      if (!VALID_CATEGORIES.has(body.category)) {
        res.status(400).json({ error: 'Valid category is required' });
        return;
      }
      if (!isNonEmptyString(body.location, 120) || !isNonEmptyString(body.region, 140)) {
        res.status(400).json({ error: 'Location and region are required' });
        return;
      }

      if (authUser.role === 'provider' && getUserProviderId(authUser)) {
        res.status(409).json({ error: 'Provider profile already exists for this account' });
        return;
      }

      const db = await getDb();
      const nextIdRes = await db.query<any>(
        "SELECT nextval('providers_id_seq')::int AS next_id"
      );
      const id = Number(nextIdRes.rows[0]?.next_id || 1);

      const isAdmin = authUser.role === 'admin';
      const verified = isAdmin ? Boolean(body.verified) : false;
      const verificationStatus = verified ? 'tanexpo_verified' : 'application_submitted';

      const showContactAfterBooking = body.showContactAfterBooking === false ? false : true;
      const publicPhone = isNonEmptyString(body.publicPhone, 40)
        ? body.publicPhone.trim()
        : isNonEmptyString(body.phone, 40)
        ? body.phone.trim()
        : '';
      const publicEmail = isNonEmptyString(body.publicEmail, 140)
        ? body.publicEmail.trim()
        : isNonEmptyString(body.email, 140)
        ? body.email.trim()
        : '';

      const provider = {
        id,
        category: body.category,
        name: body.name.trim(),
        tagline: isNonEmptyString(body.tagline, 200)
          ? body.tagline.trim()
          : `${body.region.trim()} Tour Operator`,
        location: body.location.trim(),
        region: body.region.trim(),
        rating: 5.0,
        reviewsCount: 0,
        tripsCompleted: 0,
        verified,
        talaLicense: isNonEmptyString(body.talaLicense, 80)
          ? body.talaLicense.trim()
          : 'TALA-PENDING-REVIEW',
        languages: Array.isArray(body.languages)
          ? body.languages.filter((l: unknown) => typeof l === 'string').slice(0, 10)
          : ['English', 'Swahili'],
        about: isNonEmptyString(body.about, 2500) ? body.about.trim() : '',
        phone: publicPhone,
        email: publicEmail,
        showContactAfterBooking,
        establishedYear: Number(body.establishedYear) || new Date().getFullYear(),
        fleetInfo: isNonEmptyString(body.fleetInfo, 400) ? body.fleetInfo.trim() : undefined,
        badges: verified ? ['TALA Licensed', 'Verified Operator'] : ['Newly Registered', 'Verification Pending'],
        officeAddress: isNonEmptyString(body.officeAddress, 200)
          ? body.officeAddress.trim()
          : `${body.location.trim()}, Tanzania`
      };

      await db.query(
        `INSERT INTO providers (id, category, name, owner_user_id, verified, verification_status, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          provider.category,
          provider.name,
          authUser.role === 'provider' ? authUser.id : null,
          verified,
          verificationStatus,
          JSON.stringify(provider)
        ]
      );

      res.status(201).json({ success: true, provider });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to create provider' });
    }
  }
);

async function handleUpdateProvider(req: Request, res: Response) {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid provider ID' });
      return;
    }

    const authUser = req.authUser!;
    const db = await getDb();
    const existingRes = await db.query<any>(
      'SELECT id, owner_user_id, verified, verification_status, data FROM providers WHERE id = $1',
      [id]
    );
    if (!existingRes.rows.length) {
      res.status(404).json({ error: 'Provider not found' });
      return;
    }

    const row = existingRes.rows[0];
    const userProviderId = getUserProviderId(authUser);
    // A business without an owner (closed, or an old seeded one) is never handed to a staff login.
    const isOwner =
      row.owner_user_id === authUser.id || (!row.owner_user_id && !authUser.staffOf && userProviderId === id);

    if (authUser.role !== 'admin' && !isOwner) {
      res.status(403).json({ error: 'Forbidden: you can only modify your own provider profile' });
      return;
    }

    const body = req.body ?? {};
    const existing = row.data;

    if (body.name !== undefined && !isNonEmptyString(body.name, 140)) {
      res.status(400).json({ error: 'Invalid provider name' });
      return;
    }
    if (body.category !== undefined && !VALID_CATEGORIES.has(body.category)) {
      res.status(400).json({ error: 'Invalid category' });
      return;
    }

    // Only admin can modify verified status or reputation metrics
    // A verified operator who changes their licence number is checked again before showing Verified.
    const licenceChanged =
      isNonEmptyString(body.talaLicense, 80) &&
      typeof existing.talaLicense === 'string' &&
      existing.talaLicense !== 'TALA-PENDING-REVIEW' &&
      body.talaLicense.trim().toUpperCase() !== existing.talaLicense.trim().toUpperCase();
    // Same for a new business name: Verified was given to the business with the old name, and a
    // verified operator must not be able to rename itself into a copy of another business.
    const normName = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    const nameChanged = isNonEmptyString(body.name, 140) && normName(body.name) !== normName(existing.name);
    const needsRecheck = (licenceChanged || nameChanged) && authUser.role !== 'admin';
    const nextVerified = authUser.role === 'admin' && body.verified !== undefined
      ? Boolean(body.verified)
      : needsRecheck
      ? false
      : Boolean(existing.verified);
    const nextVerificationStatus = nextVerified
      ? 'tanexpo_verified'
      : needsRecheck && existing.verified
      ? 'under_review'
      : row.verification_status || 'application_submitted';

    const nextPhone =
      body.publicPhone !== undefined
        ? (typeof body.publicPhone === 'string' ? body.publicPhone.trim().slice(0, 40) : existing.phone)
        : body.phone !== undefined
        ? (typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : existing.phone)
        : existing.phone;
    const nextEmail =
      body.publicEmail !== undefined
        ? (typeof body.publicEmail === 'string' ? body.publicEmail.trim().slice(0, 140) : existing.email)
        : body.email !== undefined
        ? (typeof body.email === 'string' ? body.email.trim().slice(0, 140) : existing.email)
        : existing.email;

    const updatedProvider = {
      ...existing,
      ...(body.name !== undefined ? { name: body.name.trim() } : {}),
      ...(body.category !== undefined ? { category: body.category } : {}),
      ...(isNonEmptyString(body.tagline, 200) ? { tagline: body.tagline.trim() } : {}),
      ...(isNonEmptyString(body.location, 120) ? { location: body.location.trim() } : {}),
      ...(isNonEmptyString(body.region, 140) ? { region: body.region.trim() } : {}),
      ...(isNonEmptyString(body.talaLicense, 80) ? { talaLicense: body.talaLicense.trim() } : {}),
      phone: nextPhone,
      email: nextEmail,
      ...(typeof body.showContactAfterBooking === 'boolean'
        ? { showContactAfterBooking: body.showContactAfterBooking }
        : {}),
      ...(body.about !== undefined && typeof body.about === 'string' && body.about.length <= 2500
        ? { about: body.about.trim() }
        : {}),
      ...(body.fleetInfo !== undefined && typeof body.fleetInfo === 'string' && body.fleetInfo.length <= 400
        ? { fleetInfo: body.fleetInfo.trim() }
        : {}),
      ...(isNonEmptyString(body.officeAddress, 200) ? { officeAddress: body.officeAddress.trim() } : {}),
      ...(Array.isArray(body.languages)
        ? { languages: body.languages.filter((l: unknown) => typeof l === 'string').slice(0, 10) }
        : {}),
      id,
      verified: nextVerified,
      ...(!nextVerified && Array.isArray(existing.badges)
        ? { badges: existing.badges.filter((b: string) => b !== 'Verified Operator') }
        : {}),
      rating: existing.rating,
      reviewsCount: existing.reviewsCount,
      tripsCompleted: existing.tripsCompleted
    };

    await db.query(
      'UPDATE providers SET data = $1, name = $2, category = $3, verified = $4, verification_status = $5 WHERE id = $6',
      [
        JSON.stringify(updatedProvider),
        updatedProvider.name,
        updatedProvider.category,
        nextVerified,
        nextVerificationStatus,
        id
      ]
    );
    if (licenceChanged) {
      // Keep the licence record (expiry, reminders) on the same number.
      await db.query('UPDATE provider_licences SET licence_number = $1, updated_by = $2, updated_at = $3 WHERE provider_id = $4', [
        body.talaLicense.trim(),
        authUser.id,
        new Date().toISOString(),
        id
      ]);
    }

    res.json({ success: true, provider: updatedProvider });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update provider' });
  }
}

apiRouter.put(
  '/providers/:id',
  requireAuth,
  requireRole('provider', 'admin'),
  handleUpdateProvider
);
apiRouter.post(
  '/providers/:id',
  requireAuth,
  requireRole('provider', 'admin'),
  handleUpdateProvider
);

// ---- Operator payout account (where TANEXPO sends the operator's money) ----
// Private: only the owner or an admin can read or change it; it is never part of the public provider data.
const PAYOUT_MOBILE_RAILS = new Set(['M-Pesa', 'Mixx by Yas', 'Airtel Money', 'HaloPesa']);
const PAYOUT_BANK_RAILS = new Set(['CRDB Bank', 'NMB Bank', 'NBC Bank', 'Other bank']);

async function loadOwnedProvider(req: Request, res: Response): Promise<number | null> {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid provider ID' });
    return null;
  }
  const authUser = req.authUser!;
  const db = await getDb();
  const r = await db.query<any>('SELECT owner_user_id FROM providers WHERE id = $1', [id]);
  if (!r.rows.length) {
    res.status(404).json({ error: 'Provider not found' });
    return null;
  }
  const isOwner =
    r.rows[0].owner_user_id === authUser.id || (!r.rows[0].owner_user_id && !authUser.staffOf && getUserProviderId(authUser) === id);
  if (authUser.role !== 'admin' && !isOwner) {
    res.status(403).json({ error: 'Forbidden: you can only manage your own payout account' });
    return null;
  }
  return id;
}

apiRouter.get('/providers/:id/payout-settings', requireAuth, requireRole('provider', 'admin'), async (req: Request, res: Response) => {
  try {
    const id = await loadOwnedProvider(req, res);
    if (!id) return;
    const db = await getDb();
    const r = await db.query<any>(
      'SELECT rail, account, account_name, updated_at FROM provider_payout_settings WHERE provider_id = $1',
      [id]
    );
    const row = r.rows[0];
    res.json({
      payout: row ? { rail: row.rail, account: row.account, accountName: row.account_name, updatedAt: row.updated_at } : null
    });
  } catch {
    res.status(500).json({ error: 'Failed to load payout account' });
  }
});

apiRouter.put(
  '/providers/:id/payout-settings',
  requireAuth,
  requireRole('provider', 'admin'),
  passwordCheckLimiter,
  async (req: Request, res: Response) => {
    try {
      const id = await loadOwnedProvider(req, res);
      if (!id) return;
      const body = req.body ?? {};
      const rail = String(body.rail || '');
      const isMobile = PAYOUT_MOBILE_RAILS.has(rail);
      if (!isMobile && !PAYOUT_BANK_RAILS.has(rail)) {
        res.status(400).json({ error: 'Choose a mobile money network or bank' });
        return;
      }
      if (!isNonEmptyString(body.accountName, 120)) {
        res.status(400).json({ error: 'Account holder name is required' });
        return;
      }
      let account: string | null;
      if (isMobile) {
        account = normalizePhone(body.account);
        if (!account || !account.startsWith('+255')) {
          res.status(400).json({ error: 'Enter a Tanzanian mobile money number, e.g. 0754 123 456' });
          return;
        }
      } else {
        const digits = String(body.account || '').replace(/[\s-]/g, '');
        if (!/^\d{8,20}$/.test(digits)) {
          res.status(400).json({ error: 'Enter a bank account number (8 to 20 digits)' });
          return;
        }
        account = digits;
      }
      // Changing where money goes needs the account password, so a stolen session alone cannot redirect payouts.
      const authUser = req.authUser!;
      const db = await getDb();
      const u = await db.query<any>('SELECT password_hash FROM users WHERE id = $1', [authUser.id]);
      if (!u.rows.length || typeof body.password !== 'string' || !(await verifyPassword(body.password, u.rows[0].password_hash)).valid) {
        res.status(403).json({ error: 'Password is incorrect' });
        return;
      }
      const second = await requireTotpIfEnabled(req.authUser!.id, body.otp);
      if (second.ok === false) {
        res.status(401).json({ needsOtp: true, error: second.error });
        return;
      }
      const now = new Date().toISOString();
      await db.query(
        `INSERT INTO provider_payout_settings (provider_id, rail, account, account_name, updated_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (provider_id) DO UPDATE SET rail = EXCLUDED.rail, account = EXCLUDED.account,
           account_name = EXCLUDED.account_name, updated_at = EXCLUDED.updated_at`,
        [id, rail, account, body.accountName.trim(), now]
      );
      // Where money goes is recorded (who changed it and the last 4 digits), for the Money desk.
      await audit(db, {
        actorUserId: authUser.id,
        actorRole: authUser.role,
        action: 'payout_account.changed',
        entity: 'provider',
        entityId: id,
        providerId: id,
        detail: { rail, last4: String(account).slice(-4) }
      }).catch(() => undefined);
      // Shares that were waiting for this account are sent now.
      void releaseWaitingPayouts(id).catch(() => undefined);
      res.json({ success: true, payout: { rail, account, accountName: body.accountName.trim(), updatedAt: now } });
    } catch {
      res.status(500).json({ error: 'Failed to save payout account' });
    }
  }
);

// Admin-only: hide an operator from the public site (or show it again). Nothing is deleted.
apiRouter.put(
  '/admin/providers/:id/hidden',
  requireAuth,
  requireRole('admin'),
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid provider ID' });
        return;
      }
      const { hidden } = req.body ?? {};
      if (typeof hidden !== 'boolean') {
        res.status(400).json({ error: 'hidden must be true or false' });
        return;
      }
      const db = await getDb();
      const provRes = await db.query<any>('SELECT data FROM providers WHERE id = $1', [id]);
      if (!provRes.rows.length) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }
      const updated = { ...provRes.rows[0].data, hidden };
      await db.query('UPDATE providers SET data = $1 WHERE id = $2', [JSON.stringify(updated), id]);
      res.json({ success: true, provider: updated });
    } catch {
      res.status(500).json({ error: 'Failed to update operator' });
    }
  }
);

// Admin-only verification endpoint
apiRouter.put(
  '/admin/providers/:id/verify',
  requireAuth,
  requireRole('admin'),
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid provider ID' });
        return;
      }
      const { verified, verificationStatus } = req.body ?? {};
      if (typeof verified !== 'boolean') {
        res.status(400).json({ error: 'verified boolean is required' });
        return;
      }
      const nextStatus = VALID_VERIFICATION_STATUSES.has(verificationStatus)
        ? verificationStatus
        : verified
        ? 'tanexpo_verified'
        : 'under_review';

      const db = await getDb();
      const provRes = await db.query<any>(
        'SELECT owner_user_id, data FROM providers WHERE id = $1',
        [id]
      );
      if (!provRes.rows.length) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }

      if (verified) {
        const blocked = await licenceBlocksVerification(db, id);
        if (blocked) {
          res.status(409).json({ error: blocked });
          return;
        }
      }

      const row = provRes.rows[0];
      const updated = {
        ...row.data,
        verified,
        badges: verified
          ? Array.from(new Set([...(row.data.badges || []).filter((b: string) => b !== 'Verification Pending'), 'Verified Operator']))
          : (row.data.badges || []).filter((b: string) => b !== 'Verified Operator')
      };

      await db.query(
        'UPDATE providers SET verified = $1, verification_status = $2, data = $3 WHERE id = $4',
        [verified, nextStatus, JSON.stringify(updated), id]
      );

      if (row.owner_user_id) {
        const userRes = await db.query<any>('SELECT provider_profile FROM users WHERE id = $1', [
          row.owner_user_id
        ]);
        if (userRes.rows.length && userRes.rows[0].provider_profile) {
          const updatedProfile = {
            ...userRes.rows[0].provider_profile,
            verificationStatus: nextStatus
          };
          await db.query('UPDATE users SET provider_profile = $1 WHERE id = $2', [
            JSON.stringify(updatedProfile),
            row.owner_user_id
          ]);
        }
      }

      res.json({ success: true, provider: updated, verificationStatus: nextStatus });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to update verification status' });
    }
  }
);

apiRouter.delete(
  '/providers/:id',
  requireAuth,
  requireRole('provider', 'admin'),
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid provider ID' });
        return;
      }
      const authUser = req.authUser!;
      const db = await getDb();
      const existingRes = await db.query<any>(
        'SELECT owner_user_id FROM providers WHERE id = $1',
        [id]
      );
      if (!existingRes.rows.length) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }
      const row = existingRes.rows[0];
      const userProviderId = getUserProviderId(authUser);
      const isOwner =
        row.owner_user_id === authUser.id || (!row.owner_user_id && userProviderId === id);

      if (authUser.role !== 'admin' && !isOwner) {
        res.status(403).json({ error: 'Forbidden: cannot delete another provider' });
        return;
      }

      const mediaRes = await db.query<any>('SELECT data FROM providers WHERE id = $1', [id]);
      await db.query('DELETE FROM provider_payout_settings WHERE provider_id = $1', [id]);
      await db.query('DELETE FROM providers WHERE id = $1', [id]);
      if (mediaRes.rows.length) removeListingMediaFiles(mediaRes.rows[0].data);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to delete provider' });
    }
  }
);

// --- LISTING ENTITY REST ENDPOINTS ---

apiRouter.get('/listings', async (req: Request, res: Response) => {
  try {
    const db = await getDb();
    const [providersRes, result, permittedIds] = await Promise.all([
      db.query<any>('SELECT data FROM providers ORDER BY id ASC'),
      db.query<any>('SELECT data FROM listings ORDER BY id ASC'),
      getViewerPermittedProviderIds(req)
    ]);
    res.json({ listings: buildVisibleCatalog(providersRes.rows, result.rows, [], permittedIds).listings });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch listings' });
  }
});

apiRouter.post(
  '/listings',
  requireAuth,
  requireRole('provider', 'admin'),
  catalogWriteLimiter,
  async (req: Request, res: Response) => {
    try {
      const authUser = req.authUser!;
      const body = req.body ?? {};

      if (!isNonEmptyString(body.title, 200)) {
        res.status(400).json({ error: 'Listing title is required (max 200 characters)' });
        return;
      }
      const priceTZS = Number(body.priceTZS);
      if (!Number.isFinite(priceTZS) || priceTZS <= 0 || priceTZS > 1_000_000_000) {
        res.status(400).json({ error: 'priceTZS must be a positive number' });
        return;
      }
      if (!isNonEmptyString(body.duration, 100)) {
        res.status(400).json({ error: 'Listing duration is required' });
        return;
      }
      if (!VALID_CATEGORIES.has(body.category)) {
        res.status(400).json({ error: 'Valid category is required' });
        return;
      }
      if (!isOptionalString(body.description, 4000)) {
        res.status(400).json({ error: 'Description is too long' });
        return;
      }

      const db = await getDb();
      const userProviderId = getUserProviderId(authUser);

      // Update existing listing if id provided (never ON CONFLICT DO UPDATE)
      if (body.id !== undefined && body.id !== null) {
        const existingId = parsePositiveInt(body.id);
        if (!existingId) {
          res.status(400).json({ error: 'Invalid listing ID' });
          return;
        }
        const existingRes = await db.query<any>(
          'SELECT id, provider_id, data FROM listings WHERE id = $1',
          [existingId]
        );
        if (!existingRes.rows.length) {
          res.status(404).json({ error: 'Listing not found' });
          return;
        }
        const existingRow = existingRes.rows[0];
        if (authUser.role !== 'admin' && existingRow.provider_id !== userProviderId) {
          res.status(403).json({ error: 'Forbidden: you can only modify your own listings' });
          return;
        }

        const becomesActive = body.active !== undefined ? Boolean(body.active) : existingRow.data.active ?? true;
        if (authUser.role !== 'admin' && becomesActive && existingRow.data.active === false) {
          const limitError = await packageLimitError(existingRow.provider_id, existingId);
          if (limitError) {
            res.status(403).json({ error: limitError });
            return;
          }
        }

        const updatedListing = {
          ...existingRow.data,
          id: existingId,
          providerId: existingRow.provider_id,
          title: body.title.trim(),
          priceTZS: Math.round(priceTZS),
          duration: body.duration.trim(),
          unit: isNonEmptyString(body.unit, 50) ? body.unit.trim() : existingRow.data.unit || 'per person',
          description: typeof body.description === 'string' ? body.description.trim() : existingRow.data.description || '',
          inclusions: Array.isArray(body.inclusions)
            ? body.inclusions.filter((i: unknown) => typeof i === 'string').slice(0, 30)
            : existingRow.data.inclusions || [],
          exclusions: Array.isArray(body.exclusions)
            ? body.exclusions.filter((i: unknown) => typeof i === 'string').slice(0, 30)
            : existingRow.data.exclusions,
          category: body.category,
          active: body.active !== undefined ? Boolean(body.active) : existingRow.data.active ?? true,
          maxGroupSize: body.maxGroupSize ? Math.max(1, Math.min(100, Number(body.maxGroupSize))) : existingRow.data.maxGroupSize
        };

        await db.query(
          'UPDATE listings SET data = $1, title = $2, category = $3 WHERE id = $4',
          [JSON.stringify(updatedListing), updatedListing.title, updatedListing.category, existingId]
        );
        res.json({ success: true, listing: updatedListing });
        return;
      }

      // Create new listing with server-generated ID
      const targetProviderId =
        authUser.role === 'admin' ? parsePositiveInt(body.providerId) : userProviderId;
      if (!targetProviderId) {
        res.status(400).json({ error: 'Valid provider profile is required to create a listing' });
        return;
      }

      const provExists = await db.query<any>('SELECT id FROM providers WHERE id = $1', [
        targetProviderId
      ]);
      if (!provExists.rows.length) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }

      if (authUser.role !== 'admin') {
        // Paused packages also hold photos and videos, so every operator has a ceiling.
        const total = await db.query<any>('SELECT COUNT(*)::int AS n FROM listings WHERE provider_id = $1', [targetProviderId]);
        if (Number(total.rows[0]?.n || 0) >= MAX_PACKAGES_PER_OPERATOR) {
          res.status(403).json({ error: `You can keep up to ${MAX_PACKAGES_PER_OPERATOR} packages. Delete old ones to add more.` });
          return;
        }
      }
      if (authUser.role !== 'admin' && body.active !== false) {
        const limitError = await packageLimitError(targetProviderId, null);
        if (limitError) {
          res.status(403).json({ error: limitError });
          return;
        }
      }

      const nextIdRes = await db.query<any>(
        "SELECT nextval('listings_id_seq')::int AS next_id"
      );
      const id = Number(nextIdRes.rows[0]?.next_id || 1);

      const newListing = {
        id,
        providerId: targetProviderId,
        title: body.title.trim(),
        priceTZS: Math.round(priceTZS),
        duration: body.duration.trim(),
        unit: isNonEmptyString(body.unit, 50) ? body.unit.trim() : 'per person',
        description: typeof body.description === 'string' ? body.description.trim() : '',
        inclusions: Array.isArray(body.inclusions)
          ? body.inclusions.filter((i: unknown) => typeof i === 'string').slice(0, 30)
          : [],
        exclusions: Array.isArray(body.exclusions)
          ? body.exclusions.filter((i: unknown) => typeof i === 'string').slice(0, 30)
          : undefined,
        category: body.category,
        active: body.active !== undefined ? Boolean(body.active) : true,
        maxGroupSize: body.maxGroupSize ? Math.max(1, Math.min(100, Number(body.maxGroupSize))) : undefined
      };

      await db.query(
        'INSERT INTO listings (id, provider_id, category, title, data) VALUES ($1, $2, $3, $4, $5)',
        [id, targetProviderId, newListing.category, newListing.title, JSON.stringify(newListing)]
      );

      res.status(201).json({ success: true, listing: newListing });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to save listing' });
    }
  }
);

apiRouter.delete(
  '/listings/:id',
  requireAuth,
  requireRole('provider', 'admin'),
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid listing ID' });
        return;
      }
      const authUser = req.authUser!;
      const db = await getDb();
      const existingRes = await db.query<any>(
        'SELECT provider_id, data FROM listings WHERE id = $1',
        [id]
      );
      if (!existingRes.rows.length) {
        res.status(404).json({ error: 'Listing not found' });
        return;
      }
      if (
        authUser.role !== 'admin' &&
        existingRes.rows[0].provider_id !== getUserProviderId(authUser)
      ) {
        res.status(403).json({ error: 'Forbidden: you can only delete your own listings' });
        return;
      }

      await db.query('DELETE FROM listings WHERE id = $1', [id]);
      removeListingMediaFiles(existingRes.rows[0].data);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to delete listing' });
    }
  }
);

// --- LEAD ENTITY REST ENDPOINTS ---

apiRouter.get('/leads', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = req.authUser!;
    const db = await getDb();

    if (authUser.role === 'admin') {
      const result = await db.query<any>('SELECT data FROM leads ORDER BY id DESC');
      res.json({ leads: result.rows.map((r) => r.data) });
      return;
    }

    if (authUser.role === 'provider') {
      const providerId = getUserProviderId(authUser);
      if (!providerId) {
        res.json({ leads: [] });
        return;
      }
      const result = await db.query<any>(
        'SELECT data FROM leads WHERE provider_id = $1 ORDER BY id DESC',
        [providerId]
      );
      res.json({ leads: result.rows.map((r) => r.data) });
      return;
    }

    // Tourist: strictly own leads
    const result = await db.query<any>(
      'SELECT data FROM leads WHERE tourist_user_id = $1 ORDER BY id DESC',
      [authUser.id]
    );
    res.json({ leads: result.rows.map((r) => r.data) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch leads' });
  }
});

apiRouter.get('/leads/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }
    const authUser = req.authUser!;
    const db = await getDb();
    const result = await db.query<any>(
      'SELECT provider_id, tourist_user_id, data FROM leads WHERE id = $1',
      [id]
    );
    if (!result.rows.length) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }
    const row = result.rows[0];
    const isAllowed =
      authUser.role === 'admin' ||
      (authUser.role === 'provider' && row.provider_id === getUserProviderId(authUser)) ||
      (authUser.role === 'tourist' && row.tourist_user_id === authUser.id);

    if (!isAllowed) {
      res.status(403).json({ error: 'Forbidden: cannot access this lead' });
      return;
    }

    res.json({ lead: row.data });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch lead' });
  }
});

apiRouter.post(
  '/leads',
  requireAuth,
  requireRole('tourist', 'admin'),
  leadCreateLimiter,
  async (req: Request, res: Response) => {
    try {
      const authUser = req.authUser!;
      const body = req.body ?? {};

      const listingId = parsePositiveInt(body.listingId);
      if (!listingId) {
        res.status(400).json({ error: 'Valid listingId is required' });
        return;
      }
      if (!isNonEmptyString(body.touristName, 120)) {
        res.status(400).json({ error: 'touristName is required' });
        return;
      }
      if (!isNonEmptyString(body.touristContact, 120)) {
        res.status(400).json({ error: 'touristContact is required' });
        return;
      }
      if (!isNonEmptyString(body.date, 40)) {
        res.status(400).json({ error: 'Preferred travel date is required' });
        return;
      }
      const groupSize = parsePositiveInt(body.groupSize);
      if (!groupSize || groupSize > 100) {
        res.status(400).json({ error: 'groupSize must be an integer between 1 and 100' });
        return;
      }
      if (
        !isOptionalString(body.budgetTZS, 80) ||
        !isOptionalString(body.pickupLocation, 160) ||
        !isOptionalString(body.message, 2000)
      ) {
        res.status(400).json({ error: 'Budget, pickup location or message exceeds maximum length' });
        return;
      }

      const db = await getDb();
      const listingRes = await db.query<any>(
        'SELECT id, provider_id, title, data FROM listings WHERE id = $1',
        [listingId]
      );
      if (!listingRes.rows.length) {
        res.status(404).json({ error: 'Listing not found' });
        return;
      }
      const listingRow = listingRes.rows[0];

      const provRes = await db.query<any>("SELECT id, name, data->>'hidden' AS hidden FROM providers WHERE id = $1", [
        listingRow.provider_id
      ]);
      if (!provRes.rows.length || provRes.rows[0].hidden === 'true') {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }

      const nextIdRes = await db.query<any>("SELECT nextval('leads_id_seq')::int AS next_id");
      const id = Number(nextIdRes.rows[0]?.next_id || 1);
      const nowIso = new Date().toISOString();

      const initialMessages =
        typeof body.message === 'string' && body.message.trim()
          ? [
              {
                id: `msg-${Date.now()}`,
                sender: 'tourist',
                text: body.message.trim(),
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              }
            ]
          : [];

      const newLead = {
        id,
        providerId: listingRow.provider_id,
        providerName: provRes.rows[0].name,
        listingId: listingRow.id,
        listingTitle: listingRow.title,
        touristName: body.touristName.trim(),
        touristContact: body.touristContact.trim(),
        date: body.date.trim(),
        groupSize,
        ...(typeof body.budgetTZS === 'string' && body.budgetTZS.trim()
          ? { budgetTZS: body.budgetTZS.trim() }
          : {}),
        ...(typeof body.pickupLocation === 'string' && body.pickupLocation.trim()
          ? { pickupLocation: body.pickupLocation.trim() }
          : {}),
        ...(typeof body.message === 'string' && body.message.trim()
          ? { message: body.message.trim() }
          : {}),
        status: 'New',
        quote: null,
        createdAt: nowIso,
        messages: initialMessages
      };

      await db.query(
        'INSERT INTO leads (id, provider_id, tourist_user_id, status, data) VALUES ($1, $2, $3, $4, $5)',
        [id, newLead.providerId, authUser.id, newLead.status, JSON.stringify(newLead)]
      );

      void notifyOperatorNewLead(newLead.providerId, newLead);

      res.status(201).json({ success: true, lead: newLead });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to create lead' });
    }
  }
);

/** Limits that keep one conversation from filling the database. */
const MAX_MESSAGES_PER_SEND = 10;
const MAX_MESSAGES_PER_LEAD = 400;

apiRouter.put('/leads/:id', requireAuth, messageLimiter, async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }

    const authUser = req.authUser!;
    const db = await getDb();
    const existingRes = await db.query<any>(
      'SELECT provider_id, tourist_user_id, status, data FROM leads WHERE id = $1',
      [id]
    );
    if (!existingRes.rows.length) {
      res.status(404).json({ error: 'Lead not found' });
      return;
    }

    const row = existingRes.rows[0];
    const isAdmin = authUser.role === 'admin';
    const isProviderOwner =
      authUser.role === 'provider' && row.provider_id === getUserProviderId(authUser);
    const isTouristOwner =
      authUser.role === 'tourist' && row.tourist_user_id === authUser.id;

    if (!isAdmin && !isProviderOwner && !isTouristOwner) {
      res.status(403).json({ error: 'Forbidden: you do not have access to this lead' });
      return;
    }

    const body = req.body ?? {};
    const existingData = row.data;
    const nowIso = new Date().toISOString();

    let nextStatus = existingData.status;
    let nextQuote = existingData.quote ?? null;
    let nextMessages = Array.isArray(existingData.messages) ? [...existingData.messages] : [];

    // Handle message append
    if (body.newMessage && typeof body.newMessage === 'string' && body.newMessage.trim()) {
      if (body.newMessage.trim().length > 2000) {
        res.status(400).json({ error: 'Message exceeds 2000 characters' });
        return;
      }
      nextMessages.push({
        id: `msg-${Date.now()}`,
        sender: isProviderOwner ? 'provider' : 'tourist',
        text: body.newMessage.trim(),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });
    } else if (Array.isArray(body.messages) && body.messages.length > nextMessages.length) {
      // Compatibility with full messages array sent by UI: only accept the newly appended message(s), forced to caller role
      // A phone that was offline may send a few queued messages at once, never hundreds.
      const appended = body.messages.slice(nextMessages.length, nextMessages.length + MAX_MESSAGES_PER_SEND);
      for (const m of appended) {
        if (m && typeof m.text === 'string' && m.text.trim() && m.text.trim().length <= 2000) {
          nextMessages.push({
            id: typeof m.id === 'string' && /^[A-Za-z0-9_.:-]{1,60}$/.test(m.id) ? m.id : `msg-${Date.now()}-${nextMessages.length}`,
            sender: isProviderOwner ? 'provider' : isAdmin && m.sender === 'provider' ? 'provider' : 'tourist',
            text: m.text.trim(),
            timestamp: typeof m.timestamp === 'string' && m.timestamp.length <= 40 ? m.timestamp : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          });
        }
      }
    }
    if (nextMessages.length > MAX_MESSAGES_PER_LEAD && nextMessages.length > (existingData.messages?.length || 0)) {
      res.status(409).json({ error: 'This conversation is full. Continue on WhatsApp or by phone.' });
      return;
    }

    if (isTouristOwner && !isAdmin) {
      // Tourists can only decline a quote ('Lost')
      if (body.status !== undefined) {
        if (body.status !== 'Lost') {
          res.status(403).json({ error: 'Tourists can only decline a quote' });
          return;
        }
        nextStatus = 'Lost';
      }
      if (body.quote !== undefined) {
        res.status(403).json({ error: 'Tourists cannot modify quotes' });
        return;
      }
    } else {
      // Provider owner or admin
      if (body.status !== undefined) {
        if (!VALID_LEAD_STATUSES.has(body.status)) {
          res.status(400).json({ error: 'Invalid lead status' });
          return;
        }
        nextStatus = body.status;
      }
      if (body.quote !== undefined && body.quote !== null) {
        const q = body.quote;
        const basePrice = Number(q.basePrice);
        const discount = Number(q.discount || 0);
        const MAX_TZS = 10_000_000_000; // 10 billion TZS: far above any real trip, blocks typos and overflow
        if (!Number.isFinite(basePrice) || basePrice <= 0 || basePrice > MAX_TZS || !Number.isFinite(discount) || discount < 0) {
          res.status(400).json({ error: 'Invalid quote pricing' });
          return;
        }
        const extras = Array.isArray(q.extras)
          ? q.extras
              .filter((ex: any) => ex && isNonEmptyString(ex.title, 120) && Number.isFinite(Number(ex.amount)) && Number(ex.amount) >= 0 && Number(ex.amount) <= MAX_TZS)
              .slice(0, 20)
              .map((ex: any, idx: number) => ({
                id: typeof ex.id === 'string' ? ex.id : `ex-${idx}`,
                title: ex.title.trim(),
                amount: Math.round(Number(ex.amount))
              }))
          : [];
        const extrasSum = extras.reduce((s: number, e: any) => s + e.amount, 0);
        if (Math.round(discount) >= Math.round(basePrice) + extrasSum) {
          res.status(400).json({ error: 'Discount must be smaller than the trip price' });
          return;
        }
        const total = Math.round(basePrice) + extrasSum - Math.round(discount);
        if (!isNonEmptyString(q.validUntil, 40)) {
          res.status(400).json({ error: 'Quote validUntil is required' });
          return;
        }
        nextQuote = {
          basePrice: Math.round(basePrice),
          extras,
          discount: Math.round(discount),
          total,
          validUntil: q.validUntil.trim(),
          ...(typeof q.note === 'string' && q.note.trim() ? { note: q.note.trim().slice(0, 1000) } : {}),
          sentAt: nowIso
        };
      }
    }

    // How fast the operator first answers (learned for their insights).
    const operatorActed =
      (isProviderOwner || isAdmin) &&
      (nextMessages.length > (existingData.messages?.length || 0) || nextQuote !== (existingData.quote ?? null) || nextStatus !== existingData.status);
    const firstReply =
      operatorActed && existingData.firstReplyMinutes === undefined && Date.parse(existingData.createdAt)
        ? { firstReplyMinutes: Math.max(0, Math.round((Date.now() - Date.parse(existingData.createdAt)) / 60000)) }
        : {};

    const updatedLead = {
      ...existingData,
      ...firstReply,
      status: nextStatus,
      quote: nextQuote,
      messages: nextMessages,
      // A traveler's message after a quote pauses the follow-up reminders.
      ...(isTouristOwner && nextMessages.length > (existingData.messages?.length || 0) ? { lastTouristMessageAt: nowIso } : {}),
      lastUpdated: nowIso
    };

    await db.query('UPDATE leads SET data = $1, status = $2 WHERE id = $3', [
      JSON.stringify(updatedLead),
      nextStatus,
      id
    ]);

    res.json({ success: true, lead: updatedLead });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

// --- BOOKING ENTITY REST ENDPOINTS ---

apiRouter.get('/bookings', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = req.authUser!;
    const db = await getDb();

    if (authUser.role === 'admin') {
      const { providerId } = req.query;
      if (providerId !== undefined) {
        const pid = parsePositiveInt(providerId);
        if (!pid) {
          res.status(400).json({ error: 'Invalid providerId query parameter' });
          return;
        }
        const result = await db.query<any>(
          'SELECT data FROM bookings WHERE provider_id = $1 ORDER BY id DESC',
          [pid]
        );
        res.json({ bookings: result.rows.map((r) => r.data) });
        return;
      }
      const result = await db.query<any>('SELECT data FROM bookings ORDER BY id DESC');
      res.json({ bookings: result.rows.map((r) => r.data) });
      return;
    }

    if (authUser.role === 'provider') {
      const providerId = getUserProviderId(authUser);
      if (!providerId) {
        res.json({ bookings: [] });
        return;
      }
      if (req.query.providerId !== undefined && Number(req.query.providerId) !== providerId) {
        res.status(403).json({ error: 'Forbidden: cannot query another provider bookings' });
        return;
      }
      const result = await db.query<any>(
        'SELECT data FROM bookings WHERE provider_id = $1 ORDER BY id DESC',
        [providerId]
      );
      res.json({ bookings: result.rows.map((r) => r.data) });
      return;
    }

    // Tourist: strictly own bookings
    const result = await db.query<any>(
      'SELECT data FROM bookings WHERE tourist_user_id = $1 ORDER BY id DESC',
      [authUser.id]
    );
    res.json({ bookings: result.rows.map((r) => r.data) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch bookings' });
  }
});

apiRouter.get('/bookings/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid booking ID' });
      return;
    }
    const authUser = req.authUser!;
    const db = await getDb();
    const result = await db.query<any>(
      'SELECT provider_id, tourist_user_id, data FROM bookings WHERE id = $1',
      [id]
    );
    if (!result.rows.length) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }
    const row = result.rows[0];
    const isAllowed =
      authUser.role === 'admin' ||
      (authUser.role === 'provider' && row.provider_id === getUserProviderId(authUser)) ||
      (authUser.role === 'tourist' && row.tourist_user_id === authUser.id);

    if (!isAllowed) {
      res.status(403).json({ error: 'Forbidden: cannot access this booking' });
      return;
    }
    res.json({ booking: row.data });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch booking' });
  }
});

apiRouter.post(
  '/bookings',
  requireAuth,
  requireRole('tourist', 'provider', 'admin'),
  messageLimiter,
  async (req: Request, res: Response) => {
    try {
      const authUser = req.authUser!;
      const body = req.body ?? {};
      const db = await getDb();

      let leadRow: any = null;
      if (body.leadId !== undefined && body.leadId !== null) {
        const leadId = parsePositiveInt(body.leadId);
        if (!leadId) {
          res.status(400).json({ error: 'Invalid leadId' });
          return;
        }
        const leadRes = await db.query<any>(
          'SELECT id, provider_id, tourist_user_id, data FROM leads WHERE id = $1',
          [leadId]
        );
        if (!leadRes.rows.length) {
          res.status(404).json({ error: 'Lead not found' });
          return;
        }
        leadRow = leadRes.rows[0];

        const isAllowedLead =
          authUser.role === 'admin' ||
          (authUser.role === 'provider' && leadRow.provider_id === getUserProviderId(authUser)) ||
          (authUser.role === 'tourist' && leadRow.tourist_user_id === authUser.id);

        if (!isAllowedLead) {
          res.status(403).json({ error: 'Forbidden: cannot create booking for another user lead' });
          return;
        }
      }

      const listingId = leadRow ? parsePositiveInt(leadRow.data?.listingId) : parsePositiveInt(body.listingId);
      // A quoted custom request (e.g. forwarded on WhatsApp) can be booked without a package.
      const quotedCustom =
        !!leadRow && !listingId && Number(leadRow.data?.quote?.total) > 0 && isNonEmptyString(leadRow.data?.listingTitle, 200);
      if (!listingId && !quotedCustom) {
        res.status(400).json({ error: 'Valid listingId (or leadId with valid listing) is required' });
        return;
      }

      let listingRow: any;
      if (listingId) {
        const listingRes = await db.query<any>(
          'SELECT id, provider_id, title, data FROM listings WHERE id = $1',
          [listingId]
        );
        if (!listingRes.rows.length) {
          res.status(404).json({ error: 'Listing not found' });
          return;
        }
        listingRow = listingRes.rows[0];
      } else {
        listingRow = {
          id: null,
          provider_id: leadRow.provider_id,
          title: String(leadRow.data.listingTitle),
          data: { priceTZS: Number(leadRow.data.quote.total), unit: 'per group' }
        };
      }

      if (
        !leadRow &&
        authUser.role === 'provider' &&
        listingRow.provider_id !== getUserProviderId(authUser)
      ) {
        res.status(403).json({ error: 'Forbidden: cannot create booking for another provider listing' });
        return;
      }

      const provRes = await db.query<any>('SELECT id, name FROM providers WHERE id = $1', [
        listingRow.provider_id
      ]);
      if (!provRes.rows.length) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }

      const groupSize = leadRow
        ? parsePositiveInt(leadRow.data?.groupSize) || 1
        : parsePositiveInt(body.groupSize) || 1;
      if (groupSize > 100) {
        res.status(400).json({ error: 'groupSize must be between 1 and 100' });
        return;
      }

      const paymentMethod = body.paymentMethod
        ? String(body.paymentMethod)
        : 'M-Pesa';
      if (!VALID_PAYMENT_RAILS.has(paymentMethod)) {
        res.status(400).json({ error: 'Invalid paymentMethod' });
        return;
      }

      const date = leadRow?.data?.date || body.date;
      if (!isNonEmptyString(date, 40)) {
        res.status(400).json({ error: 'Booking date is required' });
        return;
      }

      const touristName = leadRow?.data?.touristName || body.touristName || authUser.name;
      const touristContact =
        leadRow?.data?.touristContact || body.touristContact || authUser.email || authUser.phone;
      if (!isNonEmptyString(touristName, 120) || !isNonEmptyString(touristContact, 120)) {
        res.status(400).json({ error: 'touristName and touristContact are required' });
        return;
      }

      // Compute pricing, commission, and net payout strictly on the server (ignore client amounts)
      // Each operator's own rate: their plan, founding deal or an admin-set rate.
      const commissionRate = await commissionRateFor(db, Number(listingRow.provider_id));
      // Respect the package's pricing unit (per person / couple / vehicle / group).
      const listingBaseTotal = Math.round(
        estimateTripTZS(Number(listingRow.data.priceTZS), String(listingRow.data.unit || 'per person'), groupSize)
      );
      const serverQuoteTotal =
        leadRow?.data?.quote && typeof leadRow.data.quote.total === 'number' && leadRow.data.quote.total > 0
          ? Math.round(leadRow.data.quote.total)
          : null;
      const amountTZS = serverQuoteTotal ?? listingBaseTotal;
      const commissionTZS = Math.round(amountTZS * commissionRate);
      const netPayoutTZS = amountTZS - commissionTZS;

      const nextIdRes = await db.query<any>(
        "SELECT nextval('bookings_id_seq')::int AS next_id"
      );
      const bookingId = Number(nextIdRes.rows[0]?.next_id || 1);
      const refCode = `TNX-${new Date().getFullYear().toString().slice(-2)}-${crypto
        .randomInt(1000, 9999)}`;

      const touristUserId = leadRow?.tourist_user_id || (authUser.role === 'tourist' ? authUser.id : null);

      const newBooking = {
        id: bookingId,
        ...(leadRow ? { leadId: leadRow.id } : {}),
        providerId: listingRow.provider_id,
        providerName: provRes.rows[0].name,
        touristName: String(touristName).trim(),
        touristContact: String(touristContact).trim(),
        listingTitle: listingRow.title,
        date: String(date).trim(),
        amountTZS,
        commissionTZS,
        netPayoutTZS,
        commissionRate,
        status: 'Upcoming' as const,
        ...(getPaymentGateway() !== 'none' ? { paymentStatus: 'awaiting_payment' } : {}),
        referenceCode: refCode,
        createdAt: new Date().toISOString().split('T')[0],
        paymentMethod,
        assignedDriver: 'Assigned on departure (TALA guide)',
        vehicleReg: 'TZS 4x4 Land Cruiser',
        ...(isNonEmptyString(body.specialRequests, 1000)
          ? { specialRequests: body.specialRequests.trim() }
          : leadRow?.data?.message
          ? { specialRequests: leadRow.data.message }
          : {})
      };

      await db.query(
        `INSERT INTO bookings (id, provider_id, tourist_user_id, listing_id, lead_id, status, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          bookingId,
          newBooking.providerId,
          touristUserId,
          listingId,
          leadRow ? leadRow.id : null,
          newBooking.status,
          JSON.stringify(newBooking)
        ]
      );

      if (leadRow) {
        const ld = { ...leadRow.data, status: 'Booked', lastUpdated: new Date().toISOString() };
        await db.query('UPDATE leads SET status = $1, data = $2 WHERE id = $3', [
          'Booked',
          JSON.stringify(ld),
          leadRow.id
        ]);
      }

      res.status(201).json({ success: true, booking: newBooking });
    } catch (err: any) {
      if (err?.code === '23505' && /bookings_one_open_per_lead/.test(String(err?.message || err?.constraint || ''))) {
        res.status(409).json({ error: 'A booking already exists for this request.' });
        return;
      }
      console.error('Error in POST /api/bookings:', err?.message || err);
      res.status(500).json({ error: 'Failed to create booking' });
    }
  }
);

/** What the traveler would get back if this booking were cancelled now (shown before they confirm). */
apiRouter.get('/bookings/:id/cancellation-quote', requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid booking ID' });
      return;
    }
    const authUser = req.authUser!;
    const db = await getDb();
    const row = (await db.query<any>('SELECT provider_id, tourist_user_id, data FROM bookings WHERE id = $1', [id])).rows[0];
    if (!row) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }
    const isTourist = authUser.role === 'tourist' && row.tourist_user_id === authUser.id;
    const isOperator = authUser.role === 'provider' && row.provider_id === getUserProviderId(authUser);
    if (!isTourist && !isOperator && authUser.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const by: CancelledBy = isTourist ? 'traveler' : isOperator ? 'operator' : 'admin';
    const days = daysUntilTrip(row.data?.date);
    const { share, rule } = refundShare(by, days);
    const paid = typeof row.data?.paidTZS === 'number' ? bookingPaid(row.data) : { paidTZS: 0, paidFeeTZS: 0 };
    res.json({ paidTZS: paid.paidTZS, refundTZS: refundSplit(paid.paidTZS, paid.paidFeeTZS, share).amountTZS, share, rule, daysUntilTrip: days });
  } catch {
    res.status(500).json({ error: 'Could not work out the refund' });
  }
});

apiRouter.put('/bookings/:id', requireAuth, messageLimiter, async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid booking ID' });
      return;
    }

    const authUser = req.authUser!;
    const db = await getDb();
    const existingRes = await db.query<any>(
      'SELECT provider_id, tourist_user_id, status, data FROM bookings WHERE id = $1',
      [id]
    );
    if (!existingRes.rows.length) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const row = existingRes.rows[0];
    const isAdmin = authUser.role === 'admin';
    const isProviderOwner =
      authUser.role === 'provider' && row.provider_id === getUserProviderId(authUser);
    const isTouristOwner =
      authUser.role === 'tourist' && row.tourist_user_id === authUser.id;

    if (!isAdmin && !isProviderOwner && !isTouristOwner) {
      res.status(403).json({ error: 'Forbidden: cannot modify another user booking' });
      return;
    }

    const body = req.body ?? {};
    if (body.status !== undefined && !VALID_BOOKING_STATUSES.has(body.status)) {
      res.status(400).json({ error: 'Invalid booking status' });
      return;
    }

    if (isTouristOwner && !isAdmin) {
      if (body.status && body.status !== 'Cancelled') {
        res.status(403).json({ error: 'Tourists can only cancel their own bookings' });
        return;
      }
      if (body.assignedDriver !== undefined || body.vehicleReg !== undefined) {
        res.status(403).json({ error: 'Tourists cannot modify driver or vehicle logistics' });
        return;
      }
    }

    if (body.status && (row.status === 'Cancelled' || (row.status === 'Completed' && body.status !== row.status))) {
      res.status(409).json({ error: `This booking is already ${String(row.status).toLowerCase()}` });
      return;
    }

    if (body.status === 'Completed' && isFutureBookingDate(row.data?.date)) {
      res.status(409).json({
        error: 'Cannot mark a future trip as Completed before its departure date'
      });
      return;
    }

    // Completing a trip unlocks a verified review for the traveler's account, so it needs a
    // recorded payment as well. Bookings an operator logged for an offline customer have no
    // traveler account (and so can never be reviewed) and are exempt.
    if (body.status === 'Completed' && row.status !== 'Completed' && !isAdmin && row.tourist_user_id) {
      const paidRes = await db.query<any>('SELECT id FROM transactions WHERE booking_id = $1 LIMIT 1', [id]);
      if (!paidRes.rows.length) {
        res.status(409).json({ error: 'This booking has no recorded payment yet, so it cannot be completed' });
        return;
      }
      if (typeof row.data?.paidTZS === 'number' && row.data.paidTZS < Number(row.data.amountTZS || 0)) {
        res.status(409).json({ error: 'Only a deposit has been paid. The balance must be paid before the trip is completed.' });
        return;
      }
    }

    const updatedBooking = {
      ...row.data,
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(isNonEmptyString(body.assignedDriver, 120)
        ? { assignedDriver: body.assignedDriver.trim() }
        : {}),
      ...(isNonEmptyString(body.vehicleReg, 120)
        ? { vehicleReg: body.vehicleReg.trim() }
        : {})
    };

    // Cancelling a paid booking queues a refund under the cancellation policy, in the same transaction.
    const cancelling = body.status === 'Cancelled' && row.status !== 'Cancelled';
    const cancelledBy: CancelledBy = isTouristOwner && !isAdmin ? 'traveler' : isAdmin ? (body.cancelledBy === 'traveler' ? 'traveler' : 'admin') : 'operator';
    let refund: { refundTZS: number; rule: string } | null = null;
    const saved = await db.transaction(async (tx) => {
      await tx.query('UPDATE bookings SET status = $1, data = $2 WHERE id = $3', [
        updatedBooking.status,
        JSON.stringify(cancelling ? { ...updatedBooking, cancelledBy, cancelledAt: new Date().toISOString() } : updatedBooking),
        id
      ]);
      if (cancelling) refund = await createCancellationRefund(tx, id, cancelledBy);
      return (await tx.query<any>('SELECT data FROM bookings WHERE id = $1', [id])).rows[0].data;
    });

    res.json({ success: true, booking: saved, ...(refund ? { refund } : {}) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update booking' });
  }
});

// --- TRANSACTION ENTITY REST ENDPOINTS ---

apiRouter.get('/transactions', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = req.authUser!;
    const db = await getDb();

    if (authUser.role === 'admin') {
      const result = await db.query<any>(
        "SELECT data FROM transactions ORDER BY data->>'date' DESC NULLS LAST"
      );
      res.json({ transactions: result.rows.map((r) => r.data) });
      return;
    }

    if (authUser.role === 'provider') {
      const providerId = getUserProviderId(authUser);
      if (!providerId) {
        res.json({ transactions: [] });
        return;
      }
      const result = await db.query<any>(
        "SELECT data FROM transactions WHERE provider_id = $1 ORDER BY data->>'date' DESC NULLS LAST",
        [providerId]
      );
      res.json({ transactions: result.rows.map((r) => r.data) });
      return;
    }

    // Tourist: transactions for their own bookings only
    const result = await db.query<any>(
      `SELECT t.data
       FROM transactions t
       JOIN bookings b ON t.booking_id = b.id
       WHERE b.tourist_user_id = $1
       ORDER BY t.data->>'date' DESC NULLS LAST`,
      [authUser.id]
    );
    res.json({ transactions: result.rows.map((r) => r.data) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch transactions' });
  }
});

apiRouter.post('/transactions', requireAuth, messageLimiter, async (req: Request, res: Response) => {
  try {
    if (getPaymentsMode() === 'live' || getPaymentGateway() !== 'none') {
      res.status(403).json({ error: 'Payments go through the payment company: use Pay with mobile money' });
      return;
    }
    const authUser = req.authUser!;
    const body = req.body ?? {};
    const bookingId = parsePositiveInt(body.bookingId);
    if (!bookingId) {
      res.status(400).json({ error: 'Valid bookingId is required' });
      return;
    }

    const paymentRail = body.paymentRail;
    if (!VALID_PAYMENT_RAILS.has(paymentRail)) {
      res.status(400).json({ error: 'Valid paymentRail is required' });
      return;
    }

    const db = await getDb();
    const bookingRes = await db.query<any>(
      'SELECT id, provider_id, tourist_user_id, data FROM bookings WHERE id = $1',
      [bookingId]
    );
    if (!bookingRes.rows.length) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }
    const bookingRow = bookingRes.rows[0];

    // An operator must not be able to mark their own booking as paid: a recorded payment is
    // what later allows the trip to be completed and reviewed.
    const isAllowed =
      authUser.role === 'admin' ||
      (authUser.role === 'tourist' && bookingRow.tourist_user_id === authUser.id);

    if (!isAllowed) {
      res.status(403).json({ error: 'Forbidden: only the traveler can pay for this booking' });
      return;
    }

    const existingTx = await db.query<any>(
      'SELECT id FROM transactions WHERE booking_id = $1',
      [bookingId]
    );
    if (existingTx.rows.length > 0) {
      res.status(409).json({ error: 'Transaction already recorded for this booking' });
      return;
    }

    // Derive all monetary figures strictly from the server-computed booking
    const bookingData = bookingRow.data;
    const txId = `TX-${crypto.randomInt(10000, 99999)}`;
    const tx = {
      id: txId,
      bookingId,
      providerId: bookingRow.provider_id,
      touristName: bookingData.touristName,
      grossTZS: bookingData.amountTZS,
      platformFeeTZS: bookingData.commissionTZS,
      netTZS: bookingData.netPayoutTZS,
      paymentRail,
      status: 'Paid' as const,
      payoutRef: `PAYOUT-${bookingData.referenceCode}`,
      date: new Date().toISOString().split('T')[0]
    };

    await db.query(
      'INSERT INTO transactions (id, booking_id, provider_id, data) VALUES ($1, $2, $3, $4)',
      [tx.id, tx.bookingId, tx.providerId, JSON.stringify(tx)]
    );

    res.status(201).json({ success: true, transaction: tx });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to record transaction' });
  }
});

// --- REVIEW ENTITY REST ENDPOINTS ---

apiRouter.get('/reviews', async (_req: Request, res: Response) => {
  try {
    const db = await getDb();
    const result = await db.query<any>('SELECT data FROM reviews ORDER BY id DESC');
    res.json({ reviews: result.rows.map((r) => r.data) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});

apiRouter.post(
  '/reviews',
  requireAuth,
  requireRole('tourist', 'admin'),
  reviewLimiter,
  async (req: Request, res: Response) => {
    try {
      const authUser = req.authUser!;
      const body = req.body ?? {};

      const providerId = parsePositiveInt(body.providerId);
      if (!providerId) {
        res.status(400).json({ error: 'Valid providerId is required' });
        return;
      }

      const rating = Number(body.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        res.status(400).json({ error: 'Rating must be an integer between 1 and 5' });
        return;
      }

      if (!isNonEmptyString(body.comment, 2000)) {
        res.status(400).json({ error: 'Review comment is required (max 2000 characters)' });
        return;
      }

      if (!isNonEmptyString(body.bookingRef, 60)) {
        res.status(400).json({ error: 'bookingRef is required to submit a verified review' });
        return;
      }

      const bookingRef = body.bookingRef.trim();
      const db = await getDb();

      // Match completed booking by bookingRef + providerId
      const bookingRes = await db.query<any>(
        `SELECT id, provider_id, tourist_user_id, status, data
         FROM bookings
         WHERE data->>'referenceCode' = $1`,
        [bookingRef]
      );
      if (!bookingRes.rows.length) {
        res.status(404).json({ error: 'Booking reference not found' });
        return;
      }

      const bookingRow = bookingRes.rows[0];
      if (bookingRow.provider_id !== providerId) {
        res.status(400).json({ error: 'Booking does not belong to the specified provider' });
        return;
      }

      if (authUser.role !== 'admin' && bookingRow.tourist_user_id !== authUser.id) {
        res.status(403).json({ error: 'Forbidden: you can only review your own completed bookings' });
        return;
      }

      if (bookingRow.data?.status !== 'Completed') {
        res.status(400).json({ error: 'Reviews are only allowed for Completed bookings' });
        return;
      }

      // Enforce one review per booking
      const existingRev = await db.query<any>(
        'SELECT id FROM reviews WHERE booking_id = $1 OR booking_ref = $2',
        [bookingRow.id, bookingRef]
      );
      if (existingRev.rows.length > 0 || bookingRow.data?.hasReview) {
        res.status(409).json({ error: 'A review has already been submitted for this booking' });
        return;
      }

      const nextIdRes = await db.query<any>(
        "SELECT nextval('reviews_id_seq')::int AS next_id"
      );
      const reviewId = Number(nextIdRes.rows[0]?.next_id || 1);

      const newReview = {
        id: reviewId,
        providerId,
        touristName: isNonEmptyString(body.touristName, 120)
          ? body.touristName.trim()
          : authUser.name,
        rating,
        comment: body.comment.trim(),
        date: new Date().toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        }),
        tripPackage: bookingRow.data.listingTitle,
        bookingRef
      };

      await db.query(
        `INSERT INTO reviews (id, provider_id, tourist_user_id, booking_id, booking_ref, data)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          reviewId,
          providerId,
          authUser.id,
          bookingRow.id,
          bookingRef,
          JSON.stringify(newReview)
        ]
      );

      // Mark booking as reviewed
      const updatedBookingData = { ...bookingRow.data, hasReview: true };
      await db.query('UPDATE bookings SET data = $1 WHERE id = $2', [
        JSON.stringify(updatedBookingData),
        bookingRow.id
      ]);

      // Recalculate provider rating & reviewsCount on server
      const allProvReviews = await db.query<any>(
        'SELECT data FROM reviews WHERE provider_id = $1',
        [providerId]
      );
      if (allProvReviews.rows.length > 0) {
        const ratings = allProvReviews.rows.map((r) => Number(r.data.rating) || 5);
        const avg = Number(
          (ratings.reduce((sum, val) => sum + val, 0) / ratings.length).toFixed(1)
        );
        const provRes = await db.query<any>('SELECT data FROM providers WHERE id = $1', [providerId]);
        if (provRes.rows.length) {
          const provData = {
            ...provRes.rows[0].data,
            rating: avg,
            reviewsCount: ratings.length
          };
          await db.query('UPDATE providers SET data = $1 WHERE id = $2', [
            JSON.stringify(provData),
            providerId
          ]);
        }
      }

      res.status(201).json({ success: true, review: newReview });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to submit review' });
    }
  }
);

apiRouter.post(
  '/reviews/:id/response',
  requireAuth,
  requireRole('provider', 'admin'),
  reviewLimiter,
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid review ID' });
        return;
      }

      const { responseText } = req.body ?? {};
      if (!isNonEmptyString(responseText, 2000)) {
        res.status(400).json({ error: 'responseText is required (max 2000 characters)' });
        return;
      }

      const authUser = req.authUser!;
      const db = await getDb();
      const revRes = await db.query<any>(
        'SELECT provider_id, data FROM reviews WHERE id = $1',
        [id]
      );
      if (!revRes.rows.length) {
        res.status(404).json({ error: 'Review not found' });
        return;
      }

      const row = revRes.rows[0];
      if (authUser.role !== 'admin' && row.provider_id !== getUserProviderId(authUser)) {
        res.status(403).json({ error: 'Forbidden: you can only respond to reviews on your own profile' });
        return;
      }

      const updatedReview = { ...row.data, providerResponse: responseText.trim() };
      await db.query('UPDATE reviews SET data = $1 WHERE id = $2', [
        JSON.stringify(updatedReview),
        id
      ]);

      res.json({ success: true, review: updatedReview });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to respond to review' });
    }
  }
);

// --- SAVED PROVIDERS ENDPOINTS ---

apiRouter.get('/saved', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = req.authUser!;
    const db = await getDb();
    const result = await db.query<any>(
      'SELECT provider_id FROM saved_providers WHERE user_id = $1',
      [authUser.id]
    );
    res.json({ savedProviderIds: result.rows.map((r) => Number(r.provider_id)) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch saved providers' });
  }
});

apiRouter.post('/saved', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = req.authUser!;
    const providerId = parsePositiveInt(req.body?.providerId);
    if (!providerId) {
      res.status(400).json({ error: 'Valid providerId is required' });
      return;
    }

    const db = await getDb();
    const provCheck = await db.query<any>('SELECT id FROM providers WHERE id = $1', [providerId]);
    if (!provCheck.rows.length) {
      res.status(404).json({ error: 'Provider not found' });
      return;
    }

    const existing = await db.query<any>(
      'SELECT provider_id FROM saved_providers WHERE user_id = $1 AND provider_id = $2',
      [authUser.id, providerId]
    );

    // An explicit wish (saved: true/false) is safe to replay from the offline outbox; without it,
    // the request toggles as before.
    const wish = typeof req.body?.saved === 'boolean' ? req.body.saved : !existing.rows.length;
    let isSaved = false;
    if (!wish) {
      if (existing.rows.length) {
        await db.query('DELETE FROM saved_providers WHERE user_id = $1 AND provider_id = $2', [authUser.id, providerId]);
      }
      isSaved = false;
    } else if (existing.rows.length) {
      isSaved = true;
    } else {
      await db.query(
        'INSERT INTO saved_providers (user_id, provider_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [authUser.id, providerId]
      );
      isSaved = true;
    }

    const allSaved = await db.query<any>(
      'SELECT provider_id FROM saved_providers WHERE user_id = $1',
      [authUser.id]
    );
    res.json({
      success: true,
      isSaved,
      savedProviderIds: allSaved.rows.map((r) => Number(r.provider_id))
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to toggle saved provider' });
  }
});

// --- ADMIN-ONLY DEMO RESET (Blocked in production and unless ALLOW_DEMO_RESET=true) ---

apiRouter.post(
  '/reset',
  requireAuth,
  requireRole('admin'),
  async (_req: Request, res: Response) => {
    try {
      if (process.env.NODE_ENV === 'production') {
        res.status(403).json({ error: 'Demo reset is disabled in production' });
        return;
      }
      if (process.env.ALLOW_DEMO_RESET !== 'true') {
        res.status(403).json({ error: 'Demo reset is disabled (ALLOW_DEMO_RESET!=true)' });
        return;
      }

      const db = await getDb();
      await db.exec(`
        DELETE FROM leads;
        DELETE FROM bookings;
        DELETE FROM reviews;
        DELETE FROM transactions;
        DELETE FROM payouts;
        DELETE FROM ledger_entries;
        DELETE FROM payment_webhook_events;
        DELETE FROM payment_intents;
        DELETE FROM listings;
        DELETE FROM provider_payout_settings;
        DELETE FROM providers;
        DELETE FROM saved_providers;
        DELETE FROM user_prefs;
        DELETE FROM rebook_suggestions;
      `);

      for (const p of initialProviders) {
        const ownerId = p.id === 1 ? 'usr-provider-demo-1' : null;
        await db.query(
          'INSERT INTO providers (id, category, name, owner_user_id, verified, verification_status, data) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [
            p.id,
            p.category,
            p.name,
            ownerId,
            Boolean(p.verified),
            p.verified ? 'tanexpo_verified' : 'application_submitted',
            JSON.stringify(p)
          ]
        );
      }
      for (const l of initialListings) {
        await db.query(
          'INSERT INTO listings (id, provider_id, category, title, data) VALUES ($1, $2, $3, $4, $5)',
          [l.id, l.providerId, l.category, l.title, JSON.stringify(l)]
        );
      }
      for (const ld of initialLeads) {
        await db.query(
          'INSERT INTO leads (id, provider_id, tourist_user_id, status, data) VALUES ($1, $2, $3, $4, $5)',
          [ld.id, ld.providerId, null, ld.status, JSON.stringify(ld)]
        );
      }
      for (const b of initialBookings) {
        const touristUid = b.id === 1001 ? 'usr-tourist-demo-1' : null;
        await db.query(
          'INSERT INTO bookings (id, provider_id, tourist_user_id, status, data) VALUES ($1, $2, $3, $4, $5)',
          [b.id, b.providerId, touristUid, b.status, JSON.stringify(b)]
        );
      }
      for (const r of initialReviews) {
        await db.query(
          'INSERT INTO reviews (id, provider_id, data) VALUES ($1, $2, $3)',
          [r.id, r.providerId, JSON.stringify(r)]
        );
      }
      for (const tx of initialTransactions) {
        await db.query(
          'INSERT INTO transactions (id, booking_id, provider_id, data) VALUES ($1, $2, $3, $4)',
          [tx.id, tx.bookingId, tx.providerId, JSON.stringify(tx)]
        );
      }
      await db.query(
        'INSERT INTO saved_providers (user_id, provider_id) VALUES ($1, 1), ($1, 2), ($1, 3)',
        ['usr-tourist-demo-1']
      );

      res.json({ success: true, message: 'Database reset to verified seed state' });
    } catch (err: any) {
      res.status(500).json({ error: 'Reset failed' });
    }
  }
);

// --- ADMIN-ONLY BACKUP EXPORT (Excludes password_hash and app_sessions) ---

apiRouter.get(
  '/admin/backup',
  requireAuth,
  requireRole('admin'),
  async (_req: Request, res: Response) => {
    try {
      const db = await getDb();
      const [usersRes, providersRes, listingsRes, leadsRes, bookingsRes, reviewsRes, txRes, savedRes] =
        await Promise.all([
          db.query<any>(
            'SELECT id, email, phone, name, role, tourist_profile, provider_profile, created_at FROM users ORDER BY created_at ASC'
          ),
          db.query<any>('SELECT id, category, name, owner_user_id, verified, verification_status, data FROM providers ORDER BY id ASC'),
          db.query<any>('SELECT id, provider_id, category, title, data FROM listings ORDER BY id ASC'),
          db.query<any>('SELECT id, provider_id, tourist_user_id, status, data FROM leads ORDER BY id ASC'),
          db.query<any>('SELECT id, provider_id, tourist_user_id, listing_id, lead_id, status, data FROM bookings ORDER BY id ASC'),
          db.query<any>('SELECT id, provider_id, tourist_user_id, booking_id, booking_ref, data FROM reviews ORDER BY id ASC'),
          db.query<any>('SELECT id, booking_id, provider_id, data FROM transactions ORDER BY id ASC'),
          db.query<any>('SELECT user_id, provider_id FROM saved_providers ORDER BY user_id, provider_id')
        ]);

      const payload = {
        exportedAt: new Date().toISOString(),
        schemaVersion: 1,
        tables: {
          users: usersRes.rows,
          providers: providersRes.rows,
          listings: listingsRes.rows,
          leads: leadsRes.rows,
          bookings: bookingsRes.rows,
          reviews: reviewsRes.rows,
          transactions: txRes.rows,
          saved_providers: savedRes.rows
        }
      };

      const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
      const filename = `tanexpo-backup-${getDarTodayStr()}.json.gz`;
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(gz);
    } catch (err: any) {
      console.error('Admin backup export failed:', err?.message || 'unknown error');
      res.status(500).json({ error: 'Backup export failed' });
    }
  }
);

// --- ADMIN-ONLY RECOVERY BACKUP (everything needed to bring the business back; encrypted) ---
// Holds password hashes and two-step secrets, so it needs the admin's password again and is only
// produced encrypted with BACKUP_ENCRYPTION_KEY. Restore: scripts/restore-backup.ts (docs/BACKUPS.md).
apiRouter.post(
  '/admin/backup/full',
  requireAuth,
  requireRole('admin'),
  passwordCheckLimiter,
  async (req: Request, res: Response) => {
    try {
      if (!backupKeyConfigured()) {
        res.status(503).json({ error: 'Set BACKUP_ENCRYPTION_KEY on the server first (see docs/BACKUPS.md)' });
        return;
      }
      const db = await getDb();
      const u = await db.query<any>('SELECT password_hash FROM users WHERE id = $1', [req.authUser!.id]);
      const pw = typeof req.body?.password === 'string' ? req.body.password : '';
      const check = await verifyPassword(pw, u.rows[0]?.password_hash);
      if (!check.valid) {
        res.status(401).json({ error: 'Wrong password' });
        return;
      }
      const payload = await createBackup(db);
      const file = encryptBackup(payload);
      await audit(db, {
        actorUserId: req.authUser!.id,
        actorRole: 'admin',
        action: 'backup.downloaded',
        entity: 'backup',
        entityId: payload.exportedAt,
        detail: { tables: Object.keys(payload.tables).length, bytes: file.length }
      });
      const stamp = payload.exportedAt.replace(/[:.]/g, '-');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="tanexpo-recovery-${stamp}.txbk"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(file);
    } catch (err: any) {
      console.error('Recovery backup failed:', err?.message || 'unknown error');
      res.status(500).json({ error: 'Recovery backup failed' });
    }
  }
);

// Admin: run the WhatsApp reminder/digest jobs now (support, demos, tests)
apiRouter.post(
  '/admin/whatsapp/run-jobs',
  requireAuth,
  requireRole('admin'),
  async (req: Request, res: Response) => {
    try {
      const summary = await runScheduledJobs({ forceDigest: req.body?.forceDigest === true });
      res.json({ success: true, summary });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to run scheduled jobs' });
    }
  }
);

apiRouter.use(mediaRouter);
apiRouter.use('/whatsapp', whatsappRouter);
apiRouter.use('/payments', paymentsRouter);
apiRouter.use(businessRouter);
apiRouter.use(offlinePaymentsRouter);
apiRouter.use(licencesRouter);
apiRouter.use(twoFactorRouter);
apiRouter.use(errorsRouter);
apiRouter.use(smartRouter);

apiRouter.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

