import { describe, expect, it } from "vitest";
import { MINIGAME_CONFIG, MINIGAME_CONFIG_BY_ID } from "../src/content";
import {
  ALCHEMY,
  AlchemySession,
  alchemyGoal,
  alchemyReward,
  boardSizeFor,
  hexSpiral,
  popScore,
  unlockThresholds,
} from "../src/minigames/alchemy";
import {
  BOTTLESORT,
  BottleSession,
  bottleLevelFor,
  bottleReward,
  canPour,
  isSolved,
  makeBottleBoard,
  replaySolution,
  scrambleBoard,
} from "../src/minigames/bottlesort";
import { LAUNCH_GAMES, endSound, registerMiniGames, registeredIds } from "../src/minigames/index";
import { RATHUNT, RatSession, ratDamage, ratQuota, ratReward } from "../src/minigames/rathunt";
import { runeRewardForLock, RuneSession, scoreGuess, lockShape } from "../src/minigames/runelock";
import {
  STEADYHANDS,
  SteadySession,
  corridorWidthDp,
  steadyReward,
  suturePositions,
  woundPath,
} from "../src/minigames/steadyhands";
import { TRIAGE } from "../src/minigames/triage";
import { toCurrency } from "../src/minigames/rewards";
import { PATCHES } from "../src/audio/patches";
import { SilentBus } from "../src/audio/types";
import { Rng } from "../src/sim/rng";

const rngOf = (seed: number): (() => number) => {
  const rng = new Rng(seed);
  return () => rng.next();
};

describe("back room roster", () => {
  it("registers every launch door exactly once, under its data id", () => {
    registerMiniGames();
    registerMiniGames();
    const ids = registeredIds();
    for (const game of LAUNCH_GAMES) expect(ids.filter((id) => id === game.id)).toHaveLength(1);
    for (const id of ids) expect(MINIGAME_CONFIG_BY_ID[id]).toBeTruthy();
    const launch = MINIGAME_CONFIG.filter((m) => m.status === "launch").map((m) => m.id);
    for (const id of launch) expect(ids).toContain(id);
  });

  it("charges the door's oil cost from the data file, never a typed number", () => {
    for (const game of [TRIAGE, ALCHEMY, BOTTLESORT, RATHUNT, toSteady()]) {
      expect(game.oilCost).toBe(MINIGAME_CONFIG_BY_ID[game.id].oilCost);
    }
    expect(STEADYHANDS.oilCost).toBe(MINIGAME_CONFIG_BY_ID.steadyhands.oilCost);
  });

  it("sounds the end of a session, and only through the audio bus", () => {
    const bus = new SilentBus();
    bus.play(endSound(true));
    expect(bus.history, "a bus that was never unlocked stays silent").toEqual([]);
    bus.unlock();
    bus.play(endSound(true));
    bus.play(endSound(false));
    expect(bus.history).toEqual(["minigame_win", "minigame_fail"]);
    for (const id of ["minigame_win", "minigame_fail"]) expect(PATCHES[id], id).toBeTruthy();
    bus.setMuted(true);
    bus.play(endSound(true));
    expect(bus.history, "a muted bus swallows the outcome").toEqual(["minigame_win", "minigame_fail"]);
  });

  it("maps every reward bucket in the data onto a currency the save knows", () => {
    for (const cfg of MINIGAME_CONFIG.filter((m) => m.status === "launch")) {
      const keys = Object.keys(cfg.reward).filter((k) => typeof cfg.reward[k] === "object");
      for (const key of keys) expect(toCurrency(key), `${cfg.id}.${key}`).toBeTruthy();
    }
  });
});

function toSteady() {
  return STEADYHANDS;
}

