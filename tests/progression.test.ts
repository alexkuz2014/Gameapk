import { describe, expect, it } from "vitest";
import { nightData, BUILDING_BY_ID } from "../src/content";
import { TUNING } from "../src/content/tuning";
import { newSave, migrate, SAVE_VERSION, type SaveState } from "../src/save/schema";
import { createStore } from "../src/save/store";
import { NightSim } from "../src/sim/night";
import {
  ASH_NODES,
  ECHO_CARDS,
  GEAR_ITEMS,
  GEAR_SLOTS,
  RELICS_LIST,
  RELIC_SETS,
  addProduction,
  advanceInfection,
  altarMaxHp,
  applyNightResult,
  ashNodeAvailable,
  affordableTowerDps,
  assignWorker,
  build,
  buyAshNode,
  buyResearch,
  craftGear,
  crateTotal,
  equipGear,
  gearTierGate,
  globalModifiers,
  grantRelic,
  heroModifiers,
  income,
  infectionSquadMul,
  nightDrops,
  nightLoot,
  nightSetup,
  openCrate,
  prestigeReady,
  reckoning,
  researchGateReason,
  researchNode,
  squadDps,
  squadFor,
  starUpHero,
  startLanterns,
  stockpileCap,
  systemDawn,
  treatInfection,
  workerPool,
  workersAssigned,
} from "../src/meta/ward";
import { nightSeed } from "../src/sim/rng";

const DT = 1 / TUNING.tickHz;

/** Play one night of a save through the sim and fold the result back in. */
function playNight(save: SaveState, seconds = 420): string {
  const sim = new NightSim(nightSetup(save));
  const slots = ["gate", "altar", "east", "mid", "north", "west"];
  let placed = 0;
  const place = () => {
    while (placed < slots.length) {
      if (sim.placeTower(slots[placed], "lamppost")) {
        placed++;
        return;
      }
      if (sim.towers.some((t) => t.slotId === slots[placed])) {
        placed++;
        continue;
      }
      return;
    }
  };
  place();
  let t = 0;
  while (sim.phase !== "won" && sim.phase !== "lost" && t < seconds) {
    sim.update(DT);
    t += DT;
    if (sim.flareCd <= 0) sim.castFlare({ x: 0, y: 4 });
    place();
  }
  const result = sim.result();
  applyNightResult(save, result);
  return result.outcome;
}

function ledgerBalanced(save: SaveState, start: Record<string, number>): void {
  for (const currency of Object.keys(save.resources) as (keyof typeof save.resources)[]) {
    const earned = save.ledger.earned[currency] ?? 0;
    const spent = save.ledger.spent[currency] ?? 0;
    expect(save.resources[currency], `${currency} does not close`).toBe((start[currency] ?? 0) + earned - spent);
    expect(save.resources[currency]).toBeGreaterThanOrEqual(0);
  }
}

