import { describe, expect, it } from "vitest";
import {
  BUILDING_BY_ID,
  ENEMY_BY_ID,
  HERO_BY_ID,
  HERO_DATA,
  NIGHTS,
  TOWERS,
  MINIGAME_CONFIG_BY_ID,
  TRIAGE_RULES,
  nightData,
} from "../src/content";
import { TUNING } from "../src/content/tuning";
import { heroStats, levelCost, mitigation, resolveDamage, squadFactionBonus, factionCounterMul } from "../src/sim/combat";
import { planNight, forecastNight, splitMechanic } from "../src/sim/director";
import { NightSim, SIEGE_INTERVAL, leakPressure } from "../src/sim/night";
import { Rng } from "../src/sim/rng";
import { newSave, migrate, SAVE_VERSION } from "../src/save/schema";
import { createStore } from "../src/save/store";
import {
  altarMaxHp,
  applyNightResult,
  buildingCostFor,
  build,
  heroLevelCap,
  income,
  levelHero,
  nightLoot,
  nightSetup,
  squadFor,
  startLanterns,
  towerDamageBonus,
} from "../src/meta/ward";
import { makeTriageBoard, triageReward, TRIAGE } from "../src/minigames/triage";

const DT = 1 / TUNING.tickHz;

function runToEnd(sim: NightSim, maxSeconds = 420, onTick?: (s: NightSim) => void): NightSim {
  let steps = 0;
  while (sim.phase !== "won" && sim.phase !== "lost" && steps < maxSeconds * TUNING.tickHz) {
    sim.update(DT);
    onTick?.(sim);
    steps++;
  }
  return sim;
}

describe("content data package", () => {
  it("loads all 30 nights with five waves each", () => {
    expect(NIGHTS).toHaveLength(30);
    for (const night of NIGHTS) {
      expect(night.waves).toHaveLength(5);
      expect(night.requiredDps).toBeGreaterThan(0);
      const agentSum = night.waves.reduce((n, w) => n + w.agentCount, 0);
      expect(agentSum).toBeGreaterThan(0);
    }
  });

  it("has boss nights on 5/10/15/20/25/30", () => {
    const bossNights = NIGHTS.filter((n) => n.isBossNight).map((n) => n.id);
    expect(bossNights).toEqual([5, 10, 15, 20, 25, 30]);
    expect(nightData(5).bossId).toBe("rat_king");
    expect(splitMechanic("rat_king")).toEqual({ splitAt: 0.5, count: 3 });
  });
});

describe("combat math", () => {
  it("matches the design's mitigation reference point (ATK 44 vs DEF 60 at L10)", () => {
    const mit = mitigation(60, 10);
    expect(mit).toBeCloseTo(0.13, 3);
    const rng = new Rng(1);
    const dmg = resolveDamage(
      { atk: 44, level: 10, faction: "warrior" },
      { def: 60, faction: "beast" },
      rng,
      { roll: 1 },
    );
    expect(dmg).toBeCloseTo(38.28, 1);
  });

  it("caps mitigation at 75%", () => {
    expect(mitigation(100000, 1)).toBe(0.75);
  });

  it("applies the hero faction triangle ±20% and nothing against beasts", () => {
    expect(factionCounterMul("warrior", "warlock")).toBe(1.2);
    expect(factionCounterMul("warlock", "warrior")).toBe(0.8);
    expect(factionCounterMul("ranger", "beast")).toBe(1);
  });

  it("computes the squad faction bonus for small squads", () => {
    expect(squadFactionBonus([])).toBe(0);
    expect(squadFactionBonus(["ranger"])).toBe(0.05);
    expect(squadFactionBonus(["ranger", "ranger"])).toBe(0.2);
    expect(squadFactionBonus(["ranger", "ranger", "warrior"])).toBe(0.05);
    expect(squadFactionBonus(["ranger", "warrior", "warlock"])).toBe(0);
  });

  it("grows hero stats exponentially from the data package", () => {
    const agnes = HERO_BY_ID.agnes;
    const l1 = heroStats(agnes, 1, 1, 0);
    const l10 = heroStats(agnes, 10, 1, 0);
    expect(l1.hp).toBe(agnes.hp);
    expect(l10.hp).toBe(Math.round(agnes.hp * Math.pow(1.083, 9)));
    const starred = heroStats(agnes, 10, 5, 0.2);
    expect(starred.hp).toBeCloseTo(Math.round(agnes.hp * Math.pow(1.083, 9) * 1.24 * 1.2), -1);
    expect(levelCost(1)).toBe(40);
    expect(levelCost(10)).toBe(Math.round(40 * Math.pow(1.09, 9)));
  });
});

