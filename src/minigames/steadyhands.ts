import { MINIGAME_CONFIG_BY_ID } from "../content";
import { oilCostOf, pay, rewards } from "./rewards";
import type { MiniGame, MiniGameApi, MiniGameInstance, MiniGameResult } from "./types";
import { el, injectStyle, makeShell, meter, rafLoop, type Shell } from "./ui";

/**
 * STEADY HANDS — surgical timing (systems-inventory.md §8.6).
 *
 * A wound path runs up the screen and the corridor drifts sideways as you work. Hold
 * the needle down and drag along the path; the corridor narrows as you go, from
 * `pathWidthDp.from` to `pathWidthDp.to`. Off the path the Steadiness bar drains at
 * `drainOffPathPerSec`; with the needle lifted it drains at `drainIdlePerSec`. Three
 * suture points must be held still for `holdMs` inside a shrinking ring.
 *
 * Rewards are `relicFragments` in the data, which the save has no currency for — they
 * are banked as Shards (see `rewards.ts`) plus the data's `relicOnSRank` on an S-rank run.
 */

const RULES = MINIGAME_CONFIG_BY_ID.steadyhands.rules as unknown as {
  pathWidthDp: { from: number; to: number };
  sutures: number;
  holdMs: number;
  steadiness: number;
  drainOffPathPerSec: number;
  drainIdlePerSec: number;
  retryOilCost: number;
};

const REWARD = MINIGAME_CONFIG_BY_ID.steadyhands.reward as unknown as {
  relicFragments: { formula: string; params: { base: number } };
  relicOnSRank: number;
};

/** Not in `minigames.json`: drift amplitude and the S-rank steadiness threshold. */
const AUTHORED = {
  driftAmplitude: 0.035,
  driftRadiansPerSec: 1.15,
  sRankSteadiness: 80,
  pathSamples: 72,
};

export interface PathPoint {
  x: number;
  y: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface SteadyEnd {
  kind: "closed" | "lost";
  steadiness: number;
  progress: number;
}

/** A deterministic wavy path from the bottom of the wound to the top, both 0..1. */
export function woundPath(rng: () => number, samples = AUTHORED.pathSamples): PathPoint[] {
  const phase = rng() * Math.PI * 2;
  const phase2 = rng() * Math.PI * 2;
  const points: PathPoint[] = [];
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    const x = 0.5 + Math.sin(t * Math.PI * 4.6 + phase) * 0.3 + Math.sin(t * Math.PI * 9.7 + phase2) * 0.05;
    points.push({ x, y: 0.94 - t * 0.88 });
  }
  return points;
}

export function corridorWidthDp(progress: number): number {
  const t = Math.max(0, Math.min(1, progress));
  return RULES.pathWidthDp.from + (RULES.pathWidthDp.to - RULES.pathWidthDp.from) * t;
}

export function suturePositions(count = RULES.sutures): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push((i + 1) / (count + 1));
  return out;
}

function arcLengths(points: PathPoint[], view: Viewport): number[] {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = (points[i].x - points[i - 1].x) * view.width;
    const dy = (points[i].y - points[i - 1].y) * view.height;
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  return cum;
}

/** Fraction of the path's total length that has been walked at sample `i`. */
function arcFractions(cum: number[]): number[] {
  const total = cum[cum.length - 1] || 1;
  return cum.map((c) => c / total);
}

export class SteadySession {
  readonly points: PathPoint[];
  fractions: number[];
  readonly sutures: number[];
  at = 0;
  steadiness: number;
  elapsed = 0;
  holdMs = 0;
  pointer: PathPoint | null = null;
  holding = false;
  done: boolean[];
  end: SteadyEnd | null = null;
  offPath = false;
  drift = 0;
  private view: Viewport = { width: 360, height: 600 };

