export const DEFAULT_DB = "https://osmsdataexplorer.com/data/current/";
export const AUTO_PAUSE_IDLE_MS = 15_000;
export const ROLLING_WINDOW_MS = 5 * 60 * 1000;
export const MAX_CLASSIC_LEVEL = 100;

/** Classic MapleStory NPC shop buy prices for common Use consumables (mesos/unit). */
export const CONSUMABLE_SHOP_PRICES: Readonly<Record<number, number>> = Object.freeze({
  2000000: 50,    // Red Potion
  2000001: 160,   // Orange Potion
  2000002: 320,   // White Potion
  2000003: 200,   // Blue Potion
  2000004: 2000,  // Elixir
  2000005: 5000,  // Power Elixir
  2000006: 620,   // Mana Elixir
  2000007: 55,    // Red Pill
  2000008: 170,   // Orange Pill
  2000009: 340,   // White Pill
  2000010: 220,   // Blue Pill
  2000011: 650,   // Mana Elixir Pill
  2001000: 1100,  // Watermelon
  2001001: 2300,  // Ice Cream Pop
  2001002: 1650,  // Pure Water
  2002000: 500,   // Warrior Potion
  2002001: 500,   // Sniper Potion
  2002002: 500,   // Dexterity Potion
  2002003: 500,   // Magic Potion
  2002004: 400,   // Speed Potion
  2002005: 550,   // Warrior Pill
  2002006: 550,   // Sniper Pill
  2002007: 550,   // Dexterity Pill
  2002008: 550,   // Magic Pill
  2002009: 450,   // Speed Pill
  2010000: 30,    // Apple
  2010001: 100,   // Meat
  2010002: 50,    // Egg
  2010003: 100,   // Orange
  2010004: 310,   // Lemon
  2010005: 310,   // Lemon / Honey
  2020000: 150,   // Salad
  2020001: 300,   // Fried Chicken
  2020002: 400,   // Cake
  2020003: 450,   // Pizza
  2020004: 450,   // Hamburger
  2020005: 500,   // Hotdog
  2020006: 600,   // Hotdog Supreme
  2020007: 1100,  // Unagi
  2020008: 1650,  // Pure Water
  2020012: 4500,  // Melting Cheese
  2020013: 5600,  // Reindeer Milk
  2020014: 5200,  // Sunrise Dew
  2020015: 10200, // Sunset Dew
  2022000: 1650,  // Spring Water
  2022003: 1100,  // Unagi
  2030000: 400,   // Return Scroll - Nearest Town
  2030001: 500,   // Return Scroll - Lith Harbor
  2030002: 500,   // Return Scroll - Ellinia
  2030003: 500,   // Return Scroll - Perion
  2030004: 500,   // Return Scroll - Henesys
  2030005: 500,   // Return Scroll - Kerning City
  2030006: 500,   // Return Scroll - Sleepywood
  2120000: 30,    // Pet Food
});

/** Resolves effective unit cost for a consumable: user override -> Classic shop price -> 2x NPC sell fallback. */
export function resolveConsumableUnitCost(
  itemId: number,
  customCosts: Readonly<Record<number, number>>,
  catalogItems: Readonly<Record<number, { price: number | null }>>
): number {
  const custom = customCosts[itemId];
  if (typeof custom === "number" && Number.isFinite(custom) && custom >= 0) return Math.round(custom);
  const shop = CONSUMABLE_SHOP_PRICES[itemId];
  if (typeof shop === "number") return shop;
  const sell = catalogItems[itemId]?.price;
  if (typeof sell === "number" && sell > 0) return Math.round(sell * 2);
  return 0;
}

/**
 * Verified MapleStory Classic World EXP-to-next-level table (Levels 1 -> 100).
 * Entry index N holds the EXP required to advance from level N to N+1.
 */
export const CLASSIC_EXP_TABLE: readonly number[] = Object.freeze([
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
]);

/** Classic Explorer classes present in MapleStory Classic World. */
export const JOB_NAMES: Readonly<Record<number, string>> = Object.freeze({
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
});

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
