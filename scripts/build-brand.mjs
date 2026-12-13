// Builds every logo file (header mark, favicons, app icons, brand sheet) from the one source
// image: docs/brand/tanexpo-logo-source.png (copper T + swoosh + plane on pure black).
// Run: node scripts/build-brand.mjs
// The mark is lifted off the black exactly (alpha = brightest channel, colour divided back),
// so on black it looks identical to the source, glow included; no redrawing.
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const SRC = 'docs/brand/tanexpo-logo-source.png';
const PUB = 'public';
const BRAND = 'public/brand';
const BLACK = { r: 0, g: 0, b: 0, alpha: 1 };

const src = sharp(SRC).removeAlpha();
const { width, height } = await src.metadata();

// Bounding box of the mark (anything brighter than near-black).
const { data: rgb } = await src.clone().raw().toBuffer({ resolveWithObject: true });
let x0 = width, y0 = height, x1 = 0, y1 = 0;
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const i = (y * width + x) * 3;
  if (Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) > 24) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
}
const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
const markW = x1 - x0 + 1, markH = y1 - y0 + 1;

/** Square crop centred on the mark; `fill` = share of the square the mark's longer side takes. */
async function squareOnBlack(fill) {
  const side = Math.round(Math.max(markW, markH) / fill);
  const left = Math.round(cx - side / 2), top = Math.round(cy - side / 2);
  const pad = { top: Math.max(0, -top), left: Math.max(0, -left), bottom: Math.max(0, top + side - height), right: Math.max(0, left + side - width) };
  // Two steps: sharp would otherwise crop before padding.
  const padded = await sharp(SRC).removeAlpha().extend({ ...pad, background: BLACK }).png().toBuffer();
  return sharp(padded)
    .extract({ left: left + pad.left, top: top + pad.top, width: side, height: side })
    .png().toBuffer();
}

/** Rounded corners (transparent outside), for favicons on light or dark browser tabs. */
async function rounded(buf, size, radius) {
  const mask = Buffer.from(`<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" ry="${radius}"/></svg>`);
  return sharp(buf).resize(size, size).composite([{ input: mask, blend: 'dest-in' }]).png({ compressionLevel: 9 }).toBuffer();
}

const write = async (file, img) => {
  await img.toFile(file);
  console.log(file.padEnd(40), fs.statSync(file).size, 'bytes');
};

fs.mkdirSync(BRAND, { recursive: true });

// Everything keeps the logo's own black background, so it looks exactly like the source
// (the copper's darker shading comes from the black behind it; lifting it off would change it).

// Mark for the app (header, sign-up sheet, footer, voucher), shown in a rounded black tile.
await write(`${BRAND}/tanexpo-mark.webp`, sharp(await squareOnBlack(0.86)).resize(192, 192).webp({ quality: 92 }));
await write(`${BRAND}/tanexpo-mark-512.png`, sharp(await squareOnBlack(0.86)).resize(512, 512).png({ compressionLevel: 9 }));

// Favicons: black rounded square, mark as large as it goes (tabs are tiny).
const fav = await squareOnBlack(0.96);
const favPngs = {};
for (const s of [16, 32, 48]) favPngs[s] = await rounded(fav, s, Math.round(s * 0.2));
fs.writeFileSync(`${PUB}/favicon-32x32.png`, favPngs[32]);
fs.writeFileSync(`${PUB}/favicon-16x16.png`, favPngs[16]);
console.log(`${PUB}/favicon-32x32.png, favicon-16x16.png`);
// favicon.ico (PNG entries, understood by every current browser)
{
  const sizes = [16, 32, 48];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((s, i) => {
    const b = favPngs[s], e = 6 + i * 16;
    header.writeUInt8(s, e); header.writeUInt8(s, e + 1); header.writeUInt8(0, e + 2); header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(b.length, e + 8); header.writeUInt32LE(offset, e + 12);
    offset += b.length;
  });
  fs.writeFileSync(`${PUB}/favicon.ico`, Buffer.concat([header, ...sizes.map((s) => favPngs[s])]));
  console.log(`${PUB}/favicon.ico`, fs.statSync(`${PUB}/favicon.ico`).size, 'bytes');
}

