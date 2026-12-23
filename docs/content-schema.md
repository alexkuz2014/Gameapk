# Last Ward — content format

Two layers, and the split matters:

1. **Generated data** — `src/content/data/*.json`, produced by `tools/gen-balance.mjs`
   (`npm run data`). Machine-authored, validated, never edited by hand. This is the balance
   thread's territory.
2. **Authored content** — `src/content/economy.ts` (towers, powers, lantern rewards, boss
   bodies). Small, hand-written, only for things the data package has no file for yet. Each
   block carries the design-doc section it comes from.

TypeScript types for layer 1 live in `src/content/schema.ts`; typed loaders and derived helpers
live in `src/content/index.ts`. Nothing else in the codebase parses JSON directly.

---

## The contract

`src/content/index.ts` exports exactly these values. Treat it as the API.

```ts
NIGHTS: NightData[]                 // 30
nightData(n): NightData             // clamped to 1..30
requiredDpsFor(n): number

HERO_DATA: HeroData[]               // 10
HERO_BY_ID: Record<string, HeroData>
HERO_GROWTH: number                 // 1.083, from heroes.json meta.statModel
RANK_MUL: Record<string, number>    // SR 1.0 / SSR 1.18 / UR 1.38

ENEMY_LIST / ENEMY_BY_ID            // 7 templates
BOSS_BY_ID: Record<string, BossKit> // 6 kits
ACT_NAMES

BUILDING_LIST / BUILDING_BY_ID      // 10 buildings x 12 levels
buildingLevel(id, level)
buildingEffects(id, level)          // flattened effects object
productionPerDay(id, level)

RESEARCH, UPGRADE_META, PRESTIGE
MINIGAME_CONFIG / MINIGAME_CONFIG_BY_ID
TRIAGE_RULES, TRIAGE_REWARD
```

Required fields per file (minimum the engine actually reads):

### nights.json → `NightData`

| field | used for |
|---|---|
| `id`, `act`, `actName`, `isBossNight`, `bossId` | briefing, save, act naming |
| `requiredDps` | the briefing's "DPS the night demands", and the amber/red verdict |
| `peakWaveHp`, `totalEnemyHp` | forecast text |
| `bossHp` | briefing boss card |
| `waves[]` | the whole night: `units[] {enemyId,count,hpEach,atkEach}`, `agentCount`, `waveDurationMs`, `spawnIntervalMs`, `subWaves` |

The director (`src/sim/director.ts`) does **not** scale HP: `hpEach`/`atkEach` are the truth for
that night. It only decides spawn order and spacing inside `waveDurationMs`.

### enemies.json

`enemies[]` templates must keep: `id`, `hp`, `atk`, `def`, `speed`, `armor`, `threat`,
`faction`, `behaviour`, `radius`, and where relevant `range`, `cleaveTargets`, `aura`,
`deathEffect`, `shield`. Implemented behaviours today: `advance`, `runner`, `cleave`, `aura`,
`death_puddle`, `shield_fire`, `ranged`.

`bosses[]` kits must keep: `id`, `name`, `mechanic`, `telegraphMs`, `readable`. Implemented
mechanic: `split` (Rat King). The other five resolve as a plain heavy walker until their seam
(§3 in `docs/seams.md`) lands. Boss body stats are not in the data; they live in
`BOSS_BODIES` in `src/content/economy.ts`.

### heroes.json

`heroes[]`: `id`, `name`, `rarity`, `faction`, `role`, `unlockNight`, `atk`, `hp`, `def`,
`rankMul`, `skills[] {id,name,type,target,mult,cooldownMs,durationMs}`.
`meta.statModel.growthPerLevel` is read at runtime — change it and the whole curve moves.

### buildings.json

`buildings[]`: `id`, `name`, `role`, `unlockNight`, `maxLevel`, `levels[]` with
`costGrain`, `costTimber`, `crew`, `requiresWardLevel`, `requiresNight`, and
`effect.effects` (flattened: `altarHp`, `heroLevelCap`, `crews`, `towerDamagePct`,
`squadSize`, `globalPct`, `buildCostReductionPct`, `heroStartHpPct`) or
`effect.productionPerDay` + `effect.resource`.

Gate rule the engine applies (documented decision, see `docs/seams.md`): a building's level may
not stand more than **one** level above the Ward Hall, i.e. `requiresWardLevel - 1`. Read
literally, the data gates every building one level ahead of the Hall, which leaves dawns with a
single legal build.

### minigames.json

Each entry: `id`, `name`, `status`, `oilCost`, `rules`, `reward`. Triage reads
`rules.slots`, `rules.stages.{count,cardsByStage,typesByStage}`, `rules.helpers` and
`reward.shards.params.{base,perUnit}` at runtime — the numbers are not duplicated in code.

---

## Adding a content file

1. Add the generator block in `tools/gen-balance.mjs` (constants at the top, one section per
   file, then `writeJson`).
2. `npm run data` — it re-validates counts and rewrites every file.
3. Add its types to `src/content/schema.ts` and its loader + derived helpers to
   `src/content/index.ts`.
4. Add one test to `tests/sim.test.ts` that proves the loader reads what the file says.
5. `npm test && npm run build`.

Never introduce a number in `src/sim` or `src/meta` that exists in a data file. If you need a
new number in the sim, either it is a formula constant (goes in `src/content/tuning.ts` with a
comment naming its design-doc section) or it belongs in the data package.
