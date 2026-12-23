/**
 * Hero seam: every skill `type` authored in `heroes.json` resolves in here, and
 * this file is the single source of truth for *which* types are live.
 *
 * `src/sim/night.ts` calls `runHeroSkills(world, hero, dt)` once per hero per
 * fixed tick and hands the world in through `SkillWorld`, so the entity loop
 * keeps its order and every skill lives in one readable place. The test
 * `every hero skill type is implemented or declared pending` fails the moment
 * the lists below and `heroes.json` disagree.
 *
 * Rules: the only randomness allowed is `world.rng`; every effect is a pure
 * function of tick order, so two runs with the same seed match bit for bit.
 * Nothing in here imports the DOM.
 */
import { lanePoint } from "./lane";
import type { HeroSkill } from "../content/schema";
import type { Rng } from "./rng";
import type { FloatText, SimEnemy, SimHero, SimTower } from "./night";

export type FloatKind = FloatText["kind"];

export type SkillType =
  | "aggro"
  | "aoe"
  | "aoe_dot"
  | "atk_buff"
  | "barricade_buff"
  | "charge"
  | "cleanse"
  | "cleave"
  | "crit_buff"
  | "damage_reduction"
  | "debuff"
  | "dot"
  | "execute"
  | "heal"
  | "invuln"
  | "line"
  | "multi"
  | "shield";

/**
 * Live skill types. Every one of them resolves to something a player can see:
 * damage numbers, a burn ticking, a shield ring, a stunned enemy, a burst ring,
 * a squad member physically lunging out of line and walking back.
 */
export const IMPLEMENTED_SKILLS: readonly SkillType[] = [
  "aggro",
  "aoe",
  "aoe_dot",
  "atk_buff",
  "barricade_buff",
  "charge",
  "cleanse",
  "cleave",
  "crit_buff",
  "damage_reduction",
  "debuff",
  "dot",
  "execute",
  "heal",
  "invuln",
  "line",
  "multi",
  "shield",
];

/** Authored-but-inert types. Empty: the seam owns all of them now. */
export const PENDING_SKILLS: readonly SkillType[] = [];

// ------------------------------------------------------------------ orders

export type Stance = "hold" | "push" | "focus";

export interface OrderDef {
  label: string;
  blurb: string;
  /** Multiplier on the hero's own damage. */
  damageMul: number;
  /** Multiplier on damage the hero takes (the cost of pushing). */
  takenMul: number;
  /** Multiplier on attack reach: a focused squad shoots further into the lane. */
  reachMul: number;
  /** Every hero in the squad burns the squad's shared mark. */
  focused: boolean;
  /** How far up the lane the squad stands, in metres (0 = the anchor line). */
  advance: number;
}

/**
 * Squad orders (game-design.md §3.7). There is no orders.json yet, so the three
 * knobs live here next to the behaviour they shape; the moment the content owner
 * authors one, this table becomes its loader and night.ts keeps calling ORDERS.
 */
export const ORDERS: Record<Stance, OrderDef> = {
  hold: {
    label: "Hold",
    blurb: "Brace on the altar line: -10% damage taken.",
    damageMul: 1,
    takenMul: 0.9,
    reachMul: 1,
    focused: false,
    advance: 0,
  },
  push: {
    label: "Push",
    blurb: "Advance up the lane: +10% damage, +10% damage taken, block further out.",
    damageMul: 1.1,
    takenMul: 1.1,
    reachMul: 1,
    focused: false,
    advance: 3,
  },
  focus: {
    label: "Focus",
    blurb: "Every hero hits the squad's mark: +25% reach, one target at a time.",
    damageMul: 1,
    takenMul: 1,
    reachMul: 1.25,
    focused: true,
    advance: 0,
  },
};

// ------------------------------------------------------------------ skills

/**
 * Effect shapes heroes.json does not carry. `mult` is the damage/heal share the
 * data does give; these are the radii and the default durations for the skills
 * whose row has no `durationMs`. A row that authors `durationMs` always wins.
 */
export const SKILL = {
  aoeRadius: 3,
  cleaveRadius: 2.2,
  /** Half-width of the Pierce beam measured off the lane centre line, metres. */
  lineHalfWidth: 1,
  /** How far down the lane a Pierce beam reaches past its anchor. */
  lineLength: 3.5,
  tauntRadius: 5.5,
  tauntSeconds: 3,
  shieldSeconds: 8,
  drSeconds: 4,
  buffSeconds: 6,
  debuffSeconds: 6,
  barricadeSeconds: 6,
  invulnSeconds: 2,
  critSeconds: 6,
  aoeDotSeconds: 4,
  executeReach: 1.5,
  chargeReach: 1.6,
} as const;

