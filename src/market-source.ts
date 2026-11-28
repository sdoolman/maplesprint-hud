/**
 * Encapsulated external Market Price source provider (Cozy Markets Data API via serverless Worker cache).
 * Keeps Free Market valuation strictly opt-in, transparent, and isolated from HUD views.
 */

export type MarketSourceId = "none" | "cozy_windia" | "cozy_zenith";

export interface MarketPriceEntry {
  cozyItemId: number;
  gameId: number | null;
  name: string;
  usual: number;
  basis: "sold" | "listed";
  window: string;
  listings: number;
  sales: number;
  url: string;
}

export interface MarketCatalog {
  source: MarketSourceId;
  world: "windia" | "zenith" | null;
  updatedAt: string | null;
  byGameId: Record<number, MarketPriceEntry>;
  byCozyId: Record<number, MarketPriceEntry>;
  loaded: boolean;
  statusText: string;
}

export interface MarketSourceDescriptor {
  readonly id: MarketSourceId;
  readonly label: string;
  readonly world: "windia" | "zenith" | null;
  readonly note: string;
}

export const COZY_ATTRIBUTION = Object.freeze({
  name: "Cozy Markets",
  url: "https://cozy.markets",
  label: "Prices from Cozy Markets",
});

export const MARKET_SOURCES: readonly MarketSourceDescriptor[] = Object.freeze([
  {
    id: "none",
    label: "None (Custom & NPC sell only — Default)",
    world: null,
    note: "Consumable costs default to unpriced until you set a custom unit price. Drops use OSMS NPC sell value.",
  },
  {
    id: "cozy_windia",
    label: "Cozy Markets — Windia (cozy.markets)",
    world: "windia",
    note: "Free Market usual prices refreshed every 6 hours via cached serverless proxy. Prices from Cozy Markets (estimates).",
  },
  {
    id: "cozy_zenith",
    label: "Cozy Markets — Zenith (cozy.markets)",
    world: "zenith",
    note: "Free Market usual prices refreshed every 6 hours via cached serverless proxy. Prices from Cozy Markets (estimates).",
  },
]);

export function isMarketSourceId(raw: unknown): raw is MarketSourceId {
  return raw === "none" || raw === "cozy_windia" || raw === "cozy_zenith";
}

export function getMarketSource(raw: unknown): MarketSourceDescriptor {
  if (isMarketSourceId(raw)) {
    return MARKET_SOURCES.find((s) => s.id === raw) ?? MARKET_SOURCES[0];
  }
  return MARKET_SOURCES[0];
}

export function createEmptyMarketCatalog(source: MarketSourceId = "none", statusText = "Disabled"): MarketCatalog {
  const desc = getMarketSource(source);
  return {
    source: desc.id,
    world: desc.world,
    updatedAt: null,
    byGameId: {},
    byCozyId: {},
    loaded: false,
    statusText,
  };
}

interface RawCozyItem {
  item_id?: number;
  game_id?: number | null;
  name?: string;
  usual?: number;
  basis?: string;
  window?: string;
  listings?: number;
  sales?: number;
  url?: string;
}

interface RawCozyResponse {
  updated_at?: string;
  items?: RawCozyItem[];
}

export function normalizeCozyUsualPrices(
  raw: RawCozyResponse | null | undefined,
  source: MarketSourceId
): MarketCatalog {
  const desc = getMarketSource(source);
  const byGameId: Record<number, MarketPriceEntry> = {};
  const byCozyId: Record<number, MarketPriceEntry> = {};
  const list = Array.isArray(raw?.items) ? raw.items : [];
  for (const item of list) {
    const cozyId = Number(item?.item_id);
    const usual = Number(item?.usual);
    if (!Number.isFinite(cozyId) || cozyId <= 0 || !Number.isFinite(usual) || usual <= 0) continue;
    const gameId = typeof item.game_id === "number" && item.game_id > 0 ? Math.floor(item.game_id) : null;
    const entry: MarketPriceEntry = {
      cozyItemId: Math.floor(cozyId),
      gameId,
      name: String(item.name || `Item #${cozyId}`),
      usual: Math.round(usual),
      basis: item.basis === "sold" ? "sold" : "listed",
      window: String(item.window || "week"),
      listings: Number(item.listings) || 0,
      sales: Number(item.sales) || 0,
      url: typeof item.url === "string" && item.url.startsWith("https://cozy.markets/")
        ? item.url
        : `${COZY_ATTRIBUTION.url}/items/${Math.floor(cozyId)}`,
    };
    byCozyId[entry.cozyItemId] = entry;
    if (gameId !== null && (!byGameId[gameId] || entry.sales > byGameId[gameId].sales)) {
      byGameId[gameId] = entry;
    }
  }
  const count = Object.keys(byCozyId).length;
  return {
    source: desc.id,
    world: desc.world,
    updatedAt: typeof raw?.updated_at === "string" ? raw.updated_at : null,
    byGameId,
    byCozyId,
    loaded: count > 0,
    statusText: count > 0 ? `${count.toLocaleString()} items (${desc.world})` : "No prices loaded",
  };
}

