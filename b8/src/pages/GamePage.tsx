import { ReactNode, useEffect, useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import CheckerSection from '../components/CheckerSection';
import GameCard from '../components/GameCard';
import { gameGenres, genreSlug, Game, ReqBlock, similarGames, StoreKey } from '../lib/catalog';
import { buildTiers, evaluate, minGpuFor, neededFor, STATUS_LABEL, TierBasis } from '../lib/checker';
import { useRig } from '../lib/useRig';
import { useGameDetail } from '../lib/useGameDetail';
import { useLiteCatalog } from '../lib/useCatalogData';
import { HW_SOURCE_LINKS, scoreSourceText } from '../lib/hardwareInfo';

const BASIS_SHORT: Record<TierBasis, string> = {
  'official-min': 'Official minimum',
  'official-rec': 'Official recommended',
  estimated: 'Scaled estimate',
  unavailable: 'Not listed',
};

const OTHER_STORES: { key: StoreKey; label: string }[] = [
  { key: 'epic', label: 'Epic Games Store' },
  { key: 'gog', label: 'GOG' },
  { key: 'microsoft', label: 'Microsoft Store' },
  { key: 'itch', label: 'itch.io' },
];

function sourceText(game: Game, which: 'min' | 'rec'): string {
  const src = game.specSource?.[which] ?? (game[which === 'min' ? 'officialMin' : 'officialRec'] ? 'steam' : 'none');
  if (src === 'steam') return 'Steam store page';
  if (src === 'pcgamingwiki') return 'PCGamingWiki (the Steam page lists none)';
  if (src === 'systemrequirementslab') return 'System Requirements Lab (Steam and PCGamingWiki list none)';
  if (src === 'community') return 'Community source: an official wiki or community page (Steam, PCGamingWiki and SRL list none)';
  return 'not listed on Steam, PCGamingWiki, System Requirements Lab or a community source (we do not estimate it)';
}

function ReqList({ title, req }: { title: string; req: ReqBlock | null }) {
  return (
    <div className="req-card">
      <h3>{title}</h3>
      {req && req.lines.length > 0 ? (
        <ul>
          {req.lines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">No {title.toLowerCase()} specs are listed for this game.</p>
      )}
    </div>
  );
}

function SteamLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 1.5a10.5 10.5 0 0 0-10.4 9.3l5.6 2.3a3 3 0 0 1 1.7-.5h.2l2.5-3.6v-.1a4 4 0 1 1 4 4h-.1l-3.5 2.5a3 3 0 0 1-5.9.6L1.7 14.3A10.5 10.5 0 1 0 12 1.5Zm-4 12.9-1.3-.5a2.1 2.1 0 1 1 1-1.2l-1 .3a1.2 1.2 0 1 0 .6.7l1.9.7a2.4 2.4 0 0 1 4.3 1.3 2.4 2.4 0 0 1-2.8 2.4l1.4-.9a1.5 1.5 0 1 0-2.3-1.6l-1.8.8Zm9.4-4.6a2.8 2.8 0 1 0-2.8-2.8 2.8 2.8 0 0 0 2.8 2.8Zm0-4.5a1.7 1.7 0 1 1-1.7 1.7 1.7 1.7 0 0 1 1.7-1.7Z" />
    </svg>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="detail-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function GamePage() {
  const { slug } = useParams();
  const { game, loading, error, notFound } = useGameDetail(slug);
  const [rig] = useRig();
  // Similar games are secondary. Load the compact catalog only after the main game record is here.
  const lite = useLiteCatalog(!!game);

  useEffect(() => {
    document.title = game ? `${game.name} — requirements & PC check | Vault Catalog` : 'Game not found — Vault Catalog';
  }, [game]);

  const tiers = useMemo(() => (game ? buildTiers(game) : []), [game]);
  const similar = useMemo(() => (game && lite.games.length ? similarGames(game, lite.games, 4) : []), [game, lite.games]);
  const ev = useMemo(() => (game && rig ? evaluate(game, rig) : null), [game, rig]);

  if (loading) {
    return (
      <div className="container page-pad">
        <div className="empty-state">
          <p className="eyebrow">VAULT CATALOG</p>
          <h1>Loading game…</h1>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="container page-pad">
        <div className="empty-state">
          <h1>Could not load this game</h1>
          <p>Check your connection and try again.</p>
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (notFound || !game) {
    return (
      <div className="container page-pad">
        <div className="empty-state">
          <h1>Game not found</h1>
          <p>That game is not in the catalog.</p>
          <Link to="/" className="btn btn-primary">
            Back to all games
          </Link>
        </div>
      </div>
    );
  }

  const genres = gameGenres(game);
  const shots = game.screenshots ?? [];
  const heroImage = shots[0] ?? game.headerImage ?? game.capsuleImage;
  const steamUrl = game.storeUrl ?? `https://store.steampowered.com/app/${game.appId}/`;

  return (
    <div className="game-page">
      <div className="container page-pad">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/">Vault</Link>
          <span>/</span>
          <Link to={`/genre/${genreSlug(genres[0])}`}>{genres[0]}</Link>
          <span>/</span>
          <span>
            {game.name}
            {game.nameNote ? ` (${game.nameNote})` : ''}
          </span>
        </nav>

        <div className="detail-hero panel">
          <div className="detail-media">
            <img src={heroImage} alt={`${game.name} screenshot`} />
          </div>
          <div className="detail-info">
            <h1>
              {game.name}
              {game.nameNote ? <span className="name-note"> ({game.nameNote})</span> : null}
            </h1>
            <div className="chips chips-sm">
              {genres.map((g) => (
                <Link key={g} to={`/genre/${genreSlug(g)}`} className="chip">
                  {g}
                </Link>
              ))}
            </div>
            <p className="detail-desc">{game.shortDescription || (game.about ?? '').slice(0, 260)}</p>
            <dl className="detail-list">
              <Detail label="Developer">{(game.developers ?? []).join(', ') || '—'}</Detail>
              <Detail label="Publisher">{(game.publishers ?? []).join(', ') || '—'}</Detail>
              <Detail label="Release">{game.releaseDate || 'TBA'}</Detail>
              <Detail label="Price">{game.isFree ? 'Free to play' : game.price ?? 'See store'}</Detail>
              {game.metacritic ? <Detail label="Metacritic">{game.metacritic} / 100</Detail> : null}
            </dl>
            <div className="detail-actions">
              <a className="btn btn-primary" href={steamUrl} target="_blank" rel="noopener noreferrer">
                <SteamLogo /> View on Steam ↗
              </a>
              {OTHER_STORES.map((s) => {
                const url = game.storeLinks?.[s.key];
                if (!url) return null;
                return (
                  <a key={s.key} className="btn btn-ghost" href={url} target="_blank" rel="noopener noreferrer">
                    View on {s.label} ↗
                  </a>
                );
              })}
              <a className="btn btn-ghost" href="#checker">
                Check my PC
              </a>
            </div>
          </div>
        </div>
      </div>

      <div className="container">
        {shots.length > 1 && (
          <section className="detail-section">
            <h2>Screenshots</h2>
            <div className="shot-row">
              {shots.slice(0, 5).map((src, i) => (
                <img key={src} src={src} alt={`${game.name} screenshot ${i + 1}`} loading="lazy" />
              ))}
            </div>
          </section>
        )}

        <section className="detail-section">
          <h2>System requirements</h2>
          <p className="section-sub">
            Minimum specs source: {sourceText(game, 'min')}. Recommended specs source: {sourceText(game, 'rec')}. Click a
            store link for the full details.
          </p>
          <div className="req-grid">
            <ReqList title="Minimum" req={game.officialMin} />
            <ReqList title="Recommended" req={game.officialRec} />
          </div>

          <h3 className="sub-head">Four performance tiers</h3>
          <p className="section-sub">
            We turn the listed specs into four tiers. Low and High come straight from the minimum and recommended specs.
            Medium and Ultra 4K are scaled from those two, and only exist when both specs are listed. If a tier has no
            listed specs, we leave it blank instead of estimating it. The GPU column shows the cheapest card in our list
            that meets the tier, and the GPU and CPU scores include the FPS goal you picked (60 FPS when no PC is saved).
            Strategy, simulation and MMO games get extra CPU weight. FPS ranges are ±20% for tiers from listed specs and
            ±35% for scaled tiers.{ev ? ' The last column shows your saved PC.' : ''}
          </p>
          <div className="table-wrap">
            <table className="tier-table">
              <thead>
                <tr>
                  <th>Tier</th>
                  <th>Resolution · preset</th>
                  <th>GPU (score)</th>
                  <th>CPU score</th>
                  <th>RAM</th>
                  <th>VRAM</th>
                  <th>Disk</th>
                  <th>Basis</th>
                  {ev && <th>Your PC</th>}
                </tr>
              </thead>
              <tbody>
                {tiers.map((t, i) => {
                  const unavailable = t.basis === 'unavailable';
                  const need = unavailable ? null : rig ? neededFor(t, rig) : { gpuScore: t.gpuScore, cpuScore: t.cpuScore };
                  const near = need && need.gpuScore > 0 ? minGpuFor(need.gpuScore, t.vram) : undefined;
                  return (
                    <tr key={t.id}>
                      <th>
                        <span className="tier-index">TIER {i + 1}</span>
                        {t.label}
                      </th>
                      <td>
                        {t.resolution} · {t.preset}
                      </td>
                      <td>
                        {unavailable || !need || need.gpuScore === 0 ? (
                          '—'
                        ) : (
                          <>
                            {near ? near.name : '—'} <span className="muted">({need.gpuScore}+)</span>
                          </>
                        )}
                      </td>
                      <td>{unavailable || !need || need.cpuScore === 0 ? '—' : `${need.cpuScore}+`}</td>
                      <td>{t.ram ? `${t.ram} GB` : '—'}</td>
                      <td>{t.vram ? `${t.vram} GB` : '—'}</td>
                      <td>{t.storage ? `${t.storage} GB` : '—'}</td>
                      <td>
                        <span className={'basis-badge basis-' + t.basis}>{BASIS_SHORT[t.basis]}</span>
                      </td>
                      {ev &&
                        (() => {
                          const r = ev.results[i];
                          if (r.status === 'unavailable') return <td className="yourpc-cell">—</td>;
                          return (
                            <td className="yourpc-cell">
                              {r.fpsLow}–{r.fpsHigh} FPS{' '}
                              <span className={'status-pill status-' + r.status}>{STATUS_LABEL[r.status]}</span>
                            </td>
                          );
                        })()}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="disclaimer">
            {scoreSourceText()}{' '}
            {HW_SOURCE_LINKS.map((s, i) => (
              <span key={s.url}>
                {i > 0 ? ' · ' : ''}
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.label} ↗
                </a>
              </span>
            ))}
            <br />
            The scores compare hardware. Game FPS still depends on the game version, drivers, cooling and settings.
          </p>
        </section>

        {game.about && game.about.length > 120 && (
          <section className="detail-section">
            <h2>About this game</h2>
            <p className="about-text">{game.about}</p>
          </section>
        )}
      </div>

      <CheckerSection game={game} />

      {similar.length > 0 && (
        <section className="section">
          <div className="container">
            <div className="section-head">
              <h2>Similar games</h2>
              <Link to={`/genre/${genreSlug(genres[0])}`} className="link-arrow">
                All {genres[0]} games →
              </Link>
            </div>
            <div className="game-grid">
              {similar.map((g) => (
                <GameCard key={g.slug} game={g} rig={rig} />
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
