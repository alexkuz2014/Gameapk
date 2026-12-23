# Seam: UI, HUD and presentation

**Owner:** UI specialist. **Owns `src/ui/`, `src/styles.css`, `src/render/`.**

## What exists

- `src/ui/app.ts` — the screen router (`title`, `ward`, `briefing`, `battle`, `dawn`,
  `backroom`, `triage`) and the HUD wiring. Screens are functions returning one `HTMLElement`.
- `src/render/scene.ts` — `drawBoard(ctx, sim, opts)` reads simulation state and writes only
  pixels; `drawLanePreview` draws the briefing schematic.
- `src/styles.css` — the palette locked to the six design values: Bone `#E8DFCE`,
  Ash `#2A2724`, Iron `#4A5259`, Rust `#7A3B2E`, Lamp `#F2B764`, Rot `#6B7F4A`.

## Hard rules

- The renderer reads `sim` and must not write to it. Determinism is the sim's job.
- Lamp is the only colour on an interactable; enemy HP bars are always visible, 3 px.
- Touch targets ≥ 48 dp; one primary verb per screen; readable at 360 px wide.
- Never drive layout from canvas attributes (it caused a resize recursion once): the canvas
  is absolutely positioned, the HUD reserves its own top and bottom bands.

## Commands that prove it works

```bash
npm run build && npm run preview   # open at 360 and 412 px wide
npm run shots                      # 12 screenshots; fails on any console error
```

## Done means

Every screen reads at 360 px, nothing scrolls horizontally, no grey placeholder boxes where a
shape and a colour would do, and `npm run shots` reports "no console errors, no page errors".
