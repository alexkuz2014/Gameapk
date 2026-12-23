/**
 * Audio seam contract. Everything the game says to audio goes through `AudioBus`;
 * the implementation behind it (`WareAudioBus`) synthesizes every sound in the
 * browser, so the bundle carries no audio files at all.
 *
 * Constraints from the tech assessment (WebView): audio needs a user gesture to
 * unlock, every voice is short (all patches end well under 200 ms), nothing is
 * fetched over the network.
 */
export type SoundId =
  | "ui_tap"
  | "enemy_hit"
  | "enemy_die"
  | "rat_die"
  | "altar_hit"
  | "tower_shot"
  | "tower_up"
  | "wave_start"
  | "wave_clear"
  | "lantern"
  | "flare"
  | "antitoxin"
  | "bell"
  | "boss_roar"
  | "boss_split"
  | "boss_die"
  | "dawn_chime"
  | "night_won"
  | "night_lost"
  | "loot"
  | "resource_spend"
  | "resource_refund"
  | "minigame_win"
  | "minigame_fail";

export type SoundChannel = "impact" | "sfx" | "music";

export interface PlayOpts {
  /** Per-shot level trim, 0..1. Clamped by the bus. */
  gain?: number;
  /** Tower tier for `tower_shot`: 2 selects the level-2 patch variant. */
  tier?: 1 | 2;
}

export interface AudioBus {
  /** Must be called from a real user gesture before anything plays. Idempotent. */
  unlock(): void;
  /** Fire and forget. Unknown ids are ignored, never throw. */
  play(id: SoundId, opts?: PlayOpts): void;
  setMuted(muted: boolean): void;
  /** 0..1, persisted next to the mute flag. */
  setVolume(volume: number): void;
  readonly unlocked: boolean;
  readonly muted: boolean;
  readonly volume: number;
}

/** Does nothing, safely. The fallback when a device has no Web Audio. */
export class SilentBus implements AudioBus {
  private _unlocked = false;
  private _muted = false;
  private _volume = 0.8;
  private readonly played: SoundId[] = [];

  unlock(): void {
    this._unlocked = true;
  }

  play(id: SoundId, _opts?: PlayOpts): void {
    if (!this._unlocked || this._muted) return;
    this.played.push(id);
    if (this.played.length > 64) this.played.shift();
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
  }

  setVolume(volume: number): void {
    this._volume = Math.max(0, Math.min(1, volume));
  }

  get unlocked(): boolean {
    return this._unlocked;
  }

  get muted(): boolean {
    return this._muted;
  }

  get volume(): number {
    return this._volume;
  }

  /** Test hook: what would have played. */
  get history(): readonly SoundId[] {
    return this.played;
  }
}
