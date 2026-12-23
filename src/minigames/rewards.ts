import { MINIGAME_CONFIG_BY_ID } from "../content";
import type { CurrencyId } from "../content/types";
import type { MiniGameReward } from "./types";

/**
 * `minigames.json` names its reward buckets by resource, and two of those names do
 * not exist in the save's currency list (`content/types.ts CURRENCIES`):
 *
 * - `herb` is the data's spelling of the `herbs` currency.
 * - `relicFragments` has no currency at all: relics are not in `SaveState` yet
 *   (progression seam owns that). Fragments are banked as `shards`, the game's
 *   other "horizontal growth" currency, until a relic store exists.
 */
const CURRENCY_ALIAS: Record<string, CurrencyId> = {
  herb: "herbs",
  herbs: "herbs",
  relicFragments: "shards",
};

export function toCurrency(key: string): CurrencyId | null {
  if (key in CURRENCY_ALIAS) return CURRENCY_ALIAS[key];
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
