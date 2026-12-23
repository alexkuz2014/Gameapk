/**
 * Hero seam. The simulation currently resolves skills inside `runSkills()` in
 * `src/sim/night.ts`; this file is the contract a specialist grows it against,
 * and the single source of truth for *which* skill types are live. The test
 * `every hero skill type is implemented or declared pending` fails the moment
 * this list and `heroes.json` disagree.
 */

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

/** Implemented in `NightSim.runSkills()`. */
export const IMPLEMENTED_SKILLS: readonly SkillType[] = [
  "heal",
  "shield",
  "aoe",
  "dot",
  "aggro",
  "cleanse",
];

/** Authored in `heroes.json` but a no-op today. Owned by the heroes/AI seam. */
export const PENDING_SKILLS: readonly SkillType[] = [
  "aoe_dot",
  "atk_buff",
  "barricade_buff",
  "charge",
  "cleave",
  "crit_buff",
  "damage_reduction",
  "debuff",
  "execute",
  "invuln",
  "line",
  "multi",
];

export interface HeroContext {
  /** Seconds since the night began. */
  time: number;
  /** Hero hit points, shield pool, and whether it is down. */
  hero: { id: string; hp: number; maxHp: number; shield: number; dead: boolean };
  /** Enemies in range, nearest first; ids are stable for the night. */
  nearby: { id: number; x: number; y: number; hp: number }[];
}

/**
 * The shape a replacement for `runSkills()` should take. Implementing this means
 * moving hero behaviour out of `night.ts` into this folder; the sim then calls
 * `controller.tick(...)` per hero per tick and the loop keeps its order.
 */
export interface HeroController {
  id: string;
  /** Called once per hero per fixed tick. Must be deterministic. */
  tick(ctx: HeroContext, dt: number, rng: () => number): void;
}

export function isImplemented(type: string): boolean {
  return (IMPLEMENTED_SKILLS as readonly string[]).includes(type);
}
