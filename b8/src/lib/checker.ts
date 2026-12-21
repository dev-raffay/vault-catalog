import hardware from '../data/hardware.json';
import { Game } from './catalog';
import type { ScoreSource } from './hardwareInfo';

export interface Gpu {
  name: string;
  score: number;
  vram: number;
  /** measured = Tom's Hardware test; estimated = mapped from PassMark. */
  source?: ScoreSource;
}

export interface Cpu {
  name: string;
  score: number;
  /** measured = Tom's Hardware game test; estimated = PassMark single-thread. */
  source?: ScoreSource;
}

export const gpus = hardware.gpus as Gpu[];
export const cpus = hardware.cpus as Cpu[];

const gpuByKey = new Map<string, Gpu>(gpus.map((g) => [g.name, g]));
const cpuByKey = new Map<string, Cpu>(cpus.map((c) => [c.name, c]));

export function getGpu(name: string | undefined): Gpu | undefined {
  return name ? gpuByKey.get(name) : undefined;
}

export function getCpu(name: string | undefined): Cpu | undefined {
  return name ? cpuByKey.get(name) : undefined;
}

/** FPS goals the user can pick. */
export const FPS_GOALS = [30, 60, 120, 144, 165, 240];
export const DEFAULT_FPS_GOAL = 60;

/** Error range of the estimated FPS: ±20% for tiers from official specs, ±35% for estimated tiers. */
export const FPS_SPREAD_OFFICIAL = 0.2;
export const FPS_SPREAD_ESTIMATED = 0.35;

/** CPU headroom factor in the FPS formula. 1.1 = most games; 0.95 = CPU-heavy game types. */
export const CPU_WEIGHT_DEFAULT = 1.1;
export const CPU_WEIGHT_HEAVY = 0.95;
const CPU_HEAVY_GENRES = new Set(['strategy', 'simulation', 'massively multiplayer']);

/** True for game types that need a stronger CPU: strategy, simulation and MMO. */
export function isCpuHeavy(game: Game): boolean {
  return (game.genres || []).some((g) => CPU_HEAVY_GENRES.has(g.toLowerCase()));
}

/** CPU headroom factor for this game. Lower means the CPU limits the FPS sooner. */
export function cpuWeight(game: Game): number {
  return isCpuHeavy(game) ? CPU_WEIGHT_HEAVY : CPU_WEIGHT_DEFAULT;
}

/** The hardware the user tells us they own. */
export interface Rig {
  gpu: string;
  cpu: string;
  ram: number;
  storageFree: number;
  /** FPS the user wants in games. Missing value means 60. */
  fpsGoal?: number;
}

export function goalOf(rig: Rig): number {
  const g = Number(rig.fpsGoal);
  return FPS_GOALS.includes(g) ? g : DEFAULT_FPS_GOAL;
}

export type TierId = 'low' | 'medium' | 'high' | 'ultra';

export interface TierMeta {
  id: TierId;
  label: string;
  resolution: string;
  preset: string;
  targetFps: number;
}

export const TIER_META: TierMeta[] = [
  { id: 'low', label: 'Low', resolution: '1920×1080', preset: 'Low', targetFps: 60 },
  { id: 'medium', label: 'Medium', resolution: '1920×1080', preset: 'Medium', targetFps: 60 },
  { id: 'high', label: 'High', resolution: '2560×1440', preset: 'High', targetFps: 60 },
  { id: 'ultra', label: 'Ultra 4K', resolution: '3840×2160', preset: 'Ultra', targetFps: 60 },
];

/** Tier ids that fit a screen of this pixel width. */
export function screenTierIds(width: number): TierId[] {
  if (width >= 3840) return ['ultra'];
  if (width >= 2560) return ['high'];
  if (width >= 1920) return ['low', 'medium'];
  return ['low'];
}

export interface ScreenInfo {
  width: number;
  height: number;
  tierIds: TierId[];
}

