/**
 * Headless auto-player. Plays a whole ward (default: nights 1-6) with a greedy
 * dawn policy and a reasonable night policy, and prints what actually happened.
 * This is the tuning instrument — if it cannot clear a night, a real player
 * probably cannot either (it uses powers, but it never plays better than a human).
 *
 *   npm run balance            nights 1-6
 *   npm run balance -- 1 12    a range
 */
import { nightData } from "../src/content";
import { TUNING } from "../src/content/tuning";
import { NightSim, type NightResult } from "../src/sim/night";
import { newSave } from "../src/save/schema";
import type { SaveState } from "../src/save/schema";
import {
  affordableTowerDps,
  applyNightResult,
  altarMaxHp,
  availableBuildings,
  buildingCostFor,
  buildingGateReason,
  build,
  forecastFor,
  heroLevelCap,
  heroLevel,
  heroLevelUpCost,
  levelHero,
  nightSetup,
  squadDps,
  squadFor,
  startLanterns,
  buildsLeft,
} from "../src/meta/ward";

const DT = 1 / TUNING.tickHz;

function dawnPolicy(save: SaveState): string[] {
  const built: string[] = [];
  let guard = 20;
  while (buildsLeft(save) > 0 && guard-- > 0) {
    const candidates = availableBuildings(save)
      .filter((b) => !buildingGateReason(save, b.id))
      .filter((b) => {
        const cost = buildingCostFor(save, b.id);
        return Object.entries(cost).every(([k, v]) => (save.resources[k as "grain"] ?? 0) >= (v ?? 0));
      });
    if (!candidates.length) break;
    // Ward Hall first (it gates everything), then production, then combat.
    const rank = (role: string) => (role === "gate" ? 0 : role === "production" ? 1 : 2);
    candidates.sort((a, b) => rank(a.role) - rank(b.role));
    const pick = candidates[0];
    if (build(save, pick.id).ok) built.push(`${pick.id}->${save.buildings[pick.id]}`);
    else break;
  }
  // Hero levels, round-robin, while the ward can pay.
  for (let pass = 0; pass < 30; pass++) {
    let spent = false;
    for (const hero of squadFor(save)) {
      const lvl = heroLevel(save, hero.id);
      if (lvl >= heroLevelCap(save)) continue;
      const cost = heroLevelUpCost(save, hero.id);
      if ((save.resources.antitoxin ?? 0) < cost) continue;
      if (levelHero(save, hero.id).ok) spent = true;
    }
    if (!spent) break;
  }
  return built;
}

function nightPolicy(sim: NightSim): void {
  // Build order: gate lamp post, altar-step lamp post, east post, then barricades.
  const plan: [string, string][] = [
    ["gate", "lamppost"],
    ["altar", "lamppost"],
    ["east", "lamppost"],
    ["mid", "bell"],
    ["north", "barricade"],
    ["west", "lamppost"],
  ];
  let idx = 0;
  const step = () => {
    while (idx < plan.length) {
      const [slot, tower] = plan[idx];
      if (sim.towers.some((t) => t.slotId === slot)) {
        idx++;
        continue;
      }
      if (sim.placeTower(slot, tower)) return;
      return;
    }
  };
  step();

  let t = 0;
  while (sim.phase !== "won" && sim.phase !== "lost" && t < TUNING.nightMaxSeconds) {
    sim.update(DT);
    t += DT;
    if (t % 1 < DT) {
      step();
      // Keep lanterns working: upgrade lamps while there is slack, best slot first.
      for (const tower of [...sim.towers].sort((a, b) => a.y - b.y)) {
        if (tower.level >= 2) continue;
        const cost = 20;
        if (sim.lanterns >= cost + 25) sim.upgradeTower(tower.id);
      }
      // Flare the boss if it is on the board, otherwise the thickest cluster.
      if (sim.flareCd <= 0) {
        const boss = sim.enemies.find((e) => e.boss && e.state !== "die");
        if (boss) sim.castFlare({ x: boss.x, y: boss.y });
        else {
          const groups = new Map<string, { x: number; y: number; n: number }>();
          for (const e of sim.enemies) {
            if (e.state === "die") continue;
            const key = `${Math.round(e.x / 2)}:${Math.round(e.y / 2)}`;
            const cur = groups.get(key) ?? { x: e.x, y: e.y, n: 0 };
            cur.n++;
            groups.set(key, cur);
          }
          const best = [...groups.values()].sort((a, b) => b.n - a.n)[0];
          if (best && best.n >= 4) sim.castFlare({ x: best.x, y: best.y });
        }
      }
      // Antitoxin when someone is close to falling.
      const hurt = sim.heroes.some((h) => !h.dead && h.hp / h.maxHp < 0.45);
      if (hurt && sim.antitoxinCd <= 0) sim.castAntitoxin();
    }
  }
}

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

function main(): void {
  const args = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n));
  const from = args[0] ?? 1;
  const to = args[1] ?? 6;
  const save = newSave(0, 20261223);
  const rows: string[] = [];

  for (let night = from; night <= to; night++) {
    save.night = night;
    const built = dawnPolicy(save);
    const forecast = forecastFor(save);
    const sim = new NightSim(nightSetup(save));
    nightPolicy(sim);
    const result: NightResult = sim.result();
    const applied = applyNightResult(save, result);
    const ratio = (squadDps(save) + affordableTowerDps(save)) / forecast.requiredDps;
    rows.push(
      [
        String(night).padStart(2),
        result.outcome.padEnd(5),
        `altar ${Math.round(result.altarHp)}/${result.altarMaxHp}`.padEnd(16),
        `kills ${String(result.kills).padStart(3)}`,
        `t ${String(result.seconds).padStart(3)}s`,
        `req ${String(forecast.requiredDps).padStart(4)}`,
        `plan ${String(Math.round(squadDps(save) + affordableTowerDps(save))).padStart(4)}`,
        `x${ratio.toFixed(2)}`,
        `loot ${fmt(applied.loot.grain)}g`,
        `grain ${fmt(save.resources.grain)}`,
        `built ${built.join(",") || "-"}`,
      ].join("  "),
    );
    if (result.outcome === "rout") {
      rows.push("  (rout: the day did not advance; stopping so the run stays honest)");
      break;
    }
  }
  console.log(`night  result  altar            kills    time  req  plan  ratio  take          balance      dawn`);
  console.log(rows.join("\n"));
  console.log(
    `\nward: night ${save.night}, day ${save.day}, ward hall ${save.buildings.ward_hall}, ` +
      `buildings ${Object.values(save.buildings).reduce((a, b) => a + b, 0)}, ` +
      `heroes ${squadFor(save).map((h) => `${h.name} L${h.level}`).join(", ")}`,
  );
  console.log(`lanterns to start tonight: ${startLanterns(save)} · altar ${altarMaxHp(save)} HP`);
  console.log(`next night: ${nightData(save.night).actName}, required ${nightData(save.night).requiredDps} DPS`);
}

main();
