import {
  BOSS_BODIES,
  BOSS_BY_ID,
  ENEMY_BY_ID,
  LANTERN_BY_KILL,
  POWERS,
  TOWERS,
  nightData,
} from "../content";
import { TUNING } from "../content/tuning";
import type { FactionId } from "../content/types";
import type { BossKit, HeroSkill, NightData } from "../content/schema";
import { ALTAR, HERO_ANCHORS, LANE_LENGTH, TOWER_SLOTS, lanePoint, type Vec2 } from "./lane";
import { Rng, hashString } from "./rng";
import { resolveDamage } from "./combat";
import { planNight, splitMechanic, type WavePlan } from "./director";
import { ORDERS, runHeroSkills, type SkillWorld, type Stance } from "./heroes";

export type NightPhase = "planning" | "wave" | "intermission" | "won" | "lost";
export type NightOutcome = "clear" | "held" | "rout";
export type { Stance };

interface BossBody {
  def: number;
  speed: number;
  radius: number;
  faction: string;
  armour: number;
}

/** A boss's body block now ships in enemies.json (emitted by tools/gen-balance.mjs). */
function bossBodyOf(kit: BossKit | undefined): BossBody | undefined {
  const body = (kit as unknown as { body?: BossBody } | undefined)?.body;
  return body ?? (kit ? BOSS_BODIES[kit.id] : undefined);
}

/** The kit's `mechanic` block, typed field by field as the data names it. */
interface MechanicFields {
  id?: string;
  healOnAltar?: number;
  armor?: number;
  breakAt?: number;
  regenMs?: number;
  breakpoints?: number[];
  telegraphed?: { circles?: number; warnMs?: number; damageShareMaxHp?: number };
  intervalMs?: number;
  damageShare?: number;
  windupMs?: number;
  bodies?: number;
  reviveWindowMs?: number;
  statShare?: number;
  towerDamageReduction?: number;
}

function mechanicOf(kit: BossKit | undefined): MechanicFields | null {
  return (kit?.mechanic as MechanicFields | undefined) ?? null;
}

/**
 * Engine-side knobs for the enemy behaviour tags. A template owns its own numbers
 * (armour, aura radius, cleave targets, shield share, puddle dps, range); this is
 * the handful it does not carry yet, kept next to the code that reads it the way
 * TUNING keeps the tower and power numbers. A template that grows a matching
 * field wins over the constant.
 */
const BEHAVIOUR = {
  surgeEvery: 5,
  surgeSeconds: 1.2,
  surgeMul: 1.9,
  /** A ranged unit backs off when a hero is this close, so it keeps shooting. */
  kiteDistance: 2.2,
  kiteBack: 1.6,
  reviveSeconds: 6,
  fireStackSeconds: 1,
  shatterSeconds: 6,
} as const;

export interface SquadMember {
  id: string;
  defId: string;
  name: string;
  faction: FactionId;
  role: string;
  level: number;
  stars: number;
  hp: number;
  atk: number;
  def: number;
  range: number;
  interval: number;
  skillMul: number;
  skills: HeroSkill[];
}

export interface NightSetup {
  night: number;
  seed: number;
  squad: SquadMember[];
  altarMaxHp: number;
  startLanterns: number;
  watchtowerLevel: number;
  infirmaryLevel: number;
  /** Watchtower + Scriptorium damage multiplier for towers, e.g. 0.12 for +12%. */
  towerBonus: number;
}

/** Seconds between altar strikes from one besieging enemy — see `updateEnemies`. */
export const SIEGE_INTERVAL = 1.2;

/** How much leak damage a night's waves put on an altar of this size. */
export interface LeakPressure {
  night: number;
  altarMaxHp: number;
  /**
   * Position of the wave that puts the most attack on the altar, in `nightData().waves`
   * — 0-based, so the wave a player reads is `worstWave + 1` (also `worstWaveNumber`).
   */
  worstWave: number;
  /** The same wave as the briefing numbers it: 1-based. */
  worstWaveNumber: number;
  /** That wave's total attack: the altar damage of one tick if all of it leaked. */
  worstWaveAtk: number;
  /** Enemies in that wave. */
  worstWaveEnemies: number;
  /** Seconds one average enemy of that wave stands on the altar before it falls, alone. */
  secondsOneLeak: number;
  /** Altar damage one leaked enemy does before the squad kills it. */
  damagePerLeak: number;
  /** Enemies of that wave the altar survives, each shot dead at the squad's own rate. */
  leaksAbsorbed: number;
  /** Altar damage the worst wave does if every enemy in it leaked. */
  worstWaveDamage: number;
  /** `altarMaxHp / worstWaveDamage`; below 1 a fully leaked wave ends the night. */
  margin: number;
  verdict: "roomy" | "tight" | "fatal";
}

/**
 * Read-only leak estimate for the briefing. Same data the night runs: the wave table,
 * the siege cadence below, the altar and squad this setup fields.
 *
 * A routed night means throughput fell short. A held night is the other failure — the
 * wave reached the altar and out-damaged it — and a squad can clear on rate yet still
 * lose that way. Leaks are costed at the squad's own kill speed with no towers counted,
 * so the estimate errs toward too many leaks, never too few.
 */
export function leakPressure(setup: NightSetup): LeakPressure {
  const data = nightData(setup.night);
  const altarMaxHp = Math.max(0, setup.altarMaxHp);
  let squadDps = 0;
  for (const h of setup.squad) squadDps += (h.atk * h.skillMul) / Math.max(0.01, h.interval);

  let worst = { position: -1, atk: 0, count: 0, damage: 0, atkPerEnemy: 0 };
  for (const [position, wave] of data.waves.entries()) {
    let atk = 0;
    let count = 0;
    let damage = 0;
    for (const unit of wave.units) {
      atk += unit.atkEach * unit.count;
      count += unit.count;
      // one leaked enemy: siege ticks per second, for as long as the squad needs to kill it
      const ttk = squadDps > 0 ? unit.hpEach / squadDps : Infinity;
      damage += (unit.atkEach / SIEGE_INTERVAL) * ttk * unit.count;
    }
    if (atk > worst.atk) {
      worst = { position, atk, count, damage, atkPerEnemy: count > 0 ? atk / count : 0 };
    }
  }

  const perEnemyDps = worst.atkPerEnemy / SIEGE_INTERVAL;
  const damagePerLeak = worst.count > 0 ? worst.damage / worst.count : 0;
  const margin = worst.damage > 0 ? altarMaxHp / worst.damage : Number.POSITIVE_INFINITY;
  const leaksAbsorbed = damagePerLeak > 0 ? Math.floor(altarMaxHp / damagePerLeak) : 0;
  const verdict =
    leaksAbsorbed >= worst.count ? "roomy" : leaksAbsorbed >= 1 ? "tight" : "fatal";
  return {
    night: setup.night,
    altarMaxHp,
    worstWave: worst.position,
    worstWaveNumber: worst.position + 1,
    worstWaveAtk: Math.round(worst.atk),
    worstWaveEnemies: worst.count,
    secondsOneLeak: perEnemyDps > 0 ? Math.round(altarMaxHp / perEnemyDps) : Number.POSITIVE_INFINITY,
    damagePerLeak: Math.round(damagePerLeak),
    leaksAbsorbed,
    worstWaveDamage: Math.round(worst.damage),
    margin: Math.round(margin * 100) / 100,
    verdict,
  };
}

