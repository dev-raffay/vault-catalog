import { FormEvent, useEffect, useMemo, useState } from 'react';
import SearchSelect from './SearchSelect';
import { cpus, DEFAULT_FPS_GOAL, detectHardware, Detection, FPS_GOALS, getCpu, getGpu, gpus, Rig } from '../lib/checker';
import { scoreKind } from '../lib/hardwareInfo';

const RAM_OPTIONS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];

interface Props {
  initial: Rig | null;
  onSave: (rig: Rig) => void;
  onCancel?: () => void;
}

export default function RigForm({ initial, onSave, onCancel }: Props) {
  const [gpu, setGpu] = useState(initial?.gpu ?? '');
  const [cpu, setCpu] = useState(initial?.cpu ?? '');
  const [ram, setRam] = useState<number>(initial?.ram ?? 16);
  const [disk, setDisk] = useState<string>(String(initial?.storageFree ?? 100));
  const [goal, setGoal] = useState<number>(initial?.fpsGoal ?? DEFAULT_FPS_GOAL);
  const [det, setDet] = useState<Detection | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A saved value from an older list or a tampered store must still show in the select.
  const ramOptions = useMemo(() => {
    if (initial?.ram && !RAM_OPTIONS.includes(initial.ram)) {
      return [...RAM_OPTIONS, initial.ram].sort((a, b) => a - b);
    }
    return RAM_OPTIONS;
  }, [initial?.ram]);

  const gpuOptions = useMemo(
    () =>
      [...gpus]
        .sort((a, b) => b.score - a.score)
        .map((g) => ({ value: g.name, label: g.name, hint: `${g.vram} GB · score ${g.score} · ${scoreKind(g.source)}` })),
    [],
  );
  const cpuOptions = useMemo(
    () =>
      [...cpus]
        .sort((a, b) => b.score - a.score)
        .map((c) => ({ value: c.name, label: c.name, hint: `score ${c.score} · ${scoreKind(c.source)}` })),
    [],
  );

  const runDetect = () => {
    const d = detectHardware();
    setDet(d);
    if (d.gpu) setGpu((prev) => prev || d.gpu || '');
  };

  useEffect(() => {
    runDetect();
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!getGpu(gpu)) {
      setError('Pick your graphics card from the list.');
      return;
    }
    if (!getCpu(cpu)) {
      setError('Pick your processor from the list.');
      return;
    }
    const free = Number(disk);
    if (!Number.isFinite(free) || free < 1) {
      setError('Enter your free disk space in GB (1 or more).');
      return;
    }
    setError(null);
    onSave({ gpu, cpu, ram, storageFree: Math.min(100000, Math.round(free)), fpsGoal: goal });
  };

  return (
    <form className="rig-form" onSubmit={submit} noValidate>
      <div className="rig-form-head">
        <h3>Your PC</h3>
        <button type="button" className="btn btn-ghost btn-sm" onClick={runDetect}>
          Auto-detect again
        </button>
      </div>

      <div className="field">
        <label htmlFor="rig-gpu">Graphics card (GPU)</label>
        <SearchSelect id="rig-gpu" options={gpuOptions} value={gpu} onChange={setGpu} placeholder="Search, e.g. RTX 3060" ariaLabel="Graphics card" emptyText="No GPU matches that name" />
      </div>

      <div className="field">
        <label htmlFor="rig-cpu">Processor (CPU)</label>
        <SearchSelect id="rig-cpu" options={cpuOptions} value={cpu} onChange={setCpu} placeholder="Search, e.g. Ryzen 5 5600" ariaLabel="Processor" emptyText="No CPU matches that name" />
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="rig-ram">Memory (RAM)</label>
          <select id="rig-ram" value={ram} onChange={(e) => setRam(Number(e.target.value))}>
            {ramOptions.map((v) => (
              <option key={v} value={v}>
                {v} GB
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="rig-disk">Free disk space</label>
          <div className="input-suffix">
            <input id="rig-disk" type="number" min={1} max={100000} step={1} inputMode="numeric" value={disk} onChange={(e) => setDisk(e.target.value)} />
            <span>GB</span>
          </div>
        </div>
      </div>

      <div className="field">
        <label htmlFor="rig-goal">FPS goal</label>
        <select id="rig-goal" value={goal} onChange={(e) => setGoal(Number(e.target.value))}>
          {FPS_GOALS.map((v) => (
            <option key={v} value={v}>
              {v} FPS{v === 60 ? ' (standard)' : v === 30 ? ' (cinematic)' : ' (high refresh)'}
            </option>
          ))}
        </select>
        <p className="field-hint">A tier counts as playable when the estimate reaches this FPS.</p>
      </div>

      {det && (
        <div className="detect-note" role="status">
          {det.gpu ? (
            <>
              Browser detected <strong>{det.gpu}</strong> as your graphics card. Check that it is right.
            </>
          ) : det.gpuRaw ? (
            <>
              Browser reports graphics device “<span className="mono">{det.gpuRaw}</span>”. That name is not in our list (or the browser hides it). Pick the closest GPU above.
            </>
          ) : (
            <>The browser could not read your GPU. Pick it above.</>
          )}
          {det.threads ? (
            <>
              {' '}
              · {det.threads} CPU threads
            </>
          ) : null}
          {det.ramGuess ? (
            <>
              {' '}
              · browser guesses about {det.ramGuess} GB RAM (this value is capped, so set your real RAM above)
            </>
          ) : null}
          <span className="detect-limit">Browsers cannot see your CPU model or your exact RAM. Pick the CPU from the list and set your real RAM above.</span>
        </div>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary">
          {initial ? 'Update my PC' : 'Check my PC'}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      <p className="form-hint">Your PC is saved only in this browser. Nothing is sent to a server.</p>
    </form>
  );
}
