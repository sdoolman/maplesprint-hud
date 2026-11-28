import { escapeHtml, formatCompact } from "./constants.js";
import { getEl } from "./dom.js";
import { createItemIconImg, type IconSourceId } from "./icon-source.js";
import { fetchMarketItemHistory, type MarketCatalog, type MarketItemDetail } from "./market-source.js";
import {
  renderItemHistoryExpansionHtml,
  renderPortfolioAllocationHtml,
  renderPortfolioTrendSvg,
} from "./portfolio-charts.js";
import { PortfolioStore } from "./portfolio-store.js";
import type { CatalogData } from "./types.js";

export interface PortfolioControllerDeps {
  store: PortfolioStore;
  getCatalog: () => CatalogData;
  getMarketCatalog: () => MarketCatalog;
  getMarketProxyBase: () => string;
  getIconSource: () => IconSourceId;
  onToast: (title: string, msg: string) => void;
}

export class PortfolioViewController {
  private readonly deps: PortfolioControllerDeps;
  private readonly armBtn = getEl("pfArmBtn");
  private readonly armStatusTitle = getEl("pfArmStatusTitle");
  private readonly armStatusSub = getEl("pfArmStatusSub");
  private readonly toggleAddBtn = getEl("pfToggleAddBtn");
  private readonly addDrawer = getEl("pfAddDrawer");
  private readonly addItemInput = getEl("pfAddItemInput");
  private readonly itemDatalist = getEl("pfItemDatalist");
  private readonly addQtyInput = getEl("pfAddQtyInput");
  private readonly addCostInput = getEl("pfAddCostInput");
  private readonly addMarketInput = getEl("pfAddMarketInput");
  private readonly addSubmitBtn = getEl("pfAddSubmitBtn");
  private readonly totalValueEl = getEl("pfTotalValue");
  private readonly totalCostEl = getEl("pfTotalCost");
  private readonly unrealizedPlEl = getEl("pfUnrealizedPl");
  private readonly trendChartWrap = getEl("pfTrendChartWrap");
  private readonly priceSourceTag = getEl("pfPriceSourceTag");
  private readonly allocationWrap = getEl("pfAllocationWrap");
  private readonly tableBody = getEl("pfTableBody");

  private expandedItemId: number | null = null;
  private historyCache = new Map<number, MarketItemDetail | null>();
  private historyLoading = new Set<number>();
  private datalistPopulated = false;

  constructor(deps: PortfolioControllerDeps) {
    this.deps = deps;
    this.wireEvents();
  }