describe("wave director", () => {
  it("is deterministic for a night seed", () => {
    const a = planNight(5, 1234);
    const b = planNight(5, 1234);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = planNight(5, 4321);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(c));
  });

  it("spawns exactly the agents the data lists, boss included", () => {
    const night = nightData(5);
    const plan = planNight(5, 99);
    const planned = plan.reduce((n, w) => n + w.spawns.length, 0);
    const expected = night.waves.reduce((n, w) => n + w.agentCount, 0);
    expect(planned).toBe(expected);
    const bosses = plan.flatMap((w) => w.spawns).filter((s) => s.boss);
    expect(bosses).toHaveLength(1);
    expect(bosses[0].enemy).toBe("rat_king");
  });

  it("forecasts straight from the data thresholds", () => {
    const f = forecastNight(5);
    expect(f.requiredDps).toBe(nightData(5).requiredDps);
    expect(f.bossName).toBe("The Rat King");
    expect(f.enemyCount).toBeGreaterThan(20);
  });
});

describe("night simulation", () => {
  it("is bit-identical across two scripted runs", () => {
    const run = () => {
      const save = newSave(0, 777);
      const sim = new NightSim(nightSetup(save));
      const digests: string[] = [];
      let step = 0;
      while (sim.phase !== "won" && sim.phase !== "lost" && step < 60 * 400) {
        if (step === 30) sim.placeTower("gate", "lamppost");
        if (step === 60) sim.placeTower("altar", "lamppost");
        if (step === 60 * 20) sim.castFlare({ x: 0, y: 2 });
        if (step === 60 * 60) sim.setOrder("push");
        if (step === 60 * 90) sim.castAntitoxin();
        if (step === 60 * 120) sim.placeTower("altar", "bell");
        sim.update(DT);
        if (step % 600 === 0) digests.push(sim.digest());
        step++;
      }
      digests.push(sim.digest());
      return { digests, result: sim.result() };
    };
    const a = run();
    const b = run();
    expect(a.digests).toEqual(b.digests);
    expect(a.result).toEqual(b.result);
    expect(a.result.outcome).not.toBe("rout");
  }, 30000);

  it("clears night 1 with the two lamps the starting lanterns buy", () => {
    const save = newSave(0, 2026);
    const sim = new NightSim(nightSetup(save));
    sim.placeTower("gate", "lamppost");
    sim.placeTower("altar", "lamppost");
    runToEnd(sim);
    const res = sim.result();
    expect(res.wavesTotal).toBe(5);
    expect(res.outcome).toBe("clear");
    expect(res.kills).toBeGreaterThanOrEqual(40);
  }, 30000);

  it("routs an undefended squad", () => {
    const save = newSave(0, 2026);
    save.night = 8;
    const sim = new NightSim(nightSetup(save));
    runToEnd(sim);
    expect(["rout", "held"]).toContain(sim.result().outcome);
  }, 30000);

  it("never spends lanterns it does not have", () => {
    const save = newSave(0, 5);
    const sim = new NightSim(nightSetup(save));
    const start = sim.lanterns;
    expect(sim.lanterns).toBe(startLanterns(save));
    expect(sim.placeTower("gate", "lamppost")).toBe(true);
    expect(sim.lanterns).toBe(start - TOWERS.lamppost.cost);
    // Two lamps at the most expensive slot drain the purse before the third.
    sim.placeTower("altar", "lamppost");
    sim.lanterns = 0;
    expect(sim.placeTower("east", "lamppost")).toBe(false);
    expect(sim.upgradeTower(sim.towers[0].id)).toBe(false);
  });
});

