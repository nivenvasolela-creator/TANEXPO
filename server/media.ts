import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import rateLimit from 'express-rate-limit';
import { getDb } from './db.js';
import { requireAuth, requireRole } from './auth.js';
import { getSupabaseStorage, type SupabaseStorageConfig } from './config.js';

/*
 * Photos and videos on tour packages and on operators' business profiles.
 *
 * Files are stored on the same persistent disk as the database (MEDIA_DIR, default
 * <parent of PG_DATA_DIR>/media) under random names, and served from /media/<name>.
 * The file type is decided by reading the file's first bytes, never by the name or the
 * Content-Type the client claims, so nothing but real images and videos can be stored or served.
 * Photos are resized and stripped of location data on the phone before upload.
 *
 * With SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set, files go to a public Supabase Storage bucket
 * instead (free hosts wipe their disk on restart) and the stored URL points there. The same
 * checks run first; only the bytes' destination changes.
 */

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 40 * 1024 * 1024;
export const MAX_IMAGES_PER_LISTING = 12;
export const MAX_VIDEOS_PER_LISTING = 3;

export interface ListingMedia {
  id: string;
  kind: 'image' | 'video';
  url: string;
  mime: string;
  bytes: number;
  createdAt: string;
}

export function getMediaDir(): string {
  if (process.env.MEDIA_DIR?.trim()) return path.resolve(process.env.MEDIA_DIR.trim());
  const pgDir = path.resolve(process.env.PG_DATA_DIR?.trim() || './.data/pg');
  return path.join(path.dirname(pgDir), 'media');
}

/** Identify a file from its leading bytes. Returns null for anything that is not an allowed image/video. */
export function sniffMedia(buf: Buffer): { kind: 'image' | 'video'; mime: string; ext: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { kind: 'image', mime: 'image/png', ext: 'png' };
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { kind: 'image', mime: 'image/webp', ext: 'webp' };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { kind: 'video', mime: 'video/webm', ext: 'webm' };
  }
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (brand === 'qt  ') return { kind: 'video', mime: 'video/quicktime', ext: 'mov' };
    // HEIC/AVIF stills also use ftyp; only accept video brands.
    if (/^(heic|heix|hevc|heim|heis|mif1|msf1|avif|avis)$/.test(brand)) return null;
    return { kind: 'video', mime: 'video/mp4', ext: 'mp4' };
  }
  return null;
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime'
};

/**
 * New Supabase secret keys (sb_secret_...) go on the `apikey` header only: sent as a Bearer token
 * too, Supabase parses them as a JWT and rejects the request. Legacy service_role keys are JWTs
 * (they start with "eyJ") and are also sent as a Bearer token. Legacy keys stop working at the
 * end of 2026, so use a secret key.
 */
function storageHeaders(cfg: SupabaseStorageConfig, extra: Record<string, string> = {}): Record<string, string> {
  const legacyJwt = cfg.serviceKey.startsWith('eyJ');
  return { apikey: cfg.serviceKey, ...(legacyJwt ? { Authorization: `Bearer ${cfg.serviceKey}` } : {}), ...extra };
}

let bucketReady: Promise<void> | null = null;

/** Creates the public bucket once (an existing bucket is fine). */
function ensureBucket(cfg: SupabaseStorageConfig): Promise<void> {
  if (!bucketReady) {
    bucketReady = (async () => {
      const res = await fetch(`${cfg.url}/storage/v1/bucket`, {
        method: 'POST',
        headers: storageHeaders(cfg, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: cfg.bucket,
          name: cfg.bucket,
          public: true,
          file_size_limit: MAX_VIDEO_BYTES,
          allowed_mime_types: Object.values(MIME_BY_EXT)
        })
      });
      if (res.ok) return;
      const text = await res.text().catch(() => '');
      if (res.status === 409 || /already exists|Duplicate/i.test(text)) return;
      throw new Error(`Could not create storage bucket (${res.status})`);
    })().catch((err) => {
      bucketReady = null;
      throw err;
    });
  }
  return bucketReady;
}

