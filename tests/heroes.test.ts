/**
 * Proof for the hero/AI seam: every skill `type` in heroes.json resolves to
 * something the player can see, every boss kit is a real fight, every authored
 * enemy behaviour tag means something, and the three squad orders change what
 * the squad does. Deterministic: same seed + same inputs = same digest.
 */
import { describe, expect, it } from "vitest";
import { ENEMY_BY_ID, HERO_BY_ID, TOWERS } from "../src/content";
import { TUNING } from "../src/content/tuning";
import type { HeroSkill } from "../src/content/schema";
import { IMPLEMENTED_SKILLS, ORDERS, PENDING_SKILLS, isImplemented } from "../src/sim/heroes";
import { LANE_LENGTH, lanePoint } from "../src/sim/lane";
import { NightSim, type NightSetup, type SimEnemy, type SquadMember } from "../src/sim/night";

const DT = 1 / TUNING.tickHz;

function hero(id: string, skills: HeroSkill[], over: Partial<SquadMember> = {}): SquadMember {
  return {
    id,
    defId: id,
    name: id,
    faction: "ranger",
    role: "dps",
    level: 10,
    stars: 1,
    hp: 400,
    atk: 40,
    def: 10,
    range: 7.5,
    interval: 1.05,
    skillMul: 1,
    skills,
    ...over,
  };
}

function sim(squad: SquadMember[], night = 1, seed = 2026): NightSim {
  const setup: NightSetup = {
    night,
    seed,
    squad,
    altarMaxHp: 110,
    startLanterns: 200,
    watchtowerLevel: 0,
    infirmaryLevel: 0,
    towerBonus: 0,
  };
  return new NightSim(setup);
}

function tick(sim: NightSim, seconds: number): void {
  const steps = Math.round(seconds * TUNING.tickHz);
  for (let i = 0; i < steps; i++) sim.update(DT);
}

/**
 * Enemies live on the lane: their position is derived from arc length `s` and a
 * lateral offset, so a test that wants an enemy somewhere has to say it in lane
 * coordinates or the sim will walk it back to the lane on the next tick.
 */
function setLane(e: SimEnemy, arc: number, offset: number): void {
  e.s = arc;
  e.laneOffset = offset;
  const p = lanePoint(arc);
  const ahead = lanePoint(Math.min(LANE_LENGTH, arc + 0.4));
  const behind = lanePoint(Math.max(0, arc - 0.4));
  const tx = ahead.x - behind.x;
  const ty = ahead.y - behind.y;
  const len = Math.hypot(tx, ty) || 1;
  e.x = p.x + (-ty / len) * offset;
  e.y = p.y + (tx / len) * offset;
}

function laneArcAt(x: number, y: number): number {
  let bestS = 0;
  let bestD = Infinity;
  for (let arc = 0; arc <= LANE_LENGTH; arc += 0.05) {
    const p = lanePoint(arc);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) {
      bestD = d;
      bestS = arc;
    }
  }
  return bestS;
}

/** Put a live enemy on the lane beside a world point, past its spawn grace. */
function place(sim: NightSim, enemy: string, x: number, y: number, over: Partial<SimEnemy> = {}): SimEnemy {
  const e = sim.spawnEnemy({ enemy, hp: 900, atk: 12, boss: false })!;
  e.spawnGrace = 0;
  Object.assign(e, over);
  const arc = laneArcAt(x, y);
  const p = lanePoint(arc);
  const ahead = lanePoint(Math.min(LANE_LENGTH, arc + 0.4));
  const behind = lanePoint(Math.max(0, arc - 0.4));
  const tx = ahead.x - behind.x;
  const ty = ahead.y - behind.y;
  const len = Math.hypot(tx, ty) || 1;
  const off = (x - p.x) * (-ty / len) + (y - p.y) * (tx / len);
  setLane(e, arc, over.laneOffset ?? off);
  return e;
}

function skill(type: string, over: Partial<HeroSkill> = {}): HeroSkill {
  return { id: type, name: type, type, target: "nearest", cooldownMs: 5000, ...over };
}

