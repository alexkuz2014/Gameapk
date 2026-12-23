import type { CurrencyId } from "../content/types";

/**
 * The Back Room contract. One file per game, one registry entry, nothing else in
 * the app knows how a mini-game works. Keep this small: specialists only need
 * mount/destroy plus the reward callback.
 */
export interface MiniGameReward {
  currency: CurrencyId;
  amount: number;
}

export interface MiniGameResult {
  gameId: string;
  /** True only when the session ended in its win state, never when it ran out of moves. */
  won: boolean;
  stagesCleared: number;
  score: number;
  /** One legible line the Back Room prints on its summary card: how it ended. */
  summary?: string;
  /** Passed back through the normal economy (never applied directly). */
  rewards: MiniGameReward[];
}

export interface MiniGameApi {
  /** Deterministic PRNG, seeded per session by the Back Room. */
  rng: () => number;
  /** Session difficulty, 1-based; scales board size. */
  stage: number;
  /** Called exactly once when the session ends, however it ends. */
  finish(result: MiniGameResult): void;
}

export interface MiniGameInstance {
  destroy(): void;
}

export interface MiniGame {
  id: string;
  name: string;
  /** Lamp Oil paid to enter (§10). */
  oilCost: number;
  rewardCurrency: CurrencyId;
  blurb: string;
  mount(root: HTMLElement, api: MiniGameApi): MiniGameInstance;
}
