// Generates the machine-readable content data for Last Ward from the design doc formulas.
// Writes: nights.json, enemies.json, buildings.json, upgrades.json, heroes.json, minigames.json, balance.csv
// Plus a JSON schema-ish README is written by hand afterwards.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Writes the six content files INTO the repo, so the data the game ships is the
// data the generator produced. Set LW_DATA_OUT to write elsewhere (e.g. back to
// the crew handoff folder).
const OUT = process.env.LW_DATA_OUT
  ? path.resolve(process.env.LW_DATA_OUT)
  : fileURLToPath(new URL("../src/content/data", import.meta.url));
fs.mkdirSync(OUT, { recursive: true });

const r2 = (n) => Math.round(n * 100) / 100;
const r1 = (n) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------- formula constants
const F = {
  nightCount: 30,
  lootGrowth: 1.30,
  threatBase: 12,
  threatGrowth: 1.32,
  enemyHpGrowth: 1.22,
  enemyAtkGrowth: 1.16,
  agentsPerWave: { base: 4, perWave: 2, perNight: 0.55, cap: 20 },
  waveShares: [0.15, 0.20, 0.22, 0.25, 0.18],
  waveDurationMs: 30000,
  telegraphGapMs: 12000,
  maxAgentsPerWave: 24,
  dpsSafety: 1.25,
  mitigationDivisorBase: 150,
  mitigationDivisorPerLevel: 25,
};

// ---------------------------------------------------------------- enemies
const ENEMIES = [
  { id: "rat", name: "Ward Rat", hp: 55, atk: 6, def: 22, speed: 2.4, armor: 0.00, threat: 1.0, faction: "beast",
    behaviour: "advance", targets: ["barricade", "altar"], radius: 0.28,
    notes: "Baseline walker. Attacks barricades, otherwise streams to the Altar." },
  { id: "runner", name: "Runner", hp: 38, atk: 8, def: 12, speed: 3.4, armor: 0.00, threat: 1.5, faction: "beast",
    behaviour: "runner", targets: ["altar"], radius: 0.26,
    notes: "Ignores barricades. The reason a slow field (Bell) is mandatory by Night 2." },
  { id: "spitter", name: "Spitter", hp: 90, atk: 11, def: 18, speed: 1.9, armor: 0.00, threat: 3.0, faction: "beast",
    behaviour: "ranged", targets: ["tower", "squad"], radius: 0.30, range: 5.0,
    notes: "Stops at 5 m and shoots towers. Forces tower placement away from the lane edge." },
  { id: "brute", name: "Brute", hp: 260, atk: 14, def: 60, speed: 1.5, armor: 0.30, threat: 4.0, faction: "blight",
    behaviour: "cleave", targets: ["barricade", "squad"], radius: 0.44, cleaveTargets: 3,
    notes: "Armoured, slow, cleaves the front row. Armour is flat-percent, additive with fire." },
  { id: "cultist", name: "Cultist", hp: 130, atk: 9, def: 30, speed: 2.0, armor: 0.00, threat: 5.0, faction: "blight",
    behaviour: "aura", targets: ["altar"], radius: 0.32, aura: { radius: 4.0, enemyAtkBonus: 0.15 },
    notes: "Buffs every enemy within 4 m by +15% ATK. Killing it is always worth a detour." },
  { id: "wretch", name: "Wretch", hp: 70, atk: 10, def: 14, speed: 2.2, armor: 0.00, threat: 2.0, faction: "blight",
    behaviour: "death_puddle", targets: ["altar"], radius: 0.30,
    deathEffect: { type: "poison_puddle", radius: 3.0, dps: 8, durationMs: 6000 },
    notes: "Cheap, and punishes killing it in the middle of your own squad." },
  { id: "blight", name: "Blight", hp: 600, atk: 22, def: 90, speed: 1.8, armor: 0.15, threat: 9.0, faction: "blight",
    behaviour: "shield_fire", targets: ["barricade", "squad"], radius: 0.46,
    shield: { hp: 0.35, breaksOn: "fire" },
    notes: "Elite. Shield only breaks from Incinerator fire, so fire is a required answer, not a preference." },
];

// ---------------------------------------------------------------- bosses
//
// A boss is a kit (mechanics, phases, telegraphs) *and* a body: without a body
// block nothing spawns, because bosses are not in enemies[] (their HP comes from
// the night's wave table, not from a template). game-design.md §4.8.
const BODIES = {
  rat_king: { def: 60, speed: 1.5, radius: 1.05, faction: "beast", armour: 0.00 },
  warden: { def: 90, speed: 1.4, radius: 1.15, faction: "blight", armour: 0.40 },
  bride: { def: 70, speed: 1.6, radius: 1.00, faction: "blight", armour: 0.00 },
  butcher: { def: 80, speed: 1.3, radius: 1.20, faction: "blight", armour: 0.15 },
  choir: { def: 70, speed: 1.5, radius: 1.10, faction: "blight", armour: 0.00 },
  shadow: { def: 90, speed: 1.7, radius: 1.00, faction: "blight", armour: 0.00 },
};

