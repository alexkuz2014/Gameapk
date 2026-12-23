# Merge queue

Five specialists work on branches off `main`. This is how a branch becomes `main`: one gate,
one operator (the build lead), and `main` is never red.

## The rule

`main` must always be at least as playable as `86d9820` (the wave-1 slice: title → briefing →
night → dawn → back room → triage). A branch that breaks it does not land, even if its own
feature is fine. If a branch lands and later goes red, revert that commit on `main` and tell the
seam what broke.

## Commands

```bash
npm run mq -- --main                   # gate whatever main currently is (sanity check)
npm run mq -- seam/ui                  # gate a branch, print the table, change nothing
npm run mq -- seam/ui seam/audio       # gate several
npm run mq -- --shots seam/ui          # also run the headless screenshot pass
npm run mq -- --land seam/ui           # merge, gate, push only if green
```

Each branch is checked out into its own scratch clone under `~/.capy/work/mq/<branch>`, so
gating never touches the primary working tree. `--land` merges into `origin/main` inside that
clone, runs the same gate on the merge result, and pushes only if every column is green; the
primary worktree is then fast-forwarded.

## The gate

| column | command | what it means |
|---|---|---|
| `install` | `npm ci --no-audit --no-fund` | the locked tree installs from scratch |
| `test` | `npm test` | every vitest suite, including the determinism digest, the economy ledger check and the 25-night arc rehearsal |
| `build` | `npm run build` | `tsc --noEmit` (strict) then `vite build` |
| `check` | `npm run check` | `dist/` is wrap-safe: relative paths, no `http(s)`, no missing assets |
| `shots` | `npm run shots` (opt-in) | the built game plays in headless Chrome with **zero console errors**, and the 12 screenshots still come out |

A RED row prints one line per failure, with failing test names when the tests are the problem:

```
seam/ui:
  - test: is bit-identical across two scripted runs
  - build: src/ui/app.ts(212,7): error TS2339: Property 'x' does not exist
  - check: dist/index.html: absolute path in index.html: /assets/index.js
```

## What to do with a RED branch

1. Post the failing lines on the seam's thread with the head sha the gate saw — the shortcut is
   that the operator already knows *which* test, not just *that* something failed.
2. The seam fixes on its branch; nothing is cherry-picked by hand.
3. Re-gate. A branch that has been red three times for the same reason goes back to the Captain
   rather than being fixed in the merge.

## Conflicts

`--land` refuses to resolve anything by hand. If `--land` reports `CONFLICT`, it lists the
conflicting files and aborts the merge inside the scratch clone. Resolve in the seam's branch
(rebase it on `origin/main`) and re-gate. The one exception the build lead owns is a conflict
limited to `docs/`, `package.json` scripts, or `src/ui/app.ts` lines the build lead added for the
arc screens — those are re-applied manually and re-gated.

## After a land

```bash
npm run mq -- --shots --main        # confirms what is on origin/main right now
npm run arc                         # the 30-night auto-play read: planned vs required, wall marked
npm run arc:gate                    # fails if the wall moved earlier than tools/arc-baseline.json
```

The two screenshots that matter most for "still playable": `04-battle.png` (the night reads) and
`09-triage-play.png` (the Back Room pays out). `npm run shots` fails the run on any page error, so
an empty renders/ directory is a red flag, not a pass.
