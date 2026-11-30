import type { DropFilterKind } from "./types.js";

export const DEFAULT_DB = "https://osmsdataexplorer.com/data/current/";
export const AUTO_PAUSE_IDLE_MS = 15_000;
export const ROLLING_WINDOW_MS = 5 * 60 * 1000;
export const MAX_CLASSIC_LEVEL = 100;
export const DEFAULT_VALUABLE_DROP_MIN = 25_000;

export interface DropClassification {
  isEquip: boolean;
  isScroll: boolean;
  isOre: boolean;
  isValuable: boolean;
}

/**
 * Deterministic Classic MapleStory item-ID classification (zero hardcoded item lists).
 * - Equipment: 1,000,000 .. 1,999,999
 * - Scrolls:   2,040,000 .. 2,049,999
 * - Ores/Gems: 4,010,000 .. 4,029,999
 */
export function classifyItemDrop(
  itemId: number,
  unitValue = 0,
  minValuable = DEFAULT_VALUABLE_DROP_MIN
): DropClassification {
  const id = Math.floor(Number(itemId) || 0);
  return {
    isEquip: id >= 1_000_000 && id < 2_000_000,
    isScroll: id >= 2_040_000 && id < 2_050_000,
    isOre: id >= 4_010_000 && id < 4_030_000,
    isValuable: unitValue >= Math.max(1, minValuable),
  };
}

export function matchesDropFilter(
  itemId: number,
  filter: DropFilterKind,
  unitValue = 0,
  minValuable = DEFAULT_VALUABLE_DROP_MIN
): boolean {
  const c = classifyItemDrop(itemId, unitValue, minValuable);
  switch (filter) {
    case "equips":
      return c.isEquip;
    case "scrolls":
      return c.isScroll;
    case "ores":
      return c.isOre;
    case "valuable":
      return c.isValuable;
    case "all":
      return true;
  }
}

export const DROP_FILTER_LABELS: Readonly<Record<DropFilterKind, string>> = Object.freeze({
  equips: "Equipment",
  scrolls: "Scrolls",
  ores: "Ores & Gems",
  valuable: "Valuable Drops",
  all: "All Drops",
});

/**
 * Resolves effective unit cost for a consumable with zero hardcoded shop tables:
 * 1. User custom override (localStorage)
 * 2. Live external Market API price (when enabled & present)
 * 3. 0 (unpriced — prompts user to set price inline)
 */
export function resolveConsumableUnitCost(
  itemId: number,
  customCosts: Readonly<Record<number, number>>,
  marketPrices: Readonly<Record<number, { usual: number }>> = {}
): number {
  const custom = customCosts[itemId];
  if (typeof custom === "number" && Number.isFinite(custom) && custom >= 0) return Math.round(custom);
  const market = marketPrices[itemId]?.usual;
  if (typeof market === "number" && Number.isFinite(market) && market > 0) return Math.round(market);
  return 0;
}

/**
 * Verified MapleStory Classic World EXP-to-next-level table (Levels 1 -> 100).
 * Hydrated from `./data/classic-tables.json` in browser runtime; bundled fallback keeps Node tests offline-ready.
 */
export const CLASSIC_EXP_TABLE: number[] = [
  0,
  15, 34, 57, 92, 135, 372, 560, 840, 1242, 1716,
  2360, 3216, 4200, 5460, 7050, 8840, 11040, 13716, 16680, 20216,
  24402, 28980, 34320, 40512, 47216, 54900, 63666, 73080, 83720, 95700,
  108480, 122760, 138666, 155540, 174216, 194832, 216600, 240500, 266682, 294216,
  324240, 356916, 391160, 428280, 468450, 510420, 555680, 604416, 655200, 709716,
  748608, 789631, 832902, 878545, 926689, 977471, 1031036, 1087536, 1147132, 1209994,
  1276301, 1346242, 1420016, 1497832, 1579913, 1666492, 1757815, 1854143, 1955750, 2062925,
  2175973, 2295216, 2420993, 2553663, 2693603, 2841212, 2996910, 3161140, 3334370, 3517093,
  3709829, 3913127, 4127566, 4353756, 4592341, 4844001, 5109452, 5389449, 5684790, 11938059,
  25069923, 52646838, 110558359, 232172553, 487562361, 1023880958, 2150150011, 4515315023, 9482161548,
];