describe("alchemy: hex merge", () => {
  it("builds the board sizes the data asks for", () => {
    const sizes = MINIGAME_CONFIG_BY_ID.alchemy.rules.boardSizes as number[];
    sizes.forEach((size, i) => {
      expect(boardSizeFor(i + 1)).toBe(size);
      expect(new AlchemySession(i + 1, rngOf(7)).cells).toHaveLength(size);
    });
    expect(boardSizeFor(99)).toBe(sizes[sizes.length - 1]);
    expect(hexSpiral(19)).toHaveLength(19);
    expect(new Set(hexSpiral(37).map((h) => `${h.q},${h.r}`)).size).toBe(37);
  });

  it("scales the unlock curve and the win line from the data", () => {
    const rules = MINIGAME_CONFIG_BY_ID.alchemy.rules as unknown as {
      unlockCostStart: number;
      unlockCostGrowth: number;
    };
    const stages = [1, 2, 3, 4];
    stages.forEach((stage, i) => {
      const thresholds = unlockThresholds(stage);
      expect(thresholds).toHaveLength(3 + stage);
      thresholds.forEach((t, k) => {
        expect(t).toBe(Math.round(rules.unlockCostStart * Math.pow(rules.unlockCostGrowth, k)));
      });
      expect(alchemyGoal(stage)).toBe(thresholds[thresholds.length - 1]);
      if (i > 0) expect(alchemyGoal(stage)).toBeGreaterThan(alchemyGoal(stage - 1));
    });
  });

  it("scores a pop off the stack, the threshold and the combo", () => {
    expect(popScore(10, 1)).toBe(20);
    expect(popScore(13, 1)).toBe(80);
    expect(popScore(13, 3)).toBe(240);
  });

  it("pays grain and timber straight off minigames.json", () => {
    expect(alchemyReward(1000)).toEqual({ grain: 500, timber: 300 });
    expect(alchemyReward(0)).toEqual({ grain: 0, timber: 0 });
  });

  it("fills, merges and pops on a single tap chain", () => {
    const session = new AlchemySession(1, rngOf(3));
    const target = session.cells.find((c) => !c.locked)!;
    for (const set of session.offered) if (set) set.colour = 0;
    session.offered[0] = { colour: 0, size: 4 };
    session.offered[1] = { colour: 0, size: 4 };
    session.offered[2] = { colour: 0, size: 4 };
    session.selected = 0;
    let placed = 0;
    while (!session.end && placed < 6) {
      const before = session.score;
      session.offered[session.selected] = { colour: 0, size: 4 };
      expect(session.place(target.q, target.r)).toBe(true);
      placed++;
      if (session.score > before) break;
    }
    expect(placed).toBeGreaterThan(1);
    expect(session.pops).toBeGreaterThan(0);
    expect(session.score).toBeGreaterThan(0);
  });

  it("reaches a win when the seals break, and a fail when the board seals", () => {
    const win = new AlchemySession(1, rngOf(11));
    for (let i = 0; i < 400 && !win.end; i++) {
      const set = win.offered[win.selected];
      const cell = win.cells.find((c) => set && win.canPlace(c, set.colour));
      if (!cell) break;
      win.place(cell.q, cell.r);
    }
    // Either the goal was met or the board locked: both end the session exactly once.
    expect(win.end === "open" || win.end === "sealed").toBe(true);

    const sealed = new AlchemySession(1, rngOf(11));
    for (const cell of sealed.cells) {
      if (cell.locked) continue;
      cell.colour = 0;
      cell.count = 1;
    }
    for (let i = 0; i < sealed.offered.length; i++) sealed.offered[i] = { colour: 0, size: 2 };
    expect(sealed.legalMoveExists()).toBe(true);
    for (let i = 0; i < sealed.offered.length; i++) sealed.offered[i] = { colour: 3, size: 2 };
    expect(sealed.legalMoveExists()).toBe(false);
  });

  it("pays the win line inside a sessionable number of placements", () => {
    // A greedy player (always extend the biggest stack of the offered colour) is the
    // floor of competence: if they cannot break the seals in about 40 taps, the stage
    // is a grind, not a 90-150 s game.
    for (const seed of [1, 2, 3]) {
      const rng = new Rng(seed);
      const session = new AlchemySession(1, () => rng.next());
      let placements = 0;
      while (!session.end && placements < 200) {
        const set = session.offered[session.selected]!;
        const options = session.cells.filter((c) => session.canPlace(c, set.colour));
        if (!options.length) break;
        options.sort((a, b) => b.count - a.count);
        session.place(options[0].q, options[0].r);
        placements++;
      }
      expect(session.end, `seed ${seed}`).toBe("open");
      expect(placements, `seed ${seed}`).toBeLessThan(70);
      expect(session.unlocked).toBe(session.thresholds.length);
    }
  });

  it("refuses a hex that holds another colour", () => {
    const session = new AlchemySession(1, rngOf(5));
    const cell = session.cells.find((c) => !c.locked)!;
    cell.colour = 2;
    cell.count = 4;
    session.selected = 0;
    session.offered[0] = { colour: 1, size: 3 };
    expect(session.place(cell.q, cell.r)).toBe(false);
  });
});