/** The user's screen size in pixels (approximate, includes display scaling). Null outside a browser. */
export function detectedScreen(): ScreenInfo | null {
  try {
    if (typeof window === 'undefined' || !window.screen) return null;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(window.screen.width * dpr);
    const height = Math.round(window.screen.height * dpr);
    if (!width || !height) return null;
    return { width, height, tierIds: screenTierIds(width) };
  } catch {
    return null;
  }
}

export type TierBasis = 'official-min' | 'estimated' | 'official-rec' | 'unavailable';

export interface TierRequirement extends TierMeta {
  gpuScore: number;
  cpuScore: number;
  ram: number;
  vram: number;
  storage: number;
  basis: TierBasis;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

function emptyTier(meta: TierMeta): TierRequirement {
  return { ...meta, gpuScore: 0, cpuScore: 0, ram: 0, vram: 0, storage: 0, basis: 'unavailable' };
}

/**
 * Build the four tier requirements for a game.
 * Low = the official minimum specs, High = the official recommended specs.
 * Medium and Ultra 4K are scaled from those two, and only when both specs exist.
 * A tier with no listed specs stays unavailable. We never estimate a missing official spec.
 * A value of 0 for RAM, VRAM or storage means "not listed" and is not checked.
 */
export function buildTiers(game: Game): TierRequirement[] {
  const min = game.officialMin;
  const rec = game.officialRec;
  const hasMin = !!(min && (min.gpuScore !== undefined || min.cpuScore !== undefined));
  const hasRec = !!(rec && (rec.gpuScore !== undefined || rec.cpuScore !== undefined));

  if (!hasMin && !hasRec) return TIER_META.map(emptyTier);

  const gpuLow = hasMin ? min?.gpuScore ?? 0 : 0;
  const cpuLow = hasMin ? min?.cpuScore ?? 0 : 0;
  const ramLow = min?.ram ?? 0;
  const vLow = clamp(min?.vram ?? 0, 0, 24);
  const storage = Math.max(min?.storage ?? 0, rec?.storage ?? 0);

  const gpuHigh = hasRec ? rec?.gpuScore ?? 0 : 0;
  const cpuHigh = hasRec ? rec?.cpuScore ?? 0 : 0;
  const ramHigh = rec?.ram ?? 0;
  const vHigh = clamp(rec?.vram ?? 0, 0, 24);

  const low = hasMin
    ? { ...TIER_META[0], gpuScore: gpuLow, cpuScore: cpuLow, ram: ramLow, vram: vLow, storage, basis: 'official-min' as TierBasis }
    : emptyTier(TIER_META[0]);

  // Medium only exists when Low and High are both listed: it is scaled between them.
  let medium = emptyTier(TIER_META[1]);
  if (hasMin && hasRec) {
    const g = Math.round(gpuLow + (gpuHigh - gpuLow) * 0.45);
    const c = Math.round(cpuLow + (cpuHigh - cpuLow) * 0.45);
    const ram = ramLow > 0 && ramHigh > 0 ? clamp(even(ramLow + (ramHigh - ramLow) * 0.5), Math.min(ramLow, ramHigh), Math.max(ramLow, ramHigh)) : 0;
    const vram = vLow > 0 && vHigh > 0 ? clamp(Math.round(vLow + (vHigh - vLow) * 0.5), Math.min(vLow, vHigh), Math.max(vLow, vHigh)) : 0;
    medium = { ...TIER_META[1], gpuScore: g, cpuScore: c, ram, vram, storage, basis: 'estimated' };
  }

  // Data is not always ordered: a recommended part can score lower than the minimum part.
  // A higher tier must never ask for less than a lower tier, so clamp High up to Low.
  const high = hasRec
    ? {
        ...TIER_META[2],
        gpuScore: hasMin ? Math.max(gpuLow, gpuHigh) : gpuHigh,
        cpuScore: hasMin ? Math.max(cpuLow, cpuHigh) : cpuHigh,
        ram: ramHigh,
        vram: vHigh,
        storage,
        basis: 'official-rec' as TierBasis,
      }
    : emptyTier(TIER_META[2]);

  let ultra = emptyTier(TIER_META[3]);
  if (hasRec) {
    ultra = {
      ...TIER_META[3],
      gpuScore: Math.max(Math.round(high.gpuScore * 2.6), high.gpuScore + 1),
      cpuScore: Math.max(Math.round(high.cpuScore * 1.22), high.cpuScore + 1),
      ram: ramHigh ? Math.max(ramHigh, 16) : 0,
      vram: vHigh ? clamp(vHigh + 4, 4, 24) : 0,
      storage,
      basis: 'estimated',
    };
  }

  return [low, medium, high, ultra];
}

export type PartStatus = 'pass' | 'short';

export interface PartCheck {
  key: 'gpu' | 'cpu' | 'ram' | 'vram' | 'storage';
  label: string;
  have: string;
  need: string;
  ratio: number;
  pass: boolean;
}

export type TierStatus = 'great' | 'ok' | 'close' | 'fail' | 'disk' | 'unavailable';

export interface TierResult {
  tier: TierRequirement;
  gpuRatio: number;
  cpuRatio: number;
  vramOk: boolean;
  ramOk: boolean;
  storageOk: boolean;
  /** Estimated FPS at the tier settings. */
  fps: number;
  /** Error range around the estimate. */
  fpsLow: number;
  fpsHigh: number;
  status: TierStatus;
  parts: PartCheck[];
  /** The part that is closest to (or below) what the tier needs. */
  limiting: 'gpu' | 'cpu' | 'vram' | 'ram' | 'storage';
  /** True when the estimate reaches the user's FPS goal. */
  goalMet: boolean;
}

export interface Evaluation {
  results: TierResult[];
  /** Highest tier that meets the user's FPS goal. */
  bestTier: TierRequirement | null;
  bestStatus: TierStatus;
  nextTier: TierRequirement | null;
}

/** How much faster than the tier target the PC must be to reach the user's FPS goal. */
function goalFactor(tier: TierRequirement, rig: Rig): number {
  return Math.max(1, goalOf(rig) / tier.targetFps);
}

/** Scores a rig needs to reach the user's FPS goal at a tier. cpuW is the CPU headroom factor for the game type. */
export function neededFor(tier: TierRequirement, rig: Rig, cpuW: number = CPU_WEIGHT_DEFAULT): { gpuScore: number; cpuScore: number } {
  const f = goalFactor(tier, rig);
  return {
    gpuScore: Math.ceil(tier.gpuScore * f),
    // The CPU gets headroom in the FPS formula (1.1 for most games, 0.95 for CPU-heavy game types).
    cpuScore: Math.ceil(tier.cpuScore * Math.max(1, f / cpuW)),
  };
}

export function checkParts(tier: TierRequirement, rig: Rig, cpuW: number = CPU_WEIGHT_DEFAULT): TierResult {
  if (tier.basis === 'unavailable') {
    return {
      tier,
      gpuRatio: 0,
      cpuRatio: 0,
      vramOk: true,
      ramOk: true,
      storageOk: true,
      fps: 0,
      fpsLow: 0,
      fpsHigh: 0,
      status: 'unavailable',
      parts: [],
      limiting: 'gpu',
      goalMet: false,
    };
  }
  const goal = goalOf(rig);
  const gpu = getGpu(rig.gpu);
  const cpu = getCpu(rig.cpu);
  const gScore = gpu?.score ?? 1;
  const cScore = cpu?.score ?? 1;
  // A score of 0 means that part is not listed in the source. It is not treated as a pass or a fail.
  const gpuRatio = tier.gpuScore > 0 ? gScore / tier.gpuScore : 1;
  const cpuRatio = tier.cpuScore > 0 ? cScore / tier.cpuScore : 1;
  const vramOk = tier.vram === 0 || (gpu?.vram ?? 0) >= tier.vram;
  const ramOk = tier.ram === 0 || rig.ram >= tier.ram;
  const storageOk = tier.storage === 0 || rig.storageFree >= tier.storage;

  const effectiveGpu = gpuRatio * (vramOk ? 1 : 0.7);
  // Cap the gain at 4x the target so weak official specs do not produce fantasy numbers.
  const est = tier.targetFps * Math.min(effectiveGpu, cpuRatio * cpuW, 4);
  const fps = Math.round(clamp(est, 5, 480));
  // Narrow range for tiers from official specs; wider range for estimated tiers.
  const spread = tier.basis === 'estimated' ? FPS_SPREAD_ESTIMATED : FPS_SPREAD_OFFICIAL;
  const fpsLow = Math.max(1, Math.round(fps * (1 - spread)));
  const fpsHigh = Math.min(480, Math.round(fps * (1 + spread)));

  const partsOk = gpuRatio >= 1 && cpuRatio >= 1 && vramOk && ramOk && storageOk;
  const goalMet = fps >= goal;

  let status: TierStatus;
  if (gpuRatio >= 1 && cpuRatio >= 1 && vramOk && ramOk && !storageOk) {
    // Every part passes except free disk. Show that as its own status, not "Too heavy".
    status = 'disk';
  } else if (partsOk && goalMet) {
    status = gpuRatio >= 1.2 && cpuRatio >= 1.1 && fps >= goal * 1.15 ? 'great' : 'ok';
  } else if (fps >= goal * 0.8 && ramOk && storageOk && gpuRatio >= 0.75 && (vramOk || gpuRatio >= 1.4)) {
    status = 'close';
  } else {
    status = 'fail';
  }

  const need = neededFor(tier, rig, cpuW);
  const parts: PartCheck[] = [
    {
      key: 'gpu',
      label: 'GPU',
      have: gpu ? gpu.name : 'Not set',
      need: need.gpuScore > 0 ? `Score ${need.gpuScore}+` : 'Not listed',
      ratio: need.gpuScore > 0 ? gScore / need.gpuScore : 1,
      pass: need.gpuScore === 0 || gScore >= need.gpuScore,
    },
    {
      key: 'cpu',
      label: 'CPU',
      have: cpu ? cpu.name : 'Not set',
      need: need.cpuScore > 0 ? `Score ${need.cpuScore}+` : 'Not listed',
      ratio: need.cpuScore > 0 ? cScore / need.cpuScore : 1,
      pass: need.cpuScore === 0 || cScore >= need.cpuScore,
    },
    {
      key: 'vram',
      label: 'VRAM',
      have: gpu ? `${gpu.vram} GB` : '—',
      need: tier.vram ? `${tier.vram} GB` : 'Not listed',
      ratio: tier.vram ? (gpu?.vram ?? 0) / tier.vram : 1,
      pass: vramOk,
    },
    {
      key: 'ram',
      label: 'RAM',
      have: `${rig.ram} GB`,
      need: tier.ram ? `${tier.ram} GB` : 'Not listed',
      ratio: tier.ram ? rig.ram / tier.ram : 1,
      pass: ramOk,
    },
    {
      key: 'storage',
      label: 'Free disk',
      have: `${rig.storageFree} GB`,
      need: tier.storage ? `${tier.storage} GB` : 'Not listed',
      ratio: tier.storage ? rig.storageFree / tier.storage : 1,
      pass: storageOk,
    },
  ];

  let limiting: TierResult['limiting'] = 'gpu';
  let lowest = Infinity;
  for (const p of parts) {
    // A part that already passes cannot be the bottleneck.
    const value = p.ratio >= 1 ? 99 : p.ratio;
    if (value < lowest) {
      lowest = value;
      limiting = p.key;
    }
  }

  return { tier, gpuRatio, cpuRatio, vramOk, ramOk, storageOk, fps, fpsLow, fpsHigh, status, parts, limiting, goalMet };
}

export function evaluate(game: Game, rig: Rig): Evaluation {
  const w = cpuWeight(game);
  const results = buildTiers(game).map((t) => checkParts(t, rig, w));
  const available = results.filter((r) => r.status !== 'unavailable');
  if (!available.length) {
    return { results, bestTier: null, bestStatus: 'unavailable', nextTier: null };
  }
  let bestIdx = -1;
  for (let i = results.length - 1; i >= 0; i--) {
    if (results[i].status === 'great' || results[i].status === 'ok') {
      bestIdx = i;
      break;
    }
  }
  const bestStatus: TierStatus = bestIdx >= 0 ? results[bestIdx].status : available[0].status;
  let nextTier: TierRequirement | null;
  if (bestIdx >= 0) {
    nextTier = results.slice(bestIdx + 1).find((r) => r.status !== 'unavailable')?.tier ?? null;
  } else {
    nextTier = available[0].tier;
  }
  return {
    results,
    bestTier: bestIdx >= 0 ? results[bestIdx].tier : null,
    bestStatus,
    nextTier,
  };
}

export interface UpgradeAdvice {
  target: TierRequirement;
  gpu?: { needScore: number; needVram: number; options: Gpu[] };
  cpu?: { needScore: number; options: Cpu[] };
  ram?: number;
  storage?: number;
}

export function upgradeAdvice(game: Game, rig: Rig): UpgradeAdvice | null {
  const ev = evaluate(game, rig);
  if (!ev.nextTier) return null;
  const target = ev.nextTier;
  const w = cpuWeight(game);
  const need = neededFor(target, rig, w);
  const ownGpu = getGpu(rig.gpu);
  const ownCpu = getCpu(rig.cpu);
  const usage = checkParts(target, rig, w);
  const advice: UpgradeAdvice = { target };

  const gpuWeak = (ownGpu?.score ?? 0) < need.gpuScore;
  const vramWeak = (ownGpu?.vram ?? 0) < target.vram;
  if (gpuWeak || vramWeak) {
    // When only VRAM is short, do not name a card that is slower than the card the user owns.
    const needScore = gpuWeak ? need.gpuScore : Math.max(Math.round(need.gpuScore * 0.9), ownGpu?.score ?? 0);
    // A new card must meet the VRAM need too, even when the old card has enough VRAM.
    const needVram = target.vram;
    const options = gpus
      .filter((g) => g.score >= needScore && g.vram >= needVram)
      .sort((a, b) => a.score - b.score || a.vram - b.vram)
      .slice(0, 3);
    advice.gpu = { needScore, needVram, options };
  }
  if ((ownCpu?.score ?? 0) < need.cpuScore) {
    const options = cpus
      .filter((c) => c.score >= need.cpuScore)
      .sort((a, b) => a.score - b.score)
      .slice(0, 3);
    advice.cpu = { needScore: need.cpuScore, options };
  }
  if (!usage.ramOk) advice.ram = target.ram;
  if (!usage.storageOk) advice.storage = Math.ceil(target.storage - rig.storageFree);
  if (!advice.gpu && !advice.cpu && !advice.ram && !advice.storage) {
    // A "close" result can happen with every part passing when the goal is high (for example 144 FPS).
    // Then the honest advice is to lower the goal or the tier.
    return null;
  }
  return advice;
}

/** The cheapest GPU in our list that meets a score (and VRAM when given). Used to name a real card for a tier. */
export function minGpuFor(score: number, minVram = 0): Gpu | undefined {
  const fits = gpus
    .filter((g) => g.score >= score && g.vram >= minVram)
    .sort((a, b) => a.score - b.score || a.vram - b.vram);
  return fits[0] ?? nearestGpu(score);
}

/** A real GPU from our list with a score close to the given number. */
export function nearestGpu(score: number): Gpu | undefined {
  let best: Gpu | undefined;
  let bestDiff = Infinity;
  for (const g of gpus) {
    const d = Math.abs(g.score - score);
    if (d < bestDiff) {
      best = g;
      bestDiff = d;
    }
  }
  return best;
}

export const STATUS_LABEL: Record<TierStatus, string> = {
  great: 'Runs great',
  ok: 'Runs',
  close: 'Playable, low FPS',
  fail: 'Too heavy',
  disk: 'Not enough free disk space',
  unavailable: 'Not listed',
};

export const LIMITING_LABEL: Record<TierResult['limiting'], string> = {
  gpu: 'GPU',
  cpu: 'CPU',
  vram: 'GPU memory (VRAM)',
  ram: 'RAM',
  storage: 'Free disk space',
};

function normHwName(s: string): string {
  return s
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    // Drop the "(R)" and "(TM)" marks that Intel and NVIDIA drivers add: "Intel(R) Arc(TM) A750".
    .replace(/\b(R|TM)\b/g, ' ')
    .replace(/\b(NVIDIA|AMD|INTEL|GEFORCE|RADEON|CORE|PROCESSOR|CPU|GPU)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const gpuSearchKeys = gpus
  .map((g) => ({ gpu: g, key: normHwName(g.name), laptop: /LAPTOP|MOBILE/.test(g.name.toUpperCase()) }))
  .sort((a, b) => b.key.length - a.key.length);

/** Try to find a GPU in our list from a free-text name (for example a WebGL renderer string). */
export function matchGpuByText(text: string | undefined): Gpu | undefined {
  if (!text) return undefined;
  const t = ' ' + normHwName(text) + ' ';
  const laptop = /\b(LAPTOP|MOBILE|MAX Q|NOTEBOOK)\b/.test(t);
  for (const { gpu, key, laptop: isLaptop } of gpuSearchKeys) {
    if (!key) continue;
    // A laptop GPU has the same model name as the desktop card but is slower.
    // Match laptop text only to laptop entries (and desktop text only to desktop entries).
    if (laptop !== isLaptop) continue;
    const idx = t.indexOf(' ' + key + ' ');
    if (idx === -1) continue;
    const after = t[idx + key.length + 1];
    // "RTX 3060" must not match inside "RTX 3060 TI"
    if (after === 'T' || after === 'S' || after === 'X' || after === 'K' || after === 'F') continue;
    return gpu;
  }
  return undefined;
}

export interface Detection {
  gpu?: string;
  gpuRaw?: string;
  threads?: number;
  ramGuess?: number;
  screen?: string;
  screenWidth?: number;
  screenHeight?: number;
}

/** Read what the browser will tell us about the PC. CPU model and exact RAM are not visible to web pages. */
export function detectHardware(): Detection {
  const out: Detection = {};
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const raw = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
      out.gpuRaw = raw;
      const gpu = matchGpuByText(raw);
      if (gpu) out.gpu = gpu.name;
    }
  } catch {
    // WebGL is not available. The user can pick the GPU by hand.
  }
  try {
    if (typeof navigator !== 'undefined') {
      if (navigator.hardwareConcurrency) out.threads = navigator.hardwareConcurrency;
      const dm = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
      if (dm) out.ramGuess = Math.min(128, Math.round(dm));
    }
    if (typeof window !== 'undefined' && window.screen) {
      out.screen = `${window.screen.width}×${window.screen.height}`;
      out.screenWidth = window.screen.width;
      out.screenHeight = window.screen.height;
    }
  } catch {
    // Ignore. Optional data only.
  }
  return out;
}

/** Short settings tips shown when a PC is below a tier. */
export const SETTINGS_TIPS = [
  'Lower shadows, reflections and effects first. They cost the most FPS per pixel.',
  'Drop the render or output resolution by one step (for example 1440p to 1080p).',
  'Turn off ray tracing. It is the heaviest setting in modern games.',
  'Close other apps that use the GPU or lots of memory (browsers with many tabs, video calls).',
  'Update your graphics driver. New drivers often fix game bugs and add FPS.',
  'Use an SSD if the game lists one. It cuts loading times and texture stutter.',
];
