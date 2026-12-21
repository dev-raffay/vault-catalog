import { useEffect, useState } from 'react';
import { Game, getLiteGames, isLiteLoaded, loadLiteCatalog } from './catalog';

export interface LiteState {
  games: Game[];
  loading: boolean;
  error: boolean;
}

/**
 * Loads the full compact catalog on demand. Pass enabled=false to wait until it is really needed
 * (for example, on a game page that only needs similar games after the main record loads).
 */
export function useLiteCatalog(enabled = true): LiteState {
  const [state, setState] = useState<{ games: Game[]; loading: boolean; error: boolean }>(() => ({
    games: isLiteLoaded() ? getLiteGames() : [],
    loading: enabled && !isLiteLoaded(),
    error: false,
  }));

  useEffect(() => {
    if (!enabled) return;
    if (isLiteLoaded()) {
      setState({ games: getLiteGames(), loading: false, error: false });
      return;
    }
    let live = true;
    setState((s) => ({ ...s, loading: true, error: false }));
    loadLiteCatalog()
      .then((games) => {
        if (live) setState({ games, loading: false, error: false });
      })
      .catch(() => {
        if (live) setState({ games: [], loading: false, error: true });
      });
    return () => {
      live = false;
    };
  }, [enabled]);

  if (isLiteLoaded()) {
    return { games: getLiteGames(), loading: false, error: state.error };
  }
  return state;
}
