export interface ReqBlock {
  lines: string[];
  os?: string;
  cpuText?: string;
  gpuText?: string;
  ramText?: string;
  storageText?: string;
  notes?: string;
  cpuKey?: string;
  cpuScore?: number;
  gpuKey?: string;
  gpuScore?: number;
  ram?: number;
  storage?: number;
  vram?: number;
  /** Which source (steam, pcgamingwiki, systemrequirementslab, community) supplied each field. */
  fieldSources?: Partial<Record<'cpu' | 'gpu' | 'vram' | 'ram' | 'storage' | 'os' | 'notes', SpecSource>>;
  /** Fields read by the conservative one-line prose parser (legacy Steam blocks). */
  proseFields?: Array<'cpu' | 'gpu' | 'ram' | 'storage'>;
}

/** Where a spec block comes from. Missing specs stay 'none'; we do not estimate them. */
export type SpecSource = 'steam' | 'pcgamingwiki' | 'systemrequirementslab' | 'community' | 'none';

export type StoreKey = 'epic' | 'gog' | 'microsoft' | 'itch';

export interface Game {
  appId: number;
  name: string;
  slug: string;
  /** Steam popularity order from our data pull. Lower number = more popular. */
  rank?: number;
  /** Where the minimum and recommended specs come from. */
  specSource?: { min: SpecSource; rec: SpecSource };
  /** Verified store pages on other PC stores. */
  storeLinks?: Partial<Record<StoreKey, string>>;
  shortDescription?: string;
  about?: string;
  headerImage?: string;
  capsuleImage: string;
  screenshots?: string[];
  genres: string[];
  releaseDate?: string;
  releaseYear?: number;
  developers?: string[];
  publishers?: string[];
  metacritic?: number;
  isFree: boolean;
  price?: string;
  controllerSupport?: string;
  storeUrl?: string;
  officialMin: ReqBlock | null;
  officialRec: ReqBlock | null;
  /** Lower-case text for search. Only in compact records. */
  search?: string;
  /** Developer name added when two different games share the same title. */
  nameNote?: string;
}

export interface GenreInfo {
  name: string;
  slug: string;
  count: number;
}

export interface CatalogMeta {
  total: number;
  newestYear: number;
  genres: GenreInfo[];
  cardPageSize: number;
  detailChunkSize: number;
  cardPages: number;
}

/** Number of full game records in each detail file (public/data/games/<n>.json). */
export const CHUNK_SIZE = 50;
const META_URL = '/data/meta.json';
const FIRST_CARDS_URL = '/data/cards/0.json';
const LITE_URL = '/data/lite.json';

let meta: CatalogMeta = { total: 0, newestYear: 0, genres: [], cardPageSize: 48, detailChunkSize: CHUNK_SIZE, cardPages: 0 };
let firstCards: Game[] = [];
/** Genre list. Filled by loadCatalog() from meta.json. */
export let genres: GenreInfo[] = [];

let loaded = false;
let loadPromise: Promise<void> | null = null;
let lite: Game[] | null = null;
let litePromise: Promise<Game[]> | null = null;
let slugMapPromise: Promise<Record<string, number>> | null = null;
const slugPos = new Map<string, number>();
const detailCache = new Map<string, Game>();
const chunkCache = new Map<number, Promise<Game[]>>();
const firstCardCache = new Map<number, Promise<Game[]>>();

export function isCatalogLoaded(): boolean {
  return loaded;
}

export function getCatalogMeta(): CatalogMeta {
  return meta;
}

/** The first 48 cards in popularity order. Ready at startup. */
export function getFirstCards(): Game[] {
  return firstCards;
}

export function isLiteLoaded(): boolean {
  return lite !== null;
}

function getJson<T>(url: string): Promise<T> {
  return fetch(url).then((res) => {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json() as Promise<T>;
  });
}

/** Fetch the small startup data: counts, genres and the first card page. */
export function loadCatalog(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = Promise.all([getJson<CatalogMeta>(META_URL), getJson<Game[]>(FIRST_CARDS_URL)])
    .then(([m, cards]) => {
      meta = { ...m, detailChunkSize: m.detailChunkSize || CHUNK_SIZE };
      genres = meta.genres;
      firstCards = cards;
      loaded = true;
    })
    .catch((err) => {
      loadPromise = null;
      throw err;
    });
  return loadPromise;
}

