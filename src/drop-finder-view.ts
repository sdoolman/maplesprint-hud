import type { CombatBuildInput } from "./combat-calc.js";
import { classifyItemDrop, escapeHtml, formatCompact } from "./constants.js";
import { buildItemLookupUrls, matchesItemSearch, rankMapsForDrop, type DropHunterStore } from "./drop-hunter.js";
import type { MarketPriceEntry } from "./market-source.js";
import type { CatalogData, SkillRecord } from "./types.js";

export interface DropFinderCallbacks {
  getCatalog: () => CatalogData;
  getMarketPrices: () => Record<number, MarketPriceEntry>;
  getCombatContext: () => { buildInput: CombatBuildInput; skill: SkillRecord | null };
  onTrackItemHunt: (itemId: number, itemName: string) => void;
  onTrackMobHunt: (mobId: number, mobName: string) => void;
}

interface SearchableItem {
  id: number;
  name: string;
  fmUsual: number;
  npcPrice: number;
  successRate?: number;
  searchTerms: string;
}

export class DropFinderView {
  private selectedItemId: number | null = null;
  private itemQuery = "";
  private mobQuery = "";

  constructor(
    private readonly store: DropHunterStore,
    private readonly rootEl: HTMLElement,
    private readonly cb: DropFinderCallbacks
  ) {
    this.bindEvents();
  }

  private getMergedItems(): Map<number, SearchableItem> {
    const out = new Map<number, SearchableItem>();
    const cat = this.cb.getCatalog();
    const market = this.cb.getMarketPrices();

    for (const [idStr, it] of Object.entries(cat.items)) {
      const id = Number(idStr);
      if (!Number.isFinite(id) || id <= 0 || !it?.name) continue;
      const m = market[id];
      out.set(id, {
        id,
        name: it.name,
        fmUsual: m?.usual || 0,
        npcPrice: typeof it.price === "number" && it.price > 0 ? it.price : 0,
        ...(typeof it.successRate === "number" ? { successRate: it.successRate } : {}),
        searchTerms: `${it.searchTerms || ""} ${m?.name || ""}`.trim(),
      });
    }
    for (const [idStr, m] of Object.entries(market)) {
      const id = Number(idStr);
      if (!Number.isFinite(id) || id <= 0) continue;
      const existing = out.get(id);
      if (existing) {
        existing.fmUsual = m.usual || existing.fmUsual;
        if (m.name && !existing.searchTerms.toLowerCase().includes(m.name.toLowerCase())) {
          existing.searchTerms = `${existing.searchTerms} ${m.name}`.trim();
        }
      } else if (m.name) {
        out.set(id, { id, name: m.name, fmUsual: m.usual || 0, npcPrice: 0, searchTerms: m.name });
      }
    }
    return out;
  }