const BOSSES = [
  { id: "rat_king", night: 5, act: 1, name: "The Rat King", phases: [{ at: 1.00, attacks: ["swarm_bite", "call_rats"] }],
    mechanic: { id: "split", trigger: "hp_below_0.5", effect: "spawn_3_rats", healOnAltar: 0.10 },
    telegraphMs: 900, readable: "It roars and bursts outward: three rats pour out of it. If any reach the Altar, it heals.",
    hpShareOfNight: 0.22 },
  { id: "warden", night: 10, act: 2, name: "The Warden",
    phases: [{ at: 1.00, attacks: ["shield_bash", "lockdown"] }],
    mechanic: { id: "armor_fire", armor: 0.40, breakCondition: "fire_stacks", breakAt: 3, regenMs: 8000 },
    telegraphMs: 1000, readable: "Iron plates glow as fire stacks. Three stacks and the armour shatters for 6 seconds.",
    hpShareOfNight: 0.09 },
  { id: "bride", night: 15, act: 3, name: "The Bride",
    phases: [{ at: 1.00, attacks: ["veil_lash", "corpse_bloom"] }, { at: 0.35, attacks: ["veil_lash", "corpse_bloom", "wail"] }],
    hpNote: "bride eased to 0.12: the auto-player cannot dodge the bloom, so her HP must die before she reaches the Altar", mechanic: { id: "phase_shift", breakpoints: [0.70, 0.35],
      telegraphed: { id: "corpse_bloom", circles: 3, warnMs: 1200, damageShareMaxHp: 0.40 } },
    telegraphMs: 1200, readable: "Three green circles appear for 1.2 s. Standing in one costs 40% of your max HP.",
    hpShareOfNight: 0.09 },
  { id: "butcher", night: 20, act: 4, name: "The Butcher",
    phases: [{ at: 1.00, attacks: ["cleaver_sweep", "hook"] }],
    mechanic: { id: "front_row_cleave", intervalMs: 8000, target: "front_row", damageShare: 0.45, windupMs: 1000,
      counter: "rotate_tanks" },
    telegraphMs: 1000, readable: "Raises the cleaver and fills red for 1 s, then hits the whole front row for 45%.",
    hpShareOfNight: 0.17 },
  { id: "choir", night: 25, act: 5, name: "The Choir",
    phases: [{ at: 1.00, attacks: ["hymn", "dissonance"] }],
    mechanic: { id: "shared_hp", bodies: 3, sharedHp: 1.0, reviveWindowMs: 6000 },
    telegraphMs: 800, readable: "Three bodies, one health pool. They must all die within 6 s of each other or they rise.",
    hpShareOfNight: 0.30 },
  { id: "shadow", night: 30, act: 6, name: "The Doctor's Shadow",
    phases: [{ at: 1.00, attacks: ["mirror_squad", "lantern_smother"] }],
    mechanic: { id: "mirror", mirrorsSquad: true, statShare: 0.85, towerDamageReduction: 0.30 },
    telegraphMs: 1000, readable: "It wears your own squad's faces at 85% strength, and your towers do 30% less.",
    hpShareOfNight: 0.30 },
];

// act -> composition mix (provisional where the doc only gives Act I and Act III)
// Composition shares. New enemy types are introduced as a sprinkle, not a batch:
// at 20 % a Spitter (which out-ranges every tower) or a Runner (which ignores
// barricades) changes the night's loss mode from "too much HP" to "squad wipes",
// and no HP scale can compensate for that. Measured: Act II at 20 % Spitters
// routed five nights in a row; the same acts at <=6 % clear.
const ACT_MIX = {
  1: [["rat", 1.00]],
  2: [["rat", 0.82], ["runner", 0.12], ["spitter", 0.06]],
  3: [["rat", 0.65], ["runner", 0.14], ["spitter", 0.14], ["cultist", 0.07]],
  4: [["rat", 0.52], ["runner", 0.12], ["spitter", 0.15], ["brute", 0.10], ["cultist", 0.06], ["wretch", 0.05]],
  5: [["rat", 0.42], ["runner", 0.12], ["spitter", 0.15], ["brute", 0.15], ["cultist", 0.08], ["wretch", 0.08]],
  6: [["rat", 0.34], ["runner", 0.12], ["spitter", 0.16], ["brute", 0.20], ["cultist", 0.10], ["wretch", 0.08]],
};
const ACT_NAMES = {
  1: "The Gate", 2: "The Cellar", 3: "The Chapel",
  4: "The Stockyard", 5: "The Ossuary", 6: "The Last Night",
};
const actOf = (n) => Math.min(6, Math.floor((n - 1) / 5) + 1);
const enemyById = Object.fromEntries(ENEMIES.map((e) => [e.id, e]));

// Enemy ATK is continuous through night 5 at the original rate and only then eases.
// Nights 1-5 are the played slice and must stay byte-identical.
const LEGACY_ATK_GROWTH = 1.20; // used through night 5 only
const ATK_GROWTH_AFTER_SLICE = 1.13;
function atkAt(base, night) {
  if (night <= 5) return Math.round(base * LEGACY_ATK_GROWTH ** (night - 1));
  return Math.round(base * LEGACY_ATK_GROWTH ** 4 * ATK_GROWTH_AFTER_SLICE ** (night - 5));
}

function scaledEnemy(id, night) {
  const e = enemyById[id];
  return { ...e, hp: Math.round(e.hp * F.enemyHpGrowth ** (night - 1)), atk: atkAt(e.atk, night) };
}

// Deterministic composition: agents per wave ramp linearly, split by act mix weights (largest remainder).
function composeWave(act, agents) {
  const mix = ACT_MIX[act];
  const counts = {};
  const totalShare = mix.reduce((a, [, sh]) => a + sh, 0);
  const raw = mix.map(([id, sh]) => ({ id, exact: (agents * sh) / totalShare }));
  let assigned = 0;
  for (const r of raw) { const n = Math.floor(r.exact); counts[r.id] = n; assigned += n; }
  const remainders = raw.map((r) => ({ id: r.id, frac: r.exact - Math.floor(r.exact) })).sort((a, b) => b.frac - a.frac);
  let i = 0;
  while (assigned < agents && remainders.length) { counts[remainders[i % remainders.length].id] += 1; assigned++; i++; }
  for (const [id, n] of Object.entries(counts)) if (n <= 0) delete counts[id];
  if (!Object.keys(counts).length) counts[mix[0][0]] = 1;
  if (Object.keys(counts).length === 1 && counts.runner) counts.rat = 1; // shape rule: never all runners
  return counts;
}

