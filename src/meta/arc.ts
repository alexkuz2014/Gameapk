import { ACT_NAMES, LAST_NIGHT, NIGHTS, nightData } from "../content";
import type { NightData } from "../content/schema";

/**
 * The arc, derived from the data package — no numbers invented here.
 *
 * nights.json carries `act` (1..6), `actName`, `isBossNight` and `bossId`, so act
 * boundaries, act finales and the run end all fall out of the file. If a later wave
 * adds acts, this module needs no change.
 */

export interface ActInfo {
  act: number;
  name: string;
  first: number;
  last: number;
  bossNight: number | null;
  nights: number[];
}

export const ACTS: ActInfo[] = (() => {
  const byAct = new Map<number, NightData[]>();
  for (const night of NIGHTS) {
    const list = byAct.get(night.act) ?? [];
    list.push(night);
    byAct.set(night.act, list);
  }
  return [...byAct.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([act, nights]) => ({
      act,
      name: ACT_NAMES[String(act)] ?? nights[0].actName,
      first: nights[0].id,
      last: nights[nights.length - 1].id,
      bossNight: nights.find((n) => n.isBossNight)?.id ?? null,
      nights: nights.map((n) => n.id),
    }));
})();

export function actFor(night: number): ActInfo {
  const clamped = Math.max(1, Math.min(LAST_NIGHT, night));
  return ACTS.find((a) => clamped >= a.first && clamped <= a.last) ?? ACTS[ACTS.length - 1];
}

export interface ArcProgress {
  night: number;
  act: ActInfo;
  /** 1-based position inside the act. */
  nightInAct: number;
  nightsInAct: number;
  /** First night of an act: show the framing screen. */
  opensAct: boolean;
  /** Boss night (every act closes on one). */
  finale: boolean;
  /** Highest required DPS in the act, boss excluded — the night the ward is tested. */
  peaksAct: boolean;
  /** Night 30 cleared: the run is over and the Reckoning is the next door. */
  runEnd: boolean;
}

/**
 * A "peak" is the hardest non-boss night of its act measured by the data's own
 * `requiredDps`. Reading it from the file keeps the briefing honest when the
 * balance owner regenerates the curve.
 */
function isActPeak(data: NightData): boolean {
  if (data.isBossNight) return false;
  const siblings = NIGHTS.filter((n) => n.act === data.act && !n.isBossNight);
  if (!siblings.length) return false;
  const hardest = Math.max(...siblings.map((n) => n.requiredDps));
  return data.requiredDps === hardest;
}

export function arcProgress(night: number, nightsCleared = 0): ArcProgress {
  const data = nightData(night);
  const act = actFor(night);
  return {
    night: data.id,
    act,
    nightInAct: data.id - act.first + 1,
    nightsInAct: act.nights.length,
    opensAct: data.id === act.first,
    finale: data.isBossNight,
    peaksAct: isActPeak(data),
    runEnd: nightsCleared >= LAST_NIGHT,
  };
}

/** The one line an act opener shows. Written from the data's own act name + boss. */
export function actBanner(night: number): { title: string; line: string; bossName: string | null } {
  const act = actFor(night);
  const boss = act.bossNight ? nightData(act.bossNight).bossId : null;
  return {
    title: `Act ${act.act} — ${act.name}`,
    line: `${act.nights.length} nights. ${boss ? "It ends with something that has a name." : "The ward must hold."}`,
    bossName: boss,
  };
}

/** Boss nights across the whole arc, for the ward screen's progress ladder. */
export const BOSS_NIGHTS: number[] = NIGHTS.filter((n) => n.isBossNight).map((n) => n.id);

export const RUN_END_NIGHT = LAST_NIGHT;

/**
 * Hand-off point for the Reckoning. The progression seam owns prestige; this stays
 * a pure query so nothing here has to change when it lands.
 */
export interface ReckoningOffer {
  available: boolean;
  nightsCleared: number;
  actName: string;
  /** Filled by the progression seam; null until prestige exists. */
  ashesPreview: number | null;
}

export function reckoningOffer(nightsCleared: number, ashesPreview: number | null = null): ReckoningOffer {
  return {
    available: nightsCleared >= LAST_NIGHT,
    nightsCleared,
    actName: ACTS[ACTS.length - 1].name,
    ashesPreview,
  };
}
