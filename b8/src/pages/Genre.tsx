import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import GameCard from '../components/GameCard';
import { gamesByGenre, genres } from '../lib/catalog';
import { useLiteCatalog } from '../lib/useCatalogData';
import { useRig } from '../lib/useRig';

export default function Genre() {
  const { slug } = useParams();
  const [rig] = useRig();
  const info = genres.find((g) => g.slug === slug);
  const { games, loading, error } = useLiteCatalog();
  const list = useMemo(() => (slug && !loading ? gamesByGenre(slug, games) : []), [slug, games, loading]);
  const [limit, setLimit] = useState(48);

  useEffect(() => {
    setLimit(48);
  }, [slug]);

  useEffect(() => {
    document.title = info ? `${info.name} games — Vault Catalog` : 'Genre not found — Vault Catalog';
  }, [info]);

  if (!info) {
    return (
      <div className="container page-pad">
        <div className="empty-state">
          <h1>Genre not found</h1>
          <p>That genre is not in the catalog.</p>
          <Link to="/" className="btn btn-primary">
            Back to all games
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container page-pad">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/">Vault</Link>
        <span>/</span>
        <span>{info.name}</span>
      </nav>
      <header className="page-head">
        <p className="eyebrow">GENRE</p>
        <h1>{info.name} games</h1>
        <p className="section-sub">
          {loading ? 'Loading…' : `${list.length} ${list.length === 1 ? 'game' : 'games'}`} in the {info.name} genre, sorted by popularity.
        </p>
      </header>

      <div className="chips genre-switch">
        {genres.map((g) => (
          <Link key={g.slug} to={`/genre/${g.slug}`} className={'chip' + (g.slug === slug ? ' is-active' : '')}>
            {g.name}
            <span className="chip-count">{g.count}</span>
          </Link>
        ))}
      </div>

      {error ? (
        <div className="empty-state">
          <h3>Could not load this genre</h3>
          <p>Check your connection and try again.</p>
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      ) : loading ? (
        <div className="empty-state">
          <h3>Loading games…</h3>
        </div>
      ) : (
        <>
          <div className="game-grid">
            {list.slice(0, limit).map((g) => (
              <GameCard key={g.slug} game={g} rig={rig} />
            ))}
          </div>
          {list.length > limit && (
            <div className="load-more">
              <button type="button" className="btn btn-ghost" onClick={() => setLimit((n) => n + 48)}>
                Show more games ({list.length - limit} left)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
