# Save schema — versions and how to migrate

The save is **one JSON blob** in `localStorage` under the key `lastward.save.v1`
(`src/save/store.ts`). The blob carries its own `version`; the key does not change when the
version does.

Types live in `src/save/schema.ts`. Current version: **3**.

## What is in it

| Field | Meaning |
|---|---|
| `version` | schema version, integer |
| `wardSeed` | seed for wave generation; changes only on a new ward |
| `night` | the night the ward is about to face |
| `day` | nights survived (the only progress clock; there are no real-time timers) |
| `resources` | every currency in `CURRENCIES`, missing keys default to 0 |
| `buildings` | building id → level (0 = not built) |
| `heroes` | hero id → `{ level, stars }` |
| `dawnPending` | the night is resolved and the dawn has not been spent |
| `buildsThisDawn` | builds already spent against this dawn's crews |
| `stats` | runs, clears, held, routs, kills, bestNight, playSeconds |
| `ledger` | per-currency `earned` / `spent` totals, so economy closure stays provable |
| `research` | research node ids bought from `upgrades.json` (Medicine survives a Reckoning) |
| `relics` | relic id → level 1–3; a duplicate drop upgrades instead of wasting |
| `gear` | `{ equipped: hero id → slot id → item id, bag: item id[] }` |
| `infection` | ward-wide plague load 0–100, burned down with Herbs at dawn |
| `workers` | building id → townsfolk posted there (`buildings.json` `workerSlots` caps it) |
| `echo` | Reckonings survived; each one turns on the next Echo card |
| `ashes` | prestige currency, spent on the Ash tree (not one of the eight run currencies, so it is not in `ledger`) |
| `ashNodes` | Ash tree node ids bought |
| `crate` | production above the stockpile cap, waiting for the next dawn you earn by playing |
| `createdAt`, `updatedAt` | informational only; nothing in the game reads them |

## Version history

| Version | Change | Migration |
|---|---|---|
| 1 | first shipped shape. No ledger, no `buildsThisDawn`. | — |
| 2 | added `ledger` (per-currency earned/spent) and `buildsThisDawn` so income can be audited and crews counted. | `MIGRATIONS[1]` adds an empty ledger and `buildsThisDawn: 0`. |
| 3 | added the progression layer: `research`, `relics`, `gear`, `infection`, `workers`, `echo`, `ashes`, `ashNodes`, `crate`. | `MIGRATIONS[2]` adds them empty: a v2 run in progress migrates with an empty research tree, no relics, no plague load and no crate. Nothing the v2 build never tracked is invented for it. |

## How to add version 4

1. Bump `SAVE_VERSION` to 4.
2. Change the `SaveState` interface to the new shape.
3. Add `MIGRATIONS[3] = (raw) => ({ ...raw, version: 4, /* the change */ })`.
4. Keep `migrate()`'s defensive fill working: any field you add must have a sensible default
   for saves that predate it (`emptyResources()` and the `newSave()` base object are used for
   exactly this).
5. Add a test next to `migrates a version 1 save forward` (`tests/sim.test.ts`) and
   `migrates a version 2 save forward and the ward still plays` (`tests/progression.test.ts`):
   feed a blob of the previous version through `migrate()` and assert the fields you care
   about survive and the ward still runs a night.

Rules that make migrations safe:

- **Never delete a field** in the interface without migrating it into whatever replaced it.
- **Never change the meaning** of an existing field; add a new one.
- `migrate()` must return `null` for anything it cannot understand (it does, by design) — the
  store then falls back to a new ward rather than crashing.
- Migrations run in order and each one only knows the previous shape, so a v1 save reaches v3
  as 1→2→3, and reaches v4 as 1→2→3→4.
- Tests must not depend on the current version number: use `SAVE_VERSION`.

## Nothing accrues while the app is closed

Reloading the game resumes the exact night in the blob. There is no offline income, no energy
refill, no daily timer, no `Date.now()` in gameplay. `relaunchSummary()` in
`src/meta/ward.ts` builds the "Night N is waiting" line from the save alone, and the tests
`never accrues anything from elapsed real time` (v2) and `nothing accrues from elapsed real
time, crate and plague included` (v3) lock that in.

### What waits instead of accruing

The reason to come back is a **stockpile cap**, not a clock. Production past
`stockpileCap()` is crated (`save.crate`) instead of being lost, and anything past the crate's
own cap spoils. The crate is opened by `openCrate()`, which `applyNightResult()` calls at a
dawn you earned by playing a night — never by time, never on load, never on a rout. Reloading
with a full crate changes nothing: it is still full, still waiting, and the test
`opens only at a dawn the player earns, and never on its own` asserts exactly that.

Illness works the same way: `infection` only moves in `advanceInfection()` (one night) and
`treatInfection()` (Herbs spent at dawn). A month away is a month of nothing.
