import {
  BUILDING_BY_ID,
  BUILDING_LIST,
  HERO_DATA,
  LAST_NIGHT,
  PRESTIGE,
  RESEARCH,
  UPGRADE_META,
  buildingEffects,
  buildingLevel,
  nightData,
  productionPerDay,
} from "../content";
import { TUNING } from "../content/tuning";
import type { CurrencyId } from "../content/types";
import type { BuildingData, HeroData, ResearchNode } from "../content/schema";
import { forecastNight, type NightForecast } from "../sim/director";
import { heroStats, levelCost, squadFactionBonus } from "../sim/combat";
import { Rng, nightSeed } from "../sim/rng";
import type { NightResult, SquadMember } from "../sim/night";
import { newSave, type SaveState } from "../save/schema";

import gearJson from "../content/data/gear.json" with { type: "json" };
import relicsJson from "../content/data/relics.json" with { type: "json" };
import progressionJson from "../content/data/progression.json" with { type: "json" };

export type Cost = Partial<Record<CurrencyId, number>>;

export const DEFAULT_SQUAD_SIZE = 3;

// --------------------------------------------------------------------- data

/**
 * Every stat an authored effect may carry. All of them resolve into fields the
 * night already reads (`NightSetup` + `SquadMember`) or into the dawn economy,
 * so a relic can never quietly change something the player cannot see.
 */
export type StatKey =
  | "atkPct"
  | "hpPct"
  | "defPct"
  | "speedPct"
  | "critPct"
  | "towerDmgPct"
  | "altarHpPct"
  | "altarHpFlat"
  | "lanternFlat"
  | "harvestPct"
  | "lootPct"
  | "studyFlat"
  | "crewFlat"
  | "oilFlat"
  | "infectionGainPct"
  | "infectionGainFlat"
  | "buildCostPct"
  | "heroLevelCostPct";

export type StatBlock = Partial<Record<StatKey, number>>;
export type WardModifiers = Record<StatKey, number>;

const STAT_KEYS: StatKey[] = [
  "atkPct",
  "hpPct",
  "defPct",
  "speedPct",
  "critPct",
  "towerDmgPct",
  "altarHpPct",
  "altarHpFlat",
  "lanternFlat",
  "harvestPct",
  "lootPct",
  "studyFlat",
  "crewFlat",
  "oilFlat",
  "infectionGainPct",
  "infectionGainFlat",
  "buildCostPct",
  "heroLevelCostPct",
];

export function emptyModifiers(): WardModifiers {
  const out = {} as WardModifiers;
  for (const k of STAT_KEYS) out[k] = 0;
  return out;
}

function addBlock(into: WardModifiers, block: StatBlock | undefined): WardModifiers {
  if (!block) return into;
  for (const [k, v] of Object.entries(block)) {
    if (!v) continue;
    into[k as StatKey] = (into[k as StatKey] ?? 0) + v;
  }
  return into;
}

export interface GearSlotData {
  id: string;
  name: string;
  stat: string;
  blurb: string;
}

export interface GearTierData {
  tier: number;
  name: string;
  workshopLevel: number;
  costSilver: number;
  costTimber: number;
  dropActs: number[];
  dropWeight: number;
}

export interface GearItemData {
  id: string;
  slot: string;
  tier: number;
  name: string;
  stats: StatBlock;
  blurb: string;
}

interface GearFile {
  meta: {
    slots: GearSlotData[];
    tiers: GearTierData[];
    drops: { fragmentChance: number; pityNights: number; dupSilver: number };
  };
  items: GearItemData[];
}

export interface RelicSetData {
  id: string;
  name: string;
  blurb: string;
  bonus3: StatBlock;
  bonus6: StatBlock;
}

export interface RelicData {
  id: string;
  name: string;
  set: string | null;
  rarity: string;
  stats: StatBlock;
  blurb: string;
}

interface RelicFile {
  meta: {
    maxLevel: number;
    levelStep: number;
    drops: { relicChance: number; pityNights: number; upgradeSilver: number };
    rarities: { id: string; name: string; weight: number; fromAct: number }[];
  };
  sets: RelicSetData[];
  relics: RelicData[];
}

export interface AshNodeData {
  id: string;
  name: string;
  cost: number;
  requires: string[];
  stats: StatBlock;
  blurb: string;
}

export interface EchoCardData {
  id: string;
  name: string;
  blurb: string;
  stats: StatBlock;
}

interface ProgressionFile {
  meta: {
    research: { gateBuilding: string; scriptoriumLevelPerTier: number; keepBranchOnReckoning: string };
    study: { perNightBase: number; perNightGrowth: number; perBossFlat: number };
    workers: { outputBonus: number; firstPool: number; poolPerAct: number; poolCap: number; infirmaryRelief: number };
    infection: {
      gainBase: number;
      gainPerNightDiv: number;
      cap: number;
      herbsPerPoint: number;
      maxBurnPerDawn: number;
      squadHpPenaltyScale: number;
      start: number;
    };
    stockpile: { nightGrowth: number; caps: Record<string, number>; perCellarLevel: number; crateCapShare: number };
    echo: { cards: EchoCardData[] };
    ash: { nodes: AshNodeData[] };
  };
}

const GEAR = gearJson as unknown as GearFile;
const RELICS = relicsJson as unknown as RelicFile;
const PROG = progressionJson as unknown as ProgressionFile;

export const GEAR_SLOTS: GearSlotData[] = GEAR.meta.slots;
export const GEAR_TIERS: GearTierData[] = GEAR.meta.tiers;
export const GEAR_ITEMS: GearItemData[] = GEAR.items;
export const GEAR_BY_ID: Record<string, GearItemData> = Object.fromEntries(GEAR.items.map((i) => [i.id, i]));
export const RELIC_SETS: RelicSetData[] = RELICS.sets;
export const RELICS_LIST: RelicData[] = RELICS.relics;
export const RELIC_BY_ID: Record<string, RelicData> = Object.fromEntries(RELICS.relics.map((r) => [r.id, r]));
export const RELIC_MAX_LEVEL = RELICS.meta.maxLevel;
export const ECHO_CARDS: EchoCardData[] = PROG.meta.echo.cards;
export const ASH_NODES: AshNodeData[] = PROG.meta.ash.nodes;
export const PROGRESSION = PROG.meta;