  constructor(rng: () => number) {
    this.points = woundPath(rng);
    this.fractions = arcFractions(arcLengths(this.points, this.view));
    this.sutures = suturePositions();
    this.done = this.sutures.map(() => false);
    this.steadiness = RULES.steadiness;
  }

  setViewport(view: Viewport): void {
    this.view = view;
    this.fractions = arcFractions(arcLengths(this.points, view));
  }

  get widthPx(): number {
    return (corridorWidthDp(this.at) * this.view.width) / 360;
  }

  /** The drifted pixel position of a sample. */
  pointAt(index: number): PathPoint {
    const p = this.points[Math.max(0, Math.min(this.points.length - 1, index))];
    return {
      x: (p.x + this.drift * p.y) * this.view.width,
      y: p.y * this.view.height,
    };
  }

  get nextSuture(): number {
    return this.done.findIndex((d) => !d);
  }

  /** How far along the path the needle is allowed to reach right now. */
  get limit(): number {
    const s = this.nextSuture;
    return s < 0 ? 1 : this.sutures[s];
  }

  pointerMoved(x: number, y: number, holding: boolean): void {
    if (this.end) return;
    this.pointer = { x, y };
    this.holding = holding;
    if (!holding) return;
    const near = this.nearest(x, y);
    this.offPath = near.dist > this.widthPx / 2;
    if (!this.offPath) {
      const target = Math.min(near.arc, this.limit);
      if (target > this.at) this.at = target;
      // Reaching a suture's neighbourhood counts as arriving: the rings are a stop,
      // not a fraction that has to be hit to the third decimal.
      if (this.at > this.limit - 0.02) this.at = this.limit;
    }
  }

  pointerUp(): void {
    this.holding = false;
  }

  nearest(x: number, y: number): { dist: number; arc: number } {
    let best = { dist: Infinity, arc: 0 };
    for (let i = 1; i < this.points.length; i++) {
      const a = this.pointAt(i - 1);
      const b = this.pointAt(i);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
      const px = a.x + dx * t;
      const py = a.y + dy * t;
      const dist = Math.hypot(x - px, y - py);
      if (dist < best.dist) {
        best = {
          dist,
          arc: this.fractions[i - 1] + (this.fractions[i] - this.fractions[i - 1]) * t,
        };
      }
    }
    return best;
  }

  update(dtMs: number): void {
    if (this.end) return;
    const dt = dtMs / 1000;
    this.elapsed += dtMs;
    // The corridor drifts — except while the needle is held in a suture ring, so a
    // "hold still" instruction never fights a moving target.
    const atRing =
      this.holding && this.nextSuture >= 0 && Math.abs(this.at - this.sutures[this.nextSuture]) < 0.01;
    if (!atRing) {
      this.drift = Math.sin((this.elapsed / 1000) * AUTHORED.driftRadiansPerSec) * AUTHORED.driftAmplitude;
    }

    const suture = this.nextSuture;
    if (suture >= 0 && this.at >= this.sutures[suture] - 0.01) {
      const index = this.sampleIndexFor(this.sutures[suture]);
      const p = this.pointAt(index);
      const ring = this.widthPx * 0.5;
      const inside =
        this.holding && this.pointer !== null && Math.hypot(this.pointer.x - p.x, this.pointer.y - p.y) <= ring;
      this.holdMs = inside ? this.holdMs + dtMs : 0;
      if (this.holdMs >= RULES.holdMs) {
        this.done[suture] = true;
        this.holdMs = 0;
      }
    } else {
      this.holdMs = 0;
    }

    const drain = this.holding
      ? this.offPath
        ? RULES.drainOffPathPerSec
        : 0
      : RULES.drainIdlePerSec;
    this.steadiness = Math.max(0, this.steadiness - drain * dt);

    if (this.steadiness <= 0) {
      this.end = { kind: "lost", steadiness: 0, progress: this.at };
    } else if (this.at >= 0.995 && this.nextSuture < 0) {
      this.end = { kind: "closed", steadiness: this.steadiness, progress: this.at };
    }
  }