export interface SimHero extends SquadMember {
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  homeX: number;
  homeY: number;
  maxHp: number;
  shield: number;
  shieldUntil: number;
  attackCd: number;
  skillCds: number[];
  dead: boolean;
  hitFlash: number;
  stance: Stance;
  /** Brace / Plague Ward: share of incoming damage removed until `drUntil`. */
  drAmount: number;
  drUntil: number;
  /** Veil: nothing lands on this hero until `invulnUntil`. */
  invulnUntil: number;
  /** Sync: extra crit chance until `critUntil`. */
  critBonus: number;
  critUntil: number;
  /** Rally: extra damage share until `atkBuffUntil`. */
  atkBuffAmount: number;
  atkBuffUntil: number;
  /** Taunt: enemies within 5.5 m come for this hero until `tauntUntil`. */
  tauntUntil: number;
}

export interface SimEnemy {
  id: number;
  defId: string;
  name: string;
  boss: boolean;
  faction: FactionId;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  armor: number;
  speed: number;
  radius: number;
  behaviour: string;
  s: number;
  laneOffset: number;
  x: number;
  y: number;
  state: "advance" | "engage" | "siege" | "stagger" | "die";
  targetId: string | null;
  attackCd: number;
  slowMul: number;
  stunUntil: number;
  burnUntil: number;
  burnDps: number;
  poisonUntil: number;
  poisonDps: number;
  auraBonus: number;
  lantern: number;
  threat: number;
  ignoresBarricade: boolean;
  spawnGrace: number;
  splitDone: boolean;
  splitAt: number | null;
  splitCount: number;
  hitFlash: number;
  deathT: number;
  shield: number;
  damageTaken: number;

  /** Fever: the enemy hits for `1 - weakAmount` of its ATK until `weakUntil`. */
  weakAmount: number;
  weakUntil: number;
  /** Runner surge: a burst of speed telegraphed by a float. */
  surgeUntil: number;
  surgeNextAt: number;
  /** Healer tag: mends allies within `healRadius` for `healPerSec` (data-awaiting). */
  healRadius: number;
  healPerSec: number;
  /** Set on the rats a boss splits into: reaching the Altar feeds the boss. */
  titheTo: number | null;

  /** Boss kit state. `bossId` is null for everything that is not a boss body. */
  bossId: string | null;
  /** Index into the kit's phases that the boss has crossed. */
  bossPhase: number;
  /** Next mechanic beat (seconds since the night began). */
  bossNextAt: number;
  /** Telegraph window: `bossWarnKind` resolves at `bossWarnUntil`. */
  bossWarnKind: string | null;
  bossWarnUntil: number;
  /** Warden: fire stacks on the plates and when the shatter ends. */
  fireStacks: number;
  fireStackAt: number;
  shatterUntil: number;
  /** Bride: telegraphed bloom circles on the ground. */
  bloom: { x: number; y: number; r: number }[];
  /** Choir: the pool every body draws from, and this body's own down timer. */
  pool: { hp: number; maxHp: number; bodies: number; lastHitAt: number } | null;
  /** Which of the pool's bodies this is (0 = the one the kit names). */
  bodyIndex: number;
  downUntil: number;
  /** Bride's last phase: swings faster (the wail). */
  enraged: boolean;
  /** Shadow: share of tower damage this body shrugs off. */
  towerResist: number;
  /** Rat King: share of its own max HP a split rat pays back at the Altar. */
  tithe: number;
}

export interface SimTower {
  id: string;
  defId: string;
  level: 1 | 2;
  slotId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  cd: number;
  targetId: number | null;
  flash: number;
  /** Bulwark: share of incoming damage the barricade shrugs off until `drUntil`. */
  drAmount: number;
  drUntil: number;
}

export interface Patch {
  id: number;
  x: number;
  y: number;
  r: number;
  until: number;
  dps: number;
  hostile: boolean;
  /**
   * A zero-dps patch: a ring, a burst, a telegraph. The renderer draws it and
   * the sim never ticks it for damage.
   */
  visual?: boolean;
}

export interface FloatText {
  id: number;
  x: number;
  y: number;
  text: string;
  kind: "hit" | "burn" | "heal" | "loot";
  t: number;
}

export interface NightResult {
  outcome: NightOutcome;
  night: number;
  kills: number;
  bossKilled: boolean;
  lanternsLeft: number;
  wavesCleared: number;
  wavesTotal: number;
  altarHp: number;
  altarMaxHp: number;
  seconds: number;
  enemiesAlive: number;
}

export class NightSim {
  readonly setup: NightSetup;
  readonly data: NightData;
  readonly waves: WavePlan[];
  readonly rng: Rng;

  phase: NightPhase = "planning";
  time = 0;
  waveIndex = -1;
  nextWaveAt = 0;

  enemies: SimEnemy[] = [];
  heroes: SimHero[] = [];
  towers: SimTower[] = [];
  patches: Patch[] = [];
  floats: FloatText[] = [];

  altarHp: number;
  readonly altarMaxHp: number;
  lanterns: number;
  kills = 0;
  bossKilled = false;
  outcome: NightOutcome | null = null;

  flareCd = 0;
  antitoxinCd = 0;
  orderCd = 0;
  stance: Stance = "hold";

  /** Enemy id the Focus order announced last, so the mark is called out once. */
  private focusMark: number | null = null;
  private spawnQueue: { spawn: { enemy: string; hp: number; atk: number; boss: boolean }; at: number }[] = [];
  private clearedWaves = 0;
  private enemyId = 0;
  private floatId = 0;
  private patchId = 0;

  constructor(setup: NightSetup) {
    this.setup = setup;
    this.data = nightData(setup.night);
    this.rng = new Rng(setup.seed);
    this.waves = planNight(setup.night, setup.seed);
    this.altarMaxHp = setup.altarMaxHp;
    this.altarHp = setup.altarMaxHp;
    this.lanterns = setup.startLanterns;
    this.heroes = this.buildSquad(setup.squad);
    this.nextWaveAt = TUNING.firstWaveDelay;
  }

  private buildSquad(squad: SquadMember[]): SimHero[] {
    const tanks = squad.filter((h) => h.role === "tank");
    const others = squad.filter((h) => h.role !== "tank");
    const center = HERO_ANCHORS.find((a) => a.x === 0) ?? HERO_ANCHORS[2];
    const sides = HERO_ANCHORS.filter((a) => a !== center);
    const order = [...tanks, ...others];
    const infirmaryMul = 1 + 0.05 * this.setup.infirmaryLevel;
    return order.map((m, idx) => {
      const anchor = m.role === "tank" ? center : sides[Math.min(idx, sides.length - 1)];
      const maxHp = Math.round(m.hp * infirmaryMul);
      return {
        ...m,
        maxHp,
        hp: maxHp,
        shield: 0,
        shieldUntil: 0,
        anchorX: anchor.x,
        anchorY: anchor.y,
        x: anchor.x,
        y: anchor.y,
        homeX: anchor.x,
        homeY: anchor.y,
        attackCd: 0,
        skillCds: m.skills.map(() => 2.5),
        dead: false,
        hitFlash: 0,
        stance: "hold",
        drAmount: 0,
        drUntil: 0,
        invulnUntil: 0,
        critBonus: 0,
        critUntil: 0,
        atkBuffAmount: 0,
        atkBuffUntil: 0,
        tauntUntil: 0,
      };
    });
  }

  // ---------------------------------------------------------------- commands

