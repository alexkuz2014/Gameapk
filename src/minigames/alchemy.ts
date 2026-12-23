import { MINIGAME_CONFIG_BY_ID } from "../content";
import { oilCostOf, pay, rewardParams, rewards } from "./rewards";
import type { MiniGame, MiniGameApi, MiniGameInstance, MiniGameResult } from "./types";
import { button, el, injectStyle, makeShell, meter, type Shell } from "./ui";

/**
 * ALCHEMY TABLE — hex merge (systems-inventory.md §8.2).
 *
 * Tap one of the three offered block-sets, tap a hex to let it down. Stacks of the
 * same colour on adjacent hexes merge; a stack that reaches `popThreshold` pops, and
 * the pop score is `20 x (stack - 9) x combo`. Score unlocks the sealed hexes on the
 * outer ring — the reward is board space, not a number. The board locking with no
 * legal set ends the run.
 *
 * Numbers come from `minigames.json`: boardSizes, colours, setSizes, offeredSets,
 * popThreshold, unlockCostStart, unlockCostGrowth.
 */

const RULES = MINIGAME_CONFIG_BY_ID.alchemy.rules as unknown as {
  boardSizes: number[];
  colours: number;
  setSizes: number[];
  offeredSets: number;
  popThreshold: number;
  adjacentOnly: boolean;
  unlockCostStart: number;
  unlockCostGrowth: number;
  boosters: string[];
  failOnNoLegalMove: boolean;
};

export const ALCHEMY_COLOURS = ["#6B7F4A", "#F2B764", "#7A3B2E", "#4A5259", "#9A8CB0", "#C9B79A"];
export const ALCHEMY_GLYPHS = ["☘", "✦", "☠", "▣", "◑", "○"];

export interface Hex {
  q: number;
  r: number;
}

export interface Reagent {
  colour: number;
  size: number;
}

export interface AlchemyCell extends Hex {
  locked: boolean;
  colour: number;
  count: number;
}

const NEIGHBOURS: Hex[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

function hexDistance(a: Hex): number {
  return Math.max(Math.abs(a.q), Math.abs(a.r), Math.abs(a.q + a.r));
}

function hexAngle(a: Hex): number {
  const x = Math.sqrt(3) * (a.q + a.r / 2);
  const y = 1.5 * a.r;
  return Math.atan2(y, x);
}

/** Hexes in spiral order from the centre out, so `slice(0, n)` is a tidy board. */
export function hexSpiral(n: number): Hex[] {
  const radius = 6;
  const all: Hex[] = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = -radius; r <= radius; r++) {
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= radius) all.push({ q, r });
    }
  }
  all.sort((a, b) => {
    const d = hexDistance(a) - hexDistance(b);
    if (d !== 0) return d;
    const ang = hexAngle(a) - hexAngle(b);
    if (ang !== 0) return ang;
    return a.q - b.q || a.r - b.r;
  });
  return all.slice(0, n);
}

export function boardSizeFor(stage: number): number {
  const sizes = RULES.boardSizes;
  const idx = Math.max(0, Math.min(sizes.length - 1, Math.floor(stage) - 1));
  return sizes[idx];
}

/** Sealed hexes sit on the outer ring; sealed count grows one per stage. */
export function lockedCountFor(stage: number): number {
  return Math.min(7, 3 + Math.max(1, Math.floor(stage)));
}

export function makeAlchemyBoard(stage: number): AlchemyCell[] {
  const cells: AlchemyCell[] = hexSpiral(boardSizeFor(stage)).map((h) => ({
    q: h.q,
    r: h.r,
    locked: false,
    colour: -1,
    count: 0,
  }));
  const outer = cells
    .map((c, i) => ({ c, i, d: hexDistance(c) }))
    .filter((x) => x.d === Math.max(...cells.map((c) => hexDistance(c))));
  const want = Math.min(lockedCountFor(stage), Math.max(1, outer.length - 1));
  for (let k = 0; k < want; k++) {
    const pick = outer[Math.floor((k * outer.length) / want)];
    if (pick) pick.c.locked = true;
  }
  return cells;
}

export function unlockThresholds(stage: number): number[] {
  const n = makeAlchemyBoard(stage).filter((c) => c.locked).length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    out.push(Math.round(RULES.unlockCostStart * Math.pow(RULES.unlockCostGrowth, i)));
  }
  return out;
}

