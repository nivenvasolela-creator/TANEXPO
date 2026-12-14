// Photos for the "Discover Tanzania" guide (src/data/discoverPlaces.ts). Same rules as
// import-photos.mjs: freely licensed files from Wikimedia Commons only (which also holds many
// Flickr photos shared under Creative Commons), resized to WebP 640/1280 into public/photos as
// d-<place id>, with author and licence written to public/photos/credits.json.
// Run: node scripts/import-discover-photos.mjs [slot ...]
// A place whose search finds nothing suitable keeps a plain card (no photo of somewhere else).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const OUT = path.resolve(process.env.PHOTOS_OUT || 'public/photos');
const UA = 'Mozilla/5.0 (compatible; photo-import-script/1.0)';
const OK_LICENCE = /^(cc0|public domain|pd|cc by(-sa)? [1-4]\.0|cc by(-sa)? 2\.5)/i;
const PEOPLE = /portrait|selfie|wedding|tourist|people|man |woman|girl|boy|child|group photo/i;
// Maps, drawings and close-ups of single animals or objects make poor place photos.
const NOT_A_VIEW = /\bmap\b|karte|carte|txu-|drawing|engraving|figure|statue|bovine|kinyongia|chamael|boomslang|snake|frog|insect|butterfly|beetle|cat-fish|logo|sign\b|document|scan/i;