  placeTower(slotId: string, defId: string): boolean {
    const def = TOWERS[defId];
    const slot = TOWER_SLOTS.find((s) => s.id === slotId);
    if (!def || !slot) return false;
    if (this.towers.some((t) => t.slotId === slotId)) return false;
    if (this.lanterns < def.cost) return false;
    this.lanterns -= def.cost;
    this.towers.push({
      id: `t${this.towers.length}-${slotId}`,
      defId,
      level: 1,
      slotId,
      x: slot.x,
      y: slot.y,
      hp: def.blockHp ?? 0,
      maxHp: def.blockHp ?? 0,
      cd: 0,
      targetId: null,
      flash: 0,
      drAmount: 0,
      drUntil: 0,
    });
    this.pushFloat(slot.x, slot.y, `-${def.cost}`, "loot");
    return true;
  }

  upgradeTower(towerId: string): boolean {
    const t = this.towers.find((x) => x.id === towerId);
    if (!t || t.level >= 2) return false;
    const def = TOWERS[t.defId];
    const cost = def.costL2 - def.cost;
    if (this.lanterns < cost) return false;
    this.lanterns -= cost;
    t.level = 2;
    if (def.blockHpL2) {
      t.maxHp = def.blockHpL2;
      t.hp = def.blockHpL2;
    }
    this.pushFloat(t.x, t.y, "LEVEL 2", "loot");
    return true;
  }

  castFlare(at: Vec2): boolean {
    if (this.flareCd > 0) return false;
    const p = POWERS.flare;
    this.flareCd = p.cooldown;
    this.patches.push({
      id: this.patchId++,
      x: at.x,
      y: at.y,
      r: p.radius ?? TUNING.flareRadius,
      until: this.time + TUNING.flareBurnSeconds,
      dps: TUNING.flareBurnDps,
      hostile: false,
    });
    return true;
  }

  castAntitoxin(): boolean {
    if (this.antitoxinCd > 0) return false;
    this.antitoxinCd = POWERS.antitoxin.cooldown;
    for (const h of this.heroes) {
      if (h.dead) continue;
      const heal = Math.round(h.maxHp * TUNING.antitoxinHeal);
      h.hp = Math.min(h.maxHp, h.hp + heal);
      this.pushFloat(h.x, h.y - 0.6, `+${heal}`, "heal");
    }
    for (const e of this.enemies) {
      e.poisonDps = 0;
      e.poisonUntil = 0;
    }
    this.patches = this.patches.filter((p) => !p.hostile);
    return true;
  }

  setOrder(stance: Stance): boolean {
    if (this.orderCd > 0 || this.stance === stance) return false;
    const order = ORDERS[stance];
    this.stance = stance;
    this.orderCd = TUNING.orderCooldown;
    for (const h of this.heroes) {
      h.stance = stance;
      h.homeX = h.anchorX;
      h.homeY = order.advance > 0 ? Math.max(2.4, h.anchorY - order.advance) : h.anchorY;
    }
    this.pushFloat(ALTAR.x, ALTAR.y - 3, `${order.label.toUpperCase()}!`, "loot");
    return true;
  }

  /** Call the next wave early for extra lanterns. */
  callNextWave(): boolean {
    if (this.phase !== "intermission" && this.phase !== "planning") return false;
    if (this.waveIndex >= this.waves.length - 1) return false;
    this.lanterns += TUNING.callEarlyBonus;
    this.pushFloat(0, 6, `+${TUNING.callEarlyBonus} early`, "loot");
    this.startNextWave();
    return true;
  }

  // ------------------------------------------------------------------ update

  update(dt: number): void {
    if (this.phase === "won" || this.phase === "lost") return;
    this.time += dt;

    this.flareCd = Math.max(0, this.flareCd - dt);
    this.antitoxinCd = Math.max(0, this.antitoxinCd - dt);
    this.orderCd = Math.max(0, this.orderCd - dt);

    if (this.phase === "planning" || this.phase === "intermission") {
      if (this.time >= this.nextWaveAt) this.startNextWave();
      else this.updateHeroes(dt);
    }

    if (this.phase === "wave") {
      this.spawnDue();
      this.updateAuras();
      this.updateEnemies(dt);
      this.updateHeroes(dt);
      this.updateTowers(dt);
      this.updatePatches(dt);
      this.reap();
      this.checkWaveState();
    }

    this.updateFloats(dt);
    this.checkOutcome();
    if (this.time > TUNING.nightMaxSeconds) this.finish(this.altarHp > 0 ? "clear" : "held");
  }

  private startNextWave(): void {
    this.waveIndex++;
    const wave = this.waves[this.waveIndex];
    if (!wave) return;
    this.phase = "wave";
    this.spawnQueue = wave.spawns.map((s) => ({ spawn: s, at: this.time + s.at }));
  }

  private spawnDue(): void {
    while (this.spawnQueue.length && this.spawnQueue[0].at <= this.time) {
      const entry = this.spawnQueue.shift()!;
      this.spawnEnemy(entry.spawn);
    }
  }

  spawnEnemy(
    spawn: { enemy: string; hp: number; atk: number; boss: boolean },
    opts: { titheTo?: number; bodies?: number } = {},
  ): SimEnemy | null {
    const tpl = ENEMY_BY_ID[spawn.enemy];
    const kit = BOSS_BY_ID[spawn.enemy];
    const body = bossBodyOf(kit);
    // Bosses are kits, not enemy templates: their body block now ships in
    // enemies.json, with the legacy BOSS_BODIES table as the fallback.
    if (!tpl && !kit) return null;
    const boss = spawn.boss || !!kit;
    const mechanic = mechanicOf(kit);
    const split = boss ? splitMechanic(spawn.enemy) : null;
    const baseDef = tpl?.def ?? body?.def ?? 40;
    // The Doctor's Shadow wears the squad's faces: its guard is the squad's own.
    const def =
      mechanic?.id === "mirror" && this.heroes.length
        ? Math.round((this.heroes.reduce((a, h) => a + h.def, 0) / this.heroes.length) * Number(mechanic.statShare ?? 1))
        : baseDef;
    const speed = tpl?.speed ?? body?.speed ?? 1.5;
    const radius = tpl?.radius ?? body?.radius ?? 1.0;
    const faction = (tpl?.faction ?? body?.faction ?? "blight") as FactionId;
    const armour = tpl?.armor ?? body?.armour ?? 0;
    const behaviour: string = tpl?.behaviour ?? "advance";
    const heals = (tpl as unknown as { heals?: { radius: number; hpPerSec: number } } | undefined)?.heals;
    const bodies = Math.max(1, Math.round(opts.bodies ?? mechanic?.bodies ?? 1));
    const pool = bodies > 1 ? { hp: spawn.hp, maxHp: spawn.hp, bodies, lastHitAt: 0 } : null;
    // The Choir arrives abreast, so three bodies read as three on a 360 px board.
    const spreadOf = (index: number): number => (index % 2 === 0 ? 1 : -1) * (0.8 + 0.9 * Math.floor(index / 2));

    const make = (index: number): SimEnemy => ({
      id: this.enemyId++,
      defId: spawn.enemy,
      name: kit?.name ?? tpl?.name ?? spawn.enemy,
      boss: boss && index === 0,
      faction,
      hp: pool ? pool.hp / bodies : spawn.hp,
      maxHp: pool ? pool.maxHp / bodies : spawn.hp,
      atk: spawn.atk,
      def,
      armor: armour,
      speed,
      radius,
      behaviour,
      // Bodies trail in behind the one the kit names, spaced so three read as three.
      s: pool ? index * 0.9 : 0,
      laneOffset: pool ? spreadOf(index) : this.rng.range(-0.8, 0.8),
      x: 0,
      y: 0,
      state: "advance",
      targetId: null,
      attackCd: 0.4,
      slowMul: 1,
      stunUntil: 0,
      burnUntil: 0,
      burnDps: 0,
      poisonUntil: 0,
      poisonDps: 0,
      auraBonus: 0,
      lantern: LANTERN_BY_KILL[spawn.enemy] ?? TUNING.lanternPerKillDefault,
      threat: tpl?.threat ?? 18,
      ignoresBarricade: behaviour === "runner" || behaviour === "flier",
      spawnGrace: 0.6,
      splitDone: false,
      splitAt: split?.splitAt ?? null,
      splitCount: split?.count ?? 0,
      hitFlash: 0,
      deathT: 0,
      shield: tpl?.shield ? Math.round((spawn.hp / bodies) * tpl.shield.hp) : 0,
      damageTaken: 0,
      weakAmount: 0,
      weakUntil: 0,
      surgeUntil: 0,
      surgeNextAt: BEHAVIOUR.surgeEvery,
      healRadius: heals?.radius ?? 0,
      healPerSec: heals?.hpPerSec ?? 0,
      titheTo: opts.titheTo ?? null,
      bossId: kit ? kit.id : null,
      bossPhase: 0,
      bossNextAt: 0,
      bossWarnKind: null,
      bossWarnUntil: 0,
      fireStacks: 0,
      fireStackAt: 0,
      shatterUntil: 0,
      bloom: [],
      pool,
      bodyIndex: index,
      downUntil: 0,
      enraged: false,
      towerResist: mechanic?.id === "mirror" ? Number(mechanic.towerDamageReduction ?? 0) : 0,
      tithe: mechanic?.id === "split" ? Number(mechanic.healOnAltar ?? 0) : 0,
    });

    let first: SimEnemy | null = null;
    for (let i = 0; i < bodies; i++) {
      const e = make(i);
      this.placeEnemy(e);
      this.enemies.push(e);
      if (i === 0) first = e;
    }
    if (first && kit) this.pushFloat(first.x, first.y - 2, kit.name.toUpperCase(), "loot");
    return first;
  }