// App icons on the logo's own black (home screen, splash, iOS).
const icon = await squareOnBlack(0.8);
await write(`${PUB}/pwa-192x192.png`, sharp(icon).resize(192, 192).png({ compressionLevel: 9 }));
await write(`${PUB}/pwa-512x512.png`, sharp(icon).resize(512, 512).png({ compressionLevel: 9 }));
await write(`${PUB}/apple-touch-icon.png`, sharp(await squareOnBlack(0.74)).resize(180, 180).png({ compressionLevel: 9 }));
// Maskable: Android may cut the icon to a circle; keep the mark inside the middle 80%.
await write(`${PUB}/pwa-maskable-512x512.png`, sharp(await squareOnBlack(0.6)).resize(512, 512).png({ compressionLevel: 9 }));

// Link previews (WhatsApp, Facebook, X): 1200x630, mark on black.
const ogMark = await sharp(await squareOnBlack(0.8)).resize(560, 560).png().toBuffer();
await write(`${PUB}/og-image.png`, sharp({ create: { width: 1200, height: 630, channels: 4, background: BLACK } })
  .composite([{ input: ogMark, left: 320, top: 35 }]).png({ compressionLevel: 9 }));

// Brand sheet: the mark on black and on the app's light background, plus the icon sizes.
{
  const W = 1600, H = 900;
  const markOnLight = await rounded(await squareOnBlack(0.86), 300, 64);
  const markOnBlack = await sharp(await squareOnBlack(0.8)).resize(520, 520).png().toBuffer();
  const icons = await Promise.all([192, 96, 48].map((s) => sharp(icon).resize(s, s).png().toBuffer()));
  const label = (t, x, y, fill = '#1F2A24', size = 28) => `<text x="${x}" y="${y}" font-family="Georgia, serif" font-size="${size}" fill="${fill}">${t}</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" fill="#FAF7F2"/>
    <rect x="40" y="40" width="600" height="640" rx="32" fill="#000"/>
    ${label('TANEXPO mark', 700, 90, '#1F2A24', 44)}
    ${label('Source: docs/brand/tanexpo-logo-source.png', 700, 135, '#6B7A72', 22)}
    ${label('Copper #CD7126 to #FDD183 on black #000000', 700, 170, '#6B7A72', 22)}
    ${label('On the app background', 700, 260, '#1F2A24', 26)}
    ${label('App icons', 1180, 260, '#1F2A24', 26)}
    ${label('Built by scripts/build-brand.mjs', 700, 860, '#6B7A72', 20)}
    <rect x="100" y="720" width="80" height="80" fill="#000"/><rect x="200" y="720" width="80" height="80" fill="#CD7126"/><rect x="300" y="720" width="80" height="80" fill="#E9903A"/><rect x="400" y="720" width="80" height="80" fill="#FDD183"/>
    ${label('#000000', 100, 830, '#6B7A72', 18)}${label('#CD7126', 200, 830, '#6B7A72', 18)}${label('#E9903A', 300, 830, '#6B7A72', 18)}${label('#FDD183', 400, 830, '#6B7A72', 18)}
  </svg>`;
  await write('docs/brand/tanexpo-brand-sheet.png', sharp(Buffer.from(svg)).composite([
    { input: markOnBlack, left: 80, top: 100 },
    { input: markOnLight, left: 760, top: 300 },
    { input: icons[0], left: 1180, top: 290 },
    { input: icons[1], left: 1400, top: 290 },
    { input: icons[2], left: 1400, top: 410 }
  ]).png({ compressionLevel: 9 }));
}
console.log('mark box in source:', { x0, y0, x1, y1 });