describe("leak pressure", () => {
  const zeroDpsSetup = (night: number) => {
    const save = newSave(0, 2026);
    save.night = night;
    const setup = nightSetup(save);
    return { ...setup, squad: setup.squad.map((h) => ({ ...h, atk: 0 })) };
  };

  it("reads the wave table the night actually runs", () => {
    const save = newSave(0, 2026);
    const pressure = leakPressure(nightSetup(save));
    const data = nightData(1);
    const atks = data.waves.map((w) => w.units.reduce((sum, u) => sum + u.atkEach * u.count, 0));
    const worstAtk = Math.max(...atks);
    const worst = data.waves[atks.indexOf(worstAtk)];
    expect(pressure.worstWaveAtk).toBe(Math.round(worstAtk));
    expect(pressure.worstWave).toBe(atks.indexOf(worstAtk));
    expect(pressure.worstWaveNumber).toBe(pressure.worstWave + 1);
    // The wave a player is told about is a wave the night has, with the bodies it says.
    expect(pressure.worstWaveNumber).toBeLessThanOrEqual(data.waves.length);
    expect(pressure.worstWaveEnemies).toBe(worst.units.reduce((sum, u) => sum + u.count, 0));
    expect(pressure.altarMaxHp).toBe(altarMaxHp(save));
  });

  it("costs a leak at the sim's own siege cadence and kill speed", () => {
    const save = newSave(0, 2026);
    const setup = nightSetup(save);
    const pressure = leakPressure(setup);
    const dps = setup.squad.reduce((sum, h) => sum + (h.atk * h.skillMul) / h.interval, 0);
    const wave = nightData(1).waves[pressure.worstWave];
    const atk = wave.units.reduce((sum, u) => sum + u.atkEach * u.count, 0);
    const count = wave.units.reduce((sum, u) => sum + u.count, 0);
    const expectedPerLeak = wave.units.reduce((sum, u) => sum + (u.atkEach / SIEGE_INTERVAL) * (u.hpEach / dps) * u.count, 0) / count;
    expect(pressure.damagePerLeak).toBe(Math.round(expectedPerLeak));
    expect(pressure.leaksAbsorbed).toBe(Math.floor(pressure.altarMaxHp / expectedPerLeak));
  });

  it("grades an altar by how many leaks it survives", () => {
    const save = newSave(0, 2026);
    const setup = nightSetup(save);
    const small = leakPressure({ ...setup, altarMaxHp: 1 });
    const big = leakPressure({ ...setup, altarMaxHp: 10_000_000 });
    expect(small.verdict).toBe("fatal");
    expect(small.leaksAbsorbed).toBe(0);
    expect(big.verdict).toBe("roomy");
    expect(big.leaksAbsorbed).toBeGreaterThanOrEqual(big.worstWaveEnemies);
  });

  it("agrees with the sim when the squad cannot kill a leak", () => {
    const setup = zeroDpsSetup(1);
    const pressure = leakPressure(setup);
    expect(pressure.verdict).toBe("fatal");
    expect(pressure.leaksAbsorbed).toBe(0);
    const sim = new NightSim(setup as never);
    runToEnd(sim);
    expect(sim.result().outcome).toBe("held");
  }, 30000);
});