  private enemyLevel(): number {
    return Math.max(1, Math.round(1 + this.setup.night * 1.5));
  }

  private updateAuras(): void {
    for (const e of this.enemies) e.auraBonus = 0;
    for (const src of this.enemies) {
      const tpl = ENEMY_BY_ID[src.defId];
      if (tpl?.behaviour !== "aura" || !tpl.aura || src.state === "die") continue;
      for (const e of this.enemies) {
        if (e === src || e.state === "die") continue;
        if (Math.hypot(e.x - src.x, e.y - src.y) <= tpl.aura.radius) e.auraBonus = Math.max(e.auraBonus, tpl.aura.enemyAtkBonus);
      }
    }
  }

  private updateEnemies(dt: number): void {
    const now = this.time;
    for (const e of this.enemies) {
      if (e.state === "die") {
        e.deathT += dt;
        continue;
      }
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.spawnGrace = Math.max(0, e.spawnGrace - dt);

      if (e.burnUntil > now) this.damageEnemy(e, e.burnDps * dt, "burn");
      if (e.poisonUntil > now) this.damageEnemy(e, e.poisonDps * dt, "burn");
      if (e.hp <= 0) continue;

      this.bossTick(e, dt);
      if (e.hp <= 0) continue;
      if (e.healPerSec > 0) this.healAllies(e, dt);

      if (e.stunUntil > now) {
        e.state = "stagger";
        continue;
      }
      if (e.spawnGrace > 0) continue;

      e.slowMul = this.slowFactorAt(e.x, e.y);
      this.updateSurge(e);

      if (e.s >= LANE_LENGTH - 0.2) {
        e.state = "siege";
        e.attackCd -= dt;
        if (e.attackCd <= 0) {
          e.attackCd = SIEGE_INTERVAL;
          this.altarHp = Math.max(0, this.altarHp - e.atk);
          this.pushFloat(ALTAR.x + 0.6, ALTAR.y - 0.4, `-${Math.round(e.atk)}`, "hit");
          if (e.titheTo !== null) this.titheAltar(e);
        }
        this.placeEnemy(e);
        continue;
      }

      const barricade = e.ignoresBarricade ? undefined : this.barricadeAt(e);
      if (barricade) {
        e.state = "engage";
        e.attackCd -= dt;
        if (e.attackCd <= 0) {
          e.attackCd = this.strikeInterval(e);
          const braced = barricade.drUntil > this.time ? 1 - barricade.drAmount : 1;
          barricade.hp -= e.atk * braced;
          barricade.flash = 0.25;
          const def = TOWERS[barricade.defId];
          if (def.thorns) this.damageEnemy(e, def.thorns, "hit");
          if (barricade.hp <= 0) this.towers = this.towers.filter((t) => t !== barricade);
        }
        this.placeEnemy(e);
        continue;
      }

      // A spitter that gets charged backpedals to keep its range instead of
      // standing in the melee: shoot, or step back, never both.
      const tpl = ENEMY_BY_ID[e.defId];
      if (tpl?.behaviour === "ranged" && this.nearestHero(e, BEHAVIOUR.kiteDistance)) {
        e.state = "advance";
        e.s = Math.max(0, e.s - BEHAVIOUR.kiteBack * dt);
        this.placeEnemy(e);
        continue;
      }

      const hero = this.blockingHero(e);
      if (hero) {
        e.state = "engage";
        e.targetId = hero.id;
        e.attackCd -= dt;
        if (e.attackCd <= 0) {
          e.attackCd = this.strikeInterval(e);
          this.enemyStrike(e, hero);
          const tpl = ENEMY_BY_ID[e.defId];
          if (tpl?.cleaveTargets && tpl.cleaveTargets > 1) {
            let extra = tpl.cleaveTargets - 1;
            for (const other of this.heroes) {
              if (extra <= 0) break;
              if (other === hero || other.dead) continue;
              if (Math.hypot(other.x - hero.x, other.y - hero.y) <= 2.2) {
                this.enemyStrike(e, other);
                extra--;
              }
            }
          }
        }
        continue;
      }

      if (tpl?.behaviour === "ranged" && tpl.range) {
        const target = this.nearestOf(e, this.towers.map((t) => ({ x: t.x, y: t.y, id: t.id })), tpl.range);
        const heroTarget = this.nearestHero(e, tpl.range);
        if (target || heroTarget) {
          e.state = "engage";
          e.attackCd -= dt;
          if (e.attackCd <= 0) {
            e.attackCd = 1.4;
            if (heroTarget) this.enemyStrike(e, heroTarget);
            else if (target) {
              const tower = this.towers.find((t) => t.id === target.id);
              if (tower) {
                tower.hp -= e.atk;
                tower.flash = 0.25;
                if (tower.hp <= 0) this.towers = this.towers.filter((t) => t !== tower);
              }
            }
          }
          this.placeEnemy(e);
          continue;
        }
      }

      e.state = "advance";
      e.targetId = null;
      const surge = e.surgeUntil > now ? BEHAVIOUR.surgeMul : 1;
      e.s += e.speed * e.slowMul * surge * dt;
      this.placeEnemy(e);
    }
  }

  /** A boss that reached its last phase swings faster; everyone else keeps cadence. */
  private strikeInterval(e: SimEnemy): number {
    return e.bossWarnKind === "wail" ? 0.8 : 1.1;
  }