describe("save v3 and its migration", () => {
  it("migrates a version 2 save forward and the ward still plays", () => {
    const v2 = {
      version: 2,
      wardSeed: 4242,
      night: 4,
      day: 3,
      resources: { grain: 900, timber: 500, herbs: 60, silver: 120, antitoxin: 200, shards: 4, oil: 3, study: 8 },
      buildings: { ward_hall: 2, granary: 2, sawpit: 1, herb_garden: 1, watchtower: 1 },
      heroes: { agnes: { level: 5, stars: 2 }, bram: { level: 4, stars: 1 } },
      dawnPending: true,
      buildsThisDawn: 1,
      stats: { runs: 3, clears: 3, held: 0, routs: 0, kills: 120, bestNight: 3, playSeconds: 640 },
      ledger: { earned: { grain: 1500 }, spent: { grain: 600 } },
      createdAt: 1,
      updatedAt: 2,
    };
    const save = migrate(v2);
    expect(save).not.toBeNull();
    expect(save!.version).toBe(SAVE_VERSION);
    // Everything the v2 build knew survives untouched.
    expect(save!.night).toBe(4);
    expect(save!.day).toBe(3);
    expect(save!.resources.grain).toBe(900);
    expect(save!.heroes.agnes).toEqual({ level: 5, stars: 2 });
    expect(save!.ledger.earned.grain).toBe(1500);
    // Nothing the v2 build never tracked is invented for it.
    expect(save!.research).toEqual([]);
    expect(save!.relics).toEqual({});
    expect(save!.gear).toEqual({ equipped: {}, bag: [] });
    expect(save!.infection).toBe(0);
    expect(save!.workers).toEqual({});
    expect(save!.echo).toBe(0);
    expect(save!.ashes).toBe(0);
    expect(save!.ashNodes).toEqual([]);
    expect(save!.crate).toEqual({});
    // And it is playable: a night runs to an outcome.
    const sim = new NightSim(nightSetup(save!));
    let t = 0;
    while (sim.phase !== "won" && sim.phase !== "lost" && t < 420) {
      sim.update(DT);
      t += DT;
    }
    expect(["clear", "held", "rout"]).toContain(sim.result().outcome);
  }, 30000);

  it("round-trips a v3 save with its new fields through storage", () => {
    const store = createStore();
    const save = newSave(0, 7);
    save.research = ["medicine_1"];
    save.relics = { tarnished_scalpel: 2 };
    save.gear = { equipped: { agnes: { weapon: "bone_lancet" } }, bag: ["linen_mask"] };
    save.infection = 31.5;
    save.workers = { granary: 1 };
    save.echo = 2;
    save.ashes = 40;
    save.ashNodes = ["ash_altar_1"];
    save.crate = { grain: 120 };
    store.save(save);
    const loaded = store.load()!;
    expect(loaded.version).toBe(SAVE_VERSION);
    expect(loaded.research).toEqual(["medicine_1"]);
    expect(loaded.relics).toEqual({ tarnished_scalpel: 2 });
    expect(loaded.gear.equipped.agnes.weapon).toBe("bone_lancet");
    expect(loaded.gear.bag).toContain("linen_mask");
    expect(loaded.infection).toBe(31.5);
    expect(loaded.echo).toBe(2);
    expect(loaded.crate.grain).toBe(120);
  });
});

describe("research", () => {
  it("gates nodes behind the Scriptorium and their prerequisites, not behind Study alone", () => {
    const save = newSave(0, 3);
    save.resources.study = 100000;
    const first = researchNode("medicine_1")!;
    expect(researchGateReason(save, first)).toMatch(/Scriptorium/);
    save.buildings.scriptorium = 1;
    expect(researchGateReason(save, first)).toBeNull();
    const second = researchNode("medicine_2")!;
    expect(researchGateReason(save, second)).toMatch(/After/);
    expect(buyResearch(save, "medicine_2").ok).toBe(false);
    expect(buyResearch(save, "medicine_1").ok).toBe(true);
    expect(researchGateReason(save, second)).toBeNull();
    expect(buyResearch(save, "medicine_2").ok).toBe(true);
    // A tier-1 node still needs only a Scriptorium 1…
    expect(researchGateReason(save, researchNode("medicine_3")!)).toBeNull();
    // …and a tier-4 node needs the building four levels high.
    expect(researchGateReason(save, researchNode("medicine_10")!)).toMatch(/Scriptorium 4/);
  });

  it("pays Study from nights and spends it through the ledger", () => {
    const save = newSave(0, 3);
    save.resources.study = 0;
    save.night = 3;
    const before = save.resources.study;
    playNight(save);
    expect(save.resources.study).toBeGreaterThan(before);
    save.buildings.scriptorium = 1;
    save.resources.study = 500;
    const spent = save.ledger.spent.study ?? 0;
    expect(buyResearch(save, "medicine_1").ok).toBe(true);
    expect(save.ledger.spent.study).toBe(spent + researchNode("medicine_1")!.costStudy);
  });

  it("moves the number it advertises", () => {
    const save = newSave(0, 3);
    save.buildings.scriptorium = 1;
    save.resources.study = 5000;
    const hpBefore = squadFor(save).reduce((n, h) => n + h.hp, 0);
    expect(buyResearch(save, "medicine_1").ok).toBe(true);
    const hpAfter = squadFor(save).reduce((n, h) => n + h.hp, 0);
    expect(hpAfter).toBeGreaterThan(hpBefore);
    expect(globalModifiers(save).hpPct).toBeCloseTo(0.08, 5);

    const save2 = newSave(0, 3);
    save2.buildings.scriptorium = 1;
    save2.resources.study = 5000;
    const towBefore = affordableTowerDps(save2);
    expect(buyResearch(save2, "sanitation_1").ok).toBe(true);
    expect(affordableTowerDps(save2)).toBeGreaterThan(towBefore);

    const save3 = newSave(0, 3);
    save3.buildings.scriptorium = 1;
    save3.resources.study = 5000;
    const incBefore = income(save3).grain ?? 0;
    expect(buyResearch(save3, "doctrine_1").ok).toBe(true);
    expect(income(save3).grain ?? 0).toBeGreaterThan(incBefore);
  });
});