  private wireEvents(): void {
    this.armBtn.addEventListener("click", () => {
      if (this.deps.store.isArmed) {
        const logged = this.deps.store.stopBankSync();
        this.deps.onToast(
          "🏦 Bank Sync Completed",
          logged.length > 0
            ? `Recorded ${logged.length} storage transfer${logged.length === 1 ? "" : "s"} into Portfolio.`
            : "Disarmed with 0 storage transfers."
        );
      } else {
        this.deps.store.startBankSync();
        this.deps.onToast("🏦 Bank Sync Armed", "Open Storage in-game and deposit/withdraw items, then click Done.");
      }
      this.render();
    });

    this.toggleAddBtn.addEventListener("click", () => {
      this.addDrawer.classList.toggle("hidden");
      if (!this.addDrawer.classList.contains("hidden")) this.addItemInput.focus();
    });

    this.addSubmitBtn.addEventListener("click", () => this.submitManualAdd());
    this.addItemInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        this.submitManualAdd();
      }
    });

    this.tableBody.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;
      if (target.closest("input, button, a")) {
        const removeBtn = target.closest("[data-pf-remove]");
        if (removeBtn) {
          const itemId = Number(removeBtn.getAttribute("data-pf-remove"));
          this.deps.store.removeHolding(itemId, this.deps.getCatalog().items, this.deps.getMarketCatalog().byGameId);
          if (this.expandedItemId === itemId) this.expandedItemId = null;
          this.render();
        }
        return;
      }
      const row = target.closest("[data-pf-item-id]");
      if (!row) return;
      const itemId = Number(row.getAttribute("data-pf-item-id"));
      if (!Number.isFinite(itemId)) return;
      this.expandedItemId = this.expandedItemId === itemId ? null : itemId;
      if (this.expandedItemId !== null) void this.loadHistoryForItem(itemId);
      this.render();
    });

    this.tableBody.addEventListener("change", (ev) => {
      const target = ev.target instanceof HTMLInputElement ? ev.target : null;
      if (!target) return;
      const itemId = Number(target.dataset.pfEditId);
      const field = target.dataset.pfField;
      if (!Number.isFinite(itemId) || !field) return;
      const items = this.deps.getCatalog().items;
      const market = this.deps.getMarketCatalog().byGameId;
      if (field === "qty") {
        this.deps.store.updateHoldingField(itemId, { qty: Math.max(0, Math.round(Number(target.value) || 0)) }, items, market);
      } else if (field === "cost") {
        this.deps.store.updateHoldingField(itemId, { avgCost: Math.max(0, Math.round(Number(target.value) || 0)) }, items, market);
      } else if (field === "price") {
        const raw = target.value.trim();
        this.deps.store.updateHoldingField(
          itemId,
          { customMarketPrice: raw === "" ? null : Math.max(0, Math.round(Number(raw) || 0)) },
          items,
          market
        );
      }
      this.render();
    });
  }

  private resolveItemFromInput(rawText: string): { itemId: number; name?: string } | null {
    const q = rawText.trim();
    if (!q) return null;
    const catalogItems = this.deps.getCatalog().items;
    const hashId = q.match(/#(\d+)$/);
    if (hashId) {
      const id = Number(hashId[1]);
      return { itemId: id, name: catalogItems[id]?.name };
    }
    if (/^\d{4,8}$/.test(q)) {
      const id = Number(q);
      return { itemId: id, name: catalogItems[id]?.name };
    }
    const lower = q.toLowerCase();
    const exact = Object.entries(catalogItems).find(([, it]) => it.name.toLowerCase() === lower);
    if (exact) return { itemId: Number(exact[0]), name: exact[1].name };
    const partial = Object.entries(catalogItems).find(([, it]) => it.name.toLowerCase().includes(lower));
    if (partial) return { itemId: Number(partial[0]), name: partial[1].name };
    return null;
  }

  private submitManualAdd(): void {
    const resolved = this.resolveItemFromInput(this.addItemInput.value);
    if (!resolved) {
      this.deps.onToast("Item Not Found", "Pick an item from the search list or enter its numeric OSMS item ID.");
      return;
    }
    const qty = Math.max(1, Math.round(Number(this.addQtyInput.value) || 1));
    const avgCost = Math.max(0, Math.round(Number(this.addCostInput.value) || 0));
    const rawMarket = this.addMarketInput.value.trim();
    const customMarketPrice = rawMarket === "" ? null : Math.max(0, Math.round(Number(rawMarket) || 0));
    this.deps.store.upsertHolding(
      { itemId: resolved.itemId, name: resolved.name, qty, avgCost, customMarketPrice },
      this.deps.getCatalog().items,
      this.deps.getMarketCatalog().byGameId
    );
    this.addItemInput.value = "";
    this.addQtyInput.value = "1";
    this.addCostInput.value = "0";
    this.addMarketInput.value = "";
    this.addDrawer.classList.add("hidden");
    this.render();
  }

  private async loadHistoryForItem(itemId: number): Promise<void> {
    const market = this.deps.getMarketCatalog();
    const entry = market.byGameId[itemId];
    if (!entry || !market.world || this.historyCache.has(entry.cozyItemId) || this.historyLoading.has(entry.cozyItemId)) {
      return;
    }
    this.historyLoading.add(entry.cozyItemId);
    this.render();
    const detail = await fetchMarketItemHistory(entry.cozyItemId, market.world, this.deps.getMarketProxyBase());
    this.historyLoading.delete(entry.cozyItemId);
    this.historyCache.set(entry.cozyItemId, detail);
    this.render();
  }

  private ensureItemDatalist(): void {
    if (this.datalistPopulated) return;
    const items = this.deps.getCatalog().items;
    const entries = Object.entries(items);
    if (entries.length === 0) return;
    const frag = document.createDocumentFragment();
    // Prioritize scrolls, equips, ores/etc for snappy browser datalist autocomplete
    entries.sort((a, b) => a[1].name.localeCompare(b[1].name));
    for (const [id, it] of entries.slice(0, 2500)) {
      const opt = document.createElement("option");
      opt.value = `${it.name} #${id}`;
      frag.append(opt);
    }
    this.itemDatalist.replaceChildren(frag);
    this.datalistPopulated = true;
  }

  public render(): void {
    this.ensureItemDatalist();
    const catalog = this.deps.getCatalog();
    const market = this.deps.getMarketCatalog();
    const summary = this.deps.store.evaluate(catalog.items, market.byGameId);

    // Armed Bank Sync header state
    if (this.deps.store.isArmed) {
      const count = this.deps.store.armedLog.length;
      this.armBtn.classList.add("armed");
      this.armBtn.textContent = `● Done Recording (${count})`;
      this.armStatusTitle.textContent = "Recording Live Storage Transfers";
      this.armStatusSub.textContent =
        count > 0
          ? `${count} transfer${count === 1 ? "" : "s"} captured this session — click Done when finished.`
          : "Open Storage in-game and deposit or withdraw items to log them automatically.";
    } else {
      this.armBtn.classList.remove("armed");
      this.armBtn.textContent = "🏦 Record Bank Transfer";
      this.armStatusTitle.textContent = "Bank Sync Disarmed";
      this.armStatusSub.textContent = "Arm before opening Storage to auto-log deposits & withdrawals.";
    }

    // Compacted 2-panel visual row
    this.totalValueEl.textContent = `${formatCompact(summary.totalValue)} mesos`;
    this.totalCostEl.textContent = `${formatCompact(summary.totalCost)} mesos`;
    const plSign = summary.unrealizedPL > 0 ? "+" : summary.unrealizedPL < 0 ? "-" : "";
    const pctText = summary.unrealizedPct !== null ? ` (${summary.unrealizedPct >= 0 ? "+" : ""}${summary.unrealizedPct.toFixed(1)}%)` : "";
    this.unrealizedPlEl.textContent = `${plSign}${formatCompact(Math.abs(summary.unrealizedPL))}${pctText}`;
    this.unrealizedPlEl.className = `pf-kpi-val ${summary.unrealizedPL > 0 ? "pos" : summary.unrealizedPL < 0 ? "neg" : ""}`;

    this.trendChartWrap.innerHTML = renderPortfolioTrendSvg(summary);
    this.priceSourceTag.textContent = market.loaded && market.world ? `Cozy Markets (${market.world})` : "Custom / NPC";
    this.allocationWrap.innerHTML = renderPortfolioAllocationHtml(summary);

    // Holdings Ledger Table
    if (summary.holdings.length === 0) {
      this.tableBody.innerHTML = `<tr><td colspan="7" class="empty-cell">No holdings yet. Click <strong>Record Bank Transfer</strong> or <strong>+ Add Item Manually</strong> to start tracking your vault.</td></tr>`;
      return;
    }

    const iconSrc = this.deps.getIconSource();
    this.tableBody.replaceChildren();
    for (const h of summary.holdings) {
      const tr = document.createElement("tr");
      tr.className = "pf-row";
      tr.dataset.pfItemId = String(h.itemId);

      // Item cell with optional icon
      const tdItem = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "pf-item-cell";
      const icon = createItemIconImg(h.itemId, iconSrc);
      if (icon) wrap.append(icon);
      const nameBox = document.createElement("div");
      nameBox.innerHTML = `<strong>${escapeHtml(h.name)}</strong><div class="muted small">${escapeHtml(h.category)} · ${h.sharePct.toFixed(1)}%</div>`;
      wrap.append(nameBox);
      tdItem.append(wrap);

      // Qty input
      const tdQty = document.createElement("td");
      tdQty.className = "num";
      tdQty.innerHTML = `<input class="pf-inline-input qty" type="number" min="0" value="${h.qty}" data-pf-edit-id="${h.itemId}" data-pf-field="qty" aria-label="Quantity" />`;

      // Avg Cost input
      const tdCost = document.createElement("td");
      tdCost.className = "num";
      tdCost.innerHTML = `<input class="pf-inline-input" type="number" min="0" step="1000" value="${h.avgCost}" data-pf-edit-id="${h.itemId}" data-pf-field="cost" aria-label="Average cost" />`;

      // Unit Market Price input + source badge
      const tdPrice = document.createElement("td");
      tdPrice.className = "num";
      const srcLabel = h.priceSource === "cozy" ? "Cozy" : h.priceSource === "custom" ? "Custom" : h.priceSource === "npc" ? "NPC" : "Unpriced";
      tdPrice.innerHTML = `<input class="pf-inline-input" type="number" min="0" step="1000" value="${h.unitPrice > 0 ? h.unitPrice : ""}" placeholder="Set FM" data-pf-edit-id="${h.itemId}" data-pf-field="price" aria-label="Unit price" /><span class="pf-src-pill ${h.priceSource}">${srcLabel}</span>`;

      // Total Value
      const tdVal = document.createElement("td");
      tdVal.className = "num gold";
      tdVal.innerHTML = `<strong>${formatCompact(h.value)}</strong>`;

      // P/L
      const tdPl = document.createElement("td");
      tdPl.className = `num ${h.pl > 0 ? "pf-pl-pos" : h.pl < 0 ? "pf-pl-neg" : "muted"}`;
      const rowSign = h.pl > 0 ? "+" : h.pl < 0 ? "-" : "";
      const rowPct = h.plPct !== null ? ` (${h.plPct >= 0 ? "+" : ""}${h.plPct.toFixed(1)}%)` : "";
      tdPl.textContent = `${rowSign}${formatCompact(Math.abs(h.pl))}${rowPct}`;

      // Remove btn
      const tdRm = document.createElement("td");
      tdRm.className = "num";
      tdRm.innerHTML = `<button class="row-remove-btn" type="button" data-pf-remove="${h.itemId}" title="Remove holding">✕</button>`;

      tr.append(tdItem, tdQty, tdCost, tdPrice, tdVal, tdPl, tdRm);
      this.tableBody.append(tr);

      // Expanded 30-day item price history row
      if (this.expandedItemId === h.itemId) {
        const detTr = document.createElement("tr");
        detTr.className = "pf-detail-row";
        const detTd = document.createElement("td");
        detTd.colSpan = 7;
        const loading = h.cozyItemId !== null && this.historyLoading.has(h.cozyItemId);
        const detail = h.cozyItemId !== null ? this.historyCache.get(h.cozyItemId) ?? null : null;
        const fallback = market.loaded
          ? "No Cozy Markets 30-day FM price history available for this item (custom/NPC pricing active)."
          : "Enable Cozy Markets in Setup (once API key is live) to view 30-day FM price history here.";
        detTd.innerHTML = renderItemHistoryExpansionHtml(detail, loading, fallback);
        detTr.append(detTd);
        this.tableBody.append(detTr);
      }
    }
  }
}
