/**
 * Arc check — the bar the progression seam has to move.
 *
 * Runs the greedy auto-player across all 30 nights and prints, per night, the DPS
 * the night demands against the DPS the ward can actually field, with the wall
 * marked. Nights past a wall are projected: the auto-player keeps building as if
 * it had advanced, so the curve is complete even where the ward cannot follow.
 *
 *   npm run arc             full 30-night read
 *   npm run arc -- --gate   fail (exit 1) if the wall moved EARLIER than the baseline
 *   npm run arc -- 10 20    a window (no gate)
 *
 * Exit code is 0 for a plain read, even with walls: a wall is a measurement.
 */
import fs from "node:fs";
import path from "node:path";
import { NIGHTS, nightData } from "../src/content";
import { NightSim, type NightResult } from "../src/sim/night";
import { newSave } from "../src/save/schema";
import { ACTS, arcProgress } from "../src/meta/arc";
import {
  affordableTowerDps,
  applyNightResult,
  forecastFor,
  nightSetup,
  squadDps,
  squadFor,
} from "../src/meta/ward";
import { dawnPolicy, nightPolicy } from "./autoplay";

const argv = process.argv.slice(2);
const GATE = argv.includes("--gate");
const nums = argv.map(Number).filter((n) => Number.isFinite(n));
const from = nums[0] ?? 1;
const to = nums[1] ?? NIGHTS.length;

interface Row {
  night: number;
  outcome: NightResult["outcome"];
  altar: string;
  required: number;
  planned: number;
  ratio: number;
  boss: boolean;
  peak: boolean;
  opener: boolean;
  stuck: boolean;
  built: string;
}

const save = newSave(0, 20261223);
const rows: Row[] = [];
let lastClear = 0;

for (let night = from; night <= to; night++) {
  save.night = night;
  const arc = arcProgress(night);
  const built = dawnPolicy(save);
  const forecast = forecastFor(save);

  const playOnce = (): NightResult => {
    const sim = new NightSim(nightSetup(save));
    nightPolicy(sim);
    return sim.result();
  };

  let result = playOnce();
  if (result.outcome === "rout") {
    // one honest retry, exactly as the game allows
    const retry = playOnce();
    if (retry.outcome !== "rout") result = retry;
  }

  const planned = squadDps(save) + affordableTowerDps(save);
  let stuck = result.outcome === "rout";
  rows.push({
    night,
    outcome: result.outcome,
    altar: `${Math.round(result.altarHp)}/${result.altarMaxHp}`,
    required: forecast.requiredDps,
    planned,
    ratio: planned / Math.max(1, forecast.requiredDps),
    boss: arc.finale,
    peak: arc.peaksAct,
    opener: arc.opensAct,
    stuck,
    built: built.join(","),
  });
  applyNightResult(save, result);
  if (result.outcome === "clear") lastClear = night;
  if (stuck) {
    // measurement only: the game would hold the player here. Keep building and
    // walk the rest of the curve so the table is complete.
    save.night += 1;
  }
}

const wall = rows.find((r) => r.stuck) ?? null;
const fmt = (n: number, w = 0) => n.toFixed(w).padStart(6);
const pad = (s: string, n: number) => s.padEnd(n);

console.log("");
console.log("Last Ward — arc check (greedy auto-player, seed 20261223)");
console.log("");
console.log(
  ` ${pad("night", 5)} ${pad("act", 4)} ${pad("outcome", 8)} ${pad("altar", 10)} ${pad("req", 7)} ${pad("plan", 7)} ${pad("ratio", 7)}  note`,
);
console.log(" " + "-".repeat(78));
for (const r of rows) {
  const note = [
    r.opener ? "act opens" : "",
    r.boss ? `BOSS ${nightData(r.night).bossId}` : r.peak ? "peak night" : "",
    r.stuck ? "WALL" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  console.log(
    ` ${pad(String(r.night), 5)} ${pad(String(arcProgress(r.night).act.act), 4)} ${pad(r.outcome, 8)} ${pad(r.altar, 10)} ${fmt(r.required)} ${fmt(r.planned)} ${r.ratio.toFixed(2).padStart(7)}  ${note}`,
  );
}

const peaks = ACTS.map((act) => {
  const actRows = rows.filter((r) => act.nights.includes(r.night) && !r.boss);
  const peak = actRows.reduce<Row | null>((best, r) => (!best || r.ratio < best.ratio ? r : best), null);
  return peak ? `act ${act.act} → night ${peak.night} (x${peak.ratio.toFixed(2)})` : `act ${act.act} → n/a`;
});

console.log("");
const cleared = rows.filter((r) => r.outcome === "clear").length;
const held = rows.filter((r) => r.outcome === "held").length;
const routed = rows.filter((r) => r.outcome === "rout").length;
console.log(
  `clears ${cleared} · held ${held} · routs ${routed} · furthest clear night ${lastClear} · ` +
    `ward hall ${save.buildings.ward_hall} · buildings ${Object.values(save.buildings).reduce((a, b) => a + b, 0)}`,
);
console.log(`heroes ${squadFor(save).map((h) => `${h.name} L${h.level}`).join(", ")}`);
console.log(wall ? `WALL: night ${wall.night} (${nightData(wall.night).actName}) plan ${wall.planned} vs req ${wall.required} = x${wall.ratio.toFixed(2)}` : "WALL: none — the ward cleared every night");
console.log(`tightest night per act: ${peaks.join(" · ")}`);

if (GATE) {
  const baselinePath = path.join(process.cwd(), "tools", "arc-baseline.json");
  const baseline = fs.existsSync(baselinePath)
    ? (JSON.parse(fs.readFileSync(baselinePath, "utf8")) as { wallNight: number | null; note?: string })
    : { wallNight: null as number | null };
  const current = wall ? wall.night : null;
  const worse =
    current !== null && (baseline.wallNight === null ? false : current < baseline.wallNight);
  console.log("");
  console.log(
    `gate: baseline wall ${baseline.wallNight ?? "none"} · current ${current ?? "none"} → ` +
      (worse ? "FAIL (wall moved earlier)" : current !== null && (baseline.wallNight === null || current > baseline.wallNight) ? "IMPROVED (update tools/arc-baseline.json)" : "ok"),
  );
  if (worse || (baseline.wallNight === null && current !== null)) process.exit(1);
}