function floats(sim: NightSim): string[] {
  return sim.floats.map((f) => f.text);
}

/** Tick while remembering every float the board ever showed. */
function tickWatching(sim: NightSim, seconds: number): string[] {
  const seen: string[] = [];
  const steps = Math.round(seconds * TUNING.tickHz);
  for (let i = 0; i < steps; i++) {
    sim.update(DT);
    for (const f of sim.floats) if (!seen.includes(f.text)) seen.push(f.text);
  }
  return seen;
}

describe("skill coverage", () => {
  it("implements all eighteen authored skill types and declares none pending", () => {
    const authored = new Set<string>();
    for (const h of Object.values(HERO_BY_ID)) for (const s of h.skills) authored.add(s.type);
    expect(IMPLEMENTED_SKILLS.length).toBe(18);
    expect(PENDING_SKILLS).toHaveLength(0);
    for (const type of authored) expect(isImplemented(type), type).toBe(true);
    for (const type of IMPLEMENTED_SKILLS) expect(authored.has(type), type).toBe(true);
  });
});

describe("every skill type resolves visibly", () => {
  it("damage_reduction puts a brace on the hero and cuts what lands", () => {
    const brace = sim([hero("bram", [skill("damage_reduction", { mult: 0.4, target: "self" })])]);
    const bram = brace.heroes[0];
    const foe = place(brace, "brute", bram.x, bram.y - 1);
    bram.skillCds[0] = 0;
    tick(brace, 0.1);
    expect(bram.drAmount).toBeGreaterThan(0);
    expect(bram.drUntil).toBeGreaterThan(brace.time);
    expect(floats(brace)).toContain("DAMAGE_REDUCTION");

    // Same duel without the skill: the braced hero keeps more HP.
    const plain = sim([hero("bram", [skill("heal", { mult: 0, cooldownMs: 99999 })])]);
    const bram2 = plain.heroes[0];
    place(plain, "brute", bram2.x, bram2.y - 1);
    plain.enemies[0].spawnGrace = 0;
    void foe;
    brace.callNextWave();
    plain.callNextWave();
    tick(brace, 4);
    tick(plain, 4);
    expect(brace.heroes[0].hp).toBeGreaterThan(plain.heroes[0].hp);
  });

  it("crit_buff raises crit chance and prints CRIT numbers", () => {
    const s = sim([hero("twins", [skill("crit_buff", { mult: 1, target: "self" })])]);
    const h = s.heroes[0];
    place(s, "brute", h.x, h.y - 2);
    h.skillCds[0] = 0;
    tick(s, 0.1);
    expect(h.critBonus).toBeGreaterThan(0);
    const seen = tickWatching(s, 3);
    expect(seen).toContain("SYNC");
    expect(seen.some((t) => t.startsWith("CRIT"))).toBe(true);
  });

  it("execute finishes the weakest enemy in reach and says so", () => {
    const s = sim([hero("nameless", [skill("execute", { mult: 2.5, target: "lowest_hp" })])]);
    const h = s.heroes[0];
    const weak = place(s, "rat", h.x, h.y - 2, { hp: 6, maxHp: 6 });
    place(s, "brute", h.x + 2, h.y - 2, { hp: 800, maxHp: 800 });
    h.skillCds[0] = 0;
    tick(s, 0.1);
    expect(weak.state).toBe("die");
    expect(floats(s)).toContain("EXECUTED");
  });

  it("invuln makes the hero untouchable for its duration", () => {
    const s = sim([hero("nameless", [skill("invuln", { mult: 3, target: "self" })])]);
    const h = s.heroes[0];
    h.skillCds[0] = 0;
    place(s, "brute", h.x, h.y - 1);
    s.callNextWave();
    tick(s, 1);
    expect(h.invulnUntil).toBeGreaterThan(s.time);
    const hpWhileVeiled = h.hp;
    tick(s, 1.5);
    expect(h.hp).toBe(hpWhileVeiled);
  });

  it("multi hits two enemies with one cast", () => {
    const s = sim([hero("twins", [skill("multi", { mult: 0.85, target: "two_targets" })])]);
    const h = s.heroes[0];
    const a = place(s, "brute", h.x - 1, h.y - 2);
    const b = place(s, "brute", h.x + 1, h.y - 2);
    const hpA = a.hp;
    const hpB = b.hp;
    h.skillCds[0] = 0;
    tick(s, 0.1);
    expect(a.hp).toBeLessThan(hpA);
    expect(b.hp).toBeLessThan(hpB);
    expect(floats(s)).toContain("DOUBLE SHOT");
  });

  it("line pierces down the lane and spares the shoulder", () => {
    const s = sim([hero("tobias", [skill("line", { mult: 1.3, target: "lane" })])]);
    const h = s.heroes[0];
    const first = place(s, "brute", h.x, h.y - 2);
    setLane(first, 24, 0);
    const behind = place(s, "brute", h.x, h.y - 3);
    setLane(behind, 26.5, 0);
    const shoulder = place(s, "brute", h.x + 4.5, h.y - 2, { laneOffset: 3.4 });
    setLane(shoulder, 25, 3.4);
    const hps = [first.hp, behind.hp, shoulder.hp];
    h.skillCds[0] = 0;
    tick(s, 0.1);
    expect(first.hp).toBeLessThan(hps[0]);
    expect(behind.hp).toBeLessThan(hps[1]);
    expect(shoulder.hp).toBe(hps[2]);
    expect(floats(s)).toContain("PIERCE");
  });

  it("cleave hits the front row and nothing further out", () => {
    const s = sim([hero("gravedigger", [skill("cleave", { mult: 1.1, target: "front_row" })])]);
    const h = s.heroes[0];
    const front = place(s, "brute", h.x, h.y - 2);
    const beside = place(s, "brute", h.x + 1.2, h.y - 2.2);
    const far = place(s, "brute", h.x, h.y - 6.2);
    const before = [front.hp, beside.hp, far.hp];
    h.skillCds[0] = 0;
    tick(s, 0.1);
    expect(front.hp).toBeLessThan(before[0]);
    expect(beside.hp).toBeLessThan(before[1]);
    expect(far.hp).toBe(before[2]);
    expect(floats(s)).toContain("CLEAVE");
  });

  it("charge lunges out of line and walks back", () => {
    const s = sim([hero("hal", [skill("charge", { mult: 1.6, target: "nearest" })])]);
    const h = s.heroes[0];
    place(s, "brute", h.x + 5.5, h.y - 3);
    const home = { x: h.x, y: h.y };
    const startX = h.x;
    h.skillCds[0] = 0;
    tick(s, 0.1);
    const lunged = Math.hypot(h.x - home.x, h.y - home.y);
    expect(lunged).toBeGreaterThan(2);
    expect(floats(s)).toContain("CHARGE");
    tick(s, 3);
    expect(Math.hypot(h.x - home.x, h.y - home.y)).toBeLessThan(lunged);
    expect(h.x).not.toBe(startX);
  });

  it("atk_buff lifts squad damage", () => {
    const buffed = sim([hero("hal", [skill("atk_buff", { mult: 0.5, target: "squad" })])]);
    const h = buffed.heroes[0];
    const target = place(buffed, "brute", h.x, h.y - 2);
    h.skillCds[0] = 0;
    tick(buffed, 0.1);
    expect(h.atkBuffAmount).toBeCloseTo(0.5);
    expect(floats(buffed)).toContain("RALLY");

    const plain = sim([hero("hal", [skill("heal", { mult: 0, cooldownMs: 99999 })])]);
    const h2 = plain.heroes[0];
    const target2 = place(plain, "brute", h2.x, h2.y - 2);
    tick(buffed, 1);
    tick(plain, 1);
    expect(target.hp).toBeLessThan(target2.hp);
  });

  it("debuff weakens everything in the cluster", () => {
    const s = sim([hero("fell", [skill("debuff", { mult: 0.5, target: "cluster" })])]);
    const h = s.heroes[0];
    const a = place(s, "brute", h.x, h.y - 2);
    const b = place(s, "brute", h.x + 1.5, h.y - 2.2);
    h.skillCds[0] = 0;
    tick(s, 0.1);
    expect(a.weakAmount).toBeCloseTo(0.5);
    expect(b.weakUntil).toBeGreaterThan(s.time);
    expect(floats(s)).toContain("FEVER");
  });

  it("barricade_buff reinforces the barricade it can see", () => {
    const s = sim([hero("gravedigger", [skill("barricade_buff", { mult: 0.4, target: "barricade" })])]);
    expect(s.placeTower("gate", "barricade")).toBe(true);
    s.heroes[0].skillCds[0] = 0;
    tick(s, 0.1);
    const barricade = s.towers.find((t) => t.defId === "barricade")!;
    expect(barricade.drAmount).toBeCloseTo(0.4);
    expect(barricade.drUntil).toBeGreaterThan(s.time);
    expect(floats(s)).toContain("REINFORCED");
  });

  it("aoe_dot sets the whole lane burning", () => {
    const s = sim([hero("fell", [skill("aoe_dot", { mult: 1.2, target: "all_lane" })])]);
    const h = s.heroes[0];
    const near = place(s, "brute", h.x, h.y - 2, { laneOffset: 0.2 });
    const far = place(s, "brute", h.x, h.y - 6, { laneOffset: -0.5 });
    h.skillCds[0] = 0;
    tick(s, 0.1);
    for (const e of [near, far]) {
      expect(e.burnDps).toBeGreaterThan(0);
      expect(e.burnUntil).toBeGreaterThan(s.time);
    }
    expect(floats(s)).toContain("OUTBREAK");
  });

  it("shield, heal, aggro and cleanse still land as the player expects", () => {
    const s = sim([
      hero("agnes", [skill("shield", { mult: 0.3, target: "squad" }), skill("heal", { mult: 0.6, cooldownMs: 6000 })]),
      hero("bram", [skill("aggro", { mult: 1, target: "self", cooldownMs: 14000 })], { role: "tank" }),
      hero("vey", [skill("cleanse", { mult: 0.1, target: "squad", cooldownMs: 9000 })], { role: "support" }),
    ]);
    const agnes = s.heroes.find((h) => h.id === "agnes")!;
    const bram = s.heroes.find((h) => h.id === "bram")!;
    place(s, "brute", bram.x, bram.y - 1);
    s.patches.push({ id: 9001, x: bram.x, y: bram.y, r: 3, until: s.time + 5, dps: 8, hostile: true });
    agnes.hp = agnes.maxHp - 50;
    for (const h of s.heroes) h.skillCds = h.skillCds.map(() => 0);
    tick(s, 0.1);
    expect(s.heroes.some((h) => h.shield > 0)).toBe(true);
    expect(s.patches.some((p) => p.hostile)).toBe(false);
    expect(bram.tauntUntil).toBeGreaterThan(s.time);
    expect(agnes.hp).toBeGreaterThan(agnes.maxHp - 50);
  });
});

