# Seam: progression and economy

**Owner:** progression specialist. **Owns `src/meta/ward.ts`**, the new content files
`src/content/data/gear.json`, `src/content/data/relics.json` and `src/content/data/progression.json`,
the economy parts of the dawn, the Ward Book screen and the Reckoning confirm screen in
`src/ui/app.ts`. `src/save/schema.ts` changes require a migration (see `docs/save-schema.md`).

## What exists

Pure functions over `SaveState`: `build`, `levelHero`, `starUpHero`, `income`, `nightLoot`,
`nightDrops`, `applyNightResult`, `buildingCostFor`, `buildingGateReason`, `squadFor`, `altarMaxHp`,
`startLanterns`, `relaunchSummary`, the resource helpers `addResources` / `pay` / `addProduction` /
`openCrate`, and the five progression systems:

| System | Entry points | Data | Where it lands |
|---|---|---|---|
| **Research** (33 nodes) | `researchView`, `researchGateReason`, `buyResearch` | `upgrades.json` costs/effects, `progression.json` Study curve + tier gate | squad HP/DEF, tower damage, production, loot, crews, Lamp Oil |
| **Gear** (4 slots × 3 tiers) | `gearTierGate`, `craftGear`, `equipGear`, `wornItem` | `gear.json` | squad ATK/HP/DEF/attack speed/crit |
| **Relics** (40, 6 sets) | `grantRelic`, `ownedRelics`, `relicStatLines`, `relicLevel` | `relics.json` | the same channels, plus altar HP, lanterns, loot, Study, infection |
| **Workers** | `workerPool`, `assignWorker`, `clearWorker`, `income` | `buildings.json` `workerSlots`, `progression.json` bonus | production (+35% a worker), Infirmary relieves infection |
| **Infection** | `infectionGain`, `infectionSquadMul`, `treatInfection`, `advanceInfection` | `progression.json` | squad starting HP (the engine has no heal channel to cut) |
| **Reckoning / Echo** | `prestigeReady`, `ashesFor`, `reckoningPreview`, `reckoning`, `buyAshNode` | `upgrades.json` prestige, `progression.json` cards + Ash tree | the next run: lanterns, costs, infection, loot, crew |

Every stat an authored effect can carry is a `StatKey` in `ward.ts`, and `globalModifiers()` is the
only place they are summed. A relic that names a stat the night does not read is a bug: the test
`authors 40 relics across 6 sets, every stat on a live channel` fails on it.

**One policy function is exported for instruments and tests**: `systemDawn(save)` — staff the yard,
study what the Scriptorium allows, star up the front line, craft and wear gear, burn herbs once the
plague is worth the price. `tools/autoplay.ts` calls it so `npm run balance` / `npm run arc` measure
the systems a player actually has.

## Hard rules

- Every resource change goes through `addResources` / `pay` so `save.ledger` stays exact.
  The tests `closes the economy` and `reconciles after nights, research, craft, stars, herbs and Ash`
  assert `start + earned − spent === balance` per currency.
- Nothing resolves by real time (rule R1). A relaunch grants nothing; production overflow waits in
  `save.crate` for a dawn the player earns by playing.
- Building effects are read from `buildings.json` (`buildingEffects(id, level)`), never typed.
- Numbers live in the content JSON. The only numbers in `ward.ts` are the channel *mappings*
  (`RESEARCH_CHANNELS`, the crit conversion) — those are formula shape, not balance.
- Gear and relic effects reach the night only through `NightSetup` and `SquadMember`. If an effect
  needs a field the night does not read (enemy speed, per-hero crit), that is a `night.ts` seam
  change and it belongs in a report, not in a patch here.

## Commands that prove it works

```bash
npm test          # v2→v3 migration, economy closure across every new sink, research gates,
                  # gear/relic/star/infection/prestige behaviour, stockpile + crate, determinism
npm run balance   # the 6-night read must stay positive and climb
npm run arc       # nights 1-30, act framing, where the walls are
npm run shots     # the Ward Book and the Reckoning confirm are in the set
```

## Done means

No resource is created outside `addResources`, the ledger reconciles after any sequence of dawns and
nights, an old save still loads through the migration table, and every new system changes a number the
briefing or the battlefield shows. A dawn always offers at least two defensible choices (rule R3).

## Baseline note for the next migration

A fresh ward (`newSave()`) starts with ten building levels and Agnes at **L3**
(`granary 2, sawpit 2, herb garden 1, watchtower 1, infirmary 1`), which is what
`balance.csv` assumes for night 1. Before `c967667` it was three buildings and an L1 hero,
so any curve comparison against an older build measures a different starting point.

`npm run arc` prints the greedy auto-player's planned-vs-required DPS for all 30 nights and marks the
wall; `npm run arc:gate` fails if the wall moves earlier than `tools/arc-baseline.json`. Closing that
wall is the product of the systems in this folder, never an income bump: the ruling is that income,
antitoxin, hero cost and the data JSONs stay as they are until `seam/balance-openers` re-authors the
arc at the source.
