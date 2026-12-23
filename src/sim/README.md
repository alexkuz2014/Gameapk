# Seam: hero behaviour and squad AI

**Owner:** heroes/AI specialist. **Owns `src/sim/heroes.ts`** (and, by agreement with the
build lead, the hero half of `src/sim/night.ts`).

## What exists

- `heroes.ts` — the `SkillType` union mirrored from `heroes.json`, the lists
  `IMPLEMENTED_SKILLS` and `PENDING_SKILLS`, and the `HeroController` interface a growing
  implementation should take.
- Skill resolution today lives in `NightSim.runSkills()` in `src/sim/night.ts`: one `case`
  per implemented type. Add a case, do not restructure the entity loop.

Implemented: `heal`, `shield`, `aoe`, `dot`, `aggro`, `cleanse`.
Pending (authored in `heroes.json`, currently no-ops): `aoe_dot`, `atk_buff`,
`barricade_buff`, `charge`, `cleave`, `crit_buff`, `damage_reduction`, `debuff`, `execute`,
`invuln`, `line`, `multi`.

## Hard rules

- Deterministic: every random draw goes through the night's `Rng`, never `Math.random`.
- No DOM. `src/sim` must keep importing nothing from `render` or `ui`.
- Move a type between the two lists only when the behaviour is visible on the battlefield,
  and update `IMPLEMENTED_SKILLS`/`PENDING_SKILLS` in the same commit — the test
  `every hero skill type is implemented or declared pending` enforces it.

## Commands that prove it works

```bash
npm test          # incl. "is bit-identical across two scripted runs"
npm run balance   # squad DPS readout must move the way the change intends
```

## Done means

Every `type` in `heroes.json` resolves to something a player can see (a shield ring, a
damage number, a burn), Hold/Push/Focus orders work, and the determinism digest is unchanged
for the same seed and inputs.
