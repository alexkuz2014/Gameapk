/**
 * Presentation feel + accessibility preferences.
 *
 * Nothing here touches the simulation: `BattleFeel` only *observes* sim state
 * each frame and derives shake / hit-stop / flash ages from `sim.time`, so two
 * runs of the same night produce the same sparks at the same ticks.
 */

export type MotionPref = "full" | "reduced";

const MOTION_KEY = "lastward.motion";

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function loadMotionPref(): MotionPref {
  try {
    const raw = window.localStorage.getItem(MOTION_KEY);
    if (raw === "full" || raw === "reduced") return raw;
  } catch {
    /* storage can be unavailable in a wrapped WebView; fall through */
  }
  return prefersReducedMotion() ? "reduced" : "full";
}

export function saveMotionPref(pref: MotionPref): void {
  try {
    window.localStorage.setItem(MOTION_KEY, pref);
  } catch {
    /* ignore: the preference simply does not survive a relaunch */
  }
}

/** Deterministic 0..1 noise from an integer, for flicker that never uses Math.random. */
export function hash01(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export interface FeelEvents {
  altarHit: boolean;
  bossHit: boolean;
  waveCleared: boolean;
  split: boolean;
  kill: boolean;
}

const NO_EVENTS: FeelEvents = { altarHit: false, bossHit: false, waveCleared: false, split: false, kill: false };

interface ShakeBurst {
  at: number;
  amp: number;
  life: number;
}

/**
 * One instance per night. Fed the live sim every frame; produces a small,
 * capped screen shake, a hit-stop budget, and the ages the renderer needs.
 */
export class BattleFeel {
  motion: MotionPref;
  private lastAltar: number;
  private lastKills = 0;
  private lastWave = 0;
  private lastBossHp = -1;
  private lastSplit = false;
  private bursts: ShakeBurst[] = [];
  private altarHitAt = -99;
  private freezeFrames = 0;
  private hitStopBudget = 0;

  constructor(motion: MotionPref, altarHp: number) {
    this.motion = motion;
    this.lastAltar = altarHp;
    this.hitStopBudget = motion === "full" ? 6 : 0;
  }

  get reduced(): boolean {
    return this.motion === "reduced";
  }

  /** The preference can change mid-night; drop anything already in flight. */
  setMotion(motion: MotionPref): void {
    this.motion = motion;
    this.bursts = [];
    this.freezeFrames = 0;
    this.hitStopBudget = motion === "full" ? 6 : 0;
  }

  /** Compare against the previous frame. Call once per rendered frame, before drawing. */
  observe(sim: {
    time: number;
    altarHp: number;
    kills: number;
    waveIndex: number;
    enemies: { boss: boolean; hp: number; splitDone: boolean }[];
  }): FeelEvents {
    const ev: FeelEvents = { ...NO_EVENTS };
    if (sim.altarHp < this.lastAltar - 0.01) {
      ev.altarHit = true;
      this.altarHitAt = sim.time;
      this.addBurst(sim.time, 3.4, 0.42);
      this.requestFreeze(2);
    }
    if (sim.kills > this.lastKills) {
      ev.kill = true;
      this.addBurst(sim.time, 0.9, 0.16);
    }
    if (sim.waveIndex > this.lastWave) {
      ev.waveCleared = true;
      this.addBurst(sim.time, 1.6, 0.3);
      this.requestFreeze(2);
    }
    const boss = sim.enemies.find((e) => e.boss && e.hp > 0);
    if (boss) {
      if (this.lastBossHp > 0 && boss.hp < this.lastBossHp * 0.995) {
        ev.bossHit = true;
        this.addBurst(sim.time, 1.4, 0.2);
      }
      if (boss.splitDone && !this.lastSplit) {
        ev.split = true;
        this.addBurst(sim.time, 4.6, 0.5);
        this.requestFreeze(4);
      }
      this.lastBossHp = boss.hp;
      this.lastSplit = boss.splitDone;
    } else {
      this.lastBossHp = -1;
    }
    this.lastAltar = sim.altarHp;
    this.lastKills = sim.kills;
    this.lastWave = sim.waveIndex;
    return ev;
  }

  private addBurst(at: number, amp: number, life: number): void {
    if (this.reduced) return;
    this.bursts.push({ at, amp, life });
    if (this.bursts.length > 6) this.bursts.shift();
  }

  private requestFreeze(frames: number): void {
    if (this.motion !== "full" || this.hitStopBudget <= 0) return;
    const use = Math.min(frames, this.hitStopBudget);
    this.hitStopBudget -= use;
    this.freezeFrames = Math.max(this.freezeFrames, use);
  }

  /** True when this frame's sim ticks should be held for impact. Consumes one frame of hold. */
  consumeHitStop(): boolean {
    if (this.freezeFrames <= 0) return false;
    this.freezeFrames -= 1;
    return true;
  }

  /** Capped screen-shake offset in CSS pixels, driven by sim time only. */
  shake(simTime: number): { x: number; y: number } {
    if (this.reduced) return { x: 0, y: 0 };
    let amp = 0;
    for (const b of this.bursts) {
      const age = simTime - b.at;
      if (age < 0 || age > b.life) continue;
      const k = 1 - age / b.life;
      amp += b.amp * k * k;
    }
    amp = Math.min(amp, 4.5);
    if (amp < 0.05) return { x: 0, y: 0 };
    const phase = simTime * 58;
    return { x: Math.sin(phase) * amp, y: Math.cos(phase * 1.37) * amp * 0.7 };
  }

  /** Seconds since the Altar last took damage (sim clock). */
  get altarHitAge(): number {
    return this.altarHitAt;
  }

  /** 0 hurts nothing; 1 is a lantern spent. Used to dim the ward's lights. */
  lanternLevel(lanterns: number, start: number): number {
    if (start <= 0) return 1;
    return Math.max(0.25, Math.min(1, 0.45 + 0.55 * (lanterns / start)));
  }
}

// ---------------------------------------------------------------- float text

export type FloatCategory = "damage" | "crit" | "heal" | "callout" | "alarm" | "loot";

/** Boss actions that must never be read as a number: they own a strip of their own. */
const ALARMS = [
  "CLEAVER",
  "CORPSE BLOOM",
  "THE WAIL",
  "BLOOM",
  "SURGE",
  "PLATES SHATTER",
  "THE KNOT BREAKS",
  "IRON AGAIN",
  "SINGS AGAIN",
  "TITHE",
];

/**
 * The sim emits a fixed vocabulary of floats. This decides what each one is
 * allowed to look like: numbers stay on the board, words go to the callout strip.
 */
export function classifyFloat(text: string, kind: "hit" | "burn" | "heal" | "loot"): FloatCategory {
  const t = text.trim();
  if (/^CRIT\b/i.test(t)) return "crit";
  if (/^[-+]?\d+(\.\d+)?$/.test(t)) {
    if (t.startsWith("+")) return kind === "heal" ? "heal" : "loot";
    return "damage";
  }
  if (/^FIRE \d+\/\d+$/i.test(t)) return "alarm";
  if (/^[A-Z0-9 /!+-]+$/.test(t) && /[A-Z]{3}/.test(t)) {
    return ALARMS.some((a) => t.startsWith(a)) ? "alarm" : "callout";
  }
  return kind === "heal" ? "heal" : "callout";
}

/** A word that is allowed to take up the callout strip. */
export interface Callout {
  id: number;
  text: string;
  category: FloatCategory;
  until: number;
}

/**
 * Watches the sim's float list and lifts the *words* out of it, so the board
 * keeps its space for numbers. Expiry runs on the sim clock, never the wall clock.
 */
export class CalloutFeed {
  private seen = new Set<number>();
  private live: Callout[] = [];

  ingest(floats: { id: number; text: string; kind: "hit" | "burn" | "heal" | "loot" }[], simTime: number): void {
    for (const f of floats) {
      if (this.seen.has(f.id)) continue;
      this.seen.add(f.id);
      const category = classifyFloat(f.text, f.kind);
      if (category === "damage" || category === "heal" || category === "crit") continue;
      this.live.push({
        id: f.id,
        text: f.text,
        category,
        until: simTime + (category === "alarm" ? 2.2 : 1.5),
      });
      if (this.live.length > 8) this.live.shift();
    }
    this.live = this.live.filter((c) => c.until > simTime);
    if (this.seen.size > 400) this.seen = new Set([...this.seen].slice(-200));
  }

  /** Newest first, at most two, alarms before ordinary callouts. */
  current(): Callout[] {
    const alarm = this.live.filter((c) => c.category === "alarm");
    const rest = this.live.filter((c) => c.category !== "alarm");
    const pick = [...alarm.slice(-1), ...rest.slice(-2)];
    return pick.slice(-2).reverse();
  }
}
