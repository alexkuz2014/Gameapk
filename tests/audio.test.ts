import { describe, expect, it } from "vitest";
import { TOWERS } from "../src/content";
import { nightSetup } from "../src/meta/ward";
import { NightSim } from "../src/sim/night";
import { TUNING } from "../src/content/tuning";
import { newSave } from "../src/save/schema";
import { createAudioBus } from "../src/audio";
import { NightAudio, type NightView } from "../src/audio/director";
import { MIX, PATCHES, SOUND_IDS } from "../src/audio/patches";
import { PREFS_KEY } from "../src/audio/prefs";
import { MockAudioContext, MockStorage } from "../src/audio/testing";

const DT = 1 / TUNING.tickHz;

interface Rig {
  ctx: MockAudioContext;
  storage: MockStorage;
  bus: ReturnType<typeof createAudioBus>;
  factories: () => number;
  director: NightAudio;
}

function rig(options: { unlock?: boolean } = {}): Rig {
  const ctx = new MockAudioContext();
  const storage = new MockStorage();
  let created = 0;
  const bus = createAudioBus({
    contextFactory: () => {
      created++;
      return ctx as unknown as AudioContext;
    },
    storage,
    historySize: 4096,
  });
  const director = new NightAudio(bus, (defId) => TOWERS[defId]?.kind ?? "damage");
  if (options.unlock !== false) {
    bus.unlock();
    ctx.advance(0.5);
  }
  return { ctx, storage, bus, director, factories: () => created };
}

describe("audio bus: gesture unlock", () => {
  it("builds no context and plays nothing until a real gesture", () => {
    const { bus, ctx, factories } = rig({ unlock: false });
    bus.play("ui_tap");
    bus.play("altar_hit");
    expect(factories()).toBe(0);
    expect(ctx.nodes.length).toBe(0);
    expect(bus.unlocked).toBe(false);

    bus.unlock();
    expect(factories()).toBe(1);
    expect(bus.unlocked).toBe(true);
    expect(ctx.state).toBe("running");
  });

  it("is idempotent: a second gesture never builds a second context", () => {
    const { bus, factories } = rig();
    bus.unlock();
    bus.unlock();
    expect(factories()).toBe(1);
  });

  it("builds one master chain with the limiter in it", () => {
    const { bus, ctx } = rig();
    const compressor = ctx.nodes.find((n) => n.kind === "compressor");
    const shaper = ctx.nodes.find((n) => n.kind === "shaper");
    expect(compressor).toBeTruthy();
    expect(shaper).toBeTruthy();
    expect(bus.limiterNode?.threshold.value).toBe(MIX.limiter.threshold);
    expect(bus.limiterNode?.ratio.value).toBe(MIX.limiter.ratio);
    expect(bus.masterGainValue).toBeCloseTo(MIX.master * 0.8, 5);
  });
});

describe("audio bus: mix discipline", () => {
  it("clamps the soft clip to full scale and keeps it compressive", () => {
    const { bus } = rig();
    const curve = bus.clipCurve;
    expect(curve).toBeTruthy();
    const c = curve!;
    expect(c.length).toBeGreaterThan(64);
    for (const v of c) expect(Math.abs(v)).toBeLessThanOrEqual(1);
    expect(Math.abs(c[c.length - 1])).toBeLessThanOrEqual(1);
    const mid = c[(c.length - 1) >> 1];
    expect(Math.abs(mid)).toBeLessThan(0.05);
  });

  it("holds the per-channel voice caps when forty enemies die at once", () => {
    const { bus, ctx } = rig();
    const impact = ["enemy_hit", "enemy_die", "rat_die", "altar_hit", "tower_shot", "boss_roar", "boss_die", "boss_split"] as const;
    let peak = 0;
    for (let frame = 0; frame < 240; frame++) {
      ctx.advance(1 / 60);
      bus.beginFrame();
      for (const id of impact) bus.play(id);
      peak = Math.max(peak, ctx.live.length);
      expect(bus.voicesIn("impact")).toBeLessThanOrEqual(MIX.caps.impact);
    }
    expect(bus.voicesIn("impact")).toBeGreaterThanOrEqual(MIX.caps.impact - 2);
    expect(peak).toBeLessThanOrEqual(MIX.caps.impact * 4 + 8);
    expect(bus.stats().stolen).toBeGreaterThan(0);
  });

  it("starts at most MIX.voicesPerFrame new voices per frame", () => {
    const { bus } = rig();
    bus.beginFrame();
    bus.play("ui_tap");
    bus.play("enemy_hit");
    bus.play("enemy_die");
    bus.play("rat_die");
    bus.play("altar_hit");
    bus.play("tower_shot");
    bus.play("wave_start");
    bus.play("loot");
    expect(bus.stats().played).toBe(MIX.voicesPerFrame);
    expect(bus.stats().dropped).toBe(8 - MIX.voicesPerFrame);
  });

  it("never schedules a layer louder than the configured ceiling", () => {
    const { bus, ctx } = rig();
    for (const id of SOUND_IDS) {
      ctx.advance(1);
      bus.beginFrame();
      bus.play(id);
    }
    const peaks = ctx.gains.map((g) => g.gain.peak).filter((p) => p > 0);
    expect(peaks.length).toBeGreaterThan(0);
    for (const p of peaks) expect(p).toBeLessThanOrEqual(MIX.voiceGainCeiling + 1e-6);
  });

  it("keeps the master ceiling a phone speaker can carry", () => {
    expect(MIX.master).toBeLessThanOrEqual(0.9);
    expect(MIX.master).toBeGreaterThan(0.6);
  });
});

