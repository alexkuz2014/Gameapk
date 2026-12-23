# Seam: audio

**Owner:** audio specialist. **Owns this folder only.**

The game ships silent *files*: there is no `.mp3`, no font, no sample pack, no fetch. Every
sound in Last Ward is synthesized in the browser at the moment it plays, from the patch data
in `patches.ts`. The whole seam is ~16.7 kB of the bundle (5.7 kB gzipped).

## What is here

| File | What it is |
|---|---|
| `types.ts` | `AudioBus` (`unlock`, `play`, `setMuted`, `setVolume`) and the closed `SoundId` list. `SilentBus` stays as the no-Web-Audio fallback. |
| `patches.ts` | The data: one patch per sound, the ambience numbers and the mix limits. No logic. |
| `engine.ts` | `WareAudioBus`: the Web Audio kernel — master gain, limiter, soft clip, voice pools, the two ambience beds, unlock/suspend. |
| `director.ts` | `NightAudio`: reads `NightSim` and decides what the night sounds like. Never writes to the sim. |
| `prefs.ts` | Mute + volume persistence (`lastward.audio.v1`) and the deterministic noise generator. |
| `testing.ts` | A mocked `AudioContext` (params, nodes, clock). Not imported by the game; only the tests use it. |
| `index.ts` | The singletons the app talks to: `audio`, `nightAudio`, `unlockAudioOnFirstGesture()`. |

## The graph

```
voice gate ─┐
            ├─► master gain ─► limiter (compressor) ─► tanh soft clip ─► trim ─► destination
night bed ──┤     0.85 × volume × mute            -9 dB, 12:1            0.92
dawn tone ──┘
```

- **Master gain** is `0.85 × volume × (muted ? 0 : 1)`. 0.85 is the ceiling a phone speaker
  carries without buzzing; the settings screen only moves `volume` (0..1).
- **Limiter**: `DynamicsCompressorNode`, threshold −9 dB, knee 6, ratio 12:1, attack 2 ms,
  release 150 ms. It exists for the frame where a whole wave dies at once.
- **Soft clip**: a `tanh(x · 1.6)/tanh(1.6)` curve, so anything that still slips past the
  limiter compresses to full scale instead of folding over into distortion.
- The ambience beds and every voice join at the master gain, so mute, volume and backgrounding
  are one control each and cannot be bypassed by a stray voice.

## A patch

A sound is up to five **layers**; a layer is one source plus an envelope, an optional filter,
an optional panner and an optional FM pair. All numbers in `patches.ts`:

```ts
{ wave: "saw", f: 96, f2: 52, dur: 0.11, gain: 0.09, lp: 420, atk: 0.004 }
```

- `wave`: `sine | tri | saw | square | noise | brown`. Noise layers play a slice of a
  preallocated 0.25 s white buffer (or 0.5 s brown) generated once at unlock by an LCG, so
  nothing random is touched at play time and the same bed is built every run.
- `f → f2` glides the oscillator exponentially; `lp → lp2` (or `bp` with `q`) sweeps the filter.
  A noise layer's `bp` is its band-pass centre and `rate` its playback rate (colour).
- Envelope: 1 ms to 20 ms attack, then exponential decay to silence at `dur`. `at` offsets a
  layer inside the patch, which is how a three-note figure fits in one voice.
- Every patch ends under **200 ms** (`tests/audio.test.ts` asserts `at + dur ≤ 0.2` for all 24
  sounds and both tower-shot tiers).
- `fm`/`fmRatio` add a modulator pair: that is what gives the Bell its struck plate, the boss
  roar its wobble and `bellStack()` its inharmonic partials (×1, ×2.246, ×3.042 — a struck
  metal plate, not a musical chord).

Tone: the ward is a plague asylum, so the palette is A minor-ish and below: saw drones at 55 Hz
and 82.4 Hz for the bed, cello-register saws with a 300–1200 Hz lowpass for anything organic,
noise for anything wet, and plate partials for anything ceremonial (bell, dawn chime). Nothing is
bright or cheerful except the dawn chime, and that is deliberate: relief only comes when the
night is cleared.

## The sounds

