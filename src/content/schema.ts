/**
 * Shape of the machine-generated content package in src/content/data/.
 * The data owner regenerates those files with `npm run data` (tools/gen-balance.mjs);
 * nothing in this repo edits them by hand.
 */

export interface NightUnit {
  enemyId: string;
  count: number;
  hpEach: number;
  atkEach: number;
  weightEach: number;
  isBoss?: boolean;
}

export interface NightWave {
  index: number;
  agentCount: number;
  relativeThreat: number;
  units: NightUnit[];
  subWaves: number;
  waveDurationMs: number;
  spawnIntervalMs: number;
}

export interface NightData {
  id: number;
  act: number;
  actName: string;
  isBossNight: boolean;
  bossId: string | null;
  difficultyIndex: number;
  relativeThreat: number;
  waves: NightWave[];
  bossHp: number | null;
  totalEnemyHp: number;
  peakWaveHp: number;
  requiredDps: number;
  docAnchorDps: number;
  provisional?: boolean;
}

export interface NightsFile {
  meta: Record<string, unknown>;
  nights: NightData[];
}

export interface EnemyTemplate {
  id: string;
  name: string;
  hp: number;
  atk: number;
  def: number;
  speed: number;
  armor: number;
  threat: number;
  faction: string;
  behaviour: "advance" | "runner" | "ranged" | "cleave" | "aura" | "death_puddle" | "shield_fire";
  targets: string[];
  radius: number;
  range?: number;
  cleaveTargets?: number;
  aura?: { radius: number; enemyAtkBonus: number };
  deathEffect?: { type: string; radius: number; dps: number; durationMs: number };
  shield?: { hp: number; breaksOn: string };
  notes?: string;
}

export interface BossMechanic {
  id: string;
  [k: string]: unknown;
}

export interface BossKit {
  id: string;
  night: number;
  act: number;
  name: string;
  phases: { at: number; attacks: string[] }[];
  mechanic: BossMechanic;
  telegraphMs: number;
  readable: string;
  hpShareOfNight: number;
}

export interface EnemiesFile {
  meta: Record<string, unknown>;
  enemies: EnemyTemplate[];
  bosses: BossKit[];
  actMixes: Record<string, { enemyId: string; share: number }[]>;
  actNames: Record<string, string>;
}

export interface HeroSkill {
  id: string;
  name: string;
  type: string;
  target: string;
  mult?: number;
  cooldownMs?: number;
  durationMs?: number;
  scaling?: string;
}

export interface HeroData {
  id: string;
  name: string;
  rarity: "SR" | "SSR" | "UR";
  faction: string;
  role: string;
  unlockNight: number;
  atk: number;
  hp: number;
  def: number;
  skills: HeroSkill[];
  rankMul: number;
}

export interface HeroesFile {
  meta: {
    version: number;
    statModel: { growthPerLevel: number; starMul: string; rankMul: Record<string, number>; [k: string]: unknown };
    [k: string]: unknown;
  };
  heroes: HeroData[];
}

export interface BuildingLevelEffect {
  effects?: Record<string, number>;
  productionPerDay?: number;
  resource?: string;
  description?: string;
  output?: { base: number; growth: number };
}

export interface BuildingLevel {
  level: number;
  costGrain: number;
  costTimber: number;
  crew: number;
  requiresWardLevel: number;
  requiresNight: number;
  effect: BuildingLevelEffect;
}

export interface BuildingData {
  id: string;
  name: string;
  role: string;
  unlockNight: number;
  maxLevel: number;
  crewCost: number;
  costModel: { kind: string; baseGrain: number; growth: number; timberRatio: number };
  levels: BuildingLevel[];
}

export interface BuildingsFile {
  meta: Record<string, unknown>;
  buildings: BuildingData[];
}

export interface ResearchNode {
  id: string;
  branch: string;
  branchName: string;
  tier: number;
  requiresNodes: string[];
  effectId: string;
  label: string;
  effect: { stat: string; pct: number };
  costStudy: number;
  prestigeSafe: boolean;
}

export interface UpgradesFile {
  meta: {
    studyPerNight: number;
    studyPerBoss: number;
    heroLevelCost: string;
    shardsPerStar: string;
    [k: string]: unknown;
  };
  research: ResearchNode[];
  prestige: Record<string, unknown>;
}

export interface MiniGameConfig {
  id: string;
  name: string;
  status: "launch" | "stretch";
  oilCost: number;
  sessionTargetMs: [number, number];
  rules: Record<string, unknown>;
  reward: Record<string, { formula: string; params: Record<string, number> } | string | number>;
  designNote: string;
}

export interface MiniGamesFile {
  meta: Record<string, unknown>;
  minigames: MiniGameConfig[];
}