describe("audio bus: player settings", () => {
  it("persists mute and silences the graph while muted", () => {
    const { bus, storage, ctx } = rig();
    bus.setMuted(true);
    expect(bus.muted).toBe(true);
    expect(bus.masterGainValue).toBe(0);
    expect(JSON.parse(storage.getItem(PREFS_KEY)!).muted).toBe(true);

    const before = ctx.nodes.length;
    bus.beginFrame();
    bus.play("altar_hit");
    expect(ctx.nodes.length).toBe(before);

    const relaunch = createAudioBus({
      contextFactory: () => new MockAudioContext() as unknown as AudioContext,
      storage,
    });
    expect(relaunch.muted).toBe(true);
  });

  it("persists volume and clamps it to 0..1", () => {
    const { bus, storage } = rig();
    bus.setVolume(0.35);
    expect(bus.volume).toBeCloseTo(0.35, 5);
    expect(bus.masterGainValue).toBeCloseTo(MIX.master * 0.35, 5);
    expect(JSON.parse(storage.getItem(PREFS_KEY)!).volume).toBeCloseTo(0.35, 5);
    bus.setVolume(9);
    expect(bus.volume).toBe(1);
    bus.setVolume(-3);
    expect(bus.volume).toBe(0);
  });

  it("suspends when the tab is hidden and resumes when it is back", () => {
    const { bus, ctx } = rig();
    bus.setHidden(true);
    expect(ctx.state).toBe("suspended");
    expect(ctx.suspendCalls).toBe(1);
    const before = ctx.nodes.length;
    bus.beginFrame();
    bus.play("flare");
    expect(ctx.nodes.length).toBe(before);

    bus.setHidden(false);
    expect(ctx.state).toBe("running");
    expect(ctx.resumeCalls).toBeGreaterThanOrEqual(2);
  });

  it("follows document visibility so no audio survives backgrounding", () => {
    const handlers: Record<string, (() => void)[]> = {};
    const doc = {
      hidden: false,
      addEventListener: (name: string, fn: () => void) => {
        (handlers[name] ??= []).push(fn);
      },
      removeEventListener: () => {},
    } as unknown as Document;
    const ctx = new MockAudioContext();
    const bus = createAudioBus({ contextFactory: () => ctx as unknown as AudioContext, doc, storage: new MockStorage() });
    bus.unlock();
    expect(ctx.state).toBe("running");

    doc as unknown as { hidden: boolean };
    (doc as unknown as { hidden: boolean }).hidden = true;
    for (const fn of handlers.visibilitychange ?? []) fn();
    expect(ctx.state).toBe("suspended");

    (doc as unknown as { hidden: boolean }).hidden = false;
    for (const fn of handlers.visibilitychange ?? []) fn();
    expect(ctx.state).toBe("running");
  });
});

describe("audio patches", () => {
  it("has a patch for every sound id and nothing else", () => {
    expect(SOUND_IDS.length).toBe(24);
    for (const id of SOUND_IDS) expect(PATCHES[id], id).toBeTruthy();
    expect(Object.keys(PATCHES).sort()).toEqual([...SOUND_IDS].sort());
  });

  it("keeps every voice under 200 ms", () => {
    for (const [id, patch] of Object.entries(PATCHES)) {
      const stacks = [patch.layers, ...Object.values(patch.variants ?? {})];
      for (const layers of stacks) {
        expect(layers.length, id).toBeGreaterThan(0);
        expect(layers.length, id).toBeLessThanOrEqual(5);
        for (const layer of layers) {
          expect(layer.dur, id).toBeGreaterThan(0);
          expect((layer.at ?? 0) + layer.dur, id).toBeLessThanOrEqual(0.2);
          expect(layer.gain, id).toBeGreaterThan(0);
          expect(layer.gain, id).toBeLessThanOrEqual(MIX.voiceGainCeiling);
          if (layer.wave !== "noise" && layer.wave !== "brown") expect(layer.f, id).toBeGreaterThan(20);
        }
      }
      expect(patch.gap, id).toBeGreaterThan(0);
    }
  });

  it("gives the tower shot a second-tier variant that differs", () => {
    expect(PATCHES.tower_shot.variants?.["2"]?.length).toBeGreaterThan(PATCHES.tower_shot.layers.length);
  });
});

