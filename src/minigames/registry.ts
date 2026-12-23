import type { MiniGame } from "./types";

const registry = new Map<string, MiniGame>();

export function registerMiniGame(game: MiniGame): void {
  if (registry.has(game.id)) throw new Error(`mini-game already registered: ${game.id}`);
  registry.set(game.id, game);
}

export function getMiniGame(id: string): MiniGame | undefined {
  return registry.get(id);
}

export function listMiniGames(): MiniGame[] {
  return [...registry.values()];
}
