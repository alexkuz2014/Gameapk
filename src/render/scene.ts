import { TOWERS } from "../content";
import { ALTAR, HERO_ANCHORS, LANE, LANE_LENGTH, TOWER_SLOTS, WORLD, lanePoint } from "../sim/lane";
import type { NightSim, SimEnemy, SimHero, SimTower } from "../sim/night";
import { classifyFloat, hash01 } from "../ui/fx";

export const PALETTE = {
  bone: "#E8DFCE",
  ash: "#2A2724",
  iron: "#4A5259",
  rust: "#7A3B2E",
  lamp: "#F2B764",
  rot: "#6B7F4A",
};

/** One of the six locked colours at an alpha. Nothing else enters the board. */
function a(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

const BONE = PALETTE.bone;
const ASH = PALETTE.ash;
const IRON = PALETTE.iron;
const RUST = PALETTE.rust;
const LAMP = PALETTE.lamp;
const ROT = PALETTE.rot;

export interface RenderOptions {
  /** Slot highlighted by the player (tower sheet open). */
  selectedSlot: string | null;
  /** Flare is armed: the next tap casts it. */
  flareArmed: boolean;
  width: number;
  height: number;
  /** Pixels the HUD reserves at the top and bottom; the board never draws under them. */
  insetTop: number;
  insetBottom: number;
  /** Screen-shake offset in CSS pixels (already capped). */
  shake: { x: number; y: number };
  /** Sim-clock time of the last Altar hit, for the impact ring. */
  altarHitAt: number;
  /** 0.25..1 — how much lamp oil is left, so the ward visibly dims as it is spent. */
  lanternLevel: number;
  /** Reduced motion: hold flashes still, no flame wander. */
  reduced: boolean;
}

interface View {
  toX: (x: number) => number;
  toY: (y: number) => number;
  s: (m: number) => number;
  scale: number;
}

const PAD_X = 10;
const PAD_Y = 12;

function makeView(width: number, height: number, insetTop: number, insetBottom: number): View {
  const availW = Math.max(40, width - PAD_X * 2);
  const availH = Math.max(80, height - insetTop - insetBottom - PAD_Y * 2);
  const worldW = WORLD.maxX - WORLD.minX;
  const worldH = WORLD.maxY - WORLD.minY;
  const scale = Math.max(0.4, Math.min(availW / worldW, availH / worldH));
  const offX = PAD_X + (availW - worldW * scale) / 2 - WORLD.minX * scale;
  const offY = insetTop + PAD_Y + (availH - worldH * scale) / 2 - WORLD.minY * scale;
  return {
    toX: (x) => offX + x * scale,
    toY: (y) => offY + y * scale,
    s: (m) => m * scale,
    scale,
  };
}

export interface BoardInsets {
  top: number;
  bottom: number;
}

export function boardView(width: number, height: number, insets: BoardInsets = { top: 0, bottom: 0 }): View {
  return makeView(width, height, insets.top, insets.bottom);
}

/** Screen space point for a world point, for hit testing in the UI layer. */
export function projectPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  insets: BoardInsets = { top: 0, bottom: 0 },
): { x: number; y: number } {
  const v = makeView(width, height, insets.top, insets.bottom);
  return { x: v.toX(x), y: v.toY(y) };
}

export function unprojectPoint(
  px: number,
  py: number,
  width: number,
  height: number,
  insets: BoardInsets = { top: 0, bottom: 0 },
): { x: number; y: number } {
  const v = makeView(width, height, insets.top, insets.bottom);
  return { x: (px - v.toX(0)) / v.scale, y: (py - v.toY(0)) / v.scale };
}

// --------------------------------------------------------------------- board

export function drawBoard(ctx: CanvasRenderingContext2D, sim: NightSim, opts: RenderOptions): void {
  const { width, height } = opts;
  if (width < 60 || height < 60) return; // layout has not settled yet
  const v = makeView(width, height, opts.insetTop, opts.insetBottom);
  const t = sim.time;
  const frac = Math.max(0, Math.min(1, sim.altarHp / Math.max(1, sim.altarMaxHp)));

  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(opts.shake.x, opts.shake.y);
  drawGround(ctx, v, width, height, t, opts);
  drawLane(ctx, v, t);
  drawWardMarks(ctx, v, frac, t, opts);
  drawAltar(ctx, v, sim, t, opts, frac);
  drawSlots(ctx, v, sim, opts, t);
  for (const tower of sim.towers) drawTower(ctx, v, tower, t, opts);
  for (const patch of sim.patches) drawPatch(ctx, v, patch, t);
  for (const enemy of sim.enemies) drawEnemy(ctx, v, enemy, t, opts, sim);
  for (const hero of sim.heroes) drawHero(ctx, v, hero, t, opts);
  drawFloats(ctx, v, sim, width);
  ctx.restore();

  drawVignette(ctx, width, height, frac);
  if (opts.flareArmed) drawTargeting(ctx, width, height, t, opts);
}

function drawGround(
  ctx: CanvasRenderingContext2D,
  v: View,
  width: number,
  height: number,
  t: number,
  opts: RenderOptions,
): void {
  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, "#161412");
  g.addColorStop(0.5, "#1f1c19");
  g.addColorStop(1, "#141210");
  ctx.fillStyle = g;
  ctx.fillRect(-8, -8, width + 16, height + 16);

  drawPaving(ctx, v, width);
  drawWalls(ctx, v, t);
  drawSconces(ctx, v, t, opts);
  drawProps(ctx, v);
  drawFog(ctx, v, width, t, opts);
}

/** World-x range the current frame actually paints, so the floor reaches the edges. */
function visibleWorldX(v: View, width: number): { minX: number; maxX: number } {
  return { minX: (0 - v.toX(0)) / v.scale, maxX: (width - v.toX(0)) / v.scale };
}

/**
 * The ward floor: hand-cut slabs, jointed and cracked. Depth comes from slabs
 * growing toward the bottom of the frame, not from perspective maths.
 */
function drawPaving(ctx: CanvasRenderingContext2D, v: View, width: number): void {
  const visible = visibleWorldX(v, width);
  const rows = 20;
  for (let row = 0; row < rows; row++) {
    const u0 = row / rows;
    const u1 = (row + 1) / rows;
    const y0 = WORLD.minY + (WORLD.maxY - WORLD.minY) * u0;
    const y1 = WORLD.minY + (WORLD.maxY - WORLD.minY) * u1;
    const slice = 1.55 + u0 * 0.55;
    let col = 0;
    const offset = (row % 2) * slice * 0.55 + hash01(row * 41 + 3) * slice * 0.3;
    for (let x = visible.minX; x < visible.maxX; x += 2.35 + slice * 0.25) {
      const jx = (hash01(row * 89 + col * 17) - 0.5) * 0.16;
      const px = v.toX(x + offset + jx);
      const py0 = v.toY(y0 + 0.06);
      const py1 = v.toY(y1 - 0.06);
      const pw = v.s(2.3 + slice * 0.2);
      const light = hash01(row * 23 + col * 61);
      ctx.fillStyle = a(BONE, 0.008 + light * 0.016);
      ctx.beginPath();
      ctx.moveTo(px, py0);
      ctx.lineTo(px + pw, py0 + 1);
      ctx.lineTo(px + pw - 1, py1);
      ctx.lineTo(px - 1, py1 - 1);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = a(BONE, 0.028 + light * 0.018);
      ctx.lineWidth = 1;
      ctx.stroke();

      // a hairline crack on roughly one slab in seven
      if (light > 0.86) {
        const cx0 = px + pw * 0.25;
        const cy0 = py0 + (py1 - py0) * 0.3;
        ctx.strokeStyle = a(BONE, 0.05);
        ctx.beginPath();
        ctx.moveTo(cx0, cy0);
        ctx.lineTo(cx0 + pw * 0.18, cy0 + (py1 - py0) * 0.3);
        ctx.lineTo(cx0 + pw * 0.1, cy0 + (py1 - py0) * 0.62);
        ctx.stroke();
      }
      col++;
    }
  }

  // the floor is darker at the walls and under the gate
  const edgeL = ctx.createLinearGradient(v.toX(WORLD.minX), 0, v.toX(WORLD.minX + 3), 0);
  edgeL.addColorStop(0, "rgba(0,0,0,0.55)");
  edgeL.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = edgeL;
  ctx.fillRect(v.toX(WORLD.minX) - 40, 0, v.s(3) + 40, 4000);
  const edgeR = ctx.createLinearGradient(v.toX(WORLD.maxX), 0, v.toX(WORLD.maxX - 3), 0);
  edgeR.addColorStop(0, "rgba(0,0,0,0.55)");
  edgeR.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = edgeR;
  ctx.fillRect(v.toX(WORLD.maxX - 3), 0, v.s(3) + 40, 4000);
}

