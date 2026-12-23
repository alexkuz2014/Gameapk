# Save schema — versions and how to migrate

The save is **one JSON blob** in `localStorage` under the key `lastward.save.v1`
(`src/save/store.ts`). The blob carries its own `version`; the key does not change when the
version does.

Types live in `src/save/schema.ts`. Current version: **2**.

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
| `createdAt`, `updatedAt` | informational only; nothing in the game reads them |

## Version history

| Version | Change | Migration |
|---|---|---|
| 1 | first shipped shape. No ledger, no `buildsThisDawn`. | — |
| 2 | added `ledger` (per-currency earned/spent) and `buildsThisDawn` so income can be audited and crews counted. | `MIGRATIONS[1]` adds an empty ledger and `buildsThisDawn: 0`. |

## How to add version 3

1. Bump `SAVE_VERSION` to 3.
2. Change the `SaveState` interface to the new shape.
3. Add `MIGRATIONS[2] = (raw) => ({ ...raw, version: 3, /* the change */ })`.
4. Keep `migrate()`'s defensive fill working: any field you add must have a sensible default
   for saves that predate it (`emptyResources()` and the `newSave()` base object are used for
   exactly this).
5. Add a test to `tests/sim.test.ts` next to `migrates a version 1 save forward` that feeds a
   version-2 blob through `migrate()` and asserts the fields you care about survive.

Rules that make migrations safe:

- **Never delete a field** in the interface without migrating it into whatever replaced it.
- **Never change the meaning** of an existing field; add a new one.
- `migrate()` must return `null` for anything it cannot understand (it does, by design) — the
  store then falls back to a new ward rather than crashing.
- Migrations run in order and each one only knows the previous shape, so a v1 save reaches v3
  as 1→2→3.
- Tests must not depend on the current version number: use `SAVE_VERSION`.

## Nothing accrues while the app is closed

Reloading the game resumes the exact night in the blob. There is no offline income, no energy
refill, no daily timer, no `Date.now()` in gameplay. `relaunchSummary()` in
`src/meta/ward.ts` builds the "Night N is waiting" line from the save alone, and the test
`never accrues anything from elapsed real time` locks that in.
