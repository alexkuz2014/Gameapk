/**
 * The synthesis patches — this seam's numbers, kept out of the engine so a sound
 * can be re-voiced without touching scheduling code. When the content seam adds
 * `src/content/data/audio.json` this file becomes its loader; until then it *is*
 * the data (one object per sound, no logic).
 *
 * Every voice is a stack of at most five layers. A layer is one source (an
 * oscillator or a slice of the preallocated noise bed) plus an envelope, an
 * optional filter and an optional FM pair. Patch length = max(at + dur) over
 * its layers and must stay under 0.2 s (tech assessment: WebView audio).
 */
import type { SoundChannel, SoundId } from "./types";

export type Wave = "sine" | "tri" | "saw" | "square" | "noise" | "brown";

export interface Layer {
  wave: Wave;
  /** Start frequency, Hz (tonal). */
  f: number;
  /** Glide target, Hz. */
  f2?: number;
  /** Band-pass centre for noise layers; 0/absent means unfiltered. */
  bp?: number;
  q?: number;
  lp?: number;
  lp2?: number;
  /** Noise playback rate: >1 brightens, <1 darkens. */
  rate?: number;
  /** Seconds from patch start. */
  at?: number;
  /** Attack, seconds (rest of the layer is an exponential decay). */
  atk?: number;
  dur: number;
  gain: number;
  detune?: number;
  pan?: number;
  /** FM index (modulator depth as a multiple of the carrier) and its ratio. */
  fm?: number;
  fmRatio?: number;
}

export interface Patch {
  ch: SoundChannel;
  /** Minimum seconds between two plays of this id (anti machine-gun). */
  gap: number;
  layers: Layer[];
  /** Alternate layer stacks keyed by variant ("2" = tower level 2). */
  variants?: Record<string, Layer[]>;
}

const n = (gain: number, dur: number, extra: Partial<Layer> = {}): Layer => ({
  wave: "noise",
  f: 0,
  dur,
  gain,
  ...extra,
});

/** An inharmonic bell/plate strike: a fundamental plus two unstruck partials. */
const bellStack = (f: number, gain: number, at = 0): Layer[] => [
  { wave: "sine", f, dur: 0.19 - at, gain, at, atk: 0.004 },
  { wave: "sine", f: f * 2.246, dur: 0.15 - at, gain: gain * 0.42, at, atk: 0.003 },
  { wave: "sine", f: f * 3.042, dur: 0.1 - at, gain: gain * 0.22, at, atk: 0.002 },
];

