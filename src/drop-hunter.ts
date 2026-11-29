import { simulateAgainstMob, type CombatBuildInput, type MobCombatResult } from "./combat-calc.js";
import { loadJson, saveJson } from "./session-model.js";
import type { GuideMapEntry, MobRecord, SkillRecord, StorageLike } from "./types.js";

export interface DropMappingEntry {
  itemId: number;
  mobIds: number[];
  updatedAt: number;
}

export interface DropMapRecommendation {
  mapId: number;
  mapName: string;
  street: string;
  score: number;
  targetMobCount: number;
  totalSpawns: number;
  targetSharePct: number;
  spatialDensity: number | null;
  bestTargetMob: {
    mobId: number;
    name: string;
    level: number;
    count: number;
    combat: MobCombatResult;
  };
  matchingMobs: Array<{
    mobId: number;
    name: string;
    count: number;
    hitRatePct: number;
    avgTtkSec: number;
  }>;
  estTargetKillsPerHr: number;
}

export function slugifyItemName(name: string): string {
  return String(name || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildItemLookupUrls(itemId: number, itemName?: string): { henesys: string; meowdb: string } {
  const id = Math.max(1, Math.floor(Number(itemId) || 0));
  const cleanName = String(itemName || "").trim();
  const slug = cleanName ? slugifyItemName(cleanName) : "";
  return {
    henesys: slug ? `https://henesys.gg/items/${slug}` : "https://henesys.gg/items",
    meowdb: `https://meowdb.com/msclassic/item-db?search=${encodeURIComponent(cleanName || String(id))}`,
  };
}

const SEARCH_ALIAS_MAP: Readonly<Record<string, string[]>> = Object.freeze({
  att: ["attack", "att", "wa"],
  atk: ["attack", "att", "wa"],
  wa: ["weapon attack", "attack", "att", "wa"],
  ma: ["magic attack", "ma", "matk"],
  matk: ["magic attack", "ma", "matk"],
  gfa: ["gloves attack", "gloves for att"],
  "60%": ["60%", "60", "intermediate"],
  "10%": ["10%", "10", "greater"],
  "100%": ["100%", "100", "lesser"],
  "70%": ["70%", "70"],
  "30%": ["30%", "30"],
  steely: ["steely"],
});

/** Multi-token MapleStory item search (matches e.g. "gloves att 60%" -> "Gloves Attack Scroll: Intermediate"). */
export function matchesItemSearch(query: string, itemId: number, name: string, extraTerms = ""): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (String(itemId) === q) return true;
  const hay = `${name} ${extraTerms}`.toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((tok) => {
    if (hay.includes(tok)) return true;
    const alts = SEARCH_ALIAS_MAP[tok] || (tok.endsWith("%") ? SEARCH_ALIAS_MAP[tok] : SEARCH_ALIAS_MAP[`${tok}%`]);
    return Boolean(alts && alts.some((alt) => hay.includes(alt)));
  });
}

/**
 * Ranks every OSMS hunting map containing any of the target dropping monsters
 * using the player's synced Build & Combat TTK/Hit %, Target Mob Spawn Share %, and Spatial Density.
 */
export function rankMapsForDrop(
  mobIds: readonly number[],
  guideMaps: readonly GuideMapEntry[],
  mobs: Record<number, MobRecord>,
  buildInput: CombatBuildInput,
  skill: SkillRecord | null | undefined
): DropMapRecommendation[] {
  const targetSet = new Set<number>(mobIds.filter((id) => Number.isFinite(id) && id > 0));
  if (targetSet.size === 0) return [];

  const simCache = new Map<number, MobCombatResult>();
  const getSim = (mobId: number): MobCombatResult | null => {
    if (simCache.has(mobId)) return simCache.get(mobId)!;
    const m = mobs[mobId];
    if (!m) return null;
    const res = simulateAgainstMob(buildInput, mobId, m, skill);
    simCache.set(mobId, res);
    return res;
  };

  const results: DropMapRecommendation[] = [];
  for (const gm of guideMaps) {
    const mapId = gm.mapId ?? gm.id;
    if (mapId == null || !Array.isArray(gm.mobs)) continue;
    const matches = gm.mobs.filter((m) => targetSet.has(m.id));
    if (matches.length === 0) continue;

    let targetMobCount = 0;
    let bestTargetMob: DropMapRecommendation["bestTargetMob"] | null = null;
    const matchingMobs: DropMapRecommendation["matchingMobs"] = [];

    for (const m of matches) {
      const sim = getSim(m.id);
      if (!sim) continue;
      targetMobCount += m.count;
      matchingMobs.push({
        mobId: m.id,
        name: m.name,
        count: m.count,
        hitRatePct: sim.hitRatePct,
        avgTtkSec: sim.avgTtkSec,
      });
      if (!bestTargetMob || m.count > bestTargetMob.count || (m.count === bestTargetMob.count && sim.avgTtkSec < bestTargetMob.combat.avgTtkSec)) {
        bestTargetMob = { mobId: m.id, name: m.name, level: m.level, count: m.count, combat: sim };
      }
    }
    if (!bestTargetMob || targetMobCount <= 0) continue;

    const totalSpawns = Math.max(targetMobCount, gm.totalSpawns || targetMobCount);
    const targetShare = targetMobCount / totalSpawns;
    const targetSharePct = Math.round(targetShare * 100);
    const density = gm.spatialDensity ?? null;

    // Transparent 0-100 Drop Farm Score:
    // - Kill Speed & Accuracy (up to 40 pts): fast TTK + high Hit %
    // - Target Mob Purity / Share (up to 30 pts): 100% pure target map = 30 pts
    // - Target Spawn Density & Count (up to 30 pts)
    const ttk = Math.max(0.5, bestTargetMob.combat.avgTtkSec);
    const hitFrac = Math.max(0, Math.min(1, bestTargetMob.combat.hitRatePct / 100));
    const speedPts = Math.min(40, Math.round((40 * hitFrac) / (1 + Math.max(0, ttk - 1.2) * 0.28)));
    const purityPts = Math.round(targetShare * 30);
    const densityFactor = density !== null ? Math.min(1, (density * targetShare) / 14) : Math.min(1, targetMobCount / 22);
    const densityPts = Math.round(densityFactor * 30);
    const score = Math.max(0, Math.min(100, speedPts + purityPts + densityPts));

    // Rough effective target kills/hr combining TTK + movement/respawn overhead (~2.2s avg travel)
    const cycleSec = ttk + (density !== null ? Math.max(0.9, 6.5 / Math.max(1, density * targetShare)) : 2.5);
    const estTargetKillsPerHr = hitFrac > 0.05 ? Math.round((3600 / cycleSec) * targetShare) : 0;

    results.push({
      mapId,
      mapName: gm.name,
      street: gm.street || "Maple World",
      score,
      targetMobCount,
      totalSpawns,
      targetSharePct,
      spatialDensity: density,
      bestTargetMob,
      matchingMobs,
      estTargetKillsPerHr,
    });
  }

  results.sort((a, b) => b.score - a.score || b.estTargetKillsPerHr - a.estTargetKillsPerHr || b.targetMobCount - a.targetMobCount);
  return results;
}

/** Persists user-entered Item -> Dropping Monsters associations (guided manual entry, zero scraping). */
export class DropHunterStore {
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private mappings: Record<number, DropMappingEntry> = {};

  constructor(opts: { storage?: StorageLike | null; key?: string } = {}) {
    this.storage = opts.storage ?? null;
    this.key = opts.key ?? "ms_drop_hunter_v1";
    this.load();
  }

  private load(): void {
    const saved = loadJson<Record<number, DropMappingEntry> | null>(this.storage, this.key, null);
    if (saved && typeof saved === "object") this.mappings = saved;
  }

  private save(): void {
    saveJson(this.storage, this.key, this.mappings);
  }

  public getMobIds(itemId: number): number[] {
    return [...(this.mappings[itemId]?.mobIds || [])];
  }

  public addMobToItem(itemId: number, mobId: number): number[] {
    const cur = new Set(this.getMobIds(itemId));
    if (Number.isFinite(mobId) && mobId > 0) cur.add(Math.floor(mobId));
    const list = [...cur];
    this.mappings[itemId] = { itemId, mobIds: list, updatedAt: Date.now() };
    this.save();
    return list;
  }

  public removeMobFromItem(itemId: number, mobId: number): number[] {
    const list = this.getMobIds(itemId).filter((id) => id !== mobId);
    if (list.length === 0) delete this.mappings[itemId];
    else this.mappings[itemId] = { itemId, mobIds: list, updatedAt: Date.now() };
    this.save();
    return list;
  }
}