describe("dawn meta", () => {
  it("only lets one build happen per dawn at ward level 1", () => {
    const save = newSave(0, 11);
    save.resources.grain = 5000;
    save.resources.timber = 5000;
    expect(income(save).grain).toBe(62); // Granary 2: 40 × 2^(4/3)
    const first = build(save, "ward_hall");
    expect(first.ok).toBe(true);
    // one crew at Ward Hall 1, so the second build waits for tomorrow
    const second = build(save, "ward_hall");
    expect(second.ok).toBe(false);
    expect(second.reason).toMatch(/crews/i);
  });

  it("gates buildings behind their unlock night and one Hall level of slack", () => {
    const save = newSave(0, 11);
    save.resources.grain = 100000;
    save.resources.timber = 100000;
    save.night = 1;
    expect(build(save, "herb_garden").reason).toMatch(/night 2/i);
    save.night = 2;
    // Granary is already at 2 with the Hall at 1; buildings.json gates level 3
    // behind Ward Hall 4, which the one-level slack reads as Ward Hall 3.
    expect(build(save, "granary").reason).toMatch(/Ward Hall 3/i);
    save.buildings.ward_hall = 3;
    const res = build(save, "granary");
    expect(res.ok).toBe(true);
  });

  it("closes the economy: every resource the ward spends was earned", () => {
    const save = newSave(0, 4242);
    save.resources.grain = 4000;
    save.resources.timber = 4000;
    save.resources.antitoxin = 4000;
    const start = { ...save.resources };
    const slots = ["gate", "altar", "east", "mid", "north"];
    for (let i = 0; i < 5; i++) {
      const sim = new NightSim(nightSetup(save));
      let placed = 0;
      const place = () => {
        while (placed < slots.length) {
          if (sim.towers.some((t) => t.slotId === slots[placed])) {
            placed++;
            continue;
          }
          if (!sim.placeTower(slots[placed], "lamppost")) return;
        }
      };
      place();
      runToEnd(sim, 420, () => place());
      const applied = applyNightResult(save, sim.result());
      expect(applied.loot.grain).toBeGreaterThan(0);
      build(save, i % 2 === 0 ? "ward_hall" : "granary");
      levelHero(save, "agnes");
    }
    // start + earned - spent === balance, per currency, with no resource invented.
    for (const currency of Object.keys(save.resources) as (keyof typeof save.resources)[]) {
      const earned = save.ledger.earned[currency] ?? 0;
      const spent = save.ledger.spent[currency] ?? 0;
      expect(save.resources[currency]).toBe(start[currency] + earned - spent);
      expect(save.resources[currency]).toBeGreaterThanOrEqual(0);
    }
    expect(save.ledger.earned.grain!).toBeGreaterThan(0);
    expect(save.ledger.spent.grain!).toBeGreaterThan(0);
    expect(income(save).grain!).toBeGreaterThan(40);
    expect(Object.values(save.buildings).reduce((a, b) => a + b, 0)).toBeGreaterThan(3);
    expect(save.night).toBeGreaterThanOrEqual(5);
    expect(save.day).toBe(save.stats.clears + save.stats.held);
  }, 40000);

  it("does not advance the day on a rout and pays 40%", () => {
    const save = newSave(0, 9);
    save.night = 9;
    const before = { night: save.night, day: save.day };
    const sim = new NightSim(nightSetup(save));
    runToEnd(sim);
    const result = sim.result();
    if (result.outcome !== "rout") {
      // The squad can still lose the Altar; force the rout branch directly.
      result.outcome = "rout";
    }
    const applied = applyNightResult(save, result);
    expect(applied.dayAdvanced).toBe(false);
    expect(save.night).toBe(before.night);
    expect(save.day).toBe(before.day);
    const loot = nightLoot(9, { ...result, outcome: "rout" }, 1);
    const clear = nightLoot(9, { ...result, outcome: "clear" }, 1);
    expect(loot.grain).toBeLessThan(clear.grain);
    expect(loot.shards).toBe(0);
    expect(loot.lanternSilver).toBe(0);
  }, 30000);

  it("reads ward hall effects for altar HP, hero cap and crews", () => {
    const save = newSave(0, 3);
    expect(altarMaxHp(save)).toBe(BUILDING_BY_ID.ward_hall.levels[0].effect.effects!.altarHp);
    expect(heroLevelCap(save)).toBe(BUILDING_BY_ID.ward_hall.levels[0].effect.effects!.heroLevelCap);
    save.buildings.ward_hall = 2;
    expect(heroLevelCap(save)).toBe(BUILDING_BY_ID.ward_hall.levels[1].effect.effects!.heroLevelCap);
  });

  it("costs the next building level from the data table", () => {
    const save = newSave(0, 3);
    // granary starts at 2, so the next level is levels[2]
    const cost = buildingCostFor(save, "granary");
    expect(cost.grain).toBe(BUILDING_BY_ID.granary.levels[2].costGrain);
    expect(cost.timber).toBe(BUILDING_BY_ID.granary.levels[2].costTimber);
  });

  it("builds the squad from unlocked heroes with faction bonus applied", () => {
    const save = newSave(0, 3);
    let squad = squadFor(save);
    expect(squad.map((h) => h.id)).toEqual(["agnes"]);
    save.night = 4;
    save.heroes.bram = { level: 1, stars: 1 };
    save.heroes.ilse = { level: 1, stars: 1 };
    squad = squadFor(save);
    expect(squad).toHaveLength(3);
    // a fresh ward has a Watchtower L1, so towers already get its +6%
    expect(towerDamageBonus(save)).toBe(BUILDING_BY_ID.watchtower.levels[0].effect.effects!.towerDamagePct);
  });
});