  private enemyStrike(e: SimEnemy, hero: SimHero): void {
    if (hero.invulnUntil > this.time) {
      this.pushFloat(hero.x + 0.3, hero.y - 0.6, "VEIL", "heal");
      return;
    }
    const weak = e.weakUntil > this.time ? 1 - e.weakAmount : 1;
    const brace = hero.drUntil > this.time ? 1 - hero.drAmount : 1;
    const order = ORDERS[hero.stance].takenMul;
    const dmg = resolveDamage(
      { atk: e.atk * (1 + e.auraBonus) * weak, level: this.enemyLevel(), faction: e.faction },
      { def: hero.def, faction: hero.faction },
      this.rng,
    ) * brace * order;
    const absorbed = Math.min(hero.shield, dmg);
    hero.shield -= absorbed;
    hero.hp -= dmg - absorbed;
    hero.hitFlash = 0.2;
    this.pushFloat(hero.x + 0.3, hero.y - 0.5, `-${Math.round(dmg)}`, "hit");
    if (hero.hp <= 0) {
      hero.hp = 0;
      hero.dead = true;
    }
  }

  // ------------------------------------------------------- behaviour tags

  /** Runners surge: a fairly warned burst of speed every few seconds. */
  private updateSurge(e: SimEnemy): void {
    if (e.behaviour !== "runner") return;
    if (this.time < e.surgeNextAt) return;
    e.surgeNextAt = this.time + BEHAVIOUR.surgeEvery;
    e.surgeUntil = this.time + BEHAVIOUR.surgeSeconds;
    this.pushFloat(e.x, e.y - 0.9, "SURGE", "loot");
  }

  /** A healer template mends the worst-hit ally in reach; killing it matters. */
  private healAllies(e: SimEnemy, dt: number): void {
    let worst: SimEnemy | null = null;
    let worstFrac = 1;
    for (const other of this.enemies) {
      if (other === e || other.state === "die" || other.hp <= 0 || other.hp >= other.maxHp) continue;
      if (Math.hypot(other.x - e.x, other.y - e.y) > e.healRadius) continue;
      const frac = other.hp / other.maxHp;
      if (frac < worstFrac) {
        worstFrac = frac;
        worst = other;
      }
    }
    if (!worst || worst.pool) return;
    const before = worst.hp;
    worst.hp = Math.min(worst.maxHp, worst.hp + e.healPerSec * dt);
    const shown = Math.round(worst.hp - before);
    if (shown >= 1 && Math.floor(this.time * 2) !== Math.floor((this.time - dt) * 2)) {
      this.pushFloat(worst.x, worst.y - 0.9, `+${shown * 2}`, "heal");
    }
  }

  // --------------------------------------------------------------- boss kits

  /**
   * One readable idea per boss, driven by the kit's own numbers in enemies.json.
   * Every mechanic telegraphs before it hurts: a float and a ring on the board a
   * moment before the blow, so a loss is always the ward's fault and never a
   * surprise.
   */
  private bossTick(e: SimEnemy, dt: number): void {
    if (!e.bossId) return;
    const kit = BOSS_BY_ID[e.bossId];
    const mech = mechanicOf(kit);
    if (!kit || !mech) return;
    this.bossPhases(e, kit);
    switch (mech.id) {
      case "armor_fire":
        this.wardenArmour(e, mech);
        break;
      case "phase_shift":
        this.brideBloom(e, mech);
        break;
      case "front_row_cleave":
        this.butcherCleave(e, mech);
        break;
      case "shared_hp":
        this.choirBodies(e, mech);
        break;
      default:
        break;
    }
    void dt;
  }

  private bossPhases(e: SimEnemy, kit: BossKit): void {
    const frac = e.hp / e.maxHp;
    const phases = kit.phases ?? [];
    while (e.bossPhase + 1 < phases.length && frac <= phases[e.bossPhase + 1].at) {
      e.bossPhase++;
      if (phases[e.bossPhase].attacks.includes("wail") && !e.enraged) {
        e.enraged = true;
        this.pushFloat(e.x, e.y - 2.2, "THE WAIL", "loot");
      }
    }
  }

  // The Warden: fire stacks on the plates, three and they shatter.
  private wardenArmour(e: SimEnemy, mech: MechanicFields): void {
    const armour = Number(mech.armor ?? 0.4);
    if (e.shatterUntil > 0 && this.time >= e.shatterUntil) {
      e.shatterUntil = 0;
      e.armor = armour;
      this.pushFloat(e.x, e.y - 2, "IRON AGAIN", "loot");
    }
  }

  // The Bride: three telegraphed circles, then 40% of your max HP.
  private brideBloom(e: SimEnemy, mech: MechanicFields): void {
    const tea = mech.telegraphed ?? {};
    const share = Number(tea.damageShareMaxHp ?? 0.4);
    if (e.bossWarnKind === "corpse_bloom") {
      if (this.time < e.bossWarnUntil) return;
      e.bossWarnKind = null;
      for (const circle of e.bloom) {
        for (const h of this.heroes) {
          if (h.dead || h.invulnUntil > this.time) continue;
          if (Math.hypot(h.x - circle.x, h.y - circle.y) > circle.r) continue;
          const dmg = h.maxHp * share;
          h.hp -= dmg;
          h.hitFlash = 0.25;
          this.pushFloat(h.x, h.y - 0.6, `-${Math.round(dmg)}`, "hit");
          if (h.hp <= 0) {
            h.hp = 0;
            h.dead = true;
          }
        }
        this.addEffect(circle.x, circle.y, circle.r, 0.4, true);
      }
      e.bloom = [];
      return;
    }
    const breakpoints = mech.breakpoints ?? [];
    const next = breakpoints[e.bossPhase];
    if (next === undefined || e.hp / e.maxHp > next) return;
    const count = Math.max(1, Math.round(tea.circles ?? 3));
    const warn = Number(tea.warnMs ?? 1200) / 1000;
    e.bloom = [];
    const spread = this.heroes.length ? this.rng.int(this.heroes.length) : 0;
    for (let i = 0; i < count; i++) {
      // One circle per squad member in turn, so three warnings read as three.
      const base = this.heroes.length
        ? this.heroes[(spread + i) % this.heroes.length]
        : { x: ALTAR.x, y: ALTAR.y };
      const cx = base.x + this.rng.range(-1.4, 1.4);
      const cy = base.y + this.rng.range(-1.4, 1.4);
      const r = 2.2;
      e.bloom.push({ x: cx, y: cy, r });
      this.addEffect(cx, cy, r, warn, true);
      this.pushFloat(cx, cy - 0.3, "BLOOM", "hit");
    }
    e.bossWarnKind = "corpse_bloom";
    e.bossWarnUntil = this.time + warn;
    this.pushFloat(e.x, e.y - 2.2, "CORPSE BLOOM", "loot");
  }

  // The Butcher: a one-second windup, then the whole front row.
  private butcherCleave(e: SimEnemy, mech: MechanicFields): void {
    const interval = Number(mech.intervalMs ?? 8000) / 1000;
    const windup = Number(mech.windupMs ?? 1000) / 1000;
    const reach = 3.6;
    if (e.bossWarnKind === "cleaver") {
      if (this.time < e.bossWarnUntil) return;
      e.bossWarnKind = null;
      const share = Number(mech.damageShare ?? 0.45);
      for (const h of this.heroes) {
        if (h.dead || h.invulnUntil > this.time) continue;
        if (Math.hypot(h.x - e.x, h.y - e.y) > reach) continue;
        const dmg = h.maxHp * share;
        h.hp -= dmg;
        h.hitFlash = 0.25;
        this.pushFloat(h.x, h.y - 0.6, `-${Math.round(dmg)}`, "hit");
        if (h.hp <= 0) {
          h.hp = 0;
          h.dead = true;
        }
      }
      this.addEffect(e.x, e.y, reach, 0.4, true);
      return;
    }
    if (this.time < e.bossNextAt) return;
    e.bossNextAt = this.time + interval;
    e.bossWarnKind = "cleaver";
    e.bossWarnUntil = this.time + windup;
    this.pushFloat(e.x, e.y - 2.1, "CLEAVER", "burn");
    this.addEffect(e.x, e.y, reach, windup, true);
    // Shadow the heroes the sweep will catch, so the warning names them.
    for (const h of this.heroes) {
      if (h.dead) continue;
      if (Math.hypot(h.x - e.x, h.y - e.y) > reach) continue;
      this.addEffect(h.x, h.y, 0.8, windup, true);
    }
  }

