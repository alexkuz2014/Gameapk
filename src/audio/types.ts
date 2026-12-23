/**
 * Audio seam. Nothing is audible yet: this file is the contract plus a silent
 * implementation so the app can call it from day one and a specialist only has to
 * swap the implementation in `src/audio/index.ts`.
 *
 * Constraints from the tech assessment (WebView): audio needs a user gesture to
 * unlock, keep every sample under 200 ms, pre-decode at boot, fetch nothing.
 */
export type SoundId =
  | "ui_tap"
  | "enemy_hit"
  | "enemy_die"
  | "altar_hit"
  | "wave_clear"
  | "flare"
  | "bell"
  | "boss_split"
  | "night_won"
  | "night_lost"
  | "loot";

export interface AudioBus {
  /** Must be called from a real user gesture before anything plays. Idempotent. */
  unlock(): void;
  /** Fire and forget. Unknown ids are ignored, never throw. */
  play(id: SoundId, opts?: { gain?: number }): void;
  setMuted(muted: boolean): void;
  readonly unlocked: boolean;
  readonly muted: boolean;
}

/** Does nothing, safely. Replace with the real bus when audio lands. */
export class SilentBus implements AudioBus {
  private _unlocked = false;
  private _muted = false;
  private readonly played: SoundId[] = [];

  unlock(): void {
    this._unlocked = true;
  }

  play(id: SoundId, _opts?: { gain?: number }): void {
    if (!this._unlocked || this._muted) return;
    this.played.push(id);
    if (this.played.length > 64) this.played.shift();
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
  }

  get unlocked(): boolean {
    return this._unlocked;
  }

  get muted(): boolean {
    return this._muted;
  }

  /** Test hook: what would have played. */
  get history(): readonly SoundId[] {
    return this.played;
  }
}
