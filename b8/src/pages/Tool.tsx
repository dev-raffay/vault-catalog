import { useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import RigForm from '../components/RigForm';
import SearchSelect from '../components/SearchSelect';
import TierResults from '../components/TierResults';
import { getFirstCards } from '../lib/catalog';
import { normalizeRig, useRig } from '../lib/useRig';
import { useGameDetail } from '../lib/useGameDetail';
import { useLiteCatalog } from '../lib/useCatalogData';

export default function Tool() {
  const [rig, saveRig] = useRig();
  const [params, setParams] = useSearchParams();
  const imported = useRef(false);
  const lite = useLiteCatalog();

  // A shared link carries the PC in the query string: ?gpu=…&cpu=…&ram=…&disk=…&fps=…
  useEffect(() => {
    if (imported.current) return;
    imported.current = true;
    if (!params.get('gpu') || !params.get('cpu')) return;
    const shared = normalizeRig({
      gpu: params.get('gpu') ?? '',
      cpu: params.get('cpu') ?? '',
      ram: Number(params.get('ram') ?? 16),
      storageFree: Number(params.get('disk') ?? 100),
      fpsGoal: Number(params.get('fps') ?? 60),
    });
    if (!shared) return;
    saveRig(shared);
    const rest = new URLSearchParams(params);
    for (const k of ['gpu', 'cpu', 'ram', 'disk', 'fps']) rest.delete(k);
    setParams(rest, { replace: true });
  }, [params, saveRig, setParams]);

  const gameOptions = useMemo(
    () =>
      [...lite.games]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((g) => ({
          value: g.slug,
          label: g.name,
          hint: `${g.metacritic ? `Metacritic ${g.metacritic} · ` : ''}${g.releaseYear ?? ''}`,
        })),
    [lite.games],
  );

  const first = getFirstCards();
  const defaultSlug = first.length ? [...first].sort((a, b) => (a.rank ?? 99999) - (b.rank ?? 99999))[0].slug : '';
  const askedSlug = params.get('game');
  const selectedSlug = askedSlug || defaultSlug;
  // The compact record is enough to pick a game. The full record (spec lines, etc.) loads for the result.
  const { game: detail, error, notFound } = useGameDetail(selectedSlug);

  useEffect(() => {
    document.title = detail ? `${detail.name} — can my PC run it? | Vault Catalog` : 'Can my PC run it? | Vault Catalog';
  }, [detail]);

  const pickGame = (slug: string) => {
    const p = new URLSearchParams(params);
    p.set('game', slug);
    setParams(p, { replace: true });
  };

  return (
    <div className="container page-pad">
      <header className="page-head">
        <p className="eyebrow">PC GAME CHECKER</p>
        <h1>Can my PC run it?</h1>
        <p className="section-sub">
          Enter your parts once, pick a game, and see the result for four tiers: Low, Medium, High and Ultra 4K. Pick the
          FPS you want your games to reach. Your PC stays saved in this browser, so every game page and card uses it too.
        </p>
      </header>

      <div className="tool-layout">
        <aside className="tool-side">
          <div className="panel">
            <RigForm
              key={rig ? `${rig.gpu}|${rig.cpu}|${rig.ram}|${rig.storageFree}|${rig.fpsGoal}` : 'empty'}
              initial={rig}
              onSave={saveRig}
            />
          </div>
          {rig && (
            <button type="button" className="btn btn-ghost btn-sm clear-rig" onClick={() => saveRig(null)}>
              Clear saved PC
            </button>
          )}
        </aside>

        <div className="tool-main">
          <div className="panel game-pick">
            <label htmlFor="tool-game">Pick a game</label>
            <SearchSelect
              id="tool-game"
              options={gameOptions}
              value={detail?.slug ?? selectedSlug}
              onChange={pickGame}
              placeholder={lite.loading ? 'Loading game list…' : 'Search for a game…'}
              ariaLabel="Pick a game"
              emptyText="No game matches that name"
            />
            {askedSlug ? null : <span className="muted small">Showing the most popular game by default.</span>}
          </div>

          {rig && detail ? (
            <TierResults game={detail} rig={rig} />
          ) : rig && error ? (
            <div className="panel placeholder">
              <h3>Could not load this game</h3>
              <p>Check your connection and try again.</p>
              <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
                Try again
              </button>
            </div>
          ) : rig && notFound ? (
            <div className="panel placeholder">
              <h3>Game not found</h3>
              <p>That game is not in the catalog. Pick another game above.</p>
            </div>
          ) : rig ? (
            <div className="panel placeholder">
              <h3>Loading game…</h3>
            </div>
          ) : (
            <div className="panel placeholder">
              <h3>Your results will show here</h3>
              <p>
                Fill in your GPU, CPU, RAM and free disk space on the left and press <strong>Check my PC</strong>. You can
                also press <strong>Auto-detect again</strong> to let the browser try to read your graphics card.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