export const PATCHES: Record<string, Patch> = {
  // ---------------------------------------------------------------- interface
  ui_tap: {
    ch: "sfx",
    gap: 0.04,
    layers: [
      n(0.1, 0.014, { bp: 1900, q: 2.2, atk: 0.001 }),
      { wave: "sine", f: 720, f2: 590, dur: 0.032, gain: 0.05, atk: 0.001 },
    ],
  },
  resource_spend: {
    ch: "sfx",
    gap: 0.05,
    layers: [{ wave: "square", f: 470, f2: 300, dur: 0.06, gain: 0.05, lp: 1700, atk: 0.002 }],
  },
  resource_refund: {
    ch: "sfx",
    gap: 0.05,
    layers: [{ wave: "square", f: 380, f2: 560, dur: 0.06, gain: 0.05, lp: 2000, atk: 0.002 }],
  },
  loot: {
    ch: "sfx",
    gap: 0.06,
    layers: [{ wave: "sine", f: 880, f2: 1174, dur: 0.07, gain: 0.05, atk: 0.002 }],
  },
  lantern: {
    ch: "sfx",
    gap: 0.06,
    layers: [
      { wave: "sine", f: 1568, dur: 0.06, gain: 0.05, atk: 0.001 },
      { wave: "sine", f: 2093, dur: 0.045, gain: 0.028, at: 0.012, atk: 0.001 },
    ],
  },

  // ------------------------------------------------------------------ combat
  enemy_hit: {
    ch: "impact",
    gap: 0.03,
    layers: [
      n(0.13, 0.035, { lp: 900, atk: 0.001 }),
      { wave: "sine", f: 150, f2: 92, dur: 0.05, gain: 0.1, atk: 0.001 },
    ],
  },
  enemy_die: {
    ch: "impact",
    gap: 0.035,
    layers: [
      n(0.16, 0.09, { bp: 620, q: 1.4, rate: 0.9, atk: 0.002 }),
      { wave: "saw", f: 96, f2: 52, dur: 0.11, gain: 0.09, lp: 420, atk: 0.004 },
    ],
  },
  rat_die: {
    ch: "impact",
    gap: 0.035,
    layers: [
      { wave: "sine", f: 1150, f2: 620, dur: 0.05, gain: 0.09, atk: 0.002 },
      n(0.07, 0.03, { bp: 2400, q: 1.8, rate: 1.3, atk: 0.001 }),
    ],
  },
  altar_hit: {
    ch: "impact",
    gap: 0.12,
    layers: [
      { wave: "sine", f: 66, f2: 46, dur: 0.17, gain: 0.24, atk: 0.003 },
      n(0.15, 0.07, { lp: 260, atk: 0.002 }),
      { wave: "saw", f: 33, dur: 0.16, gain: 0.09, lp: 200, atk: 0.006 },
    ],
  },
  tower_shot: {
    ch: "impact",
    gap: 0.045,
    layers: [
      n(0.07, 0.03, { bp: 1500, q: 1.1, f2: 600, atk: 0.001 }),
      { wave: "square", f: 340, f2: 180, dur: 0.04, gain: 0.035, lp: 2000, atk: 0.001 },
    ],
    variants: {
      "2": [
        n(0.085, 0.032, { bp: 2200, q: 1.3, f2: 900, atk: 0.001 }),
        { wave: "square", f: 420, f2: 220, dur: 0.04, gain: 0.035, lp: 2600, atk: 0.001 },
        { wave: "sine", f: 1320, dur: 0.026, gain: 0.028, atk: 0.001 },
      ],
    },
  },
  tower_up: {
    ch: "sfx",
    gap: 0.15,
    layers: [
      { wave: "saw", f: 392, f2: 523, dur: 0.08, gain: 0.09, lp: 2200, atk: 0.004 },
      { wave: "saw", f: 262, dur: 0.07, gain: 0.06, lp: 1400, at: 0.05, atk: 0.004 },
    ],
  },

  // ------------------------------------------------------------------- waves
  wave_start: {
    ch: "music",
    gap: 0.5,
    layers: [
      { wave: "saw", f: 130.8, f2: 98, dur: 0.17, gain: 0.1, lp: 1200, atk: 0.02 },
      { wave: "sine", f: 65.4, dur: 0.19, gain: 0.08, atk: 0.03 },
      { wave: "sine", f: 1046, dur: 0.12, gain: 0.018, at: 0.04, atk: 0.002 },
    ],
  },
  wave_clear: {
    ch: "music",
    gap: 0.4,
    layers: [
      { wave: "sine", f: 330, f2: 392, dur: 0.14, gain: 0.065, atk: 0.02 },
      { wave: "sine", f: 494, dur: 0.12, gain: 0.045, at: 0.06, atk: 0.02 },
      n(0.03, 0.16, { lp: 1800, lp2: 600, atk: 0.03 }),
    ],
  },

  // ------------------------------------------------------------------ powers
  flare: {
    ch: "sfx",
    gap: 0.15,
    layers: [
      n(0.16, 0.19, { lp: 500, lp2: 2600, atk: 0.02 }),
      n(0.07, 0.13, { bp: 1200, q: 0.7, rate: 1.2, at: 0.03, atk: 0.01 }),
    ],
  },
  antitoxin: {
    ch: "sfx",
    gap: 0.15,
    layers: [
      { wave: "sine", f: 523, f2: 659, dur: 0.13, gain: 0.06, atk: 0.01 },
      n(0.04, 0.11, { bp: 900, q: 3, at: 0.02, atk: 0.02 }),
    ],
  },
  bell: {
    ch: "music",
    gap: 0.18,
    layers: bellStack(349, 0.06),
  },

  // ------------------------------------------------------------------- bosses
  boss_roar: {
    ch: "impact",
    gap: 0.5,
    layers: [
      { wave: "saw", f: 55, f2: 38, dur: 0.19, gain: 0.2, lp: 480, q: 3, atk: 0.02, fm: 0.6, fmRatio: 1.07 },
      n(0.12, 0.17, { lp: 300, atk: 0.03 }),
    ],
  },
  boss_die: {
    ch: "impact",
    gap: 0.4,
    layers: [
      { wave: "saw", f: 92, f2: 28, dur: 0.19, gain: 0.18, lp: 600, atk: 0.01 },
      n(0.14, 0.19, { lp: 900, lp2: 200, atk: 0.01 }),
      { wave: "sine", f: 44, dur: 0.19, gain: 0.1, atk: 0.02 },
    ],
  },
  boss_split: {
    ch: "impact",
    gap: 0.3,
    layers: [
      n(0.1, 0.02, { bp: 1400, q: 2, atk: 0.001 }),
      n(0.1, 0.02, { bp: 1400, q: 2, at: 0.05, atk: 0.001 }),
      n(0.09, 0.02, { bp: 1100, q: 2, at: 0.1, atk: 0.001 }),
    ],
  },

  // --------------------------------------------------------------------- meta
  dawn_chime: {
    ch: "music",
    gap: 0.6,
    layers: bellStack(523, 0.07),
  },
  night_won: {
    ch: "music",
    gap: 1,
    layers: [...bellStack(523, 0.06), { wave: "sine", f: 392, dur: 0.13, gain: 0.05, at: 0.06, atk: 0.02 }],
  },
  night_lost: {
    ch: "music",
    gap: 1,
    layers: [
      { wave: "saw", f: 98, f2: 49, dur: 0.19, gain: 0.13, lp: 700, atk: 0.01 },
      n(0.08, 0.19, { lp: 500, atk: 0.02 }),
      { wave: "sine", f: 55, dur: 0.19, gain: 0.09, atk: 0.02 },
    ],
  },
  minigame_win: {
    ch: "sfx",
    gap: 0.4,
    layers: [
      { wave: "sine", f: 523, dur: 0.08, gain: 0.05, atk: 0.004 },
      { wave: "sine", f: 659, dur: 0.08, gain: 0.05, at: 0.06, atk: 0.004 },
      { wave: "sine", f: 784, dur: 0.075, gain: 0.05, at: 0.12, atk: 0.004 },
    ],
  },
  minigame_fail: {
    ch: "sfx",
    gap: 0.4,
    layers: [
      { wave: "square", f: 300, f2: 150, dur: 0.15, gain: 0.055, lp: 900, atk: 0.01 },
      { wave: "sine", f: 220, f2: 110, dur: 0.15, gain: 0.045, atk: 0.01 },
    ],
  },
};

