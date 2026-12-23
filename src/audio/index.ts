import { TOWERS } from "../content";
import { NightAudio } from "./director";
import { WareAudioBus, type AudioEngineOptions } from "./engine";
import type { PrefStorage } from "./prefs";
import type { AudioBus } from "./types";

export * from "./types";
export { WareAudioBus } from "./engine";
export type { AudioEngineOptions } from "./engine";
export { NightAudio } from "./director";
export type { NightSink, NightView } from "./director";
export { PATCHES, MIX } from "./patches";
export { PREFS_KEY, DEFAULT_PREFS } from "./prefs";

function browserStorage(): PrefStorage | null {
  try {
    const ls = typeof window !== "undefined" ? window.localStorage : null;
    if (!ls) return null;
    const probe = "__lastward_audio_probe__";
    ls.setItem(probe, "1");
    ls.removeItem(probe);
    return ls;
  } catch {
    return null;
  }
}

function browserDocument(): Document | null {
  return typeof document !== "undefined" ? document : null;
}

/** Build a bus. Tests pass a mocked `contextFactory`; the app takes the defaults. */
export function createAudioBus(opts: AudioEngineOptions = {}): WareAudioBus {
  return new WareAudioBus({
    storage: browserStorage(),
    doc: browserDocument(),
    ...opts,
  });
}

/** The single audio bus the game talks to. */
export const audioBus: WareAudioBus = createAudioBus();

/** The interface the rest of the app is allowed to see. */
export const audio: AudioBus = audioBus;

/** Maps a night onto sound. One `sample(sim)` call per frame keeps it fed. */
export const nightAudio: NightAudio = new NightAudio(audioBus, (defId) => TOWERS[defId]?.kind ?? "damage");

const TAP_SELECTOR = "button, .btn, [data-sfx]";

function isTap(target: EventTarget | null): boolean {
  const node = target as (Element & { closest?: (sel: string) => Element | null }) | null;
  return !!node?.closest && !!node.closest(TAP_SELECTOR);
}

/**
 * Called once by the app at boot. Unlocks the context on the first real gesture
 * (a WebView will not start audio any other way) and gives every button a tap.
 */
export function unlockAudioOnFirstGesture(): void {
  if (typeof window === "undefined") return;
  const unlock = (): void => audioBus.unlock();
  window.addEventListener("pointerdown", unlock, { once: true, passive: true });
  window.addEventListener("touchend", unlock, { once: true, passive: true });
  window.addEventListener("keydown", unlock, { once: true });
  window.addEventListener(
    "pointerdown",
    (ev) => {
      if (isTap(ev.target)) audioBus.play("ui_tap");
    },
    { capture: true, passive: true },
  );
}
