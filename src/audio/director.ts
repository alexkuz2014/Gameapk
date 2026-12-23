/**
 * The night director: reads the simulation and decides what the player hears.
 *
 * It never writes to the sim and never needs it to change. Everything it knows
 * comes from public state — wave counters, Altar HP, the damage float log, tower
 * flash timers, cooldowns and enemy death state. That keeps `src/sim` untouched
 * and the determinism digest identical with audio on or off.
 *
 * Per-frame cost is one bounded scan of enemies, towers and floats, and it
 * allocates nothing: the "already announced" bitset and the tower fire table are
 * created when a night is attached, not per tick.
 */
import type { PlayOpts, SoundId } from "./types";

export interface NightSink {
  beginFrame(): void;
  play(id: SoundId, opts?: PlayOpts): void;
  setNightPressure(frac: number): void;
  setDawn(on: boolean): void;
}

/** The slice of `NightSim` audio reads. Structural, so the sim stays free of audio. */
export interface NightView {
  phase: string;
  outcome: string | null;
  time: number;
  altarHp: number;
  altarMaxHp: number;
  lanterns: number;
  waveIndex: number;
  wavesCleared: number;
  flareCd: number;
  antitoxinCd: number;
  enemies: readonly EnemyView[];
  towers: readonly TowerView[];
  floats: readonly FloatView[];
}

export interface EnemyView {
  id: number;
  defId: string;
  boss: boolean;
  state: string;
  deathT: number;
  hp: number;
  splitDone: boolean;
  stunUntil: number;
}

export interface TowerView {
  id: string;
  defId: string;
  level: number;
  flash: number;
}

export interface FloatView {
  id: number;
  kind: string;
}

const SEEN_BITS = 4096;
const SEEN_DEATH = 1;
const SEEN_SPLIT = 2;

const DAMAGE_TOWER = "damage";
const SLOW_TOWER = "slow";

export class NightAudio {
  private readonly seen = new Uint8Array(SEEN_BITS);
  private readonly fire: Record<string, number> = {};
  private sim: NightView | null = null;
  private lastLanterns = 0;
  private lastWave = -1;
  private lastCleared = 0;
  private lastPhase = "";
  private heardOutcome = "";
  private lastAltarHp = 0;
  private lastFloat = -1;
  private lastFlare = 0;
  private lastAntitoxin = 0;
  private lastBoss = -1;
  private lastStunned = 0;
  private announced = false;
  private quiet = false;

  constructor(
    private readonly sink: NightSink,
    private readonly kindOf: (defId: string) => string = () => DAMAGE_TOWER,
  ) {}

  /** Silence the night layer (menu, back room) without losing bus settings. */
  setQuiet(quiet: boolean): void {
    this.quiet = quiet;
    if (quiet) this.sink.setDawn(false);
  }

  attach(sim: NightView): void {
    this.sim = sim;
    this.seen.fill(0);
    for (const key of Object.keys(this.fire)) delete this.fire[key];
    this.lastLanterns = sim.lanterns;
    this.lastAltarHp = sim.altarHp;
    this.lastWave = -1;
    this.lastCleared = 0;
    this.lastPhase = "";
    this.heardOutcome = "";
    this.lastFloat = -1;
    this.lastFlare = sim.flareCd;
    this.lastAntitoxin = sim.antitoxinCd;
    this.lastBoss = -1;
    this.lastStunned = 0;
    this.announced = false;
    this.sink.setNightPressure(1);
    this.sink.setDawn(false);
  }

  /** Call once per frame, after the sim has stepped (or not). */
  sample(sim: NightView): void {
    if (sim !== this.sim) this.attach(sim);
    this.sink.beginFrame();
    this.sink.setNightPressure(sim.altarMaxHp > 0 ? sim.altarHp / sim.altarMaxHp : 0);
    if (this.quiet) return;

    this.readAltar(sim);
    this.readWaves(sim);
    this.readPowers(sim);
    this.readTowers(sim);
    this.readEnemies(sim);
    this.readFloats(sim);
    this.readOutcome(sim);
  }

  private readAltar(sim: NightView): void {
    if (sim.altarHp < this.lastAltarHp - 0.001) this.sink.play("altar_hit");
    this.lastAltarHp = sim.altarHp;
    if (sim.lanterns < this.lastLanterns) this.sink.play("lantern");
    this.lastLanterns = sim.lanterns;
  }

