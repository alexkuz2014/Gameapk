import { HERO_GROWTH, RANK_MUL } from "../content";
import { TUNING } from "../content/tuning";
import type { FactionId } from "../content/types";
import type { HeroData } from "../content/schema";
import type { Rng } from "./rng";

/** Hero triangle (game-design.md §4.2). Enemies carry beast/blight, which no hero counters. */
export const FACTION_BEATS: Record<string, string> = {
  warrior: "warlock",
  warlock: "ranger",
  ranger: "warrior",
};

export const FACTION_NAME: Record<string, string> = {
  warrior: "Warrior",
  warlock: "Warlock",
  ranger: "Ranger",
  beast: "Beast",
  blight: "Blight",
};

/** ±20% for a favourable/unfavourable matchup, 1 otherwise. */
export function factionCounterMul(attacker: FactionId, defender: FactionId): number {
  if (FACTION_BEATS[attacker] === defender) return 1 + TUNING.factionCounter;
  if (FACTION_BEATS[defender] === attacker) return 1 - TUNING.factionCounter;
  return 1;
}

/** §4.1 mitigation curve, capped at 75%. */
export function mitigation(defenderDef: number, attackerLevel: number): number {
  const raw =
    defenderDef / (defenderDef + TUNING.mitigationBase + TUNING.mitigationLevelScale * attackerLevel);
  return Math.min(TUNING.mitigationCap, raw);
}

export interface AttackSource {
  atk: number;
  level: number;
  faction: FactionId;
}

export interface AttackTarget {
  def: number;
  faction: FactionId;
}

export interface DamageOptions {
  skillMul?: number;
  crit?: boolean;
  /** Optional override for the random roll (tests pin it to 1). */
  roll?: number;
}

/** §4.1 the single damage formula in the game. */
export function resolveDamage(
  attacker: AttackSource,
  target: AttackTarget,
  rng: Rng,
  opts: DamageOptions = {},
): number {
  const skillMul = opts.skillMul ?? 1;
  const mit = mitigation(target.def, attacker.level);
  const fac = factionCounterMul(attacker.faction, target.faction);
  const crit = opts.crit ? TUNING.critMul : 1;
  const roll = opts.roll ?? 1 + (rng.next() * 2 - 1) * TUNING.damageVariance;
  return Math.max(1, attacker.atk * skillMul * (1 - mit) * fac * crit * roll);
}

/**
 * §4.2 squad faction bonus. Design gives 5-hero cases; squads here are up to 5,
 * so the rule is stated once: all one faction +20%, largest group 3+ with a
 * second faction +10%, two of one +5%, otherwise 0.
 */
export function squadFactionBonus(factions: FactionId[]): number {
  if (factions.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const f of factions) counts.set(f, (counts.get(f) ?? 0) + 1);
  const groups = [...counts.values()].sort((a, b) => b - a);
  if (groups.length === 1) return groups[0] >= 2 ? 0.2 : 0.05;
  if (groups[0] >= 3) return 0.1;
  if (groups[0] >= 2) return 0.05;
  return 0;
}

export interface HeroStats {
  hp: number;
  atk: number;
  def: number;
}

/**
 * heroes.json meta.statModel:
 *   stat = base * 1.083^(level-1) * rankMul * starMul, starMul = 1 + 0.06*(stars-1)
 * The design doc's linear form is superseded by this (see data README §5.2).
 */
export function heroStats(def: HeroData, level: number, stars: number, factionBonus: number): HeroStats {
  const rankMul = def.rankMul ?? RANK_MUL[def.rarity] ?? 1;
  const starMul = 1 + 0.06 * (stars - 1);
  const mul = Math.pow(HERO_GROWTH, Math.max(0, level - 1)) * rankMul * starMul;
  return {
    hp: Math.round(def.hp * mul * (1 + factionBonus)),
    atk: Math.round(def.atk * mul * 10) / 10,
    def: Math.round(def.def * mul * 10) / 10,
  };
}

/** upgrades.json meta.heroLevelCost: round(40 * 1.09^(level-1)). */
export function levelCost(level: number): number {
  return Math.round(TUNING.levelCostBase * Math.pow(TUNING.levelCostGrowth, level - 1));
}
