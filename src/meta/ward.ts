import {
  BUILDING_BY_ID,
  BUILDING_LIST,
  HERO_DATA,
  RESEARCH,
  buildingEffects,
  buildingLevel,
  nightData,
  productionPerDay,
} from "../content";
import { TUNING } from "../content/tuning";
import type { CurrencyId } from "../content/types";
import type { BuildingData, HeroData } from "../content/schema";
import { forecastNight, type NightForecast } from "../sim/director";
import { heroStats, levelCost, squadFactionBonus } from "../sim/combat";
import { nightSeed } from "../sim/rng";
import type { NightResult, SquadMember } from "../sim/night";
import type { SaveState } from "../save/schema";

export type Cost = Partial<Record<CurrencyId, number>>;

export const DEFAULT_SQUAD_SIZE = 3;

export function wardLevel(save: SaveState): number {
  return Math.max(1, save.buildings.ward_hall ?? 1);
}

function wardEffect(save: SaveState, key: string): number {
  return buildingEffects("ward_hall", wardLevel(save))[key] ?? 0;
}

export function heroLevelCap(save: SaveState): number {
  return wardEffect(save, "heroLevelCap") || 10;
}

export function altarMaxHp(save: SaveState): number {
  return wardEffect(save, "altarHp") || 100;
}

export function crewsAvailable(save: SaveState): number {
  return wardEffect(save, "crews") || 1;
}

export function squadSize(save: SaveState): number {
  return buildingEffects("barracks", save.buildings.barracks ?? 0).squadSize ?? DEFAULT_SQUAD_SIZE;
}

export function towerDamageBonus(save: SaveState): number {
  return buildingEffects("watchtower", save.buildings.watchtower ?? 0).towerDamagePct ?? 0;
}

export function globalDamageBonus(save: SaveState): number {
  return buildingEffects("scriptorium", save.buildings.scriptorium ?? 0).globalPct ?? 0;
}

export function buildCostReduction(save: SaveState): number {
  return buildingEffects("cellar", save.buildings.cellar ?? 0).buildCostReductionPct ?? 0;
}

export function infirmaryBonus(save: SaveState): number {
  return buildingEffects("infirmary", save.buildings.infirmary ?? 0).heroStartHpPct ?? 0;
}

export function unlockedHeroes(save: SaveState): HeroData[] {
  return HERO_DATA.filter((h) => save.night >= h.unlockNight && save.heroes[h.id]);
}

export function squadDefs(save: SaveState): HeroData[] {
  return unlockedHeroes(save).slice(0, squadSize(save));
}

/** Flatten the roster into simulation-ready squad members, faction bonus applied. */
export function squadFor(save: SaveState): SquadMember[] {
  const defs = squadDefs(save);
  const bonus = squadFactionBonus(defs.map((d) => d.faction as never));
  return defs.map((def) => {
    const owned = save.heroes[def.id] ?? { level: 1, stars: 1 };
    const level = Math.min(owned.level, heroLevelCap(save));
    const stats = heroStats(def, level, owned.stars, bonus);
    return {
      id: def.id,
      defId: def.id,
      name: def.name,
      faction: def.faction as never,
      role: def.role,
      level,
      stars: owned.stars,
      hp: stats.hp,
      atk: stats.atk,
      def: stats.def,
      range: roleRange(def.role),
      interval: roleInterval(def.role),
      skillMul: 1,
      skills: def.skills,
    };
  });
}

/** Reach and cadence by role — engine-side, refined by the heroes/AI seam. */
export function roleRange(role: string): number {
  if (role === "tank") return 2.8;
  if (role === "support" || role === "healer") return 6.5;
  return 7.5;
}

export function roleInterval(role: string): number {
  if (role === "tank") return 1.2;
  if (role === "support" || role === "healer") return 1.15;
  return 1.05;
}

export function squadFactionBonusOf(save: SaveState): number {
  return squadFactionBonus(squadDefs(save).map((d) => d.faction as never));
}

export function startLanterns(save: SaveState): number {
  return TUNING.lanternStartBase + TUNING.lanternPerWardLevel * wardLevel(save);
}

export function nightSetup(save: SaveState) {
  return {
    night: save.night,
    seed: nightSeed(save.wardSeed, save.night),
    squad: squadFor(save),
    altarMaxHp: altarMaxHp(save),
    startLanterns: startLanterns(save),
    watchtowerLevel: save.buildings.watchtower ?? 0,
    infirmaryLevel: save.buildings.infirmary ?? 0,
    towerBonus: towerDamageBonus(save) + globalDamageBonus(save),
  };
}

export function forecastFor(save: SaveState): NightForecast {
  return forecastNight(save.night);
}

/** Squad DPS readout for the briefing; mirrors NightSim.currentDps() without towers. */
export function squadDps(save: SaveState): number {
  let dps = 0;
  const global = 1 + globalDamageBonus(save);
  for (const h of squadFor(save)) dps += ((h.atk * h.skillMul) / h.interval) * global;
  return Math.round(dps);
}