export interface SkillWorld {
  /** Seconds since the night began. */
  readonly time: number;
  /** The night's single RNG. Nothing else may draw. */
  readonly rng: Rng;
  readonly heroes: SimHero[];
  readonly enemies: SimEnemy[];
  readonly towers: SimTower[];
  /**
   * Damage through the one §4.1 formula, with the hero as the source. A crit
   * labels the number `CRIT n` so the hit reads heavier than a normal one.
   */
  heroHit(hero: SimHero, enemy: SimEnemy, skillMul?: number, opts?: { crit?: boolean; label?: string }): number;
  /** Fire/plague: bypasses armour and eats a Blight's shield. */
  heroBurn(enemy: SimEnemy, amount: number): void;
  pushFloat(x: number, y: number, text: string, kind: FloatKind): void;
  /**
   * A zero-dps ring/burst/telegraph: the renderer draws it, the sim never ticks
   * it for damage. `hostile` picks the rot-green palette.
   */
  addEffect(x: number, y: number, radius: number, seconds: number, hostile?: boolean): void;
  /** Nearest live enemy in range, lane-priority — the same pick a plain attack makes. */
  nearestEnemy(x: number, y: number, range: number, exclude?: readonly number[]): SimEnemy | null;
  enemiesNear(x: number, y: number, radius: number): SimEnemy[];
  /** Remove hostile puddles around a point (Cleanse); returns how many went. */
  clearHostileNear(x: number, y: number, radius: number): number;
}

/** Called once per hero per fixed tick. Deterministic. */
export function runHeroSkills(world: SkillWorld, hero: SimHero, dt: number): void {
  for (let i = 0; i < hero.skills.length; i++) {
    const skill = hero.skills[i];
    hero.skillCds[i] = Math.max(0, (hero.skillCds[i] ?? 0) - dt);
    if (hero.skillCds[i] > 0 || !skill.cooldownMs) continue;
    if (cast(world, hero, skill)) hero.skillCds[i] = skill.cooldownMs / 1000;
  }
}

function cast(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  switch (skill.type as SkillType) {
    case "heal":
      return heal(world, hero, skill);
    case "shield":
      return shield(world, hero, skill);
    case "aoe":
      return areaBlast(world, hero, skill);
    case "cleanse":
      return cleanse(world, hero, skill);
    case "aggro":
      return taunt(world, hero, skill);
    case "damage_reduction":
      return damageReduction(world, hero, skill);
    case "crit_buff":
      return critBuff(world, hero, skill);
    case "execute":
      return execute(world, hero, skill);
    case "invuln":
      return invuln(world, hero, skill);
    case "multi":
      return multi(world, hero, skill);
    case "line":
      return pierce(world, hero, skill);
    case "cleave":
      return cleave(world, hero, skill);
    case "charge":
      return charge(world, hero, skill);
    case "atk_buff":
      return atkBuff(world, hero, skill);
    case "debuff":
      return fever(world, hero, skill);
    case "barricade_buff":
      return reinforce(world, hero, skill);
    case "aoe_dot":
      return outbreak(world, hero, skill);
    case "dot":
      // Passive: the hero's ordinary attack carries the plague (night.ts).
      return false;
    default:
      return false;
  }
}

function mult(skill: HeroSkill, fallback: number): number {
  return skill.mult ?? fallback;
}

function seconds(skill: HeroSkill, fallback: number): number {
  return skill.durationMs ? skill.durationMs / 1000 : fallback;
}

function alive(list: SimEnemy[]): SimEnemy[] {
  return list.filter((e) => e.hp > 0 && e.state !== "die");
}

function flat(x: number, y: number, px: number, py: number): number {
  return Math.hypot(x - px, y - py);
}

function heal(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const target = world.heroes
    .filter((h) => !h.dead)
    .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id.localeCompare(b.id))[0];
  if (!target || target.hp >= target.maxHp) return false;
  const amount = Math.round(hero.atk * mult(skill, 0.5));
  target.hp = Math.min(target.maxHp, target.hp + amount);
  world.pushFloat(target.x, target.y - 0.6, `+${amount}`, "heal");
  world.addEffect(target.x, target.y, 0.9, 0.35);
  return true;
}

function shield(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const amount = Math.round(hero.atk * mult(skill, 0.25));
  const uptime = seconds(skill, SKILL.shieldSeconds);
  for (const h of world.heroes) {
    if (h.dead) continue;
    h.shield = Math.max(h.shield, amount);
    h.shieldUntil = world.time + uptime;
  }
  world.pushFloat(hero.x, hero.y - 0.8, "WARDED", "heal");
  world.addEffect(hero.x, hero.y, 2.4, 0.4);
  return true;
}

