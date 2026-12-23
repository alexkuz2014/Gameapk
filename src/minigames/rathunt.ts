import { MINIGAME_CONFIG_BY_ID } from "../content";
import { oilCostOf, pay, rewardParams, rewards } from "./rewards";
import type { MiniGame, MiniGameApi, MiniGameInstance, MiniGameResult } from "./types";
import { el, injectStyle, makeShell, meter, rafLoop, type Shell } from "./ui";

/**
 * RAT HUNT — skill shot (systems-inventory.md §8.4).
 *
 * Three lanes run from the cellar's dark down to the lantern. Tap the floor to throw a
 * flask: it breaks where you tapped and burns for `fireDurationMs` inside `fireRadius`.
 * Rats hit by a fire take `30 + 5 x combo`; a rat killed inside another fire bursts and
 * spreads that damage (combo x `chainMultiplier`). You have `flasks` and they must last:
 * the round ends when the quota is met, the flasks run out, three throws come up empty,
 * or the lantern is overrun.
 *
 * Numbers are the data file's, except the ones `minigames.json` does not carry (rat hp,
 * speed, spawn cadence, lantern notches) — they are the AUTHORED block below.
 */

const RULES = MINIGAME_CONFIG_BY_ID.rathunt.rules as unknown as {
  lanes: number;
  flasks: number;
  roundMs: number;
  fireRadius: number;
  fireDurationMs: number;
  chainRule: { trigger: string; comboMultiplier: number };
  damage: { params: { base: number; perCombo: number } };
};

/** Not in `minigames.json`; §8.4 of the inventory gives rat hp as 40. */
const AUTHORED = {
  ratHp: 40,
  /** Fallback arena shape before the canvas has been measured. */
  widthToHeight: 1.5,
  ratSpeed: 3.1,
  spawnIntervalMs: 1500,
  fireTickMs: 1000,
  lanternNotches: 6,
  scorePerKill: 25,
  scorePerChain: 40,
};

/**
 * One lane is two fire radii wide, so a flask covers a lane and only bleeds into the
 * next if it lands between them — which is what makes spraying cost you.
 */
const LANE_UNITS = () => RULES.fireRadius * 2;
const ARENA_WIDTH = () => LANE_UNITS() * RULES.lanes;

/** Points of damage one hit does at a given combo. */
export function ratDamage(combo: number): number {
  const p = RULES.damage.params;
  return p.base + p.perCombo * Math.max(0, combo);
}

export function ratQuota(): number {
  return RULES.flasks;
}

/** minigames.json rathunt.reward: silver = floor(score / 50). */
export function ratReward(score: number): number {
  const divisor = rewardParams("rathunt", "silver").divisor ?? 50;
  return Math.floor(score / divisor);
}

export interface Rat {
  id: number;
  lane: number;
  x: number;
  y: number;
  hp: number;
  speed: number;
  wobble: number;
  alive: boolean;
}

export interface Fire {
  x: number;
  y: number;
  until: number;
  nextTick: number;
  kills: number;
}

export type RatEnd = "quota" | "dry" | "misses" | "overrun" | "clock" | null;

export class RatSession {
  rats: Rat[] = [];
  fires: Fire[] = [];
  kills = 0;
  flasks: number;
  misses = 0;
  escaped = 0;
  combo = 0;
  bestCombo = 0;
  score = 0;
  elapsed = 0;
  end: RatEnd = null;
  private nextId = 1;
  private spawnAt = 600;
  private rng: () => number;
  /** Pixels per arena unit; keeps circles round whatever the canvas shape is. */
  private unitPx = 0;
  private canvasHeightPx = 0;

  constructor(rng: () => number) {
    this.rng = rng;
    this.flasks = RULES.flasks;
  }

  get quota(): number {
    return ratQuota();
  }

  get roundMs(): number {
    return RULES.roundMs;
  }

  get timeLeftMs(): number {
    return Math.max(0, RULES.roundMs - this.elapsed);
  }

  get arenaWidth(): number {
    return ARENA_WIDTH();
  }

  /** How tall the corridor is in arena units, given the canvas the view found. */
  get arenaHeight(): number {
    if (this.unitPx > 0 && this.canvasHeightPx > 0) return this.canvasHeightPx / this.unitPx;
    return ARENA_WIDTH() * AUTHORED.widthToHeight;
  }

  setViewport(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.unitPx = width / ARENA_WIDTH();
    this.canvasHeightPx = height;
  }

  laneX(lane: number): number {
    return (lane + 0.5) * LANE_UNITS();
  }