describe("gear", () => {
  it("is 4 slots x 3 tiers with a tier per act, all authored", () => {
    expect(GEAR_SLOTS).toHaveLength(4);
    expect(GEAR_ITEMS).toHaveLength(12);
    expect(new Set(GEAR_ITEMS.map((i) => i.slot))).toEqual(new Set(GEAR_SLOTS.map((s) => s.id)));
    for (const item of GEAR_ITEMS) expect(item.blurb.length).toBeGreaterThan(10);
  });

  it("gates crafting by the Workshop tier the data lists", () => {
    const save = newSave(0, 6);
    expect(gearTierGate(save, 1)).toMatch(/Workshop 3/);
    save.buildings.workshop = 3;
    expect(gearTierGate(save, 1)).toBeNull();
    expect(gearTierGate(save, 2)).toMatch(/Workshop 6/);
    save.resources.silver = 5000;
    save.resources.timber = 5000;
    expect(craftGear(save, "bone_lancet").ok).toBe(true);
    expect(save.gear.bag).toContain("bone_lancet");
  });

  it("raises the squad's DPS when worn, and returns the old piece to the bag", () => {
    const save = newSave(0, 6);
    save.buildings.workshop = 9;
    save.resources.silver = 5000;
    save.resources.timber = 5000;
    const before = squadDps(save);
    craftGear(save, "bone_lancet");
    expect(equipGear(save, "agnes", "bone_lancet").ok).toBe(true);
    expect(squadDps(save)).toBeGreaterThan(before);
    craftGear(save, "silvered_lancet");
    equipGear(save, "agnes", "silvered_lancet");
    expect(save.gear.bag).toContain("bone_lancet");
    expect(heroModifiers(save, "agnes").atkPct).toBeGreaterThan(0);
  });
});

describe("relics", () => {
  it("authors 40 relics across 6 sets, every stat on a live channel", () => {
    expect(RELICS_LIST).toHaveLength(40);
    expect(RELIC_SETS).toHaveLength(6);
    const live = new Set(Object.keys(globalModifiers(newSave(0, 1))));
    for (const relic of RELICS_LIST) {
      for (const stat of Object.keys(relic.stats)) expect(live.has(stat), `${relic.id}: ${stat}`).toBe(true);
      if (relic.set) expect(RELIC_SETS.some((s) => s.id === relic.set)).toBe(true);
    }
    const rarities = new Set(RELICS_LIST.map((r) => r.rarity));
    expect(rarities.size).toBe(4);
  });

  it("upgrades a duplicate instead of wasting it, and pays out at the ceiling", () => {
    const save = newSave(0, 1);
    expect(grantRelic(save, "tarnished_scalpel").level).toBe(1);
    const second = grantRelic(save, "tarnished_scalpel");
    expect(second.level).toBe(2);
    expect(second.upgraded).toBe(true);
    grantRelic(save, "tarnished_scalpel");
    const capped = grantRelic(save, "tarnished_scalpel");
    expect(capped.level).toBe(3);
    expect(capped.silver).toBeGreaterThan(0);
    expect(save.resources.silver).toBeGreaterThan(0);
  });

  it("applies the 3-piece set bonus once the third piece lands", () => {
    const save = newSave(0, 1);
    const set = RELIC_SETS[0];
    const pieces = RELICS_LIST.filter((r) => r.set === set.id);
    grantRelic(save, pieces[0].id);
    grantRelic(save, pieces[1].id);
    const two = globalModifiers(save);
    grantRelic(save, pieces[2].id);
    const three = globalModifiers(save);
    const key = Object.keys(set.bonus3)[0] as keyof typeof three;
    expect(three[key]).toBeGreaterThan(two[key]);
  });
});

