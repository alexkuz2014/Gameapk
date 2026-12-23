import {
  BOSS_BODIES,
  BOSS_BY_ID,
  ENEMY_BY_ID,
  LANTERN_BY_KILL,
  POWERS,
  TOWERS,
  nightData,
} from "../content";
import { TUNING } from "../content/tuning";
import type { FactionId } from "../content/types";
import type { HeroSkill, NightData } from "../content/schema";
import { ALTAR, HERO_ANCHORS, LANE_LENGTH, TOWER_SLOTS, lanePoint, type Vec2 } from "./lane";
import { Rng, hashString } from "./rng";
import { resolveDamage } from "./combat";
import { planNight, splitMechanic, type WavePlan } from "./director";

export type NightPhase = "planning" | "wave" | "intermission" | "won" | "lost";
export type NightOutcome = "clear" | "held" | "rout";
export type Stance = "hold" | "push";

export interface SquadMember {
  id: string;
  defId: string;
  name: string;
  faction: FactionId;
  role: string;
  level: number;
  stars: number;
  hp: number;
  atk: number;
  def: number;
  range: number;
  interval: number;
  skillMul: number;
  skills: HeroSkill[];
}

export interface NightSetup {
  night: number;
  seed: number;
  squad: SquadMember[];
  altarMaxHp: number;
  startLanterns: number;
  watchtowerLevel: number;
  infirmaryLevel: number;
  /** Watchtower + Scriptorium damage multiplier for towers, e.g. 0.12 for +12%. */
  towerBonus: number;
}

export interface SimHero extends SquadMember {
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  homeX: number;
  homeY: number;
  maxHp: number;
  shield: number;
  shieldUntil: number;
  attackCd: number;
  skillCds: number[];
  dead: boolean;
  hitFlash: number;
  stance: Stance;
}

export interface SimEnemy {
  id: number;
  defId: string;
  name: string;
  boss: boolean;
  faction: FactionId;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  armor: number;
  speed: number;
  radius: number;
  behaviour: string;
  s: number;
  laneOffset: number;
  x: number;
  y: number;
  state: "advance" | "engage" | "siege" | "stagger" | "die";
  targetId: string | null;
  attackCd: number;
  slowMul: number;
  stunUntil: number;
  burnUntil: number;
  burnDps: number;
  poisonUntil: number;
  poisonDps: number;
  auraBonus: number;
  lantern: number;
  threat: number;
  ignoresBarricade: boolean;
  spawnGrace: number;
  splitDone: boolean;
  splitAt: number | null;
  splitCount: number;
  hitFlash: number;
  deathT: number;
  shield: number;
  damageTaken: number;
}

export interface SimTower {
  id: string;
  defId: string;
  level: 1 | 2;
  slotId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  cd: number;
  targetId: number | null;
  flash: number;
}

export interface Patch {
  id: number;
  x: number;
  y: number;
  r: number;
  until: number;
  dps: number;
  hostile: boolean;
}

export interface FloatText {
  id: number;
  x: number;
  y: number;
  text: string;
  kind: "hit" | "burn" | "heal" | "loot";
  t: number;
}

export interface NightResult {
  outcome: NightOutcome;
  night: number;
  kills: number;
  bossKilled: boolean;
  lanternsLeft: number;
  wavesCleared: number;
  wavesTotal: number;
  altarHp: number;
  altarMaxHp: number;
  seconds: number;
  enemiesAlive: number;
}

export class NightSim {
  readonly setup: NightSetup;
  readonly data: NightData;
  readonly waves: WavePlan[];
  readonly rng: Rng;

  phase: NightPhase = "planning";
  time = 0;
  waveIndex = -1;
  nextWaveAt = 0;

  enemies: SimEnemy[] = [];
  heroes: SimHero[] = [];
  towers: SimTower[] = [];
  patches: Patch[] = [];
  floats: FloatText[] = [];

  altarHp: number;
  readonly altarMaxHp: number;
  lanterns: number;
  kills = 0;
  bossKilled = false;
  outcome: NightOutcome | null = null;

  flareCd = 0;
  antitoxinCd = 0;
  orderCd = 0;
  stance: Stance = "hold";

  private spawnQueue: { spawn: { enemy: string; hp: number; atk: number; boss: boolean }; at: number }[] = [];
  private clearedWaves = 0;
  private enemyId = 0;
  private floatId = 0;
  private patchId = 0;

