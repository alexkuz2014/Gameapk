import { BOSS_BY_ID, ENEMY_BY_ID, nightData } from "../content";
import { Rng } from "./rng";

export interface SpawnSpec {
  enemy: string;
  hp: number;
  atk: number;
  boss: boolean;
  /** Seconds after the wave starts. */
  at: number;
}

export interface WavePlan {
  index: number;
  spawns: SpawnSpec[];
  durationMs: number;
  intervalMs: number;
}

/**
 * Read a night's authored waves into spawn timelines. The data package already
 * carries per-unit HP/ATK for the night (enemies.json is the unscaled template),
 * so the director only decides *order* and *spacing* — never the numbers.
 */
export function planNight(night: number, seed: number): WavePlan[] {
  const data = nightData(night);
  const rng = new Rng(seed);

  return data.waves.map((wave) => {
    const pools = wave.units.map((u) => ({ ...u, left: u.count }));
    const order: typeof wave.units = [];
    // Interleave the unit types so a mixed wave pulses instead of arriving in blocks.
    let guard = 400;
    while (pools.some((p) => p.left > 0) && guard-- > 0) {
      for (const pool of pools) {
        if (pool.left <= 0) continue;
        order.push(pool);
        pool.left -= 1;
      }
    }

    const spawns: SpawnSpec[] = [];
    const interval = wave.spawnIntervalMs / 1000;
    let normalIndex = 0;
    for (const unit of order) {
      const isBoss = !!(unit as { isBoss?: boolean }).isBoss;
      const at = isBoss ? (wave.waveDurationMs / 1000) * 0.4 : normalIndex * interval + rng.range(0, 0.35);
      if (!isBoss) normalIndex++;
      spawns.push({ enemy: unit.enemyId, hp: unit.hpEach, atk: unit.atkEach, boss: isBoss, at: Math.round(at * 100) / 100 });
    }
    spawns.sort((a, b) => a.at - b.at);
    return { index: wave.index, spawns, durationMs: wave.waveDurationMs, intervalMs: wave.spawnIntervalMs };
  });
}

export interface NightForecast {
  night: number;
  act: number;
  actName: string;
  requiredDps: number;
  peakWaveHp: number;
  totalHp: number;
  enemyCount: number;
  bossName: string | null;
  bossHp: number;
  bossReadable: string | null;
  waves: number;
}

/** The briefing numbers, taken straight from the data package's own maths. */
export function forecastNight(night: number): NightForecast {
  const data = nightData(night);
  const boss = data.bossId ? BOSS_BY_ID[data.bossId] : undefined;
  const enemyCount = data.waves.reduce((sum, w) => sum + w.agentCount, 0);
  return {
    night: data.id,
    act: data.act,
    actName: data.actName,
    requiredDps: data.requiredDps,
    peakWaveHp: data.peakWaveHp,
    totalHp: data.totalEnemyHp,
    enemyCount,
    bossName: boss?.name ?? null,
    bossHp: data.bossHp ?? 0,
    bossReadable: boss?.readable ?? null,
    waves: data.waves.length,
  };
}

export function splitMechanic(bossId: string): { splitAt: number; count: number } | null {
  const kit = BOSS_BY_ID[bossId];
  const mech = kit?.mechanic as { id?: string; trigger?: string; effect?: string; healOnAltar?: number } | undefined;
  if (!mech || mech.id !== "split") return null;
  const match = /(\d+)/.exec(mech.effect ?? "");
  const count = match ? Number(match[1]) : 3;
  const threshold = /hp_below_([\d.]+)/.exec(mech.trigger ?? "");
  return { splitAt: threshold ? Number(threshold[1]) : 0.5, count };
}

export function enemyTemplate(id: string) {
  return ENEMY_BY_ID[id];
}
