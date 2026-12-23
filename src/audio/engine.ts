/**
 * The Web Audio kernel: one master chain, a limiter, fixed voice pools per
 * channel, and the two ambience beds. Everything here runs on the audio thread
 * except the scheduling calls, which are a handful per voice.
 *
 * Hot path (60 fps): `beginFrame()` and `setNightPressure()` touch preallocated
 * numbers and at most two AudioParam targets. No object is built per frame.
 */
import { MIX, PATCHES, type Layer, type Patch } from "./patches";
import { makeNoise, readPrefs, writePrefs, type AudioPrefs, type PrefStorage } from "./prefs";
import type { AudioBus, PlayOpts, SoundChannel, SoundId } from "./types";

export interface AudioEngineOptions {
  /** Injected in tests: returns a mocked AudioContext. */
  contextFactory?: () => AudioContext | null;
  storage?: PrefStorage | null;
  doc?: Document | null;
  historySize?: number;
}

const CHANNELS: SoundChannel[] = ["impact", "sfx", "music"];
const CH = { impact: 0, sfx: 1, music: 2 } as const;
const MAX_SOURCES = 8;

interface Voice {
  ch: number;
  until: number;
  gate: GainNode | null;
  sources: (AudioScheduledSourceNode | null)[];
  used: number;
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1);

function defaultContextFactory(): AudioContext | null {
  const g = globalThis as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  try {
    return Ctor ? new Ctor() : null;
  } catch {
    return null;
  }
}

/** tanh soft clip: the last thing between the limiter and the speaker. */
function softClipCurve(n = 512, drive = 1.6): Float32Array {
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  return curve;
}

export class WareAudioBus implements AudioBus {
  private readonly factory: () => AudioContext | null;
  private readonly storage: PrefStorage | null;
  private readonly prefs: AudioPrefs;
  private readonly pool: Voice[] = [];
  private readonly lastAt: Record<string, number> = {};
  private readonly ring: SoundId[];
  private ringAt = 0;
  private ringCount = 0;
  private _unlocked = false;
  private _muted = false;
  private _volume = 0.8;
  private hidden = false;
  private budget = 0;
  private lastPressure = Number.NaN;
  private dawnOn = false;
  private played = 0;
  private dropped = 0;
  private stolen = 0;
  private disposed = false;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private clip: WaveShaperNode | null = null;
  private bedFilter: BiquadFilterNode | null = null;
  private bedGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private dawnGain: GainNode | null = null;
  private noiseWhite: AudioBuffer | null = null;
  private noiseBrown: AudioBuffer | null = null;
  private readonly onVisibility = (): void => {
    const hidden = !!this.docRef?.hidden;
    this.setHidden(hidden);
  };
  private docRef: Document | null = null;

  constructor(opts: AudioEngineOptions = {}) {
    this.factory = opts.contextFactory ?? defaultContextFactory;
    this.storage = opts.storage ?? null;
    this.prefs = readPrefs(this.storage);
    this._muted = this.prefs.muted;
    this._volume = this.prefs.volume;
    this.ring = new Array<SoundId>(opts.historySize ?? 64).fill("ui_tap");
    for (let i = 0; i < 24; i++) {
      this.pool.push({ ch: 0, until: 0, gate: null, sources: new Array<AudioScheduledSourceNode | null>(MAX_SOURCES).fill(null), used: 0 });
    }
    if (opts.doc) {
      this.docRef = opts.doc;
      opts.doc.addEventListener("visibilitychange", this.onVisibility);
    }
  }

  // ------------------------------------------------------------------ status

  get unlocked(): boolean {
    return this._unlocked && !!this.ctx;
  }

  get muted(): boolean {
    return this._muted;
  }

