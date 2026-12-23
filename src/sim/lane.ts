export interface Vec2 {
  x: number;
  y: number;
}

/**
 * One lane per act (§3.1): a polyline from the spawn at the top of the ward to
 * the Altar at the bottom. World units are metres; y grows downward.
 * Portrait board is 20 m wide, 34 m tall.
 */
export const WORLD = { minX: -7.2, maxX: 7.2, minY: -17.6, maxY: 14.8 } as const;

export const LANE: Vec2[] = [
  { x: 0, y: -17 },
  { x: 0, y: -12 },
  { x: -3.4, y: -8 },
  { x: 3.2, y: -3 },
  { x: -1.6, y: 2.4 },
  { x: 0, y: 6.4 },
  { x: 0, y: 11 },
];

export const ALTAR: Vec2 = { x: 0, y: 12.4 };
export const SPAWN: Vec2 = LANE[0];

export interface TowerSlot {
  id: string;
  x: number;
  y: number;
  /** Human label used by the UI. */
  label: string;
}

/** Six slots (§3.1), alternating sides of the lane. */
export const TOWER_SLOTS: TowerSlot[] = [
  { id: "north", x: -4.4, y: -10.4, label: "North bend" },
  { id: "west", x: 4.5, y: -6.4, label: "West post" },
  { id: "mid", x: -3.9, y: -0.6, label: "Mid lane" },
  { id: "east", x: 3.5, y: 3.4, label: "East post" },
  { id: "gate", x: -2.8, y: 7.2, label: "Gate" },
  { id: "altar", x: 2.8, y: 9.2, label: "Altar step" },
];

export interface HeroAnchor {
  x: number;
  y: number;
  row: "front" | "back";
}

/** Where the squad stands when ordered to hold. */
export const HERO_ANCHORS: HeroAnchor[] = [
  { x: -2.7, y: 7.9, row: "front" },
  { x: 2.7, y: 7.9, row: "front" },
  { x: 0, y: 9.5, row: "back" },
  { x: -3.4, y: 9.7, row: "back" },
  { x: 3.4, y: 9.7, row: "back" },
];

const SEGMENTS = (() => {
  const segs: { a: Vec2; b: Vec2; len: number; start: number }[] = [];
  let acc = 0;
  for (let i = 0; i < LANE.length - 1; i++) {
    const a = LANE[i];
    const b = LANE[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segs.push({ a, b, len, start: acc });
    acc += len;
  }
  return segs;
})();

export const LANE_LENGTH = SEGMENTS.reduce((sum, s) => sum + s.len, 0);

/** Point at arc length s (clamped to the lane). */
export function lanePoint(s: number): Vec2 {
  if (s <= 0) return { ...LANE[0] };
  for (const seg of SEGMENTS) {
    if (s <= seg.start + seg.len) {
      const t = (s - seg.start) / seg.len;
      return { x: seg.a.x + (seg.b.x - seg.a.x) * t, y: seg.a.y + (seg.b.y - seg.a.y) * t };
    }
  }
  return { ...LANE[LANE.length - 1] };
}

/** Remaining distance from s to the Altar. */
export function laneRemaining(s: number): number {
  return LANE_LENGTH - s + 1.4;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
