// Splits src/data/games.json into files the site loads on demand:
//   public/data/meta.json        - counts, genre list and file sizes (small, loaded at startup)
//   public/data/cards/<n>.json   - card records in popularity order, 48 per file (page 0 loads at startup)
//   public/data/lite.json        - all compact records for search, filters, genre pages, MyPC and the game picker.
//                                  Loaded only when the user searches, filters or opens one of those pages.
//   public/data/slugmap.json     - slug -> detail file number (loaded only on a game page)
//   public/data/games/<n>.json   - full game records (about, screenshots, spec lines) in groups of 50
// Run: node scripts/build-data.mjs  (also runs automatically before npm run dev / npm run build)
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const p = (...x) => join(ROOT, ...x);
const CHUNK_SIZE = 50;
const CARD_PAGE_SIZE = 48;

const games = JSON.parse(readFileSync(p('src/data/games.json'), 'utf8'));
const OUT = p('public/data');
const GDIR = join(OUT, 'games');
const CDIR = join(OUT, 'cards');
if (!existsSync(GDIR)) mkdirSync(GDIR, { recursive: true });
if (!existsSync(CDIR)) mkdirSync(CDIR, { recursive: true });
for (const f of readdirSync(GDIR)) if (f.endsWith('.json')) rmSync(join(GDIR, f));
for (const f of readdirSync(CDIR)) if (f.endsWith('.json')) rmSync(join(CDIR, f));
if (existsSync(join(OUT, 'index.json'))) rmSync(join(OUT, 'index.json'));

const slugifyGenre = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Steam sometimes lists no genre. Use one honest fallback so every game has a genre page. */
function genresOf(g) {
  return g.genres && g.genres.length ? g.genres : ['Other'];
}

/** Two different Steam games can share a name. Add the developer so cards can tell them apart. */
const nameCount = new Map();
for (const g of games) {
  const k = g.name.trim().toLowerCase();
  nameCount.set(k, (nameCount.get(k) || 0) + 1);
}
const nameNote = new Map();
for (const g of games) {
  if (nameCount.get(g.name.trim().toLowerCase()) > 1) {
    const note = (g.developers && g.developers[0]) || (g.publishers && g.publishers[0]) || '';
    if (note) nameNote.set(g.slug, note);
  }
}

/** Keep only the fields that cards, search, filters and the PC check need. */
function compactReq(req) {
  if (!req) return null;
  const out = { lines: [] };
  for (const k of ['cpuScore', 'gpuScore', 'vram', 'ram', 'storage']) {
    if (req[k] !== undefined) out[k] = req[k];
  }
  if (Object.keys(out).length === 1) return null;
  return out;
}

function liteRecord(g) {
  const genres = genresOf(g);
  const search = [g.name, (g.developers || []).join(' '), (g.publishers || []).join(' '), genres.join(' '), g.releaseDate || '', g.isFree ? 'free to play' : '']
    .join(' ')
    .toLowerCase();
  const rec = {
    appId: g.appId,
    name: g.name,
    slug: g.slug,
    rank: g.rank,
    genres,
    releaseYear: g.releaseYear,
    metacritic: g.metacritic,
    isFree: g.isFree,
    price: g.price,
    controllerSupport: g.controllerSupport || undefined,
    capsuleImage: g.capsuleImage,
    specSource: g.specSource,
    officialMin: compactReq(g.officialMin),
    officialRec: compactReq(g.officialRec),
    search,
  };
  if (nameNote.get(g.slug)) rec.nameNote = nameNote.get(g.slug);
  return rec;
}

const lite = games.map(liteRecord);

// Genre counts for the home page chips and genre pages.
const genreMap = new Map();
for (const g of lite) {
  for (const name of g.genres) {
    const slug = slugifyGenre(name);
    const cur = genreMap.get(slug);
    if (cur) cur.count += 1;
    else genreMap.set(slug, { name, slug, count: 1 });
  }
}
const genres = [...genreMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

const newestYear = games.reduce((m, g) => Math.max(m, g.releaseYear || 0), 0);

// Detail files (about, screenshots, full spec lines).
const slugMap = {};
let chunks = 0;
for (let i = 0; i < games.length; i += CHUNK_SIZE) {
  const part = games.slice(i, i + CHUNK_SIZE).map((g) => (nameNote.has(g.slug) ? { ...g, nameNote: nameNote.get(g.slug) } : g));
  for (const g of part) slugMap[g.slug] = chunks;
  writeFileSync(join(GDIR, chunks + '.json'), JSON.stringify(part));
  chunks++;
}

// Card pages in popularity order (the default home view).
let cardPages = 0;
for (let i = 0; i < lite.length; i += CARD_PAGE_SIZE) {
  writeFileSync(join(CDIR, cardPages + '.json'), JSON.stringify(lite.slice(i, i + CARD_PAGE_SIZE)));
  cardPages++;
}

writeFileSync(join(OUT, 'lite.json'), JSON.stringify(lite));
writeFileSync(join(OUT, 'slugmap.json'), JSON.stringify(slugMap));
writeFileSync(
  join(OUT, 'meta.json'),
  JSON.stringify({ total: lite.length, newestYear, genres, cardPageSize: CARD_PAGE_SIZE, detailChunkSize: CHUNK_SIZE, cardPages }),
);

const mb = (n) => (n / 1e6).toFixed(2) + ' MB';
const size = (file) => mb(JSON.stringify(lite).length && readFileSync(file).length);
console.log(
  'Wrote public/data: meta.json (' + size(join(OUT, 'meta.json')) + '), cards/0.json (' + size(join(CDIR, '0.json')) + ', ' + cardPages + ' pages), ' +
    'lite.json (' + size(join(OUT, 'lite.json')) + ', ' + lite.length + ' games), slugmap.json (' + size(join(OUT, 'slugmap.json')) + '), ' +
    chunks + ' detail chunks',
);