/** Public URL of an object in the bucket. */
function publicUrl(cfg: SupabaseStorageConfig, name: string): string {
  return `${cfg.url}/storage/v1/object/public/${cfg.bucket}/${name}`;
}

async function storeFile(name: string, mime: string, buf: Buffer): Promise<string> {
  const cfg = getSupabaseStorage();
  if (!cfg) {
    const dir = getMediaDir();
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, name), buf, { flag: 'wx' });
    return `/media/${name}`;
  }
  await ensureBucket(cfg);
  const res = await fetch(`${cfg.url}/storage/v1/object/${cfg.bucket}/${name}`, {
    method: 'POST',
    headers: storageHeaders(cfg, {
      'Content-Type': mime,
      'Cache-Control': 'max-age=31536000',
      'x-upsert': 'false'
    }),
    body: new Uint8Array(buf)
  });
  if (!res.ok) throw new Error(`Storage upload failed (${res.status})`);
  return publicUrl(cfg, name);
}

/** Serves /media/<random>.<ext> with safe headers. Names are generated by us, so nothing else matches. */
export function mediaStatic() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const m = req.path.match(/^\/([a-f0-9]{32})\.(jpg|png|webp|mp4|webm|mov)$/);
    if (!m || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.status(404).end();
      return;
    }
    const file = path.join(getMediaDir(), `${m[1]}.${m[2]}`);
    if (!fs.existsSync(file)) {
      res.status(404).end();
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // sendFile handles Range requests, which phones need to stream video.
    res.sendFile(file, { headers: { 'Content-Type': MIME_BY_EXT[m[2]] } }, (err) => {
      if (err && !res.headersSent) next(err);
    });
  };
}

const FILE_NAME = /([a-f0-9]{32}\.(?:jpg|png|webp|mp4|webm|mov))$/;

function removeMediaFile(url: string): void {
  const local = url.match(/^\/media\/([a-f0-9]{32}\.(?:jpg|png|webp|mp4|webm|mov))$/);
  if (local) {
    fs.promises.unlink(path.join(getMediaDir(), local[1])).catch(() => {});
    return;
  }
  const cfg = getSupabaseStorage();
  const name = url.match(FILE_NAME)?.[1];
  // Only ever delete objects in our own bucket, named the way we name them.
  if (!cfg || !name || url !== publicUrl(cfg, name)) return;
  fetch(`${cfg.url}/storage/v1/object/${cfg.bucket}`, {
    method: 'DELETE',
    headers: storageHeaders(cfg, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: [name] })
  }).catch(() => {});
}

/** Deletes every stored file of a listing or business profile (used when it is deleted). */
export function removeListingMediaFiles(listingData: any): void {
  const media: ListingMedia[] = Array.isArray(listingData?.media) ? listingData.media : [];
  for (const item of media) removeMediaFile(item.url);
}

export const MAX_IMAGES_PER_PROFILE = 20;
export const MAX_VIDEOS_PER_PROFILE = 3;

interface MediaOwner {
  /** URL segment and table: package media live on listings, business media on providers. */
  path: 'listings' | 'providers';
  table: 'listings' | 'providers';
  /** Messages for when the limit is reached (full sentences so they can be translated). */
  tooManyImages: (max: number) => string;
  tooManyVideos: (max: number) => string;
  maxImages: number;
  maxVideos: number;
  /** Returns the row's id + data when the signed-in user may change it; otherwise answers and returns null. */
  load: (req: Request, res: Response) => Promise<{ id: number; data: any; providerId: number } | null>;
}

