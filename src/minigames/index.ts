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

/**
 * The Back Room's session sound. It lives here rather than in the host so the mapping
 * from an outcome to a sound is one testable function: a session that ran out of moves
 * is a fail even when it banked stages on the way.
 */
export function endSound(won: boolean): "minigame_win" | "minigame_fail" {
  return won ? "minigame_win" : "minigame_fail";
}

export * from "./registry";
export type * from "./types";
