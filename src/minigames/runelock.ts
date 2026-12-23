import { MINIGAME_CONFIG_BY_ID } from "../content";
import { oilCostOf, pay, rewardParams, rewards } from "./rewards";
import type { MiniGame, MiniGameApi, MiniGameInstance, MiniGameResult } from "./types";
import { button, el, injectStyle, makeShell, meter, type Shell } from "./ui";

/**
 * RUNE LOCK — deduction (systems-inventory.md §8.5).
 *
 * A code of carved runes. Each guess reports filled pips (right rune, right ring) and
 * hollow pips (right rune, wrong ring). Ten guesses per lock; a wrong guess costs a
 * turn. Repeats are allowed, so the pipes are counted over a multiset, not per index.
 *
 * `dailySeed: true` in the data means the host seeds the session: this module only ever
 * draws from the `rng` the Back Room hands it.
 */

const RULES = MINIGAME_CONFIG_BY_ID.runelock.rules as unknown as {
  symbols: number;
  codeLength: number;
  guesses: number;
  repeatsAllowed: boolean;
  feedback: { exact: string; misplaced: string };
  hardVariant: { symbols: number; codeLength: number };
  dailySeed: boolean;
};

export const RUNE_GLYPHS = ["ᚠ", "ᚢ", "ᚦ", "ᚨ", "ᚱ", "ᚲ", "ᚷ", "ᚹ"];

export interface LockShape {
  symbols: number;
  codeLength: number;
  guesses: number;
  hard: boolean;
}

/** Locks per session, from the data's target length: a lock takes about half a minute. */
export function locksPerSession(): number {
  const target = MINIGAME_CONFIG_BY_ID.runelock.sessionTargetMs?.[1] ?? 60000;
  return Math.max(1, Math.round(target / 30000));
}

export function lockShape(stage: number, index: number): LockShape {
  const hard = stage >= 2 || index > 1;
  return {
    symbols: Math.min(
      RUNE_GLYPHS.length,
      hard ? RULES.hardVariant.symbols : RULES.symbols,
    ),
    codeLength: hard ? RULES.hardVariant.codeLength : RULES.codeLength,
    guesses: RULES.guesses,
    hard,
  };
}

/** minigames.json runelock.reward: antitoxin = 12 + 3 x guesses left. */
export function runeRewardForLock(guessesLeft: number): number {
  const p = rewardParams("runelock", "antitoxin");
  return (p.base ?? 12) + (p.perGuess ?? 3) * Math.max(0, guessesLeft);
}

/**
 * Classic bulls and cows, done over a multiset so repeated runes are counted once each.
 */
export function scoreGuess(
  code: number[],
  guess: number[],
): { exact: number; misplaced: number } {
  const matched = new Array(code.length).fill(false);
  let exact = 0;
  const rest: number[] = [];
  for (let i = 0; i < guess.length; i++) {
    if (guess[i] === code[i]) {
      exact++;
      matched[i] = true;
    } else {
      rest.push(guess[i]);
    }
  }
  let misplaced = 0;
  for (const g of rest) {
    const at = code.findIndex((c, i) => !matched[i] && c === g);
    if (at >= 0) {
      matched[at] = true;
      misplaced++;
    }
  }
  return { exact, misplaced };
}

export interface RuneTurn {
  guess: number[];
  exact: number;
  misplaced: number;
}

export type RuneEnd = "open" | "shut" | null;

export class RuneSession {
  locks: number;
  index = 1;
  shape: LockShape;
  code: number[];
  guessesLeft: number;
  turns: RuneTurn[] = [];
  solved: number[] = [];
  end: RuneEnd = null;
  revealed: number[] | null = null;
  private stage: number;
  private rng: () => number;

  constructor(stage: number, rng: () => number) {
    this.stage = Math.max(1, Math.floor(stage));
    this.rng = rng;
    this.locks = locksPerSession();
    this.shape = lockShape(this.stage, this.index);
    this.code = this.drawCode(this.shape);
    this.guessesLeft = this.shape.guesses;
  }