  tick(dtMs: number): void {
    if (this.end) return;
    const dt = dtMs / 1000;
    this.elapsed += dtMs;

    if (this.elapsed >= this.spawnAt) {
      this.spawnAt += AUTHORED.spawnIntervalMs;
      this.spawn();
    }
    for (const rat of this.rats) {
      if (!rat.alive) continue;
      rat.y += rat.speed * dt;
      rat.wobble += dt * 3;
      rat.x = this.laneX(rat.lane) + Math.sin(rat.wobble) * 0.16;
      if (rat.y >= this.arenaHeight) {
        rat.alive = false;
        this.escaped++;
      }
    }
    for (const fire of this.fires) {
      while (fire.until > this.elapsed && fire.nextTick <= this.elapsed) {
        fire.nextTick += AUTHORED.fireTickMs;
        this.burn(fire);
      }
    }
    this.fires = this.fires.filter((f) => {
      if (f.until > this.elapsed) return true;
      if (f.kills === 0) {
        this.misses++;
        this.combo = 0;
      }
      return false;
    });
    this.rats = this.rats.filter((r) => r.alive);

    if (this.kills >= this.quota) this.end = "quota";
    else if (this.misses >= 3) this.end = "misses";
    else if (this.escaped >= AUTHORED.lanternNotches) this.end = "overrun";
    else if (this.flasks <= 0 && this.fires.length === 0) this.end = "dry";
    else if (this.elapsed >= RULES.roundMs) this.end = "clock";
  }

  private spawn(): void {
    const lane = Math.min(RULES.lanes - 1, Math.floor(this.rng() * RULES.lanes));
    this.rats.push({
      id: this.nextId++,
      lane,
      x: this.laneX(lane),
      y: 0,
      hp: AUTHORED.ratHp,
      speed: AUTHORED.ratSpeed * (0.85 + this.rng() * 0.35),
      wobble: this.rng() * 6.28,
      alive: true,
    });
  }

  /** Throws a flask at an arena point. Returns false when there is no flask left. */
  throwFlask(x: number, y: number): boolean {
    if (this.end || this.flasks <= 0) return false;
    this.flasks--;
    const fire: Fire = { x, y, until: this.elapsed + RULES.fireDurationMs, nextTick: this.elapsed + AUTHORED.fireTickMs, kills: 0 };
    this.fires.push(fire);
    this.burn(fire);
    return true;
  }

  private burn(fire: Fire): void {
    const r = RULES.fireRadius;
    let chain = false;
    for (const rat of this.rats) {
      if (!rat.alive) continue;
      if (Math.hypot(rat.x - fire.x, rat.y - fire.y) > r) continue;
      const insideOther = this.fires.some(
        (o) => o !== fire && o.until > this.elapsed && Math.hypot(rat.x - o.x, rat.y - o.y) <= r,
      );
      const dmg = ratDamage(this.combo) * (insideOther ? RULES.chainRule.comboMultiplier : 1);
      rat.hp -= dmg;
      if (rat.hp <= 0) {
        rat.alive = false;
        fire.kills++;
        this.kills++;
        this.combo++;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        this.score += insideOther ? AUTHORED.scorePerChain : AUTHORED.scorePerKill;
        chain = chain || insideOther;
      }
    }
    if (chain && fire.kills > 0) this.score += AUTHORED.scorePerChain;
  }
}

const RAT_CSS = `
.rh-wrap { position:relative; flex:1; min-height:0; }
.rh-canvas { display:block; width:100%; height:100%; border-radius:10px; touch-action:manipulation; }
`;

class RatView implements MiniGameInstance {
  private session: RatSession;
  private shell: Shell;
  private host: HTMLElement;
  private api: MiniGameApi;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private stop: (() => void) | null = null;
  private observer: ResizeObserver | null = null;
  private done = false;
  private dpr = 1;
  private shownAt = -1;

  constructor(host: HTMLElement, api: MiniGameApi) {
    injectStyle("mg-rat-css", RAT_CSS);
    this.host = host;
    this.api = api;
    this.session = new RatSession(api.rng);
    this.shell = makeShell(host, "Rat Hunt");
    this.shell.setStatus("Tap the floor where a rat will be — the flask burns three seconds.");

    const wrap = el("div", "rh-wrap");
    this.canvas = el("canvas", "rh-canvas");
    wrap.appendChild(this.canvas);
    this.shell.body.appendChild(wrap);
    this.ctx = this.canvas.getContext("2d");
    this.canvas.addEventListener("pointerdown", (event) => this.aim(event));
    if (typeof ResizeObserver !== "undefined") {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(wrap);
    }

    this.stop = rafLoop((dt) => {
      if (this.canvas.width <= 1 || this.canvas.height <= 1) this.resize();
      this.session.tick(dt);
      this.paint();
      if (this.session.elapsed - this.shownAt > 100) {
        this.shownAt = this.session.elapsed;
        this.meters();
      }
      if (this.session.end) this.finish();
    });
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const w = Math.max(160, Math.round(rect.width));
    const h = Math.max(160, Math.round(rect.height));
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.session.setViewport(w, h);
  }