/** Score needed to break the last seal — the stage's win line. */
export function alchemyGoal(stage: number): number {
  const t = unlockThresholds(stage);
  return t.length ? t[t.length - 1] : RULES.unlockCostStart;
}

export function popScore(stackSize: number, combo: number): number {
  return 20 * Math.max(1, stackSize - (RULES.popThreshold - 1)) * Math.max(1, combo);
}

/** minigames.json alchemy.reward: grain = score * 0.5, timber = score * 0.3. */
export function alchemyReward(score: number): { grain: number; timber: number } {
  const g = rewardParams("alchemy", "grain").perPoint ?? 0.5;
  const t = rewardParams("alchemy", "timber").perPoint ?? 0.3;
  return { grain: Math.floor(score * g), timber: Math.floor(score * t) };
}

export type AlchemyEnd = "open" | "sealed" | null;

export class AlchemySession {
  cells: AlchemyCell[];
  offered: (Reagent | null)[];
  selected = 0;
  score = 0;
  combo = 1;
  pops = 0;
  unlocked = 0;
  boosters: Record<string, number>;
  end: AlchemyEnd = null;
  readonly stage: number;
  readonly goal: number;
  readonly thresholds: number[];
  /** Board highlight: a stack is armed for the Move booster. */
  armed: number | null = null;
  private rng: () => number;

  constructor(stage: number, rng: () => number) {
    this.stage = Math.max(1, Math.floor(stage));
    this.rng = rng;
    this.cells = makeAlchemyBoard(this.stage);
    this.thresholds = unlockThresholds(this.stage);
    this.goal = alchemyGoal(this.stage);
    this.boosters = Object.fromEntries(
      RULES.boosters.map((b) => [b, 1] as [string, number]),
    ) as Record<string, number>;
    this.offered = [];
    for (let i = 0; i < RULES.offeredSets; i++) this.offered.push(this.draw());
  }

  private draw(): Reagent {
    const size = RULES.setSizes[Math.floor(this.rng() * RULES.setSizes.length)];
    return {
      colour: Math.floor(this.rng() * Math.min(RULES.colours, ALCHEMY_COLOURS.length)),
      size: size ?? RULES.setSizes[0],
    };
  }

  indexOf(q: number, r: number): number {
    return this.cells.findIndex((c) => c.q === q && c.r === r);
  }

  canPlace(cell: AlchemyCell, colour: number): boolean {
    if (cell.locked) return false;
    if (cell.count === 0) return true;
    return cell.colour === colour;
  }

  private neighboursOf(cell: Hex): AlchemyCell[] {
    const out: AlchemyCell[] = [];
    for (const n of NEIGHBOURS) {
      const idx = this.indexOf(cell.q + n.q, cell.r + n.r);
      if (idx >= 0) out.push(this.cells[idx]);
    }
    return out;
  }

  legalMoveExists(): boolean {
    for (const set of this.offered) {
      if (!set) continue;
      if (this.cells.some((c) => this.canPlace(c, set.colour))) return true;
    }
    return false;
  }

  place(q: number, r: number): boolean {
    const set = this.offered[this.selected];
    if (this.end || !set) return false;
    const cell = this.cells[this.indexOf(q, r)];
    if (!cell || !this.canPlace(cell, set.colour)) return false;

    if (cell.count === 0) {
      cell.colour = set.colour;
      cell.count = set.size;
    } else {
      cell.count += set.size;
    }
    // The slot refills at once: the run ends on a locked board, never on empty offers.
    this.offered[this.selected] = this.draw();
    this.settle(cell);
    this.applyUnlocks();

    if (this.score >= this.goal) {
      this.end = "open";
      return true;
    }
    if (!this.legalMoveExists()) {
      this.end = "sealed";
      return true;
    }
    return true;
  }

  /**
   * Everything of the placed colour that is still joined to the placement folds
   * into it, so a lone block can swallow a chain. Reaching `popThreshold` pops the
   * stack; consecutive popping placements raise the combo.
   */
  private settle(at: AlchemyCell): void {
    const component = this.componentOf(at);
    if (component.length > 1) {
      let total = 0;
      for (const c of component) total += c.count;
      for (const c of component) {
        if (c === at) continue;
        c.count = 0;
        c.colour = -1;
      }
      at.count = total;
    }
    if (at.count >= RULES.popThreshold) {
      this.score += popScore(at.count, this.combo);
      this.pops++;
      this.combo = Math.min(9, this.combo + 1);
      at.count = 0;
      at.colour = -1;
    } else {
      this.combo = 1;
    }
  }