  private resolveItemFromInput(raw: string): SearchableItem | null {
    const text = raw.trim();
    if (!text) return null;
    const merged = this.getMergedItems();
    const idMatch = text.match(/#(\d+)\s*$/) || text.match(/^(\d+)$/);
    if (idMatch) {
      const found = merged.get(Number(idMatch[1]));
      if (found) return found;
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

  private resolveMobFromInput(raw: string): { id: number; name: string } | null {
    const text = raw.trim();
    if (!text) return null;
    const mobs = this.cb.getCatalog().mobs;
    const idMatch = text.match(/#(\d+)\s*$/) || text.match(/^(\d+)$/);
    if (idMatch) {
      const id = Number(idMatch[1]);
      if (mobs[id]) return { id, name: mobs[id].name };
    }
    const low = text.toLowerCase();
    for (const [idStr, m] of Object.entries(mobs)) {
      if (m.name.toLowerCase() === low) return { id: Number(idStr), name: m.name };
    }
    for (const [idStr, m] of Object.entries(mobs)) {
      if (m.name.toLowerCase().includes(low)) return { id: Number(idStr), name: m.name };
    }
    return null;
  }

  private bindEvents(): void {
    this.rootEl.addEventListener("click", (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      const pickItemBtn = target.closest<HTMLButtonElement>("[data-dh-pick-item]");
      if (pickItemBtn) {
        this.selectedItemId = Number(pickItemBtn.dataset.dhPickItem);
        this.itemQuery = "";
        this.render();
        return;
      }

      const addMobBtn = target.closest<HTMLButtonElement>("[data-dh-add-mob]");
      if (addMobBtn && this.selectedItemId != null) {
        const input = this.rootEl.querySelector<HTMLInputElement>("#dhMobInput");
        const mob = this.resolveMobFromInput(input?.value || this.mobQuery);
        if (mob) {
          this.store.addMobToItem(this.selectedItemId, mob.id);
          this.mobQuery = "";
          this.render();
        }
        return;
      }

      const rmMobBtn = target.closest<HTMLButtonElement>("[data-dh-remove-mob]");
      if (rmMobBtn && this.selectedItemId != null) {
        this.store.removeMobFromItem(this.selectedItemId, Number(rmMobBtn.dataset.dhRemoveMob));
        this.render();
        return;
      }

      const trackItemBtn = target.closest<HTMLButtonElement>("[data-dh-track-item]");
      if (trackItemBtn) {
        const itemId = Number(trackItemBtn.dataset.dhTrackItem);
        const itemName = trackItemBtn.dataset.dhItemName || `Item #${itemId}`;
        this.cb.onTrackItemHunt(itemId, itemName);
        return;
      }

      const trackMobBtn = target.closest<HTMLButtonElement>("[data-dh-track-mob]");
      if (trackMobBtn) {
        const mobId = Number(trackMobBtn.dataset.dhTrackMob);
        const mobName = trackMobBtn.dataset.dhMobName || `Mob #${mobId}`;
        this.cb.onTrackMobHunt(mobId, mobName);
      }
    });

    this.rootEl.addEventListener("input", (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (!target) return;
      if (target.id === "dhItemSearch") {
        this.itemQuery = target.value;
        this.renderItemSuggestionsOnly();
      } else if (target.id === "dhMobInput") {
        this.mobQuery = target.value;
      }
    });

    this.rootEl.addEventListener("keydown", (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (!target || ev.key !== "Enter") return;
      if (target.id === "dhItemSearch") {
        ev.preventDefault();
        const item = this.resolveItemFromInput(target.value);
        if (item) {
          this.selectedItemId = item.id;
          this.itemQuery = "";
          this.render();
        }
      } else if (target.id === "dhMobInput" && this.selectedItemId != null) {
        ev.preventDefault();
        const mob = this.resolveMobFromInput(target.value);
        if (mob) {
          this.store.addMobToItem(this.selectedItemId, mob.id);
          this.mobQuery = "";
          this.render();
        }
      }
    });
  }

  private buildItemSuggestionsHtml(): string {
    const q = this.itemQuery.trim().toLowerCase();
    const merged = [...this.getMergedItems().values()];
    let matches: SearchableItem[];
    if (q.length >= 2) {
      matches = merged
        .filter((it) => matchesItemSearch(q, it.id, it.name, it.searchTerms))
        .sort((a, b) => (b.fmUsual > 0 ? 1 : 0) - (a.fmUsual > 0 ? 1 : 0) || b.fmUsual - a.fmUsual || a.name.length - b.name.length)
        .slice(0, 10);
    } else {
      // Show top high-value FM items as helpful quick picks when search is empty
      matches = merged
        .filter((it) => it.fmUsual > 0)
        .sort((a, b) => b.fmUsual - a.fmUsual)
        .slice(0, 6);
    }

    if (matches.length === 0) {
      return q.length >= 2 ? `<div class="muted small" style="margin-top:6px">No items matching "${escapeHtml(this.itemQuery)}".</div>` : "";
    }
    return `<div class="dh-quick-list">${matches
      .map(
        (it) => `<button type="button" class="dh-item-chip ${this.selectedItemId === it.id ? "active" : ""}" data-dh-pick-item="${it.id}">
          <span>${escapeHtml(it.name)}${typeof it.successRate === "number" ? ` (${it.successRate}%)` : ""}</span>
          ${it.fmUsual > 0 ? `<span class="dh-fm-tag num">${formatCompact(it.fmUsual)} FM</span>` : ""}
        </button>`
      )
      .join("")}</div>`;
  }

  private renderItemSuggestionsOnly(): void {
    const wrap = this.rootEl.querySelector<HTMLElement>("[data-dh-suggestions]");
    if (wrap) wrap.innerHTML = this.buildItemSuggestionsHtml();
  }

  public render(): void {
    const cat = this.cb.getCatalog();
    const merged = this.getMergedItems();
    const selectedItem = this.selectedItemId != null ? merged.get(this.selectedItemId) ?? null : null;

    let detailHtml = `<div class="dh-empty-state">
      <strong>Search any item or scroll to find your best farming map</strong>
      <p class="muted small">Pick an item above, check its dropping monsters via the 1-click Henesys.gg / MeowDB links, add those monsters below, and MapleSprint will rank every OSMS hunting map using your live Build &amp; Combat TTK and Accuracy.</p>
    </div>`;

    if (selectedItem) {
      const urls = buildItemLookupUrls(selectedItem.id, selectedItem.name);
      const cls = classifyItemDrop(selectedItem.id, selectedItem.fmUsual || selectedItem.npcPrice);
      const kindBadge = cls.isScroll ? "Scroll" : cls.isEquip ? "Equipment" : cls.isOre ? "Ore / Gem" : "Item";
      const mobIds = this.store.getMobIds(selectedItem.id);
      const mobOptions = Object.entries(cat.mobs)
        .slice(0, 800)
        .map(([id, m]) => `<option value="${escapeHtml(m.name)} #${id}"></option>`)
        .join("");

      const mobChipsHtml =
        mobIds.length === 0
          ? `<span class="muted small">No dropping monsters linked yet — check Henesys.gg or MeowDB and add them here.</span>`
          : mobIds
              .map((mid) => {
                const m = cat.mobs[mid];
                return `<span class="dh-mob-chip">
                  <span>${escapeHtml(m ? `${m.name} (Lv.${m.level ?? "?"})` : `Mob #${mid}`)}</span>
                  <button type="button" data-dh-remove-mob="${mid}" aria-label="Remove mob">×</button>
                </span>`;
              })
              .join("");

      const { buildInput, skill } = this.cb.getCombatContext();
      const ranked = rankMapsForDrop(mobIds, cat.guideMaps, cat.mobs, buildInput, skill);

      const mapsHtml =
        mobIds.length === 0
          ? ""
          : ranked.length === 0
          ? `<div class="muted small" style="padding:12px">No hunting maps in OSMS catalog spawn the selected monster(s).</div>`
          : `<div class="dh-maps-grid">${ranked
              .slice(0, 12)
              .map((r) => {
                const scoreCls = r.score >= 75 ? "pos" : r.score >= 45 ? "accent" : "warn";
                const b = r.bestTargetMob;
                const ttkStr = b.combat.hitRatePct <= 0 ? "Miss" : `${b.combat.avgTtkSec.toFixed(1)}s TTK`;
                return `<article class="dh-map-card">
                  <div class="dh-map-top">
                    <div>
                      <h4>${escapeHtml(r.mapName)}</h4>
                      <div class="muted small">${escapeHtml(r.street)}</div>
                    </div>
                    <div class="dh-score-badge ${scoreCls} num">${r.score}<span>/100</span></div>
                  </div>
                  <div class="dh-map-metrics num">
                    <span>Target Share <strong>${r.targetSharePct}%</strong> (${r.targetMobCount}/${r.totalSpawns})</span>
                    <span>Combat <strong>${ttkStr}</strong> · <strong>${Math.round(b.combat.hitRatePct)}%</strong> hit</span>
                    <span>Est. Target <strong>${r.estTargetKillsPerHr > 0 ? `${r.estTargetKillsPerHr}/h` : "—"}</strong></span>
                  </div>
                  <div class="dh-map-foot">
                    <span class="muted small">Main: ${escapeHtml(b.name)} (Lv.${b.level})</span>
                    <div class="controls-inline">
                      <a class="pill wake small-link" href="https://henesys.gg/maps/${r.mapId}" target="_blank" rel="noopener">Henesys ↗</a>
                      <a class="pill wake small-link" href="https://meowdb.com/msclassic/maps/${r.mapId}" target="_blank" rel="noopener">MeowDB ↗</a>
                      <button class="pill wake" type="button" data-dh-track-mob="${b.mobId}" data-dh-mob-name="${escapeHtml(b.name)}">🎯 Hunt Mob</button>
                    </div>
                  </div>
                </article>`;
              })
              .join("")}</div>`;

      detailHtml = `
        <div class="dh-selected-card">
          <div class="dh-selected-head">
            <div>
              <div class="dh-title-line">
                <span class="lib-meta-chip">${kindBadge}</span>
                <h3>${escapeHtml(selectedItem.name)}</h3>
                <span class="muted small num">#${selectedItem.id}</span>
              </div>
              <div class="dh-price-line small">
                ${
                  selectedItem.fmUsual > 0
                    ? `<span class="pos num">Cozy FM Usual: <strong>${selectedItem.fmUsual.toLocaleString()}</strong> mesos</span>`
                    : selectedItem.npcPrice > 0
                    ? `<span class="muted num">NPC Value: ${selectedItem.npcPrice.toLocaleString()} mesos</span>`
                    : `<span class="muted">No FM price yet (enable Cozy Markets in Setup for live FM pricing)</span>`
                }
              </div>
            </div>
            <div class="controls-inline">
              <a class="pill wake" href="${escapeHtml(urls.henesys)}" target="_blank" rel="noopener">Henesys.gg ↗</a>
              <a class="pill wake" href="${escapeHtml(urls.meowdb)}" target="_blank" rel="noopener">MeowDB ↗</a>
              <button class="btn primary" type="button" data-dh-track-item="${selectedItem.id}" data-dh-item-name="${escapeHtml(selectedItem.name)}">🎯 Track Item Hunt</button>
            </div>
          </div>

          <div class="dh-mobs-section">
            <div class="dh-mobs-head">
              <span class="label">Dropping Monsters (guided from Henesys.gg / MeowDB)</span>
              <div class="dh-mob-adder">
                <input id="dhMobInput" type="search" list="dhMobDatalist" placeholder="Add dropping monster (e.g. Wild Boar)..." value="${escapeHtml(this.mobQuery)}" />
                <datalist id="dhMobDatalist">${mobOptions}</datalist>
                <button class="pill wake" type="button" data-dh-add-mob="1">+ Add Mob</button>
              </div>
            </div>
            <div class="dh-mob-chips">${mobChipsHtml}</div>
          </div>
        </div>
        ${mapsHtml}
      `;
    }

    this.rootEl.innerHTML = `
      <div class="dh-search-bar">
        <input id="dhItemSearch" type="search" placeholder="Search any OSMS item or scroll (e.g. Gloves ATT 60%, Steely, Pan Lid)..." value="${escapeHtml(this.itemQuery)}" />
        <div data-dh-suggestions>${this.buildItemSuggestionsHtml()}</div>
      </div>
      ${detailHtml}
    `;
  }
}