/** Asylum walls: coursed stone behind the sconces, with rust bleeding down. */
function drawWalls(ctx: CanvasRenderingContext2D, v: View, t: number): void {
  const wallInner = 6.25;
  for (const side of [-1, 1]) {
    const x0 = v.toX(side * wallInner);
    const x1 = v.toX(side * (WORLD.maxX + 1.2));
    const left = Math.min(x0, x1);
    const w = Math.abs(x1 - x0);
    ctx.fillStyle = "#1b1815";
    ctx.fillRect(left, -20, w, 4000);

    // courses
    ctx.strokeStyle = a(BONE, 0.035);
    ctx.lineWidth = 1;
    let row = 0;
    for (let y = WORLD.minY; y < WORLD.maxY; y += 1.15) {
      const yy = v.toY(y);
      ctx.beginPath();
      ctx.moveTo(left, yy);
      ctx.lineTo(left + w, yy + (row % 2 === 0 ? 1 : -1));
      ctx.stroke();
      row++;
    }
    // the inner edge: a hard bright line is what tells you it is a wall
    ctx.strokeStyle = a(BONE, 0.09);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x0, -20);
    ctx.lineTo(x0 + (side < 0 ? 1 : -1), 4000);
    ctx.stroke();

    // rust drip
    for (let i = 0; i < 3; i++) {
      const yy = v.toY(WORLD.minY + 6 + i * 9.5 + hash01(i + side) * 3);
      const drip = ctx.createLinearGradient(0, yy, 0, yy + v.s(2.4));
      drip.addColorStop(0, a(RUST, 0.16));
      drip.addColorStop(1, a(RUST, 0));
      ctx.fillStyle = drip;
      ctx.fillRect(x0 + (side < 0 ? 0 : -v.s(0.5)), yy, v.s(0.5), v.s(2.4));
    }
    void t;
  }
}

function drawSconces(ctx: CanvasRenderingContext2D, v: View, t: number, opts: RenderOptions): void {
  const sconces: { x: number; y: number; seed: number }[] = [
    { x: -6.2, y: -14.4, seed: 1 },
    { x: 6.15, y: -10.6, seed: 2 },
    { x: 6.1, y: -2.2, seed: 3 },
    { x: -6.15, y: 4.4, seed: 4 },
    { x: 6.05, y: 9.4, seed: 5 },
    { x: -6.0, y: 12.4, seed: 6 },
  ];
  for (const s of sconces) {
    const px = v.toX(s.x);
    const py = v.toY(s.y);
    const flick = opts.reduced ? 0.86 : 0.78 + 0.22 * Math.sin(t * 6.3 + s.seed * 2.1) * Math.sin(t * 2.9 + s.seed);
    const power = opts.lanternLevel * flick;
    const rg = ctx.createRadialGradient(px, py, 0, px, py, v.s(2.6));
    rg.addColorStop(0, a(LAMP, 0.3 * power));
    rg.addColorStop(0.45, a(LAMP, 0.08 * power));
    rg.addColorStop(1, a(LAMP, 0));
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(px, py, v.s(2.6), 0, Math.PI * 2);
    ctx.fill();

    // iron bracket driven into the wall
    ctx.strokeStyle = a(IRON, 0.95);
    ctx.lineWidth = Math.max(1.4, v.s(0.07));
    const inward = s.x < 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(px - inward * v.s(0.55), py + v.s(0.3));
    ctx.lineTo(px, py + v.s(0.24));
    ctx.lineTo(px, py - v.s(0.2));
    ctx.stroke();

    // candle stub + flame
    ctx.fillStyle = a(BONE, 0.45);
    ctx.fillRect(px - Math.max(1.4, v.s(0.06)), py - v.s(0.06), Math.max(2.8, v.s(0.12)), Math.max(5, v.s(0.3)));
    const fh = v.s(0.2) * (0.8 + 0.35 * power);
    ctx.fillStyle = a(LAMP, 0.5 + 0.5 * power);
    ctx.beginPath();
    ctx.moveTo(px, py - v.s(0.2) - fh);
    ctx.quadraticCurveTo(px + fh * 0.6, py - v.s(0.2) - fh * 0.2, px, py - v.s(0.18));
    ctx.quadraticCurveTo(px - fh * 0.6, py - v.s(0.2) - fh * 0.2, px, py - v.s(0.2) - fh);
    ctx.fill();
  }
}

function drawProps(ctx: CanvasRenderingContext2D, v: View): void {
  const props: { x: number; y: number; kind: "crate" | "bones" | "shards" }[] = [
    { x: -5.7, y: -6.2, kind: "crate" },
    { x: 5.55, y: 2.2, kind: "crate" },
    { x: -5.3, y: 8.6, kind: "bones" },
    { x: 5.3, y: 6.4, kind: "bones" },
    { x: 4.9, y: 12.8, kind: "shards" },
    { x: -4.9, y: 1.2, kind: "shards" },
  ];
  for (const p of props) {
    const px = v.toX(p.x);
    const py = v.toY(p.y);
    if (p.kind === "crate") {
      ctx.fillStyle = "#332e28";
      ctx.strokeStyle = a(BONE, 0.22);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.rect(px - v.s(0.46), py - v.s(0.36), v.s(0.92), v.s(0.72));
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px - v.s(0.46), py - v.s(0.36));
      ctx.lineTo(px + v.s(0.46), py + v.s(0.36));
      ctx.moveTo(px + v.s(0.46), py - v.s(0.36));
      ctx.lineTo(px - v.s(0.46), py + v.s(0.36));
      ctx.stroke();
    } else if (p.kind === "bones") {
      ctx.strokeStyle = a(BONE, 0.3);
      ctx.lineWidth = Math.max(1.2, v.s(0.055));
      ctx.beginPath();
      ctx.arc(px, py, v.s(0.18), 0, Math.PI * 2);
      ctx.moveTo(px + v.s(0.28), py - v.s(0.12));
      ctx.lineTo(px + v.s(0.64), py + v.s(0.04));
      ctx.moveTo(px - v.s(0.16), py + v.s(0.26));
      ctx.lineTo(px + v.s(0.12), py + v.s(0.32));
      ctx.stroke();
    } else {
      // broken glass: two shards catching what light there is
      ctx.fillStyle = a(BONE, 0.1);
      for (let i = 0; i < 3; i++) {
        const ox = (hash01(i + p.x * 3) - 0.5) * v.s(0.6);
        const oy = (hash01(i * 3 + p.y) - 0.5) * v.s(0.4);
        ctx.beginPath();
        ctx.moveTo(px + ox, py + oy);
        ctx.lineTo(px + ox + v.s(0.1), py + oy + v.s(0.06));
        ctx.lineTo(px + ox + v.s(0.04), py + oy + v.s(0.14));
        ctx.closePath();
        ctx.fill();
      }
    }
  }
}

/** Slow drifts of lamp-smoke across the floor; the only motion on an idle board. */
function drawFog(ctx: CanvasRenderingContext2D, v: View, width: number, t: number, opts: RenderOptions): void {
  const lanes = [-9, -1, 6];
  for (let i = 0; i < lanes.length; i++) {
    const drift = opts.reduced ? 0 : Math.sin(t * 0.22 + i * 1.7) * v.s(1.6);
    const y = v.toY(lanes[i]);
    const rg = ctx.createLinearGradient(0, y - v.s(2.4), 0, y + v.s(2.4));
    rg.addColorStop(0, a(LAMP, 0));
    rg.addColorStop(0.5, a(LAMP, 0.022));
    rg.addColorStop(1, a(LAMP, 0));
    ctx.fillStyle = rg;
    ctx.fillRect(-20 + drift, y - v.s(2.4), width + 40, v.s(4.8));
  }
}