  get volume(): number {
    return this._volume;
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  get limiterNode(): DynamicsCompressorNode | null {
    return this.limiter;
  }

  get clipCurve(): Float32Array | null {
    return this.clip?.curve ?? null;
  }

  get masterGainValue(): number {
    return this.master?.gain.value ?? 0;
  }

  get masterCeiling(): number {
    return MIX.master;
  }

  voicesIn(ch: SoundChannel): number {
    const idx = CH[ch];
    let count = 0;
    for (const v of this.pool) if (v.gate && v.until > (this.ctx?.currentTime ?? 0) && v.ch === idx) count++;
    return count;
  }

  stats(): { played: number; dropped: number; stolen: number; voices: Record<string, number> } {
    return {
      played: this.played,
      dropped: this.dropped,
      stolen: this.stolen,
      voices: { impact: this.voicesIn("impact"), sfx: this.voicesIn("sfx"), music: this.voicesIn("music") },
    };
  }

  historySnapshot(): SoundId[] {
    const out: SoundId[] = [];
    for (let i = 0; i < this.ringCount; i++) {
      out.push(this.ring[(this.ringAt - this.ringCount + i + this.ring.length) % this.ring.length]);
    }
    return out;
  }

  // ------------------------------------------------------------------ unlock

  unlock(): void {
    if (this._unlocked) {
      void this.resume();
      return;
    }
    const ctx = this.factory();
    if (!ctx) return;
    this.ctx = ctx;
    this._unlocked = true;
    this.buildGraph(ctx);
    void this.resume();
  }

  private buildGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = this.gainTarget();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = MIX.limiter.threshold;
    limiter.knee.value = MIX.limiter.knee;
    limiter.ratio.value = MIX.limiter.ratio;
    limiter.attack.value = MIX.limiter.attack;
    limiter.release.value = MIX.limiter.release;
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    clip.oversample = "2x";
    const out = ctx.createGain();
    out.gain.value = MIX.softClip;
    master.connect(limiter);
    limiter.connect(clip);
    clip.connect(out);
    out.connect(ctx.destination);
    this.master = master;
    this.limiter = limiter;
    this.clip = clip;

    const rate = ctx.sampleRate || 44100;
    this.noiseWhite = ctx.createBuffer(1, Math.floor(rate * 0.25), rate);
    this.noiseWhite.copyToChannel(makeNoise(0.25, rate, false), 0);
    this.noiseBrown = ctx.createBuffer(1, Math.floor(rate * 0.5), rate);
    this.noiseBrown.copyToChannel(makeNoise(0.5, rate, true), 0);
    this.startAmbience(ctx);
  }