describe("enemy behaviour tags", () => {
  it("runners ignore barricades and surge on a timer", () => {
    const s = sim([hero("agnes", [])]);
    const runner = place(s, "runner", 0, -8);
    expect(runner.ignoresBarricade).toBe(true);
    s.callNextWave();
    tick(s, 5.2);
    expect(runner.surgeUntil).toBeGreaterThan(0);
    expect(floats(s)).toContain("SURGE");
  });

  it("armoured brutes shrug off hits that fire does not", () => {
    const s = sim([hero("agnes", [])]);
    const brute = place(s, "brute", 0, -4, { hp: 5000, maxHp: 5000 });
    s.damageEnemy(brute, 100, "hit");
    const physical = 5000 - brute.hp;
    brute.hp = 5000;
    s.damageEnemy(brute, 100, "burn");
    const fire = 5000 - brute.hp;
    expect(physical).toBeCloseTo(70, 0);
    expect(fire).toBeCloseTo(100, 0);
  });

  it("a Blight's shield soaks hits and only fire burns it away", () => {
    const s = sim([hero("agnes", [])]);
    const blight = place(s, "blight", 0, -4);
    const shield = blight.shield;
    expect(shield).toBeGreaterThan(0);
    s.damageEnemy(blight, 50, "hit");
    expect(blight.shield).toBeLessThan(shield);
    const afterHit = blight.shield;
    s.damageEnemy(blight, 500, "burn");
    expect(blight.shield).toBe(0);
    expect(afterHit).toBeGreaterThan(0);
    expect(floats(s)).toContain("SHIELD BROKE");
  });

  it("cultists make everything around them hit harder", () => {
    const s = sim([hero("agnes", [])]);
    const rat = place(s, "rat", 1, -6);
    place(s, "cultist", 0, -6);
    s.callNextWave();
    s.update(DT);
    expect(rat.auraBonus).toBeCloseTo(ENEMY_BY_ID.cultist.aura!.enemyAtkBonus);
  });

  it("spitters backpedal instead of standing in the melee", () => {
    const s = sim([hero("agnes", [])]);
    const spitter = place(s, "spitter", 0, -6);
    spitter.s = 12;
    s.heroes[0].x = 0;
    s.heroes[0].y = -6.8;
    s.callNextWave();
    const before = spitter.s;
    tick(s, 0.6);
    expect(spitter.s).toBeLessThan(before);
  });

  it("wretches leave poison where they die", () => {
    const s = sim([hero("agnes", [])]);
    const wretch = place(s, "wretch", 0, -5, { hp: 1, maxHp: 1 });
    s.damageEnemy(wretch, 999, "hit");
    expect(s.patches.some((p) => p.hostile && p.dps > 0)).toBe(true);
  });

  it("a flier tag ignores towers as well as barricades", () => {
    // No authored template is a flier yet; the tag is honoured the day one is.
    (ENEMY_BY_ID as Record<string, unknown>).flyer = { ...ENEMY_BY_ID.rat, id: "flyer", behaviour: "flier" };
    try {
      const s = sim([hero("agnes", [])]);
      expect(s.placeTower("gate", "barricade")).toBe(true);
      const flier = s.spawnEnemy({ enemy: "flyer", hp: 200, atk: 5, boss: false })!;
      expect(flier.behaviour).toBe("flier");
      expect(flier.ignoresBarricade).toBe(true);
      flier.s = LANE_LENGTH - 3;
      flier.spawnGrace = 0;
      s.callNextWave();
      tick(s, 2);
      expect(flier.state).not.toBe("engage");
      expect(s.towers[0].hp).toBe(s.towers[0].maxHp);
    } finally {
      delete (ENEMY_BY_ID as Record<string, unknown>).flyer;
    }
  });

  it("a healer tag mends the worst-hit ally", () => {
    const s = sim([hero("agnes", [])]);
    const hurt = place(s, "brute", 0, -6, { hp: 100, maxHp: 900 });
    const healer = place(s, "cultist", 1, -6);
    healer.healRadius = 4;
    healer.healPerSec = 60;
    s.callNextWave();
    tick(s, 1);
    expect(hurt.hp).toBeGreaterThan(100);
  });
});

