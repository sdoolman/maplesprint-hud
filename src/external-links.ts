/**
 * Single source of truth for all external MapleStory Classic database links
 * (Henesys.gg, MeowDB) and safe browser file downloads.
 */

export const HENESYS_BASE = "https://henesys.gg";
export const MEOWDB_CLASSIC_BASE = "https://meowdb.com/msclassic";

export function slugifyName(name: string): string {
  return String(name || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildItemLookupUrls(itemId: number, itemName?: string): { henesys: string; meowdb: string } {
  const id = Math.max(1, Math.floor(Number(itemId) || 0));
  const cleanName = String(itemName || "").trim();
  const slug = cleanName ? slugifyName(cleanName) : "";
  return {
    henesys: slug ? `${HENESYS_BASE}/items/${slug}` : `${HENESYS_BASE}/items`,
    meowdb: `${MEOWDB_CLASSIC_BASE}/item-db?search=${encodeURIComponent(cleanName || String(id))}`,
  };
}

export function buildMapLookupUrls(mapId: number): { henesys: string; meowdb: string } {
  const cleanId = Math.max(0, Math.floor(Number(mapId) || 0));
  return {
    henesys: `${HENESYS_BASE}/maps/${cleanId}`,
    meowdb: `${MEOWDB_CLASSIC_BASE}/maps/${String(cleanId).padStart(9, "0")}`,
  };
}

export function buildMobLookupUrls(mobId: number, mobName?: string): { henesys: string; meowdb: string } {
  const cleanName = String(mobName || "").trim();
  const slug = cleanName ? slugifyName(cleanName) : "";
  return {
    henesys: slug ? `${HENESYS_BASE}/monsters/${slug}` : `${HENESYS_BASE}/monsters`,
    meowdb: `${MEOWDB_CLASSIC_BASE}/monsters?search=${encodeURIComponent(cleanName || String(mobId))}`,
  };
}

/** Triggers a clean client-side file download and revokes the temporary object URL. */
export function downloadTextFile(filename: string, content: string, mimeType = "text/plain;charset=utf-8"): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
