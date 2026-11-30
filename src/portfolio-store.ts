import { isoDay } from "./constants.js";
import { loadJson, saveJson } from "./session-model.js";
import type { MarketPriceEntry } from "./market-source.js";
import type { ItemRecord, StorageLike } from "./types.js";

export interface PortfolioHolding {
  itemId: number;
  name?: string;
  qty: number;
  avgCost: number;
  customMarketPrice: number | null;
  updatedAt: number;
}

export interface PortfolioSnapshotPoint {
  day: string;
  totalValue: number;
  totalCost: number;
}

export interface BankTransferRecord {
  ts: number;
  action: "deposit" | "withdraw";
  itemId: number;
  qty: number;
}

export interface EvaluatedHolding {
  itemId: number;
  name: string;
  category: string;
  qty: number;
  avgCost: number;
  unitPrice: number;
  priceSource: "custom" | "cozy" | "npc" | "none";
  cozyItemId: number | null;
  cozyUrl: string | null;
  value: number;
  costBasis: number;
  pl: number;
  plPct: number | null;
  sharePct: number;
}

export interface AllocationSlice {
  label: string;
  value: number;
  pct: number;
  color: string;
  itemId: number | null;
}

export interface PortfolioSummary {
  totalValue: number;
  totalCost: number;
  unrealizedPL: number;
  unrealizedPct: number | null;
  pricedCount: number;
  unpricedCount: number;
  holdings: EvaluatedHolding[];
  allocation: AllocationSlice[];
  categoryBreakdown: Array<{ category: string; value: number; pct: number }>;
  snapshots: PortfolioSnapshotPoint[];
}

interface PersistedPortfolio {
  holdings: PortfolioHolding[];
  snapshots: PortfolioSnapshotPoint[];
}

const ALLOCATION_COLORS = ["#ff9429", "#38bdf8", "#4ade80", "#c084fc", "#fbbf24", "#64748b"];
const MAX_SNAPSHOT_DAYS = 60;

export function inferPortfolioCategory(itemId: number, catalogCat?: string): string {
  if (itemId >= 2040000 && itemId < 2050000) return "Scrolls";
  if (itemId >= 1000000 && itemId < 2000000) return "Equipment";
  if (itemId >= 2000000 && itemId < 3000000) return "Consumables";
  if (itemId >= 4000000 && itemId < 5000000) return "Etc & Ores";
  if (catalogCat) return catalogCat;
  return "Other";
}

function todayIsoDay(ts = Date.now()): string {
  return isoDay(ts);
}

/**
 * Pure Investment Portfolio & Armed Bank Transfer Store (zero DOM dependencies).
 * Storage packet recording is strictly DISARMED by default until the user clicks "Record Bank Transfer".
 */
export class PortfolioStore {
  private readonly storage: StorageLike | null;
  private readonly key: string;
  public holdings: PortfolioHolding[] = [];
  public snapshots: PortfolioSnapshotPoint[] = [];
  public isArmed = false;
  public armedStartedAt: number | null = null;
  public armedLog: BankTransferRecord[] = [];

  constructor(opts: { storage?: StorageLike | null; key?: string } = {}) {
    this.storage = opts.storage ?? null;
    this.key = opts.key ?? "ms_portfolio_v1";
    this.load();
  }

  private load(): void {
    const saved = loadJson<PersistedPortfolio | null>(this.storage, this.key, null);
    if (!saved || typeof saved !== "object") return;
    if (Array.isArray(saved.holdings)) {
      this.holdings = saved.holdings
        .filter((h) => h && Number.isFinite(Number(h.itemId)) && Number(h.qty) > 0)
        .map((h) => ({
          itemId: Math.floor(Number(h.itemId)),
          ...(h.name ? { name: String(h.name) } : {}),
          qty: Math.max(1, Math.round(Number(h.qty))),
          avgCost: Math.max(0, Math.round(Number(h.avgCost) || 0)),
          customMarketPrice:
            typeof h.customMarketPrice === "number" && Number.isFinite(h.customMarketPrice) && h.customMarketPrice >= 0
              ? Math.round(h.customMarketPrice)
              : null,
          updatedAt: Number(h.updatedAt) || Date.now(),
        }));
    }
    if (Array.isArray(saved.snapshots)) {
      this.snapshots = saved.snapshots
        .filter((s) => s && typeof s.day === "string")
        .slice(-MAX_SNAPSHOT_DAYS);
    }
  }

  private save(): void {
    saveJson(this.storage, this.key, {
      holdings: this.holdings,
      snapshots: this.snapshots.slice(-MAX_SNAPSHOT_DAYS),
    } satisfies PersistedPortfolio);
  }

  public startBankSync(now = Date.now()): void {
    this.isArmed = true;
    this.armedStartedAt = now;
    this.armedLog = [];
  }

  public stopBankSync(): BankTransferRecord[] {
    this.isArmed = false;
    this.armedStartedAt = null;
    const summary = this.armedLog.map((r) => ({ ...r }));
    this.armedLog = [];
    return summary;
  }