describe("boss kits", () => {
  it("the Rat King pays back at the Altar through its rats", () => {
    const s = sim([hero("agnes", [])], 5);
    const boss = s.spawnEnemy({ enemy: "rat_king", hp: 1200, atk: 20, boss: true })!;
    s.damageEnemy(boss, 700, "hit"); // through the 50% breakpoint, not through the boss
    s.callNextWave();
    s.update(DT);
    const rats = s.enemies.filter((e) => e.defId === "rat");
    expect(rats.length).toBe(3);
    for (const rat of rats) expect(rat.titheTo).toBe(boss.id);
    expect(boss.splitDone).toBe(true);

    const beforeTithe = boss.hp;
    const rat = rats[0];
    rat.tithe = boss.tithe;
    setLane(rat, LANE_LENGTH, 0);
    rat.attackCd = 0;
    tick(s, 3);
    expect(boss.hp).toBeGreaterThan(beforeTithe);
  });

  it("the Warden's plates shatter after three fire stacks and regrow", () => {
    const s = sim([hero("agnes", [])], 10);
    const boss = s.spawnEnemy({ enemy: "warden", hp: 4000, atk: 30, boss: true })!;
    expect(boss.armor).toBeCloseTo(0.4);
    s.callNextWave();
    for (let i = 0; i < 4; i++) {
      s.damageEnemy(boss, 5, "burn");
      tick(s, 1.05);
    }
    expect(boss.armor).toBe(0);
    expect(boss.shatterUntil).toBeGreaterThan(0);
    expect(floats(s)).toContain("PLATES SHATTER");
    const seen = tickWatching(s, 6.1);
    expect(boss.armor).toBeCloseTo(0.4);
    expect(seen).toContain("IRON AGAIN");
  });

  it("the Bride telegraphs three circles, then charges 40% of max HP", () => {
    const s = sim([hero("agnes", [])], 15);
    const boss = s.spawnEnemy({ enemy: "bride", hp: 3000, atk: 30, boss: true })!;
    s.callNextWave();
    s.damageEnemy(boss, 1200, "hit"); // cross the 0.7 breakpoint
    s.update(DT);
    expect(boss.bossWarnKind).toBe("corpse_bloom");
    expect(boss.bloom).toHaveLength(3);
    expect(s.patches.filter((p) => p.visual && p.hostile).length).toBeGreaterThanOrEqual(3);
    // Stand in the first circle and take the blow.
    const hero0 = s.heroes[0];
    hero0.x = boss.bloom[0].x;
    hero0.y = boss.bloom[0].y;
    const before = hero0.hp;
    tick(s, 1.3);
    expect(before - hero0.hp).toBeGreaterThanOrEqual(hero0.maxHp * 0.4 - 0.01);
  });

  it("the Butcher winds up before it sweeps the front row", () => {
    const s = sim([hero("agnes", []), hero("bram", [], { role: "tank" })], 20);
    const boss = s.spawnEnemy({ enemy: "butcher", hp: 5000, atk: 30, boss: true })!;
    for (const h of s.heroes) {
      h.x = boss.x;
      h.y = boss.y - 1;
    }
    s.callNextWave();
    const seen = tickWatching(s, 0.5);
    expect(boss.bossWarnKind).toBe("cleaver");
    expect(seen).toContain("CLEAVER");
    const before = s.heroes.map((h) => h.hp);
    tick(s, 0.7);
    s.heroes.forEach((h, i) => expect(before[i] - h.hp).toBeGreaterThanOrEqual(h.maxHp * 0.45 - 1));
  });

  it("the Choir is one pool of three bodies, and they rise if the ward stalls", () => {
    const s = sim([hero("agnes", [])], 25);
    const core = s.spawnEnemy({ enemy: "choir", hp: 3000, atk: 30, boss: true })!;
    const bodies = s.enemies.filter((e) => e.bossId === "choir");
    expect(bodies).toHaveLength(3);
    expect(bodies.every((b) => b.pool === core.pool)).toBe(true);
    s.callNextWave();
    s.damageEnemy(core, 2400, "hit"); // deep into the pool: the back bodies fall
    s.update(DT);
    const down = s.enemies.filter((b) => b.bossId === "choir" && b.state === "stagger");
    expect(down.length).toBeGreaterThanOrEqual(2);
    const poolAfter = core.pool!.hp;
    tick(s, 6.2);
    expect(core.pool!.hp).toBeGreaterThan(poolAfter);
    expect(s.enemies.some((b) => b.bossId === "choir" && b.state !== "stagger")).toBe(true);
  });

  it("the Doctor's Shadow wears the squad's guard and shrugs off tower fire", () => {
    const s = sim([hero("agnes", [], { def: 40 }), hero("bram", [], { def: 60 })], 30);
    const boss = s.spawnEnemy({ enemy: "shadow", hp: 5000, atk: 40, boss: true })!;
    expect(boss.def).toBe(Math.round(((40 + 60) / 2) * 0.85));
    expect(boss.towerResist).toBeCloseTo(0.3);
  });
});