  private componentOf(at: AlchemyCell): AlchemyCell[] {
    const seen = new Set<AlchemyCell>([at]);
    const out: AlchemyCell[] = [at];
    const queue: AlchemyCell[] = [at];
    while (queue.length) {
      const cell = queue.shift() as AlchemyCell;
      for (const n of this.neighboursOf(cell)) {
        if (seen.has(n) || n.count <= 0 || n.colour !== at.colour) continue;
        seen.add(n);
        out.push(n);
        queue.push(n);
      }
    }
    return out;
  }

  private applyUnlocks(): void {
    while (
      this.unlocked < this.thresholds.length &&
      this.score >= this.thresholds[this.unlocked]
    ) {
      const next = this.cells.find((c) => c.locked);
      if (!next) break;
      next.locked = false;
      this.unlocked++;
    }
  }

  /** Swap: reroll every set on the table. */
  useSwap(): boolean {
    if (this.end || (this.boosters.swap ?? 0) <= 0) return false;
    this.boosters.swap--;
    this.offered = this.offered.map(() => this.draw());
    return true;
  }

  /** Clear: empty one hex without score. */
  useClear(q: number, r: number): boolean {
    if (this.end || (this.boosters.clear ?? 0) <= 0) return false;
    const cell = this.cells[this.indexOf(q, r)];
    if (!cell || cell.locked || cell.count === 0) return false;
    this.boosters.clear--;
    cell.count = 0;
    cell.colour = -1;
    this.combo = 1;
    if (this.score >= this.goal) this.end = "open";
    return true;
  }

  /** Move: arm a stack, then drop it on an empty hex. */
  useMove(fromQ: number, fromR: number, toQ: number, toR: number): boolean {
    if (this.end || (this.boosters.move ?? 0) <= 0) return false;
    const from = this.cells[this.indexOf(fromQ, fromR)];
    const to = this.cells[this.indexOf(toQ, toR)];
    if (!from || !to || from === to || from.count === 0 || from.locked || to.locked) return false;
    if (to.count !== 0) return false;
    this.boosters.move--;
    to.colour = from.colour;
    to.count = from.count;
    from.colour = -1;
    from.count = 0;
    this.settle(to);
    this.applyUnlocks();
    if (this.score >= this.goal) this.end = "open";
    return true;
  }

  get unlockedLabel(): string {
    return `${this.unlocked}/${this.thresholds.length}`;
  }
}

const ALCHEMY_CSS = `
.alch-board { position:relative; flex:1; min-height:0; width:100%; }
.alch-hex { position:absolute; display:flex; align-items:center; justify-content:center;
  flex-direction:column; line-height:1; cursor:pointer; border:1px solid rgba(232,223,206,.18);
  clip-path: polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%);
  transition: transform .08s ease-out; }
.alch-hex:active { transform: scale(.94); }
.alch-hex .n { font-size:15px; font-weight:600; }
.alch-hex .c { font-size:9px; opacity:.75; }
.alch-locked { background: repeating-linear-gradient(45deg,#221f1c 0 4px,#262320 4px 8px); }
.alch-set { display:flex; gap:8px; }
.alch-set button { flex:1; min-height:56px; border-radius:10px; border:1px solid var(--hair-strong);
  background:rgba(232,223,206,.05); color:var(--bone); font-size:20px; display:flex;
  flex-direction:column; align-items:center; justify-content:center; gap:2px; }
.alch-set button.on { border-color:var(--lamp); box-shadow:0 0 0 1px var(--lamp) inset; }
.alch-set button.spent { opacity:.25; }
.alch-set small { font-size:10px; letter-spacing:.08em; opacity:.7; }
.alch-boost { display:flex; gap:6px; }
`;

