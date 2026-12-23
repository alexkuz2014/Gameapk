import { TOWERS } from "../content";
import { ALTAR, HERO_ANCHORS, LANE, LANE_LENGTH, TOWER_SLOTS, WORLD, lanePoint } from "../sim/lane";
import type { NightSim, SimEnemy, SimHero, SimTower } from "../sim/night";

export const PALETTE = {
  bone: "#E8DFCE",
  ash: "#2A2724",
  iron: "#4A5259",
  rust: "#7A3B2E",
  lamp: "#F2B764",
  rot: "#6B7F4A",
};

export interface RenderOptions {
  /** Slot highlighted by the player (tower sheet open). */
  selectedSlot: string | null;
  /** Flare is armed: the next tap casts it. */
  flareArmed: boolean;
  /** Seconds since the scene started, for flicker only. */
  clock: number;
  width: number;
  height: number;
}

interface View {
  toX: (x: number) => number;
  toY: (y: number) => number;
  s: (m: number) => number;
}

/** Screen chrome that overlays the canvas: the wave header up top, the powers below. */
const HUD_TOP = 78;
const HUD_BOTTOM = 96;

function makeView(width: number, height: number): View {
  const padX = 12;
  const w = width - padX * 2;
  const h = Math.max(80, height - HUD_TOP - HUD_BOTTOM);
  const worldW = WORLD.maxX - WORLD.minX;
  const worldH = WORLD.maxY - WORLD.minY;
  const scale = Math.max(0.5, Math.min(w / worldW, h / worldH));
  const offX = padX + (w - worldW * scale) / 2 - WORLD.minX * scale;
  const offY = HUD_TOP + (h - worldH * scale) / 2 - WORLD.minY * scale;
  return {
    toX: (x) => offX + x * scale,
    toY: (y) => offY + y * scale,
    s: (m) => m * scale,
  };
}

/** Screen space point for a world point, for hit testing in the UI layer. */
export function projectPoint(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const v = makeView(width, height);
  return { x: v.toX(x), y: v.toY(y) };
}

export function unprojectPoint(px: number, py: number, width: number, height: number): { x: number; y: number } {
  const v = makeView(width, height);
  const scale = v.s(1);
  return { x: (px - v.toX(0)) / scale, y: (py - v.toY(0)) / scale };
}

export function drawBoard(ctx: CanvasRenderingContext2D, sim: NightSim, opts: RenderOptions): void {
  const { width, height } = opts;
  if (width < 60 || height < 60) return; // layout has not settled yet
  const v = makeView(width, height);
  const t = opts.clock;

  ctx.clearRect(0, 0, width, height);
  drawGround(ctx, v, width, height);
  drawLane(ctx, v, t);
  drawAltar(ctx, v, sim, t);
  drawSlots(ctx, v, sim, opts);
  for (const tower of sim.towers) drawTower(ctx, v, tower, t);
  for (const patch of sim.patches) drawPatch(ctx, v, patch, t);
  for (const enemy of sim.enemies) drawEnemy(ctx, v, enemy, t);
  for (const hero of sim.heroes) drawHero(ctx, v, hero, t);
  for (const f of sim.floats) drawFloat(ctx, v, f, width);
  if (opts.flareArmed) drawTargeting(ctx, width, height, t);
}