  /** Applies a live storage packet transfer ONLY while armed. Returns true when mutated. */
  public applyStorageTransfer(
    ev: { action: "deposit" | "withdraw"; itemId: number; qty: number; ts?: number },
    items: Record<number, ItemRecord> = {},
    marketByGameId: Readonly<Record<number, MarketPriceEntry>> = {}
  ): boolean {
    if (!this.isArmed) return false;
    const itemId = Math.floor(Number(ev.itemId) || 0);
    const qty = Math.max(1, Math.round(Number(ev.qty) || 0));
    if (itemId <= 0 || qty <= 0) return false;
    const ts = ev.ts ?? Date.now();

    const idx = this.holdings.findIndex((h) => h.itemId === itemId);
    if (ev.action === "deposit") {
      const marketUnit = marketByGameId[itemId]?.usual ?? 0;
      if (idx >= 0) {
        const cur = this.holdings[idx];
        const totalQty = cur.qty + qty;
        const blendedCost =
          cur.avgCost > 0 || marketUnit > 0
            ? Math.round((cur.avgCost * cur.qty + (marketUnit || cur.avgCost) * qty) / totalQty)
            : cur.avgCost;
        cur.qty = totalQty;
        cur.avgCost = blendedCost;
        cur.updatedAt = ts;
      } else {
        this.holdings.push({
          itemId,
          name: items[itemId]?.name,
          qty,
          avgCost: marketUnit,
          customMarketPrice: null,
          updatedAt: ts,
        });
      }
    } else if (ev.action === "withdraw") {
      if (idx >= 0) {
        const cur = this.holdings[idx];
        cur.qty -= qty;
        cur.updatedAt = ts;
        if (cur.qty <= 0) this.holdings.splice(idx, 1);
      }
    }

    this.armedLog.push({ ts, action: ev.action, itemId, qty });
    this.recordDailySnapshot(items, marketByGameId, ts);
    this.save();
    return true;
  }

  public upsertHolding(
    input: {
      itemId: number;
      name?: string;
      qty: number;
      avgCost: number;
      customMarketPrice?: number | null;
    },
    items: Record<number, ItemRecord> = {},
    marketByGameId: Readonly<Record<number, MarketPriceEntry>> = {},
    now = Date.now()
  ): void {
    const itemId = Math.floor(Number(input.itemId) || 0);
    const qty = Math.max(1, Math.round(Number(input.qty) || 1));
    const avgCost = Math.max(0, Math.round(Number(input.avgCost) || 0));
    const customPrice =
      typeof input.customMarketPrice === "number" && Number.isFinite(input.customMarketPrice) && input.customMarketPrice >= 0
        ? Math.round(input.customMarketPrice)
        : null;
    if (itemId <= 0) return;

    const existing = this.holdings.find((h) => h.itemId === itemId);
    if (existing) {
      existing.qty = qty;
      existing.avgCost = avgCost;
      if (input.customMarketPrice !== undefined) existing.customMarketPrice = customPrice;
      if (input.name) existing.name = input.name;
      existing.updatedAt = now;
    } else {
      this.holdings.push({
        itemId,
        name: input.name || items[itemId]?.name,
        qty,
        avgCost,
        customMarketPrice: customPrice,
        updatedAt: now,
      });
    }
    this.recordDailySnapshot(items, marketByGameId, now);
    this.save();
  }

  public updateHoldingField(
    itemId: number,
    patch: { qty?: number; avgCost?: number; customMarketPrice?: number | null },
    items: Record<number, ItemRecord> = {},
    marketByGameId: Readonly<Record<number, MarketPriceEntry>> = {},
    now = Date.now()
  ): boolean {
    const h = this.holdings.find((x) => x.itemId === itemId);
    if (!h) return false;
    if (patch.qty !== undefined) {
      const q = Math.round(Number(patch.qty) || 0);
      if (q <= 0) {
        this.removeHolding(itemId, items, marketByGameId, now);
        return true;
      }
      h.qty = q;
    }
    if (patch.avgCost !== undefined) {
      h.avgCost = Math.max(0, Math.round(Number(patch.avgCost) || 0));
    }
    if (patch.customMarketPrice !== undefined) {
      h.customMarketPrice =
        patch.customMarketPrice === null || !Number.isFinite(patch.customMarketPrice) || patch.customMarketPrice < 0
          ? null
          : Math.round(patch.customMarketPrice);
    }
    h.updatedAt = now;
    this.recordDailySnapshot(items, marketByGameId, now);
    this.save();
    return true;
  }

  public removeHolding(
    itemId: number,
    items: Record<number, ItemRecord> = {},
    marketByGameId: Readonly<Record<number, MarketPriceEntry>> = {},
    now = Date.now()
  ): boolean {
    const before = this.holdings.length;
    this.holdings = this.holdings.filter((h) => h.itemId !== itemId);
    if (this.holdings.length === before) return false;
    this.recordDailySnapshot(items, marketByGameId, now);
    this.save();
    return true;
  }

