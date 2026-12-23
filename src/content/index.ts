import nightsJson from "./data/nights.json" with { type: "json" };
import enemiesJson from "./data/enemies.json" with { type: "json" };
import heroesJson from "./data/heroes.json" with { type: "json" };
import buildingsJson from "./data/buildings.json" with { type: "json" };
import upgradesJson from "./data/upgrades.json" with { type: "json" };
import minigamesJson from "./data/minigames.json" with { type: "json" };

import type {
  BossKit,
  BuildingData,
  BuildingLevel,
  EnemyTemplate,
  HeroData,
  MiniGameConfig,
  NightData,
  NightWave,
  ResearchNode,
} from "./schema";

export * from "./types";
export * from "./tuning";
export * from "./economy";
export type * from "./schema";

const nights = nightsJson as unknown as { meta: Record<string, unknown>; nights: NightData[] };
const enemies = enemiesJson as unknown as {
  meta: Record<string, unknown>;
  enemies: EnemyTemplate[];
  bosses: BossKit[];
  actMixes: Record<string, { enemyId: string; share: number }[]>;
  actNames: Record<string, string>;
};
const heroes = heroesJson as unknown as {
  meta: { statModel: { growthPerLevel: number; rankMul: Record<string, number> } };
  heroes: HeroData[];
};
const buildings = buildingsJson as unknown as { meta: Record<string, unknown>; buildings: BuildingData[] };
const upgrades = upgradesJson as unknown as {
  meta: { studyPerNight: number; studyPerBoss: number; heroLevelCost: string; shardsPerStar: string };
  research: ResearchNode[];
  prestige: Record<string, unknown>;
};
const minigames = minigamesJson as unknown as { meta: Record<string, unknown>; minigames: MiniGameConfig[] };

export const NIGHTS: NightData[] = nights.nights;
export const LAST_NIGHT = NIGHTS.length;

export const HERO_DATA: HeroData[] = heroes.heroes;
export const HERO_BY_ID: Record<string, HeroData> = Object.fromEntries(HERO_DATA.map((h) => [h.id, h]));
export const HERO_GROWTH: number = heroes.meta.statModel.growthPerLevel;
export const RANK_MUL: Record<string, number> = heroes.meta.statModel.rankMul ?? { SR: 1, SSR: 1.18, UR: 1.38 };

export const ENEMY_LIST: EnemyTemplate[] = enemies.enemies;
export const ENEMY_BY_ID: Record<string, EnemyTemplate> = Object.fromEntries(
  enemies.enemies.map((e) => [e.id, e]),
);
export const BOSS_BY_ID: Record<string, BossKit> = Object.fromEntries(enemies.bosses.map((b) => [b.id, b]));
export const ACT_NAMES = enemies.actNames;

export const BUILDING_LIST: BuildingData[] = buildings.buildings;
export const BUILDING_BY_ID: Record<string, BuildingData> = Object.fromEntries(
  buildings.buildings.map((b) => [b.id, b]),
);

export const RESEARCH: ResearchNode[] = upgrades.research;
export const UPGRADE_META = upgrades.meta;
export const PRESTIGE = upgrades.prestige;

export const MINIGAME_CONFIG: MiniGameConfig[] = minigames.minigames;
export const MINIGAME_CONFIG_BY_ID: Record<string, MiniGameConfig> = Object.fromEntries(
  minigames.minigames.map((m) => [m.id, m]),
);

/** Night content for `n`, clamped to the authored 30 (prestige generation is next wave). */
export function nightData(n: number): NightData {
  const clamped = Math.max(1, Math.min(LAST_NIGHT, Math.floor(n)));
  return NIGHTS[clamped - 1];
}

/** §4.7 briefing threshold, straight from the data package. */
export function requiredDpsFor(night: number): number {
  return nightData(night).requiredDps;
}

export function buildingLevel(id: string, level: number): BuildingLevel | undefined {
  const def = BUILDING_BY_ID[id];
  if (!def || level <= 0) return undefined;
  return def.levels[Math.min(def.levels.length, level) - 1];
}

/**
 * The effect block for a building at a level, flattened: e.g. ward_hall L3 ->
 * { heroLevelCap, altarHp, crews }.
 */
export function buildingEffects(id: string, level: number): Record<string, number> {
  return buildingLevel(id, level)?.effect.effects ?? {};
}

export function productionPerDay(id: string, level: number): number {
  return buildingLevel(id, level)?.effect.productionPerDay ?? 0;
}

/** Triage config read from minigames.json so the rules are data, not prose. */
export const TRIAGE_RULES = MINIGAME_CONFIG_BY_ID.triage.rules as {
  slots: number;
  failOnSlotsFull: boolean;
  matchSize: number;
  stages: {
    count: number;
    cardsByStage: { from: number; to: number; curve: string };
    typesByStage: { from: number; to: number };
    layersByStage: { from: number; to: number };
  };
  helpers: Record<string, { stock: number; refillPerStageCleared: number }>;
};

export const TRIAGE_REWARD = MINIGAME_CONFIG_BY_ID.triage.reward as {
  shards: { formula: string; params: { base: number; perUnit: number } };
  antitoxin: { formula: string; params: { base: number } };
  relicOnStage: number;
};

/** Wave plan helper shared by the director and the briefing forecast. */
export function waveUnits(wave: NightWave): { enemyId: string; hpEach: number; atkEach: number; count: number }[] {
  return wave.units.map((u) => ({ enemyId: u.enemyId, hpEach: u.hpEach, atkEach: u.atkEach, count: u.count }));
}