async function loadOwnedListing(req: Request, res: Response): Promise<{ id: number; data: any; providerId: number } | null> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid listing ID' });
    return null;
  }
  const db = await getDb();
  const result = await db.query<any>('SELECT id, provider_id, data FROM listings WHERE id = $1', [id]);
  if (!result.rows.length) {
    res.status(404).json({ error: 'Listing not found' });
    return null;
  }
  const row = result.rows[0];
  const authUser = req.authUser!;
  const ownProviderId = Number(authUser.providerProfile?.providerId);
  if (authUser.role !== 'admin' && row.provider_id !== ownProviderId) {
    res.status(403).json({ error: 'Forbidden: you can only change your own packages' });
    return null;
  }
  return { id, data: row.data, providerId: Number(row.provider_id) };
}

async function loadOwnedProviderProfile(req: Request, res: Response): Promise<{ id: number; data: any; providerId: number } | null> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid provider ID' });
    return null;
  }
  const db = await getDb();
  const result = await db.query<any>('SELECT id, owner_user_id, data FROM providers WHERE id = $1', [id]);
  if (!result.rows.length) {
    res.status(404).json({ error: 'Provider not found' });
    return null;
  }
  const row = result.rows[0];
  const authUser = req.authUser!;
  const ownProviderId = Number(authUser.providerProfile?.providerId);
  const isOwner = row.owner_user_id === authUser.id || (!row.owner_user_id && !authUser.staffOf && ownProviderId === id);
  if (authUser.role !== 'admin' && !isOwner) {
    res.status(403).json({ error: 'Forbidden: you can only change your own business profile' });
    return null;
  }
  return { id, data: row.data, providerId: id };
}

const OWNERS: MediaOwner[] = [
  {
    path: 'listings',
    table: 'listings',
    tooManyImages: (max) => `A package can have at most ${max} photos.`,
    tooManyVideos: (max) => `A package can have at most ${max} videos.`,
    maxImages: MAX_IMAGES_PER_LISTING,
    maxVideos: MAX_VIDEOS_PER_LISTING,
    load: loadOwnedListing
  },
  {
    path: 'providers',
    table: 'providers',
    tooManyImages: (max) => `A business profile can have at most ${max} photos.`,
    tooManyVideos: (max) => `A business profile can have at most ${max} videos.`,
    maxImages: MAX_IMAGES_PER_PROFILE,
    maxVideos: MAX_VIDEOS_PER_PROFILE,
    load: loadOwnedProviderProfile
  }
];

/** Storage space per operator for all photos and videos together (MEDIA_QUOTA_MB, default 400 MB). */
export function mediaQuotaBytes(): number {
  const mb = Number(process.env.MEDIA_QUOTA_MB);
  return (Number.isFinite(mb) && mb > 0 ? mb : 400) * 1024 * 1024;
}

/** Bytes already stored by one operator: their business profile plus every package. */
async function operatorMediaBytes(providerId: number): Promise<number> {
  const db = await getDb();
  const r = await db.query<any>(
    `SELECT COALESCE(SUM((m->>'bytes')::bigint), 0)::bigint AS n FROM (
       SELECT jsonb_array_elements(CASE WHEN jsonb_typeof(data->'media') = 'array' THEN data->'media' ELSE '[]'::jsonb END) AS m FROM listings WHERE provider_id = $1
       UNION ALL
       SELECT jsonb_array_elements(CASE WHEN jsonb_typeof(data->'media') = 'array' THEN data->'media' ELSE '[]'::jsonb END) FROM providers WHERE id = $1
     ) t`,
    [providerId]
  );
  return Number(r.rows[0]?.n || 0);
}

async function saveMedia(owner: MediaOwner, id: number, data: any, media: ListingMedia[]): Promise<any> {
  const db = await getDb();
  const updated = { ...data, media };
  // owner.table is one of two fixed names, never user input.
  await db.query(`UPDATE ${owner.table} SET data = $1 WHERE id = $2`, [JSON.stringify(updated), id]);
  return updated;
}

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => `media:${req.authUser?.id || 'anon'}`,
  validate: { keyGeneratorIpFallback: false },
  message: { error: 'Too many uploads. Please try again in an hour.' }
});

export const mediaRouter = express.Router();

// The response names the updated record the way the app stores it.
const resultKey = (owner: MediaOwner) => (owner.path === 'listings' ? 'listing' : 'provider');