  private readWaves(sim: NightView): void {
    if (sim.phase === "wave" && sim.waveIndex !== this.lastWave) {
      this.lastWave = sim.waveIndex;
      this.sink.play("wave_start");
    }
    if (sim.wavesCleared > this.lastCleared) {
      this.lastCleared = sim.wavesCleared;
      if (sim.phase !== "won" && sim.phase !== "lost") this.sink.play("wave_clear");
    }
  }

  private readPowers(sim: NightView): void {
    if (sim.flareCd > this.lastFlare + 0.25) this.sink.play("flare");
    if (sim.antitoxinCd > this.lastAntitoxin + 0.25) this.sink.play("antitoxin");
    this.lastFlare = sim.flareCd;
    this.lastAntitoxin = sim.antitoxinCd;
  }

  private readTowers(sim: NightView): void {
    for (const t of sim.towers) {
      const packed = this.fire[t.id] ?? 0;
      const level = packed >> 1;
      const wasFiring = (packed & 1) === 1;
      const firing = t.flash > 0;
      const kind = this.kindOf(t.defId);
      if (firing && !wasFiring) {
        if (kind === DAMAGE_TOWER) this.sink.play("tower_shot", { tier: t.level === 2 ? 2 : 1 });
        else if (kind === SLOW_TOWER && t.level === 2) this.sink.play("bell");
      }
      if (level > 0 && t.level > level) this.sink.play("tower_up");
      this.fire[t.id] = (t.level << 1) | (firing ? 1 : 0);
    }
  }

  private readEnemies(sim: NightView): void {
    let stunned = 0;
    let bossAlive = -1;
    for (const e of sim.enemies) {
      if (e.state !== "die" && e.stunUntil > sim.time) stunned++;
      if (e.boss && e.state !== "die" && e.id > bossAlive) bossAlive = e.id;
      const slot = e.id & (SEEN_BITS - 1);
      const bits = this.seen[slot];
      if (e.state === "die" && !(bits & SEEN_DEATH)) {
        this.seen[slot] = bits | SEEN_DEATH;
        if (e.boss) this.sink.play("boss_die");
        else if (e.defId === "rat") this.sink.play("rat_die");
        else this.sink.play("enemy_die");
      }
      if (e.splitDone && !(bits & SEEN_SPLIT)) {
        this.seen[slot] = (this.seen[slot] | SEEN_SPLIT) & 0xff;
        this.sink.play("boss_split");
      }
    }
    if (bossAlive > this.lastBoss) {
      this.lastBoss = bossAlive;
      this.sink.play("boss_roar");
    }
    if (stunned > this.lastStunned + 1) this.sink.play("bell");
    this.lastStunned = stunned;
  }

  private readFloats(sim: NightView): void {
    for (const f of sim.floats) {
      if (f.id <= this.lastFloat) continue;
      if (f.kind === "hit") this.sink.play("enemy_hit");
      else if (f.kind === "burn") this.sink.play("enemy_hit", { gain: 0.6 });
    }
    const newest = sim.floats.length ? sim.floats[sim.floats.length - 1].id : this.lastFloat;
    if (newest > this.lastFloat) this.lastFloat = newest;
  }

  private readOutcome(sim: NightView): void {
    const phase = sim.phase;
    if (!this.announced && (phase === "won" || phase === "lost")) {
      this.announced = true;
      const outcome = sim.outcome ?? phase;
      this.heardOutcome = outcome;
      const cleared = phase === "won" && outcome === "clear";
      this.sink.play(cleared ? "night_won" : "night_lost");
      this.sink.setDawn(cleared);
    }
    if (phase !== this.lastPhase) {
      if (phase === "planning" || phase === "intermission" || phase === "wave") this.sink.setDawn(false);
      this.lastPhase = phase;
    }
  }

  /** Deterministic digest of the night events heard so far (test hook, no timers). */
  get seenCount(): number {
    let n = 0;
    for (let i = 0; i < SEEN_BITS; i++) if (this.seen[i]) n++;
    return n;
  }

  get outcomeSeen(): string {
    return this.heardOutcome;
  }
}