// ---------------------------------------------------------------- target arc
//
// `requiredDps` is AUTHORED, not derived. Deriving it from peak wave HP let the
// composition mix (a Brute is 260 base HP against a Rat's 55) decide the curve,
// which stacked a +131 % step on the Act IV opener and ended the run at 50,381
// against a measured player ceiling of ~4,200. This array is the fix: a smooth
// arc, with the six act entrances eased into steps the ward can actually absorb.
//
// Shape rules, in order of precedence:
//   1. Nights 1-5 are frozen — that slice is tuned and has been played.
//   2. A peak (the act's hardest non-boss night) sits at ~1/1.45 of the measured
//      player ceiling for that night, so the peaks are the tightest nights in the run.
//   3. A finale is 1.05x its act's peak. Bosses are mechanically harder, so the
//      throughput the night demands stays just under the peak.
//   4. An act opener is 1.20x the previous finale — unless that would exceed the
//      ceiling by more than 5 %, in which case the ceiling wins. Night 6 is the
//      only place the ceiling wins today, which is the residual worth watching.
//   5. Everything between is geometric and monotone.
const TARGET_REQ = [
  30, 36, 48, 58, 66, //  1-5   frozen Act I
  67, 74, 82, 90, 95, //  6-10  Act II
  100, 113, 128, 144, 151, // 11-15 Act III
  181, 235, 305, 395, 415, // 16-20 Act IV
  620, 780, 950, 1300, 1180, // 21-25 Act V — the peak at 24 is the tightest night of the act
  1480, 2050, 2750, 4400, 4200, // 26-30 Act VI — night 29 is the run's last peak; the finale leans on its boss
];

// ---------------------------------------------------------------- nights
const nights = [];
const bossByNight = Object.fromEntries(BOSSES.map((b) => [b.night, b]));

for (let n = 1; n <= F.nightCount; n++) {
  const act = actOf(n);
  const difficultyIndex = r1(F.threatBase * F.threatGrowth ** (n - 1));
  const boss = bossByNight[n] || null;
  const waves = [];
  let totalHp = 0;
  let peakWaveHp = 0;
  let threatSpend = 0;

  for (let w = 0; w < 5; w++) {
    const isBossWave = Boolean(boss) && w === 4;
    const ramp = F.agentsPerWave.base + F.agentsPerWave.perWave * w + F.agentsPerWave.perNight * n;
    let agents = Math.max(F.agentsPerWave.base, Math.min(F.agentsPerWave.cap, Math.round(isBossWave ? ramp * 0.4 : ramp)));
    const counts = composeWave(act, agents);
    const units = Object.entries(counts).map(([id, count]) => {
      const e = scaledEnemy(id, n);
      return { enemyId: id, count, hpEach: e.hp, atkEach: e.atk, weightEach: enemyById[id].threat };
    });
    let hp = units.reduce((a, u) => a + u.count * u.hpEach, 0);
    const realAgents = units.reduce((a, u) => a + u.count, 0);
    const waveThreat = r1(units.reduce((a, u) => a + u.count * u.weightEach, 0));
    threatSpend += waveThreat;
    if (isBossWave) {
      units.unshift({ enemyId: boss.id, count: 1, hpEach: null, atkEach: null, weightEach: 0, isBoss: true });
    }
    peakWaveHp = Math.max(peakWaveHp, hp);
    totalHp += hp;
    waves.push({
      index: w + 1,
      agentCount: realAgents + (isBossWave ? 1 : 0),
      relativeThreat: waveThreat,
      units,
      subWaves: n >= 10 && w === 4 && !boss ? 2 : 1,
      waveDurationMs: F.waveDurationMs,
      spawnIntervalMs: Math.max(300, Math.min(2500, Math.round(F.waveDurationMs / Math.max(1, realAgents)))),
      _hp: hp,
    });
  }

  let bossHp = null;
  if (boss) {
    bossHp = Math.round(totalHp * boss.hpShareOfNight);
    const units = waves[4].units;
    units[0].hpEach = bossHp;
    units[0].atkEach = atkAt(45, n);
    peakWaveHp = Math.max(peakWaveHp, bossHp);
    totalHp += bossHp;
  }

  // Solve the night's HP scale so the data produces its authored target exactly.
  // Night 1-5 stay untouched: their numbers are the tuned slice.
  // The denominator must be the wave a player actually faces: boss nights carry the
  // boss *plus* its escorts in the same wave, so summing each completed wave (and not
  // comparing boss HP with escort HP separately) is what makes the solve land on the target.
  const rawPeakWaveHp = Math.max(
    ...waves.map((w) => w.units.reduce((a, u) => a + (u.count || 0) * (u.hpEach || 0), 0)),
  );
  const target = TARGET_REQ[n - 1];
  const scale = n <= 5 ? 1 : (target * (F.waveDurationMs / 1000)) / F.dpsSafety / rawPeakWaveHp;
  if (scale !== 1) {
    for (const w of waves) {
      for (const u of w.units) if (u.hpEach) u.hpEach = Math.max(1, Math.round(u.hpEach * scale));
      w._hp = w.units.reduce((a, u) => a + (u.count || 0) * (u.hpEach || 0), 0);
    }
    if (boss) bossHp = waves[4].units[0].hpEach;
    totalHp = waves.reduce((a, w) => a + w._hp, 0);
    peakWaveHp = Math.max(...waves.map((w) => w._hp));
  }
  const requiredDps = n <= 5 ? Math.round((peakWaveHp / (F.waveDurationMs / 1000)) * F.dpsSafety) : target;

  nights.push({
    id: n,
    act,
    actName: ACT_NAMES[act],
    isBossNight: Boolean(boss),
    bossId: boss ? boss.id : null,
    difficultyIndex,
    relativeThreat: Math.round(threatSpend),
    waves: waves.map(({ _hp, ...w }) => w),
    bossHp,
    totalEnemyHp: Math.round(totalHp),
    peakWaveHp: Math.round(peakWaveHp),
    requiredDps,
    docAnchorDps: { 1: 45, 5: 130, 10: 480, 15: 1700, 20: 6000, 25: 21000, 30: 75000 }[n] ?? null,
    provisional: true,
  });
}

