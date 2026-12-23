/**
 * Engine constants. Anything that also exists in src/content/data/ is READ FROM
 * THE DATA (night HP, requiredDps, building costs, hero growth, enemy growth).
 * What lives here is the combat formula's fixed shape (game-design.md §4.1) and
 * the in-run pacing knobs that the data package does not cover yet.
 */
export const TUNING = {
  tickHz: 60,

  // §4.1 damage
  mitigationBase: 150,
  mitigationLevelScale: 25,
  mitigationCap: 0.75,
  critBase: 0.05,
  critMul: 1.5,
  damageVariance: 0.05,

  // §4.2 faction triangle among heroes: warrior > warlock > ranger > warrior
  factionCounter: 0.2,

  // §4.4 hero level cost — mirrors upgrades.json meta.heroLevelCost
  // "round(40 * 1.09^(level-1))"; tests/sim.test.ts asserts the mirror.
  levelCostBase: 40,
  levelCostGrowth: 1.09,

  // §3.2 pacing (data has 30 s waves; the gap and call-early bonus are ours)
  waveGap: 5,
  firstWaveDelay: 2,
  waveClearHeal: 0.08,
  callEarlyBonus: 6,
  nightMaxSeconds: 420,

  // §3.4 in-run lantern economy (design doc; not in the data package yet)
  lanternStartBase: 40,
  lanternPerWardLevel: 10,
  lanternWaveBonusBase: 15,
  lanternWaveBonusPerWave: 3,
  lanternSilverCap: 120,
  lanternPerKillDefault: 5,

  // §3.5 towers scale with the Watchtower's per-level bonus (buildings.json)
  towerAttackInterval: 0.5,

  // powers
  flareBurnDps: 16,
  flareBurnSeconds: 3,
  flareRadius: 8,
  antitoxinHeal: 0.25,

  // orders
  orderCooldown: 6,
  pushDistance: 3,

  // §6 dawn economy (design doc anchors; buildings.json carries the real costs)
  nightLootGrowth: 1.3,
  nightLootBaseGrain: 120,
  heroShardsPerNight: 1,
} as const;