describe("squad orders", () => {
  it("push advances and hits harder, hold braces, focus converges", () => {
    const s = sim([hero("agnes", [], { role: "support" }), hero("ilse", [], { role: "dps" })]);
    const [a, b] = s.heroes;
    expect(ORDERS.focus.focused).toBe(true);
    expect(s.setOrder("push")).toBe(true);
    expect(a.homeY).toBeCloseTo(a.anchorY - ORDERS.push.advance);
    expect(s.stance).toBe("push");
    tick(s, 0.1);
    expect(s.setOrder("hold")).toBe(false); // still on cooldown

    tick(s, TUNING.orderCooldown + 0.2);
    expect(s.setOrder("hold")).toBe(true);
    expect(s.heroes[0].homeY).toBeCloseTo(s.heroes[0].anchorY);

    tick(s, TUNING.orderCooldown + 0.2);
    expect(s.setOrder("focus")).toBe(true);
    const tough = place(s, "brute", b.x, b.y - 2);
    const weak = place(s, "brute", a.x, a.y - 2, { hp: 20, maxHp: 20 });
    a.skillCds = a.skillCds.map(() => 99);
    b.skillCds = b.skillCds.map(() => 99);
    const weakHp = weak.hp;
    const seen = tickWatching(s, 2.5);
    expect(tough.hp).toBeLessThan(900);
    expect(weak.hp).toBe(weakHp);
    expect(seen).toContain("FOCUS");
  });

  it("hold takes less damage than push does", () => {
    const held = sim([hero("agnes", [])]);
    const pushed = sim([hero("agnes", [])]);
    for (const s of [held, pushed]) {
      const h = s.heroes[0];
      place(s, "brute", h.x, h.y - 1);
      s.callNextWave();
    }
    held.setOrder("hold");
    pushed.setOrder("push");
    // Geometry must be identical, so pin both squads where they started: the
    // only difference left is the order's damage-taken multiplier.
    for (const s of [held, pushed]) {
      s.heroes[0].homeX = s.heroes[0].anchorX;
      s.heroes[0].homeY = s.heroes[0].anchorY;
    }
    tick(held, 3);
    tick(pushed, 3);
    expect(held.heroes[0].hp).toBeGreaterThan(pushed.heroes[0].hp);
  });
});

