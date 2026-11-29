import { escapeHtml, formatCompact, formatDuration } from "./constants.js";
import type { ComputedTimeline, MapRollupSummary, TimelineBlock, TimelineStore } from "./timeline-model.js";
import type { MapRecord } from "./types.js";

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatShortMins(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h${m}m` : `${h}h`;
}

function buildSparklineSvg(blk: TimelineBlock, peakXph: number): string {
  const samples =
    blk.expSamples.length >= 2
      ? blk.expSamples.map((s) => s.xph)
      : blk.xph > 0
      ? [Math.round(blk.xph * 0.85), blk.xph, Math.round(blk.xph * 0.94), blk.xph]
      : [0, 0];
  const maxVal = Math.max(1, peakXph, ...samples);
  const w = 120;
  const h = 36;
  const step = samples.length > 1 ? w / (samples.length - 1) : w;
  const pts = samples.map((v, idx) => {
    const x = Number((idx * step).toFixed(1));
    const y = Number((h - 4 - (Math.max(0, v) / maxVal) * (h - 9)).toFixed(1));
    return `${x},${y}`;
  });
  const areaPts = `0,${h} ${pts.join(" ")} ${w},${h}`;
  const isLive = blk.kind === "live";
  const stroke = isLive ? "#4ade80" : "#ff9429";
  const fill = isLive ? "rgba(74,222,128,0.18)" : "rgba(255,148,41,0.18)";
  return `<svg class="tl-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <polygon points="${areaPts}" fill="${fill}" />
    <polyline points="${pts.join(" ")}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" />
  </svg>`;
}

export interface TimelineViewCallbacks {
  onMutate: () => void;
  onExportCsv: (computed: ComputedTimeline) => void;
  onToast: (title: string, detail: string) => void;
}

/**
 * Renders Option A De-Cluttered Studio Swimlane Timeline + Inspector Bar + Auto-Sprint Rules + Sprints/By-Map Table.
 */
export class TimelineView {
  private selectedBlockId: string | null = null;
  private tableMode: "sprints" | "bymap" = "sprints";
  private rulesOpen = false;
  private searchQuery = "";

  constructor(
    private readonly store: TimelineStore,
    private readonly rootEl: HTMLElement,
    private readonly getMaps: () => Record<number, MapRecord>,
    private readonly callbacks: TimelineViewCallbacks
  ) {
    this.bindEvents();
  }

  private bindEvents(): void {
    this.rootEl.addEventListener("click", (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      const blockEl = target.closest<HTMLElement>("[data-tl-block]");
      if (blockEl) {
        const id = blockEl.dataset.tlBlock || null;
        this.selectedBlockId = this.selectedBlockId === id ? null : id;
        this.render();
        return;
      }

      const modeBtn = target.closest<HTMLButtonElement>("[data-tl-table-mode]");
      if (modeBtn) {
        this.tableMode = modeBtn.dataset.tlTableMode === "bymap" ? "bymap" : "sprints";
        this.render();
        return;
      }

      const actionBtn = target.closest<HTMLButtonElement>("[data-tl-action]");
      if (!actionBtn) return;
      const action = actionBtn.dataset.tlAction;
      const blockId = actionBtn.dataset.blockId || this.selectedBlockId || "";

      if (action === "toggle-rules") {
        this.rulesOpen = !this.rulesOpen;
        this.render();
      } else if (action === "merge-next" && blockId) {
        if (this.store.mergeBlockWithNext(blockId)) {
          this.callbacks.onToast("Merged Sprints", "Combined adjacent sprint blocks on the timeline.");
          this.callbacks.onMutate();
          this.render();
        }
      } else if (action === "split-block" && blockId) {
        if (this.store.splitBlock(blockId)) {
          this.callbacks.onToast("Split Block", "Divided block cleanly on the timeline.");
          this.selectedBlockId = null;
          this.callbacks.onMutate();
          this.render();
        }
      } else if (action === "toggle-exclude" && blockId) {
        if (this.store.toggleExcludeBlock(blockId)) {
          this.callbacks.onMutate();
          this.render();
        }
      } else if (action === "reset-edits") {
        this.store.resetEdits();
        this.selectedBlockId = null;
        this.callbacks.onToast("Edits Reset", "Restored raw auto-detected sprint timeline.");
        this.callbacks.onMutate();
        this.render();
      } else if (action === "export-csv") {
        this.callbacks.onExportCsv(this.store.compute());
      } else if (action === "clear-history") {
        this.store.clearHistory();
        this.selectedBlockId = null;
        this.callbacks.onToast("Timeline Cleared", "All recorded sprint segments cleared.");
        this.callbacks.onMutate();
        this.render();
      }
    });

    this.rootEl.addEventListener("change", (ev) => {
      const input = ev.target as HTMLInputElement | null;
      if (!input || !input.dataset.tlRule) return;
      const key = input.dataset.tlRule as "minActiveMins" | "minKills" | "idleCloseMins" | "returnGraceSecs";
      this.store.setRules({ [key]: Number(input.value) });
      this.callbacks.onMutate();
      this.render();
    });

    this.rootEl.addEventListener("input", (ev) => {
      const input = ev.target as HTMLInputElement | null;
      if (!input || input.id !== "tlSearchInput") return;
      this.searchQuery = input.value.trim().toLowerCase();
      this.renderTableOnly();
    });
  }

  private renderTableOnly(): void {
    const tbodyWrap = this.rootEl.querySelector<HTMLElement>("[data-tl-table-wrap]");
    if (!tbodyWrap) return;
    tbodyWrap.innerHTML = this.buildTableHtml(this.store.compute(), this.getMaps());
  }

  private mapLabel(mapId: number | null, maps: Record<number, MapRecord>): string {
    if (mapId == null) return "Idle / AFK";
    return maps[mapId]?.name || `Map #${mapId}`;
  }

  private buildRailHtml(computed: ComputedTimeline, maps: Record<number, MapRecord>): string {
    if (computed.blocks.length === 0) {
      return `<div class="tl-empty">
        <strong>No sprints recorded yet</strong>
        <p class="muted small">Start grinding in-game and MapleSprint will automatically segment maps, absorb quick town pot-runs, and plot your EXP/hr sparklines here.</p>
      </div>`;
    }

    const totalSpan = Math.max(60_000, computed.windowEndTs - computed.windowStartTs);
    const tickCount = 5;
    const ticksHtml = Array.from({ length: tickCount }, (_, i) => {
      const frac = i / (tickCount - 1);
      const ts = computed.windowStartTs + totalSpan * frac;
      return `<span class="tl-tick" style="left:${(frac * 100).toFixed(1)}%">${formatClock(ts)}</span>`;
    }).join("");

    const gridLinesHtml = Array.from({ length: tickCount }, (_, i) => {
      const left = (i / (tickCount - 1)) * 100;
      return `<span class="tl-gridline" style="left:${left.toFixed(1)}%"></span>`;
    }).join("");

    // Use proportional flex weights with a clean minimum width so short blocks stay clickable
    const blocksHtml = computed.blocks
      .map((blk) => {
        const durMs = Math.max(30_000, blk.endTs - blk.startTs);
        const weight = Math.max(1, Math.round(durMs / 15_000));
        const selected = this.selectedBlockId === blk.id;
        const mapName = this.mapLabel(blk.mapId, maps);
        const durShort = formatShortMins(blk.activeMs || durMs);
        const netPrefix = blk.netMesos >= 0 ? "+" : "";
        const tooltip =
          blk.kind === "idle"
            ? `Idle gap · ${formatShortMins(durMs)} (${formatClock(blk.startTs)} – ${formatClock(blk.endTs)})`
            : `${mapName}${blk.channel ? ` (Ch.${blk.channel})` : ""} · ${durShort} · ${formatCompact(blk.xph)} EXP/h · ${blk.kills} kills · Net ${netPrefix}${formatCompact(blk.netMesos)}`;

        if (blk.kind === "idle") {
          return `<div class="tl-block is-idle" style="flex:${Math.min(weight, 8)} 1 36px" title="${escapeHtml(tooltip)}">
            <span class="tl-idle-lbl">${durShort}</span>
          </div>`;
        }

        if (blk.kind === "transit") {
          return `<button type="button" class="tl-block is-transit ${blk.excluded ? "is-excluded" : ""} ${selected ? "is-selected" : ""}" style="flex:${Math.min(weight, 6)} 1 40px" data-tl-block="${escapeHtml(blk.id)}" title="${escapeHtml(tooltip)}">
            <span class="tl-transit-dot"></span>
          </button>`;
        }

        // De-cluttered Option A Sprint block: ONLY compact duration + XPH over the inline sparkline (NO map name inside!)
        const badgePrefix = blk.kind === "live" ? `<span class="tl-live-dot"></span>LIVE` : durShort;
        const xphChip = blk.xph > 0 ? `${formatCompact(blk.xph)}/h` : "—";
        return `<button type="button" class="tl-block is-${blk.kind} ${blk.excluded ? "is-excluded" : ""} ${selected ? "is-selected" : ""}" style="flex:${weight} 1 92px" data-tl-block="${escapeHtml(blk.id)}" title="${escapeHtml(tooltip)}">
          ${buildSparklineSvg(blk, computed.peakXph)}
          <div class="tl-block-metrics">
            <span class="tl-dur">${badgePrefix}</span>
            <span class="tl-xph num">${escapeHtml(xphChip)}</span>
          </div>
        </button>`;
      })
      .join("");

    return `<div class="tl-rail-shell">
      <div class="tl-axis">${ticksHtml}</div>
      <div class="tl-track">
        <div class="tl-gridlines">${gridLinesHtml}</div>
        <div class="tl-lane">${blocksHtml}</div>
      </div>
    </div>`;
  }

  private buildInspectorHtml(computed: ComputedTimeline, maps: Record<number, MapRecord>): string {
    const selected =
      computed.blocks.find((b) => b.id === this.selectedBlockId && b.kind !== "idle") ??
      computed.sprints[computed.sprints.length - 1] ??
      null;

    if (!selected) {
      return `<div class="tl-inspector empty muted small">Click any sprint block on the timeline to inspect map details, merge, split, or exclude.</div>`;
    }

    const idx = computed.blocks.findIndex((b) => b.id === selected.id);
    const hasNext = computed.blocks.slice(idx + 1).some((b) => b.kind !== "idle");
    const mapName = this.mapLabel(selected.mapId, maps);
    const netSign = selected.netMesos >= 0 ? "+" : "";
    const netCls = selected.netMesos >= 0 ? "pos" : "neg";
    const hasEdits =
      this.store.edits.mergedPairs.length > 0 ||
      this.store.edits.excludedIds.length > 0 ||
      this.store.segments.some((s) => s.forcedSplit);

    return `<div class="tl-inspector">
      <div class="tl-insp-info">
        <div class="tl-insp-title">
          <span class="tl-kind-pill is-${selected.kind}">${selected.kind === "live" ? "LIVE" : selected.kind.toUpperCase()}</span>
          <strong>${escapeHtml(mapName)}</strong>
          ${selected.channel ? `<span class="muted small">Ch.${selected.channel}</span>` : ""}
          <span class="muted small">${formatClock(selected.startTs)} – ${formatClock(selected.endTs)}</span>
        </div>
        <div class="tl-insp-stats num">
          <span>Active <strong>${formatDuration(selected.activeMs)}</strong></span>
          <span>EXP/h <strong class="accent">${formatCompact(selected.xph)}</strong></span>
          <span>Kills <strong>${selected.kills.toLocaleString()}</strong> (${selected.kpm}/m)</span>
          <span>Net <strong class="${netCls}">${netSign}${formatCompact(selected.netMesos)}</strong></span>
          <span>Drops <strong>${selected.drops}</strong></span>
        </div>
      </div>
      <div class="tl-insp-actions">
        ${hasNext ? `<button class="pill wake" type="button" data-tl-action="merge-next" data-block-id="${escapeHtml(selected.id)}">⇄ Merge Next</button>` : ""}
        <button class="pill wake" type="button" data-tl-action="split-block" data-block-id="${escapeHtml(selected.id)}">✂ Split</button>
        <button class="pill wake" type="button" data-tl-action="toggle-exclude" data-block-id="${escapeHtml(selected.id)}">${selected.excluded ? "↺ Restore" : "✕ Exclude"}</button>
        ${hasEdits ? `<button class="pill wake" type="button" data-tl-action="reset-edits">↺ Reset Edits</button>` : ""}
      </div>
    </div>`;
  }

  private buildTableHtml(computed: ComputedTimeline, maps: Record<number, MapRecord>): string {
    const q = this.searchQuery;
    if (this.tableMode === "bymap") {
      const rows = computed.byMap.filter((m) => !q || this.mapLabel(m.mapId, maps).toLowerCase().includes(q));
      if (rows.length === 0) {
        return `<div class="muted small" style="padding:14px">No map rollups match your filter yet.</div>`;
      }
      return `<div class="table-wrap"><table class="splits-table">
        <thead><tr><th>Map</th><th>Sprints</th><th>Active</th><th>Avg EXP/h</th><th>Best EXP/h</th><th>Kills</th><th>Net Mesos</th><th>Drops</th></tr></thead>
        <tbody>${rows
          .map((m: MapRollupSummary) => {
            const netCls = m.netMesos >= 0 ? "pos" : "neg";
            return `<tr>
              <td><strong>${escapeHtml(this.mapLabel(m.mapId, maps))}</strong></td>
              <td class="num">${m.sprintCount}</td>
              <td class="num">${formatDuration(m.activeMs)}</td>
              <td class="num accent">${formatCompact(m.xph)}</td>
              <td class="num">${formatCompact(m.bestXph)}</td>
              <td class="num">${m.kills.toLocaleString()}</td>
              <td class="num ${netCls}">${m.netMesos >= 0 ? "+" : ""}${formatCompact(m.netMesos)}</td>
              <td class="num">${m.drops}</td>
            </tr>`;
          })
          .join("")}</tbody>
      </table></div>`;
    }

    const rows = [...computed.blocks]
      .filter((b) => b.kind !== "idle")
      .reverse()
      .filter((b) => !q || this.mapLabel(b.mapId, maps).toLowerCase().includes(q));

    if (rows.length === 0) {
      return `<div class="muted small" style="padding:14px">No sprint blocks recorded yet.</div>`;
    }

    return `<div class="table-wrap"><table class="splits-table">
      <thead><tr><th>Window</th><th>Map</th><th>Active</th><th>EXP</th><th>EXP/h</th><th>Kills</th><th>Net Mesos</th><th>Drops</th></tr></thead>
      <tbody>${rows
        .map((b) => {
          const isSel = b.id === this.selectedBlockId;
          const netCls = b.netMesos >= 0 ? "pos" : "neg";
          return `<tr class="${isSel ? "tl-row-selected" : ""} ${b.excluded ? "tl-row-excluded" : ""}" data-tl-block="${escapeHtml(b.id)}" style="cursor:pointer">
            <td class="num small">${formatClock(b.startTs)}–${formatClock(b.endTs)}</td>
            <td><span class="tl-kind-dot is-${b.kind}"></span><strong>${escapeHtml(this.mapLabel(b.mapId, maps))}</strong>${b.channel ? ` <span class="muted small">Ch.${b.channel}</span>` : ""}</td>
            <td class="num">${formatDuration(b.activeMs)}</td>
            <td class="num">${formatCompact(b.exp)}</td>
            <td class="num accent">${b.xph > 0 ? formatCompact(b.xph) : "—"}</td>
            <td class="num">${b.kills.toLocaleString()}</td>
            <td class="num ${netCls}">${b.netMesos >= 0 ? "+" : ""}${formatCompact(b.netMesos)}</td>
            <td class="num">${b.drops}</td>
          </tr>`;
        })
        .join("")}</tbody>
    </table></div>`;
  }

  public render(): void {
    const maps = this.getMaps();
    const computed = this.store.compute();
    const rules = this.store.rules;
    const totalSprints = computed.sprints.length;

    const rulesDrawerHtml = this.rulesOpen
      ? `<div class="tl-rules-drawer">
          <div class="tl-rule-field"><label>Min Active (min)</label><input type="number" min="0" max="120" value="${rules.minActiveMins}" data-tl-rule="minActiveMins" /></div>
          <div class="tl-rule-field"><label>Min Kills</label><input type="number" min="0" max="5000" value="${rules.minKills}" data-tl-rule="minKills" /></div>
          <div class="tl-rule-field"><label>Idle Close (min)</label><input type="number" min="1" max="60" value="${rules.idleCloseMins}" data-tl-rule="idleCloseMins" /></div>
          <div class="tl-rule-field"><label>Return Grace (sec)</label><input type="number" min="0" max="600" value="${rules.returnGraceSecs}" data-tl-rule="returnGraceSecs" /></div>
        </div>`
      : "";

    this.rootEl.innerHTML = `
      <div class="card-head tl-head">
        <div>
          <span class="label">Autonomous Sprints &amp; Timeline</span>
          <span class="muted small tl-summary-line">${totalSprints} sprint${totalSprints === 1 ? "" : "s"} · ${formatDuration(computed.totalActiveMs)} active · Peak ${computed.peakXph > 0 ? `${formatCompact(computed.peakXph)} EXP/h` : "—"}</span>
        </div>
        <div class="controls-inline">
          <button class="pill wake ${this.rulesOpen ? "active" : ""}" type="button" data-tl-action="toggle-rules">⚙ Auto-Sprint Rules</button>
          <button class="pill wake" type="button" data-tl-action="export-csv">Export CSV</button>
          <button class="pill wake" type="button" data-tl-action="clear-history">Clear</button>
        </div>
      </div>
      ${rulesDrawerHtml}
      ${this.buildRailHtml(computed, maps)}
      ${this.buildInspectorHtml(computed, maps)}
      <div class="tl-table-bar">
        <div class="tl-mode-pills">
          <button type="button" class="pill ${this.tableMode === "sprints" ? "active" : ""}" data-tl-table-mode="sprints">Computed Sprints (${totalSprints})</button>
          <button type="button" class="pill ${this.tableMode === "bymap" ? "active" : ""}" data-tl-table-mode="bymap">By Map Rollup (${computed.byMap.length})</button>
        </div>
        <input id="tlSearchInput" class="tl-search" type="search" placeholder="Filter by map name..." value="${escapeHtml(this.searchQuery)}" />
      </div>
      <div data-tl-table-wrap>${this.buildTableHtml(computed, maps)}</div>
    `;
  }
}