  constructor(setup: NightSetup) {
    this.setup = setup;
    this.data = nightData(setup.night);
    this.rng = new Rng(setup.seed);
    this.waves = planNight(setup.night, setup.seed);
    this.altarMaxHp = setup.altarMaxHp;
    this.altarHp = setup.altarMaxHp;
    this.lanterns = setup.startLanterns;
    this.heroes = this.buildSquad(setup.squad);
    this.nextWaveAt = TUNING.firstWaveDelay;
  }

  private buildSquad(squad: SquadMember[]): SimHero[] {
    const tanks = squad.filter((h) => h.role === "tank");
    const others = squad.filter((h) => h.role !== "tank");
    const center = HERO_ANCHORS.find((a) => a.x === 0) ?? HERO_ANCHORS[2];
    const sides = HERO_ANCHORS.filter((a) => a !== center);
    const order = [...tanks, ...others];
    const infirmaryMul = 1 + 0.05 * this.setup.infirmaryLevel;
    return order.map((m, idx) => {
      const anchor = m.role === "tank" ? center : sides[Math.min(idx, sides.length - 1)];
      const maxHp = Math.round(m.hp * infirmaryMul);
      return {
        ...m,
        maxHp,
        hp: maxHp,
        shield: 0,
        shieldUntil: 0,
        anchorX: anchor.x,
        anchorY: anchor.y,
        x: anchor.x,
        y: anchor.y,
        homeX: anchor.x,
        homeY: anchor.y,
        attackCd: 0,
        skillCds: m.skills.map(() => 2.5),
        dead: false,
        hitFlash: 0,
        stance: "hold",
      };
    });
  }

  // ---------------------------------------------------------------- commands

  placeTower(slotId: string, defId: string): boolean {
    const def = TOWERS[defId];
    const slot = TOWER_SLOTS.find((s) => s.id === slotId);
    if (!def || !slot) return false;
    if (this.towers.some((t) => t.slotId === slotId)) return false;
    if (this.lanterns < def.cost) return false;
    this.lanterns -= def.cost;
    this.towers.push({
      id: `t${this.towers.length}-${slotId}`,
      defId,
      level: 1,
      slotId,
      x: slot.x,
      y: slot.y,
      hp: def.blockHp ?? 0,
      maxHp: def.blockHp ?? 0,
      cd: 0,
      targetId: null,
      flash: 0,
    });
    this.pushFloat(slot.x, slot.y, `-${def.cost}`, "loot");
    return true;
  }

  upgradeTower(towerId: string): boolean {
    const t = this.towers.find((x) => x.id === towerId);
    if (!t || t.level >= 2) return false;
    const def = TOWERS[t.defId];
    const cost = def.costL2 - def.cost;
    if (this.lanterns < cost) return false;
    this.lanterns -= cost;
    t.level = 2;
    if (def.blockHpL2) {
      t.maxHp = def.blockHpL2;
      t.hp = def.blockHpL2;
    }
    this.pushFloat(t.x, t.y, "LEVEL 2", "loot");
    return true;
  }

  castFlare(at: Vec2): boolean {
    if (this.flareCd > 0) return false;
    const p = POWERS.flare;
    this.flareCd = p.cooldown;
    this.patches.push({
      id: this.patchId++,
      x: at.x,
      y: at.y,
      r: p.radius ?? TUNING.flareRadius,
      until: this.time + TUNING.flareBurnSeconds,
      dps: TUNING.flareBurnDps,
      hostile: false,
    });
    return true;
  }

  castAntitoxin(): boolean {
    if (this.antitoxinCd > 0) return false;
    this.antitoxinCd = POWERS.antitoxin.cooldown;
    for (const h of this.heroes) {
      if (h.dead) continue;
      const heal = Math.round(h.maxHp * TUNING.antitoxinHeal);
      h.hp = Math.min(h.maxHp, h.hp + heal);
      this.pushFloat(h.x, h.y - 0.6, `+${heal}`, "heal");
    }
    for (const e of this.enemies) {
      e.poisonDps = 0;
      e.poisonUntil = 0;
    }
    this.patches = this.patches.filter((p) => !p.hostile);
    return true;
  }

  setOrder(stance: Stance): boolean {
    if (this.orderCd > 0 || this.stance === stance) return false;
    this.stance = stance;
    this.orderCd = TUNING.orderCooldown;
    for (const h of this.heroes) {
      h.stance = stance;
      h.homeX = h.anchorX;
      h.homeY = stance === "push" ? Math.max(2.4, h.anchorY - TUNING.pushDistance) : h.anchorY;
    }
    return true;
  }

