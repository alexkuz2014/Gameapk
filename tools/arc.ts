/**
 * Full-arc auto-play: nights 1-30, one continuous ward, using the same policies as
 * `npm run balance`. This is the proof that the run extends past the slice without
 * new content, and it reports where the difficulty spikes sit.
 *
 *   npm run arc            the whole arc
 *   npm run arc -- 10 20   a window
 *
 * Exit code is 0 even when the ward is routed — a wall is a measurement, not an error.
 */
import { NIGHTS, nightData } from "../src/content";
import { NightSim, type NightResult } from "../src/sim/night";
import { newSave } from "../src/save/schema";
import { ACTS, BOSS_NIGHTS, arcProgress } from "../src/meta/arc";
import {
  affordableTowerDps,
  applyNightResult,
  forecastFor,
  nightSetup,
  squadDps,
  squadFor,
} from "../src/meta/ward";
import { dawnPolicy, nightPolicy } from "./autoplay";

const args = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n));
const from = args[0] ?? 1;
const to = args[1] ?? NIGHTS.length;

const save = newSave(0, 20261223);
const rows: string[] = [];
const walls: string[] = [];
let cleared = 0;
let routs = 0;

for (let night = from; night <= to; night++) {
  save.night = night;
  const arc = arcProgress(night);
  const built = dawnPolicy(save);
  const forecast = forecastFor(save);
  const sim = new NightSim(nightSetup(save));
  nightPolicy(sim);
  const result: NightResult = sim.result();
  const applied = applyNightResult(save, result);
  const plan = squadDps(save) + affordableTowerDps(save);
  const ratio = plan / Math.max(1, forecast.requiredDps);
  if (result.outcome === "clear") cleared++;
  if (result.outcome === "rout") {
    routs++;
    walls.push(`${night}:${result.outcome}`);
  }
  if (arc.opensAct) rows.push(`- Act ${arc.act.act} — ${arc.act.name} ${"-".repeat(Math.max(0, 38 - arc.act.name.length))}`);
  rows.push(
    [
      `  ${String(night).padStart(2)}`,
      (result.outcome === "clear" ? "clear" : result.outcome === "held" ? "held" : "ROUT").padEnd(5),
      `altar ${String(Math.round(result.altarHp)).padStart(5)}/${result.altarMaxHp}`,
      `kills ${String(result.kills).padStart(3)}`,
      `t ${String(result.seconds).padStart(3)}s`,
      `req ${String(forecast.requiredDps).padStart(6)}`,
      `plan ${String(plan).padStart(6)}`,
      `x${ratio.toFixed(2)}`.padEnd(6),
      arc.finale ? `BOSS ${nightData(night).bossId}` : arc.peaksAct ? "peak night" : "",
      built.length ? `built ${built.join(",")}` : "",
    ].join("  "),
  );
  if (result.outcome === "rout") {
    // a rout does not advance the day; the auto-player retries the same night once more
    const retry = new NightSim(nightSetup(save));
    nightPolicy(retry);
    const second = retry.result();
    applyNightResult(save, second);
    rows.push(`        retry: ${second.outcome}`);
    if (second.outcome === "rout") {
      rows.push(`        (stuck: the ward has no more power to buy at this dawn)`);
      break;
    }
  }
}

console.log(`ward: nights ${from}-${to} · acts ${ACTS.length} · boss nights ${BOSS_NIGHTS.join(", ")}`);
console.log("");
console.log(rows.join("\n"));
console.log("");
console.log(
  `cleared ${cleared}/${to - from + 1} · routs ${routs} · night ${save.night} · day ${save.day} · ` +
    `ward hall ${save.buildings.ward_hall} · buildings ${Object.values(save.buildings).reduce((a, b) => a + b, 0)}`,
);
console.log(
  `heroes ${squadFor(save)
    .map((h) => `${h.name} L${h.level}`)
    .join(", ")}`,
);
if (walls.length) console.log(`walls: ${walls.join(" ")}`);
