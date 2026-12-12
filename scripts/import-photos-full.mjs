// Full-screen copies of the destination photos: for each photo in public/photos/credits.json,
// downloads the same Commons file at up to 2048px and saves <slot>-full.webp WITHOUT cropping,
// so the full-screen viewer shows the whole picture sharply. Cards keep the small cropped files.
// Usage: node scripts/import-photos-full.mjs [slot ...]
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const OUT = path.resolve(process.env.PHOTOS_OUT || 'public/photos');
const UA = 'Mozilla/5.0 (compatible; photo-import-script/1.0)';
const credits = JSON.parse(fs.readFileSync(path.join(OUT, 'credits.json'), 'utf8'));
const only = process.argv.slice(2);

for (const [slot, c] of Object.entries(credits)) {
  if (only.length && !only.includes(slot)) continue;
  const dest = path.join(OUT, `${slot}-full.webp`);
  if (!only.length && fs.existsSync(dest)) continue;
  const file = decodeURIComponent(String(c.source).split('/wiki/')[1] || '');
  if (!file) { console.log(`MISS ${slot}: no source`); continue; }
  const url = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({
    format: 'json', action: 'query', titles: file, prop: 'imageinfo', iiprop: 'url|size', iiurlwidth: '2048'
  });
  let buf = null;
  for (let attempt = 0; attempt < 4 && !buf; attempt++) {
    try {
      const info = await (await fetch(url, { headers: { 'User-Agent': UA } })).json();
      const ii = Object.values(info.query?.pages || {})[0]?.imageinfo?.[0];
      if (!ii) break;
      const img = await fetch(ii.thumburl || ii.url, { headers: { 'User-Agent': UA } });
      if (img.ok) buf = Buffer.from(await img.arrayBuffer());
      else await new Promise((r) => setTimeout(r, 8000 * (attempt + 1)));
    } catch { await new Promise((r) => setTimeout(r, 8000)); }
  }
  if (!buf) { console.log(`MISS ${slot}`); continue; }
  const out = await sharp(buf).rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 72 }).toFile(dest);
  console.log(`ok   ${slot.padEnd(22)} ${out.width}x${out.height} ${Math.round(out.size / 1024)} KB`);
  await new Promise((r) => setTimeout(r, 2500));
}
