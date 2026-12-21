// Finds official store pages for games on other PC stores: GOG, Microsoft Store, itch.io and Epic Games Store.
// Only links that we can confirm by title on the store's own API or page are saved.
// Nothing is guessed. Results go to scripts/cache/stores.json and are merged into games.json by fetch-games.mjs.
//
// Run: node scripts/fetch-stores.mjs
//   Optional: STORE=gog,microsoft,itch,epic  LIMIT=100 START=0  ITCH_TOP=2000  EPIC_TOP=3000
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const p = (...x) => join(ROOT, ...x);
const CACHE = p('scripts/cache', 'stores.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'VaultCatalog/1.0 (legal game catalog; store link lookup)';
const STORES = (process.env.STORE || 'gog,microsoft,itch,epic').split(',').filter(Boolean);
const LIMIT = Number(process.env.LIMIT || 0);
const START = Number(process.env.START || 0);
const ITCH_TOP = Number(process.env.ITCH_TOP || 1500);
const EPIC_TOP = Number(process.env.EPIC_TOP || 2000);
const MS_TOP = Number(process.env.MS_TOP || 3000);

const allGames = JSON.parse(readFileSync(p('src/data/games.json'), 'utf8'));
const games = allGames.slice(START, LIMIT ? START + LIMIT : undefined);
let cache = {};
try {
  cache = JSON.parse(readFileSync(CACHE, 'utf8'));
} catch {}

function normTitle(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[™®©]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function baseSlug(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

async function getText(url, timeout = 20000) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

async function getJson(url, timeout = 20000) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function save() {
  writeFileSync(CACHE, JSON.stringify(cache));
}

function has(entry, store) {
  return Object.prototype.hasOwnProperty.call(entry, store);
}

// ---------------------------------------------------------------- GOG

async function lookupGog(game) {
  const want = normTitle(game.name);
  const url = 'https://catalog.gog.com/v1/catalog?limit=20&query=' + encodeURIComponent(game.name) + '&countryCode=US&locale=en-US';
  const j = await getJson(url);
  const products = (j && j.products) || [];
  // The base game is usually type 'game'. Some single-game pages (for example a bundle-in-one page) use 'pack'.
  const exact = products.find((x) => (x.productType === 'game' || x.productType === 'pack') && normTitle(x.title) === want);
  if (exact) return 'https://www.gog.com/en/game/' + exact.slug;
  // "Name - Standard Edition" or "Name - Complete Edition" is still the game's own store page.
  const edition = products.find((x) => x.productType === 'game' && new RegExp('^' + escapeRe(want) + ' (standard|complete|definitive|ultimate|game of the year|goty|enhanced|deluxe) edition$').test(normTitle(x.title)));
  return edition ? 'https://www.gog.com/en/game/' + edition.slug : null;
}

// ---------------------------------------------------------------- Microsoft Store

const MS_APP = '22203.1401.0.0';
const MS_SUFFIX = /^( standard edition| pc| windows 10| windows 11| for windows| pc standard edition)?$/;

async function lookupMicrosoft(game) {
  const want = normTitle(game.name);
  const url =
    'https://storeedgefd.dsx.mp.microsoft.com/v9.0/pages/searchResults?appVersion=' +
    MS_APP +
    '&market=US&locale=en-US&deviceFamily=windows.desktop&mediaType=games&query=' +
    encodeURIComponent(game.name);
  const j = await getJson(url);
  const rows = [];
  for (const block of j || []) {
    const list = block && block.Payload && block.Payload.SearchResults;
    if (Array.isArray(list)) rows.push(...list);
  }
  for (const r of rows) {
    if (!r || !r.ProductId || !r.Title) continue;
    const t = normTitle(r.Title);
    if (t === want || (t.startsWith(want) && MS_SUFFIX.test(t.slice(want.length)))) {
      return 'https://apps.microsoft.com/detail/' + r.ProductId;
    }
  }
  return null;
}

// ---------------------------------------------------------------- itch.io

async function lookupItch(game) {
  const want = normTitle(game.name);
  const html = await getText('https://itch.io/search?q=' + encodeURIComponent(game.name));
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = m[1];
    if (!/\bgame_link\b/.test(attrs) || !/\btitle\b/.test(attrs)) continue;
    const hm = attrs.match(/\bhref="([^"]+)"/i);
    if (!hm) continue;
    const href = decodeEntities(hm[1]);
    if (!/^https:\/\/[a-z0-9-]+\.itch\.io\/[^/]+/i.test(href)) continue;
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (normTitle(text) === want) {
      // Only the game's own developer or publisher page. Random re-uploads with the same title are not store pages for this game.
      let host = '';
      try {
        host = new URL(href).hostname.split('.')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
      } catch {}
      const names = [...(game.developers || []), ...(game.publishers || [])].map((n) => String(n).toLowerCase().replace(/[^a-z0-9]/g, ''));
      const ownPage = host.length >= 4 && names.some((n) => n.length >= 4 && (n === host || host.startsWith(n) || n.startsWith(host)));
      if (ownPage) return href;
    }
  }
  return null;
}

// ---------------------------------------------------------------- Epic Games Store

const epicCache = new Map();

async function lookupEpic(game) {
  const want = normTitle(game.name);
  const base = baseSlug(game.name);
  const slugs = [base];
  if (base.startsWith('the-')) slugs.push(base.slice(4));
  for (const slug of slugs) {
    if (!slug) continue;
    let res = epicCache.get(slug);
    if (res === undefined) {
      try {
        res = await getJson('https://store-content.ak.epicgames.com/api/en-US/content/products/' + encodeURIComponent(slug));
      } catch {
        res = null;
      }
      epicCache.set(slug, res);
    }
    if (res && normTitle(res.productName || res._title) === want) {
      return 'https://store.epicgames.com/en-US/p/' + slug;
    }
  }
  return null;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------- workers

const LOOKUPS = {
  gog: { fn: lookupGog, pause: 100, workers: 4 },
  microsoft: { fn: lookupMicrosoft, pause: 60, workers: 6 },
  itch: { fn: lookupItch, pause: 180, workers: 4 },
  epic: { fn: lookupEpic, pause: 60, workers: 4 },
};

async function runStore(store) {
  const cfg = LOOKUPS[store];
  if (!cfg) throw new Error('Unknown store ' + store);
  const eligible = games.filter((g) => {
    if (store === 'itch' && g.rank > ITCH_TOP) return false;
    if (store === 'epic' && g.rank > EPIC_TOP) return false;
    if (store === 'microsoft' && g.rank > MS_TOP) return false;
    const e = cache[g.appId];
    return !(e && has(e, store));
  });
  if (!eligible.length) {
    console.log(store + ': nothing to do');
    return;
  }
  console.log(store + ': looking up ' + eligible.length + ' games…');
  let next = 0;
  let done = 0;
  let found = 0;
  async function worker() {
    while (next < eligible.length) {
      const g = eligible[next++];
      let link = null;
      try {
        link = await cfg.fn(g);
      } catch {
        // Network or timeout: do not save a "none" result, so the next run tries again.
        await sleep(cfg.pause);
        continue;
      }
      if (!cache[g.appId]) cache[g.appId] = {};
      cache[g.appId][store] = link || null;
      done++;
      if (link) found++;
      if (done % 50 === 0) {
        save();
        console.log('  ' + store + ' ' + done + '/' + eligible.length + ' (found ' + found + ')');
      }
      await sleep(cfg.pause);
    }
  }
  await Promise.all(Array.from({ length: cfg.workers }, () => worker()));
  save();
  console.log(store + ': checked ' + done + ' games, found ' + found + ' links');
}

for (const store of STORES) {
  await runStore(store);
}
console.log('Saved scripts/cache/stores.json');