  private drawCode(shape: LockShape): number[] {
    const out: number[] = [];
    for (let i = 0; i < shape.codeLength; i++) {
      out.push(Math.min(shape.symbols - 1, Math.floor(this.rng() * shape.symbols)));
    }
    return out;
  }

  submit(guess: number[]): RuneTurn | null {
    if (this.end || guess.length !== this.shape.codeLength) return null;
    const { exact, misplaced } = scoreGuess(this.code, guess);
    const turn: RuneTurn = { guess: [...guess], exact, misplaced };
    this.turns.push(turn);
    this.guessesLeft--;
    if (exact === this.shape.codeLength) {
      this.solved.push(this.guessesLeft);
      if (this.index >= this.locks) {
        this.end = "open";
      } else {
        this.index++;
        this.shape = lockShape(this.stage, this.index);
        this.code = this.drawCode(this.shape);
        this.guessesLeft = this.shape.guesses;
        this.turns = [];
      }
    } else if (this.guessesLeft <= 0) {
      this.end = "shut";
      this.revealed = [...this.code];
    }
    return turn;
  }

  /** Antitoxin banked so far: only the locks actually broken. */
  get payout(): number {
    return this.solved.reduce((sum, left) => sum + runeRewardForLock(left), 0);
  }
}

const RUNE_CSS = `
.rune-pad { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; }
.rune-key { min-height:52px; font-size:22px; border-radius:10px; border:1px solid var(--hair-strong);
  background:rgba(232,223,206,.06); color:var(--bone); }
.rune-key:active { border-color:var(--lamp); }
.rune-rings { display:flex; gap:8px; justify-content:center; }
.rune-slot { flex:1; max-width:64px; min-height:46px; border-radius:10px; border:1px dashed var(--hair-strong);
  display:flex; align-items:center; justify-content:center; font-size:22px; background:rgba(0,0,0,.2); }
.rune-slot.filled { border-style:solid; border-color:var(--lamp); color:var(--lamp); }
.rune-history { flex:1; min-height:0; overflow-y:auto; display:flex; flex-direction:column; gap:4px; }
.rune-turn { display:flex; align-items:center; gap:8px; font-size:16px; padding:4px 6px;
  border-radius:8px; background:rgba(232,223,206,.04); }
.rune-turn .glyphs { letter-spacing:.14em; flex:1; }
.pip { width:9px; height:9px; border-radius:50%; display:inline-block; }
.pip.full { background:var(--lamp); }
.pip.hollow { border:1.5px solid var(--lamp); }
.pip.wrong { background:var(--rust); }
`;

class RuneView implements MiniGameInstance {
  private session: RuneSession;
  private shell: Shell;
  private host: HTMLElement;
  private api: MiniGameApi;
  private guess: number[] = [];
  private done = false;

  constructor(host: HTMLElement, api: MiniGameApi) {
    injectStyle("mg-rune-css", RUNE_CSS);
    this.host = host;
    this.api = api;
    this.session = new RuneSession(api.stage, api.rng);
    this.shell = makeShell(host, "Rune Lock");
    this.shell.setStatus(
      this.session.shape.hard
        ? "Hard lock: five rings, eight runes, repeats allowed."
        : "Tap runes into the rings, then turn the lock. Filled pip: right rune, right ring.",
    );
    this.draw();
  }

  private tapRune(symbol: number): void {
    if (this.done || this.guess.length >= this.session.shape.codeLength) return;
    this.guess.push(symbol);
    this.draw();
  }