/** DPS the starting lanterns can buy in lamps, on top of the squad. */
export function affordableTowerDps(save: SaveState): number {
  const lamps = Math.floor(startLanterns(save) / 25);
  const bonus = 1 + towerDamageBonus(save) + globalDamageBonus(save);
  return Math.round(lamps * 14 * bonus);
}

// ------------------------------------------------------------------- economy

export function addResources(save: SaveState, delta: Cost, _source?: string): void {
  for (const [k, v] of Object.entries(delta)) {
    if (!v) continue;
    const id = k as CurrencyId;
    save.resources[id] = (save.resources[id] ?? 0) + v;
    save.ledger.earned[id] = (save.ledger.earned[id] ?? 0) + v;
  }
}

export function canAfford(save: SaveState, cost: Cost): boolean {
  return Object.entries(cost).every(([k, v]) => (save.resources[k as CurrencyId] ?? 0) >= (v ?? 0));
}

export function pay(save: SaveState, cost: Cost, _sink?: string): boolean {
  if (!canAfford(save, cost)) return false;
  for (const [k, v] of Object.entries(cost)) {
    if (!v) continue;
    const id = k as CurrencyId;
    save.resources[id] -= v;
    save.ledger.spent[id] = (save.ledger.spent[id] ?? 0) + v;
  }
  return true;
}

/** buildings.json: the cost of the *next* level, discounted by the Cellar. */
export function buildingCostFor(save: SaveState, id: string): Cost {
  const def = BUILDING_BY_ID[id];
  if (!def) return {};
  const current = save.buildings[id] ?? 0;
  const next = buildingLevel(id, current + 1);
  if (!next) return {};
  const disc = 1 - buildCostReduction(save);
  return {
    grain: Math.round(next.costGrain * disc),
    timber: Math.round(next.costTimber * disc),
  };
}

/**
 * buildings.json gates every level of a building one Ward Hall level above itself
 * ("requiresWardLevel: level+1"). Read literally that makes the Hall the only
 * thing a dawn can ever buy for the first three nights, which kills rule R3 (two
 * defensible choices every dawn). The design's own wording is "Ward Hall: level
 * cap for all" (§5.1), so the gate is applied with one level of slack: no
 * building may stand more than one level above the Hall.
 */
export function buildingGateReason(save: SaveState, id: string): string | null {
  const def = BUILDING_BY_ID[id];
  const current = save.buildings[id] ?? 0;
  const next = buildingLevel(id, current + 1);
  if (!def) return "No such building.";
  if (!next) return "Fully built.";
  if (save.night < def.unlockNight) return `Unlocks at night ${def.unlockNight}.`;
  const gate = Math.max(1, next.requiresWardLevel - 1);
  if (id !== "ward_hall" && wardLevel(save) < gate) {
    return `Needs Ward Hall ${gate}.`;
  }
  return null;
}

export interface BuildResult {
  ok: boolean;
  reason?: string;
}

export function buildsLeft(save: SaveState): number {
  return Math.max(0, crewsAvailable(save) - save.buildsThisDawn);
}

export function build(save: SaveState, id: string): BuildResult {
  const gate = buildingGateReason(save, id);
  if (gate) return { ok: false, reason: gate };
  if (buildsLeft(save) <= 0) return { ok: false, reason: "No crews left this dawn." };
  const cost = buildingCostFor(save, id);
  if (!pay(save, cost, "build")) return { ok: false, reason: "Not enough resources." };
  save.buildings[id] = (save.buildings[id] ?? 0) + 1;
  save.buildsThisDawn += 1;
  return { ok: true };
}

export function availableBuildings(save: SaveState): BuildingData[] {
  return BUILDING_LIST.filter((b) => save.night >= b.unlockNight);
}

export interface LevelResult {
  ok: boolean;
  cost: number;
  reason?: string;
}

export function heroLevel(save: SaveState, id: string): number {
  return save.heroes[id]?.level ?? 1;
}

export function heroLevelUpCost(save: SaveState, id: string): number {
  return levelCost(heroLevel(save, id));
}

export function levelHero(save: SaveState, id: string): LevelResult {
  if (!save.heroes[id]) return { ok: false, cost: 0, reason: "Not in the roster yet." };
  const level = heroLevel(save, id);
  const cap = heroLevelCap(save);
  const cost = heroLevelUpCost(save, id);
  if (level >= cap) return { ok: false, cost, reason: `Capped at ${cap}. Raise the Ward Hall.` };
  if ((save.resources.antitoxin ?? 0) < cost) return { ok: false, cost, reason: "Not enough Antitoxin." };
  pay(save, { antitoxin: cost }, "heroLevels");
  save.heroes[id].level = level + 1;
  return { ok: true, cost };
}

/** upgrades.json research, kept for the next wave; the dawn screen shows the count. */
export function researchCount(): number {
  return RESEARCH.length;
}

export interface Loot {
  grain: number;
  timber: number;
  herbs: number;
  silver: number;
  antitoxin: number;
  shards: number;
  oil: number;
  study: number;
  lanternSilver: number;
}

/**
 * §6.2 night loot. Anchors at night 1 are the design doc row (120 Grain / 66
 * Timber / 40 Herbs / 40 Silver / 60 Antitoxin / 1 Shard) grown by 1.30^(n-1),
 * with ±10% deterministic variance so a night's take is not identical twice.
 */