// ---------------------------------------------------------------- buildings
const BUILDINGS = [
  { id: "ward_hall", name: "Ward Hall", role: "gate", base: 120, growth: 2.00, maxLevel: 12, unlockNight: 1,
    grainShare: 0.6, crewCost: 1,
    effectPerLevel: { heroLevelCap: { type: "linear", base: 5, perLevel: 5 }, altarHp: { type: "linear", base: 100, perLevel: 10 } },
    crews: { type: "step", base: 1, everyLevels: 4, label: "crews" },
    description: "Caps every other building and every hero. The spine." },
  { id: "granary", name: "Granary", role: "production", resource: "grain", base: 90, growth: 2.00, maxLevel: 12, unlockNight: 1,
    grainShare: 0.6, crewCost: 1, output: { base: 40, growth: 1.55 }, workerSlots: 2,
    description: "Grain per day. The main build currency." },
  { id: "sawpit", name: "Sawpit", role: "production", resource: "timber", base: 90, growth: 2.00, maxLevel: 12, unlockNight: 1,
    grainShare: 0.6, crewCost: 1, output: { base: 30, growth: 1.55 }, workerSlots: 2,
    description: "Timber per day. Second build currency." },
  { id: "herb_garden", name: "Herb Garden", role: "production", resource: "herb", base: 140, growth: 2.00, maxLevel: 12, unlockNight: 2,
    grainShare: 0.6, crewCost: 1, output: { base: 12, growth: 1.58 }, workerSlots: 2,
    description: "Herbs per day. Feeds infection control and potions." },
  { id: "watchtower", name: "Watchtower", role: "combat", base: 200, growth: 2.00, maxLevel: 12, unlockNight: 3,
    grainShare: 0.6, crewCost: 1, effectPerLevel: { towerDamagePct: { type: "linear", base: 0, perLevel: 0.06 } },
    description: "+6% tower damage per level." },
  { id: "infirmary", name: "Infirmary", role: "combat", base: 260, growth: 2.00, maxLevel: 12, unlockNight: 4,
    grainShare: 0.6, crewCost: 1, effectPerLevel: { heroStartHpPct: { type: "linear", base: 0, perLevel: 0.05 } },
    workerSlots: 1, description: "Heroes start each night at +5% HP per level; a worker here reduces infection." },
  { id: "cellar", name: "Cellar", role: "economy", base: 300, growth: 2.00, maxLevel: 12, unlockNight: 5,
    grainShare: 0.6, crewCost: 1, effectPerLevel: { buildCostReductionPct: { type: "linear", base: 0, perLevel: 0.05 } },
    description: "Resource caps and -5% build cost per level." },
  { id: "workshop", name: "Workshop", role: "craft", base: 400, growth: 2.00, maxLevel: 12, unlockNight: 6,
    grainShare: 0.6, crewCost: 1, tiers: { 3: "T1 gear", 6: "T2 gear", 9: "T3 gear" },
    description: "Gear tiers unlock at 3 / 6 / 9." },
  { id: "scriptorium", name: "Scriptorium", role: "research", base: 500, growth: 2.00, maxLevel: 12, unlockNight: 7,
    grainShare: 0.6, crewCost: 1, effectPerLevel: { globalPct: { type: "linear", base: 0, perLevel: 0.08 } },
    description: "+8% global (all damage and production) per level." },
  { id: "barracks", name: "Barracks", role: "combat", base: 600, growth: 2.00, maxLevel: 12, unlockNight: 8,
    grainShare: 0.6, crewCost: 1, effectPerLevel: { squadSize: { type: "step", at: { 5: 5 }, base: 4 } },
    description: "Squad size 4, then 5 at level 5. Also raises Leadership." },
];

function levelTable(b) {
  const rows = [];
  for (let L = 1; L <= b.maxLevel; L++) {
    const grain = Math.round(b.base * b.growth ** (L - 1));
    rows.push({
      level: L,
      costGrain: grain,
      costTimber: Math.round(grain * 0.65),
      crew: b.crewCost,
      requiresWardLevel: Math.min(L + 1, 12),
      requiresNight: b.unlockNight,
      effect: effectAt(b, L),
    });
  }
  return rows;
}

function effectAt(b, L) {
  const out = { ...b };
  delete out.base; delete out.growth; delete out.maxLevel; delete out.effectPerLevel; delete out.tiers;
  if (b.output) out.productionPerDay = Math.round(b.output.base * b.output.growth ** (L - 1));
  if (b.effectPerLevel) {
    out.effects = {};
    for (const [k, def] of Object.entries(b.effectPerLevel)) {
      if (def.type === "linear") out.effects[k] = r2(def.base + def.perLevel * L);
      if (def.type === "step") {
        let v = def.base;
        for (const [at, val] of Object.entries(def.at || {})) if (L >= Number(at)) v = val;
        out.effects[k] = v;
      }
    }
    if (b.id === "ward_hall") {
      out.effects.heroLevelCap = 5 + 5 * L;
      // The Altar must scale like the enemies' damage, or a single leak from Act II
      // on is fatal and every night ends `held`. Levels 1-3 keep the tuned slice's
      // values exactly (110/120/130); past that the curve steepens with enemy ATK.
      out.effects.altarHp = L <= 3 ? 100 + 10 * L : Math.round(130 * 1.5 ** (L - 3));
      out.effects.crews = 1 + Math.floor(L / 4);
    }
  }
  if (b.tiers) {
    out.unlockedTiers = Object.entries(b.tiers).filter(([lvl]) => L >= Number(lvl)).map(([, t]) => t);
  }
  return out;
}

const buildingsOut = { meta: { version: 1, source: "game-design.md §5.1" }, buildings: BUILDINGS.map((b) => ({
  id: b.id, name: b.name, role: b.role, description: b.description,
  unlockNight: b.unlockNight, maxLevel: b.maxLevel, crewCost: b.crewCost,
  costModel: { kind: "geometric", baseGrain: b.base, growth: b.growth, timberRatio: 0.65 },
  levels: levelTable(b),
})) };

// ---------------------------------------------------------------- upgrades (hero + research = the non-building dawn sinks)
const researches = [];
const BRANCHES = [
  { id: "medicine", name: "Medicine", prestigeSafe: true, nodes: [
    ["squad_hp_1", "+8% squad HP", { stat: "hp", pct: 0.08 }], ["poison_resist", "Poison resist 10%", { stat: "poisonResist", pct: 0.10 }],
    ["antitoxin_heal", "Antitoxin heals +15%", { stat: "antitoxinHeal", pct: 0.15 }]] },
  { id: "sanitation", name: "Sanitation", prestigeSafe: false, nodes: [
    ["tower_dmg_1", "+10% tower damage", { stat: "towerDamage", pct: 0.10 }], ["fire_duration", "Fire lasts +2 s", { stat: "fireDuration", flat: 2 }],
    ["crew_1", "+1 crew", { stat: "crews", flat: 1 }]] },
  { id: "doctrine", name: "Doctrine", prestigeSafe: false, nodes: [
    ["grain_1", "+5% Grain/day", { stat: "grainProduction", pct: 0.05 }], ["loot_1", "+8% loot", { stat: "loot", pct: 0.08 }],
    ["oil_1", "+1 Lamp Oil per night", { stat: "oilPerNight", flat: 1 }]] },
];
let study = 60;
for (const br of BRANCHES) {
  for (let i = 0; i < 11; i++) {
    const tpl = br.nodes[i % br.nodes.length];
    const tier = Math.floor(i / br.nodes.length) + 1;
    const cost = Math.round(study * 1.35 ** i);
    researches.push({
      id: `${br.id}_${i + 1}`, branch: br.id, branchName: br.name, tier,
      requiresNodes: i === 0 ? [] : [`${br.id}_${i}`],
      effectId: tpl[0], label: tpl[1], effect: tpl[2],
      costStudy: cost, prestigeSafe: br.prestigeSafe,
    });
  }
}

