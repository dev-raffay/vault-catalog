import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import GameCard from '../components/GameCard';
import { Game, getCatalogMeta, getFirstCards, loadCardsPage, searchGames, sortPopular } from '../lib/catalog';
import { evaluate, Rig } from '../lib/checker';
import { useLiteCatalog } from '../lib/useCatalogData';
import { useRig } from '../lib/useRig';

type SortKey = 'popular' | 'newest' | 'name' | 'metacritic' | 'price-low' | 'price-high';
type PriceKey = '' | 'free' | 'paid' | 'under10' | '10-30' | '30-60' | '60plus';
type YearKey = '' | '2025+' | '2020-2024' | '2015-2019' | '2010-2014' | 'pre2010';
type McKey = '' | '90' | '80' | '70' | '60';
type RunKey = '' | 'great' | 'runs' | 'cannot';

const PAGE = 48;

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'popular', label: 'Most popular' },
  { key: 'newest', label: 'Newest first' },
  { key: 'name', label: 'Name A–Z' },
  { key: 'metacritic', label: 'Metacritic high to low' },
  { key: 'price-low', label: 'Price low to high' },
  { key: 'price-high', label: 'Price high to low' },
];

const PRICES: { key: PriceKey; label: string }[] = [
  { key: '', label: 'Any price' },
  { key: 'free', label: 'Free to play' },
  { key: 'paid', label: 'Paid' },
  { key: 'under10', label: 'Under $10' },
  { key: '10-30', label: '$10 to $30' },
  { key: '30-60', label: '$30 to $60' },
  { key: '60plus', label: '$60 and up' },
];

const YEARS: { key: YearKey; label: string }[] = [
  { key: '', label: 'Any year' },
  { key: '2025+', label: '2025 and later' },
  { key: '2020-2024', label: '2020–2024' },
  { key: '2015-2019', label: '2015–2019' },
  { key: '2010-2014', label: '2010–2014' },
  { key: 'pre2010', label: 'Before 2010' },
];

const MC: { key: McKey; label: string }[] = [
  { key: '', label: 'Any Metacritic' },
  { key: '90', label: '90 and up' },
  { key: '80', label: '80 and up' },
  { key: '70', label: '70 and up' },
  { key: '60', label: '60 and up' },
];

const RUNS: { key: RunKey; label: string }[] = [
  { key: '', label: 'Any result on my PC' },
  { key: 'great', label: 'Runs great' },
  { key: 'runs', label: 'Runs at any tier' },
  { key: 'cannot', label: 'Too heavy or low FPS' },
];

function pick<T extends string>(raw: string | null, allowed: readonly T[]): T | '' {
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : '';
}