function drawGround(ctx: CanvasRenderingContext2D, v: View, width: number, height: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, "#231f1c");
  g.addColorStop(0.55, "#2a2724");
  g.addColorStop(1, "#1a1816");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);

  // flagstones
  ctx.strokeStyle = "rgba(232, 223, 206, 0.045)";
  ctx.lineWidth = 1;
  for (let y = WORLD.minY; y < WORLD.maxY; y += 2.6) {
    ctx.beginPath();
    ctx.moveTo(v.toX(WORLD.minX), v.toY(y));
    ctx.lineTo(v.toX(WORLD.maxX), v.toY(y + 0.5));
    ctx.stroke();
  }
  for (let x = WORLD.minX; x < WORLD.maxX; x += 3.2) {
    ctx.beginPath();
    ctx.moveTo(v.toX(x), v.toY(WORLD.minY));
    ctx.lineTo(v.toX(x + 0.6), v.toY(WORLD.maxY));
    ctx.stroke();
  }

  // ward dressing: sconces on the walls, crates and bone piles off the lane
  const props: { x: number; y: number; kind: "sconce" | "crate" | "bones" }[] = [
    { x: -6.1, y: -14.2, kind: "sconce" },
    { x: 6.1, y: -11.4, kind: "sconce" },
    { x: -6.2, y: -5.2, kind: "crate" },
    { x: 6.0, y: -1.2, kind: "sconce" },
    { x: -6.0, y: 3.2, kind: "bones" },
    { x: 6.0, y: 6.4, kind: "crate" },
    { x: -5.6, y: 11.6, kind: "sconce" },
    { x: 5.6, y: 12.2, kind: "bones" },
  ];
  for (const p of props) {
    const px = v.toX(p.x);
    const py = v.toY(p.y);
    if (p.kind === "sconce") {
      const g = ctx.createRadialGradient(px, py, 0, px, py, v.s(0.85));
      g.addColorStop(0, "rgba(242, 183, 100, 0.22)");
      g.addColorStop(1, "rgba(242, 183, 100, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, v.s(0.85), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(242, 183, 100, 0.8)";
      ctx.beginPath();
      ctx.arc(px, py, Math.max(1.6, v.s(0.1)), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === "crate") {
      ctx.strokeStyle = "rgba(232, 223, 206, 0.16)";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(px - v.s(0.5), py - v.s(0.4), v.s(1), v.s(0.8));
      ctx.strokeRect(px - v.s(0.35), py - v.s(0.8), v.s(0.7), v.s(0.4));
    } else {
      ctx.strokeStyle = "rgba(232, 223, 206, 0.14)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(px, py, v.s(0.28), 0, Math.PI * 2);
      ctx.moveTo(px + v.s(0.5), py - v.s(0.2));
      ctx.lineTo(px + v.s(0.9), py + v.s(0.1));
      ctx.stroke();
    }
  }

  // vignette
  const vig = ctx.createRadialGradient(width / 2, height * 0.55, height * 0.15, width / 2, height * 0.5, height * 0.8);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.62)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);
}

function drawLane(ctx: CanvasRenderingContext2D, v: View, t: number): void {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const path = () => {
    ctx.beginPath();
    LANE.forEach((p, i) => (i === 0 ? ctx.moveTo(v.toX(p.x), v.toY(p.y)) : ctx.lineTo(v.toX(p.x), v.toY(p.y))));
  };

  // shoulder, then the worn track inside it: a corridor, not a line
  path();
  ctx.strokeStyle = "#17150f";
  ctx.lineWidth = v.s(2.5);
  ctx.stroke();

  path();
  ctx.strokeStyle = "#242019";
  ctx.lineWidth = v.s(1.75);
  ctx.stroke();

  path();
  ctx.strokeStyle = "rgba(122, 59, 46, 0.22)";
  ctx.lineWidth = v.s(0.05);
  ctx.stroke();

  path();
  ctx.strokeStyle = "rgba(232, 223, 206, 0.16)";
  ctx.lineWidth = v.s(0.07);
  ctx.setLineDash([v.s(0.42), v.s(0.5)]);
  ctx.lineDashOffset = -t * 11;
  ctx.stroke();
  ctx.setLineDash([]);

  // the gate the swarm comes through
  const spawn = lanePoint(0.4);
  ctx.strokeStyle = "rgba(122, 59, 46, 0.9)";
  ctx.lineWidth = v.s(0.22);
  ctx.beginPath();
  ctx.arc(v.toX(spawn.x), v.toY(spawn.y) - v.s(0.2), v.s(2.5), Math.PI * 0.08, Math.PI * 0.92);
  ctx.stroke();
}

function drawAltar(ctx: CanvasRenderingContext2D, v: View, sim: NightSim, t: number): void {
  const cx = v.toX(ALTAR.x);
  const cy = v.toY(ALTAR.y);
  const r = v.s(2.1);
  const pulse = 0.82 + 0.18 * Math.sin(t * 2.1);
  const light = ctx.createRadialGradient(cx, cy - r * 0.3, 0, cx, cy - r * 0.3, r * 1.5);
  light.addColorStop(0, `rgba(242, 183, 100, ${0.26 * pulse})`);
  light.addColorStop(0.5, "rgba(242, 183, 100, 0.06)");
  light.addColorStop(1, "rgba(242, 183, 100, 0)");
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.3, r * 1.5, 0, Math.PI * 2);
  ctx.fill();

  // altar slab
  ctx.fillStyle = "#2f2a25";
  ctx.strokeStyle = "rgba(232, 223, 206, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx + r * 0.62, cy + r * 0.5);
  ctx.lineTo(cx - r * 0.62, cy + r * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // candle flame
  const flameY = cy - r * 0.34;
  ctx.fillStyle = `rgba(242, 183, 100, ${0.9 * pulse})`;
  ctx.beginPath();
  ctx.ellipse(cx, flameY, r * 0.16, r * 0.3 * pulse, 0, 0, Math.PI * 2);
  ctx.fill();

  // altar health arc
  const frac = Math.max(0, sim.altarHp / sim.altarMaxHp);
  ctx.strokeStyle = "rgba(232, 223, 206, 0.16)";
  ctx.lineWidth = v.s(0.2);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.24, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();
  ctx.strokeStyle = frac > 0.5 ? PALETTE.rot : PALETTE.rust;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.24, Math.PI * 0.15, Math.PI * (0.15 + 0.7 * frac));
  ctx.stroke();
}

