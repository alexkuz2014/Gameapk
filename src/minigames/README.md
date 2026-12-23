# Seam: the Back Room mini-games

**Owner:** mini-games specialist. **Owns this folder, one file per game.**

## What exists

- `types.ts` — the whole contract: `MiniGame` (`id`, `name`, `oilCost`, `rewardCurrency`,
  `blurb`, `mount`), `MiniGameApi` (`rng`, `stage`, `finish`), `MiniGameResult` and its
  optional `summary` line.
- `registry.ts` — `registerMiniGame`, `getMiniGame`, `listMiniGames`.
- `index.ts` — the six launch doors in the order the ward opens them, plus
  `registerMiniGames()` (idempotent; `src/ui/app.ts` calls it on boot).
- `rewards.ts` — `oilCostOf`, `pay`, `toCurrency`: the one place the data file's reward
  bucket names are turned into currencies the save knows.
- `ui.ts` — shared chrome (`makeShell`, `meter`, `bar`, `rafLoop`) and the injected
  stylesheet. A game never touches `src/styles.css`.
- The six games: `triage.ts`, `alchemy.ts`, `bottlesort.ts`, `rathunt.ts`, `runelock.ts`,
  `steadyhands.ts`.

The Back Room screen in `src/ui/app.ts` lists whatever the registry holds and pays whatever
`finish()` returns, so a new game needs no UI work. (It was triage-only until this seam
landed; the host is registry-driven now and the doors come from `minigames.json`.)

## Hard rules

- One file per game; register it once, through `index.ts`.
- No imports from `src/ui`. Styles are injected from this folder.
- Return rewards as `{ currency, amount }[]`; never write `save.resources` yourself.
- Read numbers from `minigames.json` (`MINIGAME_CONFIG_BY_ID[id]`), do not retype them.
- `finish()` exactly once, including on failure. A lost session still returns what it earned.
- Deterministic: every random draw goes through `api.rng`, and every clock is driven by the
  `dt` the rAF loop hands in. No `Math.random`, no `Date.now`, no `performance.now`.

## How a session is paced

Each game keeps its rules in a session class that has no DOM in it (`AlchemySession`,
`BottleSession`, `RatSession`, `RuneSession`, `SteadySession`), so `tests/minigames.test.ts`
can play a whole session in node. The view class renders that state and forwards taps.

`stage` from the API picks the rung of the data's difficulty ramp; how many rungs a session
covers is derived from `sessionTargetMs` (Rune Lock: two locks, Bottle Sort: three levels).
A fresh session ends in a win or a legible fail inside the data's target window.

## Commands that prove it works

```bash
npm test                  # tests/minigames.test.ts: board sizing, reward formulas,
                          # win and fail paths, generated-board solvability, pacing
npm run shots             # 21..28: every door played with real taps
npm run dev               # Ward -> Back Room -> Play
```

`tools/shots.mjs` drives each door through the real UI. Steady Hands exposes its session on
the canvas (`canvas.session`) so a scripted run can trace the wound instead of guessing it.

## Done means

A fresh session is playable to a win or a legible fail in 60-150 s, the fail state is the
player's fault and obvious, rewards match the data file, and the door appears with the right
oil cost. Remaining from the inventory: The Ledger, Candle Run (stretch).

## Data gaps this seam had to resolve

- Reward buckets name real currencies directly (`herbs` for Bottle Sort, `shards` for Steady
  Hands). The data originally spelled these `herb` and `relicFragments`; the balance pass
  renamed them at the source, so `rewards.ts` has no alias table and `toCurrency` accepts
  only the eight currencies in the save.
- Alchemy and Rat Hunt need numbers the data file does not carry (rat hp and speed, spawn
  cadence, lantern notches, the hex board's seal count). Those sit in a named `AUTHORED`
  block at the top of each file, never inline in the logic.