/** Fetch one more card page in popularity order (for the default home view). */
export function loadCardsPage(page: number): Promise<Game[]> {
  if (page === 0) return Promise.resolve(firstCards);
  let req = firstCardCache.get(page);
  if (!req) {
    req = getJson<Game[]>('/data/cards/' + page + '.json');
    firstCardCache.set(page, req);
    req.catch(() => firstCardCache.delete(page));
  }
  return req;
}

/** Load the full compact catalog. Used for search, filters, genre pages, MyPC and the game picker. */
export function loadLiteCatalog(): Promise<Game[]> {
  if (lite) return Promise.resolve(lite);
  if (litePromise) return litePromise;
  litePromise = getJson<Game[]>(LITE_URL)
    .then((data) => {
      lite = data;
      slugPos.clear();
      data.forEach((g, i) => slugPos.set(g.slug, i));
      return data;
    })
    .catch((err) => {
      litePromise = null;
      throw err;
    });
  return litePromise;
}

export function getLiteGames(): Game[] {
  return lite ?? [];
}

function loadSlugMap(): Promise<Record<string, number>> {
  if (!slugMapPromise) {
    slugMapPromise = getJson<Record<string, number>>('/data/slugmap.json').catch((err) => {
      slugMapPromise = null;
      throw err;
    });
  }
  return slugMapPromise;
}

function loadChunk(chunkNo: number): Promise<Game[]> {
  let req = chunkCache.get(chunkNo);
  if (!req) {
    req = getJson<Game[]>('/data/games/' + chunkNo + '.json');
    chunkCache.set(chunkNo, req);
    req.catch(() => chunkCache.delete(chunkNo));
  }
  return req;
}

/** Full record for one game (about, screenshots, spec lines). Loads its small detail file on first use. */
export function loadGameDetail(slug: string): Promise<Game | undefined> {
  const cached = detailCache.get(slug);
  if (cached) return Promise.resolve(cached);
  const fromChunk = (chunkNo: number) =>
    loadChunk(chunkNo).then((chunk) => {
      const game = chunk.find((g) => g.slug === slug);
      if (game) detailCache.set(slug, game);
      return game;
    });
  if (lite) {
    const pos = slugPos.get(slug);
    return pos === undefined ? Promise.resolve(undefined) : fromChunk(Math.floor(pos / CHUNK_SIZE));
  }
  return loadSlugMap().then((map) => {
    const chunkNo = map[slug];
    return chunkNo === undefined ? undefined : fromChunk(chunkNo);
  });
}

export function genreSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Steam sometimes lists no genre for a game. Use one honest fallback so every game has a genre page. */
export function gameGenres(g: Game): string[] {
  return g.genres && g.genres.length ? g.genres : ['Other'];
}

export function gamesByGenre(slug: string, list: Game[]): Game[] {
  return sortPopular(list.filter((g) => gameGenres(g).some((n) => genreSlug(n) === slug)));
}

export function sortPopular(list: Game[]): Game[] {
  return [...list].sort(
    (a, b) =>
      (a.rank ?? 99999) - (b.rank ?? 99999) || (b.metacritic ?? 0) - (a.metacritic ?? 0) || a.name.localeCompare(b.name),
  );
}

export function searchText(g: Game): string {
  if (g.search !== undefined) return g.search;
  return [g.name, (g.developers || []).join(' '), (g.publishers || []).join(' '), gameGenres(g).join(' '), g.releaseDate || '', g.isFree ? 'free to play' : '']
    .join(' ')
    .toLowerCase();
}

export function searchGames(query: string, list: Game[]): Game[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return list;
  return list.filter((g) => {
    const hay = searchText(g);
    return terms.every((t) => hay.includes(t));
  });
}

export function similarGames(game: Game, all: Game[], limit = 4): Game[] {
  const mine = new Set(gameGenres(game).map(genreSlug));
  return all
    .filter((g) => g.slug !== game.slug)
    .map((g) => ({ g, shared: gameGenres(g).filter((n) => mine.has(genreSlug(n))).length }))
    .filter((x) => x.shared > 0)
    .sort((a, b) => b.shared - a.shared || (b.g.metacritic ?? 0) - (a.g.metacritic ?? 0))
    .slice(0, limit)
    .map((x) => x.g);
}
