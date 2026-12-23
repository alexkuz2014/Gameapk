/**
 * The headless auto-player: a greedy dawn policy and a competent night policy.
 * Shared by `npm run balance` (a six-night read) and `npm run arc` (all 30 nights).
 * It is a floor, not a ceiling — it buys the cheapest sensible upgrade and uses
 * its powers, and nothing more.
 */
import { TUNING } from "../src/content/tuning";
import { NightSim } from "../src/sim/night";
import type { SaveState } from "../src/save/schema";
import {
  availableBuildings,
  buildingCostFor,
  buildingGateReason,
  build,
  buildsLeft,
  heroLevel,
  heroLevelCap,
  heroLevelUpCost,
  levelHero,
  squadFor,
  systemDawn,
} from "../src/meta/ward";

export const DT = 1 / TUNING.tickHz;

export function dawnPolicy(save: SaveState): string[] {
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
  // Hero levels: always feed the lowest-level hero first, the way a player would
  // (dumping everything into one hero leaves the squad fragile at the act change).
  for (let pass = 0; pass < 60; pass++) {
    const roster = squadFor(save)
      .map((h) => ({ id: h.id, level: heroLevel(save, h.id) }))
      .sort((a, b) => a.level - b.level);
    let spent = false;
    for (const hero of roster) {
      if (hero.level >= heroLevelCap(save)) continue;
      if ((save.resources.antitoxin ?? 0) < heroLevelUpCost(save, hero.id)) continue;
      if (levelHero(save, hero.id).ok) spent = true;
    }
    if (!spent) break;
  }
  // Then the dawn's other verbs (research, stars, gear, staff, herbs), so the
  // instrument measures the same systems a player has. Exported from the
  // progression seam; see reports/seam-progression.md.
  const plan = systemDawn(save);
  for (const id of plan.studied) built.push(`study:${id}`);
  for (const id of plan.crafted) built.push(`gear:${id}`);
  return built;
}

export function nightPolicy(sim: NightSim): void {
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