| id | Patch | Where |
|---|---|---|
| `altar_hit` | 66→46 Hz sine + low noise thud + 33 Hz body | Altar HP drops |
| `enemy_die` | band-passed squelch 620 Hz + saw 96→52 Hz | any non-rat, non-boss death |
| `rat_die` | 1150→620 Hz squeak + bright noise | `defId === "rat"` |
| `tower_shot` | thwip + square 340→180 Hz; tier-2 variant is brighter with a 1320 Hz tick | a damage tower fires |
| `tower_up` | two saw notes 392→523 / 262 Hz | tower reaches level 2 |
| `wave_start` | low saw 130.8→98 Hz + 65 Hz sine + one plate partial | a wave begins |
| `wave_clear` | rising 330→392 + 494 Hz, breathy noise tail | a wave is held |
| `lantern` | 1568 / 2093 Hz chime pair | lanterns spent (placing a tower) |
| `flare` | noise whoosh 500→2600 Hz + crackle | `flareCd` jumps |
| `antitoxin` | 523→659 Hz sine + watery band-pass | `antitoxinCd` jumps |
| `bell` | plate stack at 349 Hz | Bell tower L2 stun fires, or a stun wave lands |
| `boss_roar` / `boss_die` / `boss_split` | 55→38 / 92→28 Hz FM saws, three clicks | boss spawn, death, split |
| `dawn_chime` | plate stack at 523 Hz | night cleared (with `night_won`) |
| `night_won` / `night_lost` | chime + fifth / 98→49 Hz fall | night result |
| `ui_tap`, `loot`, `resource_spend`, `resource_refund`, `minigame_win`, `minigame_fail` | short blips | screens, economy, Back Room |

## Ambience

- **Night bed**: looping brown noise through a lowpass, plus two detuned saw drones. The
  director feeds `setNightPressure(altarHp / altarMaxHp)`; the lowpass glides from 520 Hz at a
  whole altar down to 130 Hz as it fails, and the bed swells slightly as it darkens. A dying
  ward literally sounds duller and heavier.
- **Dawn relief**: two clean sines a fifth apart (220 / 330 Hz) at 0.024 gain, gain-ramped in
  over ~1.4 s and only after a **cleared** night. A held night never gets the tone.

## Mix discipline

- **Per-channel voice caps**: impact 8, sfx 5, music 3. There are 24 preallocated voice slots;
  when a channel is full the oldest voice is stolen (its gate ramps to zero in 8 ms, so no click).
- **Per-frame budget**: 4 new voices per frame (`beginFrame()`), so forty deaths in one tick
  become four voices, not forty. The rest are counted as `dropped` in `stats()`.
- **Per-id gap**: every patch has a minimum re-trigger interval (30–45 ms for hits, 0.5 s for
  wave sounds), which keeps a swarm of rats from becoming a machine gun.
- **Crowd trim**: a voice starting while four others are already live in its channel runs at 55%.
- **Cost**: scheduling is 3–5 node creations per voice and at most 4 voices per frame; the
  per-frame JS work (`beginFrame` + pressure check + one bounded scan of enemies/towers/floats)
  measured **0.0021 ms/tick** headless during a live wave (381 voices in 100 s, worst single tick
  0.35 ms) and allocates nothing — the "already announced" bitset and the tower fire table are
  built on `attach()`, not per tick.

## Respect the player

- Nothing is built until `unlock()` runs from a real gesture (`pointerdown` / `touchend` /
  `keydown`); before that `play()` is a no-op and no `AudioContext` exists at all.
- Mute and volume persist in `lastward.audio.v1` and are read before the first sound, so a
  muted player stays muted across launches.
- `visibilitychange` suspends the context; coming back resumes it. No sound survives
  backgrounding.
- `unlockAudioOnFirstGesture()` also plays `ui_tap` for any `button`, `.btn` or `[data-sfx]`
  pressed anywhere in the app (delegated listener, so dynamically built screens are covered).

## Wiring it into the app (build lead — 3 lines, outside this seam)

```ts
// src/main.ts
import { unlockAudioOnFirstGesture } from "./audio";
unlockAudioOnFirstGesture();

// src/ui/app.ts, battle loop — right after the sim update step
import { nightAudio } from "../audio";
nightAudio.sample(sim);
```

That is the whole integration: audio reads the sim, so tower shots, deaths, Altar damage, waves,
powers, the Bell and the result all come for free. `nightAudio.setQuiet(true)` silences the night
layer for menus. UI sounds are `audio.play("ui_tap" | "loot" | "resource_spend" | …)`.

## Deferred / handoffs

- **Mute + volume do not live in `SaveState`.** `src/save/schema.ts` is the progression seam's
  file; folding settings in needs schema v3 and a migration entry. The persisted shape here
  (`{ muted, volume }`) is already the field that version will carry.
- Not wired by this seam: a settings screen for the mute/volume control (UI seam), and
  `minigame_win` / `minigame_fail` calls from the Back Room host (mini-games seam).

## Commands that prove it works

```bash
npm test                              # 21 audio tests: caps, limiter, unlock, mute, director
npm run build                         # 206.8 kB JS + 9.6 kB CSS = 212 KB dist/ (limit 220 KB)
npm run check                         # wrap-safe: relative paths, no remote references
npm run shots                         # 12 screenshots, no console errors with audio live
```