  sampleIndexFor(arc: number): number {
    let best = 0;
    for (let i = 0; i < this.fractions.length; i++) {
      if (this.fractions[i] <= arc + 1e-6) best = i;
    }
    return best;
  }

  get ringRadius(): number {
    const suture = this.nextSuture;
    if (suture < 0) return 0;
    const shrink = Math.min(1, this.holdMs / RULES.holdMs);
    return this.widthPx * (0.5 - 0.2 * shrink);
  }

  get sRank(): boolean {
    return this.steadiness >= AUTHORED.sRankSteadiness;
  }
}

/** minigames.json steadyhands.reward: relicFragments = 2, plus relicOnSRank on an S run. */
export function steadyReward(won: boolean, sRank: boolean): { fragments: number; bonus: number } {
  if (!won) return { fragments: 0, bonus: 0 };
  return {
    fragments: REWARD.relicFragments.params.base,
    bonus: sRank ? REWARD.relicOnSRank : 0,
  };
}

const STEADY_CSS = `
.sh-wrap { position:relative; flex:1; min-height:0; }
.sh-canvas { display:block; width:100%; height:100%; border-radius:10px; touch-action:none; cursor:crosshair; }
.sh-meter { display:flex; flex-direction:column; gap:4px; }
`;

class SteadyView implements MiniGameInstance {
  private session: SteadySession;
  private shell: Shell;
  private host: HTMLElement;
  private api: MiniGameApi;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private stop: (() => void) | null = null;
  private observer: ResizeObserver | null = null;
  private dpr = 1;
  private done = false;
  private steadBar: HTMLElement | null = null;

  constructor(host: HTMLElement, api: MiniGameApi) {
    injectStyle("mg-steady-css", STEADY_CSS);
    this.host = host;
    this.api = api;
    this.session = new SteadySession(api.rng);
    this.shell = makeShell(host, "Steady Hands");
    this.shell.setStatus("Press and drag along the wound. Three rings must be held still.");

    const wrap = el("div", "sh-wrap");
    this.canvas = el("canvas", "sh-canvas");
    // Test seam: a scripted run (tools/shots.mjs) traces the wound through this,
    // so a screenshot can show the needle actually on the path.
    (this.canvas as unknown as { session?: SteadySession }).session = this.session;
    wrap.appendChild(this.canvas);
    this.shell.body.appendChild(wrap);
    this.ctx = this.canvas.getContext("2d");

    const meterBox = el("div", "sh-meter");
    meterBox.appendChild(el("div", "mg-hint", "Steadiness"));
    const track = el("div", "mg-bar");
    const fill = el("i");
    fill.style.width = "100%";
    track.appendChild(fill);
    meterBox.appendChild(track);
    this.shell.foot.appendChild(meterBox);
    this.steadBar = fill;

    const onMove = (event: PointerEvent): void => {
      const p = this.local(event);
      this.session.pointerMoved(p.x, p.y, this.session.holding);
    };
    this.canvas.addEventListener("pointerdown", (event) => {
      this.canvas.setPointerCapture(event.pointerId);
      const p = this.local(event);
      this.session.pointerMoved(p.x, p.y, true);
    });
    this.canvas.addEventListener("pointermove", onMove);
    this.canvas.addEventListener("pointerup", () => this.session.pointerUp());
    this.canvas.addEventListener("pointercancel", () => this.session.pointerUp());

    if (typeof ResizeObserver !== "undefined") {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(wrap);
    }

    this.stop = rafLoop((dt) => {
      if (this.canvas.width <= 1) this.resize();
      this.session.update(dt);
      this.paint();
      this.updateMeter();
      if (this.session.end) this.finish();
    });
  }

  private local(event: PointerEvent): PathPoint {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const w = Math.max(160, Math.round(rect.width));
    const h = Math.max(160, Math.round(rect.height));
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.session.setViewport({ width: w, height: h });
  }

