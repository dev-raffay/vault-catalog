import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Game, gameGenres, genreSlug } from '../lib/catalog';
import { evaluate, Rig } from '../lib/checker';

interface Props {
  game: Game;
  rig?: Rig | null;
}

export default function GameCard({ game, rig }: Props) {
  const ev = useMemo(() => (rig ? evaluate(game, rig) : null), [game, rig]);
  const genres = gameGenres(game);

  let verdict: { text: string; cls: string } | null = null;
  if (ev) {
    if (ev.bestTier) verdict = { text: `Runs at ${ev.bestTier.label}`, cls: 'is-ok' };
    else if (ev.bestStatus === 'close') verdict = { text: 'Low FPS on lowest tier', cls: 'is-close' };
    else if (ev.bestStatus === 'fail') verdict = { text: 'Too heavy for your PC', cls: 'is-fail' };
  }

  return (
    <article className="game-card">
      <Link to={`/game/${game.slug}`} className="game-card-media" aria-label={game.name}>
        <img src={game.capsuleImage} alt={`${game.name} cover art`} loading="lazy" />
        {game.metacritic ? (
          <span className="score-badge" title="Metacritic score">
            {game.metacritic}
          </span>
        ) : null}
      </Link>
      <div className="game-card-body">
        <h3 className="game-card-title">
          <Link to={`/game/${game.slug}`}>
            {game.name}
            {game.nameNote ? <span className="name-note"> ({game.nameNote})</span> : null}
          </Link>
        </h3>
        <div className="game-card-meta">
          <span>{game.releaseYear ?? 'TBA'}</span>
          <span className="dot" aria-hidden="true" />
          <span>{game.isFree ? 'Free to play' : game.price ?? 'See store'}</span>
        </div>
        <div className="chips chips-sm">
          {genres.slice(0, 3).map((g) => (
            <Link key={g} to={`/genre/${genreSlug(g)}`} className="chip">
              {g}
            </Link>
          ))}
        </div>
        {verdict ? <div className={'verdict-pill ' + verdict.cls}>{verdict.text}</div> : null}
      </div>
    </article>
  );
}