function areaBlast(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const seed = world.nearestEnemy(hero.x, hero.y, hero.range + 1);
  if (!seed) return false;
  const radius = SKILL.aoeRadius;
  const share = mult(skill, 0.75);
  for (const e of alive(world.enemies)) {
    if (flat(e.x, e.y, seed.x, seed.y) <= radius) world.heroHit(hero, e, share);
  }
  world.pushFloat(seed.x, seed.y - 0.9, skill.name.toUpperCase(), "burn");
  world.addEffect(seed.x, seed.y, radius, 0.4);
  return true;
}

function cleanse(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  // Nothing on the squad side carries rot long enough to tick, so Cleanse lands
  // as the two things the player expects: the puddles under the squad go out,
  // and everyone gets a small heal.
  let cleared = 0;
  let hurt = false;
  for (const h of world.heroes) {
    if (h.dead) continue;
    cleared += world.clearHostileNear(h.x, h.y, 4);
    if (h.hp < h.maxHp) hurt = true;
  }
  if (!cleared && !hurt) return false;
  for (const h of world.heroes) {
    if (h.dead) continue;
    const amount = Math.round(h.maxHp * mult(skill, 0.1));
    h.hp = Math.min(h.maxHp, h.hp + amount);
  }
  world.pushFloat(hero.x, hero.y - 0.8, cleared ? "PURGED" : "CLEANSED", "heal");
  world.addEffect(hero.x, hero.y, 3, 0.4);
  return true;
}

function taunt(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  if (!alive(world.enemiesNear(hero.x, hero.y, SKILL.tauntRadius)).length) return false;
  const uptime = seconds(skill, SKILL.tauntSeconds);
  hero.tauntUntil = world.time + uptime;
  world.pushFloat(hero.x, hero.y - 0.9, "TAUNT", "heal");
  world.addEffect(hero.x, hero.y, SKILL.tauntRadius, uptime);
  return true;
}

function damageReduction(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const squad = skill.target === "squad";
  const targets = squad ? world.heroes.filter((h) => !h.dead) : [hero];
  if (!targets.length) return false;
  const amount = mult(skill, 0.2);
  const uptime = seconds(skill, SKILL.drSeconds);
  for (const h of targets) {
    h.drAmount = Math.max(h.drAmount, amount);
    h.drUntil = world.time + uptime;
    world.addEffect(h.x, h.y, 1.1, uptime);
  }
  world.pushFloat(hero.x, hero.y - 0.95, skill.name.toUpperCase(), "heal");
  return true;
}

function critBuff(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const amount = mult(skill, 0.25);
  hero.critBonus = Math.max(hero.critBonus, amount);
  hero.critUntil = world.time + seconds(skill, SKILL.critSeconds);
  world.pushFloat(hero.x, hero.y - 0.9, "SYNC", "heal");
  world.addEffect(hero.x, hero.y, 1.2, 0.5);
  return true;
}

function execute(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const candidates = alive(world.enemiesNear(hero.x, hero.y, hero.range * SKILL.executeReach));
  if (!candidates.length) return false;
  const target = candidates.sort((a, b) => a.hp - b.hp || a.id - b.id)[0];
  world.heroHit(hero, target, mult(skill, 2.5));
  world.pushFloat(target.x, target.y - 1.35, target.hp <= 0 ? "EXECUTED" : "ERASE", "loot");
  world.addEffect(target.x, target.y, 1.4, 0.45);
  return true;
}

/** Invuln's `mult` is a number of seconds (2.0 in the data), not a share. */
function invuln(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const uptime = mult(skill, SKILL.invulnSeconds);
  hero.invulnUntil = world.time + uptime;
  world.pushFloat(hero.x, hero.y - 0.9, "VEIL", "heal");
  world.addEffect(hero.x, hero.y, 1.5, uptime);
  return true;
}

function multi(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const targets = alive(world.enemiesNear(hero.x, hero.y, hero.range))
    .sort((a, b) => flat(a.x, a.y, hero.x, hero.y) - flat(b.x, b.y, hero.x, hero.y) || a.id - b.id)
    .slice(0, 2);
  if (!targets.length) return false;
  const share = mult(skill, 0.85);
  for (const t of targets) world.heroHit(hero, t, share);
  world.pushFloat(hero.x, hero.y - 1.25, "DOUBLE SHOT", "loot");
  return true;
}

function pierce(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const anchor = world.nearestEnemy(hero.x, hero.y, hero.range * 1.6);
  if (!anchor) return false;
  // The bolt runs back up the lane through everything queued behind the mark.
  const hits: SimEnemy[] = [];
  for (const e of alive(world.enemies)) {
    if (Math.abs(e.laneOffset) > SKILL.lineHalfWidth) continue;
    if (e.s < anchor.s - SKILL.lineLength || e.s > anchor.s + 0.6) continue;
    hits.push(e);
  }
  if (!hits.length) return false;
  const share = mult(skill, 1.3);
  for (const e of hits) world.heroHit(hero, e, share);
  world.pushFloat(anchor.x, anchor.y - 1.1, "PIERCE", "loot");
  for (let step = 1; step <= 4; step++) {
    const p = lanePoint(anchor.s - (SKILL.lineLength * step) / 4);
    world.addEffect(p.x, p.y, 0.75, 0.3);
  }
  return true;
}