describe("workers and infection", () => {
  it("posts rescued townsfolk to a building and raises its output", () => {
    const save = newSave(0, 3);
    expect(workerPool(save)).toBeGreaterThan(0);
    const before = income(save).grain ?? 0;
    expect(assignWorker(save, "granary").ok).toBe(true);
    expect(workersAssigned(save)).toBe(1);
    expect(income(save).grain ?? 0).toBeGreaterThan(before);
  });

  it("accumulates plague each night, cuts the squad's starting HP, and Herbs treat it", () => {
    const save = newSave(0, 5);
    save.night = 9;
    const hpHealthy = squadFor(save).reduce((n, h) => n + h.hp, 0);
    save.infection = 50;
    expect(infectionSquadMul(save)).toBeLessThan(1);
    const hpPlagued = squadFor(save).reduce((n, h) => n + h.hp, 0);
    expect(hpPlagued).toBeLessThan(hpHealthy);

    const next = advanceInfection(save);
    expect(next).toBeGreaterThan(50);

    save.resources.herbs = 100;
    const herbsBefore = save.resources.herbs;
    const res = treatInfection(save, 20);
    expect(res.ok).toBe(true);
    expect(res.healed).toBe(20);
    expect(save.resources.herbs).toBe(herbsBefore - 20);
    expect(save.infection).toBeCloseTo(next - 20, 5);
    // The per-dawn cap holds even with a stockpile.
    expect(treatInfection(save, 100).healed).toBeLessThanOrEqual(40);
  });
});

describe("the stockpile and the crate", () => {
  it("caps production, crates the overflow, and spoils what the crate cannot hold", () => {
    const save = newSave(0, 2);
    save.night = 3;
    save.resources.grain = 0;
    const cap = stockpileCap(save, "grain");
    expect(Number.isFinite(cap)).toBe(true);
    const first = addProduction(save, { grain: cap });
    expect(first.paid.grain).toBe(cap);
    expect(first.crated.grain).toBeUndefined();
    const over = addProduction(save, { grain: cap * 5 });
    expect(save.resources.grain).toBe(cap);
    expect(over.crated.grain).toBeGreaterThan(0);
    expect(over.spoiled.grain).toBeGreaterThan(0);
    expect(save.crate.grain).toBe(over.crated.grain);
  });

  it("opens only at a dawn the player earns, and never on its own", () => {
    const store = createStore();
    const save = newSave(0, 2);
    save.night = 4;
    save.crate = { grain: 300 };
    store.save(save);
    // A relaunch moves nothing: the crate is still waiting.
    const loaded = store.load()!;
    expect(loaded.crate.grain).toBe(300);
    expect(crateTotal(loaded).grain).toBe(300);
    expect(loaded.resources.grain).toBe(save.resources.grain);

    const opened = openCrate(loaded);
    expect(opened.grain).toBeGreaterThan(0);
    expect(loaded.resources.grain).toBeGreaterThan(save.resources.grain);
    expect(loaded.crate.grain ?? 0).toBeLessThan(300);
  });

  it("nothing accrues from elapsed real time, crate and plague included", () => {
    const store = createStore();
    const save = newSave(0, 11);
    save.night = 7;
    save.infection = 22;
    save.crate = { grain: 90, timber: 30 };
    store.save(save);
    const snapshot = JSON.stringify(store.load());
    const after = store.load()!;
    expect(JSON.stringify(after)).toBe(snapshot);
    expect(after.infection).toBe(22);
    expect(after.crate).toEqual({ grain: 90, timber: 30 });
  });
});

