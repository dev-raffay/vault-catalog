import meta from '../data/hardware-meta.json';

/** measured = Tom's Hardware game tests; estimated = mapped from a PassMark benchmark. */
export type ScoreSource = 'measured' | 'estimated' | 'fallback';

export interface HardwareMeta {
  generatedAt: string;
  gpuCount: number;
  cpuCount: number;
  anchors: {
    gpu: string;
    cpu: string;
    cpuMarkI5_8400?: number;
    cpuSingleThreadI5_8400?: number;
    gtx1060G3D: number;
    gtx1060Predicted1440pFps: number;
  };
  gpuMethods: { tomshardware: number; 'passmark-fit': number; fallback: number };
  cpuMethods?: { tomshardware: number; 'passmark-single-thread': number; fallback: number };
  fit: { pairs: number; A: number; B: number; r2: number };
  sources: { gpuMeasured: string; gpuExtended: string; gpuVram: string; cpu: string; cpuMeasured?: string };
}

export const hardwareMeta = meta as HardwareMeta;

export const HW_SOURCE_LINKS = [
  { label: "Tom's Hardware GPU hierarchy", url: 'https://www.tomshardware.com/reviews/gpu-hierarchy,4388.html' },
  { label: "Tom's Hardware CPU hierarchy", url: 'https://www.tomshardware.com/reviews/cpu-hierarchy,4312.html' },
  { label: 'PassMark GPU benchmarks', url: 'https://www.videocardbenchmark.net/gpu_list.php' },
  { label: 'PassMark CPU single-thread benchmarks', url: 'https://www.cpubenchmark.net/singleThread.html' },
];

/** Short word shown next to a hardware score: measured or estimated. */
export function scoreKind(source: ScoreSource | undefined): 'measured' | 'estimated' {
  return source === 'measured' ? 'measured' : 'estimated';
}

/** Short source sentence used under score tables and results. */
export function scoreSourceText(): string {
  const g = hardwareMeta.gpuMethods;
  const c = hardwareMeta.cpuMethods;
  const gpuMeasured = g.tomshardware;
  const gpuEstimated = g['passmark-fit'] + g.fallback;
  const cpuMeasured = c?.tomshardware ?? 0;
  const cpuEstimated = (c?.['passmark-single-thread'] ?? 0) + (c?.fallback ?? 0);
  return (
    `GPU scores: ${gpuMeasured} cards measured by Tom's Hardware (1440p Ultra raster FPS), ` +
    `${gpuEstimated} estimated from PassMark G3D Mark. ` +
    `CPU scores: ${cpuMeasured} CPUs measured by Tom's Hardware (1080p gaming), ` +
    `${cpuEstimated} estimated from PassMark single-thread rating. ` +
    `Anchors: GeForce GTX 1060 6GB = 100, Core i5-8400 = 100.`
  );
}
