import type { MarketPriceEntry } from "./market-source.js";
import type { ItemRecord, MobRecord } from "./types.js";

/**
 * Shared item & monster search/resolution layer used across Drop Finder,
 * Portfolio, Build & Combat, and Challenge Customizer.
 * Eliminates duplicated datalist builders and substring matchers.
 */

export interface MergedCatalogItem {
  id: number;
  name: string;
  cat: string;
  fmUsual: number;
  npcPrice: number;
  successRate?: number;
  searchTerms: string;
}

export interface ResolvedMob {
  id: number;
  name: string;
  level?: number;
}

const SEARCH_ALIAS_MAP: Readonly<Record<string, readonly string[]>> = Object.freeze({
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

/** Multi-token MapleStory search (matches e.g. "gloves att 60%" -> "Gloves Attack Scroll: Intermediate"). */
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

/** Merges OSMS items (including scrolls) with optional Cozy Markets FM catalog by game item ID. */
export function buildMergedItemCatalog(
  items: Readonly<Record<number, ItemRecord>>,
  marketPrices: Readonly<Record<number, MarketPriceEntry>> = {}
): Map<number, MergedCatalogItem> {
  const out = new Map<number, MergedCatalogItem>();
  for (const [idStr, it] of Object.entries(items)) {
    const id = Number(idStr);
    if (!Number.isFinite(id) || id <= 0 || !it?.name) continue;
    const m = marketPrices[id];
    out.set(id, {
      id,
      name: it.name,
      cat: it.cat || "",
      fmUsual: m?.usual || 0,
      npcPrice: typeof it.price === "number" && it.price > 0 ? it.price : 0,
      ...(typeof it.successRate === "number" ? { successRate: it.successRate } : {}),
      searchTerms: `${it.searchTerms || ""} ${m?.name || ""}`.trim(),
    });
  }
  for (const [idStr, m] of Object.entries(marketPrices)) {
    const id = Number(idStr);
    if (!Number.isFinite(id) || id <= 0) continue;
    const existing = out.get(id);
    if (existing) {
      existing.fmUsual = m.usual || existing.fmUsual;
      if (m.name && !existing.searchTerms.toLowerCase().includes(m.name.toLowerCase())) {
        existing.searchTerms = `${existing.searchTerms} ${m.name}`.trim();
      }
    } else if (m.name) {
      out.set(id, {
        id,
        name: m.name,
        cat: "",
        fmUsual: m.usual || 0,
        npcPrice: 0,
        searchTerms: m.name,
      });
    }
  }
  return out;
}

export function searchMergedItems(
  merged: ReadonlyMap<number, MergedCatalogItem>,
  query: string,
  limit = 10
): MergedCatalogItem[] {
  const q = query.trim().toLowerCase();
  const list = [...merged.values()];
  if (q.length >= 2) {
    return list
      .filter((it) => matchesItemSearch(q, it.id, it.name, it.searchTerms))
      .sort((a, b) => (b.fmUsual > 0 ? 1 : 0) - (a.fmUsual > 0 ? 1 : 0) || b.fmUsual - a.fmUsual || a.name.length - b.name.length)
      .slice(0, limit);
  }
  return list
    .filter((it) => it.fmUsual > 0)
    .sort((a, b) => b.fmUsual - a.fmUsual)
    .slice(0, Math.min(6, limit));
}

export function resolveItemFromQuery(
  raw: string,
  items: Readonly<Record<number, ItemRecord>>,
  marketPrices: Readonly<Record<number, MarketPriceEntry>> = {}
): MergedCatalogItem | null {
  const text = raw.trim();
  if (!text) return null;
  const merged = buildMergedItemCatalog(items, marketPrices);
  const idMatch = text.match(/#(\d+)\s*$/) || text.match(/^(\d+)$/);
  if (idMatch) {
    const id = Number(idMatch[1]);
    const found = merged.get(id);
    if (found) return found;
    if (Number.isFinite(id) && id > 0) {
      return { id, name: `Item #${id}`, cat: "", fmUsual: 0, npcPrice: 0, searchTerms: "" };
    }
  }
  const low = text.toLowerCase();
  for (const it of merged.values()) {
    if (it.name.toLowerCase() === low) return it;
  }
  for (const it of merged.values()) {
    if (matchesItemSearch(text, it.id, it.name, it.searchTerms)) return it;
  }
  return null;
}

export function resolveMobFromQuery(raw: string, mobs: Readonly<Record<number, MobRecord>>): ResolvedMob | null {
  const text = raw.trim();
  if (!text) return null;
  const idMatch = text.match(/#(\d+)\s*$/) || text.match(/^(\d+)$/);
  if (idMatch) {
    const id = Number(idMatch[1]);
    if (mobs[id]) return { id, name: mobs[id].name, level: mobs[id].level };
  }
  const low = text.toLowerCase();
  for (const [idStr, m] of Object.entries(mobs)) {
    if (m.name.toLowerCase() === low) return { id: Number(idStr), name: m.name, level: m.level };
  }
  const tokens = low.split(/\s+/).filter(Boolean);
  for (const [idStr, m] of Object.entries(mobs)) {
    const nameLow = m.name.toLowerCase();
    if (tokens.every((t) => nameLow.includes(t))) return { id: Number(idStr), name: m.name, level: m.level };
  }
  return null;
}

/** Populates an HTML `<datalist>` with formatted `Name #id` options for items (prioritizing FM & scrolls). */
export function populateItemDatalist(
  datalistEl: HTMLDataListElement,
  items: Readonly<Record<number, ItemRecord>>,
  marketPrices: Readonly<Record<number, MarketPriceEntry>> = {},
  maxOptions = 1500
): void {
  const merged = [...buildMergedItemCatalog(items, marketPrices).values()];
  merged.sort((a, b) => {
    const score = (x: MergedCatalogItem): number =>
      (x.fmUsual > 0 ? 4 : 0) + (x.cat === "Scroll" || (x.id >= 2_040_000 && x.id < 2_050_000) ? 2 : 0) + (x.id >= 1_000_000 && x.id < 2_000_000 ? 1 : 0);
    return score(b) - score(a) || a.name.localeCompare(b.name);
  });
  const frag = document.createDocumentFragment();
  for (const it of merged.slice(0, maxOptions)) {
    const opt = document.createElement("option");
    const rate = typeof it.successRate === "number" ? ` (${it.successRate}%)` : "";
    opt.value = `${it.name}${rate} #${it.id}`;
    frag.append(opt);
  }
  datalistEl.replaceChildren(frag);
}

/** Populates an HTML `<datalist>` with formatted `Mob Name (Lv.X) #id` options sorted by level. */
export function populateMobDatalist(
  datalistEl: HTMLDataListElement,
  mobs: Readonly<Record<number, MobRecord>>,
  maxOptions = 1000
): void {
  const sorted = Object.entries(mobs)
    .map(([id, m]) => ({ id: Number(id), name: m.name, level: m.level ?? 0 }))
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  const frag = document.createDocumentFragment();
  for (const m of sorted.slice(0, maxOptions)) {
    const opt = document.createElement("option");
    opt.value = `${m.name} (Lv.${m.level || "?"}) #${m.id}`;
    frag.append(opt);
  }
  datalistEl.replaceChildren(frag);
}
