import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import GameCard from '../components/GameCard';
import RigForm from '../components/RigForm';
import { getCatalogMeta, searchText, sortPopular } from '../lib/catalog';
import { evaluate, goalOf } from '../lib/checker';
import { useLiteCatalog } from '../lib/useCatalogData';
import { useRig } from '../lib/useRig';

type FilterKey = 'all' | 'great' | 'playable' | 'no' | 'unlisted';

const PAGE = 48;

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All games' },
  { key: 'great', label: 'Runs great' },
  { key: 'playable', label: 'Runs or playable' },
  { key: 'no', label: 'Too heavy' },
  { key: 'unlisted', label: 'No specs listed' },
];

export default function MyPC() {
  const meta = getCatalogMeta();
  const [rig, saveRig] = useRig();
  const lite = useLiteCatalog();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    document.title = 'What can my PC run? — Vault Catalog';
  }, []);

  useEffect(() => {
    setLimit(PAGE);
  }, [filter, query, rig]);

  const checked = useMemo(() => {
    if (!rig || !lite.games.length) return [];
    return sortPopular(lite.games).map((g) => {
      const ev = evaluate(g, rig);
      let cls: FilterKey;
      if (ev.bestStatus === 'unavailable') cls = 'unlisted';
      else if (ev.bestTier) cls = ev.bestStatus === 'great' ? 'great' : 'playable';
      else cls = ev.bestStatus === 'close' ? 'playable' : 'no';
      return { g, ev, cls };
    });
  }, [rig, lite.games]);

  const counts = useMemo(() => {
    const c = { all: checked.length, great: 0, playable: 0, no: 0, unlisted: 0 };
    for (const x of checked) {
      if (x.cls === 'great') c.great++;
      else if (x.cls === 'playable') c.playable++;
      else if (x.cls === 'unlisted') c.unlisted++;
      else c.no++;
    }
    return c;
  }, [checked]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return checked.filter((x) => {
      if (filter !== 'all' && x.cls !== filter) return false;
      if (!q) return true;
      const hay = searchText(x.g);
      return q.split(/\s+/).every((t) => hay.includes(t));
    });
  }, [checked, filter, query]);

  if (!rig || editing) {
    return (
      <div className="container page-pad">
        <header className="page-head">
          <p className="eyebrow">MY PC</p>
          <h1>What can my PC run?</h1>
          <p className="section-sub">
            Enter your PC once. We check it against all {meta.total} games in the catalog and sort them by what your PC
            can run.
          </p>
        </header>
        <div className="panel narrow-panel">
          <RigForm
            initial={rig}
            onSave={(r) => {
              saveRig(r);
              setEditing(false);
            }}
            onCancel={rig ? () => setEditing(false) : undefined}
          />
        </div>
      </div>
    );
  }

  const goal = goalOf(rig);

  return (
    <div className="container page-pad">
      <header className="page-head">
        <p className="eyebrow">MY PC</p>
        <h1>What can my PC run?</h1>
        <p className="section-sub">
          <strong>{rig.gpu}</strong> · <strong>{rig.cpu}</strong> · {rig.ram} GB RAM · {rig.storageFree} GB free · {goal} FPS goal.{' '}
          <button type="button" className="link-btn" onClick={() => setEditing(true)}>
            Change PC
          </button>{' '}
          or{' '}
          <Link to={`/tool`} className="link-inline">
            check one game
          </Link>
          .
        </p>
      </header>

      {lite.error ? (
        <div className="empty-state">
          <h3>Could not load the game catalog</h3>
          <p>Check your connection and try again.</p>
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      ) : lite.loading ? (
        <div className="empty-state">
          <h3>Checking all {meta.total} games…</h3>
          <p>The game list is loading. The results will show here in a moment.</p>
        </div>
      ) : (
        <>
          <div className="mypc-summary">
            <div className="stat-card stat-great">
              <strong>{counts.great}</strong>
              <span>games run great</span>
            </div>
            <div className="stat-card stat-ok">
              <strong>{counts.playable}</strong>
              <span>run or play at low FPS</span>
            </div>
            <div className="stat-card stat-fail">
              <strong>{counts.no}</strong>
              <span>are too heavy</span>
            </div>
            {counts.unlisted > 0 && (
              <div className="stat-card stat-unlisted">
                <strong>{counts.unlisted}</strong>
                <span>have no listed specs yet</span>
              </div>
            )}
          </div>

          <div className="mypc-controls">
            <div className="chips">
              {FILTERS.filter((f) => f.key !== 'unlisted' || counts.unlisted > 0).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className={'chip chip-btn' + (filter === f.key ? ' is-active' : '')}
                  onClick={() => setFilter(f.key)}
                >
                  {f.label}
                  <span className="chip-count">{counts[f.key]}</span>
                </button>
              ))}
            </div>
            <input
              type="search"
              className="mypc-search"
              placeholder="Find a game in this list…"
              aria-label="Find a game in this list"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {list.length > 0 ? (
            <>
              <div className="game-grid">
                {list.slice(0, limit).map((x) => (
                  <GameCard key={x.g.slug} game={x.g} rig={rig} />
                ))}
              </div>
              {list.length > limit && (
                <div className="load-more">
                  <button type="button" className="btn btn-ghost" onClick={() => setLimit((n) => n + PAGE)}>
                    Show more games ({list.length - limit} left)
                  </button>
                </div>
              )}
              <p className="disclaimer">
                Verdicts use the same estimates as the game pages. Hover a card or open a game for the full tier table, error
                range and upgrade advice. Games with no listed specs are not guessed.
              </p>
            </>
          ) : (
            <div className="empty-state">
              <h3>No games in this group</h3>
              <p>Try another filter or a shorter search word.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
