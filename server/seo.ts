import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { getDb } from './db.js';
import { initialDestinations } from '../src/data/destinationsData.js';
import { categories } from '../src/data/initialData.js';
import { DISCOVER_PLACES } from '../src/data/discoverPlaces.js';
import { DISCOVER_REGIONS, DISCOVER_THEMES } from '../src/data/discoverGuide.js';

/*
 * Pages Google and WhatsApp can read. The app is a single page that draws itself with
 * JavaScript, so link previews (WhatsApp, Facebook, X) and many crawlers saw only "TANEXPO".
 * For /places/<id> and /operators/<id> the server now fills in the title, description, photo and
 * structured data, plus a plain-text copy of the page inside #root (the app replaces it as soon
 * as it starts). Also /sitemap.xml and /robots.txt.
 * Operator contact details are never included (contact is shared only after a booking).
 */

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const short = (s: unknown, n = 160) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
/** JSON inside <script>: no way to close the tag early. */
const ldJson = (o: unknown) =>
  JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function baseUrl(req: Request): string {
  const fixed = process.env.PUBLIC_BASE_URL;
  if (fixed && /^https?:\/\/[^/\s]+$/.test(fixed.replace(/\/$/, ''))) return fixed.replace(/\/$/, '');
  const host = String(req.get('host') || '');
  // Without PUBLIC_BASE_URL, only a plain host name is used (a forged Host header cannot inject markup).
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? `${req.protocol}://${host}` : `${req.protocol}://localhost`;
}