describe("save system", () => {
  it("round-trips through storage", () => {
    const store = createStore();
    const save = newSave(0, 5);
    save.night = 4;
    save.resources.grain = 999;
    store.save(save);
    const loaded = store.load();
    expect(loaded?.night).toBe(4);
    expect(loaded?.resources.grain).toBe(999);
    expect(loaded?.version).toBe(SAVE_VERSION);
  });

  it("migrates a version 1 save forward", () => {
    const v1 = {
      version: 1,
      wardSeed: 7,
      night: 3,
      day: 2,
      resources: { grain: 10, timber: 5, herbs: 1, silver: 2, antitoxin: 3, shards: 0, oil: 0, study: 0 },
      buildings: { ward_hall: 1, granary: 2 },
      heroes: { agnes: { level: 4, stars: 1 } },
      dawnPending: false,
      stats: { runs: 2, clears: 2, held: 0, routs: 0, kills: 60, bestNight: 2, playSeconds: 300 },
    };
    const migrated = migrate(v1);
    expect(migrated).not.toBeNull();
    expect(migrated!.version).toBe(SAVE_VERSION);
    expect(migrated!.night).toBe(3);
    expect(migrated!.buildings.granary).toBe(2);
    expect(migrated!.ledger).toEqual({ earned: {}, spent: {} });
  });

  it("refuses garbage instead of crashing", () => {
    expect(migrate(null)).toBeNull();
    expect(migrate({ version: 99 })).toBeNull();
  });

  it("never accrues anything from elapsed real time", () => {
    const store = createStore();
    const save = newSave(0, 5);
    store.save(save);
    const loaded = store.load()!;
    expect(loaded.night).toBe(save.night);
    expect(loaded.resources.grain).toBe(save.resources.grain);
  });
});