describe("bottle sort: liquid sort", () => {
  it("scales tubes and colours along the data curve", () => {
    const rules = MINIGAME_CONFIG_BY_ID.bottlesort.rules as unknown as {
      tubesByLevel: { from: number; to: number };
      coloursByLevel: { from: number; to: number };
    };
    const first = bottleLevelFor(1, 1);
    expect(first.tubes).toBeGreaterThanOrEqual(rules.tubesByLevel.from);
    expect(first.colours).toBe(rules.coloursByLevel.from);
    const last = bottleLevelFor(10, 10);
    expect(last.tubes).toBeLessThanOrEqual(rules.tubesByLevel.to);
    expect(last.colours).toBeLessThanOrEqual(rules.coloursByLevel.to);
    expect(last.budget).toBeGreaterThan(last.scrambleDepth);
  });

  it("scrambles by reverse pours, so the board is always solvable", () => {
    for (const seed of [1, 2, 3, 9, 41]) {
      const level = bottleLevelFor(1, 1);
      const { tubes, moves } = scrambleBoard(level, rngOf(seed));
      expect(isSolved(tubes)).toBe(false);
      expect(moves.length).toBeGreaterThan(0);
      expect(replaySolution(tubes, moves)).toBe(true);
      expect(makeBottleBoard(level, rngOf(seed))).toEqual(tubes);
    }
  });

  it("only pours onto the same colour or an empty tube, and only as far as there is room", () => {
    const board = [[0, 0, 0, 0], [1, 1], [], [0, 1]];
    expect(canPour(board, 1, 2)).toBe(true);
    expect(canPour(board, 1, 0)).toBe(false);
    expect(canPour(board, 0, 2)).toBe(true);
    expect(canPour(board, 2, 0)).toBe(false);
    const session = new BottleSession(1, rngOf(2));
    session.tubes = [[0, 0, 0], [1], [], []];
    expect(session.pour(1, 2)).toBe(true);
    expect(session.tubes[2]).toEqual([1]);
    expect(session.undo()).toBe(true);
    expect(session.tubes[2]).toEqual([]);
  });

  it("pays herbs off the data formula and ends the session on a dry budget", () => {
    expect(bottleReward(0)).toEqual({ herbs: 0, antitoxin: 0 });
    expect(bottleReward(2)).toEqual({ herbs: 6, antitoxin: 3 });
    const session = new BottleSession(1, rngOf(4));
    session.tubes = [[0], [1], [], []];
    session.poursLeft = 1;
    session.pour(0, 2);
    expect(session.end).toBe("dry");
    expect(session.levelsSolved).toBe(0);
  });

  it("solves a level and walks on to the next one", () => {
    const session = new BottleSession(1, rngOf(8));
    session.tubes = [[0, 0, 0], [0], []];
    session.poursLeft = 5;
    session.pour(1, 0);
    expect(session.level).toBe(2);
    expect(session.levelsSolved).toBe(1);
    expect(session.end).toBeNull();
  });
});