  /** Call the next wave early for extra lanterns. */
  callNextWave(): boolean {
    if (this.phase !== "intermission" && this.phase !== "planning") return false;
    if (this.waveIndex >= this.waves.length - 1) return false;
    this.lanterns += TUNING.callEarlyBonus;
    this.pushFloat(0, 6, `+${TUNING.callEarlyBonus} early`, "loot");
    this.startNextWave();
    return true;
  }

  // ------------------------------------------------------------------ update

  update(dt: number): void {
    if (this.phase === "won" || this.phase === "lost") return;
    this.time += dt;

    this.flareCd = Math.max(0, this.flareCd - dt);
    this.antitoxinCd = Math.max(0, this.antitoxinCd - dt);
    this.orderCd = Math.max(0, this.orderCd - dt);

    if (this.phase === "planning" || this.phase === "intermission") {
      if (this.time >= this.nextWaveAt) this.startNextWave();
      else this.updateHeroes(dt);
    }

    if (this.phase === "wave") {
      this.spawnDue();
      this.updateAuras();
      this.updateEnemies(dt);
      this.updateHeroes(dt);
      this.updateTowers(dt);
      this.updatePatches(dt);
      this.reap();
      this.checkWaveState();
    }

    this.updateFloats(dt);
    this.checkOutcome();
    if (this.time > TUNING.nightMaxSeconds) this.finish(this.altarHp > 0 ? "clear" : "held");
  }

  private startNextWave(): void {
    this.waveIndex++;
    const wave = this.waves[this.waveIndex];
    if (!wave) return;
    this.phase = "wave";
    this.spawnQueue = wave.spawns.map((s) => ({ spawn: s, at: this.time + s.at }));
  }

  private spawnDue(): void {
    while (this.spawnQueue.length && this.spawnQueue[0].at <= this.time) {
      const entry = this.spawnQueue.shift()!;
      this.spawnEnemy(entry.spawn);
    }
  }

  spawnEnemy(spawn: { enemy: string; hp: number; atk: number; boss: boolean }): SimEnemy | null {
    const tpl = ENEMY_BY_ID[spawn.enemy];
    const kit = BOSS_BY_ID[spawn.enemy];
    const body = BOSS_BODIES[spawn.enemy];
    // Bosses are kits, not enemy templates: body stats come from BOSS_BODIES.
    if (!tpl && !kit) return null;
    const boss = spawn.boss || !!kit;
    const split = boss ? splitMechanic(spawn.enemy) : null;
    const def = tpl?.def ?? body?.def ?? 40;
    const speed = tpl?.speed ?? body?.speed ?? 1.5;
    const radius = tpl?.radius ?? body?.radius ?? 1.0;
    const faction = (tpl?.faction ?? body?.faction ?? "blight") as FactionId;
    const armour = tpl?.armor ?? body?.armour ?? 0;
    const behaviour = tpl?.behaviour ?? "advance";
    const e: SimEnemy = {
      id: this.enemyId++,
      defId: spawn.enemy,
      name: kit?.name ?? tpl?.name ?? spawn.enemy,
      boss,
      faction,
      hp: spawn.hp,
      maxHp: spawn.hp,
      atk: spawn.atk,
      def,
      armor: armour,
      speed,
      radius,
      behaviour,
      s: 0,
      laneOffset: this.rng.range(-0.8, 0.8),
      x: 0,
      y: 0,
      state: "advance",
      targetId: null,
      attackCd: 0.4,
      slowMul: 1,
      stunUntil: 0,
      burnUntil: 0,
      burnDps: 0,
      poisonUntil: 0,
      poisonDps: 0,
      auraBonus: 0,
      lantern: LANTERN_BY_KILL[spawn.enemy] ?? TUNING.lanternPerKillDefault,
      threat: tpl?.threat ?? 18,
      ignoresBarricade: behaviour === "runner",
      spawnGrace: 0.6,
      splitDone: false,
      splitAt: split?.splitAt ?? null,
      splitCount: split?.count ?? 0,
      hitFlash: 0,
      deathT: 0,
      shield: tpl?.shield ? Math.round(spawn.hp * tpl.shield.hp) : 0,
      damageTaken: 0,
    };
    this.placeEnemy(e);
    this.enemies.push(e);
    return e;
  }