  /** Screen point -> arena units. */
  private toArena(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * this.session.arenaWidth,
      y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * this.session.arenaHeight,
    };
  }

  private aim(event: PointerEvent): void {
    if (this.done) return;
    const p = this.toArena(event);
    if (!this.session.throwFlask(p.x, p.y)) {
      this.shell.setStatus("No flasks left.", "bad");
    }
    this.paint();
    this.meters();
  }

  private meters(): void {
    const s = this.session;
    this.shell.meters.replaceChildren(
      meter("Rats", `${s.kills}/${s.quota}`),
      meter("Flasks", String(s.flasks)),
      meter("Combo", `x${s.combo}`),
      meter("Misses", `${s.misses}/3`),
    );
  }

  private paint(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const s = this.session;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ux = w / s.arenaWidth;
    // One unit is one unit in both axes, so a fire is a circle and not an oval.
    const uy = ux;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = "#1b1917";
    ctx.fillRect(0, 0, w, h);
    // lanes
    ctx.strokeStyle = "rgba(232,223,206,0.10)";
    ctx.lineWidth = 1 * this.dpr;
    for (let i = 1; i < RULES.lanes; i++) {
      const x = (i * w) / RULES.lanes;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    // the dark at the top, the lantern at the bottom
    const grad = ctx.createLinearGradient(0, 0, 0, h * 0.35);
    grad.addColorStop(0, "rgba(0,0,0,0.85)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h * 0.35);

    const lx = w / 2;
    const ly = h - 10 * this.dpr;
    const halo = ctx.createRadialGradient(lx, ly, 2, lx, ly, w * 0.55);
    halo.addColorStop(0, "rgba(242,183,100,0.5)");
    halo.addColorStop(1, "rgba(242,183,100,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, h * 0.65, w, h * 0.35);
    ctx.fillStyle = "#F2B764";
    ctx.beginPath();
    ctx.arc(lx, ly, 5 * this.dpr, 0, Math.PI * 2);
    ctx.fill();

    for (const fire of s.fires) {
      const life = Math.max(0, (fire.until - s.elapsed) / RULES.fireDurationMs);
      const r = RULES.fireRadius * ux;
      ctx.beginPath();
      ctx.arc(fire.x * ux, fire.y * uy, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(242,183,100,${0.1 + 0.22 * life})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(242,183,100,${0.25 + 0.4 * life})`;
      ctx.lineWidth = 1.5 * this.dpr;
      ctx.stroke();
    }

    for (const rat of s.rats) {
      if (!rat.alive) continue;
      const x = rat.x * ux;
      const y = rat.y * uy;
      const size = 7.4 * this.dpr;
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.beginPath();
      ctx.ellipse(x + this.dpr, y + this.dpr, size * 0.85, size * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#C9B79A";
      ctx.beginPath();
      ctx.ellipse(x, y, size * 0.8, size * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(122,59,46,0.95)";
      ctx.lineWidth = 1.2 * this.dpr;
      ctx.stroke();
      ctx.fillStyle = "#E8DFCE";
      ctx.beginPath();
      ctx.arc(x + size * 0.45, y - size * 0.25, size * 0.14, 0, Math.PI * 2);
      ctx.fill();
      if (rat.hp < AUTHORED.ratHp) {
        ctx.fillStyle = "rgba(122,59,46,0.9)";
        ctx.fillRect(x - size * 0.6, y + size * 0.5, size * 1.2 * Math.max(0, rat.hp / AUTHORED.ratHp), 2 * this.dpr);
      }
    }
  }

  private finish(): void {
    if (this.done) return;
    this.done = true;
    this.stop?.();
    const s = this.session;
    const won = s.end === "quota";
    const silver = ratReward(s.score);
    const result: MiniGameResult = {
      gameId: "rathunt",
      won,
      stagesCleared: won ? 1 : 0,
      score: s.score,
      rewards: rewards([pay("rathunt", "silver", silver)]),
    };
    const why: Record<string, string> = {
      quota: `The cellar's clear — ${s.kills} rats bagged in ${Math.round(s.elapsed / 1000)}s.`,
      dry: `Out of flasks on ${s.kills} of ${s.quota} rats.`,
      misses: `Three dead throws. The lantern dims and the rest scatter.`,
      overrun: `${AUTHORED.lanternNotches} rats reached the lantern. The ward loses the light.`,
      clock: `The round ran out on ${s.kills} of ${s.quota} rats.`,
    };
    result.summary = `${why[s.end ?? "clock"]} Best chain x${s.bestCombo}.`;
    this.shell.setStatus("Session over.");
    this.api.finish(result);
  }

  destroy(): void {
    this.stop?.();
    this.observer?.disconnect();
    this.host.replaceChildren();
  }
}

export const RATHUNT: MiniGame = {
  id: "rathunt",
  name: "Rat Hunt",
  oilCost: oilCostOf("rathunt"),
  rewardCurrency: "silver",
  blurb: "Dark cellar, three lanes, twelve flasks. Aim, burn, chain — never spray.",
  mount(root: HTMLElement, api: MiniGameApi): MiniGameInstance {
    return new RatView(root, api);
  },
};