function cleave(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const anchor = world.nearestEnemy(hero.x, hero.y, hero.range + 0.5);
  if (!anchor) return false;
  const share = mult(skill, 1.1);
  let hits = 0;
  for (const e of alive(world.enemies)) {
    if (flat(e.x, e.y, anchor.x, anchor.y) > SKILL.cleaveRadius) continue;
    world.heroHit(hero, e, share);
    hits++;
  }
  if (!hits) return false;
  world.pushFloat(anchor.x, anchor.y - 1.1, "CLEAVE", "hit");
  world.addEffect(anchor.x, anchor.y, SKILL.cleaveRadius, 0.35);
  return true;
}

function charge(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const target = world.nearestEnemy(hero.x, hero.y, hero.range * SKILL.chargeReach);
  if (!target) return false;
  // Lunge onto the target and swing; the walk back to the anchor line is the
  // visible recovery, because movement home is the sim's own.
  const angle = Math.atan2(hero.y - target.y, hero.x - target.x);
  hero.x = target.x + Math.cos(angle) * 0.9;
  hero.y = target.y + Math.sin(angle) * 0.9;
  world.heroHit(hero, target, mult(skill, 1.6));
  world.pushFloat(target.x, target.y - 1.25, "CHARGE", "loot");
  world.addEffect(target.x, target.y, 1.3, 0.3);
  return true;
}

function atkBuff(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const amount = mult(skill, 0.15);
  const uptime = seconds(skill, SKILL.buffSeconds);
  let buffed = 0;
  for (const h of world.heroes) {
    if (h.dead) continue;
    h.atkBuffAmount = Math.max(h.atkBuffAmount, amount);
    h.atkBuffUntil = world.time + uptime;
    world.pushFloat(h.x, h.y - 1.05, "RALLY", "heal");
    buffed++;
  }
  return buffed > 0;
}

function fever(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const seed = world.nearestEnemy(hero.x, hero.y, hero.range + 1);
  if (!seed) return false;
  const amount = mult(skill, 0.3);
  const uptime = seconds(skill, SKILL.debuffSeconds);
  let hit = 0;
  for (const e of alive(world.enemies)) {
    if (flat(e.x, e.y, seed.x, seed.y) > SKILL.aoeRadius) continue;
    e.weakAmount = Math.max(e.weakAmount, amount);
    e.weakUntil = world.time + uptime;
    hit++;
  }
  if (!hit) return false;
  world.pushFloat(seed.x, seed.y - 0.9, "FEVER", "loot");
  world.addEffect(seed.x, seed.y, SKILL.aoeRadius, 0.5);
  return true;
}

function reinforce(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const barricade = world.towers
    .filter((t) => t.defId === "barricade")
    .sort((a, b) => flat(a.x, a.y, hero.x, hero.y) - flat(b.x, b.y, hero.x, hero.y) || a.id.localeCompare(b.id))[0];
  if (!barricade) return false;
  barricade.drAmount = Math.max(barricade.drAmount, mult(skill, 0.4));
  barricade.drUntil = world.time + seconds(skill, SKILL.barricadeSeconds);
  world.pushFloat(barricade.x, barricade.y - 1.1, "REINFORCED", "heal");
  world.addEffect(barricade.x, barricade.y, 1.8, 0.5);
  return true;
}

function outbreak(world: SkillWorld, hero: SimHero, skill: HeroSkill): boolean {
  const uptime = seconds(skill, SKILL.aoeDotSeconds);
  const total = hero.atk * mult(skill, 1.2);
  let hit = 0;
  for (const e of alive(world.enemies)) {
    const reach = skill.target === "all_lane" ? 2.2 : hero.range + 2;
    if (skill.target === "all_lane" ? Math.abs(e.laneOffset) > reach : flat(e.x, e.y, hero.x, hero.y) > reach) continue;
    e.burnDps = Math.max(e.burnDps, total / uptime);
    e.burnUntil = Math.max(e.burnUntil, world.time + uptime);
    hit++;
  }
  if (!hit) return false;
  world.pushFloat(hero.x, hero.y - 1.3, "OUTBREAK", "burn");
  world.addEffect(hero.x, hero.y, 3.2, 0.45);
  return true;
}

export function isImplemented(type: string): boolean {
  return (IMPLEMENTED_SKILLS as readonly string[]).includes(type);
}
