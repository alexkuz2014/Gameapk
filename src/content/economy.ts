import { TUNING } from "./tuning";
import type { PowerDef, TowerDef } from "./types";

/**
 * Authored content that the balance package does not cover yet (it has no
 * towers.json / powers.json). Numbers are game-design.md §3.4/§3.5/§3.6.
 * When a towers.json lands, this file becomes its loader and nothing else moves.
 */
export const TOWERS: Record<string, TowerDef> = {
  lamppost: {
    id: "lamppost",
    name: "Lamp Post",
    cost: 25,
    costL2: 45,
    kind: "damage",
    range: 7,
    dps: 14,
    critL2: 0.1,
    desc: "Single target, long reach. The reliable one.",
  },
  bell: {
    id: "bell",
    name: "Bell",
    cost: 30,
    costL2: 55,
    kind: "slow",
    range: 5,
    slowMul: 0.65,
    stunL2: 2,
    desc: "Slows everything in earshot. Level 2 stuns on entry.",
  },
  barricade: {
    id: "barricade",
    name: "Barricade",
    cost: 20,
    costL2: 35,
    kind: "block",
    range: 2.4,
    blockHp: 400,
    blockHpL2: 900,
    thorns: 5,
    desc: "Blocks the lane. Enemies chew on it instead of the Altar.",
  },
};

export const TOWER_LIST: TowerDef[] = [TOWERS.lamppost, TOWERS.bell, TOWERS.barricade];

export const POWERS: Record<"flare" | "antitoxin", PowerDef> = {
  flare: {
    id: "flare",
    name: "Flare",
    cooldown: 20,
    radius: TUNING.flareRadius,
    desc: "Burns an 8 m circle for 3 s.",
  },
  antitoxin: {
    id: "antitoxin",
    name: "Antitoxin",
    cooldown: 45,
    desc: "Heals the squad 25% and cleanses rot.",
  },
};

/** §3.4 kill lanterns by enemy id, default TUNING.lanternPerKillDefault. */
export const LANTERN_BY_KILL: Record<string, number> = {
  rat: 3,
  runner: 2,
  spitter: 5,
  brute: 9,
  cultist: 6,
  wretch: 4,
  blight: 12,
  rat_king: 40,
  warden: 40,
  bride: 40,
  butcher: 40,
  choir: 40,
  shadow: 40,
};

/**
 * Bosses ship as kits (mechanics, phases, telegraphs) but with no body stats —
 * their HP comes from the night's wave table. These are the §4.8 body numbers.
 */
export const BOSS_BODIES: Record<
  string,
  { def: number; speed: number; radius: number; faction: string; armour: number }
> = {
  rat_king: { def: 60, speed: 1.5, radius: 1.05, faction: "beast", armour: 0 },
  warden: { def: 90, speed: 1.4, radius: 1.15, faction: "blight", armour: 0.4 },
  bride: { def: 70, speed: 1.6, radius: 1.0, faction: "blight", armour: 0 },
  butcher: { def: 80, speed: 1.3, radius: 1.2, faction: "blight", armour: 0.15 },
  choir: { def: 70, speed: 1.5, radius: 1.1, faction: "blight", armour: 0 },
  shadow: { def: 90, speed: 1.7, radius: 1.0, faction: "blight", armour: 0 },
};
