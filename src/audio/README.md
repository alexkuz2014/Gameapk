# Seam: audio

**Owner:** audio specialist. **Owns this folder only.**

## What exists

- `types.ts` — `AudioBus` (`unlock`, `play`, `setMuted`) and the closed `SoundId` list.
- `index.ts` — exports the single `audio` bus the game calls, currently a `SilentBus`,
  plus `unlockAudioOnFirstGesture()` which the app already calls on the first tap or key.

## What to build

Swap `SilentBus` for a real bus in `src/audio/index.ts`. Keep these constraints from
`tech-assessment.md`:

- Unlock on a user gesture (`unlockAudioOnFirstGesture` already runs on first pointer/key).
- Every sample under 200 ms; pre-decode at boot; bundle the files (no network fetch, ever).
- The Bell tower should play the ward motif; `sim` already knows when a Bell is built and
  when its L2 stun fires.

## Commands that prove it works

```bash
npm run build && npm run preview     # first tap unlocks audio, no console warnings
npm run shots                        # headless smoke test must stay free of console errors
```

## Done means

Taps, enemy hits and deaths, Altar damage, wave clears, Flare, the Bell, boss split and the
night result all have a sound; one mute control; nothing fetched over the network; the
`npm run shots` pass still reports "no console errors".