  private turn(): void {
    const s = this.session;
    if (this.done || this.guess.length !== s.shape.codeLength) return;
    const before = s.index;
    const turn = s.submit(this.guess);
    if (!turn) return;
    this.guess = [];
    if (s.end) {
      this.finish(s.end === "open");
      return;
    }
    if (s.index !== before) {
      this.shell.setStatus(`Lock ${before} open. The next ring set turns.`, "good");
    } else {
      this.shell.setStatus(
        `${turn.exact} filled, ${turn.misplaced} hollow. ${s.guessesLeft} turn${s.guessesLeft === 1 ? "" : "s"} left.`,
        turn.exact === 0 && turn.misplaced === 0 ? "bad" : "",
      );
    }
    this.draw();
  }

  private finish(won: boolean): void {
    if (this.done) return;
    this.done = true;
    const s = this.session;
    const antitoxin = s.payout;
    const result: MiniGameResult = {
      gameId: "runelock",
      won,
      stagesCleared: s.solved.length,
      score: antitoxin,
      rewards: rewards([pay("runelock", "antitoxin", antitoxin)]),
    };
    const code = (s.revealed ?? []).map((c) => RUNE_GLYPHS[c]).join(" ");
    result.summary = won
      ? `The lock turns: ${s.solved.length} of ${s.locks} opened for ${antitoxin} antitoxin.`
      : `The lock holds. Ten turns on lock ${s.index}; the carved code was ${code}.`;
    this.shell.setStatus("Session over.");
    this.api.finish(result);
  }

  private draw(): void {
    const s = this.session;
    this.shell.meters.replaceChildren(
      meter("Lock", `${s.index}/${s.locks}`),
      meter("Turns", String(s.guessesLeft)),
      meter(s.shape.hard ? "Hard" : "Runes", String(s.shape.symbols)),
    );
    this.shell.body.replaceChildren();
    this.shell.foot.replaceChildren();

    const rings = el("div", "rune-rings");
    for (let i = 0; i < s.shape.codeLength; i++) {
      const slot = el("div", "rune-slot" + (this.guess[i] === undefined ? "" : " filled"));
      slot.textContent = this.guess[i] === undefined ? "·" : RUNE_GLYPHS[this.guess[i]];
      rings.appendChild(slot);
    }
    this.shell.body.appendChild(rings);

    const history = el("div", "rune-history");
    for (const turn of [...s.turns].reverse()) {
      const row = el("div", "rune-turn");
      row.appendChild(el("div", "glyphs", turn.guess.map((g) => RUNE_GLYPHS[g]).join(" ")));
      const pips = el("div", "row");
      pips.style.gap = "3px";
      for (let i = 0; i < turn.exact; i++) pips.appendChild(el("span", "pip full"));
      for (let i = 0; i < turn.misplaced; i++) pips.appendChild(el("span", "pip hollow"));
      if (turn.exact + turn.misplaced === 0) pips.appendChild(el("span", "pip wrong"));
      row.appendChild(pips);
      history.appendChild(row);
    }
    this.shell.body.appendChild(history);

    const pad = el("div", "rune-pad");
    for (let i = 0; i < s.shape.symbols; i++) {
      const key = button(RUNE_GLYPHS[i], "rune-key", () => this.tapRune(i));
      pad.appendChild(key);
    }
    this.shell.body.appendChild(pad);

    const back = button("Back", "btn small ghost", () => {
      this.guess.pop();
      this.draw();
    });
    back.disabled = this.guess.length === 0;
    this.shell.foot.appendChild(back);
    const turn = button(`Turn ${s.guessesLeft}`, "btn small primary", () => this.turn());
    turn.disabled = this.guess.length !== s.shape.codeLength;
    this.shell.foot.appendChild(turn);
  }

  destroy(): void {
    this.host.replaceChildren();
  }
}

export const RUNELOCK: MiniGame = {
  id: "runelock",
  name: "Rune Lock",
  oilCost: oilCostOf("runelock"),
  rewardCurrency: "antitoxin",
  blurb: "Read the pips, cut the combinations. Every wrong guess is a turn you never get back.",
  mount(root: HTMLElement, api: MiniGameApi): MiniGameInstance {
    return new RuneView(root, api);
  },
};