describe("night director", () => {
  it("hears a lantern spend and a tower upgrade as they happen", () => {
    const { bus, director, ctx } = rig();
    const sim = new NightSim(nightSetup(newSave(0)));
    director.sample(sim);
    expect(sim.placeTower("mid", "lamppost")).toBe(true);
    ctx.advance(1);
    director.sample(sim);
    expect(bus.historySnapshot()).toContain("lantern");

    expect(sim.upgradeTower(sim.towers[0].id)).toBe(true);
    ctx.advance(1);
    director.sample(sim);
    expect(bus.historySnapshot()).toContain("tower_up");
  });

  it("plays the night: wave starts, tower shots, deaths and the result", () => {
    const { bus, director, ctx } = rig();
    const sim = new NightSim(nightSetup(newSave(0)));
    sim.placeTower("mid", "lamppost");
    sim.placeTower("gate", "lamppost");

    let steps = 0;
    while (sim.phase !== "won" && sim.phase !== "lost" && steps < 420 * TUNING.tickHz) {
      sim.update(DT);
      ctx.advance(DT);
      director.sample(sim);
      steps++;
    }

    const heard = bus.historySnapshot();
    expect(sim.phase === "won" || sim.phase === "lost").toBe(true);
    for (const id of ["wave_start", "tower_shot", "enemy_hit"] as const) {
      expect(heard, id).toContain(id);
    }
    expect(heard.some((id) => id === "enemy_die" || id === "rat_die")).toBe(true);
    expect(heard.some((id) => id === "night_won" || id === "night_lost")).toBe(true);
    expect(director.outcomeSeen).not.toBe("");
    expect(bus.stats().played).toBeGreaterThan(20);
  });

  it("leaves the simulation's digest untouched", () => {
    const { director, ctx } = rig();
    const plain = new NightSim(nightSetup(newSave(7)));
    const heard = new NightSim(nightSetup(newSave(7)));
    plain.placeTower("mid", "lamppost");
    heard.placeTower("mid", "lamppost");
    plain.castFlare({ x: 0, y: 0 });
    heard.castFlare({ x: 0, y: 0 });

    for (let i = 0; i < 900; i++) {
      plain.update(DT);
      heard.update(DT);
      ctx.advance(DT);
      director.sample(heard as unknown as NightView);
    }
    expect(heard.digest()).toBe(plain.digest());
  });

  it("drops the night bed's brightness as the altar loses health", () => {
    const { bus, director, ctx } = rig();
    const sim = new NightSim(nightSetup(newSave(0)));
    director.sample(sim);
    const filter = ctx.nodes.find((n) => n.kind === "filter") as unknown as { frequency: { value: number } };
    const open = filter.frequency.value;
    expect(open).toBeCloseTo(MIX.ambience.cutoffOpen, 0);

    sim.altarHp = sim.altarMaxHp * 0.1;
    ctx.advance(1);
    director.sample(sim);
    const dark = filter.frequency.value;
    expect(dark).toBeLessThan(open * 0.5);
    expect(dark).toBeGreaterThanOrEqual(MIX.ambience.cutoffDark - 1);
    expect(bus.unlocked).toBe(true);
  });

  it("starts the dawn tone only on a cleared night", () => {
    const { director, ctx } = rig();
    const sim = new NightSim(nightSetup(newSave(0)));
    director.sample(sim);
    const gains = ctx.gains;
    const dawn = gains[gains.length - 1];
    expect(dawn.gain.value).toBe(0);
    sim.phase = "won";
    sim.outcome = "clear";
    ctx.advance(1);
    director.sample(sim);
    expect(dawn.gain.value).toBeCloseTo(MIX.ambience.dawnGain, 5);
  });

  it("allocates nothing while idling and stays far under the frame budget", () => {
    const { bus, director, ctx } = rig();
    const sim = new NightSim(nightSetup(newSave(0)));
    director.sample(sim);
    const seen = (director as unknown as { seen: Uint8Array }).seen;
    const nodesBefore = ctx.nodes.length;

    const started = performance.now();
    for (let i = 0; i < 3600; i++) {
      ctx.advance(DT);
      director.sample(sim);
    }
    const perTick = (performance.now() - started) / 3600;

    expect((director as unknown as { seen: Uint8Array }).seen).toBe(seen);
    expect(ctx.nodes.length).toBe(nodesBefore);
    expect(perTick).toBeLessThan(0.05);
    expect(bus.stats().played).toBe(0);
  });
});