describe("triage mini-game", () => {
  it("deals whole triples, deterministically per seed", () => {
    const ra = new Rng(42);
    const rb = new Rng(42);
    const a = makeTriageBoard(1, () => ra.next());
    const b = makeTriageBoard(1, () => rb.next());
    expect(a.field.length).toBe(TRIAGE_RULES.stages.cardsByStage.from);
    expect(a.field.length % 3).toBe(0);
    expect(a.field.map((c) => c.id)).toEqual(b.field.map((c) => c.id));
    const rc = new Rng(42);
    const later = makeTriageBoard(10, () => rc.next());
    expect(later.field.length).toBe(TRIAGE_RULES.stages.cardsByStage.to);
  });

  it("pays from the data package's reward formula", () => {
    const cfg = MINIGAME_CONFIG_BY_ID.triage;
    expect(TRIAGE.oilCost).toBe(cfg.oilCost);
    expect(TRIAGE_RULES.slots).toBe(7);
    expect(triageReward(3).shards).toBe(2 + Math.floor(3 / 3));
    expect(triageReward(3).antitoxin).toBe(6);
    expect(triageReward(0)).toEqual({ shards: 0, antitoxin: 0 });
  });

  it("registers under one id", async () => {
    const { registerMiniGame, listMiniGames, getMiniGame } = await import("../src/minigames/registry");
    registerMiniGame(TRIAGE);
    expect(getMiniGame("triage")?.name).toBe("Triage");
    expect(listMiniGames().length).toBeGreaterThanOrEqual(1);
  });
});

describe("enemy templates", () => {
  it("keeps the rat's threat weight and the boss mechanics readable", () => {
    expect(ENEMY_BY_ID.rat.threat).toBe(1);
    expect(MINIGAME_CONFIG_BY_ID.triage.reward).toBeTruthy();
  });
});

describe("boss kits", () => {
  it("splits the Rat King into rats at half health", () => {
    const save = newSave(0, 5);
    save.night = 5;
    const sim = new NightSim(nightSetup(save));
    for (let i = 0; i < 60 * 4; i++) sim.update(1 / 60); // let the first wave start
    const boss = sim.spawnEnemy({ enemy: "rat_king", hp: 1235, atk: 24, boss: true });
    expect(boss?.boss).toBe(true);
    expect(boss?.splitAt).toBe(0.5);
    const ratsBefore = sim.enemies.filter((e) => e.defId === "rat").length;
    // Burn it down past the breakpoint and let the sim reap.
    sim.damageEnemy(boss!, 700, "hit");
    sim.update(1 / 60);
    const ratsAfter = sim.enemies.filter((e) => e.defId === "rat").length;
    expect(ratsAfter - ratsBefore).toBe(3);
    expect(boss?.splitDone).toBe(true);
  });

  it("does not split twice", () => {
    const save = newSave(0, 5);
    save.night = 5;
    const sim = new NightSim(nightSetup(save));
    for (let i = 0; i < 60 * 4; i++) sim.update(1 / 60);
    const boss = sim.spawnEnemy({ enemy: "rat_king", hp: 1235, atk: 24, boss: true })!;
    sim.damageEnemy(boss, 700, "hit");
    sim.update(1 / 60);
    const afterFirst = sim.enemies.filter((e) => e.defId === "rat").length;
    expect(afterFirst).toBeGreaterThanOrEqual(3);
    sim.damageEnemy(boss, 10, "hit");
    sim.update(1 / 60);
    expect(sim.enemies.filter((e) => e.defId === "rat").length).toBe(afterFirst);
  });

  it("counts every wave the ward held, including the last", () => {
    const save = newSave(0, 2026);
    const sim = new NightSim(nightSetup(save));
    sim.placeTower("gate", "lamppost");
    sim.placeTower("altar", "lamppost");
    runToEnd(sim);
    const res = sim.result();
    if (res.outcome === "clear") {
      expect(res.wavesCleared).toBe(5);
      expect(res.wavesTotal).toBe(5);
    }
  }, 30000);
});