// ---------------------------------------------------------------- heroes
const HEROES = [
  { id: "agnes", name: "Sister Agnes", rarity: "SR", faction: "ranger", role: "support", unlockNight: 1,
    atk: 11, hp: 78, def: 9, skills: [
      { id: "hymn", name: "Hymn", type: "heal", target: "lowest_hp", mult: 0.6, cooldownMs: 6000, scaling: "atk" },
      { id: "lamp_warmth", name: "Lamp Warmth", type: "shield", target: "squad", mult: 0.25, cooldownMs: 12000, scaling: "atk" }] },
  { id: "bram", name: "Bram", rarity: "SR", faction: "warrior", role: "tank", unlockNight: 2,
    atk: 7, hp: 132, def: 16, skills: [
      { id: "brace", name: "Brace", type: "damage_reduction", target: "self", mult: 0.30, cooldownMs: 9000 },
      { id: "taunt", name: "Taunt", type: "aggro", target: "self", mult: 1.0, cooldownMs: 14000 }] },
  { id: "ilse", name: "Ilse", rarity: "SSR", faction: "warlock", role: "dps", unlockNight: 4,
    atk: 15, hp: 74, def: 9, skills: [
      { id: "hex", name: "Hex", type: "dot", target: "nearest", mult: 0.9, cooldownMs: 5000, durationMs: 4000 },
      { id: "wither", name: "Wither", type: "aoe", target: "cluster", mult: 0.75, cooldownMs: 11000 }] },
  { id: "tobias", name: "Tobias", rarity: "SSR", faction: "ranger", role: "dps", unlockNight: 7,
    atk: 16, hp: 70, def: 8, skills: [
      { id: "volley", name: "Volley", type: "aoe", target: "lane", mult: 0.7, cooldownMs: 8000 },
      { id: "pierce", name: "Pierce", type: "line", target: "lane", mult: 1.3, cooldownMs: 10000 }] },
  { id: "gravedigger", name: "The Gravedigger", rarity: "SSR", faction: "warrior", role: "tank", unlockNight: 9,
    atk: 9, hp: 158, def: 20, skills: [
      { id: "bulwark", name: "Bulwark", type: "barricade_buff", target: "barricade", mult: 0.4, cooldownMs: 12000 },
      { id: "shovel", name: "Shovel", type: "cleave", target: "front_row", mult: 1.1, cooldownMs: 7000 }] },
  { id: "mother_vey", name: "Mother Vey", rarity: "SSR", faction: "warlock", role: "support", unlockNight: 12,
    atk: 12, hp: 96, def: 12, skills: [
      { id: "cleanse", name: "Cleanse", type: "cleanse", target: "squad", mult: 1.0, cooldownMs: 9000 },
      { id: "plague_ward", name: "Plague Ward", type: "damage_reduction", target: "squad", mult: 0.2, cooldownMs: 13000 }] },
  { id: "hal", name: "Sergeant Hal", rarity: "UR", faction: "warrior", role: "dps", unlockNight: 15,
    atk: 19, hp: 118, def: 14, skills: [
      { id: "charge", name: "Charge", type: "charge", target: "nearest", mult: 1.6, cooldownMs: 8000 },
      { id: "rally", name: "Rally", type: "atk_buff", target: "squad", mult: 0.15, cooldownMs: 15000 }] },
  { id: "twins", name: "The Twins", rarity: "UR", faction: "ranger", role: "dps", unlockNight: 18,
    atk: 17, hp: 84, def: 10, twin: true, skills: [
      { id: "double_shot", name: "Double Shot", type: "multi", target: "two_targets", mult: 0.85, cooldownMs: 6000 },
      { id: "sync", name: "Sync", type: "crit_buff", target: "self", mult: 0.25, cooldownMs: 14000 }] },
  { id: "fell", name: "Doctor Fell", rarity: "UR", faction: "warlock", role: "dps", unlockNight: 22,
    atk: 22, hp: 96, def: 11, skills: [
      { id: "outbreak", name: "Outbreak", type: "aoe_dot", target: "all_lane", mult: 1.2, cooldownMs: 16000 },
      { id: "fever", name: "Fever", type: "debuff", target: "cluster", mult: 0.3, cooldownMs: 10000 }] },
  { id: "nameless", name: "The Nameless", rarity: "UR", faction: "any", role: "dps", unlockNight: 26,
    atk: 26, hp: 140, def: 16, skills: [
      { id: "erase", name: "Erase", type: "execute", target: "lowest_hp", mult: 2.5, cooldownMs: 18000 },
      { id: "veil", name: "Veil", type: "invuln", target: "self", mult: 2.0, cooldownMs: 20000 }] },
];
const RANK_MUL = { SR: 1.0, SSR: 1.18, UR: 1.38 };
const HERO_STAT_GROWTH = 1.083; // provisional: doc §4.3 is linear and does not keep pace with 1.28x enemy HP

