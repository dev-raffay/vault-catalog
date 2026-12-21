import { useState } from 'react';
import { Game, SpecSource } from '../lib/catalog';
import {
  detectedScreen,
  evaluate,
  getCpu,
  getGpu,
  goalOf,
  isCpuHeavy,
  LIMITING_LABEL,
  nearestGpu,
  neededFor,
  Rig,
  SETTINGS_TIPS,
  STATUS_LABEL,
  TierBasis,
  upgradeAdvice,
} from '../lib/checker';
import { HW_SOURCE_LINKS, scoreKind, scoreSourceText } from '../lib/hardwareInfo';

interface Props {
  game: Game;
  rig: Rig;
  onEdit?: () => void;
  onClear?: () => void;
}

export const BASIS_LABEL: Record<TierBasis, string> = {
  'official-min': 'Official minimum specs',
  'official-rec': 'Official recommended specs',
  estimated: 'Scaled from the listed specs',
  unavailable: 'No listed specs',
};

const SOURCE_LABEL: Record<SpecSource, string> = {
  steam: 'Steam store page',
  pcgamingwiki: 'PCGamingWiki',
  systemrequirementslab: 'System Requirements Lab',
  community: 'Community source',
  none: 'no listed specs (we do not estimate)',
};

export function shareUrl(game: Game, rig: Rig): string {
  const p = new URLSearchParams();
  p.set('game', game.slug);
  p.set('gpu', rig.gpu);
  p.set('cpu', rig.cpu);
  p.set('ram', String(rig.ram));
  p.set('disk', String(rig.storageFree));
  p.set('fps', String(goalOf(rig)));
  return `${typeof window !== 'undefined' ? window.location.origin : ''}/tool?${p.toString()}`;
}

