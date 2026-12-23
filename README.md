# Last Ward

An offline, portrait, one-thumb survival grinder: every night a plague ward is attacked,
every dawn you spend what you scavenged to make it stronger. TypeScript + canvas, no game
framework, no network at runtime.

The design it implements: `handoffs/game/game-design.md` (crew handoff folder), with all
balance numbers loaded from `src/content/data/*.json` — machine-generated, never hand-edited
here. Where the data and the prose disagree, the data wins (`src/content/data/README.md` §5).

## Run it

```bash
npm install          # once
npm run dev          # http://127.0.0.1:5173 — playable in Chrome or on a phone over Wi-Fi
npm run build        # typecheck + production build into dist/
npm run preview      # serve dist/ at http://127.0.0.1:4173
```

## Verify it

```bash
npm test             # 32 tests: determinism, damage/faction math, wave director,
                     # save migration, economy closure, boss split, triage rules
npm run build        # tsc --noEmit + vite build must be clean
npm run balance      # headless auto-player, nights 1-6: result, altar HP, DPS vs required
npm run shots        # drives the built game in headless Chrome, writes renders/*.png
npm run data         # regenerate src/content/data from tools/gen-balance.mjs
```

`npm run shots` needs a Chrome install (`CHROME_PATH` overrides the default
`C:/Program Files/Google/Chrome/Application/chrome.exe`) and a preview server on port 4173
(`npm run preview`). It fails the run on any console or page error.

## How the game is put together

```
src/
  content/      typed loaders for the balance data + the towers/powers the data has no file for
    data/       nights.json, enemies.json, heroes.json, buildings.json, upgrades.json,
                minigames.json, balance.csv — generated, do not edit
  sim/          deterministic, DOM-free, no imports from render/ui
    night.ts    the whole night: waves, enemies, heroes, towers, powers, outcome
    combat.ts   the damage formula, faction counters, hero stat growth, level costs
    director.ts reads a night's authored waves into spawn timelines; forecasts DPS
    lane.ts     the lane polyline, tower slots, hero anchors (world units = metres)
    rng.ts      seeded mulberry32; every random draw in the sim goes through one
  meta/         the dawn: buildings, income, hero levels, loot, squad assembly
  save/         versioned schema + migration table + storage (localStorage, memory fallback)
  render/       canvas renderer; reads sim state, writes nothing back
  ui/           DOM screens and HUD; the only layer that knows about the DOM
  minigames/    the Back Room contract, a registry, one real game (Triage)
tools/
  gen-balance.mjs  the balance generator (writes src/content/data)
  balance.ts       headless auto-player used for tuning
  shots.mjs        headless-Chrome smoke test + screenshot pass
tests/             vitest suites (node environment, no browser needed)
```

Rules that keep the port cheap later:

- `src/sim` never imports `window`, `document`, or anything from `render`/`ui`.
- All asset paths are relative (`base: "./"`), so a WebView/file:// wrap needs no origin.
- Saves are one JSON blob with an explicit `version` and a migration table.
- Nothing resolves by real time. Closing the app and coming back resumes the same night.

## What this build is

A spine plus one genuinely playable night: nights 1-5 of Act I with the Rat King on night 5,
six buildings, three heroes, three towers, two powers, dawn building and hero levelling, a
versioned save, and the Triage mini-game. Nights 6-30 load and play (the data is all there)
but have no bespoke art, acts, or bosses beyond what the engine resolves generically.

See `docs/seams.md` for who owns what next and `docs/content-schema.md` for the content format.