describe("hero seams", () => {
  it("every hero skill type is implemented or declared pending", async () => {
    const { IMPLEMENTED_SKILLS, PENDING_SKILLS } = await import("../src/sim/heroes");
    const authored = new Set<string>();
    for (const hero of HERO_BY_ID_LIST()) for (const skill of hero.skills) authored.add(skill.type);
    const declared = new Set<string>([...IMPLEMENTED_SKILLS, ...PENDING_SKILLS]);
    for (const type of authored) {
      expect(declared.has(type), `skill type "${type}" is neither implemented nor pending`).toBe(true);
    }
    for (const type of IMPLEMENTED_SKILLS) {
      expect(authored.has(type), `implemented skill "${type}" is not authored by any hero`).toBe(true);
    }
    // the two lists must not overlap
    for (const type of IMPLEMENTED_SKILLS) expect(PENDING_SKILLS).not.toContain(type);
  });
});

function HERO_BY_ID_LIST() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return Object.values(HERO_BY_ID);
}

describe("the arc (nights 1-30, from the data package)", () => {
  it("has six acts of five nights, each closing on a boss", async () => {
    const { ACTS, BOSS_NIGHTS } = await import("../src/meta/arc");
    expect(ACTS).toHaveLength(6);
    for (const act of ACTS) {
      expect(act.nights).toHaveLength(5);
      expect(act.bossNight).toBe(act.last);
      expect(BOSS_NIGHTS).toContain(act.bossNight);
    }
    expect(ACTS[0].first).toBe(1);
    expect(ACTS[5].last).toBe(30);
    // acts are contiguous and cover every night exactly once
    const flat = ACTS.flatMap((a) => a.nights);
    expect(flat).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  });

  it("marks act openers, finales and peaks from the data", async () => {
    const { arcProgress, ACTS } = await import("../src/meta/arc");
    expect(arcProgress(1).opensAct).toBe(true);
    expect(arcProgress(2).opensAct).toBe(false);
    for (const act of ACTS) {
      expect(arcProgress(act.first).opensAct).toBe(true);
      expect(arcProgress(act.last).finale).toBe(true);
    }
    // the peak of each act is its hardest non-boss night, per requiredDps
    for (const act of ACTS) {
      const peaks = act.nights.filter((n) => arcProgress(n).peaksAct);
      expect(peaks).toHaveLength(1);
      expect(arcProgress(peaks[0]).finale).toBe(false);
    }
  });

  it("ends the run at night 30 and offers the Reckoning", async () => {
    const { arcProgress, reckoningOffer, RUN_END_NIGHT } = await import("../src/meta/arc");
    expect(RUN_END_NIGHT).toBe(30);
    expect(arcProgress(29, 28).runEnd).toBe(false);
    expect(arcProgress(30, 30).runEnd).toBe(true);
    expect(reckoningOffer(29).available).toBe(false);
    expect(reckoningOffer(30).available).toBe(true);
    expect(reckoningOffer(30).nightsCleared).toBe(30);
  });

  it("plays every night 6-30 to an outcome without a hang or a NaN", () => {
    // A squad the data allows by each night (unlocked heroes, level at the Hall cap)
    // placed on a plain holding pattern: the point is that the machine runs, not that
    // a greedy player wins — that is what `npm run arc` measures.
    const results: string[] = [];
    for (let night = 6; night <= 30; night++) {
      const save = newSave(0, 4242);
      save.night = night;
      for (const def of HERO_DATA) {
        if (night >= def.unlockNight) save.heroes[def.id] = { level: Math.min(60, 10 + night), stars: 1 };
      }
      save.buildings.ward_hall = 12;
      save.buildings.watchtower = 6;
      const sim = new NightSim(nightSetup(save));
      sim.placeTower("gate", "lamppost");
      sim.placeTower("altar", "lamppost");
      let steps = 0;
      while (sim.phase !== "won" && sim.phase !== "lost" && steps < 60 * 420) {
        sim.update(1 / 60);
        steps++;
      }
      const res = sim.result();
      expect(Number.isFinite(res.altarHp)).toBe(true);
      expect(["clear", "held", "rout"]).toContain(res.outcome);
      expect(res.seconds).toBeGreaterThan(5);
      results.push(`${night}:${res.outcome}`);
    }
    expect(results).toHaveLength(25);
  }, 120000);
});