function priceValue(g: Game): number | null {
  if (g.isFree) return 0;
  if (!g.price) return null;
  const m = g.price.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

function passPrice(g: Game, key: PriceKey): boolean {
  if (!key) return true;
  if (key === 'free') return g.isFree;
  if (key === 'paid') return !g.isFree;
  const v = priceValue(g);
  if (v === null) return false;
  if (key === 'under10') return v < 10;
  if (key === '10-30') return v >= 10 && v < 30;
  if (key === '30-60') return v >= 30 && v < 60;
  return v >= 60;
}

function passYear(g: Game, key: YearKey): boolean {
  if (!key) return true;
  const y = g.releaseYear;
  if (y === undefined) return false;
  if (key === '2025+') return y >= 2025;
  if (key === '2020-2024') return y >= 2020 && y <= 2024;
  if (key === '2015-2019') return y >= 2015 && y <= 2019;
  if (key === '2010-2014') return y >= 2010 && y <= 2014;
  return y < 2010;
}

function passRun(g: Game, key: RunKey, rig: Rig | null): boolean {
  if (!key) return true;
  if (!rig) return false;
  const ev = evaluate(g, rig);
  if (key === 'great') return ev.bestTier !== null && ev.bestStatus === 'great';
  if (key === 'runs') return ev.bestTier !== null;
  return ev.bestTier === null && (ev.bestStatus === 'fail' || ev.bestStatus === 'close');
}

export default function Home() {
  const meta = getCatalogMeta();
  const [rig] = useRig();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const sort = (pick(params.get('sort'), ['newest', 'name', 'metacritic', 'price-low', 'price-high'] as const) || 'popular') as SortKey;
  const price = (pick(params.get('price'), PRICES.map((x) => x.key).filter(Boolean) as Exclude<PriceKey, ''>[]) || '') as PriceKey;
  const year = (pick(params.get('year'), YEARS.map((x) => x.key).filter(Boolean) as Exclude<YearKey, ''>[]) || '') as YearKey;
  const mc = (pick(params.get('mc'), MC.map((x) => x.key).filter(Boolean) as Exclude<McKey, ''>[]) || '') as McKey;
  const controller = params.get('controller') === '1';
  const run = (pick(params.get('run'), ['great', 'runs', 'cannot'] as const) || '') as RunKey;

  const [query, setQuery] = useState(q);
  const [limit, setLimit] = useState(PAGE);
  // Default view (no search, filter or sort change): load small popularity pages one at a time.
  const [cards, setCards] = useState<Game[]>(() => getFirstCards());
  const [nextPage, setNextPage] = useState(1);
  const [cardsLoading, setCardsLoading] = useState(false);

  const active = !!q.trim() || sort !== 'popular' || price !== '' || year !== '' || mc !== '' || controller || run !== '';
  const lite = useLiteCatalog(active);

  useEffect(() => {
    setQuery(q);
  }, [q]);

  useEffect(() => {
    setLimit(PAGE);
  }, [q, sort, price, year, mc, controller, run]);

  useEffect(() => {
    document.title = 'Vault Catalog — PC Game Catalog & Can-You-Run-It Checker';
  }, []);

  const setParam = (key: string, value: string) => {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    setParams(p, { replace: true });
  };

  const clearAll = () => {
    setQuery('');
    setParams(new URLSearchParams(), { replace: true });
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    setParam('q', query.trim());
  };

  const showMoreCards = async () => {
    if (cardsLoading) return;
    setCardsLoading(true);
    try {
      const page = await loadCardsPage(nextPage);
      setCards((prev) => [...prev, ...page]);
      setNextPage((n) => n + 1);
    } catch {
      // Keep the current cards. The button stays so the user can try again.
    } finally {
      setCardsLoading(false);
    }
  };

  const list = useMemo(() => {
    if (!active) return [];
    let found = searchGames(query, lite.games);
    found = found.filter((g) => passPrice(g, price) && passYear(g, year) && passRun(g, run, rig));
    if (mc) found = found.filter((g) => (g.metacritic ?? 0) >= Number(mc));
    if (controller) found = found.filter((g) => !!g.controllerSupport && g.controllerSupport.length > 0);
    if (sort === 'newest') return [...found].sort((a, b) => (b.releaseYear ?? 0) - (a.releaseYear ?? 0) || a.name.localeCompare(b.name));
    if (sort === 'name') return [...found].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'metacritic') return [...found].sort((a, b) => (b.metacritic ?? 0) - (a.metacritic ?? 0) || a.name.localeCompare(b.name));
    if (sort === 'price-low') return [...found].sort((a, b) => (priceValue(a) ?? Infinity) - (priceValue(b) ?? Infinity) || a.name.localeCompare(b.name));
    if (sort === 'price-high') return [...found].sort((a, b) => (priceValue(b) ?? -1) - (priceValue(a) ?? -1) || a.name.localeCompare(b.name));
    return sortPopular(found);
  }, [active, query, lite.games, price, year, mc, controller, run, sort, rig]);

  const shown = active ? list.slice(0, limit) : cards;
  const total = meta.total;
  const remaining = active ? list.length - shown.length : total - shown.length;
  const newestYear = meta.newestYear;
  const filtersActive = active;

  return (
    <>
      <section className="hero">
        <div className="container hero-inner">
          <p className="eyebrow">
            LEGAL PC GAME CATALOG <span className="dot" /> {total} TITLES <span className="dot" /> STORE LINKS INCLUDED
          </p>
          <h1>
            Every game in one vault.
            <span>Know if your PC can run it.</span>
          </h1>
          <p className="hero-sub">
            Search real PC games, read the listed system requirements, and test your own hardware against four tiers —
            Low, Medium, High and Ultra 4K — with the FPS goal you choose. Every game links to its official store pages.
          </p>
          <form className="hero-search" role="search" onSubmit={onSearch}>
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setParam('q', e.target.value);
              }}
              placeholder="Search by title, genre or developer…"
              aria-label="Search games by title, genre or developer"
            />
            <button type="submit" className="btn btn-primary">
              Search
            </button>
          </form>
        </div>
      </section>

      <section className="section genres-section">
        <div className="container">
          <div className="section-head">
            <h2>Browse by genre</h2>
            <Link to="/tool" className="link-arrow">
              Check your PC first →
            </Link>
          </div>
          <div className="chips">
            {meta.genres.map((g) => (
              <Link key={g.slug} to={`/genre/${g.slug}`} className="chip chip-lg">
                {g.name}
                <span className="chip-count">{g.count}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="section-head">
            <div>
              <h2>{query.trim() ? `Results for “${query.trim()}”` : 'Game catalog'}</h2>
              <p className="section-sub">
                {active
                  ? `${lite.loading ? '…' : list.length} of ${total} games`
                  : `${total} of ${total} games · updated with titles up to ${newestYear || 'today'}`}
              </p>
            </div>
            <div className="sort">
              <label htmlFor="sort">Sort</label>
              <select id="sort" value={sort} onChange={(e) => setParam('sort', e.target.value === 'popular' ? '' : e.target.value)}>
                {SORTS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="filter-bar" role="group" aria-label="Filter games">
            <div className="filter-field">
              <label htmlFor="f-price">Price</label>
              <select id="f-price" value={price} onChange={(e) => setParam('price', e.target.value)}>
                {PRICES.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="filter-field">
              <label htmlFor="f-year">Release year</label>
              <select id="f-year" value={year} onChange={(e) => setParam('year', e.target.value)}>
                {YEARS.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="filter-field">
              <label htmlFor="f-mc">Metacritic</label>
              <select id="f-mc" value={mc} onChange={(e) => setParam('mc', e.target.value)}>
                {MC.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </select>
            </div>
            <label className="filter-check">
              <input type="checkbox" checked={controller} onChange={(e) => setParam('controller', e.target.checked ? '1' : '')} />
              <span>Controller support</span>
            </label>
            {rig && (
              <div className="filter-field">
                <label htmlFor="f-run">On my PC</label>
                <select id="f-run" value={run} onChange={(e) => setParam('run', e.target.value)}>
                  {RUNS.map((x) => (
                    <option key={x.key} value={x.key}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {filtersActive && (
              <button type="button" className="btn btn-ghost btn-sm filter-clear" onClick={clearAll}>
                Clear search and filters
              </button>
            )}
          </div>

          {rig ? (
            <div className="rig-strip">
              <span className="rig-dot" aria-hidden="true" />
              <span>
                Results use your saved PC: <strong>{rig.gpu}</strong> · <strong>{rig.cpu}</strong> · {rig.ram} GB RAM
              </span>
              <Link to="/tool">Change PC</Link>
            </div>
          ) : (
            <div className="rig-strip rig-strip-promo">
              <span className="rig-dot" aria-hidden="true" />
              <span>Save your PC once and every game card shows the tier your PC can run.</span>
              <Link to="/tool">Run the PC checker →</Link>
            </div>
          )}

          {active && lite.error ? (
            <div className="empty-state">
              <h3>Could not load the catalog for search</h3>
              <p>Check your connection and try again.</p>
              <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
                Try again
              </button>
            </div>
          ) : active && lite.loading ? (
            <div className="empty-state">
              <h3>Loading the catalog…</h3>
              <p>Search and filters need a little more data. The first cards are already here while it loads.</p>
            </div>
          ) : shown.length > 0 ? (
            <>
              <div className="game-grid">
                {shown.map((g) => (
                  <GameCard key={g.slug} game={g} rig={rig} />
                ))}
              </div>
              {remaining > 0 && (
                <div className="load-more">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={cardsLoading}
                    onClick={() => {
                      if (active) setLimit((n) => n + PAGE);
                      else void showMoreCards();
                    }}
                  >
                    {cardsLoading ? 'Loading…' : `Show more games (${remaining} left)`}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="empty-state">
              <h3>{query.trim() ? `No games match “${query.trim()}”` : 'No games match these filters'}</h3>
              <p>Try a shorter word, another filter, or clear the search.</p>
              <button type="button" className="btn btn-ghost" onClick={clearAll}>
                Clear search and filters
              </button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

