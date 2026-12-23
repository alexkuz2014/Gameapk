# Seam: progression and economy

**Owner:** progression specialist. **Owns `src/meta/ward.ts`** and the economy parts of the
dawn screen. `src/save/schema.ts` changes require a migration (see `docs/save-schema.md`).

## What exists

Pure functions over `SaveState`: `build`, `levelHero`, `income`, `nightLoot`,
`applyNightResult`, `buildingCostFor`, `buildingGateReason`, `squadFor`, `altarMaxHp`,
`startLanterns`, `relaunchSummary`, and the resource helpers `addResources` / `pay`.

## Hard rules

- Every resource change goes through `addResources` / `pay` so `save.ledger` stays exact.
  The test `closes the economy` asserts `start + earned − spent === balance` per currency.
- Nothing resolves by real time (rule R1). A relaunch grants nothing.
- Building effects are read from `buildings.json` (`buildingEffects(id, level)`), never typed.
- One build per crew per dawn; crews come from the Ward Hall's effect.

## Commands that prove it works

```bash
npm test          # economy closure, rout pays 40% and does not advance the day, gates
npm run balance   # 6-night grain curve must stay positive and climb
```

## Done means

No resource is created outside `addResources`, the ledger reconciles after any sequence of
dawns and nights, an old save still loads through the migration table, and a dawn always
offers at least two defensible choices (rule R3).

## Baseline note for the next migration

A fresh ward (`newSave()`) starts with ten building levels and Agnes at **L3**
(`granary 2, sawpit 2, herb garden 1, watchtower 1, infirmary 1`), which is what
`balance.csv` assumes for night 1. Before `c967667` it was three buildings and an L1 hero,
so any curve comparison against an older build measures a different starting point.

`npm run arc` prints the greedy auto-player's planned-vs-required DPS for all 30 nights and
marks the wall; `npm run arc:gate` fails if the wall moves earlier than
`tools/arc-baseline.json`. Closing that wall is this seam's job (research, gear, stars, the
Barracks' fourth slot) — not a change to `src/meta/ward.ts` income.
