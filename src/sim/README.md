# Seam: hero behaviour and squad AI

**Owner:** heroes/AI specialist. **Owns `src/sim/heroes.ts`** and the hero and enemy halves of
`src/sim/night.ts` (by agreement with the build lead: the entity loop stays one file).

## What exists

- `heroes.ts` — the `SkillType` union mirrored from `heroes.json`, the live lists
  `IMPLEMENTED_SKILLS` (all 18) / `PENDING_SKILLS` (empty), the `ORDERS` table
  (Hold / Push / Focus), the `SKILL` shape table (radii and default durations the data does not
  carry), the `SkillWorld` interface, and `runHeroSkills(world, hero, dt)` — every skill's
  behaviour, in one place.
- `night.ts` — the entity loop, the enemy behaviour tags, and the six boss kits. `runSkills` is
  gone: `updateHeroes` calls `runHeroSkills(this, h, dt)` and `NightSim` satisfies `SkillWorld`
  (`heroHit`, `heroBurn`, `addEffect`, `nearestEnemy`, `enemiesNear`, `clearHostileNear`).

## Skills: what a player actually sees

| type | on the board |
| --- | --- |
| `heal` | `+N` over the wounded hero, a small ring |
| `shield` | `WARDED`, a gold ring on every squad member |
| `aoe` | a burst ring at the cluster, one number per enemy inside |
| `dot` | the attack carries plague: `-N` burn ticks on the target |
| `aggro` | `TAUNT`, a ring at 5.5 m; enemies walk to the tank |
| `cleanse` | hostile puddles under the squad go out, `PURGED`/`CLEANSED`, small heal |
| `damage_reduction` | `BRACE`/`PLAGUE WARD`, a long ring on the buffed heroes, smaller hits |
| `crit_buff` | `SYNC`, and subsequent hits print `CRIT n` |
| `execute` | `ERASE` on the weakest enemy in reach, `EXECUTED` on a kill |
| `invuln` | `VEIL`, a ring for its duration; nothing lands, not even boss cleaves |
| `multi` | `DOUBLE SHOT`: two enemies, two numbers, one cast |
| `line` | `PIERCE`: a column of numbers back up the lane, shoulder untouched |
| `cleave` | `CLEAVE`: a burst ring, every enemy inside it |
| `charge` | the hero physically lunges out of line, swings, then walks home |
| `atk_buff` | `RALLY` on every hero; their numbers get bigger |
| `debuff` | `FEVER` over the cluster; enemies hit for less |
| `barricade_buff` | `REINFORCED` on the barricade; its HP drains slower |
| `aoe_dot` | `OUTBREAK`: the whole lane burns, ticks everywhere |

## Squad orders

`setOrder("hold" | "push" | "focus")` (cooldown `TUNING.orderCooldown`):

- **Hold** — the squad braces on the altar line, taking 10% less damage.
- **Push** — the squad advances 3 m up the lane, dealing and taking 10% more.
- **Focus** — every hero attacks the squad's mark (a boss in sight first, else the healthiest
  enemy in reach, +25% reach), announced with a `FOCUS` float.

The battle HUD still toggles Hold ⇄ Push only (`src/ui/app.ts`, the `orderBtn` handler): a third
state there exposes Focus to thumbs. The sim and the tests drive all three.

## Enemy behaviour tags (`enemies.json`)

`advance`, `runner` (ignores barricades, surges every 5 s), `ranged` (stops at range, shoots
towers and heroes, backpedals when charged), `cleave` (front-row splash), `aura` (+ATK within
radius), `death_puddle` (hostile patch on death), `shield_fire` (shield soaks hits, fire eats it).
`flier` (ignores barricades and towers), `healer` (`heals: { radius, hpPerSec }`) and splitters
(`splitAt`/`splitCount`) are honoured but no authored template uses them yet.

## Boss kits (`enemies.json` `bosses[]`, body included)

- **Rat King** — splits into three rats at 50%; a split rat that reaches the Altar heals it 10%.
- **Warden** — armour 0.4; one fire stack per second of burning, three stacks shatter the plates
  for 6 s (`PLATES SHATTER` / `IRON AGAIN`).
- **Bride** — at 70% and 35% HP, three telegraphed circles (`BLOOM`) land after 1.2 s for 40% max
  HP; its last phase swings faster (`THE WAIL`).
- **Butcher** — every 8 s a 1 s windup (`CLEAVER`, ring + a shadow under each threatened hero),
  then 45% max HP to everyone within 3.6 m.
- **Choir** — three bodies abreast on one pool; a body falls as the pool crosses its share and
  they rise again (pool heals a share) if the ward stops damaging them for 6 s.
- **Doctor's Shadow** — guard is the squad's own average ×0.85 and it takes 30% less tower fire.

## Hard rules

- Deterministic: every random draw goes through the night's `Rng`, never `Math.random`.
- No DOM. `src/sim` must keep importing nothing from `render` or `ui` (`tests/heroes.test.ts`
  greps both files for `Math.random` and `Date.now`).
- Move a type between the two lists only when the behaviour is visible on the battlefield, in the
  same commit — the test `every hero skill type is implemented or declared pending` enforces it.

## Commands that prove it works

```bash
npm test          # incl. per-skill, per-boss and per-order tests + boss-night determinism
npm run balance   # nights 1-5 must stay clearable
npm run data      # boss bodies are generated; two runs must be byte-identical
npm run shots      # full app pass, no console errors
```

## Done means

Every `type` in `heroes.json` resolves to something a player can see, the three orders change what
the squad does, every boss kit is a fight with a telegraph, and the determinism tests pass.
