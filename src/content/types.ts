/** Primitive content ids and the authored engine-side content (towers, powers). */

export type FactionId = "warrior" | "warlock" | "ranger" | "beast" | "blight";
export type HeroRole = "tank" | "dps" | "support" | "healer";

export const CURRENCIES = [
  "grain",
  "timber",
  "herbs",
  "silver",
  "antitoxin",
  "shards",
  "oil",
  "study",
] as const;
export type CurrencyId = (typeof CURRENCIES)[number];

export interface TowerDef {
  id: string;
  name: string;
  cost: number;
  costL2: number;
  kind: "damage" | "slow" | "block";
  range: number;
  dps?: number;
  critL2?: number;
  slowMul?: number;
  stunL2?: number;
  blockHp?: number;
  blockHpL2?: number;
  thorns?: number;
  desc: string;
}

export interface PowerDef {
  id: "flare" | "antitoxin";
  name: string;
  cooldown: number;
  radius?: number;
  desc: string;
}