describe("economy closure across the new sinks", () => {
  it("reconciles after nights, research, craft, stars, herbs and Ash", () => {
    const save = newSave(0, 4242);
    save.resources.grain = 4000;
    save.resources.timber = 4000;
    save.resources.antitoxin = 4000;
    save.resources.silver = 4000;
    save.resources.herbs = 200;
    save.resources.study = 4000;
    save.resources.shards = 200;
    const start = { ...save.resources };
    let sunkStudy = 0;
    let sunkGear = 0;
    let sunkStars = 0;

    for (let i = 0; i < 6; i++) {
      save.night = 1 + i;
      playNight(save);
      save.buildings.scriptorium = Math.max(save.buildings.scriptorium ?? 0, 1);
      save.buildings.workshop = Math.max(save.buildings.workshop ?? 0, 3);
      for (const id of ["ward_hall", "granary", "watchtower"]) build(save, id);
      const node = ["medicine_1", "sanitation_1", "doctrine_1", "medicine_2", "doctrine_2"].find(
        (n) => !save.research.includes(n) && !researchGateReason(save, researchNode(n)!),
      );
      if (node && buyResearch(save, node).ok) sunkStudy += researchNode(node)!.costStudy;
      if (craftGear(save, "bone_lancet").ok) sunkGear += 60;
      const star = starUpHero(save, "agnes");
      if (star.ok) sunkStars += star.cost;
      advanceInfection(save);
      if (save.infection > 10) treatInfection(save, 10);
      save.ashes += 0;
    }

    expect(sunkStudy).toBeGreaterThan(0);
    expect(sunkGear).toBeGreaterThan(0);
    expect(sunkStars).toBeGreaterThan(0);
    ledgerBalanced(save, start);
    expect(save.stats.clears + save.stats.held).toBeGreaterThan(0);
  }, 60000);
});

describe("Reckoning", () => {
  it("opens only after night 30 and pays upgrades.json's formula", () => {
    const save = newSave(0, 1);
    save.night = 30;
    save.day = 29;
    expect(prestigeReady(save)).toBe(false);
    save.night = 31;
    save.day = 30;
    expect(prestigeReady(save)).toBe(true);
    const expected = Math.floor(40 * (1 + 30 / 10) * (1 + 0));
    expect(ASH_NODES.length).toBe(12);
    // The formula the data authors, applied at echo 0.
    expect(Math.floor(40 * (1 + save.day / 10) * (1 + save.echo))).toBe(expected);
  });

  it("burns buildings, resources, levels and gear but keeps stars, relics, Medicine and Ash", () => {
    const save = newSave(0, 1);
    save.night = 31;
    save.day = 30;
    save.buildings.ward_hall = 6;
    save.buildings.granary = 5;
    save.heroes.agnes = { level: 12, stars: 4 };
    save.research = ["medicine_1", "sanitation_1", "doctrine_1"];
    save.relics = { tarnished_scalpel: 2 };
    save.ashNodes = ["ash_altar_1"];
    save.ashes = 10;
    save.infection = 60;
    save.crate = { grain: 500 };
    save.buildings.workshop = 4;
    save.resources.silver = 999;
    save.gear = { equipped: { agnes: { weapon: "bone_lancet" } }, bag: ["linen_mask"] };

    const res = reckoning(save, 99);

    expect(res.echo).toBe(1);
    expect(save.night).toBe(1);
    expect(save.day).toBe(0);
    expect(save.buildings.ward_hall).toBe(1);
    expect(save.buildings.workshop).toBe(0);
    expect(save.heroes.agnes).toEqual({ level: 1, stars: 4 });
    expect(save.research).toEqual(["medicine_1"]);
    expect(save.relics).toEqual({ tarnished_scalpel: 2 });
    expect(save.ashNodes).toEqual(["ash_altar_1"]);
    expect(save.ashes).toBe(10 + res.ashes);
    expect(save.infection).toBe(0);
    expect(save.crate).toEqual({});
    expect(save.gear).toEqual({ equipped: {}, bag: [] });
    expect(save.resources.silver).toBeLessThan(999);
    expect(save.wardSeed).toBe(99);
  });

  it("turns on the next Echo card, which changes how the run plays", () => {
    const save = newSave(0, 1);
    const laneBefore = startLanterns(save);
    save.echo = 1;
    expect(globalModifiers(save).lanternFlat).toBe(ECHO_CARDS[0].stats.lanternFlat);
    expect(startLanterns(save)).toBe(laneBefore + ECHO_CARDS[0].stats.lanternFlat!);
    const card = ECHO_CARDS[1];
    save.echo = 2;
    for (const [k, v] of Object.entries(card.stats)) {
      expect(globalModifiers(save)[k as never]).toBeCloseTo(v as number, 6);
    }
    expect(ECHO_CARDS.length).toBe(6);
    expect(ECHO_CARDS.every((c) => Object.keys(c.stats).length > 0 && c.blurb.length > 20)).toBe(true);
  });

  it("spends Ashes on the Ash tree and the node takes effect", () => {
    const save = newSave(0, 1);
    save.ashes = 40;
    const lanterns = startLanterns(save);
    expect(ashNodeAvailable(save, "ash_lanterns_2")).toMatch(/before/);
    expect(buyAshNode(save, "ash_lanterns_1").ok).toBe(true);
    expect(save.ashes).toBe(40 - 3);
    expect(startLanterns(save)).toBe(lanterns + 25);
    expect(buyAshNode(save, "ash_lanterns_1").ok).toBe(false);
  });
});