  public recordDailySnapshot(
    items: Record<number, ItemRecord> = {},
    marketByGameId: Readonly<Record<number, MarketPriceEntry>> = {},
    now = Date.now()
  ): void {
    const summary = this.evaluate(items, marketByGameId);
    const day = todayIsoDay(now);
    const point: PortfolioSnapshotPoint = {
      day,
      totalValue: summary.totalValue,
      totalCost: summary.totalCost,
    };
    const idx = this.snapshots.findIndex((s) => s.day === day);
    if (idx >= 0) this.snapshots[idx] = point;
    else this.snapshots.push(point);
    this.snapshots.sort((a, b) => a.day.localeCompare(b.day));
    if (this.snapshots.length > MAX_SNAPSHOT_DAYS) {
      this.snapshots = this.snapshots.slice(-MAX_SNAPSHOT_DAYS);
    }
  }

  public evaluate(
    items: Record<number, ItemRecord> = {},
    marketByGameId: Readonly<Record<number, MarketPriceEntry>> = {}
  ): PortfolioSummary {
    let totalValue = 0;
    let totalCost = 0;
    let pricedCount = 0;
    let unpricedCount = 0;

    const evaluated: EvaluatedHolding[] = this.holdings.map((h) => {
      const catalogItem = items[h.itemId];
      const market = marketByGameId[h.itemId];
      let unitPrice = 0;
      let priceSource: EvaluatedHolding["priceSource"] = "none";

      if (typeof h.customMarketPrice === "number" && h.customMarketPrice >= 0) {
        unitPrice = h.customMarketPrice;
        priceSource = "custom";
      } else if (market && market.usual > 0) {
        unitPrice = market.usual;
        priceSource = "cozy";
      } else if (catalogItem && typeof catalogItem.price === "number" && catalogItem.price > 0) {
        unitPrice = catalogItem.price;
        priceSource = "npc";
      }

      if (priceSource === "none") unpricedCount++;
      else pricedCount++;

      const value = unitPrice * h.qty;
      const costBasis = h.avgCost * h.qty;
      const pl = value - costBasis;
      const plPct = costBasis > 0 ? Number(((pl / costBasis) * 100).toFixed(1)) : null;

      totalValue += value;
      totalCost += costBasis;

      return {
        itemId: h.itemId,
        name: catalogItem?.name || h.name || market?.name || `Item #${h.itemId}`,
        category: inferPortfolioCategory(h.itemId, catalogItem?.cat),
        qty: h.qty,
        avgCost: h.avgCost,
        unitPrice,
        priceSource,
        cozyItemId: market?.cozyItemId ?? null,
        cozyUrl: market?.url ?? null,
        value,
        costBasis,
        pl,
        plPct,
        sharePct: 0,
      };
    });

    evaluated.sort((a, b) => b.value - a.value || b.qty - a.qty);
    for (const row of evaluated) {
      row.sharePct = totalValue > 0 ? Number(((row.value / totalValue) * 100).toFixed(1)) : 0;
    }

    // Build top-5 + Other allocation slices for donut graphic
    const allocation: AllocationSlice[] = [];
    const topFive = evaluated.filter((r) => r.value > 0).slice(0, 5);
    let topSum = 0;
    topFive.forEach((row, idx) => {
      topSum += row.value;
      allocation.push({
        label: row.name,
        value: row.value,
        pct: totalValue > 0 ? Number(((row.value / totalValue) * 100).toFixed(1)) : 0,
        color: ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length],
        itemId: row.itemId,
      });
    });
    const otherVal = Math.max(0, totalValue - topSum);
    if (otherVal > 0 && evaluated.length > 5) {
      allocation.push({
        label: `Other (${evaluated.length - 5})`,
        value: otherVal,
        pct: totalValue > 0 ? Number(((otherVal / totalValue) * 100).toFixed(1)) : 0,
        color: ALLOCATION_COLORS[5],
        itemId: null,
      });
    }

    // Category breakdown
    const catTotals = new Map<string, number>();
    for (const row of evaluated) {
      catTotals.set(row.category, (catTotals.get(row.category) || 0) + row.value);
    }
    const categoryBreakdown = [...catTotals.entries()]
      .map(([category, value]) => ({
        category,
        value,
        pct: totalValue > 0 ? Number(((value / totalValue) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.value - a.value);

    const unrealizedPL = totalValue - totalCost;
    const unrealizedPct = totalCost > 0 ? Number(((unrealizedPL / totalCost) * 100).toFixed(1)) : null;

    return {
      totalValue,
      totalCost,
      unrealizedPL,
      unrealizedPct,
      pricedCount,
      unpricedCount,
      holdings: evaluated,
      allocation,
      categoryBreakdown,
      snapshots: this.snapshots,
    };
  }
}