const heroesOut = { meta: { version: 1, source: "game-design.md §4.3, §4.5",
  statModel: { atk: `baseAtk * ${HERO_STAT_GROWTH}^(level-1) * rankMul * starMul`, hp: `baseHp * ${HERO_STAT_GROWTH}^(level-1) * rankMul * starMul`,
    def: `baseDef * ${HERO_STAT_GROWTH}^(level-1) * rankMul * starMul`, starMul: "1 + 0.06*(stars-1)",
    rankMul: RANK_MUL, growthPerLevel: HERO_STAT_GROWTH, provisional: true,
    note: `the doc linear (12+3.2L) formula cannot track exponential enemy HP growth; exponential stat growth at ${HERO_STAT_GROWTH} per level keeps required-vs-planned DPS inside 0.8-1.4 across all 30 nights` } },
  heroes: HEROES.map((h) => ({ ...h, rankMul: RANK_MUL[h.rarity] })) };

// ---------------------------------------------------------------- minigames
const minigamesOut = {
  meta: { version: 1, source: "systems-inventory.md §8", currency: "lamp_oil", currencyNote: "earned 2-4 per night plus bosses 10; never purchasable, no timers" },
  minigames: [
    { id: "triage", name: "Triage", status: "launch", oilCost: 1, sessionTargetMs: [60000, 110000],
      rules: { type: "card_capacity", slots: 7, failOnSlotsFull: true, matchSize: 3,
        stages: { count: 10, cardsByStage: { from: 24, to: 60, curve: "linear" }, typesByStage: { from: 4, to: 8 },
          layersByStage: { from: 1, to: 4 } },
        helpers: { remove: { stock: 1, refillPerStageCleared: 0 }, recall: { stock: 1, refillPerStageCleared: 0 }, flip: { stock: 1, refillPerStageCleared: 1 } } },
      reward: { shards: { formula: "2 + floor(stage/3)", params: { base: 2, perUnit: 3 } },
        antitoxin: { formula: "6", params: { base: 6 } }, relicOnStage: 5 },
      designNote: "capacity puzzle; the field is trivial, the 7 slots are the game" },
    { id: "alchemy", name: "Alchemy Table", status: "launch", oilCost: 1, sessionTargetMs: [90000, 150000],
      rules: { type: "hex_merge", boardSizes: [19, 25, 31, 37], colours: 5, setSizes: [2, 3, 4], offeredSets: 3,
        popThreshold: 10, adjacentOnly: true, unlockCostStart: 200, unlockCostGrowth: 1.28,
        boosters: ["swap", "clear", "move"], failOnNoLegalMove: true },
      reward: { grain: { formula: "score * 0.5", params: { perPoint: 0.5 } }, timber: { formula: "score * 0.3", params: { perPoint: 0.3 } } },
      designNote: "drop -> cascade -> pop; the reward is board space, not a number" },
    { id: "bottlesort", name: "Bottle Sort", status: "launch", oilCost: 1, sessionTargetMs: [60000, 120000],
      rules: { type: "liquid_sort", tubesByLevel: { from: 8, to: 16 }, coloursByLevel: { from: 4, to: 8 },
        emptyTubes: 2, handAuthoredLevels: 12, procedural: "reverse_shuffle_from_solved", undoFree: true, softTimerMs: 180000 },
      reward: { herbs: { formula: "4 + level", params: { base: 4, perUnit: 1 } }, antitoxin: { formula: "3", params: { base: 3 } } },
      designNote: "zero reading, infinite hand-feel, cheapest to build" },
    { id: "rathunt", name: "Rat Hunt", status: "launch", oilCost: 1, sessionTargetMs: [60000, 75000],
      rules: { type: "skill_shot", lanes: 3, flasks: 12, roundMs: 60000, fireRadius: 3.0, fireDurationMs: 3000,
        chainRule: { trigger: "kill_inside_other_fire", comboMultiplier: 1.5 }, damage: { formula: "30 + 5*combo", params: { base: 30, perCombo: 5 } } },
      reward: { silver: { formula: "floor(score/50)", params: { divisor: 50 } } },
      designNote: "the ad fantasy, honestly gamified: a physical skill test with a thumb" },
    { id: "runelock", name: "Rune Lock", status: "launch", oilCost: 1, sessionTargetMs: [20000, 60000],
      rules: { type: "deduction", symbols: 6, codeLength: 4, guesses: 10, repeatsAllowed: true,
        feedback: { exact: "filled_pip", misplaced: "hollow_pip" }, hardVariant: { symbols: 8, codeLength: 5 }, dailySeed: true },
      reward: { antitoxin: { formula: "12 + 3*(guessesLeft)", params: { base: 12, perGuess: 3 } } },
      designNote: "pure mind, no twitch, 20-second sessions" },
    { id: "steadyhands", name: "Steady Hands", status: "launch", oilCost: 1, sessionTargetMs: [45000, 90000],
      rules: { type: "path_timing", pathWidthDp: { from: 24, to: 14 }, sutures: 3, holdMs: 800, steadiness: 100,
        drainOffPathPerSec: 4, drainIdlePerSec: 1, retryOilCost: 1 },
      reward: { shards: { formula: "2", params: { base: 2 } }, relicOnSRank: 1 },
      designNote: "consequence anxiety makes the win feel earned" },
    { id: "ledger", name: "The Ledger", status: "stretch", oilCost: 1, sessionTargetMs: [90000, 120000],
      rules: { type: "quiz", questions: 15, secondsEach: 20, options: 3, bankSize: 120 },
      reward: { study: { formula: "5 + correct", params: { base: 5, perCorrect: 1 } } },
      designNote: "cheap ritual that teaches the game's own systems" },
    { id: "candlerun", name: "Candle Run", status: "stretch", oilCost: 1, sessionTargetMs: [60000, 120000],
      rules: { type: "dice_board", cells: 30, rollMax: 3, cellTypes: ["resource", "fight", "setback", "relic"] },
      reward: { mixed: { formula: "cellValue", params: {} } },
      designNote: "gives the Back Room a board instead of another puzzle" },
  ],
};

