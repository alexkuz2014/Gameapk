/**
 * Does the number the briefing prints match the wave the player actually faces?
 *
 * `requiredDps` is authored per night and `npm run arc` shows the auto-player clears
 * it, but neither reads the shipped wave table back: a night can advertise 4,200 while
 * its peak wave carries 140,335 HP, and the auto-player — being far above the arc —
 * will never notice. This reads the waves the night runs, computes the throughput they
 * demand, and holds the advertised figure to within 1% of it.
 *
 *   npm run arc:audit      exit 1 on any night that advertises the wrong number
 */
import { NIGHTS, nightData } from "../src/content";

const TOLERANCE = 0.01;

const waveHp = (units: { count: number; hpEach: number | null }[]) =>
  units.reduce((sum, u) => sum + (u.hpEach ?? 0) * (u.count ?? 0), 0);

function peakWave(n: number) {
  const data = nightData(n);
  let best = { index: 0, hp: 0, seconds: 0 };
  for (const wave of data.waves) {
    const hp = waveHp(wave.units);
    if (hp > best.hp) best = { index: wave.index, hp, seconds: wave.waveDurationMs / 1000 };
  }
  return best;
}

/** The boss's own body: it must sit inside a wave at its full HP, or the night hides it. */
function bossBody(n: number) {
  const data = nightData(n);
  for (const wave of data.waves) {
    for (const unit of wave.units) {
      if ((unit as { isBoss?: boolean }).isBoss === true) return { wave: wave.index, hp: unit.hpEach ?? 0 };
    }
  }
  return null;
}

// The safety factor is not in the shipped data, so take it from the authored nights,
// where requiredDps was derived from the wave and both numbers are settled. Night 5 is
// hand-tuned against its own wave count and is left out of the average.
const FROZEN = [1, 2, 3, 4];
const factors = FROZEN.map((n) => {
  const peak = peakWave(n);
  return (nightData(n).requiredDps * peak.seconds) / peak.hp;
});
const spread = Math.max(...factors) - Math.min(...factors);
if (spread > 0.02) {
  console.error(`nights 1-4 disagree on the DPS safety factor by ${(spread * 100).toFixed(1)}%`);
  process.exit(1);
}
const SAFETY = factors.reduce((a, b) => a + b, 0) / factors.length;

console.log(`Last Ward — advertised vs delivered demand (safety x${SAFETY.toFixed(3)}, tolerance ${TOLERANCE * 100}%)`);
console.log("");
console.log(" night  act  boss  advertised  peak-wave hp  delivered  delta");

const problems: string[] = [];
for (const night of NIGHTS) {
  const peak = peakWave(night.id);
  const delivered = (peak.hp / peak.seconds) * SAFETY;
  const advertised = night.requiredDps;
  const delta = delivered / advertised - 1;
  // Nights 1-5 are the played slice: they are frozen, so a gap there is reported for
  // the data owner, not treated as a broken build.
  const frozen = night.id <= 5;
  if (!frozen && Math.abs(delta) > TOLERANCE) {
    problems.push(
      `night ${night.id}: advertises ${advertised} DPS, its peak wave (${Math.round(peak.hp)} HP, wave ${peak.index}) demands ${Math.round(delivered)}`,
    );
  }
  if (night.isBossNight) {
    const body = bossBody(night.id);
    if (!body) problems.push(`night ${night.id} is a boss night with no boss in its waves`);
    else if (body.hp !== night.bossHp) {
      problems.push(`night ${night.id} advertises bossHp ${night.bossHp} but wave ${body.wave} carries ${body.hp}`);
    }
  }
  const flag = Math.abs(delta) > TOLERANCE ? (frozen ? "  <-- frozen slice, informational" : "  <-- MISMATCH") : "";
  console.log(
    ` ${String(night.id).padStart(5)}  ${String(night.act).padStart(3)}  ${night.isBossNight ? "yes " : "  - "}  ${String(advertised).padStart(10)}  ${String(Math.round(peak.hp)).padStart(13)}  ${String(Math.round(delivered)).padStart(9)}  ${(delta * 100).toFixed(1).padStart(5)}%${flag}`,
  );
}

console.log("");
if (problems.length) {
  console.error("the briefing and the night disagree:");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
const boss = NIGHTS.filter((n) => n.isBossNight);
console.log(
  `every authored night delivers what it advertises (${NIGHTS.length - FROZEN.length - 1} nights, ${boss.length} boss nights: ${boss.map((n) => n.id).join(", ")})`,
);
for (const n of [1, 2, 3, 4, 5]) {
  const peak = peakWave(n);
  if (Math.abs(peak.hp - nightData(n).peakWaveHp) > 1) {
    console.log(
      `note: night ${n}'s data field peakWaveHp is ${nightData(n).peakWaveHp}, its heaviest wave is ${Math.round(peak.hp)} — frozen slice, left alone`,
    );
  }
}