function drawSlots(ctx: CanvasRenderingContext2D, v: View, sim: NightSim, opts: RenderOptions): void {
  for (const slot of TOWER_SLOTS) {
    if (sim.towers.some((t) => t.slotId === slot.id)) continue;
    const x = v.toX(slot.x);
    const y = v.toY(slot.y);
    const selected = opts.selectedSlot === slot.id;
    const size = v.s(selected ? 0.62 : 0.42);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = selected ? PALETTE.lamp : "rgba(242, 183, 100, 0.45)";
    ctx.lineWidth = selected ? 2 : 1.2;
    ctx.fillStyle = selected ? "rgba(242, 183, 100, 0.16)" : "rgba(242, 183, 100, 0.05)";
    ctx.beginPath();
    ctx.rect(-size, -size, size * 2, size * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawTower(ctx: CanvasRenderingContext2D, v: View, tower: SimTower, t: number): void {
  const def = TOWERS[tower.defId];
  const x = v.toX(tower.x);
  const y = v.toY(tower.y);
  const scale = v.s(1);

  if (def.kind === "damage") {
    const dead = tower.flash > 0;
    ctx.strokeStyle = "#6a6259";
    ctx.lineWidth = Math.max(2, scale * 0.1);
    ctx.beginPath();
    ctx.moveTo(x, y + scale * 0.3);
    ctx.lineTo(x, y - scale * 0.85);
    ctx.stroke();
    const glow = ctx.createRadialGradient(x, y - scale * 1.0, 0, x, y - scale * 1.0, scale * (tower.level === 2 ? 0.85 : 0.6));
    glow.addColorStop(0, `rgba(242, 183, 100, ${dead ? 0.95 : 0.75})`);
    glow.addColorStop(1, "rgba(242, 183, 100, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y - scale, scale * (tower.level === 2 ? 0.85 : 0.6), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffe3b0";
    ctx.beginPath();
    ctx.arc(x, y - scale, scale * (tower.level === 2 ? 0.17 : 0.13), 0, Math.PI * 2);
    ctx.fill();
    if (tower.level === 2) {
      ctx.strokeStyle = "rgba(242, 183, 100, 0.5)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y - scale, scale * 0.34, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (def.kind === "slow") {
    ctx.strokeStyle = tower.level === 2 ? "#d8cbb4" : "#8d8578";
    ctx.lineWidth = Math.max(2, scale * 0.09);
    ctx.beginPath();
    ctx.arc(x, y, scale * 0.42, Math.PI * 0.05, Math.PI * 0.95, false);
    ctx.stroke();
    ctx.fillStyle = "rgba(242, 183, 100, 0.22)";
    ctx.beginPath();
    ctx.arc(x, y + scale * 0.36, scale * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(74, 82, 89, 0.4)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, v.s(5), 0, Math.PI * 2);
    ctx.stroke();
  } else {
    const w = scale * 1.1;
    const h = scale * 0.42;
    ctx.fillStyle = "#3b342c";
    ctx.strokeStyle = "rgba(232, 223, 206, 0.35)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.rect(x - w / 2, y - h / 2, w, h);
    ctx.fill();
    ctx.stroke();
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(x - w / 2 + (i + 1) * (w / 3), y - h / 2);
      ctx.lineTo(x - w / 2 + (i + 1) * (w / 3), y + h / 2);
      ctx.stroke();
    }
    if (tower.maxHp > 0) {
      const frac = Math.max(0, tower.hp / tower.maxHp);
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillRect(x - w / 2, y - h / 2 - 6, w, 3);
      ctx.fillStyle = frac > 0.5 ? PALETTE.rot : PALETTE.rust;
      ctx.fillRect(x - w / 2, y - h / 2 - 6, w * frac, 3);
    }
  }
}

function drawPatch(ctx: CanvasRenderingContext2D, v: View, patch: { x: number; y: number; r: number; dps: number; hostile: boolean }, t: number): void {
  const x = v.toX(patch.x);
  const y = v.toY(patch.y);
  const r = v.s(patch.r);
  const flicker = 0.85 + 0.15 * Math.sin(t * 9 + patch.x);
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  if (patch.hostile) {
    g.addColorStop(0, `rgba(107, 127, 74, ${0.4 * flicker})`);
    g.addColorStop(1, "rgba(107, 127, 74, 0)");
  } else {
    g.addColorStop(0, `rgba(242, 183, 100, ${0.5 * flicker})`);
    g.addColorStop(0.45, `rgba(122, 59, 46, ${0.35 * flicker})`);
    g.addColorStop(1, "rgba(122, 59, 46, 0)");
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawEnemy(ctx: CanvasRenderingContext2D, v: View, e: SimEnemy, t: number): void {
  const x = v.toX(e.x);
  const y = v.toY(e.y);
  // read scale, not physical scale: a 0.28 m rat still has to be legible at 360 px
  const r = v.s(e.radius) * (e.boss ? 2.2 : 2.9);
  if (e.state === "die") {
    const alpha = Math.max(0, 0.55 - e.deathT * 1.3);
    ctx.globalAlpha = alpha;
  }

  const burn = e.burnUntil > 0 && e.burnDps > 0;
  const body = e.boss ? "#241f1b" : burn ? "#4a2b22" : "#332e29";

  // tail / motion
  ctx.strokeStyle = e.behaviour === "runner" ? "rgba(122, 59, 46, 0.75)" : "rgba(232, 223, 206, 0.22)";
  ctx.lineWidth = Math.max(1.2, r * 0.2);
  ctx.beginPath();
  ctx.moveTo(x, y - r * 0.6);
  ctx.quadraticCurveTo(x + r * 1.2, y - r * 0.9, x + Math.sin(t * 6 + e.id) * r * 0.7, y - r * 1.5);
  ctx.stroke();

  // body: a rat silhouette — long body, head toward the Altar, ears, whiskers
  ctx.fillStyle = body;
  ctx.strokeStyle = e.boss ? "rgba(122, 59, 46, 0.95)" : "rgba(232, 223, 206, 0.34)";
  ctx.lineWidth = e.boss ? 2 : 1.1;
  ctx.beginPath();
  ctx.ellipse(x, y, r * 0.95, r * 0.72, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.62, r * 0.5, r * 0.44, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(x - r * 0.34, y + r * 0.44, r * 0.2, r * 0.15, -0.5, 0, Math.PI * 2);
  ctx.ellipse(x + r * 0.34, y + r * 0.44, r * 0.2, r * 0.15, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (e.boss) {
    // crown of other rats
    ctx.strokeStyle = PALETTE.rust;
    ctx.lineWidth = 2;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(x + i * r * 0.5, y - r * 0.85);
      ctx.lineTo(x + i * r * 0.72, y - r * 1.35);
      ctx.stroke();
    }
  }

  // snout eyes + whiskers
  ctx.fillStyle = burn ? "#ffb37a" : "#d9624a";
  ctx.beginPath();
  ctx.arc(x - r * 0.2, y + r * 0.68, Math.max(1.2, r * 0.11), 0, Math.PI * 2);
  ctx.arc(x + r * 0.2, y + r * 0.68, Math.max(1.2, r * 0.11), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(232, 223, 206, 0.28)";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.4, y + r * 0.95);
  ctx.lineTo(x - r * 0.85, y + r * 1.05);
  ctx.moveTo(x + r * 0.4, y + r * 0.95);
  ctx.lineTo(x + r * 0.85, y + r * 1.05);
  ctx.stroke();

  if (e.shield > 0) {
    ctx.strokeStyle = "rgba(232, 223, 206, 0.7)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.5, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (e.stunUntil > 0) {
    ctx.fillStyle = "rgba(232, 223, 206, 0.8)";
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(x + (i - 1) * r * 0.6, y - r * 1.6, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (e.hitFlash > 0) {
    ctx.globalAlpha = e.hitFlash * 3;
    ctx.fillStyle = "#fff2d8";
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.15, r * 0.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // hp bar — always visible, 3 px (design §11)
  const w = e.boss ? r * 3 : r * 2.4;
  const frac = Math.max(0, e.hp / e.maxHp);
  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.fillRect(x - w / 2, y - r * 1.9 - 5, w, 3);
  ctx.fillStyle = frac > 0.5 ? PALETTE.rot : frac > 0.22 ? PALETTE.lamp : PALETTE.rust;
  ctx.fillRect(x - w / 2, y - r * 1.9 - 5, w * frac, 3);
  ctx.globalAlpha = 1;
}

function drawHero(ctx: CanvasRenderingContext2D, v: View, h: SimHero, t: number): void {
  if (h.dead) return;
  const x = v.toX(h.x);
  const y = v.toY(h.y);
  const r = v.s(0.52) * 1.55;
  const colour = h.faction === "warrior" ? "#c98b6b" : h.faction === "warlock" ? "#9a8cb0" : "#8fae72";

  if (h.shield > 0) {
    ctx.strokeStyle = "rgba(242, 183, 100, 0.55)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.7 + Math.sin(t * 4) * 1.2, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = "#1f1c19";
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // role glyph
  ctx.fillStyle = colour;
  ctx.font = `${Math.round(r * 1.15)}px ${"serif"}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(h.role === "tank" ? "⛨" : h.role === "dps" ? "✦" : "✚", x, y + 1);

  if (h.hitFlash > 0) {
    ctx.globalAlpha = h.hitFlash * 3;
    ctx.fillStyle = "#ffe9c9";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  const w = r * 2.6;
  const frac = Math.max(0, h.hp / h.maxHp);
  ctx.fillStyle = "rgba(0,0,0,0.7)";
  ctx.fillRect(x - w / 2, y - r * 2.1, w, 3);
  ctx.fillStyle = frac > 0.45 ? PALETTE.rot : PALETTE.rust;
  ctx.fillRect(x - w / 2, y - r * 2.1, w * frac, 3);
}

function drawFloat(ctx: CanvasRenderingContext2D, v: View, f: { x: number; y: number; text: string; kind: string; t: number }, width: number): void {
  const alpha = Math.max(0, 1 - f.t / 1.1);
  const y = v.toY(f.y) - f.t * 26;
  const colour =
    f.kind === "heal" ? "#a9c98a" : f.kind === "burn" ? "#f2b764" : f.kind === "loot" ? "#f2b764" : "#f4e9d6";
  ctx.globalAlpha = alpha;
  ctx.fillStyle = colour;
  ctx.font = `${Math.max(11, Math.min(16, width * 0.033))}px "Iowan Old Style", Georgia, serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(f.text, v.toX(f.x), y);
  ctx.globalAlpha = 1;
}

function drawTargeting(ctx: CanvasRenderingContext2D, width: number, height: number, t: number): void {
  ctx.save();
  ctx.fillStyle = "rgba(122, 59, 46, 0.12)";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = `rgba(242, 183, 100, ${0.4 + 0.2 * Math.sin(t * 6)})`;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  ctx.strokeRect(10, 10, width - 20, height - 20);
  ctx.setLineDash([]);
  ctx.restore();
}

export { LANE_LENGTH };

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
  const xs = width / 11;
  const ys = (height - 14) / 32;
  const cx = width / 2;
  const toX = (x: number) => cx + x * xs;
  const toY = (y: number) => 7 + (y + 17) * ys;

  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, "rgba(20,18,15,0.7)");
  g.addColorStop(1, "rgba(20,18,15,0.2)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);

  ctx.lineJoin = "round";
  ctx.beginPath();
  LANE.forEach((p, i) => (i === 0 ? ctx.moveTo(toX(p.x), toY(p.y)) : ctx.lineTo(toX(p.x), toY(p.y))));
  ctx.strokeStyle = "rgba(18,16,14,0.95)";
  ctx.lineWidth = 13;
  ctx.stroke();
  ctx.strokeStyle = "rgba(232,223,206,0.18)";
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 6]);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const slot of TOWER_SLOTS) {
    ctx.save();
    ctx.translate(toX(slot.x), toY(slot.y));
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = "rgba(242,183,100,0.55)";
    ctx.lineWidth = 1;
    ctx.strokeRect(-4, -4, 8, 8);
    ctx.restore();
  }

  for (let i = 0; i < Math.min(squadSize, HERO_ANCHORS.length); i++) {
    const a = HERO_ANCHORS[i];
    ctx.fillStyle = "rgba(143,174,114,0.85)";
    ctx.beginPath();
    ctx.arc(toX(a.x), toY(a.y), 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "rgba(242,183,100,0.9)";
  ctx.beginPath();
  ctx.arc(toX(ALTAR.x), toY(ALTAR.y), 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(122,59,46,0.9)";
  ctx.beginPath();
  ctx.arc(toX(0), toY(-16.6), 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "rgba(232,223,206,0.45)";
  ctx.font = '10px "Iowan Old Style", Georgia, serif';
  ctx.textAlign = "left";
  ctx.fillText("the gate", toX(0.6), toY(-16.2));
  ctx.fillText("the altar", toX(0.6), toY(12.9));
}