// ---------------------------------------------------------------- simulation
function simulate() {
  const state = {
    grain: 60, timber: 40, herb: 10, silver: 0, antitoxin: 40, shards: 0, study: 0,
    levels: Object.fromEntries(BUILDINGS.map((b) => [b.id, 1])),
    heroLevels: {}, heroStars: {},
    cum: { grainIn: 0, grainOut: 0, timberIn: 0, timberOut: 0, valueIn: 0, valueOut: 0 },
  };
  HEROES.forEach((h) => { state.heroLevels[h.id] = 1; state.heroStars[h.id] = 1; });

  const rows = [];
  for (let n = 1; n <= F.nightCount; n++) {
    const g = (base) => Math.round(base * F.lootGrowth ** (n - 1));
    const income = { grain: g(120), timber: g(66), herb: g(40), silver: g(40), antitoxin: g(60), shards: Math.max(1, Math.round(n / 3)) };
    for (const b of BUILDINGS) {
      if (!b.output) continue;
      const L = state.levels[b.id];
      income[b.resource] += Math.round(b.output.base * b.output.growth ** (L - 1));
    }
    for (const [k, v] of Object.entries(income)) if (k !== "shards") state[k] += v;
    state.shards += income.shards;
    state.cum.grainIn += income.grain; state.cum.timberIn += income.timber;
    state.cum.valueIn += income.grain + income.timber + income.herb + income.silver + income.antitoxin;

    const ward = state.levels.ward_hall;
    let crews = 1 + Math.floor(ward / 3);
    const built = [];
    while (crews > 0) {
      const options = [];
      for (const b of BUILDINGS) {
        const L = state.levels[b.id];
        if (L >= b.maxLevel || b.unlockNight > n) continue;
        if (b.id !== "ward_hall" && L >= ward) continue;
        const nextCost = Math.round(b.base * b.growth ** L);
        const timberCost = Math.round(nextCost * 0.65);
        if (state.grain >= nextCost && state.timber >= timberCost) options.push({ id: b.id, role: b.role, nextCost, timberCost, to: L + 1 });
      }
      if (!options.length) break;
      const rank = (o) => (o.id === "ward_hall" ? 0 : o.role === "production" ? 1 : 2);
      options.sort((a, b) => rank(a) - rank(b) || a.nextCost - b.nextCost);
      const pick = options[0];
      state.grain -= pick.nextCost; state.timber -= pick.timberCost;
      state.cum.grainOut += pick.nextCost; state.cum.timberOut += pick.timberCost;
      state.cum.valueOut += pick.nextCost + pick.timberCost;
      state.levels[pick.id] = pick.to;
      built.push(`${pick.id}->${pick.to}`);
      crews--;
    }

    const cap = 5 + 5 * state.levels.ward_hall;
    const active = HEROES.filter((h) => h.unlockNight <= n);
    let bought = true;
    while (bought) {
      bought = false;
      active.sort((a, b) => state.heroLevels[a.id] - state.heroLevels[b.id] || a.unlockNight - b.unlockNight);
      for (const h of active) {
        const L = state.heroLevels[h.id];
        if (L >= cap) continue;
        const cost = Math.round(40 * 1.085 ** (L - 1));
        if (state.antitoxin < cost) continue;
        state.antitoxin -= cost; state.heroLevels[h.id] = L + 1; bought = true;
      }
    }

    const owned = HEROES.filter((h) => h.unlockNight <= n);
    const squadSize = Math.min(owned.length, n < 5 ? 2 : n < 9 ? 3 : n < 14 ? 4 : 5);
    const squad = [...owned].sort((a, b) => b.atk - a.atk).slice(0, squadSize);
    let squadDps = 0;
    let starSum = 0;
    for (const h of squad) {
      const L = state.heroLevels[h.id];
      const stars = Math.min(10, 1 + Math.floor(state.shards / (18 * n)));
      starSum += stars;
      squadDps += h.atk * HERO_STAT_GROWTH ** (L - 1) * RANK_MUL[h.rarity] * (1 + 0.06 * (stars - 1)) * 0.9;
    }
    const act = actOf(n);
    const gearMult = [0, 1.0, 1.25, 1.62, 2.25, 2.65, 2.85][act];
    const relicMult = [0, 1.0, 1.05, 1.10, 1.18, 1.25, 1.30][act];
    const towerMul = (1 + 0.06 * state.levels.watchtower) * 1.6;
    const plannedDps = Math.round(squadDps * gearMult * relicMult * towerMul);

    const night = nights[n - 1];
    rows.push({
      night: n, act, act_name: night.actName,
      difficulty_index: night.difficultyIndex, relative_threat: night.relativeThreat,
      required_dps: night.requiredDps, planned_dps: plannedDps, dps_ratio: r2(plannedDps / night.requiredDps),
      ward_level: state.levels.ward_hall, hero_level_cap: cap, squad_size: squadSize,
      avg_hero_level: Math.round(squad.reduce((a, h) => a + state.heroLevels[h.id], 0) / squad.length),
      avg_stars: r1(starSum / squad.length),
      buildings_sum_of_levels: Object.values(state.levels).reduce((a, b) => a + b, 0),
      builds_this_dawn: built.join(";"),
      income_grain: income.grain, income_timber: income.timber, income_herb: income.herb,
      income_silver: income.silver, income_antitoxin: income.antitoxin, income_shards: income.shards,
      cum_income_grain: state.cum.grainIn, cum_spend_grain: state.cum.grainOut,
      grain_balance: state.cum.grainIn - state.cum.grainOut,
      cum_income_value: state.cum.valueIn, cum_spend_value: state.cum.valueOut,
      is_boss_night: night.isBossNight ? 1 : 0, boss_id: night.bossId ?? "",
    });
  }
  return { rows, state };
}


const sim = simulate();

// ---------------------------------------------------------------- write
const writeJson = (name, obj) => {
  const p = path.join(OUT, name);
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + "\n");
  JSON.parse(fs.readFileSync(p, "utf8")); // validate
  return `${name}: ${(fs.statSync(p).size / 1024).toFixed(1)} KB`;
};

const meta = {
  version: 1,
  generated: "2026-12-23",
  game: "Last Ward",
  source: ["game-design.md", "systems-inventory.md"],
  formulas: {
    nightLoot: "round(base * 1.30^(night-1))",
    threatBudget: "12 * 1.32^(night-1)",
    enemyHp: `baseHp * ${F.enemyHpGrowth}^(night-1), then scaled per night to the authored target`,
    enemyAtk: `baseAtk * ${F.enemyAtkGrowth}^(night-1)`,
    requiredDps: "authored per night (TARGET_REQ); peakWaveHp is solved to match",
    waveShares: F.waveShares,
    buildingCost: "round(baseGrain * growth^(level-1)); timber = grain * 0.65",
    heroStat: "base * 1.069^(level-1) * rankMul * starMul",
    damage: "atk * skillMul * (1 - def/(def+150+25*attackerLevel)) * factionMul * critMul",
  },
  units: { time: "milliseconds unless suffixed", threat: "abstract points, 1 = one Ward Rat", dps: "damage per second" },
};

