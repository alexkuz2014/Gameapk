import { MINIGAME_CONFIG_BY_ID } from "../content";
import type { CurrencyId } from "../content/types";
import type { MiniGameReward } from "./types";

/** Every reward bucket in `minigames.json` names a currency the save actually has. */
export function toCurrency(key: string): CurrencyId | null {
  return (ALLOWED as readonly string[]).includes(key) ? (key as CurrencyId) : null;
}

const ALLOWED: readonly CurrencyId[] = [
  "grain",
  "timber",
  "herbs",
  "silver",
  "antitoxin",
  "shards",
  "oil",
  "study",
];

/** The `params` block of one reward bucket in this game's config. */
export function rewardParams(gameId: string, key: string): Record<string, number> {
  const bucket = MINIGAME_CONFIG_BY_ID[gameId]?.reward?.[key];
  if (!bucket || typeof bucket !== "object") return {};
  return bucket.params ?? {};
}

/** The game's own `oilCost` from the data file — never typed into a game module. */
export function oilCostOf(gameId: string): number {
  return MINIGAME_CONFIG_BY_ID[gameId]?.oilCost ?? 1;
}

export function pay(gameId: string, key: string, amount: number): MiniGameReward | null {
  const currency = toCurrency(key);
  const whole = Math.max(0, Math.floor(amount));
  if (!currency || whole <= 0) return null;
  return { currency, amount: whole };
}

export function rewards(list: (MiniGameReward | null)[]): MiniGameReward[] {
  return list.filter((r): r is MiniGameReward => r !== null);
}
