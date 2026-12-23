# Seam: balance data

**Owner:** balance data specialist. **Owns `src/content/data/` and `tools/gen-balance.mjs`.**

## What exists

- `data/` — `nights.json`, `enemies.json`, `heroes.json`, `buildings.json`, `upgrades.json`,
  `minigames.json`, `balance.csv`. Machine-generated. **Never edit these by hand.**
- `gen-balance.mjs` (in `tools/`) — the generator; change a constant at the top and it rewrites
  every file and re-validates the package.
- `schema.ts` — TypeScript types for those files. `index.ts` — the only place that reads them.
- `economy.ts` — the authored content the package has no file for yet (towers, powers, lantern
  rewards, boss bodies). It moves into a loader the day `towers.json` exists.

## Hard rules

- The data wins over prose: if `game-design.md` disagrees with a file, the file is right.
- Enemy growth and hero growth are coupled — change one, expect to retune the other.
- Nothing in `src/sim` or `src/meta` may hold a number that exists in a data file.

## Commands that prove it works

```bash
npm run data      # regenerates every file and re-validates (30 nights, 5 waves, agent counts)
npm test          # content integrity + economy tests read the same files
npm run balance   # auto-player must keep nights 1-5 clearable and nights 16-19/22-25 the peaks
```

## Done means

`npm run data` twice in a row is byte-identical, all 30 nights resolve, `npm run balance`
keeps the DPS ratio inside 0.67-1.21, and no test needed changing except the ones that assert
the numbers you deliberately moved.