function drawLane(ctx: CanvasRenderingContext2D, v: View, t: number): void {
  const path = () => {
    ctx.beginPath();
    LANE.forEach((p, i) => (i === 0 ? ctx.moveTo(v.toX(p.x), v.toY(p.y)) : ctx.lineTo(v.toX(p.x), v.toY(p.y))));
  };

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // shoulder, worn earth, then the brick course: a corridor, not a line
  path();
  ctx.strokeStyle = "#131110";
  ctx.lineWidth = v.s(2.7);
  ctx.stroke();

  path();
  ctx.strokeStyle = "#26221c";
  ctx.lineWidth = v.s(1.95);
  ctx.stroke();

  path();
  ctx.strokeStyle = a(BONE, 0.05);
  ctx.lineWidth = v.s(1.5);
  ctx.stroke();

  // brick joints across the width of the path
  const step = 1.15;
  ctx.strokeStyle = a(BONE, 0.032);
  ctx.lineWidth = 1;
  for (let s = 0.4; s < LANE_LENGTH - 0.4; s += step + hash01(s * 3) * 0.5) {
    const p = lanePoint(s);
    const q = lanePoint(s + 0.05);
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const half = 0.9;
    ctx.beginPath();
    ctx.moveTo(v.toX(p.x + nx * half), v.toY(p.y + ny * half));
    ctx.lineTo(v.toX(p.x - nx * half), v.toY(p.y - ny * half));
    ctx.stroke();
  }

  // cart ruts: two darker tracks worn down the middle of the path
  for (const off of [-0.42, 0.42]) {
    ctx.beginPath();
    for (let s2 = 0.2; s2 <= LANE_LENGTH; s2 += 0.5) {
      const p = lanePoint(s2);
      const q = lanePoint(s2 + 0.06);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const len = Math.hypot(dx, dy) || 1;
      const x = v.toX(p.x + (-dy / len) * off);
      const y = v.toY(p.y + (dx / len) * off);
      if (s2 === 0.2) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "rgba(8,7,6,0.32)";
    ctx.lineWidth = v.s(0.26);
    ctx.stroke();
  }

  // old stains along the path
  for (let i = 0; i < 5; i++) {
    const at = 2 + i * 6.2;
    const p = lanePoint(Math.min(LANE_LENGTH - 0.5, at));
    const sx = v.toX(p.x + (hash01(i * 7) - 0.5) * 1.4);
    const sy = v.toY(p.y);
    const rg = ctx.createRadialGradient(sx, sy, 0, sx, sy, v.s(1.5));
    rg.addColorStop(0, a(RUST, 0.12));
    rg.addColorStop(1, a(RUST, 0));
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.ellipse(sx, sy, v.s(1.5), v.s(0.9), hash01(i) * 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // the ward line: two bone rails, the one continuous light in the scene
  path();
  ctx.strokeStyle = a(BONE, 0.08);
  ctx.lineWidth = v.s(0.035);
  ctx.setLineDash([v.s(0.46), v.s(1.1)]);
  ctx.lineDashOffset = -t * 7;
  ctx.stroke();
  ctx.setLineDash([]);

  // the gate the swarm pours through
  const spawn = LANE[0];
  const gx = v.toX(spawn.x);
  const gy = v.toY(spawn.y);
  const gw = v.s(1.6);
  const portal = ctx.createRadialGradient(gx, gy - v.s(0.5), 0, gx, gy - v.s(0.5), gw * 1.6);
  portal.addColorStop(0, a(RUST, 0.5));
  portal.addColorStop(0.5, a(RUST, 0.16));
  portal.addColorStop(1, a(RUST, 0));
  ctx.fillStyle = portal;
  ctx.beginPath();
  ctx.ellipse(gx, gy - v.s(0.5), gw * 1.6, gw * 1.15, 0, 0, Math.PI * 2);
  ctx.fill();

  // gate frame: two iron posts, a lintel, a sagging chain
  ctx.strokeStyle = a(IRON, 0.95);
  ctx.lineWidth = Math.max(2, v.s(0.13));
  ctx.beginPath();
  ctx.moveTo(gx - gw, gy + v.s(0.6));
  ctx.lineTo(gx - gw, gy - v.s(1.5));
  ctx.moveTo(gx + gw, gy + v.s(0.6));
  ctx.lineTo(gx + gw, gy - v.s(1.5));
  ctx.moveTo(gx - gw, gy - v.s(1.5));
  ctx.lineTo(gx + gw, gy - v.s(1.5));
  ctx.stroke();

  ctx.strokeStyle = a(RUST, 0.85);
  ctx.lineWidth = Math.max(1.2, v.s(0.06));
  ctx.beginPath();
  ctx.moveTo(gx - gw, gy - v.s(1.5));
  ctx.quadraticCurveTo(gx, gy - v.s(1.1), gx + gw, gy - v.s(1.5));
  ctx.stroke();
}

/** The chalk ward around the Altar; it is what the night is actually about. */
function drawWardMarks(
  ctx: CanvasRenderingContext2D,
  v: View,
  frac: number,
  t: number,
  opts: RenderOptions,
): void {
  const cx = v.toX(ALTAR.x);
  const cy = v.toY(ALTAR.y);
  const r = v.s(4.15);

  // the chalk circle: worn, and gone once the ward is failing — at that point the
  // rust alarm ring is the only circle that should be read
  if (frac > 0.3) {
    ctx.strokeStyle = a(BONE, 0.04 + (1 - frac) * 0.03);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2 + Math.PI / 16;
    const len = i % 4 === 0 ? 0.12 : 0.06;
    ctx.strokeStyle = a(BONE, i % 4 === 0 ? 0.11 : 0.06);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r * (1 - len), cy + Math.sin(ang) * r * (1 - len));
    ctx.lineTo(cx + Math.cos(ang) * r * 1.02, cy + Math.sin(ang) * r * 1.02);
    ctx.stroke();
  }

  // six ward signs inside the ring, one per locked colour of the iconography
  ctx.strokeStyle = a(BONE, 0.05);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 - Math.PI / 2;
    const px = cx + Math.cos(ang) * r * 0.6;
    const py = cy + Math.sin(ang) * r * 0.6;
    ctx.moveTo(cx, cy);
    ctx.lineTo(px, py);
    ctx.moveTo(px - v.s(0.16), py);
    ctx.lineTo(px + v.s(0.16), py);
    ctx.moveTo(px, py - v.s(0.16));
    ctx.lineTo(px, py + v.s(0.16));
  }
  ctx.stroke();

  if (frac < 0.6) {
    // cracks in the ward: shape, not hue, carries the warning
    const count = frac < 0.3 ? 6 : 3;
    ctx.strokeStyle = a(RUST, 0.55 + 0.25 * Math.sin(t * 3.1));
    ctx.lineWidth = Math.max(1, v.s(0.05));
    for (let i = 0; i < count; i++) {
      const start = (i / count) * Math.PI * 2 + hash01(i * 7) * 0.6;
      let px = cx + Math.cos(start) * r * 0.42;
      let py = cy + Math.sin(start) * r * 0.42;
      ctx.beginPath();
      ctx.moveTo(px, py);
      for (let k = 0; k < 5; k++) {
        const ang = start + (hash01(i * 13 + k * 5) - 0.5) * 0.5;
        const len = r * (0.1 + hash01(i * 3 + k) * 0.11);
        px += Math.cos(ang) * len;
        py += Math.sin(ang) * len;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }
  void opts;
}

function drawAltar(
  ctx: CanvasRenderingContext2D,
  v: View,
  sim: NightSim,
  t: number,
  opts: RenderOptions,
  frac: number,
): void {
  const cx = v.toX(ALTAR.x);
  const cy = v.toY(ALTAR.y);
  const r = v.s(1.95);
  const critical = frac <= 0.3;
  const warn = frac <= 0.55;
  const hitAge = sim.time - opts.altarHitAt;
  const hit = hitAge >= 0 && hitAge < 0.3;

  // warmth on the floor: the only light source that matters
  const glowR = r * (3.2 + (1 - frac) * 0.9);
  const breathe = opts.reduced ? 1 : 0.88 + 0.12 * Math.sin(t * 1.9);
  const glow = ctx.createRadialGradient(cx, cy - r * 0.25, 0, cx, cy - r * 0.25, glowR);
  glow.addColorStop(0, a(LAMP, (0.26 + frac * 0.1) * breathe * opts.lanternLevel));
  glow.addColorStop(0.4, a(LAMP, 0.07 * breathe));
  glow.addColorStop(1, a(LAMP, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.25, glowR, 0, Math.PI * 2);
  ctx.fill();

  // danger: rust bloom + a hard dashed ring, so the alarm is a shape
  if (warn) {
    const pulse = opts.reduced ? 0.5 : 0.5 + 0.5 * Math.sin(t * 4.2);
    const danger = ctx.createRadialGradient(cx, cy, r * 0.5, cx, cy, r * 2.5);
    danger.addColorStop(0, a(RUST, 0.26 * pulse + (critical ? 0.16 : 0)));
    danger.addColorStop(1, a(RUST, 0));
    ctx.fillStyle = danger;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = a(RUST, critical ? 0.5 + 0.4 * pulse : 0.38);
    ctx.lineWidth = critical ? 3.5 : 2;
    ctx.setLineDash([v.s(0.3), v.s(0.18)]);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.95, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // impact ring, shape-encoded: a hard shockwave you cannot miss between frames
  if (hitAge >= 0 && hitAge < 0.7) {
    const k = hitAge / 0.7;
    ctx.strokeStyle = a(BONE, 0.5 * (1 - k));
    ctx.lineWidth = Math.max(1.5, v.s(0.14) * (1 - k));
    ctx.beginPath();
    ctx.arc(cx, cy, r * (1.0 + k * 2.4), 0, Math.PI * 2);
    ctx.stroke();
  }

  // four stone steps, each a stair down into the ward floor
  for (let i = 3; i >= 0; i--) {
    const w = r * (2.3 - i * 0.22);
    const h = r * 0.2;
    const y = cy + r * 0.5 + i * h * 0.95;
    ctx.fillStyle = ["#302b25", "#2a2521", "#26221e", "#211e1b"][i];
    ctx.strokeStyle = a(BONE, 0.13 - i * 0.02);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, y);
    ctx.lineTo(cx + w / 2, y);
    ctx.lineTo(cx + w / 2 - h * 0.45, y + h);
    ctx.lineTo(cx - w / 2 + h * 0.45, y + h);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // the slab: ash stone, bone rim, iron-fixed
  const bw = r * 1.55;
  const bh = r * 0.98;
  const by = cy - bh * 0.62;
  ctx.fillStyle = hit ? "#4a423a" : "#39332c";
  ctx.strokeStyle = a(BONE, 0.38);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.rect(cx - bw / 2, by, bw, bh);
  ctx.fill();
  ctx.stroke();

  // carved panel and the three grooves
  ctx.strokeStyle = a(IRON, 0.95);
  ctx.lineWidth = Math.max(1, v.s(0.04));
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(cx + i * bw * 0.24, by + bh * 0.24);
    ctx.lineTo(cx + i * bw * 0.24, by + bh * 0.82);
    ctx.stroke();
  }
  ctx.strokeStyle = a(BONE, 0.18);
  ctx.beginPath();
  ctx.moveTo(cx - bw / 2 + 3, by + bh * 0.6);
  ctx.lineTo(cx + bw / 2 - 3, by + bh * 0.6);
  ctx.stroke();

  // rust staining creeps up the slab as it takes damage
  if (frac < 0.8) {
    const stain = ctx.createLinearGradient(0, by + bh, 0, by + bh * 0.2);
    stain.addColorStop(0, a(RUST, 0.4 * (1 - frac)));
    stain.addColorStop(1, a(RUST, 0));
    ctx.fillStyle = stain;
    ctx.fillRect(cx - bw / 2, by + bh * 0.2, bw, bh * 0.8);
  }
  if (frac < 0.45) {
    ctx.strokeStyle = a(RUST, 0.7);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(cx - bw * 0.3, by + bh);
    ctx.lineTo(cx - bw * 0.18, by + bh * 0.55);
    ctx.lineTo(cx - bw * 0.26, by + bh * 0.3);
    ctx.stroke();
  }

  // brazier on the slab: a bowl of oil that is the ward's whole supply of light
  const bx = cx;
  const bY = by - r * 0.02;
  ctx.fillStyle = a(IRON, 1);
  ctx.strokeStyle = a(BONE, 0.35);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.ellipse(bx, bY, r * 0.34, r * 0.15, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = a(LAMP, 0.18 * opts.lanternLevel);
  ctx.beginPath();
  ctx.ellipse(bx, bY, r * 0.28, r * 0.1, 0, 0, Math.PI);
  ctx.fill();

  const flameH = r * (critical ? 0.42 : 0.62) * (opts.reduced ? 1 : 0.92 + 0.08 * Math.sin(t * 5.3));
  for (let i = -1; i <= 1; i++) {
    const off = i * r * 0.13;
    const h = flameH * (i === 0 ? 1 : 0.72);
    ctx.fillStyle = a(LAMP, i === 0 ? 0.95 : 0.7);
    ctx.beginPath();
    ctx.moveTo(bx + off, bY - h);
    ctx.quadraticCurveTo(bx + off + r * 0.13, bY - h * 0.3, bx + off, bY - r * 0.02);
    ctx.quadraticCurveTo(bx + off - r * 0.13, bY - h * 0.3, bx + off, bY - h);
    ctx.fill();
  }
  ctx.fillStyle = a(BONE, 0.7);
  ctx.beginPath();
  ctx.ellipse(bx, bY - flameH * 0.35, r * 0.04, flameH * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();

  // candles on the slab corners gutter as the ward weakens
  const candles = critical ? 1 : frac < 0.7 ? 2 : 2;
  for (let i = 0; i < 2; i++) {
    const ox = cx + (i === 0 ? -1 : 1) * bw * 0.42;
    const oy = by + bh * 0.16;
    ctx.strokeStyle = a(BONE, 0.34);
    ctx.lineWidth = Math.max(1.8, v.s(0.1));
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox, oy - v.s(0.34));
    ctx.stroke();
    if (i < candles) {
      const flick = opts.reduced ? 1 : 0.72 + 0.28 * Math.sin(t * 8.6 + i * 2.4);
      ctx.fillStyle = a(LAMP, 0.9 * flick);
      ctx.beginPath();
      ctx.ellipse(ox, oy - v.s(0.46), Math.max(1.3, v.s(0.05)), Math.max(2.4, v.s(0.12) * flick), 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = a(BONE, 0.14);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ox, oy - v.s(0.36));
      ctx.quadraticCurveTo(ox + v.s(0.12), oy - v.s(0.62), ox, oy - v.s(0.9));
      ctx.stroke();
    }
  }

  // altar HP gauge: twelve segments around the dais. Fill, gaps and a number.
  const arcR = r * 1.42;
  const start = Math.PI * 0.84;
  const end = Math.PI * 0.16;
  const segs = 12;
  const lit = Math.ceil(frac * segs);
  for (let i = 0; i < segs; i++) {
    const a0 = start + ((end - start) * i) / segs + 0.025;
    const a1 = start + ((end - start) * (i + 1)) / segs - 0.025;
    const on = i < lit;
    ctx.strokeStyle = on ? (critical ? a(RUST, 1) : frac < 0.55 ? a(LAMP, 0.85) : a(ROT, 0.95)) : a(BONE, 0.1);
    ctx.lineWidth = Math.max(3, v.s(0.16));
    ctx.beginPath();
    ctx.arc(cx, cy, arcR, a0, a1);
    ctx.stroke();
  }
  if (critical) {
    // a broken gauge should also look broken: hatch the empty segments
    ctx.strokeStyle = a(RUST, 0.4);
    ctx.lineWidth = 1;
    for (let i = lit; i < segs; i++) {
      const a0 = start + ((end - start) * i) / segs + 0.03;
      const a1 = start + ((end - start) * (i + 1)) / segs - 0.03;
      ctx.beginPath();
      ctx.arc(cx, cy, arcR, a0, a1);
      ctx.stroke();
    }
  }
}

function drawSlots(
  ctx: CanvasRenderingContext2D,
  v: View,
  sim: NightSim,
  opts: RenderOptions,
  t: number,
): void {
  for (const slot of TOWER_SLOTS) {
    if (sim.towers.some((x) => x.slotId === slot.id)) continue;
    const x = v.toX(slot.x);
    const y = v.toY(slot.y);
    const selected = opts.selectedSlot === slot.id;
    const rad = v.s(selected ? 0.62 : 0.46);
    const pulse = opts.reduced ? 1 : 0.6 + 0.4 * Math.sin(t * 2.4 + slot.x);

    ctx.fillStyle = a(ASH, 0.55);
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = selected ? a(LAMP, 1) : a(LAMP, 0.3 + 0.18 * pulse);
    ctx.lineWidth = selected ? 2.4 : 1.4;
    ctx.setLineDash(selected ? [] : [v.s(0.09), v.s(0.09)]);
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // a plus mark: this is somewhere a thing can be built
    ctx.strokeStyle = selected ? a(LAMP, 1) : a(LAMP, 0.55);
    ctx.lineWidth = selected ? 2 : 1.4;
    ctx.beginPath();
    ctx.moveTo(x - rad * 0.4, y);
    ctx.lineTo(x + rad * 0.4, y);
    ctx.moveTo(x, y - rad * 0.4);
    ctx.lineTo(x, y + rad * 0.4);
    ctx.stroke();
  }
}

// --------------------------------------------------------------------- towers

function drawTower(
  ctx: CanvasRenderingContext2D,
  v: View,
  tower: SimTower,
  t: number,
  opts: RenderOptions,
): void {
  const def = TOWERS[tower.defId];
  const x = v.toX(tower.x);
  const y = v.toY(tower.y);
  const scale = v.s(1);
  const lvl2 = tower.level === 2;

  if (def.kind === "damage") {
    // iron post, crossarm, glass lantern; a cone of warm light down the lane
    const topY = y - scale * 0.95;
    const flick = opts.reduced ? 1 : 0.86 + 0.14 * Math.sin(t * 8 + tower.x);
    const cone = ctx.createLinearGradient(x, topY, x, y + scale * 1.4);
    cone.addColorStop(0, a(LAMP, 0.16 * flick));
    cone.addColorStop(1, a(LAMP, 0));
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(x - scale * 0.16, topY);
    ctx.lineTo(x - scale * 0.85, y + scale * 1.5);
    ctx.lineTo(x + scale * 0.85, y + scale * 1.5);
    ctx.lineTo(x + scale * 0.16, topY);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = a(IRON, 1);
    ctx.lineWidth = Math.max(2, scale * 0.1);
    ctx.beginPath();
    ctx.moveTo(x, y + scale * 0.34);
    ctx.lineTo(x, topY + scale * 0.2);
    ctx.moveTo(x - scale * 0.24, y + scale * 0.4);
    ctx.lineTo(x + scale * 0.24, y + scale * 0.4);
    ctx.stroke();

    // lantern housing
    const lw = scale * (lvl2 ? 0.3 : 0.26);
    const lh = scale * 0.34;
    ctx.fillStyle = a(ASH, 0.95);
    ctx.strokeStyle = a(IRON, 1);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.rect(x - lw / 2, topY - lh / 2, lw, lh);
    ctx.fill();
    ctx.stroke();
    const g2 = ctx.createRadialGradient(x, topY, 0, x, topY, scale * 0.55);
    g2.addColorStop(0, a(LAMP, 0.95 * flick));
    g2.addColorStop(0.45, a(LAMP, 0.35 * flick));
    g2.addColorStop(1, a(LAMP, 0));
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.arc(x, topY, scale * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = a(BONE, 0.95);
    ctx.beginPath();
    ctx.arc(x, topY, Math.max(1.6, scale * 0.06), 0, Math.PI * 2);
    ctx.fill();

    if (lvl2) {
      // a second lantern on the crossarm
      ctx.fillStyle = a(LAMP, 0.8 * flick);
      ctx.beginPath();
      ctx.arc(x + scale * 0.34, topY + scale * 0.22, Math.max(1.8, scale * 0.07), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = a(IRON, 0.9);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, topY + scale * 0.14);
      ctx.lineTo(x + scale * 0.34, topY + scale * 0.2);
      ctx.stroke();
    }
    if (tower.flash > 0) {
      ctx.strokeStyle = a(BONE, 0.5 * tower.flash * 4);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, topY, scale * 0.42, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (def.kind === "slow") {
    // bell frame: two posts, a yoke, the bell itself
    const swing = opts.reduced ? 0 : Math.sin(t * 3.4) * 0.06 + (tower.flash > 0 ? 0.22 : 0);
    ctx.strokeStyle = a(IRON, 1);
    ctx.lineWidth = Math.max(1.6, scale * 0.08);
    ctx.beginPath();
    ctx.moveTo(x - scale * 0.42, y + scale * 0.5);
    ctx.lineTo(x - scale * 0.3, y - scale * 0.62);
    ctx.moveTo(x + scale * 0.42, y + scale * 0.5);
    ctx.lineTo(x + scale * 0.3, y - scale * 0.62);
    ctx.moveTo(x - scale * 0.36, y - scale * 0.62);
    ctx.lineTo(x + scale * 0.36, y - scale * 0.62);
    ctx.stroke();

    ctx.save();
    ctx.translate(x, y - scale * 0.62);
    ctx.rotate(swing);
    ctx.fillStyle = a(IRON, 0.95);
    ctx.strokeStyle = a(BONE, 0.42);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(-scale * 0.08, 0);
    ctx.quadraticCurveTo(-scale * 0.42, scale * 0.06, -scale * 0.34, scale * 0.46);
    ctx.lineTo(scale * 0.34, scale * 0.46);
    ctx.quadraticCurveTo(scale * 0.42, scale * 0.06, scale * 0.08, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = a(BONE, 0.7);
    ctx.beginPath();
    ctx.arc(0, scale * 0.5, Math.max(1.4, scale * 0.05), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (tower.flash > 0) {
      ctx.strokeStyle = a(BONE, 0.4 * tower.flash * 4);
      ctx.lineWidth = 1.2;
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath();
        ctx.arc(x, y - scale * 0.3, scale * (0.55 + i * 0.25), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // the slow field, faint
    ctx.strokeStyle = a(IRON, 0.22);
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.arc(x, y, v.s(5), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    // barricade: planks, iron spikes, moss
    const w = scale * 1.2;
    const h = scale * 0.5;
    const frac = tower.maxHp > 0 ? Math.max(0, tower.hp / tower.maxHp) : 1;
    ctx.fillStyle = a("#3b342c", 1);
    ctx.strokeStyle = a(BONE, 0.3);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.rect(x - w / 2, y - h / 2, w, h);
    ctx.fill();
    ctx.stroke();
    for (let i = 1; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(x - w / 2, y - h / 2 + (h / 3) * i);
      ctx.lineTo(x + w / 2, y - h / 2 + (h / 3) * i);
      ctx.stroke();
    }
    // spikes
    ctx.strokeStyle = a(IRON, 1);
    ctx.lineWidth = Math.max(1.2, scale * 0.05);
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(x + i * w * 0.3, y - h / 2);
      ctx.lineTo(x + i * w * 0.3, y - h / 2 - scale * 0.26);
      ctx.stroke();
    }
    // moss on the lee side
    ctx.fillStyle = a(ROT, 0.35);
    ctx.beginPath();
    ctx.ellipse(x + w * 0.3, y + h * 0.3, w * 0.16, h * 0.2, 0.3, 0, Math.PI * 2);
    ctx.fill();
    // plank integrity where the health bar used to be
    const barY = y - h / 2 - scale * 0.42;
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fillRect(x - w / 2, barY, w, 3);
    ctx.fillStyle = frac > 0.5 ? a(ROT, 0.95) : a(RUST, 1);
    ctx.fillRect(x - w / 2, barY, w * frac, 3);
    if (tower.flash > 0) {
      ctx.fillStyle = a(BONE, 0.2 * tower.flash * 4);
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
    }
  }
}

// --------------------------------------------------------------------- patches

function drawPatch(
  ctx: CanvasRenderingContext2D,
  v: View,
  patch: { x: number; y: number; r: number; dps: number; hostile: boolean },
  t: number,
): void {
  const x = v.toX(patch.x);
  const y = v.toY(patch.y);
  const r = v.s(patch.r);
  const flicker = 0.82 + 0.18 * Math.sin(t * 9 + patch.x * 3);
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  if (patch.hostile) {
    g.addColorStop(0, a(ROT, 0.3 * flicker));
    g.addColorStop(0.7, a(ROT, 0.12 * flicker));
    g.addColorStop(1, a(ROT, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    // spores so a plague patch is not just a circle
    ctx.fillStyle = a(ROT, 0.55);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + t * 0.6;
      const rr = r * (0.35 + 0.4 * hash01(i + patch.x));
      ctx.beginPath();
      ctx.arc(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr, Math.max(1, v.s(0.05)), 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    g.addColorStop(0, a(LAMP, 0.34 * flicker));
    g.addColorStop(0.5, a(RUST, 0.28 * flicker));
    g.addColorStop(1, a(RUST, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    // burn tongues
    ctx.fillStyle = a(LAMP, 0.7 * flicker);
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + patch.x;
      const rr = r * 0.55;
      const h = v.s(0.16) * (0.7 + 0.3 * Math.sin(t * 11 + i));
      const bx = x + Math.cos(ang) * rr;
      const by = y + Math.sin(ang) * rr;
      ctx.beginPath();
      ctx.moveTo(bx, by - h);
      ctx.quadraticCurveTo(bx + h * 0.5, by, bx, by + h * 0.3);
      ctx.quadraticCurveTo(bx - h * 0.5, by, bx, by - h);
      ctx.fill();
    }
  }
}

// --------------------------------------------------------------------- enemies

interface TargetPoint {
  x: number;
  y: number;
  kind: "altar" | "hero" | "tower";
}

function targetOf(sim: NightSim, e: SimEnemy): TargetPoint {
  if (e.state === "siege") return { x: ALTAR.x, y: ALTAR.y, kind: "altar" };
  if (e.targetId) {
    const hero = sim.heroes.find((h) => h.id === e.targetId && !h.dead);
    if (hero) return { x: hero.x, y: hero.y, kind: "hero" };
  }
  let best: SimHero | null = null;
  let bestD = Infinity;
  for (const h of sim.heroes) {
    if (h.dead) continue;
    const d = Math.hypot(h.x - e.x, h.y - e.y);
    if (d < bestD) {
      best = h;
      bestD = d;
    }
  }
  if (best && bestD < 3.5) return { x: best.x, y: best.y, kind: "hero" };
  const tower = sim.towers[0];
  if (tower && Math.hypot(tower.x - e.x, tower.y - e.y) < 3) return { x: tower.x, y: tower.y, kind: "tower" };
  return { x: ALTAR.x, y: ALTAR.y, kind: "altar" };
}

function drawEnemy(
  ctx: CanvasRenderingContext2D,
  v: View,
  e: SimEnemy,
  t: number,
  opts: RenderOptions,
  sim: NightSim,
): void {
  const x = v.toX(e.x);
  const y = v.toY(e.y);
  const bossR = Math.min(v.s(1.95), v.s(e.radius) * 3.0);
  const r = Math.max(5, e.boss ? bossR : v.s(e.radius) * 2.7);
  const dying = e.state === "die";
  if (dying) {
    const k = Math.min(1, e.deathT / 0.4);
    ctx.globalAlpha = Math.max(0, 0.8 * (1 - k));
  }

  const burning = e.burnUntil > 0 && e.burnDps > 0;
  const poisoned = e.poisonUntil > 0 && e.poisonDps > 0;
  const runner = e.behaviour === "runner";
  const brute = e.behaviour === "brute" || e.radius >= 1.3;

  // face the way it is going, or whatever it is going for
  const ahead = lanePoint(Math.min(LANE_LENGTH, e.s + 0.6));
  const behind = lanePoint(Math.max(0, e.s - 0.6));
  let dx = ahead.x - behind.x;
  let dy = ahead.y - behind.y;
  const dl = Math.hypot(dx, dy) || 1;
  dx /= dl;
  dy /= dl;
  if (e.state === "engage" || e.state === "siege") {
    const tgt = targetOf(sim, e);
    const tx = tgt.x - e.x;
    const ty = tgt.y - e.y;
    const tl = Math.hypot(tx, ty) || 1;
    dx = tx / tl;
    dy = ty / tl;
  }
  const ang = Math.atan2(dy, dx);

  // shadow, then the boss halo
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.6, r * 1.05, r * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();

  if (e.boss) {
    const pulse = opts.reduced ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.6);
    const halo = ctx.createRadialGradient(x, y, r * 0.35, x, y, r * 2.6);
    halo.addColorStop(0, a(RUST, 0.3 + 0.2 * pulse));
    halo.addColorStop(0.6, a(RUST, 0.1));
    halo.addColorStop(1, a(RUST, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);

  // tail: leaves the rump, trails behind, curls on the sim clock
  const flick = opts.reduced ? 0 : Math.sin(t * 6.4 + e.id * 1.7) * 0.3;
  ctx.strokeStyle = runner ? a(RUST, 0.95) : a(BONE, 0.5);
  ctx.lineWidth = Math.max(1.3, r * 0.14);
  ctx.beginPath();
  ctx.moveTo(-r * 0.9, r * 0.02);
  ctx.bezierCurveTo(-r * 1.5, r * 0.35 + flick * r, -r * 2.0, -r * 0.3 + flick * r, -r * (2.3 + (runner ? 0.6 : 0)), r * 0.35);
  ctx.stroke();

  // legs: three short strokes, alternating with the walk cycle
  ctx.strokeStyle = "#17140f";
  ctx.lineWidth = Math.max(1.2, r * 0.14);
  for (const [lx, phase] of [
    [-0.55, 0],
    [-0.05, 1.6],
    [0.38, 3.1],
  ] as const) {
    const step = opts.reduced ? 0 : Math.sin(t * 11 + e.id + phase) * 0.14;
    ctx.beginPath();
    ctx.moveTo(lx * r, r * 0.3);
    ctx.lineTo((lx + step) * r, r * 0.72);
    ctx.stroke();
  }

  const bodyFill = e.boss ? "#8a8072" : burning ? "#c07a4e" : poisoned ? "#8b9970" : "#a89c89";
  ctx.fillStyle = bodyFill;
  ctx.strokeStyle = "#17140f";
  ctx.lineWidth = e.boss ? 2.4 : 1.6;
  const bw = r * (brute ? 1.16 : 1.0);
  const bh = r * (brute ? 0.72 : 0.58);

  // rump and back: a long low body with the hump behind the shoulders
  ctx.beginPath();
  ctx.moveTo(-bw * 0.95, bh * 0.28);
  ctx.quadraticCurveTo(-bw * 0.98, -bh * 1.35, -bw * 0.15, -bh * 1.3);
  ctx.quadraticCurveTo(bw * 0.62, -bh * 1.15, bw * 0.8, -bh * 0.35);
  ctx.quadraticCurveTo(bw * 0.85, bh * 0.62, bw * 0.2, bh * 0.86);
  ctx.quadraticCurveTo(-bw * 0.6, bh * 0.95, -bw * 0.95, bh * 0.28);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // head: a long wedge ahead of the shoulders, snout at the tip
  const hx = bw * 0.82;
  const hy = -bh * 0.18;
  ctx.beginPath();
  ctx.moveTo(hx - r * 0.28, hy - bh * 0.5);
  ctx.quadraticCurveTo(hx + r * 0.5, hy - bh * 0.42, hx + r * 0.98, hy + r * 0.06);
  ctx.quadraticCurveTo(hx + r * 0.5, hy + bh * 0.4, hx - r * 0.2, hy + bh * 0.34);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // ear
  ctx.beginPath();
  ctx.ellipse(hx - r * 0.06, hy - bh * 0.56, r * 0.2, r * 0.17, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // fur ticks along the back
  ctx.strokeStyle = a(RUST, 0.3);
  ctx.lineWidth = 1;
  for (let i = 0; i < 3; i++) {
    const fx = -bw * 0.62 + i * bw * 0.34;
    ctx.beginPath();
    ctx.moveTo(fx, -bh * 1.02 + i * bh * 0.06);
    ctx.lineTo(fx - r * 0.12, -bh * 1.24 + i * bh * 0.06);
    ctx.stroke();
  }

  // eye: rust, the warmest point on a rat
  ctx.fillStyle = burning ? a(LAMP, 1) : a(RUST, 1);
  ctx.beginPath();
  ctx.arc(hx + r * 0.26, hy - r * 0.02, Math.max(1.2, r * 0.1), 0, Math.PI * 2);
  ctx.fill();
  if (e.boss) {
    ctx.beginPath();
    ctx.arc(hx + r * 0.2, hy + r * 0.3, Math.max(1, r * 0.065), 0, Math.PI * 2);
    ctx.fill();
  }

  // whiskers off the snout
  ctx.strokeStyle = a(BONE, 0.55);
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(hx + r * 0.9, hy);
  ctx.lineTo(hx + r * 1.4, hy - r * 0.24);
  ctx.moveTo(hx + r * 0.9, hy + r * 0.14);
  ctx.lineTo(hx + r * 1.4, hy + r * 0.34);
  ctx.stroke();

  if (runner) {
    // speed as a streak behind the body, not a colour
    ctx.strokeStyle = a(RUST, 0.6);
    ctx.lineWidth = Math.max(1.6, r * 0.14);
    ctx.beginPath();
    ctx.moveTo(-bw * 1.3, -bh * 0.75);
    ctx.lineTo(bw * 0.2, bh * 0.6);
    ctx.stroke();
  }

  if (brute && !e.boss) {
    ctx.fillStyle = a(IRON, 1);
    ctx.strokeStyle = "#17140f";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(-bw * 0.3, -bh * 0.95, r * 0.34, r * 0.2, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (e.boss) {
    // crown of splintered bone, and a rust mantle down the back
    ctx.strokeStyle = "#17140f";
    ctx.lineWidth = 3;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(hx - r * 0.3 + i * r * 0.22, hy - bh * 0.5);
      ctx.lineTo(hx - r * 0.42 + i * r * 0.32, hy - bh * 1.25);
      ctx.stroke();
    }
    ctx.strokeStyle = a(RUST, 0.95);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-bw * 0.8, -bh * 0.6);
    ctx.quadraticCurveTo(-bw * 0.1, -bh * 1.75, bw * 0.55, -bh * 0.75);
    ctx.stroke();
  }

  ctx.restore();

  // status marks
  if (e.shield > 0) {
    ctx.strokeStyle = a(BONE, 0.8);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([r * 0.3, r * 0.2]);
    ctx.beginPath();
    ctx.arc(x, y, r * 1.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (e.stunUntil > 0) {
    ctx.fillStyle = a(BONE, 0.85);
    for (let i = 0; i < 3; i++) {
      const a2 = t * 4 + (i / 3) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a2) * r * 0.8, y - r * 1.4 + Math.sin(a2) * r * 0.2, Math.max(1.2, r * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (e.slowMul < 1) {
    ctx.strokeStyle = a(IRON, 0.8);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x, y + r * 0.55, r * 0.72, 0.15, Math.PI - 0.15);
    ctx.stroke();
  }
  if (poisoned) {
    ctx.fillStyle = a(ROT, 0.75);
    for (let i = 0; i < 3; i++) {
      const a2 = t * 1.6 + i * 2.1;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a2) * r * 0.9, y - r * 1.1 - Math.sin(t * 2 + i) * r * 0.2, Math.max(1, r * 0.07), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (burning) {
    ctx.fillStyle = a(LAMP, 0.65);
    for (let i = 0; i < 3; i++) {
      const ox = (hash01(e.id * 7 + i) - 0.5) * r * 1.2;
      const h = r * (0.32 + 0.22 * hash01(e.id + i * 3));
      ctx.beginPath();
      ctx.moveTo(x + ox, y - r * 0.5 - h);
      ctx.quadraticCurveTo(x + ox + h * 0.5, y - r * 0.5, x + ox, y - r * 0.2);
      ctx.quadraticCurveTo(x + ox - h * 0.5, y - r * 0.5, x + ox, y - r * 0.5 - h);
      ctx.fill();
    }
  }

  if (e.hitFlash > 0) {
    ctx.globalAlpha = Math.min(1, e.hitFlash * 6);
    ctx.fillStyle = a(BONE, 0.8);
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.05, r * 0.82, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // telegraph: a closing rust arc plus a wedge to whatever it is about to hit.
  // Shape and motion, so it survives a colour-blind screenshot too.
  const strikeWindow = e.state === "siege" ? 0.5 : 0.42;
  if (!dying && e.attackCd > 0 && e.attackCd < strikeWindow) {
    const p = 1 - e.attackCd / strikeWindow;
    ctx.strokeStyle = a(RUST, 0.4 + 0.55 * p);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(x, y, r * (1.55 - 0.3 * p), -Math.PI * 0.92, -Math.PI * 0.92 + Math.PI * 2 * p);
    ctx.stroke();
    const tgt = targetOf(sim, e);
    if (e.state === "siege") {
      const tx = v.toX(tgt.x);
      const ty = v.toY(tgt.y);
      ctx.strokeStyle = a(RUST, 0.18 + 0.3 * p);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = a(RUST, 0.5 + 0.4 * p);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty, v.s(0.6) + p * v.s(0.5), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  if (dying) {
    ctx.globalAlpha = 1;
    return;
  }

  // hp bar: always visible, 3 px on a dark plate
  const barW = e.boss ? r * 3.2 : Math.max(16, r * 2.7);
  const barY = y - r * 1.85 - 7;
  const hpf = Math.max(0, e.hp / Math.max(1, e.maxHp));
  ctx.fillStyle = "rgba(0,0,0,0.75)";
  ctx.fillRect(x - barW / 2 - 1, barY - 1, barW + 2, 5);
  ctx.fillStyle = hpf > 0.5 ? a(ROT, 1) : hpf > 0.25 ? a(LAMP, 1) : a(RUST, 1);
  ctx.fillRect(x - barW / 2, barY, barW * hpf, 3);

  if (e.boss && barY > opts.insetTop + 54) {
    const size = Math.max(9, Math.round(v.scale * 0.52));
    ctx.font = `600 ${size}px "Iowan Old Style", Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "rgba(0,0,0,0.7)";
    ctx.fillText(e.name.toUpperCase(), x + 1, barY - 5);
    ctx.fillStyle = a(BONE, 0.95);
    ctx.fillText(e.name.toUpperCase(), x, barY - 6);
  }
}

function drawHero(
  ctx: CanvasRenderingContext2D,
  v: View,
  h: SimHero,
  t: number,
  opts: RenderOptions,
): void {
  const x = v.toX(h.x);
  const y = v.toY(h.y);
  if (h.dead) {
    ctx.fillStyle = a(BONE, 0.16);
    ctx.beginPath();
    ctx.ellipse(x, y, v.s(0.32), v.s(0.13), 0.4, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const r = v.s(0.52) * 1.28;
  const trim = h.faction === "warrior" ? RUST : h.faction === "warlock" ? IRON : ROT;

  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(x, y + r * 1.0, r * 0.82, r * 0.26, 0, 0, Math.PI * 2);
  ctx.fill();

  if (h.shield > 0) {
    const pulse = opts.reduced ? 1 : 1 + Math.sin(t * 4) * 0.05;
    ctx.strokeStyle = a(BONE, 0.55);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(x, y - r * 0.1, r * 1.6 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // legs
  ctx.strokeStyle = a(BONE, 0.28);
  ctx.lineWidth = Math.max(1.4, r * 0.16);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.18, y + r * 0.52);
  ctx.lineTo(x - r * 0.24, y + r * 1.02);
  ctx.moveTo(x + r * 0.18, y + r * 0.52);
  ctx.lineTo(x + r * 0.24, y + r * 1.02);
  ctx.stroke();

  // cloak: shoulders over a straight hem, a pale figure on a dark board
  ctx.fillStyle = "#c3b8a4";
  ctx.strokeStyle = "#17140f";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.36, y - r * 0.36);
  ctx.quadraticCurveTo(x - r * 0.62, y + r * 0.1, x - r * 0.56, y + r * 0.58);
  ctx.lineTo(x + r * 0.56, y + r * 0.58);
  ctx.quadraticCurveTo(x + r * 0.62, y + r * 0.1, x + r * 0.36, y - r * 0.36);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // faction trim along the hem — a stripe, never a costume
  ctx.strokeStyle = a(trim, 0.95);
  ctx.lineWidth = Math.max(1.6, r * 0.14);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.54, y + r * 0.5);
  ctx.lineTo(x + r * 0.54, y + r * 0.5);
  ctx.stroke();

  // hooded head
  ctx.fillStyle = "#17140f";
  ctx.strokeStyle = "#17140f";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(x, y - r * 0.62, r * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = a(BONE, 0.5);
  ctx.beginPath();
  ctx.arc(x, y - r * 0.58, r * 0.16, 0.2, Math.PI - 0.2);
  ctx.fill();

  // weapon by role
  ctx.strokeStyle = a(BONE, 0.8);
  ctx.lineWidth = Math.max(1.6, r * 0.14);
  if (h.role === "tank") {
    ctx.fillStyle = a(IRON, 1);
    ctx.strokeStyle = a(BONE, 0.7);
    ctx.beginPath();
    ctx.ellipse(x + r * 0.72, y - r * 0.02, r * 0.22, r * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + r * 0.6, y - r * 0.02);
    ctx.lineTo(x + r * 0.84, y - r * 0.02);
    ctx.stroke();
  } else if (h.role === "dps") {
    ctx.beginPath();
    ctx.moveTo(x + r * 0.58, y + r * 0.62);
    ctx.lineTo(x + r * 0.86, y - r * 0.98);
    ctx.stroke();
    ctx.strokeStyle = a(RUST, 0.9);
    ctx.lineWidth = Math.max(1.4, r * 0.1);
    ctx.beginPath();
    ctx.moveTo(x + r * 0.5, y + r * 0.16);
    ctx.lineTo(x + r * 0.76, y + r * 0.1);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(x - r * 0.66, y + r * 0.92);
    ctx.lineTo(x - r * 0.66, y - r * 0.86);
    ctx.stroke();
    ctx.fillStyle = a(BONE, 0.9);
    ctx.beginPath();
    ctx.arc(x - r * 0.66, y - r * 0.98, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
  }

  if (h.hitFlash > 0) {
    ctx.globalAlpha = Math.min(1, h.hitFlash * 5);
    ctx.fillStyle = a(BONE, 0.85);
    ctx.beginPath();
    ctx.arc(x, y - r * 0.2, r * 0.85, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  const barW = r * 2.6;
  const barY = y - r * 1.5;
  const frac = Math.max(0, h.hp / Math.max(1, h.maxHp));
  ctx.fillStyle = "rgba(0,0,0,0.75)";
  ctx.fillRect(x - barW / 2 - 1, barY - 1, barW + 2, 5);
  ctx.fillStyle = frac > 0.45 ? a(ROT, 1) : a(RUST, 1);
  ctx.fillRect(x - barW / 2, barY, barW * frac, 3);
}

interface FloatAgg {
  id: number;
  x: number;
  y: number;
  t: number;
  kind: "damage" | "heal" | "crit";
  value: number;
  count: number;
}

/**
 * Damage numbers are a system, not an effect. Words are lifted out by the
 * callout feed, so this only ever draws values; repeats on one target inside a
 * third of a second merge into one accumulating number, each number is assigned
 * to the left or the right of its target, and the board never shows more than
 * ten at once.
 */
function drawFloats(ctx: CanvasRenderingContext2D, v: View, sim: NightSim, width: number): void {
  const aggs: FloatAgg[] = [];
  for (const f of sim.floats) {
    const cat = classifyFloat(f.text, f.kind);
    if (cat === "callout" || cat === "alarm" || cat === "loot") continue;
    const m = /\d+(\.\d+)?/.exec(f.text);
    if (!m) continue;
    const value = Number(m[0]);
    if (!Number.isFinite(value) || value <= 0) continue;
    const kind: FloatAgg["kind"] = cat === "heal" ? "heal" : cat === "crit" ? "crit" : "damage";
    const twin = aggs.find(
      (a) => a.kind === kind && Math.hypot(a.x - f.x, a.y - f.y) < 0.8 && Math.abs(a.t - f.t) < 0.34,
    );
    if (twin) {
      twin.value += value;
      twin.count += 1;
      twin.t = Math.min(twin.t, f.t);
      twin.x = (twin.x + f.x) / 2;
      twin.y = (twin.y + f.y) / 2;
      continue;
    }
    aggs.push({ id: f.id, x: f.x, y: f.y, t: f.t, kind, value, count: 1 });
  }
  if (!aggs.length) return;

  let list = aggs;
  if (list.length > 10) {
    const rank = (a: FloatAgg) => (a.kind === "crit" ? 3 : a.kind === "damage" ? 2 : 1);
    list = [...list].sort((a, b) => rank(b) - rank(a) || a.t - b.t).slice(0, 10);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // labels are placed, not just sprayed: a number that would land on top of a
  // number already drawn steps up until it has a clear box of its own
  const boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const f of list) {
    const life = 1.1;
    const k = Math.min(1, f.t / life);
    const alpha = Math.max(0, 1 - k * k);
    const rise = Math.pow(k, 0.7) * 28;

    // a lane per number: damage to the right of what it hit, heals to the left
    const side = f.kind === "heal" ? -1 : 1;
    const slot = f.id % 3;
    const px = v.toX(f.x) + side * (11 + slot * 6);
    let py = v.toY(f.y) - 6 - slot * 5 - rise;

    const base = Math.max(13, Math.min(18, width * 0.038));
    const size = f.kind === "crit" ? Math.min(22, base + 4) : f.value >= 60 ? Math.min(20, base + 2) : base;
    const colour = f.kind === "heal" ? "#b7cc97" : BONE;
    const label = f.count > 1 ? `${Math.round(f.value)}×${f.count}` : String(Math.round(f.value));
    const halfW = (label.length * size * 0.56) / 2 + 2;
    const halfH = size * 0.62 + 2;
    for (let tries = 0; tries < 5; tries++) {
      const clash = boxes.some(
        (b) => px + halfW > b.x0 && px - halfW < b.x1 && py + halfH > b.y0 && py - halfH < b.y1,
      );
      if (!clash) break;
      py -= halfH * 1.9;
    }
    boxes.push({ x0: px - halfW, y0: py - halfH, x1: px + halfW, y1: py + halfH });

    if (f.kind !== "heal" && f.t < 0.14) {
      // impact ticks, sized to the hit, so a big number announces itself
      ctx.strokeStyle = a(f.kind === "crit" ? RUST : BONE, 0.75 * (1 - f.t / 0.14));
      ctx.lineWidth = 1.5;
      const len = Math.min(14, 4 + Math.sqrt(f.value));
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2 + hash01(f.id) * 2;
        ctx.beginPath();
        ctx.moveTo(px + Math.cos(ang) * 4, py + Math.sin(ang) * 4);
        ctx.lineTo(px + Math.cos(ang) * (4 + len), py + Math.sin(ang) * (4 + len));
        ctx.stroke();
      }
    }

    ctx.globalAlpha = alpha;
    ctx.font = `600 ${Math.round(size)}px "Iowan Old Style", Georgia, serif`;
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = "rgba(10, 9, 8, 0.9)";
    ctx.strokeText(label, px, py);
    ctx.fillStyle = colour;
    ctx.fillText(label, px, py);
    if (f.kind === "crit") {
      // a crit gets a second read: an underline, not just a bigger glyph
      ctx.strokeStyle = a(RUST, 0.95);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px - size * 0.45, py + size * 0.62);
      ctx.lineTo(px + size * 0.45, py + size * 0.62);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

// --------------------------------------------------------------------- chrome

function drawVignette(ctx: CanvasRenderingContext2D, width: number, height: number, frac: number): void {
  const vig = ctx.createRadialGradient(
    width / 2,
    height * 0.52,
    height * 0.18,
    width / 2,
    height * 0.5,
    height * 0.82,
  );
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, `rgba(0,0,0,${0.6 + (1 - frac) * 0.12})`);
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  // top and bottom rails so the board has an edge rather than fading out
  const top = ctx.createLinearGradient(0, 0, 0, 44);
  top.addColorStop(0, "rgba(8,7,6,0.85)");
  top.addColorStop(1, "rgba(8,7,6,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, width, 44);
  const bot = ctx.createLinearGradient(0, height - 40, 0, height);
  bot.addColorStop(0, "rgba(8,7,6,0)");
  bot.addColorStop(1, "rgba(8,7,6,0.9)");
  ctx.fillStyle = bot;
  ctx.fillRect(0, height - 40, width, 40);
}

function drawTargeting(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  t: number,
  opts: RenderOptions,
): void {
  ctx.save();
  ctx.fillStyle = a(RUST, 0.1);
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = a(LAMP, opts.reduced ? 0.6 : 0.4 + 0.25 * Math.sin(t * 6));
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  ctx.lineDashOffset = opts.reduced ? 0 : -t * 12;
  ctx.strokeRect(8, opts.insetTop + 6, width - 16, height - opts.insetTop - opts.insetBottom - 12);
  ctx.setLineDash([]);
  // a target reticle at the centre of the live area
  const cy = opts.insetTop + (height - opts.insetTop - opts.insetBottom) / 2;
  ctx.strokeStyle = a(LAMP, 0.7);
  ctx.beginPath();
  ctx.moveTo(width / 2 - 12, cy);
  ctx.lineTo(width / 2 - 4, cy);
  ctx.moveTo(width / 2 + 4, cy);
  ctx.lineTo(width / 2 + 12, cy);
  ctx.moveTo(width / 2, cy - 12);
  ctx.lineTo(width / 2, cy - 4);
  ctx.moveTo(width / 2, cy + 4);
  ctx.lineTo(width / 2, cy + 12);
  ctx.stroke();
  ctx.restore();
}

export { LANE_LENGTH };

// --------------------------------------------------------------------- briefing schematic

/**
 * Static schematic of the night's lane for the briefing screen: the path, the six
 * tower slots, where the squad will stand, the Altar at the bottom.
 */
export function drawLanePreview(canvas: HTMLCanvasElement, squadSize: number): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // schematic, not to scale: x is stretched so a tall lane still fills a wide panel
  const xs = (width * 0.78) / 11;
  const ys = (height - 22) / 32;
  const cx = width / 2;
  const toX = (x: number) => cx + x * xs;
  const toY = (y: number) => 11 + (y + 17) * ys;

  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, "rgba(16,14,12,0.85)");
  g.addColorStop(1, "rgba(16,14,12,0.25)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);

  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const lanePath = () => {
    ctx.beginPath();
    LANE.forEach((p, i) => (i === 0 ? ctx.moveTo(toX(p.x), toY(p.y)) : ctx.lineTo(toX(p.x), toY(p.y))));
  };

  lanePath();
  ctx.strokeStyle = "rgba(10,9,8,0.95)";
  ctx.lineWidth = 14;
  ctx.stroke();
  lanePath();
  ctx.strokeStyle = a(BONE, 0.12);
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 6]);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const slot of TOWER_SLOTS) {
    const px = toX(slot.x);
    const py = toY(slot.y);
    ctx.strokeStyle = a(LAMP, 0.55);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = a(LAMP, 0.8);
    ctx.beginPath();
    ctx.moveTo(px - 2.4, py);
    ctx.lineTo(px + 2.4, py);
    ctx.moveTo(px, py - 2.4);
    ctx.lineTo(px, py + 2.4);
    ctx.stroke();
  }

  // the squad, drawn as the cloaked figures they become on the board
  for (let i = 0; i < Math.min(squadSize, HERO_ANCHORS.length); i++) {
    const anchor = HERO_ANCHORS[i];
    const px = toX(anchor.x);
    const py = toY(anchor.y);
    ctx.fillStyle = a(BONE, 0.9);
    ctx.beginPath();
    ctx.arc(px, py - 1, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(px - 3.6, py + 4);
    ctx.lineTo(px + 3.6, py + 4);
    ctx.lineTo(px + 2.4, py - 0.6);
    ctx.lineTo(px - 2.4, py - 0.6);
    ctx.closePath();
    ctx.fill();
  }

  // gate
  ctx.fillStyle = a(RUST, 0.95);
  ctx.beginPath();
  ctx.arc(toX(0), toY(-16.6), 4, 0, Math.PI * 2);
  ctx.fill();

  // altar with its warmth
  const ax = toX(ALTAR.x);
  const ay = toY(ALTAR.y);
  const halo = ctx.createRadialGradient(ax, ay, 0, ax, ay, 26);
  halo.addColorStop(0, a(LAMP, 0.45));
  halo.addColorStop(1, a(LAMP, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(ax, ay, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = a(LAMP, 0.95);
  ctx.beginPath();
  ctx.arc(ax, ay, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = a(BONE, 0.55);
  ctx.font = '10px "Iowan Old Style", Georgia, serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("the gate", toX(0) + 10, toY(-16.4));
  ctx.fillText("the altar", ax + 10, ay);
}