export default function TierResults({ game, rig, onEdit, onClear }: Props) {
  const ev = evaluate(game, rig);
  const gpu = getGpu(rig.gpu);
  const cpu = getCpu(rig.cpu);
  const goal = goalOf(rig);
  const available = ev.results.filter((r) => r.status !== 'unavailable');
  const lowRes = available[0];
  const topRes = available[available.length - 1];
  const lowNeed = lowRes ? neededFor(lowRes.tier, rig) : null;
  const best = ev.bestTier;
  const bestRes = best ? ev.results.find((r) => r.tier.id === best.id) ?? lowRes : lowRes;
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  const link = shareUrl(game, rig);
  const heavy = isCpuHeavy(game);
  const screen = detectedScreen();
  const screenTiers = screen ? ev.results.filter((r) => r.status !== 'unavailable' && screen.tierIds.includes(r.tier.id)) : [];
  const screenReached = [...screenTiers].reverse().find((r) => r.status === 'great' || r.status === 'ok');

  const lowNeedText = lowNeed
    ? [lowNeed.gpuScore > 0 ? `GPU score ${lowNeed.gpuScore}` : '', lowNeed.cpuScore > 0 ? `CPU score ${lowNeed.cpuScore}` : '']
        .filter(Boolean)
        .join(' and ')
    : '';

  let headline: string;
  let sub: string;
  let bannerCls: string;
  if (best && bestRes) {
    headline = `Your PC can run ${game.name} at ${best.label}`;
    sub = `${best.resolution} · ${best.preset} preset · about ${bestRes.fpsLow}–${bestRes.fpsHigh} FPS estimated at your ${goal} FPS goal${
      ev.bestStatus === 'ok' ? ' · just above the goal' : ''
    }.`;
    bannerCls = 'is-ok';
  } else if (ev.bestStatus === 'unavailable' || !lowRes || !lowNeed) {
    headline = `No specs are listed for ${game.name} yet`;
    sub = 'Steam, PCGamingWiki, System Requirements Lab and community sources do not list system requirements for this game. We do not estimate missing specs.';
    bannerCls = 'is-close';
  } else if (ev.bestStatus === 'disk') {
    headline = `Not enough free disk space for ${game.name}`;
    sub = `Your CPU, GPU, memory and VRAM pass the lowest listed tier, but the game needs ${lowRes?.tier.storage || 0} GB of free disk space and you have ${rig.storageFree} GB. Free some space and check again.`;
    bannerCls = 'is-fail';
  } else if (ev.bestStatus === 'close') {
    headline = `Your PC is close to ${game.name} at ${goal} FPS`;
    sub = `The lowest listed tier needs about ${lowNeedText} for a ${goal} FPS goal. Look at the advice below.`;
    bannerCls = 'is-close';
  } else {
    headline = `Your PC cannot reach ${goal} FPS in ${game.name}`;
    sub = `Even the lowest listed tier needs about ${lowNeedText} for a ${goal} FPS goal.${
      goal > 60 ? ' A lower FPS goal needs less.' : ''
    } See the advice below.`;
    bannerCls = 'is-fail';
  }

  const advice = upgradeAdvice(game, rig);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
    window.setTimeout(() => setCopied('idle'), 4000);
  };

  return (
    <div className="tier-results">
      <div className="results-toolbar">
        <span className="results-rig">
          Checked for: <strong>{gpu?.name}</strong> <span className="muted small">({scoreKind(gpu?.source)} score)</span> ·{' '}
          <strong>{cpu?.name}</strong> <span className="muted small">({scoreKind(cpu?.source)} score)</span> · {rig.ram} GB RAM · {rig.storageFree} GB free ·{' '}
          {goal} FPS goal
        </span>
        {(onEdit || onClear) && (
          <span className="results-actions">
            {onEdit && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit}>
                Edit my PC
              </button>
            )}
            {onClear && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
                Clear
              </button>
            )}
          </span>
        )}
      </div>

      <div className={'verdict-banner ' + bannerCls} role="status">
        <span className="verdict-icon" aria-hidden="true">
          {best ? '✓' : '!'}
        </span>
        <div>
          <h3>{headline}</h3>
          <p>{sub}</p>
        </div>
      </div>

      {(heavy || screen) && available.length > 0 && (
        <div className="result-hints">
          {heavy && (
            <p className="screen-hint">
              CPU-heavy game type: strategy, simulation and MMO games need a stronger CPU for the same FPS. The CPU
              score needs below include this.
            </p>
          )}
          {screen && screenTiers.length > 0 && (
            <p className="screen-hint">
              Your screen looks like ~{screen.width}×{screen.height}. Suggested tier{screenTiers.length > 1 ? 's' : ''}:{' '}
              <strong>{screenTiers.map((r) => r.tier.label).join(' / ')}</strong>.{' '}
              {screenReached
                ? `Your PC on that tier: ${STATUS_LABEL[screenReached.status]} (${screenReached.fpsLow}–${screenReached.fpsHigh} FPS).`
                : `Your PC does not reach that tier at your ${goal} FPS goal.`}
            </p>
          )}
        </div>
      )}

      <div className="tier-grid">
        {ev.results.map((r, i) => {
          if (r.status === 'unavailable') {
            return (
              <div key={r.tier.id} className="tier-card status-unavailable">
                <div className="tier-head">
                  <div>
                    <span className="tier-index">TIER {i + 1}</span>
                    <h3>{r.tier.label}</h3>
                  </div>
                  <span className="status-pill status-unavailable">{STATUS_LABEL.unavailable}</span>
                </div>
                <p className="tier-spec">
                  {r.tier.resolution} · {r.tier.preset} preset
                </p>
                <p className="tier-unlisted">No listed specs for this tier. We do not estimate missing specs.</p>
              </div>
            );
          }
          const allPass = r.parts.every((p) => p.pass);
          return (
            <div key={r.tier.id} className={'tier-card status-' + r.status}>
              <div className="tier-head">
                <div>
                  <span className="tier-index">TIER {i + 1}</span>
                  <h3>{r.tier.label}</h3>
                </div>
                <span className={'status-pill status-' + r.status}>{STATUS_LABEL[r.status]}</span>
              </div>
              <p className="tier-spec">
                {r.tier.resolution} · {r.tier.preset} preset
              </p>
              <div className="tier-fps">
                <strong>
                  ≈ {r.fpsLow}–{r.fpsHigh}
                </strong>
                <span>FPS estimated (goal {goal} FPS)</span>
              </div>
              <p className="tier-limit">
                {allPass ? (
                  r.status === 'great' || r.status === 'ok' ? (
                    <>No bottleneck at this tier.</>
                  ) : (
                    <>No single weak part. Lower the preset or the FPS goal.</>
                  )
                ) : (
                  <>
                    Weakest part: <strong>{LIMITING_LABEL[r.limiting]}</strong>
                  </>
                )}
              </p>
              <ul className="parts">
                {r.parts.map((p) => (
                  <li key={p.key} className={p.pass ? 'pass' : 'short'}>
                    <div className="part-top">
                      <span className="part-label">{p.label}</span>
                      <span className="part-need">Needs {p.need}</span>
                    </div>
                    <div className="part-bar" aria-hidden="true">
                      <span style={{ width: `${Math.min(100, Math.round(p.ratio * 100))}%` }} />
                    </div>
                    <div className="part-have">
                      {p.pass ? '✓' : '✗'} Yours: {p.have}
                    </div>
                  </li>
                ))}
              </ul>
              <p className="tier-basis">
                {BASIS_LABEL[r.tier.basis]} · GPU score {r.tier.gpuScore > 0 ? `${r.tier.gpuScore}+` : 'not listed'} · CPU score{' '}
                {r.tier.cpuScore > 0 ? `${r.tier.cpuScore}+` : 'not listed'}
              </p>
            </div>
          );
        })}
      </div>

      {ev.bestStatus !== 'unavailable' && (
        <div className="panel advice">
          {advice ? (
            <>
              <h3>
                How to reach {advice.target.label}{' '}
                <span className="muted">
                  ({advice.target.resolution}, {advice.target.preset} preset, {goal} FPS)
                </span>
              </h3>
              <ul className="advice-list">
                {advice.gpu && (
                  <li>
                    <strong>GPU:</strong>{' '}
                    {advice.gpu.options.length > 0 ? (
                      <>
                        upgrade to at least <strong>{advice.gpu.options[0].name}</strong> (score {advice.gpu.options[0].score}
                        {advice.gpu.needVram ? `, ${advice.gpu.needVram} GB VRAM or more` : ''})
                        {advice.gpu.options.length > 1 ? <> — other options: {advice.gpu.options.slice(1).map((g) => g.name).join(', ')}</> : null}
                      </>
                    ) : (
                      <>
                        the tier needs about GPU score {advice.gpu.needScore}
                        {advice.gpu.needVram ? ` and ${advice.gpu.needVram} GB VRAM` : ''}. No GPU in our list meets that. The closest card in our list is{' '}
                        {nearestGpu(advice.gpu.needScore)?.name}.
                      </>
                    )}
                  </li>
                )}
                {advice.cpu && (
                  <li>
                    <strong>CPU:</strong>{' '}
                    {advice.cpu.options.length > 0 ? (
                      <>
                        upgrade to at least <strong>{advice.cpu.options[0].name}</strong> (score {advice.cpu.options[0].score})
                        {advice.cpu.options.length > 1 ? <> — other options: {advice.cpu.options.slice(1).map((c) => c.name).join(', ')}</> : null}
                      </>
                    ) : (
                      <>the tier needs about CPU score {advice.cpu.needScore}.</>
                    )}
                  </li>
                )}
                {advice.ram && (
                  <li>
                    <strong>RAM:</strong> add memory to reach {advice.ram} GB.
                  </li>
                )}
                {advice.storage && (
                  <li>
                    <strong>Disk:</strong> free at least {advice.storage} GB more space.
                  </li>
                )}
              </ul>
              <p className="advice-note">Every part listed above is needed for this tier. Fix them, then check again.</p>
            </>
          ) : best && (!topRes || best.id === topRes.tier.id) ? (
            <>
              <h3>You meet the top listed tier</h3>
              <p className="muted">
                Your PC meets the {(topRes?.tier ?? best).label} tier for {game.name} at {goal} FPS. No further tier has listed specs. Nothing needs an upgrade.
              </p>
            </>
          ) : (
            <>
              <h3>Your parts are near the next tier</h3>
              <p className="muted">
                No single upgrade is clearly needed. Try the next lower FPS goal, or keep the preset one step lower for smoother play.
              </p>
            </>
          )}
        </div>
      )}

      {ev.bestStatus !== 'unavailable' && (advice || !best) && (
        <div className="panel tips">
          <h3>Settings tips to get more FPS</h3>
          <ul className="tips-list">
            {SETTINGS_TIPS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="share-row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={copyLink}>
          {copied === 'ok' ? 'Link copied ✓' : 'Copy link to this result'}
        </button>
        {copied === 'fail' && (
          <span className="share-fallback">
            Copy failed. Copy this link by hand: <span className="mono">{link}</span>
          </span>
        )}
        <span className="muted small">
          Anyone with the link sees the same result. The PC is not saved on their device until they press a save button.
        </span>
      </div>

      <p className="disclaimer">
        How this works: Low uses the {SOURCE_LABEL[game.specSource?.min ?? (game.officialMin ? 'steam' : 'none')]} for minimum specs and High uses the{' '}
        {SOURCE_LABEL[game.specSource?.rec ?? (game.officialRec ? 'steam' : 'none')]} for recommended specs. Medium and Ultra 4K are scaled from listed specs; a tier with no listed specs stays blank. We do
        not estimate missing official specs. For strategy, simulation and MMO games the CPU counts more. {scoreSourceText()} The FPS numbers are estimates from
        the tier requirements and your parts: tiers from listed specs use a ±20% range, scaled tiers use ±35%. They are
        not measured in the game. Real results depend on the game version, drivers, cooling, resolution scaling and other settings.{' '}
        {HW_SOURCE_LINKS.map((s, i) => (
          <span key={s.url}>
            {i > 0 ? ' · ' : ''}
            <a href={s.url} target="_blank" rel="noopener noreferrer">
              {s.label} ↗
            </a>
          </span>
        ))}
      </p>
    </div>
  );
}