// slot -> [search queries tried in order], must (title must match), avoid
export const SLOTS = {
  'd-hero': { cat: ['Mount Kilimanjaro from Tanzania', 'Kibo (volcano)', 'Mount Kilimanjaro'], q: ['Kilimanjaro from Tanzania savanna', 'Mount Kilimanjaro elephants', 'Kilimanjaro sunrise'], must: /kilimanjaro|kibo/i, avoid: /amboseli|kenya/i },
  'd-arusha-np': { cat: ['Arusha National Park', 'Momella Lakes'], q: ['Arusha National Park giraffe', 'Momella lakes', 'Arusha National Park'], must: /arusha national park|momella|momela|ngurdoto/i },
  'd-mount-meru': { q: ['Mount Meru Tanzania', 'Mount Meru summit'], must: /meru/i },
  'd-lake-natron': { cat: ['Lake Natron'], q: ['Lake Natron flamingos', 'Lake Natron'], must: /natron/i },
  'd-ol-doinyo-lengai': { q: ['Ol Doinyo Lengai', 'Oldoinyo Lengai volcano'], must: /lengai/i },
  'd-olduvai': { cat: ['Olduvai Gorge'], q: ['Olduvai Gorge', 'Oldupai Gorge'], must: /olduvai|oldupai/i },
  'd-mkomazi': { cat: ['Mkomazi National Park'], q: ['Mkomazi National Park', 'Mkomazi'], must: /mkomazi/i },
  'd-grumeti-ikorongo': { cat: ['Grumeti River', 'Grumeti Game Reserve'], q: ['Grumeti River wildebeest', 'Grumeti'], must: /grumeti|ikorongo/i },
  'd-maswa': { q: ['Maswa Game Reserve', 'Maswa'], must: /maswa/i },
  'd-mount-hanang': { q: ['Mount Hanang', 'Hanang'], must: /hanang/i },
  'd-materuni': { q: ['Materuni waterfall', 'Materuni'], must: /materuni/i },
  'd-chemka': { cat: ['Kikuletwa Hot Springs', 'Chemka Hot Springs'], q: ['Chemka hot springs', 'Kikuletwa hot springs', 'Kikuletwa'], must: /chemka|kikuletwa/i },
  'd-heritage-centre': { q: ['Cultural Heritage Centre Arusha', 'Cultural Heritage Arusha'], must: /heritage/i },
  'd-kondoa': { cat: ['Kondoa Rock-Art Sites', 'Kondoa Irangi Rock Paintings', 'Kolo rock art'], q: ['Kondoa rock art', 'Kolo rock paintings', 'Kondoa Irangi rock'], must: /kondoa|kolo/i },
  'd-usambara': { cat: ['Usambara Mountains', 'Lushoto', 'Irente viewpoint'], q: ['Usambara Mountains', 'Lushoto Irente', 'Usambara Lushoto'], must: /usambara|lushoto|irente|amani/i },
  'd-paje-jambiani': { q: ['Paje beach Zanzibar kitesurfing', 'Paje Zanzibar', 'Jambiani beach'], must: /paje|jambiani/i },
  'd-chumbe': { cat: ['Chumbe Island'], q: ['Chumbe Island', 'Chumbe Island Coral Park'], must: /chumbe/i },
  'd-prison-island': { q: ['Prison Island Zanzibar tortoise', 'Changuu Island', 'Prison Island Zanzibar'], must: /prison island|changuu/i },
  'd-jozani': { q: ['Zanzibar red colobus Jozani', 'Jozani forest', 'Zanzibar red colobus'], must: /jozani|colobus/i },
  'd-pemba': { q: ['Pemba Island Tanzania', 'Pemba Zanzibar beach', 'Pemba island'], must: /pemba/i, avoid: /mozambique|pemba bay|cabo delgado/i },
  'd-bagamoyo': { cat: ['Bagamoyo', 'Kaole ruins'], q: ['Bagamoyo', 'Kaole ruins'], must: /bagamoyo|kaole/i },
  'd-kilwa': { q: ['Kilwa Kisiwani Great Mosque', 'Kilwa Kisiwani', 'Husuni Kubwa'], must: /kilwa|husuni/i },
  'd-saadani': { cat: ['Saadani National Park'], q: ['Saadani National Park', 'Saadani'], must: /saadani/i },
  'd-bongoyo-mbudya': { cat: ['Bongoyo Island', 'Mbudya Island'], q: ['Bongoyo Island', 'Mbudya Island'], must: /bongoyo|mbudya/i },
  'd-pangani': { cat: ['Pangani', 'Pangani River'], q: ['Pangani Tanzania', 'Pangani river'], must: /pangani/i },
  'd-amboni': { cat: ['Amboni Caves'], q: ['Amboni Caves', 'Amboni cave Tanga'], must: /amboni/i },
  'd-tongoni': { cat: ['Tongoni Ruins', 'Tongoni'], q: ['Tongoni ruins', 'Tongoni'], must: /tongoni/i },
  'd-nyerere': { q: ['Rufiji River Selous boat', 'Nyerere National Park', 'Selous Game Reserve'], must: /rufiji|selous|nyerere/i },
  'd-selous': { cat: ['Selous Game Reserve'], q: ['Selous Game Reserve', 'Selous wild dog', 'Selous'], must: /selous/i },
  'd-ruaha': { q: ['Ruaha National Park', 'Ruaha baobab', 'Great Ruaha River'], must: /ruaha/i },
  'd-rungwa-kizigo-muhesi': { cat: ['Rungwa Game Reserve', 'Rungwa River'], q: ['Rungwa Game Reserve', 'Rungwa'], must: /rungwa|kizigo|muhesi/i },
  'd-mikumi': { q: ['Mikumi National Park', 'Mikumi'], must: /mikumi/i },
  'd-udzungwa': { cat: ['Udzungwa Mountains National Park', 'Udzungwa Mountains', 'Sanje Falls'], q: ['Udzungwa Mountains', 'Sanje waterfall', 'Udzungwa'], must: /udzungwa|sanje/i },
  'd-kitulo': { cat: ['Kitulo National Park', 'Kitulo Plateau'], q: ['Kitulo Plateau', 'Kitulo National Park', 'Kitulo'], must: /kitulo/i },
  'd-matema': { q: ['Matema beach Lake Nyasa', 'Matema', 'Lake Nyasa Tanzania', 'Livingstone Mountains Tanzania'], must: /matema|nyasa|livingstone mountains/i },
  'd-mbozi': { cat: ['Mbozi meteorite', 'Mbosi meteorite'], q: ['Mbozi meteorite', 'Mbosi meteorite'], must: /mbozi|mbosi/i },
  'd-isimila': { q: ['Isimila', 'Isimila Stone Age'], must: /isimila/i },
  'd-gombe': { cat: ['Gombe Stream National Park', 'Chimpanzees in Gombe Stream National Park'], q: ['Gombe chimpanzee', 'Gombe Stream National Park', 'Gombe'], must: /gombe/i },
  'd-mahale': { q: ['Mahale Mountains National Park', 'Mahale Mountains', 'Mahale chimpanzee'], must: /mahale/i },
  'd-katavi': { cat: ['Katavi National Park'], q: ['Katavi National Park', 'Katavi hippo', 'Katavi'], must: /katavi/i },
  'd-rubondo': { cat: ['Rubondo Island National Park', 'Rubondo Island'], q: ['Rubondo Island', 'Rubondo'], must: /rubondo/i },
  'd-saanane': { q: ['Saanane Island', 'Saa Nane Island', 'Saanane'], must: /saanane|saa nane/i },
  'd-burigi-chato': { q: ['Burigi-Chato National Park', 'Lake Burigi', 'Burigi'], must: /burigi/i },
  'd-ibanda-kyerwa': { cat: ['Ibanda-Kyerwa National Park', 'Kyerwa District'], q: ['Ibanda-Kyerwa National Park', 'Kyerwa'], must: /ibanda|kyerwa/i },
  'd-rumanyika-karagwe': { cat: ['Rumanyika-Karagwe National Park', 'Karagwe District'], q: ['Rumanyika-Karagwe National Park', 'Karagwe'], must: /rumanyika|karagwe/i },
  'd-ugalla': { cat: ['Ugalla River National Park', 'Ugalla River'], q: ['Ugalla River', 'Ugalla'], must: /ugalla/i },
  'd-kigosi': { cat: ['Kigosi National Park', 'Kigosi Game Reserve'], q: ['Kigosi', 'Malagarasi wetland'], must: /kigosi|malagarasi/i },
  'd-moyowosi': { q: ['Moyowosi', 'Malagarasi River'], must: /moyowosi|malagarasi/i },
  'd-kalambo': { cat: ['Kalambo Falls'], q: ['Kalambo Falls', 'Kalambo'], must: /kalambo/i },
  'd-ujiji': { q: ['Livingstone Memorial Ujiji', 'Ujiji'], must: /ujiji|livingstone/i },
  'd-tarangire-elephant': { q: ['Tarangire elephants', 'Tarangire National Park'], must: /tarangire/i }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (params) => {
  const url = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ format: 'json', origin: '*', ...params });
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) {
      const j = await res.json().catch(() => null);
      if (j && !j.error) return j;
    }
    await sleep(10000 * (attempt + 1));
  }
  throw new Error('Commons API failed');
};
const strip = (html) => String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

