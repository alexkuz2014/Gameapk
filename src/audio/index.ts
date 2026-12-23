import { SilentBus, type AudioBus } from "./types";

export * from "./types";

/**
 * The single audio bus the game talks to. Swap `SilentBus` for the real
 * implementation here and nothing else in the app changes.
 */
export const audio: AudioBus = new SilentBus();

/** Called once by the app on the first user gesture (see src/main.ts). */
export function unlockAudioOnFirstGesture(): void {
  const unlock = () => audio.unlock();
  window.addEventListener("pointerdown", unlock, { once: true });
  window.addEventListener("keydown", unlock, { once: true });
}