/**
 * The mix. `master` is the ceiling a phone speaker can carry without buzzing;
 * the limiter catches the pile-up when a whole wave dies in one frame.
 */
export const MIX = {
  master: 0.85,
  /** Hard ceiling on user volume × sound trim, so nothing sneaks past the limiter. */
  voiceGainCeiling: 0.9,
  limiter: { threshold: -9, knee: 6, ratio: 12, attack: 0.002, release: 0.15 },
  softClip: 0.92,
  caps: { impact: 8, sfx: 5, music: 3 } as Record<SoundChannel, number>,
  /** New voices a single frame may start: 40 deaths must not become 40 voices. */
  voicesPerFrame: 4,
  ambience: {
    bedGain: 0.032,
    droneGain: 0.03,
    dawnGain: 0.024,
    /** Lowpass on the night bed: open at full altar HP, dark at none. */
    cutoffOpen: 520,
    cutoffDark: 130,
    droneA: 55,
    droneB: 82.4,
    dawnA: 220,
    dawnB: 330,
    fades: 0.35,
    dawnFade: 1.4,
  },
};

/** The closed sound list, in patch order. Tests assert patches and ids stay in step. */
export const SOUND_IDS: SoundId[] = [
  "ui_tap",
  "resource_spend",
  "resource_refund",
  "loot",
  "lantern",
  "enemy_hit",
  "enemy_die",
  "rat_die",
  "altar_hit",
  "tower_shot",
  "tower_up",
  "wave_start",
  "wave_clear",
  "flare",
  "antitoxin",
  "bell",
  "boss_roar",
  "boss_die",
  "boss_split",
  "dawn_chime",
  "night_won",
  "night_lost",
  "minigame_win",
  "minigame_fail",
];