function hexPoints(
  cells: AlchemyCell[],
  width: number,
  height: number,
): { size: number; minX: number; minY: number; spanX: number; spanY: number } {
  let maxQ = -Infinity;
  let minQ = Infinity;
  let maxY = -Infinity;
  let minY = Infinity;
  for (const c of cells) {
    const x = Math.sqrt(3) * (c.q + c.r / 2);
    const y = 1.5 * c.r;
    maxQ = Math.max(maxQ, x);
    minQ = Math.min(minQ, x);
    maxY = Math.max(maxY, y);
    minY = Math.min(minY, y);
  }
  const spanX = maxQ - minQ + Math.sqrt(3);
  const spanY = maxY - minY + 2;
  const size = Math.min(width / spanX, height / spanY);
  return { size, minX: minQ - Math.sqrt(3) / 2, minY: minY - 1, spanX, spanY };
}

class AlchemyView implements MiniGameInstance {
  private session: AlchemySession;
  private shell: Shell;
  private host: HTMLElement;
  private api: MiniGameApi;
  private done = false;
  private clearMode = false;
  private board: HTMLDivElement | null = null;

  constructor(host: HTMLElement, api: MiniGameApi) {
    injectStyle("mg-alchemy-css", ALCHEMY_CSS);
    this.host = host;
    this.api = api;
    this.session = new AlchemySession(api.stage, api.rng);
    this.shell = makeShell(host, "Alchemy Table");
    this.shell.setStatus("Pick a reagent, then tap a hex. Ten in a stack pops.");
    this.draw();
  }

  private tapHex(cell: AlchemyCell): void {
    if (this.done) return;
    const s = this.session;
    if (s.armed !== null) {
      const from = s.cells[s.armed];
      if (from && s.useMove(from.q, from.r, cell.q, cell.r)) {
        s.armed = null;
        this.shell.setStatus(`Stack moved. ${s.score} pts.`, "good");
        this.afterAction();
        return;
      }
      s.armed = null;
    }
    if (this.clearMode) {
      this.clearMode = false;
      if (s.useClear(cell.q, cell.r)) {
        this.shell.setStatus("Hex cleared.", "good");
        this.afterAction();
        return;
      }
    }
    if (cell.locked) {
      const need = s.thresholds[s.unlocked] ?? s.goal;
      this.shell.setStatus(`Sealed. ${need - s.score} points of reagent still to break it.`, "bad");
      this.draw();
      return;
    }
    const before = s.score;
    if (!s.place(cell.q, cell.r)) {
      this.shell.setStatus("That hex holds another colour. Sealed stacks cannot take blocks.", "bad");
      this.draw();
      return;
    }
    const gained = s.score - before;
    if (gained > 0) this.shell.setStatus(`Popped for ${gained}. ${this.remaining()}`, "good");
    else this.shell.setStatus(`${this.remaining()}`);
    this.afterAction();
  }

  private remaining(): string {
    const s = this.session;
    const left = s.offered.filter((o) => o !== null).length;
    return `${s.score}/${s.goal} pts · ${s.unlockedLabel} seals · ${left} sets left`;
  }

  private afterAction(): void {
    const s = this.session;
    if (s.end) {
      this.finish(s.end === "open");
      return;
    }
    this.draw();
  }

  private finish(won: boolean): void {
    if (this.done) return;
    this.done = true;
    const s = this.session;
    const money = alchemyReward(s.score);
    const result: MiniGameResult = {
      gameId: "alchemy",
      won,
      stagesCleared: won ? 1 : 0,
      score: s.score,
      summary: won
        ? `The vault is open: every seal broken on ${s.score} points, ${s.pops} stacks popped.`
        : `The table sealed: no offered set fits anywhere on ${s.score} of ${s.goal} points.`,
      rewards: rewards([pay("alchemy", "grain", money.grain), pay("alchemy", "timber", money.timber)]),
    };
    this.kill();
    this.api.finish(result);
  }

