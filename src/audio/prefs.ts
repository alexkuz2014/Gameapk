/**
 * Audio preferences. They live in their own storage key because `SaveState` is the
 * progression seam's file: folding `{ muted, volume }` into the save needs a
 * schema v3 + migration, which is an owners' change, not this seam's. The shape
 * here is already the shape that field will take.
 */
export interface AudioPrefs {
  muted: boolean;
  volume: number;
}

export interface PrefStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PREFS_KEY = "lastward.audio.v1";
export const DEFAULT_PREFS: AudioPrefs = { muted: false, volume: 0.8 };

const clamp = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : DEFAULT_PREFS.volume);

export function readPrefs(storage: PrefStorage | null | undefined): AudioPrefs {
  if (!storage) return { ...DEFAULT_PREFS };
  try {
    const raw = storage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
    return { muted: parsed.muted === true, volume: clamp(Number(parsed.volume ?? DEFAULT_PREFS.volume)) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function writePrefs(storage: PrefStorage | null | undefined, prefs: AudioPrefs): void {
  if (!storage) return;
  try {
    storage.setItem(PREFS_KEY, JSON.stringify({ muted: prefs.muted, volume: clamp(prefs.volume) }));
  } catch {
    /* storage full or blocked: the session keeps its settings, the next launch starts at default */
  }
}

/** A tiny deterministic noise generator: the bed is synthesized, never random. */
export function makeNoise(seconds: number, rate: number, brown: boolean, seed = 0x9e3779b9): Float32Array {
  const frames = Math.max(1, Math.floor(seconds * rate));
  const out = new Float32Array(frames);
  let s = seed >>> 0;
  let last = 0;
  for (let i = 0; i < frames; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const white = (s / 0xffffffff) * 2 - 1;
    if (brown) {
      last = (last + 0.02 * white) / 1.02;
      out[i] = last * 3.5;
    } else {
      out[i] = white;
    }
  }
  return out;
}
