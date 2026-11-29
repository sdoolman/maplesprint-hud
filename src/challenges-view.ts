import {
  populateItemDatalist,
  populateMobDatalist,
  resolveItemFromQuery,
  resolveMobFromQuery,
} from "./catalog-search.js";
import {
  CLASSIC_EXP_TABLE,
  DEFAULT_VALUABLE_DROP_MIN,
  DROP_FILTER_LABELS,
  escapeHtml,
  formatCompact,
} from "./constants.js";
import { getEl } from "./dom.js";
import type { MarketPriceEntry } from "./market-source.js";
import {
  SPRINT_CONFIG,
  renderChallengesTabHtml,
  renderHudChallengesHtml,
  type SprintStore,
} from "./sprints.js";
import type { PaceCalibrationProfile } from "./timeline-model.js";
import type { CatalogData, ChallengeMobContext, ChallengeTemplate, DropFilterKind } from "./types.js";

export interface ChallengesControllerDeps {
  store: SprintStore;
  getCatalog: () => CatalogData;
  getMarketPrices: () => Record<number, MarketPriceEntry>;
  getEffectiveLevel: () => number;
  getMobContext: () => ChallengeMobContext;
  getAutoSprintsCount: () => number;
  getPaceProfile: () => PaceCalibrationProfile;
  onToast: (title: string, detail: string) => void;
}

/**
 * Owns the Challenges tab UI: Active Board, Top 20 Library, Drag & Drop,
 * Pace-Sync controls, and the inline Challenge Customizer drawer.
 */
export class ChallengesViewController {
  private readonly viewChallenges = getEl("viewChallenges");
  private readonly activeZone = getEl("challengesActiveZone");
  private readonly libraryZone = getEl("challengesLibraryZone");
  private readonly activeCountEl = getEl("activeChallengesCount");
  private readonly weeklySprintsTag = getEl("weeklySprintsTag");
  private readonly syncBtn = getEl("syncChallengesBtn");
  private readonly resetSyncBtn = getEl("resetChallengesSyncBtn");
  private readonly rerollAllBtn = getEl("rerollAllChallengesBtn");
  private readonly clearBtn = getEl("clearChallengesBtn");
  private readonly activeList = getEl("challengesActiveList");
  private readonly categoryFilter = getEl("challengeCategoryFilter");
  private readonly configDrawer = getEl("challengeConfigDrawer");
  private readonly libraryList = getEl("challengesLibraryList");
  private readonly hudList = getEl("hudChallengesList");

  private editingTemplate: ChallengeTemplate | null = null;
  private dragged: { id: string; source: "active" | "library" } | null = null;

  constructor(private readonly deps: ChallengesControllerDeps) {
    this.wireEvents();
  }