  // The Choir: three bodies, one pool, and they rise if the ward stalls.
  private choirBodies(e: SimEnemy, mech: MechanicFields): void {
    const pool = e.pool;
    if (!pool) return;
    const revive = Number(mech.reviveWindowMs ?? BEHAVIOUR.reviveSeconds * 1000) / 1000;
    const frac = pool.hp / pool.maxHp;
    const threshold = (pool.bodies - 1 - e.bodyIndex) / pool.bodies;
    if (e.state !== "stagger" && frac <= threshold) {
      e.state = "stagger";
      e.stunUntil = this.time + 1e6;
      e.downUntil = this.time + revive;
      this.pushFloat(e.x, e.y - 1.8, "FALLS", "loot");
      return;
    }
    if (this.time - pool.lastHitAt <= revive) return;
    const downed = this.enemies.filter((b) => b.pool === pool && b.state === "stagger");
    if (!downed.length) return;
    pool.hp = Math.min(pool.maxHp, pool.hp + pool.maxHp / pool.bodies);
    pool.lastHitAt = this.time;
    for (const b of downed) {
      b.downUntil = 0;
      b.stunUntil = 0;
      b.state = "advance";
      this.pushFloat(b.x, b.y - 1.8, "SINGS AGAIN", "loot");
    }
    this.syncPool(pool);
  }

  private syncPool(pool: NonNullable<SimEnemy["pool"]>): void {
    const per = Math.max(0, pool.hp) / pool.bodies;
    for (const b of this.enemies) {
      if (b.pool !== pool || b.state === "die") continue;
      b.hp = per;
      b.maxHp = pool.maxHp / pool.bodies;
    }
  }

  /** A split rat that reaches the Altar feeds its parent boss. */
  private titheAltar(e: SimEnemy): void {
    if (e.titheTo === null || e.tithe <= 0) return;
    const boss = this.enemies.find((b) => b.id === e.titheTo && b.state !== "die" && b.hp > 0);
    if (!boss) return;
    const heal = Math.round(boss.maxHp * e.tithe);
    boss.hp = Math.min(boss.maxHp, boss.hp + heal);
    this.pushFloat(boss.x, boss.y - 2, `+${heal} TITHE`, "heal");
  }