  private enemyLevel(): number {
    return Math.max(1, Math.round(1 + this.setup.night * 1.5));
  }

  private updateAuras(): void {
    for (const e of this.enemies) e.auraBonus = 0;
    for (const src of this.enemies) {
      const tpl = ENEMY_BY_ID[src.defId];
      if (tpl?.behaviour !== "aura" || !tpl.aura || src.state === "die") continue;
      for (const e of this.enemies) {
        if (e === src || e.state === "die") continue;
        if (Math.hypot(e.x - src.x, e.y - src.y) <= tpl.aura.radius) e.auraBonus = Math.max(e.auraBonus, tpl.aura.enemyAtkBonus);
      }
    }
  }

  private updateEnemies(dt: number): void {
    const now = this.time;
    for (const e of this.enemies) {
      if (e.state === "die") {
        e.deathT += dt;
        continue;
      }
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.spawnGrace = Math.max(0, e.spawnGrace - dt);

      if (e.burnUntil > now) this.damageEnemy(e, e.burnDps * dt, "burn");
      if (e.poisonUntil > now) this.damageEnemy(e, e.poisonDps * dt, "burn");
      if (e.hp <= 0) continue;

      if (e.stunUntil > now) {
        e.state = "stagger";
        continue;
      }
      if (e.spawnGrace > 0) continue;

      e.slowMul = this.slowFactorAt(e.x, e.y);

      if (e.s >= LANE_LENGTH - 0.2) {
        e.state = "siege";
        e.attackCd -= dt;
        if (e.attackCd <= 0) {
          e.attackCd = 1.2;
          this.altarHp = Math.max(0, this.altarHp - e.atk);
          this.pushFloat(ALTAR.x + 0.6, ALTAR.y - 0.4, `-${Math.round(e.atk)}`, "hit");
        }
        this.placeEnemy(e);
        continue;
      }

      const barricade = e.ignoresBarricade ? undefined : this.barricadeAt(e);
      if (barricade) {
        e.state = "engage";
        e.attackCd -= dt;
        if (e.attackCd <= 0) {
          e.attackCd = 1.1;
          barricade.hp -= e.atk;
          barricade.flash = 0.25;
          const def = TOWERS[barricade.defId];
          if (def.thorns) this.damageEnemy(e, def.thorns, "hit");
          if (barricade.hp <= 0) this.towers = this.towers.filter((t) => t !== barricade);
        }
        this.placeEnemy(e);
        continue;
      }

      const hero = this.blockingHero(e);
      if (hero) {
        e.state = "engage";
        e.targetId = hero.id;
        e.attackCd -= dt;
        if (e.attackCd <= 0) {
          e.attackCd = 1.1;
          this.enemyStrike(e, hero);
          const tpl = ENEMY_BY_ID[e.defId];
          if (tpl?.cleaveTargets && tpl.cleaveTargets > 1) {
            let extra = tpl.cleaveTargets - 1;
            for (const other of this.heroes) {
              if (extra <= 0) break;
              if (other === hero || other.dead) continue;
              if (Math.hypot(other.x - hero.x, other.y - hero.y) <= 2.2) {
                this.enemyStrike(e, other);
                extra--;
              }
            }
          }
        }
        continue;
      }

      const tpl = ENEMY_BY_ID[e.defId];
      if (tpl?.behaviour === "ranged" && tpl.range) {
        const target = this.nearestOf(e, this.towers.map((t) => ({ x: t.x, y: t.y, id: t.id })), tpl.range);
        const heroTarget = this.nearestHero(e, tpl.range);
        if (target || heroTarget) {
          e.state = "engage";
          e.attackCd -= dt;
          if (e.attackCd <= 0) {
            e.attackCd = 1.4;
            if (heroTarget) this.enemyStrike(e, heroTarget);
            else if (target) {
              const tower = this.towers.find((t) => t.id === target.id);
              if (tower) {
                tower.hp -= e.atk;
                tower.flash = 0.25;
                if (tower.hp <= 0) this.towers = this.towers.filter((t) => t !== tower);
              }
            }
          }
          this.placeEnemy(e);
          continue;
        }
      }

      e.state = "advance";
      e.targetId = null;
      e.s += e.speed * e.slowMul * dt;
      this.placeEnemy(e);
    }
  }