export interface MarketItemHistoryPoint {
  day: string;
  usual: number | null;
}

export interface MarketItemDetail {
  cozyItemId: number;
  name: string;
  usual: number | null;
  change7d: number | null;
  low7d: number | null;
  high7d: number | null;
  url: string;
  history: MarketItemHistoryPoint[];
}

export async function fetchMarketItemHistory(
  cozyItemId: number,
  world: "windia" | "zenith" | null,
  proxyBaseUrl: string
): Promise<MarketItemDetail | null> {
  if (!world || !Number.isFinite(cozyItemId) || cozyItemId <= 0) return null;
  const cleanBase = String(proxyBaseUrl || "").replace(/\/+$/, "");
  if (!cleanBase) return null;
  try {
    const res = await fetch(`${cleanBase}/market/items/${Math.floor(cozyItemId)}?world=${world}`, { cache: "default" });
    if (!res.ok) return null;
    const raw = (await res.json()) as {
      item?: {
        item_id?: number;
        name?: string;
        usual?: number | null;
        change_7d?: number | null;
        low_7d?: number | null;
        high_7d?: number | null;
        url?: string;
      };
      history?: Array<{ day?: string; usual?: number | null }>;
    };
    const item = raw?.item;
    const history = Array.isArray(raw?.history)
      ? raw.history
          .filter((h) => typeof h?.day === "string")
          .map((h) => ({ day: String(h.day), usual: typeof h.usual === "number" ? Math.round(h.usual) : null }))
      : [];
    return {
      cozyItemId: Math.floor(cozyItemId),
      name: String(item?.name || `Item #${cozyItemId}`),
      usual: typeof item?.usual === "number" ? Math.round(item.usual) : null,
      change7d: typeof item?.change_7d === "number" ? item.change_7d : null,
      low7d: typeof item?.low_7d === "number" ? Math.round(item.low_7d) : null,
      high7d: typeof item?.high_7d === "number" ? Math.round(item.high_7d) : null,
      url:
        typeof item?.url === "string" && item.url.startsWith("https://cozy.markets/")
          ? item.url
          : `${COZY_ATTRIBUTION.url}/items/${Math.floor(cozyItemId)}`,
      history,
    };
  } catch {
    return null;
  }
}

export async function fetchMarketPrices(
  source: MarketSourceId,
  proxyBaseUrl: string
): Promise<MarketCatalog> {
  const desc = getMarketSource(source);
  if (desc.id === "none" || !desc.world) {
    return createEmptyMarketCatalog("none", "Disabled");
  }
  const cleanBase = String(proxyBaseUrl || "").replace(/\/+$/, "");
  if (!cleanBase) {
    return createEmptyMarketCatalog(desc.id, "Proxy not configured");
  }
  try {
    const res = await fetch(`${cleanBase}/market/usual-prices?world=${desc.world}`, { cache: "default" });
    if (res.status === 503) {
      return createEmptyMarketCatalog(desc.id, "Waiting for Cozy API key");
    }
    if (!res.ok) {
      return createEmptyMarketCatalog(desc.id, `Unavailable (HTTP ${res.status})`);
    }
    const json = (await res.json()) as RawCozyResponse;
    return normalizeCozyUsualPrices(json, desc.id);
  } catch {
    return createEmptyMarketCatalog(desc.id, "Market proxy offline");
  }
}