describe("determinism with the new mechanics", () => {
  function run(night: number): string[] {
    const s = sim(
      [
        hero("agnes", HERO_BY_ID.agnes.skills, { role: "support", atk: 30 }),
        hero("bram", HERO_BY_ID.bram.skills, { role: "tank" }),
        hero("ilse", HERO_BY_ID.ilse.skills, { role: "dps", atk: 45 }),
        hero("fell", HERO_BY_ID.fell.skills, { role: "dps", atk: 50 }),
      ],
      night,
      4242,
    );
    const digests: string[] = [];
    let step = 0;
    while (s.phase !== "won" && s.phase !== "lost" && step < 60 * 400) {
      if (step === 10) {
        s.placeTower("gate", "lamppost");
        s.placeTower("mid", "bell");
        s.placeTower("east", "barricade");
      }
      if (step === 60 * 15) s.castFlare({ x: 0, y: 0 });
      if (step === 60 * 30) s.setOrder("focus");
      if (step === 60 * 45) s.setOrder("push");
      s.update(DT);
      if (step % 300 === 0) digests.push(s.digest());
      step++;
    }
    digests.push(s.digest());
    return digests;
  }

  for (const night of [10, 20, 25]) {
    it(`is bit-identical on boss night ${night}`, () => {
      expect(run(night)).toEqual(run(night));
    });
  }

  it("does not touch Math.random or the clock", async () => {
    const fs = await import("node:fs/promises");
    const files = ["../src/sim/night.ts", "../src/sim/heroes.ts"];
    for (const rel of files) {
      const path = new URL(rel, import.meta.url);
      const text = await fs.readFile(path, "utf8");
      expect(text.includes("Math.random")).toBe(false);
      expect(text.includes("Date.now")).toBe(false);
    }
  });
});