/** Classic Explorer classes present in MapleStory Classic World. */
export const JOB_NAMES: Record<number, string> = {
  0: "Beginner",
  100: "Swordman", 110: "Fighter", 111: "Crusader", 112: "Hero",
  120: "Page", 121: "White Knight", 122: "Paladin",
  130: "Spearman", 131: "Dragon Knight", 132: "Dark Knight",
  200: "Magician", 210: "F/P Wizard", 211: "F/P Mage", 212: "F/P Arch Mage",
  220: "I/L Wizard", 221: "I/L Mage", 222: "I/L Arch Mage",
  230: "Cleric", 231: "Priest", 232: "Bishop",
  300: "Archer", 310: "Hunter", 311: "Ranger", 312: "Bowmaster",
  320: "Crossbowman", 321: "Sniper", 322: "Marksman",
  400: "Rogue", 410: "Assassin", 411: "Hermit", 412: "Night Lord",
  420: "Bandit", 421: "Chief Bandit", 422: "Shadower",
};

/** Optional browser-time hydration from static `data/classic-tables.json`. */
export async function loadClassicTables(url = "./data/classic-tables.json"): Promise<boolean> {
  if (typeof fetch !== "function") return false;
  try {
    const res = await fetch(url);
    if (!res.ok) return false;
    const data = (await res.json()) as { expTable?: number[]; jobs?: Record<string, string> };
    if (Array.isArray(data.expTable) && data.expTable.length >= 90) {
      CLASSIC_EXP_TABLE.splice(0, CLASSIC_EXP_TABLE.length, ...data.expTable.map((n) => Number(n) || 0));
    }
    if (data.jobs && typeof data.jobs === "object") {
      for (const [k, v] of Object.entries(data.jobs)) {
        const id = Number(k);
        if (Number.isFinite(id) && typeof v === "string" && v) JOB_NAMES[id] = v;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Minimum Classic World character level required for a given Explorer job ID. */
export function minLevelForJob(jobId: number): number {
  const id = Number(jobId) || 0;
  if (id <= 0) return 1;
  const adv = id % 10;
  if (adv >= 2) return 120;
  if (adv === 1) return 70;
  if (id % 100 !== 0) return 30;
  return id === 200 ? 8 : 10;
}

/** Job `[id, name]` entries eligible at the specified character level. */
export function eligibleJobsForLevel(level: number): Array<[string, string]> {
  const lv = Math.max(1, Number(level) || 1);
  return Object.entries(JOB_NAMES).filter(([id]) => minLevelForJob(Number(id)) <= lv);
}

/** Steps a known job ID down its class branch if level is below its requirement. */
export function normalizeJobForLevel(jobId: number, level: number): number {
  const id = Number(jobId) || 0;
  const lv = Math.max(1, Number(level) || 1);
  if (!(id in JOB_NAMES) || minLevelForJob(id) <= lv) return id;
  for (const cand of [
    Math.floor(id / 10) * 10 + 1,
    Math.floor(id / 10) * 10,
    Math.floor(id / 100) * 100,
    0,
  ]) {
    if (cand in JOB_NAMES && minLevelForJob(cand) <= lv) return cand;
  }
  return 0;
}

export function requireEl(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el;
}

export function formatCompact(n: number): string {
  const v = Number(n || 0);
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}${(abs / 1_000).toFixed(1)}k`;
  return `${sign}${Math.round(abs).toLocaleString()}`;
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${hrs}:${mins}:${secs}`;
}

/** Formats duration concisely as e.g. `18h 42m`, `45m`, or `<1m`. */
export function formatDurationShort(ms: number): string {
  const totalMins = Math.max(0, Math.round(ms / 60_000));
  if (totalMins < 1) return ms > 0 ? "<1m" : "0m";
  if (totalMins < 60) return `${totalMins}m`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

/** Local YYYY-MM-DD calendar day key for daily rollups & trend charts. */
export function isoDay(ts = Date.now()): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function base64ToBytes(b64: string): Uint8Array {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return new Uint8Array(0);
  }
}