describe("rat hunt: skill shot", () => {
  it("damages by the data formula and chains with the data multiplier", () => {
    const params = (MINIGAME_CONFIG_BY_ID.rathunt.rules as unknown as {
      damage: { params: { base: number; perCombo: number } };
    }).damage.params;
    expect(ratDamage(0)).toBe(params.base);
    expect(ratDamage(4)).toBe(params.base + params.perCombo * 4);
    expect(ratQuota()).toBe(MINIGAME_CONFIG_BY_ID.rathunt.rules.flasks);
    expect(ratReward(250)).toBe(5);
    expect(ratReward(49)).toBe(0);
  });

  it("kills a rat that stands in the fire and pays for it", () => {
    const session = new RatSession(rngOf(6));
    const lane = session.laneX(1);
    expect(session.arenaWidth).toBeGreaterThan(lane);
    session.rats = [
      { id: 1, lane: 1, x: lane, y: 5, hp: 40, speed: 0, wobble: 0, alive: true },
      { id: 2, lane: 1, x: lane, y: 5.2, hp: 40, speed: 0, wobble: 0, alive: true },
    ];
    expect(session.throwFlask(lane, 5)).toBe(true);
    for (let i = 0; i < 40 && session.kills < 2; i++) session.tick(100);
    expect(session.kills).toBe(2);
    expect(session.score).toBeGreaterThan(0);
    expect(session.combo).toBeGreaterThan(0);
  });

  it("ends the round after three dead throws, and after the flasks run out", () => {
    const session = new RatSession(rngOf(6));
    session.rats = [];
    for (let i = 0; i < 3; i++) {
      session.throwFlask(0.2, 0.2);
      for (let t = 0; t < 40 && session.fires.length; t++) session.tick(100);
    }
    expect(session.misses).toBe(3);
    expect(session.end).toBe("misses");

    const dry = new RatSession(rngOf(6));
    dry.flasks = 1;
    dry.throwFlask(1.5, 1);
    for (let t = 0; t < 60 && !dry.end; t++) dry.tick(100);
    expect(dry.flasks).toBe(0);
    expect(["dry", "clock"]).toContain(dry.end);
  });
});

describe("rune lock: deduction", () => {
  it("counts pipes over a multiset when runes repeat", () => {
    expect(scoreGuess([1, 1, 2, 3], [1, 2, 2, 4])).toEqual({ exact: 2, misplaced: 0 });
    expect(scoreGuess([0, 0, 0, 0], [0, 0, 0, 0])).toEqual({ exact: 4, misplaced: 0 });
    expect(scoreGuess([0, 1, 2, 3], [3, 2, 1, 0])).toEqual({ exact: 0, misplaced: 4 });
    // Three runes of a colour in the guess, one in the code: it counts once.
    expect(scoreGuess([0, 0, 0, 1], [1, 1, 1, 1])).toEqual({ exact: 1, misplaced: 0 });
    expect(scoreGuess([1, 1, 1, 2], [1, 1, 1, 1])).toEqual({ exact: 3, misplaced: 0 });
    expect(scoreGuess([0, 1, 2, 3], [4, 4, 4, 4])).toEqual({ exact: 0, misplaced: 0 });
  });

  it("shapes locks from the data, standard first and the hard variant after", () => {
    const rules = MINIGAME_CONFIG_BY_ID.runelock.rules as unknown as {
      symbols: number;
      codeLength: number;
      guesses: number;
      hardVariant: { symbols: number; codeLength: number };
    };
    expect(lockShape(1, 1)).toMatchObject({
      symbols: rules.symbols,
      codeLength: rules.codeLength,
      guesses: rules.guesses,
      hard: false,
    });
    expect(lockShape(1, 2)).toMatchObject({
      symbols: rules.hardVariant.symbols,
      codeLength: rules.hardVariant.codeLength,
      hard: true,
    });
  });

  it("pays 12 + 3 per unused turn, for locks actually broken", () => {
    const params = (MINIGAME_CONFIG_BY_ID.runelock.reward as unknown as {
      antitoxin: { params: { base: number; perGuess: number } };
    }).antitoxin.params;
    expect(runeRewardForLock(7)).toBe(params.base + params.perGuess * 7);
    expect(runeRewardForLock(0)).toBe(params.base);
    const session = new RuneSession(1, rngOf(12));
    session.code = [0, 1, 2, 3];
    session.guessesLeft = 10;
    session.submit([0, 1, 2, 3]);
    expect(session.solved).toEqual([9]);
    expect(session.payout).toBe(runeRewardForLock(9));
  });

  it("reveals the code when the turns run out and pays nothing for the failed lock", () => {
    const session = new RuneSession(1, rngOf(13));
    session.code = [0, 1, 2, 3];
    const wrong = [5, 4, 4, 4].slice(0, session.shape.codeLength);
    for (let i = 0; i < session.shape.guesses; i++) session.submit(wrong);
    expect(session.end).toBe("shut");
    expect(session.revealed).toEqual([0, 1, 2, 3]);
    expect(session.payout).toBe(0);
  });
});

