# Seam: the Back Room mini-games

**Owner:** mini-games specialist. **Owns this folder, one file per game.**

## What exists

- `types.ts` — the whole contract: `MiniGame` (`id`, `name`, `oilCost`, `rewardCurrency`,
  `blurb`, `mount`), `MiniGameApi` (`rng`, `stage`, `finish`) and `MiniGameResult`.
- `registry.ts` — `registerMiniGame`, `getMiniGame`, `listMiniGames`.
- `triage.ts` — a complete game (7 slots, card triples, 10 stages, three helpers) that reads
  its rules and reward formula from `minigames.json` through `src/content`.

The Back Room screen is generic: it lists whatever the registry holds and pays whatever
`finish()` returns. A new game needs no UI work.

## Hard rules

- One file per game; register it once. No imports from `src/ui`.
- Return rewards as `{ currency, amount }[]`; never write `save.resources` yourself.
- Read numbers from `minigames.json` (`MINIGAME_CONFIG_BY_ID[id]`), do not retype them.
- `finish()` exactly once, including on failure. A lost session still returns what it earned.

## Commands that prove it works

```bash
npm test                  # triage board sizing + reward formula
npm run shots             # 08-triage.png / 09-triage-play.png
npm run dev               # Ward -> Back Room -> Play
```

## Done means

A fresh session is playable to a win or a legible fail in 60-150 s, the fail state is the
player's fault and obvious, rewards match the data file, and the door appears with the right
oil cost. Remaining: Alchemy, Bottle Sort, Rat Hunt, Rune Lock, Steady Hands (launch),
The Ledger, Candle Run (stretch).
