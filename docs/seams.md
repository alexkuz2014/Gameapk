# Last Ward — specialist seams

Every seam below is a folder plus an interface that already exists in this build. A specialist
owns the folder, implements the interface, and proves it with the listed command. Nothing on
this page requires touching `src/sim/night.ts`, `src/meta/ward.ts`, or the screen router —
if it does, that is a bug in the seam and the build lead fixes the seam instead.

Ground rules for every seam:

- `src/sim` stays DOM-free and deterministic. If your change can make two runs of the same
  night differ, it is wrong. `npm test` runs the determinism digest; keep it green.
- Nothing resolves by real time. No `Date.now()` in gameplay, no timers that pay out.
- No network, no remote assets, no analytics. Everything ships in `dist/`
  (`npm run check` fails the build if `dist/` has absolute paths or any `http(s)` reference).
- Each seam folder carries its own `README.md` restating this contract where the code lives.
- Numbers belong in `src/content/data/*.json` (via `npm run data`), not in code.

---

## 1. Balance data — owner of `src/content/data/` + `tools/gen-balance.mjs`

**Owns** `src/content/data/*.json`, `tools/gen-balance.mjs`. Nobody else edits those files.

**Interface** the data package already consumed by the engine: `nights.json`, `enemies.json`,
`heroes.json`, `buildings.json`, `upgrades.json`, `minigames.json` (see `docs/content-schema.md`).

**Proof it works**

```bash
npm run data     # regenerates every file and re-validates it (30 nights, 5 waves, agent counts)
npm test         # content integrity + economy closure tests read the same files
npm run balance  # the auto-player must land inside 0.67-1.21 DPS ratio for nights 1-30
```

**Done means** `npm run data` is byte-stable across two runs, all 30 nights resolve, and the
auto-player clears nights 1-5 without a rout and routs nothing it should win. Changing enemy
growth or hero growth requires retuning the other (they are coupled).

---

## 2. Mini-games — owner of `src/minigames/`

**Owns** one file per game in this folder, registered once from `src/main.ts`. Keep the
registration list there until it passes three games, then move it into a barrel file in this
folder.

**Interface** (`src/minigames/types.ts`, deliberately small):

```ts
export interface MiniGame {
  id: string;                 // matches minigames.json
  name: string;
  oilCost: number;            // read from the data file, not typed
  rewardCurrency: CurrencyId;
  blurb: string;
  mount(root: HTMLElement, api: MiniGameApi): MiniGameInstance;
}
export interface MiniGameApi {
  rng: () => number;          // seeded per session by the Back Room
  stage: number;
  finish(result: MiniGameResult): void;   // call exactly once, however the session ends
}
```

Rules: one file, no imports from `src/ui` (the Back Room host is generic), rewards returned as
`{ currency, amount }[]` and paid through the normal economy — never write `save.resources`
yourself.

**Proof it works**

```bash
npm test                                  # triage board sizing + reward formula tests
npm run shots                             # 08-triage.png / 09-triage-play.png
npm run dev                               # then: Ward → Back Room → Play
```

**Done means** a fresh session is playable to a win or a fail in 60-150 s, the fail state is
legible, rewards match `minigames.json`, and the door appears in the Back Room with the right
oil cost. Remaining games to build: Alchemy, Bottle Sort, Rat Hunt, Rune Lock, Steady Hands
(launch), The Ledger, Candle Run (stretch).

---

## 3. Heroes and squad AI — owner of `src/sim/heroes.ts`

**Owns** `src/sim/heroes.ts` (already created, with its `README.md`) plus the hero half of
`src/sim/night.ts` *by agreement with the build lead* (the entity loop stays one file for now).

**Interface** `src/sim/heroes.ts` exports the `SkillType` union, the two lists
`IMPLEMENTED_SKILLS` / `PENDING_SKILLS`, and `HeroController`:

```ts
export interface HeroController {
  id: string;
  tick(ctx: HeroContext, dt: number, rng: () => number): void;
}
```

