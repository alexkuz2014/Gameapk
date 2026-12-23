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
npm ci               # clean machine, exactly the locked dependency tree
npm test             # 33 tests: determinism, damage/faction math, wave director,
                     # save migration, economy closure, boss split, triage rules
npm run build        # tsc --noEmit + vite build must be clean
npm run check        # fails if dist/ has absolute paths or any http(s) reference
npm run balance      # headless auto-player, nights 1-6: result, altar HP, DPS vs required
npm run arc          # per-night planned vs required DPS for all 30 nights, wall marked
npm run arc:gate     # fails if the progression wall moves EARLIER than tools/arc-baseline.json
npm run mq -- --main # merge gate: gates a branch (or main) in a scratch clone
npm run shots        # drives the built game in headless Chrome, writes renders/*.png
npm run shots:360    # the same pass at 360 px, the narrowest target phone
npm run data         # regenerate src/content/data from tools/gen-balance.mjs
```

A clean checkout needs nothing but `npm ci` — no credentials, no runtime network, no generated
files missing from the repo. `npm run check` is the guard that keeps the built bundle
wrap-safe: relative paths only, no remote references, every referenced asset present.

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

## Ship it as an APK (deferred — the path is wired, the toolchain is not installed)

The web build is already wrap-safe (`npm run check` proves it: relative asset paths, no
`http(s)` references, no runtime network use). The Capacitor config is committed; the Android
platform is not, because this machine has no JDK, gradle or Android SDK and the brief defers the
wrap to a later wave.

Once the toolchain exists (recipe in `handoffs/game/tech-assessment.md` §3.1): Temurin JDK 21,
`cmdline-tools;latest`, `platform-tools`, `platforms;android-36`, `build-tools;36.0.0` —
~1.1 GB down, ~3.5 GB installed, no Android Studio needed.

```bash
npm run cap:install     # @capacitor/cli + core + android (one-time)
npm run cap:add         # npx cap add android — writes the android/ platform project
npm run cap:sync        # npm run build + npx cap sync android
npm run cap:run         # cap:sync + gradlew.bat assembleDebug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Notes for whoever takes it:

- `capacitor.config.json` pins `appId` `com.alexkuz2014.lastward`, `webDir` `dist`, background
  `#2A2724`. Lock portrait in `android/app/src/main/AndroidManifest.xml`
  (`android:screenOrientation="portrait"`) — Capacitor does not do that for you.
- Signing keystores never enter the repo. Debug builds install unsigned; a release build needs a
  keystore generated locally and kept outside the tree.
- Saves live in WebView `localStorage`: they survive app restarts but not an uninstall.
  `@capacitor/preferences` is the upgrade if that matters.

## Docs

- `docs/seams.md` — the six specialist seams: folder, interface, proof command, done-criteria.
- `docs/content-schema.md` — the content contract (generated data + authored economy content).
- `docs/save-schema.md` — save versions, migration rules, and what never accrues offline.
- `docs/merge-queue.md` — how a seam branch becomes `main`, and what the gate checks.
- `src/*/README.md` — one page per seam folder, the same contract stated where the code lives.