  private wireEvents(): void {
    this.activeList.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const rerollBtn = target?.closest("[data-reroll-challenge]");
      if (rerollBtn) {
        const id = rerollBtn.getAttribute("data-reroll-challenge");
        if (!id) return;
        this.deps.store.rerollSlot(id, this.deps.getEffectiveLevel(), this.deps.getMobContext());
        this.render();
        return;
      }
      const unpinBtn = target?.closest("[data-unpin-challenge]");
      if (unpinBtn) {
        const id = unpinBtn.getAttribute("data-unpin-challenge");
        if (!id) return;
        this.deps.store.unpinChallenge(id);
        this.render();
      }
    });

    this.libraryList.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const cfgBtn = target?.closest("[data-config-challenge]");
      if (cfgBtn) {
        const id = cfgBtn.getAttribute("data-config-challenge");
        const lib = this.deps.store.getLibrary(this.deps.getEffectiveLevel(), this.deps.getMobContext());
        const tpl = lib.find((t) => t.id === id);
        if (tpl) this.openConfigDrawer(tpl);
        return;
      }
      const pinBtn = target?.closest("[data-pin-challenge]");
      if (pinBtn) {
        const id = pinBtn.getAttribute("data-pin-challenge");
        if (!id) return;
        this.deps.store.pinChallenge(id, this.deps.getEffectiveLevel(), this.deps.getMobContext());
        this.render();
        return;
      }
      const unpinBtn = target?.closest("[data-unpin-challenge]");
      if (unpinBtn) {
        const id = unpinBtn.getAttribute("data-unpin-challenge");
        if (!id) return;
        this.deps.store.unpinChallenge(id);
        this.render();
      }
    });

    this.configDrawer.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (target?.closest("[data-ch-cfg-cancel]")) {
        this.closeConfigDrawer();
        return;
      }
      if (target?.closest("[data-ch-cfg-save]")) {
        this.saveConfigDrawer();
      }
    });

    this.viewChallenges.addEventListener("dragstart", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const item = target?.closest("[data-challenge-id][data-drag-source]");
      if (!item) return;
      const id = item.getAttribute("data-challenge-id");
      const src = item.getAttribute("data-drag-source");
      if (!id || (src !== "active" && src !== "library")) return;
      this.dragged = { id, source: src };
      item.classList.add("is-dragging");
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", `${src}:${id}`);
      }
    });

    this.viewChallenges.addEventListener("dragend", () => {
      this.dragged = null;
      for (const el of this.viewChallenges.querySelectorAll(".is-dragging, .drag-over")) {
        el.classList.remove("is-dragging", "drag-over");
      }
    });

    this.wireDropZone(this.activeZone, "library", (id) => {
      this.deps.store.pinChallenge(id, this.deps.getEffectiveLevel(), this.deps.getMobContext());
    });
    this.wireDropZone(this.libraryZone, "active", (id) => {
      this.deps.store.unpinChallenge(id);
    });

    this.syncBtn.addEventListener("click", () => {
      const pace = this.deps.getPaceProfile();
      if (!pace.hasData) {
        this.deps.onToast("No Pace Data Yet", "Grind for at least 30s so MapleSprint can measure your EXP/hr & kills/min.");
        return;
      }
      this.deps.store.applyPaceSync(pace, this.deps.getEffectiveLevel(), this.deps.getMobContext());
      this.render();
      this.deps.onToast("⚡ Challenges Synced to Your Pace", `Calibrated from ${formatCompact(pace.xph)} EXP/h · ${pace.kpm} kills/m.`);
    });

    this.resetSyncBtn.addEventListener("click", () => {
      this.deps.store.resetPaceSync(this.deps.getEffectiveLevel(), this.deps.getMobContext());
      this.render();
      this.deps.onToast("Defaults Restored", "Challenge library reset to standard Top-20 targets.");
    });

    this.rerollAllBtn.addEventListener("click", () => {
      this.deps.store.rerollAll(this.deps.getEffectiveLevel(), this.deps.getMobContext());
      this.render();
    });

    this.clearBtn.addEventListener("click", () => {
      this.deps.store.clearBoard();
      this.render();
    });

    this.categoryFilter.addEventListener("change", () => this.render());
  }

  private wireDropZone(
    zoneEl: HTMLElement,
    expectedSource: "active" | "library",
    onDropId: (id: string) => void
  ): void {
    zoneEl.addEventListener("dragover", (ev) => {
      if (!this.dragged || this.dragged.source !== expectedSource) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
      zoneEl.classList.add("drag-over");
    });
    zoneEl.addEventListener("dragleave", (ev) => {
      const related = ev.relatedTarget instanceof Node ? ev.relatedTarget : null;
      if (!related || !zoneEl.contains(related)) zoneEl.classList.remove("drag-over");
    });
    zoneEl.addEventListener("drop", (ev) => {
      zoneEl.classList.remove("drag-over");
      if (!this.dragged || this.dragged.source !== expectedSource) return;
      ev.preventDefault();
      const { id } = this.dragged;
      this.dragged = null;
      onDropId(id);
      this.render();
    });
  }

  private closeConfigDrawer(): void {
    this.editingTemplate = null;
    this.configDrawer.classList.add("hidden");
    this.configDrawer.innerHTML = "";
  }

  private openConfigDrawer(tpl: ChallengeTemplate): void {
    this.editingTemplate = { ...tpl };
    const lv = this.deps.getEffectiveLevel();
    const reqExp = CLASSIC_EXP_TABLE[lv] || 50_000;
    const cat = this.deps.getCatalog();

    let fieldsHtml = "";
    if (tpl.metric === "exp") {
      const pct = tpl.pctTarget ?? Math.max(1, Math.round((tpl.target / reqExp) * 100));
      fieldsHtml = `<label class="tl-rule-field"><span>Target +% EXP</span><input id="chCfgPrimary" type="number" min="1" max="500" value="${pct}" /></label>`;
    } else if (tpl.metric === "mob_kills") {
      fieldsHtml = `
        <label class="tl-rule-field"><span>Monster</span><input id="chCfgEntity" type="search" list="chCfgMobList" value="${escapeHtml(tpl.mobName || `Mob #${tpl.mobId}`)} #${tpl.mobId}" /><datalist id="chCfgMobList"></datalist></label>
        <label class="tl-rule-field"><span>Kill Target</span><input id="chCfgPrimary" type="number" min="1" max="100000" value="${tpl.target}" /></label>`;
    } else if (tpl.metric === "specific_item") {
      fieldsHtml = `
        <label class="tl-rule-field"><span>Item / Scroll</span><input id="chCfgEntity" type="search" list="chCfgItemList" value="${escapeHtml(tpl.itemName || `Item #${tpl.itemId}`)} #${tpl.itemId}" /><datalist id="chCfgItemList"></datalist></label>
        <label class="tl-rule-field"><span>Quantity</span><input id="chCfgPrimary" type="number" min="1" max="9999" value="${tpl.target}" /></label>`;
    } else if (tpl.metric === "drop_category") {
      const filterOpts = (Object.keys(DROP_FILTER_LABELS) as DropFilterKind[])
        .map((k) => `<option value="${k}" ${tpl.dropFilter === k ? "selected" : ""}>${escapeHtml(DROP_FILTER_LABELS[k])}</option>`)
        .join("");
      fieldsHtml = `
        <label class="tl-rule-field"><span>Drop Kind</span><select id="chCfgDropFilter">${filterOpts}</select></label>
        <label class="tl-rule-field"><span>Count</span><input id="chCfgPrimary" type="number" min="1" max="10000" value="${tpl.target}" /></label>
        <label class="tl-rule-field"><span>Valuable Min FM</span><input id="chCfgSecondary" type="number" min="1000" step="5000" value="${tpl.minValue ?? DEFAULT_VALUABLE_DROP_MIN}" /></label>`;
    } else if (tpl.metric === "untouchable") {
      fieldsHtml = `
        <label class="tl-rule-field"><span>Kill Target</span><input id="chCfgPrimary" type="number" min="10" max="10000" value="${tpl.target}" /></label>
        <label class="tl-rule-field"><span>Max Damage Cap</span><input id="chCfgSecondary" type="number" min="100" step="250" value="${tpl.damageCap}" /></label>`;
    } else if (tpl.metric === "frugal") {
      const pct = tpl.pctTarget ?? Math.max(1, Math.round((tpl.target / reqExp) * 100));
      fieldsHtml = `
        <label class="tl-rule-field"><span>Target +% EXP</span><input id="chCfgPrimary" type="number" min="1" max="500" value="${pct}" /></label>
        <label class="tl-rule-field"><span>Max Potions</span><input id="chCfgSecondary" type="number" min="0" max="500" value="${tpl.potionCap}" /></label>`;
    } else if (tpl.metric === "pace_xph") {
      fieldsHtml = `
        <label class="tl-rule-field"><span>Duration (min)</span><input id="chCfgPrimary" type="number" min="1" max="240" value="${tpl.target}" /></label>
        <label class="tl-rule-field"><span>Min EXP/h</span><input id="chCfgSecondary" type="number" min="1000" step="5000" value="${tpl.minXph}" /></label>`;
    } else if (tpl.metric === "pace_kpm") {
      fieldsHtml = `
        <label class="tl-rule-field"><span>Duration (min)</span><input id="chCfgPrimary" type="number" min="1" max="240" value="${tpl.target}" /></label>
        <label class="tl-rule-field"><span>Min Kills/m</span><input id="chCfgSecondary" type="number" min="1" max="500" value="${tpl.minKpm}" /></label>`;
    } else {
      fieldsHtml = `<label class="tl-rule-field"><span>Target (${escapeHtml(tpl.unit)})</span><input id="chCfgPrimary" type="number" min="1" max="100000000" value="${tpl.target}" /></label>`;
    }

    this.configDrawer.innerHTML = `
      <div class="ch-cfg-head">
        <strong>Customize: ${escapeHtml(tpl.title)}</strong>
        <button type="button" class="pill wake" data-ch-cfg-cancel="1">Cancel</button>
      </div>
      <div class="ch-cfg-fields">${fieldsHtml}</div>
      <div class="ch-cfg-foot">
        <button type="button" class="btn primary" data-ch-cfg-save="1">Save &amp; Pin to Board</button>
      </div>
    `;
    this.configDrawer.classList.remove("hidden");

    const mobDl = this.configDrawer.querySelector<HTMLDataListElement>("#chCfgMobList");
    if (mobDl) populateMobDatalist(mobDl, cat.mobs);
    const itemDl = this.configDrawer.querySelector<HTMLDataListElement>("#chCfgItemList");
    if (itemDl) populateItemDatalist(itemDl, cat.items, this.deps.getMarketPrices());
  }

  private saveConfigDrawer(): void {
    if (!this.editingTemplate) return;
    const tpl = this.editingTemplate;
    const cat = this.deps.getCatalog();
    const market = this.deps.getMarketPrices();
    const primary = Math.max(1, Number((document.getElementById("chCfgPrimary") as HTMLInputElement | null)?.value) || tpl.target);
    const secondary = Math.max(0, Number((document.getElementById("chCfgSecondary") as HTMLInputElement | null)?.value) || 0);
    const entityRaw = (document.getElementById("chCfgEntity") as HTMLInputElement | null)?.value?.trim() || "";
    const reqExp = CLASSIC_EXP_TABLE[this.deps.getEffectiveLevel()] || 50_000;

    let custom: ChallengeTemplate = { ...tpl };
    if (tpl.metric === "exp") {
      custom = { ...tpl, pctTarget: primary, target: Math.max(500, Math.round(reqExp * (primary / 100))), title: `Gain +${primary}% EXP` };
    } else if (tpl.metric === "mob_kills") {
      const resolved = resolveMobFromQuery(entityRaw, cat.mobs);
      const mobId = resolved?.id ?? tpl.mobId;
      const mobName = resolved?.name ?? tpl.mobName ?? `Mob #${mobId}`;
      custom = { ...tpl, id: `ch_mob_${mobId}`, mobId, mobName, target: primary, title: `Hunt ${primary}× ${mobName}` };
    } else if (tpl.metric === "specific_item") {
      const resolved = resolveItemFromQuery(entityRaw, cat.items, market);
      const itemId = resolved?.id ?? tpl.itemId;
      const itemName = resolved?.name ?? tpl.itemName ?? `Item #${itemId}`;
      custom = { ...tpl, id: `ch_item_${itemId}`, itemId, itemName, target: primary, title: `Loot ${primary}× ${itemName}` };
    } else if (tpl.metric === "drop_category") {
      const dropFilter = ((document.getElementById("chCfgDropFilter") as HTMLSelectElement | null)?.value || tpl.dropFilter) as DropFilterKind;
      const minValue = Math.max(1000, secondary || DEFAULT_VALUABLE_DROP_MIN);
      const label =
        dropFilter === "valuable"
          ? `Loot ${primary} Valuable Drops (≥ ${formatCompact(minValue)} FM)`
          : `Loot ${primary} ${DROP_FILTER_LABELS[dropFilter]}`;
      custom = { ...tpl, id: `ch_drop_${dropFilter}_${primary}`, dropFilter, minValue, target: primary, unit: dropFilter === "all" ? "drops" : dropFilter, title: label };
    } else if (tpl.metric === "untouchable") {
      const cap = Math.max(100, secondary || tpl.damageCap);
      custom = { ...tpl, target: primary, damageCap: cap, title: `Untouchable: ${primary} kills < ${cap.toLocaleString()} dmg` };
    } else if (tpl.metric === "frugal") {
      const cap = Math.max(0, secondary);
      custom = { ...tpl, pctTarget: primary, target: Math.max(500, Math.round(reqExp * (primary / 100))), potionCap: cap, title: `Frugal: +${primary}% EXP ≤ ${cap} pots` };
    } else if (tpl.metric === "pace_xph") {
      const minXph = Math.max(1000, secondary || tpl.minXph);
      custom = { ...tpl, target: primary, minXph, title: `Speedrun: ≥ ${formatCompact(minXph)} EXP/h for ${primary}m` };
    } else if (tpl.metric === "pace_kpm") {
      const minKpm = Math.max(1, secondary || tpl.minKpm);
      custom = { ...tpl, target: primary, minKpm, title: `Kill Frenzy: ≥ ${minKpm} kills/m for ${primary}m` };
    } else if (tpl.metric === "kills") {
      custom = { ...tpl, target: primary, title: `Slay ${primary.toLocaleString()} monsters` };
    } else if (tpl.metric === "mesos") {
      custom = { ...tpl, target: primary, title: `Earn ${formatCompact(primary)} gross (mesos + drops)` };
    } else if (tpl.metric === "mesos_net") {
      custom = { ...tpl, target: primary, title: `Net Profit +${formatCompact(primary)} (after supplies)` };
    } else if (tpl.metric === "jackpot") {
      custom = { ...tpl, target: primary, title: `Jackpot Drop ≥ ${formatCompact(primary)} FM` };
    } else if (tpl.metric === "maps") {
      custom = { ...tpl, target: primary, title: `Train across ${primary} hunting maps` };
    } else if (tpl.metric === "active_mins") {
      custom = { ...tpl, target: primary, title: `${primary} min active grinding` };
    } else if (tpl.metric === "weekly_sprints") {
      custom = { ...tpl, target: primary, title: `Complete ${primary} auto-sprints` };
    }

    this.deps.store.pinCustomChallenge(custom);
    this.closeConfigDrawer();
    this.render();
    this.deps.onToast("Challenge Pinned", custom.title);
  }

  public render(): void {
    const lib = this.deps.store.getLibrary(this.deps.getEffectiveLevel(), this.deps.getMobContext());
    const autoSprints = this.deps.getAutoSprintsCount();
    this.activeCountEl.textContent = `${this.deps.store.activeChallenges.length} / ${SPRINT_CONFIG.maxActiveChallenges} active`;
    this.weeklySprintsTag.textContent = `${autoSprints} auto-sprint${autoSprints === 1 ? "" : "s"}`;
    this.resetSyncBtn.classList.toggle("hidden", !this.deps.store.paceProfile?.hasData);
    this.syncBtn.classList.toggle("active", Boolean(this.deps.store.paceProfile?.hasData));
    this.hudList.innerHTML = renderHudChallengesHtml(this.deps.store.activeChallenges);
    if (!this.viewChallenges.classList.contains("hidden")) {
      const { activeHtml, libHtml } = renderChallengesTabHtml(
        this.deps.store.activeChallenges,
        lib,
        this.categoryFilter.value || "All"
      );
      this.activeList.innerHTML = activeHtml;
      this.libraryList.innerHTML = libHtml;
    }
  }
}