  private enemyStrike(e: SimEnemy, hero: SimHero): void {
    const dmg = resolveDamage(
      { atk: e.atk * (1 + e.auraBonus), level: this.enemyLevel(), faction: e.faction },
      { def: hero.def, faction: hero.faction },
      this.rng,
    );
    const absorbed = Math.min(hero.shield, dmg);
    hero.shield -= absorbed;
    hero.hp -= dmg - absorbed;
    hero.hitFlash = 0.2;
    this.pushFloat(hero.x + 0.3, hero.y - 0.5, `-${Math.round(dmg)}`, "hit");
    if (hero.hp <= 0) {
      hero.hp = 0;
      hero.dead = true;
    }
  }

  private nearestHero(e: SimEnemy, range: number): SimHero | null {
    let best: SimHero | null = null;
    let bestD = Infinity;
    for (const h of this.heroes) {
      if (h.dead) continue;
      const d = Math.hypot(h.x - e.x, h.y - e.y);
      if (d <= range && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    return best;
  }

  private nearestOf(e: SimEnemy, points: { x: number; y: number; id: string }[], range: number) {
    let best: { x: number; y: number; id: string } | null = null;
    let bestD = Infinity;
    for (const p of points) {
      const d = Math.hypot(p.x - e.x, p.y - e.y);
      if (d <= range && d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  private placeEnemy(e: SimEnemy): void {
    const p = lanePoint(e.s);
    const ahead = lanePoint(Math.min(LANE_LENGTH, e.s + 0.4));
    const behind = lanePoint(Math.max(0, e.s - 0.4));
    const tx = ahead.x - behind.x;
    const ty = ahead.y - behind.y;
    const len = Math.hypot(tx, ty) || 1;
    e.x = p.x + (-ty / len) * e.laneOffset;
    e.y = p.y + (tx / len) * e.laneOffset;
  }

  private blockingHero(e: SimEnemy): SimHero | null {
    let best: SimHero | null = null;
    let bestD = Infinity;
    for (const h of this.heroes) {
      if (h.dead) continue;
      const d = Math.hypot(h.x - e.x, h.y - e.y);
      if (d <= 1.35 + e.radius && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    if (best) return best;
    // Taunt: an aggro skill pulls anything nearby regardless of reach.
    for (const h of this.heroes) {
      if (h.dead) continue;
      const taunt = h.skills.find((s) => s.type === "aggro");
      if (!taunt || h.shieldUntil <= this.time) continue;
      if (Math.hypot(h.x - e.x, h.y - e.y) <= 5.5) return h;
    }
    return null;
  }

  private barricadeAt(e: SimEnemy): SimTower | undefined {
    for (const t of this.towers) {
      const def = TOWERS[t.defId];
      if (def?.kind !== "block") continue;
      if (Math.hypot(t.x - e.x, t.y - e.y) <= def.range + e.radius) return t;
    }
    return undefined;
  }

  private slowFactorAt(x: number, y: number): number {
    let mul = 1;
    for (const t of this.towers) {
      const def = TOWERS[t.defId];
      if (def.kind !== "slow") continue;
      if (Math.hypot(t.x - x, t.y - y) <= def.range) mul = Math.min(mul, def.slowMul ?? 0.65);
    }
    return mul;
  }

  private updateHeroes(dt: number): void {
    const now = this.time;
    for (const h of this.heroes) {
      h.hitFlash = Math.max(0, h.hitFlash - dt);
      if (h.dead) continue;
      if (h.shieldUntil < now) h.shield = 0;

      const dx = h.homeX - h.x;
      const dy = h.homeY - h.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.05) {
        const step = Math.min(d, 3 * dt);
        h.x += (dx / d) * step;
        h.y += (dy / d) * step;
      }

      this.runSkills(h, dt);

      h.attackCd -= dt;
      if (h.attackCd > 0) continue;
      const target = this.nearestEnemyInRange(h.x, h.y, h.range);
      if (!target) {
        h.attackCd = 0.1;
        continue;
      }
      h.attackCd = h.interval;
      const crit = this.rng.next() < TUNING.critBase;
      const dmg = resolveDamage(
        { atk: h.atk, level: h.level, faction: h.faction },
        { def: target.def, faction: target.faction },
        this.rng,
        { skillMul: h.skillMul, crit },
      );
      this.damageEnemy(target, dmg, "hit");
      const dot = h.skills.find((s) => s.type === "dot");
      if (dot) {
        target.poisonDps = Math.max(target.poisonDps, h.atk * (dot.mult ?? 0.5) * 0.25);
        target.poisonUntil = Math.max(target.poisonUntil, now + (dot.durationMs ?? 3000) / 1000);
      }
    }
  }

  private runSkills(h: SimHero, dt: number): void {
    for (let i = 0; i < h.skills.length; i++) {
      const skill = h.skills[i];
      h.skillCds[i] = Math.max(0, (h.skillCds[i] ?? 0) - dt);
      if (h.skillCds[i] > 0 || !skill.cooldownMs) continue;
      const cd = skill.cooldownMs / 1000;
      switch (skill.type) {
        case "heal": {
          const target = [...this.heroes]
            .filter((o) => !o.dead)
            .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
          if (!target || target.hp >= target.maxHp) continue;
          const amount = Math.round(h.atk * (skill.mult ?? 0.5));
          target.hp = Math.min(target.maxHp, target.hp + amount);
          this.pushFloat(target.x, target.y - 0.6, `+${amount}`, "heal");
          h.skillCds[i] = cd;
          break;
        }
        case "shield": {
          const amount = Math.round(h.atk * (skill.mult ?? 0.25));
          for (const o of this.heroes) {
            if (o.dead) continue;
            o.shield = Math.max(o.shield, amount);
            o.shieldUntil = this.time + 8;
          }
          this.pushFloat(h.x, h.y - 0.8, "WARDED", "heal");
          h.skillCds[i] = cd;
          break;
        }
        case "aoe": {
          const seed = this.nearestEnemyInRange(h.x, h.y, h.range + 1);
          if (!seed) continue;
          for (const e of this.enemies) {
            if (e.state === "die") continue;
            if (Math.hypot(e.x - seed.x, e.y - seed.y) <= 3) {
              this.damageEnemy(e, h.atk * (skill.mult ?? 0.75), "hit");
            }
          }
          this.pushFloat(seed.x, seed.y - 0.6, "HEX", "burn");
          h.skillCds[i] = cd;
          break;
        }
        case "cleanse": {
          // Nothing on the hero side carries rot yet, so cleanse lands as a purge
          // and a small heal — the effect a player sees is the same one they expect.
          for (const o of this.heroes) {
            if (o.dead) continue;
            const heal = Math.round(o.maxHp * (skill.mult ?? 0.1));
            o.hp = Math.min(o.maxHp, o.hp + heal);
          }
          this.pushFloat(h.x, h.y - 0.8, "CLEANSED", "heal");
          h.skillCds[i] = cd;
          break;
        }
        case "aggro": {
          if (this.enemies.some((e) => e.state !== "die" && Math.hypot(e.x - h.x, e.y - h.y) < 5.5)) {
            h.shieldUntil = this.time + (skill.durationMs ?? 3000) / 1000;
            this.pushFloat(h.x, h.y - 0.8, "TAUNT", "heal");
            h.skillCds[i] = cd;
          }
          break;
        }
        default:
          break;
      }
    }
  }

  private nearestEnemyInRange(x: number, y: number, range: number): SimEnemy | null {
    let best: SimEnemy | null = null;
    let bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.state === "die" || e.hp <= 0) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d > range) continue;
      const score = d * 0.5 + (LANE_LENGTH - e.s) * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  private updateTowers(dt: number): void {
    const bonus = 1 + this.setup.towerBonus;
    for (const t of this.towers) {
      const def = TOWERS[t.defId];
      t.flash = Math.max(0, t.flash - dt);
      if (def.kind === "damage") {
        t.cd -= dt;
        if (t.cd > 0) continue;
        t.cd = TUNING.towerAttackInterval;
        const target = this.nearestEnemyInRange(t.x, t.y, def.range);
        if (!target) continue;
        t.targetId = target.id;
        const crit = t.level === 2 && this.rng.next() < (def.critL2 ?? 0);
        const dmg = resolveDamage(
          {
            atk: (def.dps ?? 0) * TUNING.towerAttackInterval * bonus,
            level: 1 + t.level * 2,
            faction: "ranger",
          },
          { def: target.def, faction: target.faction },
          this.rng,
          { crit },
        );
        this.damageEnemy(target, dmg, "hit");
        t.flash = 0.2;
      } else if (def.kind === "slow" && t.level === 2) {
        for (const e of this.enemies) {
          if (e.state === "die" || e.stunUntil > this.time) continue;
          if (Math.hypot(e.x - t.x, e.y - t.y) <= def.range) e.stunUntil = this.time + (def.stunL2 ?? 0);
        }
      }
    }
  }

  private updatePatches(dt: number): void {
    for (const p of this.patches) {
      if (p.until <= this.time) continue;
      if (p.hostile) {
        for (const h of this.heroes) {
          if (h.dead) continue;
          if (Math.hypot(h.x - p.x, h.y - p.y) <= p.r) {
            h.hp -= p.dps * dt;
            if (h.hp <= 0) {
              h.hp = 0;
              h.dead = true;
            }
          }
        }
      } else {
        for (const e of this.enemies) {
          if (e.state === "die") continue;
          if (Math.hypot(e.x - p.x, e.y - p.y) <= p.r + e.radius) this.damageEnemy(e, p.dps * dt, "burn");
        }
      }
    }
    this.patches = this.patches.filter((p) => p.until > this.time);
  }

  damageEnemy(e: SimEnemy, amount: number, kind: "hit" | "burn"): void {
    if (e.state === "die") return;
    let dmg = amount;
    if (kind === "hit") {
      dmg *= 1 - e.armor;
      if (e.shield > 0) {
        const absorbed = Math.min(e.shield, dmg);
        e.shield -= absorbed;
        dmg -= absorbed;
        if (e.shield <= 0) this.pushFloat(e.x, e.y - 0.9, "SHIELD BROKE", "loot");
      }
    } else if (e.shield > 0) {
      // Fire is what breaks a shield (§4.6 Blight).
      e.shield = Math.max(0, e.shield - dmg);
    }
    e.hp -= dmg;
    e.damageTaken += dmg;
    if (kind === "hit") e.hitFlash = 0.12;
    if (amount >= 1) {
      const shown = Math.round(amount);
      if (shown > 0) {
        this.pushFloat(e.x + this.rng.range(-0.2, 0.2), e.y - 0.5, `${shown}`, kind === "burn" ? "burn" : "hit");
      }
    }
    if (e.hp <= 0) this.killEnemy(e);
  }

  private killEnemy(e: SimEnemy): void {
    if (e.state === "die") return;
    e.state = "die";
    e.deathT = 0;
    this.kills++;
    this.lanterns += e.lantern;
    if (e.boss) {
      this.bossKilled = true;
      this.pushFloat(e.x, e.y, "THE KNOT BREAKS", "loot");
    }
    const tpl = ENEMY_BY_ID[e.defId];
    if (tpl?.deathEffect) {
      this.patches.push({
        id: this.patchId++,
        x: e.x,
        y: e.y,
        r: tpl.deathEffect.radius,
        until: this.time + tpl.deathEffect.durationMs / 1000,
        dps: tpl.deathEffect.dps,
        hostile: true,
      });
    }
    if (e.splitAt !== null && !e.splitDone) {
      e.splitDone = true;
      this.pushFloat(e.x, e.y - 0.8, "SPLIT", "loot");
      const night = this.data.waves[this.waveIndex];
      const ratUnit = night?.units.find((u) => u.enemyId === "rat");
      for (let i = 0; i < e.splitCount; i++) {
        this.spawnEnemy({
          enemy: "rat",
          hp: ratUnit?.hpEach ?? Math.round(e.maxHp * 0.1),
          atk: ratUnit?.atkEach ?? Math.round(e.atk * 0.4),
          boss: false,
        });
      }
    }
  }

  private reap(): void {
    this.enemies = this.enemies.filter((e) => !(e.state === "die" && e.deathT > 0.4));
    for (const e of this.enemies) {
      if (e.state === "die" || e.splitAt === null || e.splitDone) continue;
      if (e.hp > 0 && e.hp <= e.maxHp * e.splitAt) {
        e.splitDone = true;
        this.pushFloat(e.x, e.y - 0.8, "SPLIT", "loot");
        const wave = this.data.waves[this.waveIndex];
        const ratUnit = wave?.units.find((u) => u.enemyId === "rat");
        for (let i = 0; i < e.splitCount; i++) {
          this.spawnEnemy({
            enemy: "rat",
            hp: ratUnit?.hpEach ?? Math.round(e.maxHp * 0.1),
            atk: ratUnit?.atkEach ?? Math.round(e.atk * 0.4),
            boss: false,
          });
        }
      }
    }
    this.heroes.forEach((h) => {
      if (h.hp <= 0) {
        h.hp = 0;
        h.dead = true;
      }
    });
  }

  private checkWaveState(): void {
    if (this.spawnQueue.length > 0) return;
    if (this.enemies.some((e) => e.state !== "die")) return;
    const wave = this.waves[this.waveIndex];
    this.clearedWaves = Math.max(this.clearedWaves, this.waveIndex + 1);
    if (wave) this.lanterns += TUNING.lanternWaveBonusBase + TUNING.lanternWaveBonusPerWave * wave.index;
    this.pushFloat(0, 7, `WAVE ${this.waveIndex + 1} HELD`, "loot");
    for (const h of this.heroes) {
      if (h.dead) {
        h.dead = false;
        h.hp = Math.max(1, Math.round(h.maxHp * 0.15));
      } else {
        h.hp = Math.min(h.maxHp, h.hp + h.maxHp * TUNING.waveClearHeal);
      }
    }
    if (this.waveIndex >= this.waves.length - 1) {
      this.finish(this.altarHp > 0 ? "clear" : "held");
      return;
    }
    this.phase = "intermission";
    this.nextWaveAt = this.time + TUNING.waveGap;
  }

  private checkOutcome(): void {
    if (this.phase === "won" || this.phase === "lost") return;
    if (this.heroes.every((h) => h.dead)) {
      this.finish("rout");
      return;
    }
    if (this.altarHp <= 0) this.finish("held");
  }

  private finish(outcome: NightOutcome): void {
    if (this.phase === "won" || this.phase === "lost") return;
    this.outcome = outcome;
    this.phase = outcome === "rout" ? "lost" : "won";
  }

  private pushFloat(x: number, y: number, text: string, kind: FloatText["kind"]): void {
    this.floats.push({ id: this.floatId++, x, y, text, kind, t: 0 });
    if (this.floats.length > 60) this.floats.shift();
  }

  private updateFloats(dt: number): void {
    for (const f of this.floats) f.t += dt;
    this.floats = this.floats.filter((f) => f.t < 1.1);
  }

  // ------------------------------------------------------------------ readout

  get wavesCleared(): number {
    return this.clearedWaves;
  }

  get nextWaveIn(): number {
    if (this.phase !== "intermission" && this.phase !== "planning") return 0;
    return Math.max(0, this.nextWaveAt - this.time);
  }

  currentDps(): number {
    let dps = 0;
    for (const h of this.heroes) {
      if (h.dead) continue;
      dps += (h.atk * h.skillMul) / h.interval;
    }
    const bonus = 1 + this.setup.towerBonus;
    for (const t of this.towers) {
      const def = TOWERS[t.defId];
      if (def.kind === "damage") dps += (def.dps ?? 0) * bonus;
    }
    return Math.round(dps);
  }

  get upgradableTowers(): SimTower[] {
    return this.towers.filter((t) => t.level < 2);
  }

  result(): NightResult {
    return {
      outcome: this.outcome ?? "rout",
      night: this.setup.night,
      kills: this.kills,
      bossKilled: this.bossKilled,
      lanternsLeft: Math.min(this.lanterns, TUNING.lanternSilverCap),
      wavesCleared: this.wavesCleared,
      wavesTotal: this.waves.length,
      altarHp: this.altarHp,
      altarMaxHp: this.altarMaxHp,
      seconds: Math.round(this.time),
      enemiesAlive: this.enemies.filter((e) => e.state !== "die").length,
    };
  }

  digest(): string {
    const parts: (number | string)[] = [
      this.time.toFixed(3),
      this.phase,
      this.altarHp.toFixed(2),
      this.lanterns,
      this.kills,
      this.waveIndex,
    ];
    for (const e of this.enemies) {
      parts.push(`${e.id}:${e.defId}:${e.hp.toFixed(2)}:${e.x.toFixed(3)}:${e.y.toFixed(3)}:${e.state}:${e.shield}`);
    }
    for (const h of this.heroes) {
      parts.push(`h${h.id}:${h.hp.toFixed(2)}:${h.shield.toFixed(2)}:${h.x.toFixed(2)}:${h.y.toFixed(2)}:${h.dead}`);
    }
    for (const t of this.towers) parts.push(`t${t.id}:${t.level}:${t.hp.toFixed(1)}:${t.x.toFixed(2)}`);
    for (const p of this.patches) parts.push(`p${p.id}:${p.until.toFixed(2)}`);
    const str = parts.join("|");
    return `${hashString(str).toString(16)}:${str.length}`;
  }
}
