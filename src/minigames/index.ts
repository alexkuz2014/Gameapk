import { ALCHEMY } from "./alchemy";
import { BOTTLESORT } from "./bottlesort";
import { RATHUNT } from "./rathunt";
import { getMiniGame, listMiniGames, registerMiniGame } from "./registry";
import { RUNELOCK } from "./runelock";
import { STEADYHANDS } from "./steadyhands";
import { TRIAGE } from "./triage";
import type { MiniGame } from "./types";

/**
 * The Back Room's six launch doors, in the order the ward opens them. Registration is
 * idempotent so the app can call it on every boot and a test can import the roster
 * without touching a global.
 */
export const LAUNCH_GAMES: MiniGame[] = [
  TRIAGE,
  ALCHEMY,
  BOTTLESORT,
  RATHUNT,
  RUNELOCK,
  STEADYHANDS,
];

export function registerMiniGames(): void {
  for (const game of LAUNCH_GAMES) {
    if (!getMiniGame(game.id)) registerMiniGame(game);
  }
}

/** Ids the registry holds, for the door list and for the asset-free drift checks. */
export function registeredIds(): string[] {
  return listMiniGames().map((g) => g.id);
}

export * from "./registry";
export type * from "./types";
