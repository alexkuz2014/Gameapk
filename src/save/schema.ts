import { CURRENCIES, type CurrencyId } from "../content/types";

export const SAVE_VERSION = 3;

export interface HeroSave {
  level: number;
  stars: number;
}

/** Per-hero loadout: slot id -> gear item id. The bag holds und equipped drops. */
export interface GearSave {
  equipped: Record<string, Record<string, string>>;
  bag: string[];
}

export interface SaveState {
  version: number;
  /** Stable seed for wave generation; never changes for a ward. */
  wardSeed: number;
  /** The night the ward is about to face. */
  night: number;
  /** Days survived = nights resolved with the Altar or the squad alive. */
  day: number;
  resources: Record<CurrencyId, number>;
  buildings: Record<string, number>;
  heroes: Record<string, HeroSave>;
  /** True when the night is resolved and the dawn screen has not been spent yet. */
  dawnPending: boolean;
  buildsThisDawn: number;
  stats: {
    runs: number;
    clears: number;
    held: number;
    routs: number;
    kills: number;
    bestNight: number;
    playSeconds: number;
  };
  /** Audit trail: per-currency totals, so income vs spending can be proven to close. */
  ledger: {
    earned: Partial<Record<CurrencyId, number>>;
    spent: Partial<Record<CurrencyId, number>>;
  };
  /** Research node ids bought from upgrades.json. Medicine survives a Reckoning. */
  research: string[];
  /** Relic id -> level (1..3). A duplicate drop upgrades the relic instead of wasting it. */
  relics: Record<string, number>;
  gear: GearSave;
  /** Ward-wide plague load, 0..100. Reduced with Herbs at dawn, never by elapsed time. */
  infection: number;
  /** Building id -> workers assigned. Each worker adds output; the Infirmary's relieve infection. */
  workers: Record<string, number>;
  /** Reckonings survived. Each one activates the next Echo card for the next run. */
  echo: number;
  ashes: number;
  ashNodes: string[];
  /**
   * Production above the stockpile cap, held until the next dawn you earn by playing.
   * Nothing here arrives with time; it waits for one more night.
   */
  crate: Partial<Record<CurrencyId, number>>;
  createdAt: number;
  updatedAt: number;
}

export function emptyResources(): Record<CurrencyId, number> {
  const out = {} as Record<CurrencyId, number>;
  for (const c of CURRENCIES) out[c] = 0;
  return out;
}

export function newSave(now: number, seed = 20261223): SaveState {
  return {
    version: SAVE_VERSION,
    wardSeed: seed >>> 0,
    night: 1,
    day: 0,
    resources: { ...emptyResources(), grain: 300, timber: 200, herbs: 20, silver: 40 },
    // A ward that already stands. The levels match the balance package's own
    // starting assumption (balance.csv night 1: ten building levels, heroes ~L3);
    // everything above that is bought at dawn, one crew at a time.
    buildings: {
      ward_hall: 1,
      granary: 2,
      sawpit: 2,
      herb_garden: 1,
      watchtower: 1,
      infirmary: 1,
      cellar: 0,
      workshop: 0,
      scriptorium: 0,
      barracks: 0,
    },
    heroes: { agnes: { level: 3, stars: 1 } },
    dawnPending: false,
    buildsThisDawn: 0,
    stats: { runs: 0, clears: 0, held: 0, routs: 0, kills: 0, bestNight: 0, playSeconds: 0 },
    ledger: { earned: {}, spent: {} },
    research: [],
    relics: {},
    gear: { equipped: { agnes: {} }, bag: [] },
    infection: 0,
    workers: {},
    echo: 0,
    ashes: 0,
    ashNodes: [],
    crate: {},
    createdAt: now,
    updatedAt: now,
  };
}

type Raw = Record<string, unknown>;

/**
 * Migration table. Each entry takes the shape of the previous version and returns
 * the next one. Adding a version means adding one function and bumping SAVE_VERSION.
 */
const MIGRATIONS: Record<number, (raw: Raw) => Raw> = {
  // v1 had no ledger; income could not be audited.
  1: (raw) => ({
    ...raw,
    version: 2,
    ledger: { earned: {}, spent: {} },
    buildsThisDawn: (raw.buildsThisDawn as number) ?? 0,
  }),
  // v2 had no research, gear, relics, workers, infection or Reckoning. A run in
  // progress migrates with an empty research tree and no plague load: nothing a
  // v2 build never tracked is invented for it.
  2: (raw) => ({
    ...raw,
    version: 3,
    research: [],
    relics: {},
    gear: { equipped: {}, bag: [] },
    infection: 0,
    workers: {},
    echo: (raw.echo as number) ?? 0,
    ashes: 0,
    ashNodes: [],
    crate: {},
  }),
};

export function migrate(raw: unknown): SaveState | null {
  if (!raw || typeof raw !== "object") return null;
  let data = { ...(raw as Raw) };
  let version = typeof data.version === "number" ? data.version : 1;
  while (version < SAVE_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) return null;
    data = step(data);
    version = typeof data.version === "number" ? data.version : version + 1;
  }
  if (version !== SAVE_VERSION) return null;
  // Defensive fill: a save from a build that knew fewer currencies still loads.
  const base = newSave(Date.now());
  const merged: SaveState = {
    ...base,
    ...(data as unknown as SaveState),
    resources: { ...emptyResources(), ...((data.resources as Record<CurrencyId, number>) ?? {}) },
    buildings: { ...base.buildings, ...((data.buildings as Record<string, number>) ?? {}) },
    heroes: { ...base.heroes, ...((data.heroes as Record<string, HeroSave>) ?? {}) },
    stats: { ...base.stats, ...((data.stats as SaveState["stats"]) ?? {}) },
    ledger: {
      earned: { ...(((data.ledger as SaveState["ledger"])?.earned) ?? {}) },
      spent: { ...(((data.ledger as SaveState["ledger"])?.spent) ?? {}) },
    },
    research: Array.isArray(data.research) ? (data.research as string[]) : [],
    relics: { ...((data.relics as Record<string, number>) ?? {}) },
    gear: {
      equipped: { ...(((data.gear as GearSave)?.equipped) ?? {}) },
      bag: Array.isArray((data.gear as GearSave)?.bag) ? (data.gear as GearSave).bag : [],
    },
    workers: { ...((data.workers as Record<string, number>) ?? {}) },
    ashNodes: Array.isArray(data.ashNodes) ? (data.ashNodes as string[]) : [],
    crate: { ...((data.crate as Partial<Record<CurrencyId, number>>) ?? {}) },
  };
  merged.version = SAVE_VERSION;
  return merged;
}