  private updateMeter(): void {
    const s = this.session;
    this.shell.meters.replaceChildren(
      meter("Wound", `${Math.round(s.at * 100)}%`),
      meter("Sutures", `${s.done.filter(Boolean).length}/${s.sutures.length}`),
      meter("Steady", String(Math.round(s.steadiness))),
    );
    if (this.steadBar) {
      this.steadBar.style.width = `${Math.max(0, s.steadiness / RULES.steadiness) * 100}%`;
      this.steadBar.style.background = s.steadiness < 35 ? "#7A3B2E" : "var(--lamp)";
    }
  }

  private paint(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const s = this.session;
    const w = this.canvas.width / this.dpr;
    const h = this.canvas.height / this.dpr;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#211d1a";
    ctx.fillRect(0, 0, w, h);

    // The corridor, stroked segment by segment so it narrows along its length.
    ctx.lineCap = "round";
    for (let i = 1; i < s.points.length; i++) {
      const a = s.pointAt(i - 1);
      const b = s.pointAt(i);
      const t = (i - 1) / (s.points.length - 1);
      const width = (corridorWidthDp(t) * w) / 360;
      ctx.strokeStyle = i / s.points.length <= s.at ? "rgba(122,59,46,0.9)" : "rgba(122,59,46,0.42)";
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Suture rings.
    s.sutures.forEach((arc, i) => {
      const p = s.pointAt(s.sampleIndexFor(arc));
      ctx.strokeStyle = s.done[i] ? "rgba(107,127,74,0.95)" : "rgba(232,223,206,0.85)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, s.done[i] ? 6 : Math.max(8, s.ringRadius), 0, Math.PI * 2);
      ctx.stroke();
      if (s.done[i]) {
        ctx.fillStyle = "rgba(107,127,74,0.9)";
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // The needle.
    if (s.pointer) {
      ctx.strokeStyle = s.offPath ? "#7A3B2E" : "#E8DFCE";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(s.pointer.x, s.pointer.y - 14);
      ctx.lineTo(s.pointer.x, s.pointer.y + 14);
      ctx.moveTo(s.pointer.x - 6, s.pointer.y - 10);
      ctx.lineTo(s.pointer.x, s.pointer.y - 16);
      ctx.lineTo(s.pointer.x + 6, s.pointer.y - 10);
      ctx.stroke();
    }
  }

  private finish(): void {
    if (this.done || !this.session.end) return;
    this.done = true;
    this.stop?.();
    const s = this.session;
    const end = s.end;
    if (!end) return;
    const won = end.kind === "closed";
    const money = steadyReward(won, s.sRank);
    const result: MiniGameResult = {
      gameId: "steadyhands",
      won,
      stagesCleared: won ? 1 : 0,
      score: Math.round((won ? 100 : 0) + s.steadiness),
      rewards: rewards([pay("steadyhands", "relicFragments", money.fragments + money.bonus)]),
    };
    result.summary = won
      ? `The wound is closed in ${Math.round(s.elapsed / 1000)}s with ${Math.round(s.steadiness)} steadiness left${s.sRank ? " — an S-rank hand" : ""}.`
      : `The patient is lost: steadiness ran out at ${Math.round(s.at * 100)}% of the wound.`;
    this.shell.setStatus("Session over.");
    this.api.finish(result);
  }

  destroy(): void {
    this.stop?.();
    this.observer?.disconnect();
    this.host.replaceChildren();
  }
}

export const STEADYHANDS: MiniGame = {
  id: "steadyhands",
  name: "Steady Hands",
  oilCost: oilCostOf("steadyhands"),
  rewardCurrency: "shards",
  blurb: "A moving corridor, a narrowing path, three sutures. Steadiness is the whole game.",
  mount(root: HTMLElement, api: MiniGameApi): MiniGameInstance {
    return new SteadyView(root, api);
  },
};