fs.mkdirSync(OUT, { recursive: true });
const creditsPath = path.join(OUT, 'credits.json');
const credits = fs.existsSync(creditsPath) ? JSON.parse(fs.readFileSync(creditsPath, 'utf8')) : {};
const only = process.argv.slice(2);
const misses = [];

const PIPROPS = { prop: 'imageinfo', iiprop: 'url|size|extmetadata|mime', iiurlwidth: '1600' };
const fetchSource = async (src) => {
  if (src.startsWith('cat:')) {
    const d = await api({ action: 'query', generator: 'categorymembers', gcmtitle: 'Category:' + src.slice(4), gcmtype: 'file', gcmlimit: '60', ...PIPROPS }).catch(() => ({}));
    // Category files come in no useful order: prefer the largest landscape photos.
    return Object.values(d.query?.pages || {}).sort((a, b) => (b.imageinfo?.[0]?.width || 0) - (a.imageinfo?.[0]?.width || 0));
  }
  const d = await api({ action: 'query', generator: 'search', gsrsearch: `${src} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '30', ...PIPROPS }).catch(() => ({}));
  return Object.values(d.query?.pages || {}).sort((a, b) => a.index - b.index);
};

for (const [slot, { q, cat = [], must, avoid, skip }] of Object.entries(SLOTS)) {
  if (only.length && !only.includes(slot)) continue;
  if (!only.length && credits[slot] && fs.existsSync(path.join(OUT, `${slot}-1280.webp`))) continue;
  let done = false;
  for (const src of [...cat.map((c) => 'cat:' + c), ...q]) {
    if (done) break;
    const pages = await fetchSource(src);
    for (const p of pages) {
      if (skip && skip.test(p.title)) continue;
      const ii = p.imageinfo?.[0];
      if (!ii || !/jpeg|png/.test(ii.mime) || ii.width < 1000 || ii.width < ii.height * 1.15) continue;
      if ((!src.startsWith('cat:') && !must.test(p.title)) || PEOPLE.test(p.title) || NOT_A_VIEW.test(p.title) || (avoid && avoid.test(p.title))) continue;
      const md = ii.extmetadata || {};
      const licence = strip(md.LicenseShortName?.value);
      if (!OK_LICENCE.test(licence)) continue;
      const img = await fetch(ii.thumburl || ii.url, { headers: { 'User-Agent': UA } });
      if (!img.ok) { await sleep(6000); continue; }
      const buf = Buffer.from(await img.arrayBuffer());
      for (const w of [640, 1280]) {
        await sharp(buf).rotate().resize({ width: w, height: Math.round(w * 0.66), fit: 'cover', position: 'attention' })
          .webp({ quality: w === 640 ? 62 : 68 }).toFile(path.join(OUT, `${slot}-${w}.webp`));
      }
      credits[slot] = {
        title: p.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, ''),
        author: (strip(md.Artist?.value) || 'Unknown').slice(0, 120),
        licence,
        licenceUrl: md.LicenseUrl?.value || '',
        source: ii.descriptionurl
      };
      fs.writeFileSync(creditsPath, JSON.stringify(credits, null, 2));
      console.log(`ok   ${slot.padEnd(26)} ${licence.padEnd(14)} ${credits[slot].title.slice(0, 70)}`);
      done = true;
      break;
    }
    await sleep(1500);
  }
  if (!done) { misses.push(slot); console.log(`MISS ${slot}`); }
  await sleep(2500);
}
if (misses.length) console.log('No suitable free photo:', misses.join(' '));