export function nightLoot(night: number, result: NightResult, seed: number): Loot {
  const growth = Math.pow(TUNING.nightLootGrowth, night - 1);
  const roll = 0.9 + ((seed >>> 8) % 2000) / 10000;
  const outcomeMul = result.outcome === "clear" ? 1 : result.outcome === "held" ? 0.6 : 0.4;
  const mul = growth * roll * outcomeMul;
  const lanternSilver = result.outcome === "clear" ? Math.min(result.lanternsLeft, TUNING.lanternSilverCap) : 0;
  const base = TUNING.nightLootBaseGrain;
  return {
    grain: Math.round(base * mul),
    timber: Math.round(base * 0.55 * mul),
    herbs: Math.round(base * 0.33 * mul),
    silver: Math.round(base * 0.33 * mul) + lanternSilver,
    antitoxin: Math.round(base * 0.5 * mul),
    shards: result.outcome === "clear" ? 1 + Math.floor((night - 1) / 4) : 0,
    oil: result.outcome === "clear" ? 2 : 1,
    study: result.outcome === "clear" ? 1 + (nightData(night).isBossNight ? 1 : 0) : 0,
    lanternSilver,
  };
}

export interface NightApply {
  loot: Loot;
  dayAdvanced: boolean;
  advancedTo: number;
  income: Cost;
  joined: HeroData[];
}

export function applyNightResult(save: SaveState, result: NightResult): NightApply {
  const seed = nightSeed(save.wardSeed, save.night);
  const loot = nightLoot(save.night, result, seed);
  addResources(
    save,
    {
      grain: loot.grain,
      timber: loot.timber,
      herbs: loot.herbs,
      silver: loot.silver,
      antitoxin: loot.antitoxin,
      shards: loot.shards,
      oil: loot.oil,
      study: loot.study,
    },
    "night",
  );
  save.stats.runs += 1;
  save.stats.kills += result.kills;
  if (result.outcome === "clear") save.stats.clears += 1;
  else if (result.outcome === "held") save.stats.held += 1;
  else save.stats.routs += 1;

  if (result.outcome === "rout") {
    return { loot, dayAdvanced: false, advancedTo: save.night, income: {}, joined: [] };
  }

  save.day += 1;
  save.stats.bestNight = Math.max(save.stats.bestNight, save.night);
  const dayIncome = income(save);
  addResources(save, dayIncome, "day");
  save.night += 1;
  save.dawnPending = true;
  save.buildsThisDawn = 0;
  const joined = unlockNewHeroes(save);
  return { loot, dayAdvanced: true, advancedTo: save.night, income: dayIncome, joined };
}

/** §6 building income: productionPerDay at the building's level. */
export function income(save: SaveState): Cost {
  const out: Cost = {};
  for (const def of BUILDING_LIST) {
    const level = save.buildings[def.id] ?? 0;
    if (level <= 0) continue;
    const perDay = productionPerDay(def.id, level);
    if (!perDay) continue;
    const resource = buildingLevel(def.id, level)?.effect.resource;
    const id: CurrencyId =
      resource === "herb" ? "herbs" : resource === "timber" ? "timber" : resource === "grain" ? "grain" : "grain";
    out[id] = (out[id] ?? 0) + perDay;
  }
  const globalBonus = 1 + globalDamageBonus(save);
  for (const k of Object.keys(out) as CurrencyId[]) out[k] = Math.round((out[k] ?? 0) * globalBonus);
  return out;
}

/** Heroes join as the ward survives to their night. */
export function unlockNewHeroes(save: SaveState): HeroData[] {
  const joined: HeroData[] = [];
  for (const def of HERO_DATA) {
    if (save.night >= def.unlockNight && !save.heroes[def.id]) {
      save.heroes[def.id] = { level: 1, stars: 1 };
      joined.push(def);
    }
  }
  return joined;
}

export interface RelaunchSummary {
  night: number;
  day: number;
  dawnPending: boolean;
  headline: string;
  detail: string;
}

/**
 * Nothing resolves by real time (rule R1). Relaunching resumes on the exact night
 * the ward stopped on; the count that moves is nights survived, never elapsed time.
 */
export function relaunchSummary(save: SaveState): RelaunchSummary {
  const data = nightData(save.night);
  const headline = save.dawnPending
    ? `Dawn after Night ${save.night - 1}`
    : `Night ${save.night} — ${data.actName}`;
  const detail = save.dawnPending
    ? `The ward held. ${save.day} night${save.day === 1 ? "" : "s"} survived. Nothing was built while you were away.`
    : `Night ${save.night} is waiting. ${save.day} night${save.day === 1 ? "" : "s"} survived.`;
  return { night: save.night, day: save.day, dawnPending: save.dawnPending, headline, detail };
}

export function todayIncomeLabel(save: SaveState): string {
  const inc = income(save);
  const parts = Object.entries(inc).map(([k, v]) => `${v} ${k}`);
  return parts.length ? parts.join(" · ") : "no production yet";
}