const out = [];
out.push(writeJson("nights.json", { meta, nights }));
out.push(writeJson("enemies.json", { meta, enemies: ENEMIES, bosses: BOSSES.map((b) => ({ ...b, body: BODIES[b.id] })),
  actMixes: Object.fromEntries(Object.entries(ACT_MIX).map(([k, v]) => [k, v.map(([id, share]) => ({ enemyId: id, share }))])),
  actNames: ACT_NAMES }));
out.push(writeJson("buildings.json", buildingsOut));
out.push(writeJson("upgrades.json", { meta: { version: 1, source: "game-design.md §5.3",
  studyPerNight: 1, studyPerBoss: 1, heroLevelCost: "round(40 * 1.09^(level-1))", shardsPerStar: "10*n" },
  research: researches, prestige: { ashesFormula: "floor(40 * (1 + nightsCleared/10) * (1 + echo))",
    echoModifiers: { enemyHp: 0.35, enemyAtk: 0.25, reward: 0.30 }, keeps: ["hero roster", "hero stars", "relics", "Medicine research"] } }));
out.push(writeJson("heroes.json", { meta: meta, ...heroesOut }));
out.push(writeJson("minigames.json", { meta: meta, ...minigamesOut }));

// CSV
const cols = Object.keys(sim.rows[0]);
const csv = [cols.join(","), ...sim.rows.map((r) => cols.map((c) => {
  const v = r[c];
  return typeof v === "string" && v.includes(",") ? `"${v}"` : v;
}).join(","))].join("\n") + "\n";
fs.writeFileSync(path.join(OUT, "balance.csv"), csv);

// ---------------------------------------------------------------- validation
const problems = [];
const warnings = [];
const nightRows = JSON.parse(fs.readFileSync(path.join(OUT, "nights.json"), "utf8")).nights;
if (nightRows.length !== 30) problems.push(`nights.json has ${nightRows.length} nights`);
for (const n of nightRows) {
  if (!Number.isFinite(n.requiredDps) || n.requiredDps <= 0) problems.push(`night ${n.id} requiredDps invalid`);
  if (n.requiredDps !== TARGET_REQ[n.id - 1]) problems.push(`night ${n.id} requiredDps ${n.requiredDps} != target ${TARGET_REQ[n.id - 1]}`);
  if (n.id > 5) {
    // the shipped wave must actually deliver the authored demand (boss + escorts included)
    const delivered = (n.peakWaveHp / (F.waveDurationMs / 1000)) * F.dpsSafety;
    if (Math.abs(delivered / n.requiredDps - 1) > 0.01) {
      problems.push(`night ${n.id} peak wave delivers ${delivered.toFixed(0)} dps against a target of ${n.requiredDps}`);
    }
  }
  if (n.id > 1) {
    const prev = JSON.parse(fs.readFileSync(path.join(OUT, "nights.json"), "utf8")).nights[n.id - 2];
    // A finale may sit just below its act's peak: the boss is mechanically harder, so
    // the throughput bar eases. Every other night must rise.
    const allowedDrop = n.isBossNight ? 0.15 : 0.02;
    if (n.requiredDps < prev.requiredDps * (1 - allowedDrop)) problems.push(`night ${n.id} requiredDps is not monotone`);
  }
  if (n.waves.length !== 5) problems.push(`night ${n.id} has ${n.waves.length} waves`);
  if (n.isBossNight !== Boolean(n.bossId)) problems.push(`night ${n.id} boss flag mismatch`);
  for (const w of n.waves) {
    if (w.agentCount < 1) problems.push(`night ${n.id} wave ${w.index} has no agents`);
    if (w.agentCount > F.agentsPerWave.cap + 1) problems.push(`night ${n.id} wave ${w.index} exceeds agent cap (${w.agentCount})`);
    if (!Number.isFinite(w.relativeThreat) || w.relativeThreat <= 0) problems.push(`night ${n.id} wave ${w.index} bad threat`);
    const counted = w.units.reduce((a, u) => a + (u.count || 0), 0);
    if (counted !== w.agentCount - (w.units.some((u) => u.isBoss) ? 1 : 0) - 0) {
      // agentCount includes the boss, unit count includes it too via count:1
      if (counted !== w.agentCount) problems.push(`night ${n.id} wave ${w.index} agentCount ${w.agentCount} != unit sum ${counted}`);
    }
  }
}
const csvRows = csv.trim().split("\n");
if (csvRows.length - 1 !== 30) problems.push(`balance.csv has ${csvRows.length - 1} data rows`);
if (csvRows[0].split(",").length !== cols.length) problems.push("csv header/column mismatch");

// The sim in this file is an optimistic floor (it models gear and relics as
// multipliers). `npm run arc` is the arbiter; only a *shortfall* is worth a warning.
const offBand = sim.rows.filter((r) => r.dps_ratio < 0.80);
if (offBand.length) warnings.push(`simulated power below target: ${offBand.map((r) => `${r.night}(${r.dps_ratio})`).join(" ")}`);
const late = sim.rows[29];
if (late.grain_balance < 0) warnings.push(`player ends 30 nights short ${late.grain_balance} grain`);

console.log(out.join("\n"));
console.log(`balance.csv: ${(fs.statSync(path.join(OUT, "balance.csv")).size / 1024).toFixed(1)} KB, ${csvRows.length - 1} rows`);
console.log("VALIDATION:", problems.length ? problems : "ok");
if (warnings.length) console.log("WARNINGS:", warnings.join(" | "));

console.table(sim.rows.map((r) => ({
  N: r.night, act: r.act, req: r.required_dps, planned: r.planned_dps, ratio: r.dps_ratio,
  ward: r.ward_level, cap: r.hero_level_cap, squad: r.squad_size, avgL: r.avg_hero_level,
  lvls: r.buildings_sum_of_levels, grain: r.grain_balance,
})));
