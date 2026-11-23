/**
 * Encapsulated external item icon source registry.
 * Keeps third-party graphics strictly optional, explicit, and isolated from HUD views.
 * Missing or failed icons are omitted cleanly (text-only fallback, zero placeholder emojis/SVGs).
 */

export type IconSourceId = "none" | "henesys";

export interface IconSourceProvider {
  readonly id: IconSourceId;
  readonly label: string;
  readonly disclaimer: string;
  resolveItemIconUrl(itemId: number): string | null;
}

const NONE_PROVIDER: IconSourceProvider = Object.freeze({
  id: "none",
  label: "None (Text only — Default)",
  disclaimer: "No external image requests are made.",
  resolveItemIconUrl: () => null,
});

const HENESYS_PROVIDER: IconSourceProvider = Object.freeze({
  id: "henesys",
  label: "Henesys.gg (henesys.gg)",
  disclaimer:
    "External third-party graphics — may break or stop loading if henesys.gg changes paths or blocks requests. Missing icons fall back to text only.",
  resolveItemIconUrl(itemId: number): string | null {
    const id = Math.floor(Number(itemId));
    if (!Number.isFinite(id) || id <= 0) return null;
    return `https://henesys.gg/datamine/items/${String(id).padStart(8, "0")}.png`;
  },
});

const PROVIDERS: Readonly<Record<IconSourceId, IconSourceProvider>> = Object.freeze({
  none: NONE_PROVIDER,
  henesys: HENESYS_PROVIDER,
});

export const ICON_SOURCES: readonly IconSourceProvider[] = Object.freeze([
  NONE_PROVIDER,
  HENESYS_PROVIDER,
]);

export function isIconSourceId(raw: unknown): raw is IconSourceId {
  return raw === "none" || raw === "henesys";
}

export function getIconSource(raw: unknown): IconSourceProvider {
  return isIconSourceId(raw) ? PROVIDERS[raw] : NONE_PROVIDER;
}

/**
 * Creates a lazy-loaded <img> element for an item icon, or returns null when disabled/invalid.
 * On load failure, the element removes itself so callers cleanly render text only.
 */
export function createItemIconImg(
  itemId: number,
  sourceId: IconSourceId,
  alt = ""
): HTMLImageElement | null {
  const url = getIconSource(sourceId).resolveItemIconUrl(itemId);
  if (!url) return null;
  const img = document.createElement("img");
  img.className = "item-icon";
  img.src = url;
  img.alt = alt;
  img.width = 18;
  img.height = 18;
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.addEventListener("error", () => img.remove(), { once: true });
  return img;
}