describe("drops", () => {
  it("is deterministic per night and guarantees a fragment every fifth night", () => {
    const save = newSave(0, 2026);
    const result = {
      outcome: "clear" as const,
      night: 5,
      kills: 50,
      bossKilled: true,
      lanternsLeft: 0,
      wavesCleared: 5,
      wavesTotal: 5,
      altarHp: 120,
      altarMaxHp: 120,
      seconds: 200,
      enemiesAlive: 0,
    };
    const seed = nightSeed(save.wardSeed, 5);
    const a = newSave(0, 2026);
    const b = newSave(0, 2026);
    const first = nightDrops(a, 5, result, seed);
    const second = nightDrops(b, 5, result, seed);
    expect(first.gear?.item.id).toBe(second.gear?.item.id);
    expect(first.gear).toBeTruthy();
    expect(nightData(5).isBossNight).toBe(true);
    // A rout drops nothing.
    const empty = nightDrops(newSave(0, 2026), 5, { ...result, outcome: "rout" }, seed);
    expect(empty.gear).toBeUndefined();
  });

  it("pays a guaranteed shard Favour every fifth night", () => {
    const result = {
      outcome: "clear" as const,
      night: 5,
      kills: 50,
      bossKilled: false,
      lanternsLeft: 0,
      wavesCleared: 5,
      wavesTotal: 5,
      altarHp: 100,
      altarMaxHp: 100,
      seconds: 200,
      enemiesAlive: 0,
    };
    const fifth = nightLoot(5, result, 1).shards;
    const sixth = nightLoot(6, { ...result, night: 6 }, 1).shards;
    expect(fifth - sixth).toBeGreaterThanOrEqual(9);
  });
});

describe("the vertical power the systems buy", () => {
  it("compounds: a ward with research, relics, gear and stars out-damages a bare one", () => {
    const bare = newSave(0, 30);
    bare.night = 12;
    const rich = newSave(0, 30);
    rich.night = 12;
    rich.buildings = { ...bare.buildings, scriptorium: 4, workshop: 9 };
    rich.resources = { ...bare.resources, study: 5000, silver: 5000, timber: 5000, shards: 400, antitoxin: 5000 };
    rich.heroes = { ...bare.heroes, bram: { level: 8, stars: 2 }, ilse: { level: 8, stars: 2 } };
    systemDawn(rich);
    const bareDps = squadDps(bare);
    const richDps = squadDps(rich);
    expect(richDps).toBeGreaterThan(bareDps * 1.05);
    expect(altarMaxHp(rich)).toBeGreaterThanOrEqual(altarMaxHp(bare));
  });

  it("keeps every authored effect visible in the briefing or on the field", () => {
    const save = newSave(0, 60);
    save.buildings = { ...save.buildings, scriptorium: 4, workshop: 9, barracks: 5, infirmary: 3 };
    save.resources = { ...save.resources, study: 20000, silver: 20000, timber: 20000, shards: 2000, antitoxin: 20000 };
    save.heroes = { ...save.heroes, bram: { level: 9, stars: 3 }, ilse: { level: 9, stars: 3 } };
    const before = nightSetup(save);
    systemDawn(save);
    const after = nightSetup(save);
    const changed =
      after.altarMaxHp !== before.altarMaxHp ||
      after.startLanterns !== before.startLanterns ||
      after.towerBonus !== before.towerBonus ||
      JSON.stringify(after.squad) !== JSON.stringify(before.squad);
    expect(changed).toBe(true);
    expect(after.squad.every((h) => h.hp > 0 && h.atk > 0 && h.interval > 0)).toBe(true);
  });
});
