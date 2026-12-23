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
import { NightSim, type NightResult } from "../src/sim/night";
import { newSave } from "../src/save/schema";
import { dawnPolicy, nightPolicy } from "./autoplay";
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