// ---------------------------------------------------------------- modifiers

/**
 * upgrades.json `effect` blocks use their own stat vocabulary. Each one is
 * translated here into an engine channel, once, in the open:
 *   hp            -> squad HP
 *   poisonResist  -> squad DEF (the plague's damage is mitigated)
 *   antitoxinHeal -> squad HP at half weight (the heal pool the squad stands on)
 *   towerDamage   -> tower damage
 *   fireDuration  -> tower damage at 2% per extra second of burn
 *   crews         -> build crews
 *   grainProduction -> production
 *   loot          -> night loot
 *   oilPerNight   -> Lamp Oil per night
 */
const RESEARCH_CHANNELS: Record<string, { stat: StatKey; scale: number }> = {
  hp: { stat: "hpPct", scale: 1 },
  poisonResist: { stat: "defPct", scale: 1 },
  antitoxinHeal: { stat: "hpPct", scale: 0.5 },
  towerDamage: { stat: "towerDmgPct", scale: 1 },
  fireDuration: { stat: "towerDmgPct", scale: 0.02 },
  crews: { stat: "crewFlat", scale: 1 },
  grainProduction: { stat: "harvestPct", scale: 1 },
  loot: { stat: "lootPct", scale: 1 },
  oilPerNight: { stat: "oilFlat", scale: 1 },
};

function researchBlock(node: ResearchNode): StatBlock {
  // upgrades.json types the block as { stat, pct }; the flat-valued nodes
  // (fireDuration, crews, oilPerNight) carry `flat` instead at runtime.
  const effect = node.effect as unknown as { stat: string; pct?: number; flat?: number };
  const channel = RESEARCH_CHANNELS[effect.stat];
  if (!channel) return {};
  const raw = effect.pct ?? effect.flat ?? 0;
  return { [channel.stat]: raw * channel.scale };
}

export function researchNode(id: string): ResearchNode | undefined {
  return RESEARCH.find((n) => n.id === id);
}

export function hasResearch(save: SaveState, id: string): boolean {
  return save.research.includes(id);
}

/** Owned relics plus the set bonuses their count earns. */
export function relicCounts(save: SaveState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of Object.keys(save.relics)) {
    const relic = RELIC_BY_ID[id];
    if (!relic?.set) continue;
    out[relic.set] = (out[relic.set] ?? 0) + 1;
  }
  return out;
}

export function activeEchoCard(save: SaveState): EchoCardData | null {
  if (save.echo <= 0) return null;
  return ECHO_CARDS[Math.min(ECHO_CARDS.length, save.echo) - 1] ?? null;
}

/** Everything that is true of the whole ward tonight: research, relics, ashes, Echo. */
export function globalModifiers(save: SaveState): WardModifiers {
  const mods = emptyModifiers();
  for (const id of save.research) {
    const node = researchNode(id);
    if (node) addBlock(mods, researchBlock(node));
  }
  for (const [id, level] of Object.entries(save.relics)) {
    const relic = RELIC_BY_ID[id];
    if (!relic || level <= 0) continue;
    const mul = 1 + RELICS.meta.levelStep * (Math.min(RELIC_MAX_LEVEL, level) - 1);
    const scaled: StatBlock = {};
    for (const [k, v] of Object.entries(relic.stats)) scaled[k as StatKey] = (v ?? 0) * mul;
    addBlock(mods, scaled);
  }
  const counts = relicCounts(save);
  for (const set of RELIC_SETS) {
    const n = counts[set.id] ?? 0;
    if (n >= 3) addBlock(mods, set.bonus3);
    if (n >= 6) addBlock(mods, set.bonus6);
  }
  for (const id of save.ashNodes) {
    const node = ASH_NODES.find((n) => n.id === id);
    if (node) addBlock(mods, node.stats);
  }
  const echo = activeEchoCard(save);
  if (echo) addBlock(mods, echo.stats);
  return mods;
}

/** A hero's own modifiers: the ward's, plus whatever that hero is wearing. */
export function heroModifiers(save: SaveState, heroId: string): WardModifiers {
  const mods = globalModifiers(save);
  const worn = save.gear.equipped[heroId] ?? {};
  for (const itemId of Object.values(worn)) {
    addBlock(mods, GEAR_BY_ID[itemId]?.stats);
  }
  return mods;
}

// -------------------------------------------------------------- ward basics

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
  const base = wardEffect(save, "altarHp") || 100;
  const mods = globalModifiers(save);
  return Math.max(1, Math.round(base * (1 + mods.altarHpPct) + mods.altarHpFlat));
}