describe("steady hands: path timing", () => {
  it("narrows the corridor along the data curve and spaces the sutures", () => {
    const rules = MINIGAME_CONFIG_BY_ID.steadyhands.rules as unknown as {
      pathWidthDp: { from: number; to: number };
      sutures: number;
    };
    expect(corridorWidthDp(0)).toBe(rules.pathWidthDp.from);
    expect(corridorWidthDp(1)).toBe(rules.pathWidthDp.to);
    expect(corridorWidthDp(2)).toBe(rules.pathWidthDp.to);
    expect(suturePositions()).toHaveLength(rules.sutures);
    const path = woundPath(rngOf(1));
    expect(path[0].y).toBeGreaterThan(path[path.length - 1].y);
    expect(woundPath(rngOf(1))).toEqual(path);
    expect(woundPath(rngOf(2))).not.toEqual(path);
  });

  it("drains on the path's edge, idles slower, and closes the wound when walked", () => {
    const session = new SteadySession(rngOf(3));
    session.setViewport({ width: 360, height: 600 });
    session.steadiness = 100;
    session.update(1000);
    expect(session.steadiness).toBe(99);

    const walker = new SteadySession(rngOf(3));
    walker.setViewport({ width: 360, height: 600 });
    for (let guard = 0; guard < 4000 && !walker.end; guard++) {
      const suture = walker.nextSuture;
      const index = suture >= 0 ? walker.sampleIndexFor(walker.sutures[suture]) : walker.points.length - 1;
      const p = walker.pointAt(Math.min(index, walker.points.length - 1));
      walker.pointerMoved(p.x, p.y, true);
      walker.update(16);
    }
    expect(walker.end?.kind).toBe("closed");
    expect(walker.done.every(Boolean)).toBe(true);
    expect(walker.steadiness).toBeGreaterThan(0);
  });

  it("loses the patient when the needle stays off the wound", () => {
    const session = new SteadySession(rngOf(3));
    session.setViewport({ width: 360, height: 600 });
    for (let i = 0; i < 3000 && !session.end; i++) {
      session.pointerMoved(2, 300, true);
      session.update(16);
    }
    expect(session.end?.kind).toBe("lost");
    expect(session.end?.progress).toBe(0);
  });

  it("pays fragments only on a close, plus the data's S-rank bonus", () => {
    const reward = MINIGAME_CONFIG_BY_ID.steadyhands.reward as unknown as {
      shards: { params: { base: number } };
      relicOnSRank: number;
    };
    expect(steadyReward(false, true)).toEqual({ fragments: 0, bonus: 0 });
    expect(steadyReward(true, false).fragments).toBe(reward.shards.params.base);
    expect(steadyReward(true, true).bonus).toBe(reward.relicOnSRank);
    expect(toCurrency("shards")).toBe("shards");
    expect(toCurrency("relicFragments")).toBeNull();
  });
});