/** /photos/x -> /photos/x-1280.webp (what the import script produces). */
function photoUrl(base: string, p: string | undefined): string {
  if (!p) return `${base}/og-image.png`;
  if (/^https?:\/\//.test(p)) return p;
  if (p.startsWith('/photos/') && !/\.\w+$/.test(p)) return `${base}${p}-1280.webp`;
  return `${base}${p.startsWith('/') ? p : `/${p}`}`;
}

interface PageMeta {
  title: string;
  description: string;
  image: string;
  url: string;
  type: string;
  jsonLd: unknown;
  bodyHtml: string;
}

function render(template: string, m: PageMeta): string {
  const t = esc(m.title);
  const d = esc(m.description);
  // Replacements are functions: a string replacement would treat "$&", "$`" or "$'" inside an
  // operator's name or description as instructions and copy parts of the page around.
  const put = (html: string, pattern: RegExp | string, text: string) => html.replace(pattern, () => text);
  let html = template;
  html = put(html, /<title>[\s\S]*?<\/title>/, `<title>${t}</title>`);
  html = put(html, /<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${d}" />`);
  html = put(html, /<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${esc(m.url)}" />`);
  html = put(html, /<meta property="og:type"[^>]*>/, `<meta property="og:type" content="${esc(m.type)}" />`);
  html = put(html, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${t}" />`);
  html = put(html, /<meta\s+property="og:description"[\s\S]*?\/>/, `<meta property="og:description" content="${d}" />`);
  html = put(html, /<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${esc(m.image)}" />\n    <meta property="og:url" content="${esc(m.url)}" />`);
  html = put(html, /<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${t}" />`);
  html = put(html, /<meta\s+name="twitter:description"[\s\S]*?\/>/, `<meta name="twitter:description" content="${d}" />`);
  html = put(html, /<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${esc(m.image)}" />`);
  html = put(html, '</head>', `    <script type="application/ld+json">${ldJson(m.jsonLd)}</script>\n  </head>`);
  html = put(html, '<div id="root"></div>', `<div id="root">${m.bodyHtml}</div>`);
  return html;
}

async function loadOperator(id: number) {
  const db = await getDb();
  const p = (await db.query<any>('SELECT data FROM providers WHERE id = $1', [id])).rows[0]?.data;
  if (!p || p.hidden === true) return null;
  const listings = (await db.query<any>('SELECT data FROM listings WHERE provider_id = $1 ORDER BY id', [id])).rows
    .map((r) => r.data)
    .filter((l) => l && l.active);
  return { p, listings };
}

export function installSeo(app: express.Express, distPath: string): void {
  let template: string | null = null;
  const getTemplate = () => {
    if (template === null) template = fs.readFileSync(path.join(distPath, 'index.html'), 'utf8');
    return template;
  };

  app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /media/\n\nSitemap: ${baseUrl(req)}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', async (req, res) => {
    const base = baseUrl(req);
    const urls = [
      `${base}/`,
      `${base}/discover`,
      ...DISCOVER_PLACES.map((p) => `${base}/discover/${p.id}`),
      ...initialDestinations.map((d) => `${base}/places/${encodeURIComponent(d.id)}`)
    ];
    try {
      const db = await getDb();
      const rows = (await db.query<any>('SELECT id, data FROM providers ORDER BY id')).rows;
      for (const r of rows) if (r.data && r.data.hidden !== true) urls.push(`${base}/operators/${r.id}`);
    } catch {
      /* places alone are still a useful sitemap */
    }
    res
      .type('application/xml')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`);
  });

  // The "Discover Tanzania" guide: the whole list for crawlers and link previews; the app opens it.
  app.get('/discover', (req: Request, res: Response) => {
    const base = baseUrl(req);
    const url = `${base}/discover`;
    const body = `<main style="max-width:860px;margin:0 auto;padding:24px;font-family:system-ui,sans-serif">
<p><a href="/">TANEXPO</a></p>
<h1>Discover Tanzania</h1>
<p>One country. Extraordinary worlds. A guide to ${DISCOVER_PLACES.length} parks, islands, mountains and heritage sites, with the best time to go.</p>
${DISCOVER_REGIONS.map((r) => `<h2>${esc(r.name)}</h2><p>${esc(r.blurb)}</p>`).join('\n')}
${DISCOVER_THEMES.map(
  (t) => `<h2>${esc(t.title)}</h2><ul>${DISCOVER_PLACES.filter((p) => p.theme === t.id)
    .map((p) => `<li><a href="/discover/${esc(p.id)}">${esc(p.name)}</a> (${esc(p.status)}): ${esc(p.blurb)}</li>`)
    .join('')}</ul>`
).join('\n')}
</main>`;
    res.set('Cache-Control', 'public, max-age=300');
    res.send(
      render(getTemplate(), {
        title: 'Discover Tanzania: national parks, islands, mountains and culture | TANEXPO',
        description: short(`A guide to ${DISCOVER_PLACES.length} places in Tanzania: the Serengeti, Zanzibar, Kilimanjaro, Ruaha, Gombe and more, with the best time to go and local operators.`),
        image: photoUrl(base, '/photos/kilimanjaro-summit'),
        url,
        type: 'website',
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          name: 'Discover Tanzania',
          url,
          itemListElement: DISCOVER_PLACES.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.name, url: `${base}/discover/${p.id}` }))
        },
        bodyHtml: body
      })
    );
  });

  app.get('/discover/:id', (req: Request, res: Response, next) => {
    const p = DISCOVER_PLACES.find((x) => x.id === req.params.id);
    if (!p) return next();
    const base = baseUrl(req);
    const url = `${base}/discover/${p.id}`;
    const body = `<main style="max-width:720px;margin:0 auto;padding:24px;font-family:system-ui,sans-serif">
<p><a href="/">TANEXPO</a> · <a href="/discover">Discover Tanzania</a></p>
<h1>${esc(p.name)}</h1>
<p><strong>${esc(p.status)}</strong> · ${esc(p.area)}</p>
<p>${esc(p.blurb)}</p>
<h2>Highlights</h2><ul>${p.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>
<h2>Best time to go</h2><p>${esc(p.best)}</p>
<h2>Getting there</h2><p>${esc(p.access)}</p>
${p.note ? `<p>${esc(p.note)}</p>` : ''}
<p><a href="/">Ask licensed local operators for a quote on TANEXPO</a></p>
</main>`;
    res.set('Cache-Control', 'public, max-age=300');
    res.send(
      render(getTemplate(), {
        title: `${p.name}: what to see and when to go | TANEXPO`,
        description: short(p.blurb),
        image: photoUrl(base, p.photo || '/photos/kilimanjaro-summit'),
        url,
        type: 'article',
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'TouristAttraction',
          name: p.name,
          description: short(p.blurb, 300),
          image: photoUrl(base, p.photo || '/photos/kilimanjaro-summit'),
          url,
          address: { '@type': 'PostalAddress', addressRegion: p.area, addressCountry: 'TZ' }
        },
        bodyHtml: body
      })
    );
  });

  app.get('/places/:id', (req: Request, res: Response, next) => {
    const d = initialDestinations.find((x) => x.id === req.params.id);
    if (!d) return next();
    const base = baseUrl(req);
    const url = `${base}/places/${encodeURIComponent(d.id)}`;
    const cat = categories.find((c) => c.id === d.categoryId);
    const body = `<main style="max-width:720px;margin:0 auto;padding:24px;font-family:system-ui,sans-serif">
<p><a href="/">TANEXPO</a> · ${esc(cat?.label || '')}</p>
<h1>${esc(d.name)}</h1>
<p><strong>${esc(d.tagline)}</strong></p>
<p>${esc(d.region)}</p>
<p>${esc(d.description)}</p>
<h2>Best time to visit</h2><p>${esc(d.bestTimeToVisit)}</p>
<h2>Highlights</h2><ul>${(d.highlights || []).map((h) => `<li>${esc(h)}</li>`).join('')}</ul>
<p><a href="/">Find licensed operators for ${esc(d.name)} on TANEXPO</a></p>
</main>`;
    res.set('Cache-Control', 'public, max-age=300');
    res.send(
      render(getTemplate(), {
        title: `${d.name}: guide, best time and tours | TANEXPO`,
        description: short(`${d.tagline}. ${d.description}`),
        image: photoUrl(base, d.featuredImage),
        url,
        type: 'article',
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'TouristAttraction',
          name: d.name,
          description: short(d.description, 300),
          image: photoUrl(base, d.featuredImage),
          url,
          address: { '@type': 'PostalAddress', addressRegion: d.region, addressCountry: 'TZ' }
        },
        bodyHtml: body
      })
    );
  });

  app.get('/operators/:id', async (req: Request, res: Response, next) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return next();
    try {
      const found = await loadOperator(id);
      if (!found) return next();
      const { p, listings } = found;
      const base = baseUrl(req);
      const url = `${base}/operators/${id}`;
      const cover = (p.media || []).find((m: any) => m?.type === 'photo')?.url || (listings.flatMap((l: any) => l.media || []).find((m: any) => m?.type === 'photo')?.url ?? undefined);
      const catPhoto = categories.find((c) => c.id === p.category)?.photo;
      const image = photoUrl(base, cover || catPhoto);
      const minPrice = listings.length ? Math.min(...listings.map((l: any) => Number(l.priceTZS) || Infinity)) : 0;
      const rating = Number(p.reviewsCount) > 0 ? `${Number(p.rating).toFixed(1)}★ (${p.reviewsCount} reviews). ` : '';
      const body = `<main style="max-width:720px;margin:0 auto;padding:24px;font-family:system-ui,sans-serif">
<p><a href="/">TANEXPO</a></p>
<h1>${esc(p.name)}</h1>
<p><strong>${esc(p.tagline)}</strong></p>
<p>${esc(p.location)}${p.verified ? ' · Verified by TANEXPO' : ''}</p>
<p>${esc(rating)}${esc(p.about)}</p>
${listings.length ? `<h2>Packages</h2><ul>${listings.map((l: any) => `<li>${esc(l.title)}: ${esc(l.duration)}, from TZS ${Number(l.priceTZS).toLocaleString('en-US')} ${esc(l.unit)}</li>`).join('')}</ul>` : ''}
<p><a href="/">Request a quote on TANEXPO</a></p>
</main>`;
      const ld: any = {
        '@context': 'https://schema.org',
        '@type': 'TravelAgency',
        name: p.name,
        description: short(p.about, 300),
        image,
        url,
        address: { '@type': 'PostalAddress', addressLocality: p.location, addressCountry: 'TZ' }
      };
      if (Number(p.reviewsCount) > 0) ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: Number(p.rating).toFixed(1), reviewCount: Number(p.reviewsCount) };
      if (minPrice > 0 && Number.isFinite(minPrice)) ld.priceRange = `From TZS ${minPrice.toLocaleString('en-US')}`;
      res.set('Cache-Control', 'public, max-age=300');
      res.send(
        render(getTemplate(), {
          title: `${p.name}, ${p.location} | TANEXPO`,
          description: short(`${p.tagline}. ${rating}${p.about}`),
          image,
          url,
          type: 'business.business',
          jsonLd: ld,
          bodyHtml: body
        })
      );
    } catch {
      next();
    }
  });
}