export function crewsAvailable(save: SaveState): number {
  const base = wardEffect(save, "crews") || 1;
  return Math.max(1, base + Math.round(globalModifiers(save).crewFlat));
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

/**
 * Flatten the roster into simulation-ready squad members: faction bonus,
 * research, relics, gear, the Echo card and the plague load all land here, so
 * every one of them is visible in the briefing's HP and DPS.
 */
export function squadFor(save: SaveState): SquadMember[] {
  const defs = squadDefs(save);
  const bonus = squadFactionBonus(defs.map((d) => d.faction as never));
  const plagueMul = infectionSquadMul(save);
  return defs.map((def) => {
    const owned = save.heroes[def.id] ?? { level: 1, stars: 1 };
    const level = Math.min(owned.level, heroLevelCap(save));
    const stats = heroStats(def, level, owned.stars, bonus);
    const mods = heroModifiers(save, def.id);
    // Extra crit chance only pays the margin above the engine's flat 5% base:
    // critMul 1.5, so +6% crit is worth +3% expected damage.
    const critValue = 1 + mods.critPct * (TUNING.critMul - 1);
    return {
      id: def.id,
      defId: def.id,
      name: def.name,
      faction: def.faction as never,
      role: def.role,
      level,
      stars: owned.stars,
      hp: Math.round(stats.hp * (1 + mods.hpPct) * plagueMul),
      atk: Math.round(stats.atk * (1 + mods.atkPct) * critValue * 10) / 10,
      def: Math.round(stats.def * (1 + mods.defPct) * 10) / 10,
      range: roleRange(def.role),
      interval: Math.round((roleInterval(def.role) / (1 + mods.speedPct)) * 1000) / 1000,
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
  const base = TUNING.lanternStartBase + TUNING.lanternPerWardLevel * wardLevel(save);
  return Math.max(0, Math.round(base + globalModifiers(save).lanternFlat));
}

export function nightSetup(save: SaveState) {
  const mods = globalModifiers(save);
  return {
    night: save.night,
    seed: nightSeed(save.wardSeed, save.night),
    squad: squadFor(save),
    altarMaxHp: altarMaxHp(save),
    startLanterns: startLanterns(save),
    watchtowerLevel: save.buildings.watchtower ?? 0,
    infirmaryLevel: save.buildings.infirmary ?? 0,
    towerBonus: towerDamageBonus(save) + globalDamageBonus(save) + mods.towerDmgPct,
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
  const bonus = 1 + towerDamageBonus(save) + globalDamageBonus(save) + globalModifiers(save).towerDmgPct;
  return Math.round(lamps * 14 * bonus);
}

// ------------------------------------------------------------------ research

function studyIncome(save: SaveState, night: number, isBossNight: boolean): number {
  // Relics and ash nodes that pay Study do so through globalModifiers.
  const flat = globalModifiers(save).studyFlat;
  const s = PROG.meta.study;
  const base = s.perNightBase * Math.pow(s.perNightGrowth, Math.max(0, night - 1));
  return Math.max(0, Math.round(base + (isBossNight ? s.perBossFlat : 0) + flat));
}

export interface ResearchView {
  node: ResearchNode;
  owned: boolean;
  cost: number;
  gate: string | null;
}

/** The Scriptorium gates research by tier; the tree never duplicates a building. */
export function researchGateReason(save: SaveState, node: ResearchNode): string | null {
  if (hasResearch(save, node.id)) return "Already known.";
  const gate = PROG.meta.research;
  const need = node.tier * gate.scriptoriumLevelPerTier;
  const level = save.buildings[gate.gateBuilding] ?? 0;
  if (level < need) return `Needs ${BUILDING_BY_ID[gate.gateBuilding]?.name ?? gate.gateBuilding} ${need}.`;
  for (const req of node.requiresNodes) {
    if (!hasResearch(save, req)) {
      const parent = researchNode(req);
      return `After ${parent?.label ?? req}.`;
    }
  }
  if ((save.resources.study ?? 0) < node.costStudy) return `Needs ${node.costStudy} Study.`;
  return null;
}

export function researchView(save: SaveState): ResearchView[] {
  return RESEARCH.map((node) => ({
    node,
    owned: hasResearch(save, node.id),
    cost: node.costStudy,
    gate: researchGateReason(save, node),
  }));
}

export interface ResearchResult {
  ok: boolean;
  reason?: string;
}

export function buyResearch(save: SaveState, id: string): ResearchResult {
  const node = researchNode(id);
  if (!node) return { ok: false, reason: "No such node." };
  const gate = researchGateReason(save, node);
  if (gate) return { ok: false, reason: gate };
  if (!pay(save, { study: node.costStudy }, "research")) return { ok: false, reason: "Not enough Study." };
  save.research.push(id);
  return { ok: true };
}

export function researchSummaryLabel(node: ResearchNode): string {
  return node.label;
}

// ---------------------------------------------------------------------- gear

export function gearItem(id: string): GearItemData | undefined {
  return GEAR_BY_ID[id];
}

export function gearTier(tier: number): GearTierData | undefined {
  return GEAR_TIERS.find((t) => t.tier === tier);
}

/** The Workshop unlocks tier 1/2/3 at the levels buildings.json authors. */
export function gearTierGate(save: SaveState, tier: number): string | null {
  const def = gearTier(tier);
  if (!def) return "No such tier.";
  const level = save.buildings.workshop ?? 0;
  if (level < def.workshopLevel) {
    return `Needs Workshop ${def.workshopLevel}.`;
  }
  return null;
}

export function gearCraftCost(item: GearItemData): Cost {
  const tier = gearTier(item.tier);
  if (!tier) return {};
  return { silver: tier.costSilver, timber: tier.costTimber };
}

export interface GearResult {
  ok: boolean;
  reason?: string;
}

export function craftGear(save: SaveState, itemId: string): GearResult {
  const item = gearItem(itemId);
  if (!item) return { ok: false, reason: "No such item." };
  const gate = gearTierGate(save, item.tier);
  if (gate) return { ok: false, reason: gate };
  const cost = gearCraftCost(item);
  if (!pay(save, cost, "craft")) return { ok: false, reason: "Not enough Silver." };
  addGear(save, itemId);
  return { ok: true };
}

/** Drops and crafts land in the bag; the player decides who wears them. */
export function addGear(save: SaveState, itemId: string): void {
  save.gear.bag.push(itemId);
}

export function equippedFor(save: SaveState, heroId: string, slot: string): string | null {
  return save.gear.equipped[heroId]?.[slot] ?? null;
}

export function equipGear(save: SaveState, heroId: string, itemId: string): GearResult {
  const item = gearItem(itemId);
  if (!item) return { ok: false, reason: "No such item." };
  const idx = save.gear.bag.indexOf(itemId);
  if (idx < 0) return { ok: false, reason: "Not in the bag." };
  if (!save.heroes[heroId]) return { ok: false, reason: "Not in the roster." };
  save.gear.bag.splice(idx, 1);
  save.gear.equipped[heroId] = save.gear.equipped[heroId] ?? {};
  const previous = save.gear.equipped[heroId][item.slot];
  if (previous) save.gear.bag.push(previous);
  save.gear.equipped[heroId][item.slot] = itemId;
  return { ok: true };
}

export function unequipGear(save: SaveState, heroId: string, slot: string): GearResult {
  const worn = save.gear.equipped[heroId]?.[slot];
  if (!worn) return { ok: false, reason: "Nothing worn there." };
  delete save.gear.equipped[heroId][slot];
  save.gear.bag.push(worn);
  return { ok: true };
}

/** Rough worth of an item, used to pick drops that are actually an upgrade. */
export function gearScore(item: GearItemData): number {
  let score = 0;
  for (const k of ["atkPct", "hpPct", "defPct", "speedPct", "critPct"] as StatKey[]) {
    score += (item.stats[k] ?? 0) * (k === "critPct" ? 0.5 : 1);
  }
  return Math.round(score * 1000);
}

/** The item a hero wears in a slot, if any. */
export function wornItem(save: SaveState, heroId: string, slot: string): GearItemData | null {
  const id = equippedFor(save, heroId, slot);
  return id ? gearItem(id) ?? null : null;
}

// -------------------------------------------------------------------- relics

export function relicLevel(save: SaveState, id: string): number {
  return save.relics[id] ?? 0;
}

export function ownedRelics(save: SaveState): { relic: RelicData; level: number }[] {
  return RELICS_LIST.filter((r) => (save.relics[r.id] ?? 0) > 0)
    .map((relic) => ({ relic, level: save.relics[relic.id] }))
    .sort((a, b) => rarityRank(b.relic.rarity) - rarityRank(a.relic.rarity) || a.relic.name.localeCompare(b.relic.name));
}

function rarityRank(id: string): number {
  const order = RELICS.meta.rarities.map((r) => r.id);
  return order.indexOf(id);
}

export function rarityName(id: string): string {
  return RELICS.meta.rarities.find((r) => r.id === id)?.name ?? id;
}

export interface RelicPick {
  id: string;
  level: number;
  upgraded: boolean;
  silver: number;
}

/** A relic drop upgrades a duplicate instead of wasting it (design §6.5). */
export function grantRelic(save: SaveState, id: string): RelicPick {
  const relic = RELIC_BY_ID[id];
  const current = save.relics[id] ?? 0;
  if (!relic) return { id, level: 0, upgraded: false, silver: 0 };
  if (current >= RELIC_MAX_LEVEL) {
    const silver = relicSilverValue(relic);
    addResources(save, { silver }, "relicDuplicate");
    return { id, level: current, upgraded: false, silver };
  }
  save.relics[id] = current + 1;
  return { id, level: current + 1, upgraded: current > 0, silver: 0 };
}

function relicSilverValue(relic: RelicData): number {
  return Math.round(RELICS.meta.drops.upgradeSilver * (1 + rarityRank(relic.rarity)));
}

export function relicStatLines(relic: RelicData, level: number): string[] {
  const mul = 1 + RELICS.meta.levelStep * (Math.max(1, Math.min(RELIC_MAX_LEVEL, level)) - 1);
  return Object.entries(relic.stats).map(([k, v]) => `${(v * mul * 100).toFixed(1)}% ${STAT_LABEL[k as StatKey] ?? k}`);
}

export const STAT_LABEL: Record<StatKey, string> = {
  atkPct: "squad ATK",
  hpPct: "squad HP",
  defPct: "squad DEF",
  speedPct: "attack speed",
  critPct: "crit",
  towerDmgPct: "tower damage",
  altarHpPct: "altar HP",
  altarHpFlat: "altar HP",
  lanternFlat: "starting lanterns",
  harvestPct: "production",
  lootPct: "night loot",
  studyFlat: "Study a night",
  crewFlat: "crew",
  oilFlat: "Lamp Oil a night",
  infectionGainPct: "infection gain",
  infectionGainFlat: "infection gain",
  buildCostPct: "build cost",
  heroLevelCostPct: "hero level cost",
};

// ------------------------------------------------------------------- workers

/** Townsfolk rescued: one per act entered, then one per act cleared. */
export function workerPool(save: SaveState): number {
  const w = PROG.meta.workers;
  const act = Math.max(1, Math.ceil(save.night / 5));
  return Math.min(w.poolCap, w.firstPool + (act - 1) * w.poolPerAct);
}

export function workersAssigned(save: SaveState): number {
  return Object.values(save.workers).reduce((a, b) => a + b, 0);
}

export function workersFree(save: SaveState): number {
  return Math.max(0, workerPool(save) - workersAssigned(save));
}

/** Slot count comes from buildings.json (`workerSlots`), never typed here. */
export function workerSlotsFor(save: SaveState, buildingId: string): number {
  const level = save.buildings[buildingId] ?? 0;
  if (level <= 0) return 0;
  const block = buildingLevel(buildingId, level)?.effect as { workerSlots?: number } | undefined;
  return block?.workerSlots ?? 0;
}

export interface WorkerResult {
  ok: boolean;
  reason?: string;
}

export function assignWorker(save: SaveState, buildingId: string): WorkerResult {
  const slots = workerSlotsFor(save, buildingId);
  const current = save.workers[buildingId] ?? 0;
  if (slots <= 0) return { ok: false, reason: "No post there." };
  if (current >= slots) return { ok: false, reason: "Every post is taken." };
  if (workersFree(save) <= 0) return { ok: false, reason: "No townsfolk left in the yard." };
  save.workers[buildingId] = current + 1;
  return { ok: true };
}

export function clearWorker(save: SaveState, buildingId: string): WorkerResult {
  const current = save.workers[buildingId] ?? 0;
  if (current <= 0) return { ok: false, reason: "Nobody posted there." };
  if (current === 1) delete save.workers[buildingId];
  else save.workers[buildingId] = current - 1;
  return { ok: true };
}

export function workerOutputMul(save: SaveState, buildingId: string): number {
  return 1 + PROG.meta.workers.outputBonus * (save.workers[buildingId] ?? 0);
}

// ----------------------------------------------------------------- infection

export function infectionCap(): number {
  return PROG.meta.infection.cap;
}

/** Design §5.4: each night adds `4 + night/5`, moderated by relics and ash. */
export function infectionGain(save: SaveState): number {
  const cfg = PROG.meta.infection;
  const mods = globalModifiers(save);
  let gain = cfg.gainBase + save.night / cfg.gainPerNightDiv;
  gain += mods.infectionGainFlat;
  gain *= 1 + mods.infectionGainPct;
  return Math.max(0, Math.round(gain * 10) / 10);
}

/**
 * What the plague does to the squad tonight. The engine has no poison or heal
 * channel to cut, so the plague's healing penalty is applied to the squad's
 * starting HP — the pool every heal refills. At 50 infection with the authored
 * 0.6 scale the squad starts the night 30% down, which is the same trade in
 * damage taken, and it is visible in the briefing.
 */
export function infectionSquadMul(save: SaveState): number {
  const scale = PROG.meta.infection.squadHpPenaltyScale;
  return Math.max(0.2, 1 - (save.infection / infectionCap()) * scale);
}

export function infectionHealCost(points: number): number {
  return Math.max(0, Math.ceil(points / PROG.meta.infection.herbsPerPoint));
}

export function herbsNeededToClear(save: SaveState): number {
  return infectionHealCost(save.infection);
}

export interface InfectionResult {
  ok: boolean;
  healed: number;
  reason?: string;
}

/** 1 Herb = 1 point of plague, capped per dawn so a stockpile cannot erase it. */
export function treatInfection(save: SaveState, points: number): InfectionResult {
  const cfg = PROG.meta.infection;
  const want = Math.max(0, Math.min(points, save.infection, cfg.maxBurnPerDawn));
  const herbs = infectionHealCost(want);
  if (want <= 0) return { ok: false, healed: 0, reason: "Nothing to burn." };
  if (!pay(save, { herbs }, "infection")) return { ok: false, healed: 0, reason: "Not enough Herbs." };
  save.infection = Math.max(0, Math.round((save.infection - want) * 10) / 10);
  return { ok: true, healed: want };
}

// ----------------------------------------------------------------- stockpile

export function stockpileCap(save: SaveState, currency: CurrencyId): number {
  const cfg = PROG.meta.stockpile;
  const base = cfg.caps[currency];
  if (!base) return Number.POSITIVE_INFINITY;
  const cellar = 1 + cfg.perCellarLevel * (save.buildings.cellar ?? 0);
  return Math.round(base * Math.pow(cfg.nightGrowth, Math.max(0, save.night - 1)) * cellar);
}

export function crateCap(save: SaveState, currency: CurrencyId): number {
  const cap = stockpileCap(save, currency);
  if (!Number.isFinite(cap)) return Number.POSITIVE_INFINITY;
  return Math.round(cap * PROG.meta.stockpile.crateCapShare);
}

export interface ProductionResult {
  paid: Cost;
  crated: Cost;
  spoiled: Cost;
}

/**
 * Production is capped: what the ward cannot store is crated for you, and what
 * the crate cannot hold spoils. This is the reason to come back and spend —
 * and it is the only thing that can ever wait, because it waits for a dawn you
 * earn by playing, never for a clock.
 */
export function addProduction(save: SaveState, delta: Cost): ProductionResult {
  const paid: Cost = {};
  const crated: Cost = {};
  const spoiled: Cost = {};
  for (const [k, v] of Object.entries(delta)) {
    if (!v) continue;
    const id = k as CurrencyId;
    const cap = stockpileCap(save, id);
    const room = Math.max(0, cap - (save.resources[id] ?? 0));
    const toStock = Math.min(v, room);
    if (toStock > 0) {
      addResources(save, { [id]: toStock }, "production");
      paid[id] = toStock;
    }
    const overflow = v - toStock;
    if (overflow > 0) {
      const crateRoom = Math.max(0, crateCap(save, id) - (save.crate[id] ?? 0));
      const toCrate = Math.min(overflow, crateRoom);
      if (toCrate > 0) {
        save.crate[id] = (save.crate[id] ?? 0) + toCrate;
        crated[id] = toCrate;
      }
      const lost = overflow - toCrate;
      if (lost > 0) spoiled[id] = lost;
    }
  }
  return { paid, crated, spoiled };
}

/** Opens the crate at a dawn you earned by playing the night before it. */
export function openCrate(save: SaveState): Cost {
  const paid: Cost = {};
  for (const [k, v] of Object.entries(save.crate)) {
    if (!v) continue;
    const id = k as CurrencyId;
    const room = Math.max(0, stockpileCap(save, id) - (save.resources[id] ?? 0));
    const take = Math.min(v, room);
    if (take > 0) {
      addResources(save, { [id]: take }, "crate");
      paid[id] = take;
    }
    const left = v - take;
    if (left > 0) save.crate[id] = left;
    else delete save.crate[id];
  }
  return paid;
}

export function crateTotal(save: SaveState): Cost {
  return { ...save.crate };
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
  const disc = (1 - buildCostReduction(save)) * (1 + globalModifiers(save).buildCostPct);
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
  const base = levelCost(heroLevel(save, id));
  return Math.round(base * (1 + globalModifiers(save).heroLevelCostPct));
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

export const MAX_STARS = 10;

/** upgrades.json meta.shardsPerStar: `10*n`, n = current stars. */
export function heroStarCost(save: SaveState, id: string): number {
  const stars = save.heroes[id]?.stars ?? 1;
  void save;
  return 10 * stars;
}

export interface StarResult {
  ok: boolean;
  cost: number;
  stars: number;
  reason?: string;
}

/** Shards into stars: the horizontal ladder, kept across every Reckoning. */
export function starUpHero(save: SaveState, id: string): StarResult {
  if (!save.heroes[id]) return { ok: false, cost: 0, stars: 1, reason: "Not in the roster yet." };
  const stars = save.heroes[id].stars;
  const cost = heroStarCost(save, id);
  if (stars >= MAX_STARS) return { ok: false, cost, stars, reason: "Ten stars is the ceiling." };
  if ((save.resources.shards ?? 0) < cost) return { ok: false, cost, stars, reason: `Needs ${cost} Shards.` };
  pay(save, { shards: cost }, "heroStars");
  save.heroes[id].stars = stars + 1;
  return { ok: true, cost, stars: stars + 1 };
}

/** upgrades.json research, now a real screen; the count is still the tree's size. */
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

export interface LootModifiers {
  lootPct: number;
  oilFlat: number;
  studyFlat: number;
}

function lootModifiers(save: SaveState): LootModifiers {
  const mods = globalModifiers(save);
  const echo = PRESTIGE.echoModifiers as { reward?: number } | undefined;
  const rewardPct = Number(echo?.reward ?? 0);
  return {
    lootPct: mods.lootPct + rewardPct * save.echo,
    oilFlat: mods.oilFlat,
    studyFlat: mods.studyFlat,
  };
}

/**
 * §6.2 night loot. Anchors at night 1 are the design doc row (120 Grain / 66
 * Timber / 40 Herbs / 40 Silver / 60 Antitoxin / 1 Shard) grown by 1.30^(n-1),
 * with ±10% deterministic variance so a night's take is not identical twice.
 * Research, relics, ash and the Echo multiplier scale it through `mods`.
 */
export function nightLoot(night: number, result: NightResult, seed: number, mods?: LootModifiers): Loot {
  const growth = Math.pow(TUNING.nightLootGrowth, night - 1);
  const roll = 0.9 + ((seed >>> 8) % 2000) / 10000;
  const outcomeMul = result.outcome === "clear" ? 1 : result.outcome === "held" ? 0.6 : 0.4;
  const lootPct = mods?.lootPct ?? 0;
  const mul = growth * roll * outcomeMul * (1 + lootPct);
  const lanternSilver = result.outcome === "clear" ? Math.min(result.lanternsLeft, TUNING.lanternSilverCap) : 0;
  const base = TUNING.nightLootBaseGrain;
  return {
    grain: Math.round(base * mul),
    timber: Math.round(base * 0.55 * mul),
    herbs: Math.round(base * 0.33 * mul),
    silver: Math.round(base * 0.33 * mul) + lanternSilver,
    antitoxin: Math.round(base * 0.5 * mul),
    // §4.5: 1-2 shards a night plus a guaranteed 10-shard "Favour" every 5th.
    shards: result.outcome === "clear" ? 1 + Math.floor((night - 1) / 4) + (night % 5 === 0 ? 10 : 0) : 0,
    oil: result.outcome === "clear" ? 2 + (mods?.oilFlat ?? 0) : 1 + (mods?.oilFlat ?? 0),
    study: result.outcome === "clear" ? studyIncomeFromNight(night, nightData(night).isBossNight, mods) : 0,
    lanternSilver,
  };
}

function studyIncomeFromNight(night: number, isBossNight: boolean, mods?: LootModifiers): number {
  const s = PROG.meta.study;
  const base = s.perNightBase * Math.pow(s.perNightGrowth, Math.max(0, night - 1));
  return Math.max(0, Math.round(base + (isBossNight ? s.perBossFlat : 0) + (mods?.studyFlat ?? 0)));
}

export interface DropResult {
  gear?: { item: GearItemData; equippedOn: string | null; silver: number };
  relic?: RelicPick;
  studied: number;
}

/**
 * The design's nightly drop table (§6.4) as authored data: a gear fragment and
 * a rare relic, with the every-5th / every-10th-night pity the doc promises.
 * Rolls are seeded off the night, so a night gives the same drop twice.
 */
export function nightDrops(save: SaveState, night: number, result: NightResult, seed: number): DropResult {
  const out: DropResult = { studied: 0 };
  if (result.outcome === "rout") return out;
  const rng = new Rng((seed ^ (night * 2654435761)) >>> 0);
  const act = nightData(night).act;
  const pityGear = night % gearJson.meta.drops.pityNights === 0;
  const pityRelic = night % relicsJson.meta.drops.pityNights === 0;
  const mul = result.outcome === "clear" ? 1 : 0.6;

  if (pityGear || rng.next() < gearJson.meta.drops.fragmentChance * mul) {
    const item = pickGearDrop(save, act, rng);
    if (item) {
      const worn = bestWornScore(save, item.slot);
      if (gearScore(item) > worn) {
        addGear(save, item.id);
        out.gear = { item, equippedOn: null, silver: 0 };
      } else {
        const silver = Math.round((gearTier(item.tier)?.costSilver ?? 40) * gearJson.meta.drops.dupSilver);
        addResources(save, { silver }, "gearDuplicate");
        out.gear = { item, equippedOn: null, silver };
      }
    }
  }

  if (pityRelic || rng.next() < relicsJson.meta.drops.relicChance * mul) {
    const relic = pickRelicDrop(save, act, rng);
    if (relic) out.relic = grantRelic(save, relic.id);
  }
  return out;
}

function pickGearDrop(save: SaveState, act: number, rng: Rng): GearItemData | null {
  const tiers = GEAR_TIERS.filter((t) => t.dropActs.includes(act));
  if (!tiers.length) return null;
  const tier = tiers[Math.floor(rng.next() * tiers.length) % tiers.length];
  const items = GEAR_ITEMS.filter((i) => i.tier === tier.tier);
  if (!items.length) return null;
  return items[Math.floor(rng.next() * items.length) % items.length];
}

function bestWornScore(save: SaveState, slot: string): number {
  let best = 0;
  for (const heroId of Object.keys(save.heroes)) {
    const worn = wornItem(save, heroId, slot);
    if (worn) best = Math.max(best, gearScore(worn));
  }
  return best;
}

function pickRelicDrop(save: SaveState, act: number, rng: Rng): RelicData | null {
  const pool = RELICS_LIST.filter((r) => {
    const rarity = RELICS.meta.rarities.find((x) => x.id === r.rarity);
    return !!rarity && act >= rarity.fromAct;
  });
  if (!pool.length) return null;
  const weighted: RelicData[] = [];
  for (const relic of pool) {
    const rarity = RELICS.meta.rarities.find((x) => x.id === relic.rarity);
    const weight = rarity?.weight ?? 1;
    for (let i = 0; i < weight; i++) weighted.push(relic);
  }
  void save;
  return weighted[Math.floor(rng.next() * weighted.length) % weighted.length];
}

export interface NightApply {
  loot: Loot;
  dayAdvanced: boolean;
  advancedTo: number;
  income: Cost;
  joined: HeroData[];
  drops: DropResult;
  production: ProductionResult | null;
  crate: Cost;
}

export function applyNightResult(save: SaveState, result: NightResult): NightApply {
  const seed = nightSeed(save.wardSeed, save.night);
  const mods = lootModifiers(save);
  const loot = nightLoot(save.night, result, seed, mods);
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
    return {
      loot,
      dayAdvanced: false,
      advancedTo: save.night,
      income: {},
      joined: [],
      drops: { studied: 0 },
      production: null,
      crate: {},
    };
  }

  const drops = nightDrops(save, save.night, result, seed);
  save.day += 1;
  save.stats.bestNight = Math.max(save.stats.bestNight, save.night);
  const opened = openCrate(save);
  const dayIncome = income(save);
  const production = addProduction(save, dayIncome);
  advanceInfection(save);
  save.night += 1;
  save.dawnPending = true;
  save.buildsThisDawn = 0;
  const joined = unlockNewHeroes(save);
  return {
    loot,
    dayAdvanced: true,
    advancedTo: save.night,
    income: dayIncome,
    joined,
    drops,
    production,
    crate: opened,
  };
}

/** Plague load at dawn: last night's gain, less whatever the Infirmary's staff relieved. */
export function advanceInfection(save: SaveState): number {
  const cfg = PROG.meta.infection;
  const relief = PROG.meta.workers.infirmaryRelief;
  const workers = save.workers.infirmary ?? 0;
  const gain = infectionGain(save);
  save.infection = Math.max(0, Math.min(cfg.cap, Math.round((save.infection + gain - workers * relief) * 10) / 10));
  return save.infection;
}

/** §6 building income: productionPerDay at the building's level, staffed, researched. */
export function income(save: SaveState): Cost {
  const out: Cost = {};
  const mods = globalModifiers(save);
  const harvest = (1 + mods.harvestPct) * (1 + globalDamageBonus(save));
  for (const def of BUILDING_LIST) {
    const level = save.buildings[def.id] ?? 0;
    if (level <= 0) continue;
    const perDay = productionPerDay(def.id, level);
    if (!perDay) continue;
    const resource = buildingLevel(def.id, level)?.effect.resource;
    const id: CurrencyId =
      resource === "herb" ? "herbs" : resource === "timber" ? "timber" : resource === "grain" ? "grain" : "grain";
    out[id] = (out[id] ?? 0) + perDay * workerOutputMul(save, def.id);
  }
  for (const k of Object.keys(out) as CurrencyId[]) out[k] = Math.round((out[k] ?? 0) * harvest);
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

// ------------------------------------------------------------------ reckoning

export function runNightsCleared(save: SaveState): number {
  return Math.max(0, save.day);
}

/** upgrades.json prestige.ashesFormula: floor(40 * (1 + nightsCleared/10) * (1 + echo)). */
export function ashesFor(save: SaveState): number {
  return Math.floor(40 * (1 + runNightsCleared(save) / 10) * (1 + save.echo));
}

/** Available once the 30-night arc is cleared; the run may then be burned at will. */
export function prestigeReady(save: SaveState): boolean {
  return save.night > LAST_NIGHT;
}

export interface ReckoningPreview {
  ready: boolean;
  ashes: number;
  echo: number;
  keeps: string[];
  loses: string[];
  nextCard: EchoCardData | null;
}

export function reckoningPreview(save: SaveState): ReckoningPreview {
  return {
    ready: prestigeReady(save),
    ashes: ashesFor(save),
    echo: save.echo + 1,
    keeps: [
      "the hero roster and their stars",
      `${Object.keys(save.relics).length} relics`,
      "Medicine research (the prestige-safe line)",
      `${save.ashNodes.length} Ash nodes`,
    ],
    loses: [
      `${Object.values(save.buildings).reduce((a, b) => a + b, 0)} building levels`,
      "every resource and crate",
      "hero levels (stars stay)",
      "gear and the bag",
      "Sanitation and Doctrine research",
    ],
    nextCard: ECHO_CARDS[Math.min(ECHO_CARDS.length, save.echo + 1) - 1] ?? null,
  };
}

export interface ReckoningResult {
  ashes: number;
  echo: number;
}

/**
 * §8 Reckoning: burns the ward back to night 1 with the roster, stars, relics,
 * the Medicine line and the Ash tree intact, and turns on the next Echo card.
 */
export function reckoning(save: SaveState, seed: number): ReckoningResult {
  const ashes = ashesFor(save);
  const keptResearch = save.research.filter((id) => researchNode(id)?.prestigeSafe);
  const fresh = newSave(0, seed);
  const next: SaveState = {
    ...fresh,
    resources: { ...fresh.resources },
    // The ward keeps its people, its relics and what it has learned.
    heroes: Object.fromEntries(Object.entries(save.heroes).map(([id, h]) => [id, { level: 1, stars: h.stars }])),
    relics: { ...save.relics },
    research: keptResearch,
    ashNodes: [...save.ashNodes],
    ashes: save.ashes + ashes,
    echo: save.echo + 1,
    infection: PROG.meta.infection.start,
    gear: { equipped: {}, bag: [] },
    stats: { ...save.stats, runs: save.stats.runs },
    wardSeed: seed >>> 0,
    createdAt: save.createdAt,
    updatedAt: save.updatedAt,
  };
  Object.assign(save, next);
  return { ashes, echo: next.echo };
}

export function ashNodeAvailable(save: SaveState, id: string): string | null {
  const node = ASH_NODES.find((n) => n.id === id);
  if (!node) return "No such node.";
  if (save.ashNodes.includes(id)) return "Already burned in.";
  for (const req of node.requires) if (!save.ashNodes.includes(req)) return "Needs the node before it.";
  if ((save.ashes ?? 0) < node.cost) return `Needs ${node.cost} Ashes.`;
  return null;
}

export function buyAshNode(save: SaveState, id: string): ResearchResult {
  const node = ASH_NODES.find((n) => n.id === id);
  if (!node) return { ok: false, reason: "No such node." };
  const gate = ashNodeAvailable(save, id);
  if (gate) return { ok: false, reason: gate };
  // Ashes are the prestige counter, not one of the eight run currencies, so they
  // never enter save.ledger (which audits currency closure only).
  save.ashes -= node.cost;
  save.ashNodes.push(id);
  return { ok: true };
}

// -------------------------------------------------------------- the dawn plan

export interface DawnPlanResult {
  studied: string[];
  crafted: string[];
  stars: string[];
  posted: string[];
  treated: number;
}

/**
 * What an ordinary dawn looks like when the player is not being clever: staff the
 * yard, study whatever the Scriptorium allows, star up the front line while shards
 * last, wear the best gear the Workshop can copy, and burn herbs once the plague is
 * worth the price. It is exported so the arc instrument and the tests can play the
 * same policy the game expects a person to play — the numbers it spends are all
 * authored in the content files.
 */
export function systemDawn(save: SaveState): DawnPlanResult {
  const out: DawnPlanResult = { studied: [], crafted: [], stars: [], posted: [], treated: 0 };

  for (const id of ["granary", "sawpit", "herb_garden", "infirmary"]) {
    while (workerSlotsFor(save, id) > (save.workers[id] ?? 0) && workersFree(save) > 0) {
      if (!assignWorker(save, id).ok) break;
      out.posted.push(id);
    }
  }

  for (let pass = 0; pass < RESEARCH.length; pass++) {
    const pick = RESEARCH.filter((n) => !hasResearch(save, n.id) && !researchGateReason(save, n))
      .sort((a, b) => a.costStudy - b.costStudy)[0];
    if (!pick) break;
    if (!buyResearch(save, pick.id).ok) break;
    out.studied.push(pick.id);
  }

  for (const hero of squadDefs(save)) {
    for (let guard = 0; guard < 10; guard++) {
      const res = starUpHero(save, hero.id);
      if (!res.ok) break;
      out.stars.push(`${hero.id}->${res.stars}`);
    }
  }

  for (const slot of GEAR_SLOTS) {
    const wornBy = squadDefs(save).map((h) => wornItem(save, h.id, slot.id));
    if (wornBy.every((w) => w)) continue;
    const options = GEAR_ITEMS.filter((i) => i.slot === slot.id && !gearTierGate(save, i.tier)).sort(
      (a, b) => b.tier - a.tier,
    );
    const item = options[0];
    if (!item) continue;
    if (!canAfford(save, gearCraftCost(item))) continue;
    const target = squadDefs(save).find((h) => !wornItem(save, h.id, slot.id));
    if (!target) continue;
    if (!craftGear(save, item.id).ok) continue;
    if (!equipGear(save, target.id, item.id).ok) continue;
    out.crafted.push(`${item.id}->${target.id}`);
  }

  if (save.infection > 25) {
    const want = Math.min(PROG.meta.infection.maxBurnPerDawn, Math.floor(save.infection));
    const affordable = Math.floor((save.resources.herbs ?? 0) * PROG.meta.infection.herbsPerPoint);
    const res = treatInfection(save, Math.min(want, affordable));
    if (res.ok) out.treated = res.healed;
  }

  return out;
}

// ------------------------------------------------------------- relaunch text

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
  const crate = Object.values(save.crate).reduce((a, b) => a + (b ?? 0), 0);
  const crateLine = crate > 0 ? ` A crate of ${Math.round(crate)} waits for the next dawn you earn.` : "";
  const detail = save.dawnPending
    ? `The ward held. ${save.day} night${save.day === 1 ? "" : "s"} survived. Nothing was built while you were away.`
    : `Night ${save.night} is waiting. ${save.day} night${save.day === 1 ? "" : "s"} survived.${crateLine}`;
  return { night: save.night, day: save.day, dawnPending: save.dawnPending, headline, detail };
}

export function todayIncomeLabel(save: SaveState): string {
  const inc = income(save);
  const parts = Object.entries(inc).map(([k, v]) => `${v} ${k}`);
  return parts.length ? parts.join(" · ") : "nothing yet";
}

/** Mirror of upgrades.json's study rules, kept so the UI can label the dawn. */
export const STUDY_META = UPGRADE_META;