Behaviour is resolved by the `runSkills()` switch in `src/sim/night.ts`, one `case` per
implemented type: `heal`, `shield`, `aoe`, `dot`, `aggro`, `cleanse`. Pending (authored in
`heroes.json`, currently no-ops): `aoe_dot`, `atk_buff`, `barricade_buff`, `charge`, `cleave`,
`crit_buff`, `damage_reduction`, `debuff`, `execute`, `invuln`, `line`, `multi`. Add a case,
don't restructure the loop, and move the type between the two lists in the same commit — the
test `every hero skill type is implemented or declared pending` enforces it.

**Proof it works**

```bash
npm test         # determinism digest must stay identical for the same seed + inputs
npm run balance  # squad DPS readout moves the way you expect
```

**Done means** every skill `type` in `heroes.json` resolves to something a player can see in
the battlefield (a shield ring, a damage number, a burn), squad orders (Hold/Push/Focus) work,
and the determinism test still passes.

---

## 4. UI / HUD polish — owner of `src/ui/` + `src/styles.css` + `src/render/`

**Owns** `src/ui/app.ts` (screens), `src/styles.css`, `src/render/scene.ts`.

**Interface** the renderer takes `(ctx, sim, opts)` and reads `sim` state only; the HUD reads
`sim.altarHp`, `sim.lanterns`, `sim.waveIndex`, `sim.flareCd`, `sim.antitoxinCd`,
`sim.nextWaveIn`, `sim.currentDps()`. Screens are functions returning one `HTMLElement`;
navigation is `app.show("ward" | "briefing" | "battle" | "dawn" | "backroom" | "triage")`.

**Proof it works**

```bash
npm run build && npm run preview      # then open on a 360-412 px viewport
npm run shots                         # 12 screenshots, fails on any console error
```

**Done means** every screen reads at 360 px wide, every tap target ≥ 48 dp, no screen scrolls
horizontally, and the palette stays inside the six locked values (Bone / Ash / Iron / Rust /
Lamp / Rot). Lamp is the only colour on an interactable.

---

## 5. Progression and economy — owner of `src/meta/ward.ts`

**Owns** `src/meta/ward.ts`, the dawn screen's economy parts, and `src/save/schema.ts` changes
(which need a migration — never edit a shipped version).

**Interface** pure functions over `SaveState`: `build()`, `levelHero()`, `income()`,
`nightLoot()`, `applyNightResult()`, `buildingCostFor()`, `buildingGateReason()`. Every resource
change goes through `addResources()` / `pay()` so `save.ledger` stays exact.

**Proof it works**

```bash
npm test          # "closes the economy" test: start + earned - spent === balance, per currency
npm run balance   # 6-night progression: grain balance must stay positive and climb
```

**Done means** no resource can be created except by `addResources`, the ledger reconciles after
any sequence of dawns and nights, offline relaunch never grants anything, and a save written by
an older version still loads (migration table in `src/save/schema.ts`).

---

## 6. Audio — owner of `src/audio/`

**Owns** `src/audio/` (already created: `types.ts`, `index.ts`, `README.md`) and nothing else.

**Interface** already in the tree, wired but silent:

```ts
export interface AudioBus {
  unlock(): void;                            // first user gesture; idempotent
  play(id: SoundId, opts?: { gain?: number }): void;
  setMuted(muted: boolean): void;
}
```

`src/audio/index.ts` exports the single `audio` bus (a `SilentBus` today) and
`unlockAudioOnFirstGesture()`, which the app already calls. Swap the implementation there and
nothing else in the app changes.

Constraints from the tech assessment: WebView audio needs a gesture to unlock, keep every
sample under 200 ms, pre-decode at boot, no network fetch (bundle the files). The Bell tower
should actually play the ward motif — `sim` already knows when a Bell is built and when its
stun fires.

**Proof it works**

```bash
npm run build && npm run preview   # first tap unlocks audio, no console warnings
npm run check                      # dist/ stays wrap-safe
npm run shots                      # must stay free of console errors
```

**Done means** taps, hits, Altar damage, wave clears, and the Flare all have a sound, muting is
one control, and nothing is fetched over the network.

---

## Not seams (build lead owns them)

- `src/sim/night.ts` entity loop order, `src/sim/lane.ts` geometry, `src/sim/rng.ts`.
- The screen router and save lifecycle in `src/ui/app.ts` / `src/main.ts`.
- `dist/` packaging and the deferred Capacitor wrap.