  private draw(): void {
    const s = this.session;
    this.shell.meters.replaceChildren(
      meter("Pts", `${s.score}/${s.goal}`),
      meter("Seals", s.unlockedLabel),
    );
    this.shell.body.replaceChildren();
    this.shell.foot.replaceChildren();

    const board = el("div", "alch-board");
    this.board = board;
    this.shell.body.appendChild(board);

    const sets = el("div", "alch-set");
    s.offered.forEach((set, i) => {
      const b = el("button", i === s.selected ? "on" : "");
      if (set) {
        b.style.color = ALCHEMY_COLOURS[set.colour];
        b.appendChild(el("span", "", `${ALCHEMY_GLYPHS[set.colour]} ${set.size}`));
        b.appendChild(el("small", "", `${set.size} blocks`));
        b.addEventListener("click", () => {
          this.session.selected = i;
          this.draw();
        });
      } else {
        b.disabled = true;
        b.appendChild(el("span", "", "·"));
      }
      sets.appendChild(b);
    });
    this.shell.body.appendChild(sets);

    const tools = el("div", "alch-boost");
    if (s.boosters.swap) {
      tools.appendChild(
        button(`Swap · ${s.boosters.swap}`, "btn small ghost", () => {
          if (s.useSwap()) {
            this.shell.setStatus("Three fresh sets on the table.");
            this.draw();
          }
        }),
      );
    }
    if (s.boosters.clear) {
      tools.appendChild(
        button(`${this.clearMode ? "Tap a hex" : "Clear"} · ${s.boosters.clear}`, "btn small ghost", () => {
          this.clearMode = !this.clearMode;
          s.armed = null;
          this.shell.setStatus("Tap a stack to empty its hex.");
          this.draw();
        }),
      );
    }
    if (s.boosters.move) {
      tools.appendChild(
        button(`${s.armed !== null ? "Tap a hex" : "Move"} · ${s.boosters.move}`, "btn small ghost", () => {
          const free = s.cells.findIndex((c) => c.count > 0 && !c.locked);
          this.clearMode = false;
          s.armed = s.armed === null ? (free >= 0 ? free : null) : null;
          this.shell.setStatus(s.armed === null ? "Move cancelled." : "Tap an empty hex to drop the stack.");
          this.draw();
        }),
      );
    }
    this.shell.foot.appendChild(tools);
    this.layoutBoard();
  }

  /** Hexes are positioned against the space the flex layout actually gave the board. */
  private layoutBoard(): void {
    const board = this.board;
    if (!board) return;
    const s = this.session;
    const rectW = Math.max(240, board.clientWidth || this.shell.body.clientWidth || 340);
    const rectH = Math.max(200, board.clientHeight || 320);
    const geo = hexPoints(s.cells, rectW, rectH);
    const offsetX = Math.max(0, (rectW - geo.spanX * geo.size) / 2);
    const offsetY = Math.max(0, (rectH - geo.spanY * geo.size) / 2);
    board.replaceChildren();
    for (const cell of s.cells) {
      const hex = el("div", "alch-hex" + (cell.locked ? " alch-locked" : ""));
      const px = Math.sqrt(3) * (cell.q + cell.r / 2) - geo.minX;
      const py = 1.5 * cell.r - geo.minY;
      hex.style.width = `${geo.size * Math.sqrt(3) * 0.96}px`;
      hex.style.height = `${geo.size * 2 * 0.96}px`;
      hex.style.left = `${offsetX + px * geo.size}px`;
      hex.style.top = `${offsetY + py * geo.size}px`;
      if (cell.locked) {
        hex.appendChild(el("div", "c", "sealed"));
      } else if (cell.count > 0) {
        const n = el("div", "n", String(cell.count));
        n.style.color = ALCHEMY_COLOURS[cell.colour] ?? "#E8DFCE";
        hex.appendChild(n);
        hex.appendChild(el("div", "c", ALCHEMY_GLYPHS[cell.colour] ?? ""));
        hex.style.background = "rgba(232,223,206,.07)";
      } else {
        hex.style.background = "rgba(0,0,0,.18)";
      }
      hex.addEventListener("click", () => this.tapHex(cell));
      board.appendChild(hex);
    }
  }

  /** Freezes the board under the Back Room's summary card. */
  private kill(): void {
    this.shell.setStatus("Session over.");
  }

  destroy(): void {
    this.board = null;
    this.host.replaceChildren();
  }
}

export const ALCHEMY: MiniGame = {
  id: "alchemy",
  name: "Alchemy Table",
  oilCost: oilCostOf("alchemy"),
  rewardCurrency: "grain",
  blurb: "A hex board, three reagent sets, and a sealed ring. Ten in a stack pops; score is board space.",
  mount(root: HTMLElement, api: MiniGameApi): MiniGameInstance {
    return new AlchemyView(root, api);
  },
};