  private startAmbience(ctx: AudioContext): void {
    const amb = MIX.ambience;
    const now = ctx.currentTime;
    if (this.noiseBrown) {
      const bed = ctx.createBufferSource();
      bed.buffer = this.noiseBrown;
      bed.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = amb.cutoffOpen;
      filter.Q.value = 0.7;
      const gain = ctx.createGain();
      gain.gain.value = amb.bedGain;
      bed.connect(filter);
      filter.connect(gain);
      gain.connect(this.master!);
      bed.start(now);
      this.bedFilter = filter;
      this.bedGain = gain;
    }
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = "lowpass";
    droneFilter.frequency.value = 300;
    droneFilter.Q.value = 0.8;
    const droneGain = ctx.createGain();
    droneGain.gain.value = amb.droneGain;
    droneFilter.connect(droneGain);
    droneGain.connect(this.master!);
    for (const f of [amb.droneA, amb.droneB]) {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = f;
      osc.detune.value = f === amb.droneA ? -6 : 7;
      osc.connect(droneFilter);
      osc.start(now);
    }
    this.droneGain = droneGain;

    const dawnGain = ctx.createGain();
    dawnGain.gain.value = 0;
    dawnGain.connect(this.master!);
    for (const f of [amb.dawnA, amb.dawnB]) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = f;
      osc.connect(dawnGain);
      osc.start(now);
    }
    this.dawnGain = dawnGain;
  }

  // --------------------------------------------------------------------- mix

  private gainTarget(): number {
    return MIX.master * this._volume * (this._muted ? 0 : 1);
  }

  private applyGain(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    this.master.gain.setTargetAtTime(this.gainTarget(), ctx.currentTime, 0.02);
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    this.applyGain();
    writePrefs(this.storage, { muted: this._muted, volume: this._volume });
  }

  setVolume(volume: number): void {
    this._volume = clamp01(volume);
    this.applyGain();
    writePrefs(this.storage, { muted: this._muted, volume: this._volume });
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (hidden) void this.suspend();
    else void this.resume();
  }

  private suspend(): Promise<void> | void {
    const ctx = this.ctx;
    if (ctx && ctx.state === "running") return ctx.suspend();
  }

  private resume(): Promise<void> | void {
    const ctx = this.ctx;
    if (!ctx || this.hidden) return;
    if (ctx.state === "suspended") return ctx.resume();
  }

  // ---------------------------------------------------------------- frames

  /** Called once per rendered frame by the night director. */
  beginFrame(): void {
    this.budget = MIX.voicesPerFrame;
  }

  /** Altar health as 0..1: the bed opens up when the ward is whole, darkens as it fails. */
  setNightPressure(frac: number): void {
    const f = clamp01(frac);
    if (Math.abs(f - this.lastPressure) < 0.02) return;
    this.lastPressure = f;
    const ctx = this.ctx;
    if (!ctx) return;
    const amb = MIX.ambience;
    const now = ctx.currentTime;
    this.bedFilter?.frequency.setTargetAtTime(amb.cutoffDark + (amb.cutoffOpen - amb.cutoffDark) * f, now, amb.fades);
    this.bedGain?.gain.setTargetAtTime(amb.bedGain * (0.55 + 0.45 * f), now, amb.fades);
    this.droneGain?.gain.setTargetAtTime(amb.droneGain * (0.4 + 0.6 * f), now, amb.fades);
  }

  /** The dawn relief tone: only after a cleared night. */
  setDawn(on: boolean): void {
    if (on === this.dawnOn) return;
    this.dawnOn = on;
    const ctx = this.ctx;
    if (!ctx || !this.dawnGain) return;
    this.dawnGain.gain.setTargetAtTime(on ? MIX.ambience.dawnGain : 0, ctx.currentTime, MIX.ambience.dawnFade / 3);
  }

  // ----------------------------------------------------------------- sounds

  play(id: SoundId, opts?: PlayOpts): void {
    const ctx = this.ctx;
    if (!this._unlocked || !ctx || !this.master || this._muted || this.hidden) return;
    const patch: Patch | undefined = PATCHES[id];
    if (!patch) return;
    const now = ctx.currentTime;
    const last = this.lastAt[id];
    if (last !== undefined && now - last < patch.gap) return;
    if (this.budget <= 0) {
      this.dropped++;
      return;
    }
    const layers = (opts?.tier === 2 && patch.variants?.["2"]) || patch.layers;
    const trim = clamp01(opts?.gain ?? 1);
    const voice = this.acquire(CH[patch.ch], now, this.patchLength(layers));
    if (!voice) {
      this.dropped++;
      return;
    }
    this.budget--;
    this.played++;
    this.lastAt[id] = now;
    this.ring[this.ringAt] = id;
    this.ringAt = (this.ringAt + 1) % this.ring.length;
    if (this.ringCount < this.ring.length) this.ringCount++;
    this.renderLayers(ctx, voice, layers, now, trim);
  }

  private patchLength(layers: Layer[]): number {
    let end = 0;
    for (const layer of layers) {
      const e = (layer.at ?? 0) + layer.dur;
      if (e > end) end = e;
    }
    return end;
  }

  private acquire(ch: number, now: number, dur: number): Voice | null {
    const cap = MIX.caps[CHANNELS[ch]];
    let active = 0;
    let free: Voice | null = null;
    let victim: Voice | null = null;
    let oldest: Voice | null = null;
    for (const v of this.pool) {
      if (!v.gate || v.until <= now) {
        if (!free) free = v;
        continue;
      }
      if (!oldest || v.until < oldest.until) oldest = v;
      if (v.ch !== ch) continue;
      active++;
      if (!victim || v.until < victim.until) victim = v;
    }
    const chosen = active >= cap ? victim ?? oldest : free ?? oldest;
    if (!chosen) return null;
    if (chosen.gate && chosen.until > now) this.steal(chosen, now);
    else chosen.gate = null;
    this.used(chosen, ch, now + dur + 0.02);
    return chosen;
  }

  private steal(victim: Voice, now: number): void {
    victim.gate?.gain.setTargetAtTime(0.0001, now, 0.008);
    for (let i = 0; i < victim.used; i++) {
      const src = victim.sources[i];
      try {
        src?.stop(now + 0.02);
      } catch {
        /* already stopped */
      }
      victim.sources[i] = null;
    }
    victim.used = 0;
    this.stolen++;
  }

  private used(voice: Voice, ch: number, until: number): void {
    voice.ch = ch;
    voice.until = until;
  }

  private renderLayers(ctx: AudioContext, voice: Voice, layers: Layer[], now: number, trim: number): void {
    const gate = ctx.createGain();
    gate.gain.value = this.voicesIn(CHANNELS[voice.ch]) > 3 ? 0.55 : 1;
    gate.connect(this.master!);
    voice.gate = gate;
    voice.used = 0;

    for (const layer of layers) {
      if (voice.used >= MAX_SOURCES - 1) break;
      const t0 = now + (layer.at ?? 0);
      const peak = Math.min(MIX.voiceGainCeiling, layer.gain * trim);
      if (peak <= 0) continue;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peak, t0 + Math.max(0.001, layer.atk ?? 0.002));
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + layer.dur);
      let tail: AudioNode = env;
      if (layer.lp || layer.bp) {
        const filter = ctx.createBiquadFilter();
        filter.type = layer.bp ? "bandpass" : "lowpass";
        filter.frequency.setValueAtTime(layer.bp ?? layer.lp ?? 800, t0);
        const to = layer.f2 ?? layer.lp2;
        if (to) filter.frequency.exponentialRampToValueAtTime(Math.max(40, to), t0 + layer.dur);
        if (layer.q) filter.Q.value = layer.q;
        env.connect(filter);
        tail = filter;
      }
      if (layer.pan) {
        const pan = ctx.createStereoPanner();
        pan.pan.value = Math.max(-1, Math.min(1, layer.pan));
        tail.connect(pan);
        tail = pan;
      }
      tail.connect(gate);

      const src = this.makeSource(ctx, layer, t0);
      if (!src) continue;
      if (layer.fm) {
        const mod = ctx.createOscillator();
        mod.frequency.value = layer.f * (layer.fmRatio ?? 1);
        const depth = ctx.createGain();
        depth.gain.value = layer.f * layer.fm;
        mod.connect(depth);
        depth.connect((src as OscillatorNode).frequency);
        mod.start(t0);
        mod.stop(t0 + layer.dur);
        voice.sources[voice.used++] = mod;
      }
      src.connect(env);
      src.start(t0);
      src.stop(t0 + layer.dur);
      voice.sources[voice.used++] = src;
    }
  }

  private makeSource(ctx: AudioContext, layer: Layer, t0: number): AudioScheduledSourceNode | null {
    if (layer.wave === "noise" || layer.wave === "brown") {
      const buffer = layer.wave === "brown" ? this.noiseBrown : this.noiseWhite;
      if (!buffer) return null;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      if (layer.rate) src.playbackRate.value = layer.rate;
      return src;
    }
    const osc = ctx.createOscillator();
    osc.type = layer.wave === "tri" ? "triangle" : layer.wave === "saw" ? "sawtooth" : layer.wave;
    osc.frequency.setValueAtTime(layer.f, t0);
    if (layer.f2) osc.frequency.exponentialRampToValueAtTime(Math.max(20, layer.f2), t0 + layer.dur);
    if (layer.detune) osc.detune.value = layer.detune;
    return osc;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.docRef?.removeEventListener("visibilitychange", this.onVisibility);
    this.pool.forEach((v) => {
      for (let i = 0; i < v.used; i++) {
        try {
          v.sources[i]?.stop();
        } catch {
          /* ignore */
        }
      }
      v.used = 0;
      v.gate = null;
    });
    void this.ctx?.close();
    this.ctx = null;
    this._unlocked = false;
  }
}
