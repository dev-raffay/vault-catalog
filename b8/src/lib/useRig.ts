import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_FPS_GOAL, FPS_GOALS, getCpu, getGpu, Rig } from './checker';

const KEY = 'vault-rig-v1';
const EVENT = 'vault-rig-update';

/** Copy kept in memory. It keeps the checker usable when the browser blocks localStorage (private mode). */
let memoryRig: Rig | null = null;

/** Read a rig from any plain object (localStorage, a share link). Returns null when something is not valid. */
export function normalizeRig(input: unknown): Rig | null {
  if (!input || typeof input !== 'object') return null;
  const r = input as Partial<Rig>;
  const gpu = getGpu(r.gpu);
  const cpu = getCpu(r.cpu);
  const ram = Number(r.ram);
  const free = Number(r.storageFree);
  if (!gpu || !cpu) return null;
  if (!Number.isFinite(ram) || ram < 1 || ram > 1024) return null;
  if (!Number.isFinite(free) || free < 1 || free > 100000) return null;
  const goal = Number(r.fpsGoal);
  return {
    gpu: gpu.name,
    cpu: cpu.name,
    ram: Math.round(ram),
    storageFree: Math.round(free),
    fpsGoal: FPS_GOALS.includes(goal) ? goal : DEFAULT_FPS_GOAL,
  };
}

function parseRig(raw: string): Rig | null {
  try {
    return normalizeRig(JSON.parse(raw));
  } catch {
    return null;
  }
}

function readRig(): Rig | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseRig(raw) : null;
  } catch {
    return memoryRig;
  }
}

export function useRig(): [Rig | null, (rig: Rig | null) => void] {
  const [rig, setRig] = useState<Rig | null>(() => readRig());

  useEffect(() => {
    const update = () => setRig(readRig());
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);

  const save = useCallback((next: Rig | null) => {
    const clean = next ? normalizeRig(next) : null;
    memoryRig = clean;
    try {
      if (clean) localStorage.setItem(KEY, JSON.stringify(clean));
      else localStorage.removeItem(KEY);
    } catch {
      // Private mode or storage full. memoryRig keeps the value for this page view.
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return [rig, save];
}