for (const owner of OWNERS) {
  // Upload one photo or video. Body: the raw file bytes.
  mediaRouter.post(
    `/${owner.path}/:id/media`,
    requireAuth,
    requireRole('provider', 'admin'),
    uploadLimiter,
    express.raw({ type: () => true, limit: MAX_VIDEO_BYTES }),
    async (req: Request, res: Response) => {
      try {
        const target = await owner.load(req, res);
        if (!target) return;
        const buf: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const type = sniffMedia(buf);
        if (!type) {
          res.status(415).json({ error: 'Only JPEG, PNG or WebP photos and MP4, WebM or MOV videos can be uploaded.' });
          return;
        }
        if (type.kind === 'image' && buf.length > MAX_IMAGE_BYTES) {
          res.status(413).json({ error: 'Photos can be at most 8 MB.' });
          return;
        }
        const media: ListingMedia[] = Array.isArray(target.data.media) ? target.data.media : [];
        const sameKind = media.filter((m) => m.kind === type.kind).length;
        const max = type.kind === 'image' ? owner.maxImages : owner.maxVideos;
        if (sameKind >= max) {
          res.status(409).json({ error: type.kind === 'image' ? owner.tooManyImages(max) : owner.tooManyVideos(max) });
          return;
        }

        if (req.authUser!.role !== 'admin') {
          const used = await operatorMediaBytes(target.providerId);
          if (used + buf.length > mediaQuotaBytes()) {
            res.status(413).json({ error: `Your photos and videos are using all ${Math.round(mediaQuotaBytes() / 1048576)} MB of your space. Remove some to add more.` });
            return;
          }
        }

        const name = `${crypto.randomBytes(16).toString('hex')}.${type.ext}`;
        const url = await storeFile(name, type.mime, buf);

        const item: ListingMedia = {
          id: name.split('.')[0].slice(0, 12),
          kind: type.kind,
          url,
          mime: type.mime,
          bytes: buf.length,
          createdAt: new Date().toISOString()
        };
        const updated = await saveMedia(owner, target.id, target.data, [...media, item]);
        res.status(201).json({ success: true, media: item, [resultKey(owner)]: updated });
      } catch {
        res.status(500).json({ error: 'Upload failed' });
      }
    }
  );

  // Remove one item.
  mediaRouter.delete(
    `/${owner.path}/:id/media/:mediaId`,
    requireAuth,
    requireRole('provider', 'admin'),
    async (req: Request, res: Response) => {
      try {
        const target = await owner.load(req, res);
        if (!target) return;
        const media: ListingMedia[] = Array.isArray(target.data.media) ? target.data.media : [];
        const item = media.find((m) => m.id === req.params.mediaId);
        if (!item) {
          res.status(404).json({ error: 'Photo or video not found' });
          return;
        }
        const updated = await saveMedia(owner, target.id, target.data, media.filter((m) => m.id !== item.id));
        removeMediaFile(item.url);
        res.json({ success: true, [resultKey(owner)]: updated });
      } catch {
        res.status(500).json({ error: 'Could not remove it' });
      }
    }
  );

  // Make a photo the cover (first in the list).
  mediaRouter.put(
    `/${owner.path}/:id/media/:mediaId/cover`,
    requireAuth,
    requireRole('provider', 'admin'),
    async (req: Request, res: Response) => {
      try {
        const target = await owner.load(req, res);
        if (!target) return;
        const media: ListingMedia[] = Array.isArray(target.data.media) ? target.data.media : [];
        const item = media.find((m) => m.id === req.params.mediaId);
        if (!item || item.kind !== 'image') {
          res.status(404).json({ error: 'Photo not found' });
          return;
        }
        const updated = await saveMedia(owner, target.id, target.data, [item, ...media.filter((m) => m.id !== item.id)]);
        res.json({ success: true, [resultKey(owner)]: updated });
      } catch {
        res.status(500).json({ error: 'Could not set the cover photo' });
      }
    }
  );
}
