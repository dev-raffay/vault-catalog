import { useEffect, useState } from 'react';
import { Game, loadGameDetail } from './catalog';

export interface GameDetailState {
  game: Game | undefined;
  loading: boolean;
  error: boolean;
  notFound: boolean;
}

/** Loads the full record of one game (its detail file). Returns loading, not-found and error states. */
export function useGameDetail(slug: string | undefined): GameDetailState {
  const [state, setState] = useState<{ slug?: string; game?: Game; error?: boolean; notFound?: boolean }>({});

  useEffect(() => {
    if (!slug) return;
    let live = true;
    loadGameDetail(slug)
      .then((game) => {
        if (live) setState({ slug, game, notFound: !game });
      })
      .catch(() => {
        if (live) setState({ slug, error: true });
      });
    return () => {
      live = false;
    };
  }, [slug]);

  if (!slug) return { game: undefined, loading: false, error: false, notFound: true };
  if (state.slug === slug) return { game: state.game, loading: false, error: !!state.error, notFound: !!state.notFound };
  return { game: undefined, loading: true, error: false, notFound: false };
}