  private nearestHero(e: SimEnemy, range: number): SimHero | null {
    let best: SimHero | null = null;
    let bestD = Infinity;
    for (const h of this.heroes) {
      if (h.dead) continue;
      const d = Math.hypot(h.x - e.x, h.y - e.y);
      if (d <= range && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    return best;
  }

  private nearestOf(e: SimEnemy, points: { x: number; y: number; id: string }[], range: number) {
    let best: { x: number; y: number; id: string } | null = null;
    let bestD = Infinity;
    for (const p of points) {
      const d = Math.hypot(p.x - e.x, p.y - e.y);
      if (d <= range && d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  private placeEnemy(e: SimEnemy): void {
    const p = lanePoint(e.s);
    const ahead = lanePoint(Math.min(LANE_LENGTH, e.s + 0.4));
    const behind = lanePoint(Math.max(0, e.s - 0.4));
    const tx = ahead.x - behind.x;
    const ty = ahead.y - behind.y;
    const len = Math.hypot(tx, ty) || 1;
    e.x = p.x + (-ty / len) * e.laneOffset;
    e.y = p.y + (tx / len) * e.laneOffset;
  }

  private blockingHero(e: SimEnemy): SimHero | null {
    let best: SimHero | null = null;
    let bestD = Infinity;
    for (const h of this.heroes) {
      if (h.dead) continue;
      const d = Math.hypot(h.x - e.x, h.y - e.y);
      if (d <= 1.35 + e.radius && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    if (best) return best;
    // Taunt: an aggro skill pulls anything nearby regardless of reach.
    for (const h of this.heroes) {
      if (h.dead) continue;
      const taunt = h.skills.find((s) => s.type === "aggro");
      if (!taunt || h.shieldUntil <= this.time) continue;
      if (Math.hypot(h.x - e.x, h.y - e.y) <= 5.5) return h;
    }
    return null;
  }

  private barricadeAt(e: SimEnemy): SimTower | undefined {
    for (const t of this.towers) {
      const def = TOWERS[t.defId];
      if (def?.kind !== "block") continue;
      if (Math.hypot(t.x - e.x, t.y - e.y) <= def.range + e.radius) return t;
    }
    return undefined;
  }

  private slowFactorAt(x: number, y: number): number {
    let mul = 1;
    for (const t of this.towers) {
      const def = TOWERS[t.defId];
      if (def.kind !== "slow") continue;
      if (Math.hypot(t.x - x, t.y - y) <= def.range) mul = Math.min(mul, def.slowMul ?? 0.65);
    }
    return mul;
  }

  private updateHeroes(dt: number): void {
    const now = this.time;
    const order = ORDERS[this.stance];
    for (const h of this.heroes) {
      h.hitFlash = Math.max(0, h.hitFlash - dt);
      if (h.dead) continue;
      if (h.shieldUntil < now) h.shield = 0;
      if (h.drUntil < now) h.drAmount = 0;
      if (h.critUntil < now) h.critBonus = 0;
      if (h.atkBuffUntil < now) h.atkBuffAmount = 0;

      const dx = h.homeX - h.x;
      const dy = h.homeY - h.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.05) {
        const step = Math.min(d, 3 * dt);
        h.x += (dx / d) * step;
        h.y += (dy / d) * step;
      }

      runHeroSkills(this, h, dt);

      h.attackCd -= dt;
      if (h.attackCd > 0) continue;
      const reach = h.range * order.reachMul;
      const target = order.focused ? this.focusTarget(h, reach) : this.nearestEnemyInRange(h.x, h.y, reach);
      if (!target) {
        h.attackCd = 0.1;
        continue;
      }
      h.attackCd = h.interval;
      const crit = this.rng.next() < TUNING.critBase + h.critBonus;
      this.heroHit(h, target, h.skillMul * order.damageMul * (1 + h.atkBuffAmount), { crit });
      const dot = h.skills.find((s) => s.type === "dot");
      if (dot) {
        target.poisonDps = Math.max(target.poisonDps, h.atk * (dot.mult ?? 0.5) * 0.25);
        target.poisonUntil = Math.max(target.poisonUntil, now + (dot.durationMs ?? 3000) / 1000);
      }
    }
  }

  /**
   * Focus order: the whole squad converges on one mark — a boss in sight first,
   * otherwise the healthiest enemy inside reach. The mark is announced once, so
   * the player can see the squad swing onto it.
   */
  private focusTarget(h: SimHero, reach: number): SimEnemy | null {
    let best: SimEnemy | null = null;
    let bestScore = -Infinity;
    for (const e of this.enemies) {
      if (e.state === "die" || e.hp <= 0) continue;
      const d = Math.hypot(e.x - h.x, e.y - h.y);
      if (d > reach) continue;
      const score = (e.boss ? 1e6 : 0) + e.hp - d;
      if (score > bestScore) {
        bestScore = score;
        best = e;
      }
    }
    if (best && best.id !== this.focusMark) {
      this.focusMark = best.id;
      this.pushFloat(best.x, best.y - 1.4, "FOCUS", "loot");
    }
    return best;
  }

  // ---------------------------------------------------------- skill world API

  /** §4.1 damage with a hero as the source. Crits read heavier: `CRIT n`. */
  heroHit(hero: SimHero, enemy: SimEnemy, skillMul = 1, opts: { crit?: boolean; label?: string } = {}): number {
    const crit = opts.crit ?? false;
    const dmg = resolveDamage(
      { atk: hero.atk, level: hero.level, faction: hero.faction },
      { def: enemy.def, faction: enemy.faction },
      this.rng,
      { skillMul, crit },
    );
    const label = opts.label ?? (crit ? `CRIT ${Math.round(dmg)}` : undefined);
    this.damageEnemy(enemy, dmg, "hit", label);
    return dmg;
  }

  /** Fire/plague ticks: no armour, and it is what eats a Blight's shield. */
  heroBurn(enemy: SimEnemy, amount: number): void {
    this.damageEnemy(enemy, amount, "burn");
  }

  addEffect(x: number, y: number, radius: number, seconds: number, hostile = false): void {
    this.patches.push({
      id: this.patchId++,
      x,
      y,
      r: radius,
      until: this.time + seconds,
      dps: 0,
      hostile,
      visual: true,
    });
  }

  nearestEnemy(x: number, y: number, range: number, exclude: readonly number[] = []): SimEnemy | null {
    return this.nearestEnemyInRange(x, y, range, exclude);
  }

  enemiesNear(x: number, y: number, radius: number): SimEnemy[] {
    const out: SimEnemy[] = [];
    for (const e of this.enemies) {
      if (e.state === "die" || e.hp <= 0) continue;
      if (Math.hypot(e.x - x, e.y - y) <= radius) out.push(e);
    }
    return out;
  }

  clearHostileNear(x: number, y: number, radius: number): number {
    const before = this.patches.length;
    this.patches = this.patches.filter(
      (p) => !(p.hostile && !p.visual && Math.hypot(p.x - x, p.y - y) <= radius + p.r),
    );
    return before - this.patches.length;
  }

  private nearestEnemyInRange(x: number, y: number, range: number, exclude: readonly number[] = []): SimEnemy | null {
    let best: SimEnemy | null = null;
    let bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.state === "die" || e.hp <= 0) continue;
      if (exclude.includes(e.id)) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d > range) continue;
      const score = d * 0.5 + (LANE_LENGTH - e.s) * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  private updateTowers(dt: number): void {
    const bonus = 1 + this.setup.towerBonus;
    for (const t of this.towers) {
      const def = TOWERS[t.defId];
      t.flash = Math.max(0, t.flash - dt);
      if (def.kind === "damage") {
        t.cd -= dt;
        if (t.cd > 0) continue;
        t.cd = TUNING.towerAttackInterval;
        const target = this.nearestEnemyInRange(t.x, t.y, def.range);
        if (!target) continue;
        t.targetId = target.id;
        const crit = t.level === 2 && this.rng.next() < (def.critL2 ?? 0);
        const dmg = resolveDamage(
          {
            atk: (def.dps ?? 0) * TUNING.towerAttackInterval * bonus,
            level: 1 + t.level * 2,
            faction: "ranger",
          },
          { def: target.def, faction: target.faction },
          this.rng,
          { crit },
        );
        // The Doctor's Shadow shrugs off part of every tower bolt.
        this.damageEnemy(target, dmg * (1 - target.towerResist), "hit");
        t.flash = 0.2;
      } else if (def.kind === "slow" && t.level === 2) {
        for (const e of this.enemies) {
          if (e.state === "die" || e.stunUntil > this.time) continue;
          if (Math.hypot(e.x - t.x, e.y - t.y) <= def.range) e.stunUntil = this.time + (def.stunL2 ?? 0);
        }
      }
    }
  }

  private updatePatches(dt: number): void {
    for (const p of this.patches) {
      // Zero-dps patches are rings and telegraphs: drawn, never ticked.
      if (p.dps <= 0 || p.until <= this.time) continue;
      if (p.hostile) {
        for (const h of this.heroes) {
          if (h.dead) continue;
          if (Math.hypot(h.x - p.x, h.y - p.y) <= p.r) {
            h.hp -= p.dps * dt;
            if (h.hp <= 0) {
              h.hp = 0;
              h.dead = true;
            }
          }
        }
      } else {
        for (const e of this.enemies) {
          if (e.state === "die") continue;
          if (Math.hypot(e.x - p.x, e.y - p.y) <= p.r + e.radius) this.damageEnemy(e, p.dps * dt, "burn");
        }
      }
    }
    this.patches = this.patches.filter((p) => p.until > this.time);
  }

  damageEnemy(e: SimEnemy, amount: number, kind: "hit" | "burn", label?: string): void {
    if (e.state === "die") return;
    let dmg = amount;
    if (kind === "hit") {
      dmg *= 1 - e.armor;
      if (e.shield > 0) {
        const absorbed = Math.min(e.shield, dmg);
        e.shield -= absorbed;
        dmg -= absorbed;
        if (e.shield <= 0) this.pushFloat(e.x, e.y - 0.9, "SHIELD BROKE", "loot");
      }
    } else if (e.shield > 0) {
      // Fire is what breaks a shield (§4.6 Blight).
      e.shield = Math.max(0, e.shield - dmg);
      if (e.shield <= 0) this.pushFloat(e.x, e.y - 0.9, "SHIELD BROKE", "loot");
    }
    this.stackFire(e, kind);
    if (e.pool) {
      e.pool.hp = Math.max(0, e.pool.hp - dmg);
      e.pool.lastHitAt = this.time;
      this.syncPool(e.pool);
    } else {
      e.hp -= dmg;
      e.damageTaken += dmg;
    }
    if (kind === "hit") e.hitFlash = 0.12;
    if (amount >= 1) {
      const shown = Math.round(amount);
      if (shown > 0) {
        this.pushFloat(
          e.x + this.rng.range(-0.2, 0.2),
          e.y - 0.5,
          label ?? `${shown}`,
          kind === "burn" ? "burn" : "hit",
        );
      }
    }
    if (e.hp <= 0 || (e.pool && e.pool.hp <= 0)) this.killEnemy(e);
  }

  /** armour_fire: consecutive fire ticks put a stack on the plates. */
  private stackFire(e: SimEnemy, kind: "hit" | "burn"): void {
    if (kind !== "burn" || !e.bossId || e.shatterUntil > 0) return;
    const mech = mechanicOf(BOSS_BY_ID[e.bossId]);
    if (mech?.id !== "armor_fire") return;
    if (this.time - e.fireStackAt < BEHAVIOUR.fireStackSeconds) return;
    const breakAt = Number(mech.breakAt ?? 3);
    e.fireStackAt = this.time;
    e.fireStacks++;
    if (e.fireStacks >= breakAt) {
      e.fireStacks = 0;
      e.armor = 0;
      e.shatterUntil = this.time + BEHAVIOUR.shatterSeconds;
      this.pushFloat(e.x, e.y - 2.3, "PLATES SHATTER", "loot");
      this.addEffect(e.x, e.y, 2.8, 0.5);
      return;
    }
    this.pushFloat(e.x, e.y - 2.2, `FIRE ${e.fireStacks}/${breakAt}`, "burn");
  }

  private killEnemy(e: SimEnemy): void {
    if (e.state === "die") return;
    if (e.pool) {
      // The Choir's bodies are one health pool: a body only "falls" below its
      // threshold, and the pool reaching zero is the kill.
      if (e.pool.hp > 0) return;
      for (const body of this.enemies) {
        if (body.pool === e.pool && body.state !== "die") this.shapeDeath(body);
      }
      return;
    }
    this.shapeDeath(e);
  }

  /** The Rat King's bar: it bursts outward into rats, and they feed it at the Altar. */
  private spawnSplit(e: SimEnemy): void {
    e.splitDone = true;
    this.pushFloat(e.x, e.y - 0.8, "SPLIT", "loot");
    const wave = this.data.waves[this.waveIndex];
    const ratUnit = wave?.units.find((u) => u.enemyId === "rat");
    for (let i = 0; i < e.splitCount; i++) {
      this.spawnEnemy(
        {
          enemy: "rat",
          hp: ratUnit?.hpEach ?? Math.round(e.maxHp * 0.1),
          atk: ratUnit?.atkEach ?? Math.round(e.atk * 0.4),
          boss: false,
        },
        { titheTo: e.tithe > 0 ? e.id : undefined },
      );
    }
  }

  private shapeDeath(e: SimEnemy): void {
    if (e.state === "die") return;
    e.state = "die";
    e.deathT = 0;
    this.kills++;
    this.lanterns += e.lantern;
    if (e.boss) {
      this.bossKilled = true;
      this.pushFloat(e.x, e.y, "THE KNOT BREAKS", "loot");
    }
    const tpl = ENEMY_BY_ID[e.defId];
    if (tpl?.deathEffect) {
      this.patches.push({
        id: this.patchId++,
        x: e.x,
        y: e.y,
        r: tpl.deathEffect.radius,
        until: this.time + tpl.deathEffect.durationMs / 1000,
        dps: tpl.deathEffect.dps,
        hostile: true,
      });
    }
    if (e.splitAt !== null && !e.splitDone) this.spawnSplit(e);
  }

  private reap(): void {
    this.enemies = this.enemies.filter((e) => !(e.state === "die" && e.deathT > 0.4));
    for (const e of this.enemies) {
      if (e.state === "die" || e.splitAt === null || e.splitDone) continue;
      if (e.hp > 0 && e.hp <= e.maxHp * e.splitAt) this.spawnSplit(e);
    }
    this.heroes.forEach((h) => {
      if (h.hp <= 0) {
        h.hp = 0;
        h.dead = true;
      }
    });
  }

  private checkWaveState(): void {
    if (this.spawnQueue.length > 0) return;
    if (this.enemies.some((e) => e.state !== "die")) return;
    const wave = this.waves[this.waveIndex];
    this.clearedWaves = Math.max(this.clearedWaves, this.waveIndex + 1);
    if (wave) this.lanterns += TUNING.lanternWaveBonusBase + TUNING.lanternWaveBonusPerWave * wave.index;
    this.pushFloat(0, 7, `WAVE ${this.waveIndex + 1} HELD`, "loot");
    for (const h of this.heroes) {
      if (h.dead) {
        h.dead = false;
        h.hp = Math.max(1, Math.round(h.maxHp * 0.15));
      } else {
        h.hp = Math.min(h.maxHp, h.hp + h.maxHp * TUNING.waveClearHeal);
      }
    }
    if (this.waveIndex >= this.waves.length - 1) {
      this.finish(this.altarHp > 0 ? "clear" : "held");
      return;
    }
    this.phase = "intermission";
    this.nextWaveAt = this.time + TUNING.waveGap;
  }

  private checkOutcome(): void {
    if (this.phase === "won" || this.phase === "lost") return;
    if (this.heroes.every((h) => h.dead)) {
      this.finish("rout");
      return;
    }
    if (this.altarHp <= 0) this.finish("held");
  }

  private finish(outcome: NightOutcome): void {
    if (this.phase === "won" || this.phase === "lost") return;
    this.outcome = outcome;
    this.phase = outcome === "rout" ? "lost" : "won";
  }

  pushFloat(x: number, y: number, text: string, kind: FloatText["kind"]): void {
    this.floats.push({ id: this.floatId++, x, y, text, kind, t: 0 });
    if (this.floats.length > 60) this.floats.shift();
  }

  private updateFloats(dt: number): void {
    for (const f of this.floats) f.t += dt;
    this.floats = this.floats.filter((f) => f.t < 1.1);
  }

  // ------------------------------------------------------------------ readout

  get wavesCleared(): number {
    return this.clearedWaves;
  }

  get nextWaveIn(): number {
    if (this.phase !== "intermission" && this.phase !== "planning") return 0;
    return Math.max(0, this.nextWaveAt - this.time);
  }

  currentDps(): number {
    let dps = 0;
    for (const h of this.heroes) {
      if (h.dead) continue;
      dps += (h.atk * h.skillMul) / h.interval;
    }
    const bonus = 1 + this.setup.towerBonus;
    for (const t of this.towers) {
      const def = TOWERS[t.defId];
      if (def.kind === "damage") dps += (def.dps ?? 0) * bonus;
    }
    return Math.round(dps);
  }

  get upgradableTowers(): SimTower[] {
    return this.towers.filter((t) => t.level < 2);
  }

  result(): NightResult {
    return {
      outcome: this.outcome ?? "rout",
      night: this.setup.night,
      kills: this.kills,
      bossKilled: this.bossKilled,
      lanternsLeft: Math.min(this.lanterns, TUNING.lanternSilverCap),
      wavesCleared: this.wavesCleared,
      wavesTotal: this.waves.length,
      altarHp: this.altarHp,
      altarMaxHp: this.altarMaxHp,
      seconds: Math.round(this.time),
      enemiesAlive: this.enemies.filter((e) => e.state !== "die").length,
    };
  }

  digest(): string {
    const parts: (number | string)[] = [
      this.time.toFixed(3),
      this.phase,
      this.altarHp.toFixed(2),
      this.lanterns,
      this.kills,
      this.waveIndex,
    ];
    for (const e of this.enemies) {
      parts.push(
        `${e.id}:${e.defId}:${e.hp.toFixed(2)}:${e.x.toFixed(3)}:${e.y.toFixed(3)}:${e.state}:${e.shield}` +
          `:${e.fireStacks}:${e.armor.toFixed(2)}:${e.bossPhase}:${e.pool ? e.pool.hp.toFixed(1) : "-"}`,
      );
    }
    for (const h of this.heroes) {
      parts.push(
        `h${h.id}:${h.hp.toFixed(2)}:${h.shield.toFixed(2)}:${h.x.toFixed(2)}:${h.y.toFixed(2)}:${h.dead}` +
          `:${h.drAmount.toFixed(2)}:${h.critBonus.toFixed(2)}:${h.atkBuffAmount.toFixed(2)}:${h.stance}`,
      );
    }
    for (const t of this.towers) parts.push(`t${t.id}:${t.level}:${t.hp.toFixed(1)}:${t.x.toFixed(2)}`);
    for (const p of this.patches) parts.push(`p${p.id}:${p.until.toFixed(2)}`);
    const str = parts.join("|");
    return `${hashString(str).toString(16)}:${str.length}`;
  }
}
