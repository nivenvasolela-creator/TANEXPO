import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import helmet from 'helmet';
import path from 'path';
import { apiRouter } from './server/api.js';
import { recordError } from './server/errors.js';
import { installSeo } from './server/seo.js';
import { getDb, databaseTlsStatus } from './server/db.js';
import { getPaymentsMode, getSupabaseStorage, assertPaymentConfig, getPaymentGateway } from './server/config.js';
import { bookingIntegrityGuard } from './server/guards.js';
import { startScheduler } from './server/scheduler.js';
import { mediaStatic } from './server/media.js';
import { apiRateLimiter } from './server/auth.js';
import { realtimeRouter, idempotency } from './server/realtime.js';

function getFrameAncestors(): string[] {
  if (process.env.NODE_ENV === 'production') {
    const raw = process.env.ALLOW_FRAME_ANCESTORS;
    if (raw && raw.trim()) {
      const parsed = raw
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parsed.length > 0) return parsed;
    }
    return ["'none'"];
  }
  return ["'self'", 'https://aistudio.google.com', 'https://*.google.com'];
}

async function startServer() {
  if (!process.env.NODE_ENV) {
    console.warn('[STARTUP WARNING] NODE_ENV is not set; defaulting to development behavior.');
  }
  if (process.env.NODE_ENV === 'production' && getPaymentsMode() !== 'live') {
    console.warn(
      '[STARTUP WARNING] Running in production with PAYMENTS_MODE=simulated. Do not accept real customer funds until PAYMENTS_MODE=live.'
    );
  }
  if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL?.trim()) {
    console.warn(
      '[STARTUP NOTICE] No DATABASE_URL: using the embedded database in PG_DATA_DIR. It needs exactly one instance and a disk that survives restarts. See DEPLOYMENT.md for Supabase.'
    );
  }
  if (process.env.NODE_ENV === 'production' && process.env.DATABASE_URL?.trim() && !getSupabaseStorage()) {
    console.warn(
      '[STARTUP NOTICE] DATABASE_URL is set but Supabase Storage is not: package photos and videos go to the local disk. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on hosts that wipe their disk.'
    );
  }

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  // How many proxies sit in front of the app (Northflank/Render: 1). Rate limits use the address
  // this yields; Money desk > Security shows what the server sees.
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS);
  app.set('trust proxy', Number.isInteger(proxyHops) && proxyHops >= 0 && proxyHops <= 5 ? proxyHops : 1);

  // Browser features the app never uses are switched off for every page (location stays on for
  // "Near me"; photo uploads use a file picker, which this does not affect).
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), payment=(), usb=(), serial=(), bluetooth=(), geolocation=(self), interest-cohort=()');
    next();
  });

  app.use(
    helmet({
      contentSecurityPolicy: isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              fontSrc: ["'self'", 'data:'],
              imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
              // Package videos may live in Supabase Storage (its exact origin only).
              mediaSrc: ["'self'", 'blob:', ...(getSupabaseStorage() ? [getSupabaseStorage()!.url] : [])],
              connectSrc: ["'self'", 'https:'],
              manifestSrc: ["'self'"],
              workerSrc: ["'self'"],
              frameAncestors: getFrameAncestors(),
              // Helmet adds upgrade-insecure-requests by default. Over plain http (a laptop demo
              // opened at its network address) it makes the browser fetch the app's scripts over
              // https, which fails and leaves a blank page. Real hosts already force https.
              upgradeInsecureRequests: null
            }
          }
        : false,
      crossOriginEmbedderPolicy: false,
      // Send only our domain (never page paths) with outgoing requests; OpenStreetMap's tile
      // usage policy asks for a referer.
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      xFrameOptions: false
    })
  );

  // Attach requestId and emit structured JSON request logs for /api without bodies or PII
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = crypto.randomUUID();
    (req as any).requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    const start = Date.now();

    res.on('finish', () => {
      if (req.originalUrl.startsWith('/api')) {
        const cleanPath = req.originalUrl.split('?')[0];
        console.log(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            requestId,
            method: req.method,
            path: cleanPath,
            status: res.statusCode,
            durationMs: Date.now() - start
          })
        );
      }
    });
    next();
  });

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf;
      }
    })
  );

  // Payment companies may post callbacks as form data instead of JSON.
  app.use('/api/payments/webhook', express.urlencoded({ extended: false, limit: '100kb' }));

  // Clean 400 on malformed JSON bodies
  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (err && err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request body' });
      return;
    }
    next(err);
  });

  // Refuse to start with unsafe payment settings (e.g. live mode on the mock gateway).
  try {
    assertPaymentConfig();
    console.log(`Payments: mode=${getPaymentsMode()} gateway=${getPaymentGateway()}`);
  } catch (e: any) {
    console.error('[FATAL] Payment settings:', e?.message || e);
    process.exit(1);
  }

  // Initialize Postgres DB on boot (fail fast if unavailable)
  try {
    console.log('Initializing PostgreSQL database...');
    await getDb();
    console.log('PostgreSQL database connected and ready.');
    const tls = databaseTlsStatus();
    if (tls.fallbackReason) {
      void recordError('server', `Database certificate not verified (${tls.fallbackReason}). Connection is encrypted but unchecked: set DATABASE_CA_CERT or check the database host.`);
    }
  } catch (e: any) {
    console.error('[FATAL] Database initialization failed:', e?.message || e);
    process.exit(1);
  }

  // Overall request limit per connection for the whole API (webhook excluded inside).
  app.use('/api', apiRateLimiter);
  // Any API answer of 500 or more is kept for the admin's Errors list (and alerted, if set up).
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.on('finish', () => {
      if (res.statusCode >= 500) void recordError('server', `${res.statusCode} on ${req.method} ${req.baseUrl}${req.path}`);
    });
    next();
  });

  // A write sent again with the same Idempotency-Key (phone retrying after a dropped answer, or
  // replaying its offline outbox) gets the first answer back instead of happening twice.
  app.use('/api', idempotency());
  // Live updates: GET /api/events (Server-Sent Events) and POST /api/events/ticket.
  app.use('/api', realtimeRouter);

  // Integrity guard BEFORE apiRouter for POST /api/bookings
  app.post('/api/bookings', bookingIntegrityGuard);

  // API routes FIRST
  app.use('/api', apiRouter);

  // Package photos and videos uploaded by operators
  app.use('/media', mediaStatic());

  // Vite middleware for development
  if (!isProd) {
    // Loaded lazily: vite is a devDependency and is absent from production installs.
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, host: '0.0.0.0', port: PORT },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    installSeo(app, distPath);
    // The server bundle (dist/server.cjs) and its source map live next to the web files:
    // never hand them out. Checked on the decoded path so %2E-style spellings are caught too.
    app.use((req, res, next) => {
      let p = req.path;
      try { p = decodeURIComponent(p); } catch { /* malformed: fall through to the check */ }
      if (/(^|\/)server\.c?js(\.map)?$/i.test(p) || /\.map$/i.test(p)) {
        res.status(404).type('text/plain').set('Cache-Control', 'no-store').send('Not found');
        return;
      }
      next();
    });
    app.use(express.static(distPath));
    // A missing code file (an old version asking for its files after a deploy) is a plain 404,
    // never the app page: a page served as JavaScript breaks the screen instead of letting the
    // app notice and reload into the new version.
    app.use('/assets', (_req, res) => {
      res.status(404).type('text/plain').set('Cache-Control', 'no-store').send('Not found');
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Global Express 4-arg error handler (never leaks stack traces)
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const requestId = (req as any).requestId || 'unknown';
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        requestId,
        level: 'error',
        method: req.method,
        path: req.originalUrl.split('?')[0],
        message: err?.message || 'Unhandled server error'
      })
    );
    if (err?.type !== 'entity.too.large' && !(err?.status >= 400 && err?.status < 500)) {
      void recordError('server', err?.message || 'Unhandled server error', undefined, `${req.method} ${req.originalUrl.split('?')[0]}`);
    }
    if (res.headersSent) return;
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'That file is too large.', requestId });
      return;
    }
    res.status(500).json({ error: 'Internal server error', requestId });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TANEXPO server running on http://localhost:${PORT}`);
    startScheduler();
  });
}

process.on('unhandledRejection', (reason: any) => {
  console.error('Unhandled promise rejection:', reason?.message || reason);
  void recordError('server', `Unhandled rejection: ${reason?.message || reason}`);
});

startServer().catch((err) => {
  console.error('Failed to start TANEXPO server:', err?.message || err);
  process.exit(1);
});
