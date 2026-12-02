import { formatCompact, formatDurationShort } from "./constants.js";
import { loadJson, saveJson } from "./session-model.js";
import type { PipSnapshot, StorageLike } from "./types.js";

interface DocumentPictureInPictureApi {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
}

interface WindowWithDocumentPip extends Window {
  documentPictureInPicture?: DocumentPictureInPictureApi;
}

export type PipLayoutMode = "ticker" | "grid" | "vertical";
export type PipWidgetId = "xph" | "level" | "net" | "kills" | "vitals" | "goal" | "timer";

export interface PipWidgetDef {
  id: PipWidgetId;
  label: string;
  shortLabel: string;
}

export const PIP_WIDGET_CATALOG: readonly PipWidgetDef[] = Object.freeze([
  { id: "xph", label: "EXP / hr", shortLabel: "EXP/h" },
  { id: "level", label: "Lv & % + ETA", shortLabel: "LV" },
  { id: "net", label: "Net Balance", shortLabel: "NET" },
  { id: "kills", label: "Kills / Min", shortLabel: "KPM" },
  { id: "vitals", label: "HP / MP Bars", shortLabel: "HP/MP" },
  { id: "goal", label: "Active Goal", shortLabel: "GOAL" },
  { id: "timer", label: "Sprint Timer", shortLabel: "TIME" },
]);

const VALID_WIDGET_IDS = new Set<PipWidgetId>(PIP_WIDGET_CATALOG.map((w) => w.id));
const VALID_MODES = new Set<PipLayoutMode>(["ticker", "grid", "vertical"]);

export interface PipLayoutPrefs {
  mode: PipLayoutMode;
  widgets: PipWidgetId[];
}

export const DEFAULT_PIP_LAYOUT: Readonly<PipLayoutPrefs> = Object.freeze({
  mode: "grid" as PipLayoutMode,
  widgets: ["xph", "level", "net", "kills"] as PipWidgetId[],
});

export const DEFAULT_PIP_CONFIG = Object.freeze({
  width: 316,
  height: 126,
  fallbackHeight: 150,
  windowName: "MapleSprintMini",
  defaultTitle: "MapleSprint Mini",
});

export type PipConfig = typeof DEFAULT_PIP_CONFIG;

export function sanitizePipLayoutPrefs(raw: unknown): PipLayoutPrefs {
  if (!raw || typeof raw !== "object") {
    return { mode: DEFAULT_PIP_LAYOUT.mode, widgets: [...DEFAULT_PIP_LAYOUT.widgets] };
  }
  const obj = raw as Partial<PipLayoutPrefs>;
  const mode: PipLayoutMode = obj.mode && VALID_MODES.has(obj.mode) ? obj.mode : DEFAULT_PIP_LAYOUT.mode;
  const seen = new Set<PipWidgetId>();
  const widgets: PipWidgetId[] = [];
  if (Array.isArray(obj.widgets)) {
    for (const id of obj.widgets) {
      if (VALID_WIDGET_IDS.has(id as PipWidgetId) && !seen.has(id as PipWidgetId)) {
        seen.add(id as PipWidgetId);
        widgets.push(id as PipWidgetId);
      }
    }
  }
  return {
    mode,
    widgets: widgets.length > 0 ? widgets : [...DEFAULT_PIP_LAYOUT.widgets],
  };
}

export function reorderPipWidgets(
  list: readonly PipWidgetId[],
  fromId: PipWidgetId,
  toId: PipWidgetId
): PipWidgetId[] {
  const next = [...list];
  const fromIdx = next.indexOf(fromId);
  const toIdx = next.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return next;
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function computePipWindowSize(
  prefs: PipLayoutPrefs,
  editing: boolean
): { width: number; height: number } {
  const count = Math.max(1, prefs.widgets.length);
  const editExtra = editing ? 158 : 0;

  if (prefs.mode === "ticker") {
    const width = Math.min(620, Math.max(260, 88 + count * 92));
    return { width, height: 42 + editExtra };
  }
  if (prefs.mode === "vertical") {
    return { width: editing ? 248 : 178, height: 28 + count * 42 + editExtra };
  }
  // Compact 2-column grid
  const rows = Math.ceil(count / 2);
  return { width: 316, height: 32 + rows * 46 + editExtra };
}

interface WidgetRenderNodes {
  primary: HTMLElement;
  sub?: HTMLElement;
  bar?: HTMLElement;
  bar2?: HTMLElement;
}

/**
 * Manages the always-on-top Document Picture-in-Picture mini overlay with customizable
 * drag-reordered widgets, 3 compact layout modes (Ticker, Grid, Vertical Dock),
 * and an inline ⚙ editor directly inside the PiP window.
 */
export class PipOverlay {
  private readonly cssHref: string;
  private readonly config: PipConfig;
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private prefs: PipLayoutPrefs;
  private win: Window | null = null;
  private editing = false;
  private lastSnapshot: PipSnapshot | null = null;
  private dragWidgetId: PipWidgetId | null = null;

  private headerMapEl: HTMLElement | null = null;
  private headerStateEl: HTMLElement | null = null;
  private gearBtnEl: HTMLButtonElement | null = null;
  private bodyGridEl: HTMLElement | null = null;
  private editorEl: HTMLElement | null = null;
  private widgetNodes = new Map<PipWidgetId, WidgetRenderNodes>();

  constructor(
    cssHref: string,
    config: Partial<PipConfig> = DEFAULT_PIP_CONFIG,
    storage: StorageLike | null = null,
    storageKey = "ms_pip_layout_v1"
  ) {
    this.cssHref = cssHref;
    this.config = { ...DEFAULT_PIP_CONFIG, ...config };
    this.storage = storage;
    this.storageKey = storageKey;
    this.prefs = storage
      ? sanitizePipLayoutPrefs(loadJson<PipLayoutPrefs | null>(storage, storageKey, null))
      : { mode: DEFAULT_PIP_LAYOUT.mode, widgets: [...DEFAULT_PIP_LAYOUT.widgets] };
  }

  public getPrefs(): PipLayoutPrefs {
    return { mode: this.prefs.mode, widgets: [...this.prefs.widgets] };
  }

  private persistPrefs(): void {
    if (this.storage) {
      saveJson(this.storage, this.storageKey, this.prefs);
    }
  }

  private applyWindowSize(): void {
    if (!this.win || this.win.closed) return;
    const { width, height } = computePipWindowSize(this.prefs, this.editing);
    try {
      const chromeW = Math.max(0, this.win.outerWidth - this.win.innerWidth);
      const chromeH = Math.max(0, this.win.outerHeight - this.win.innerHeight);
      this.win.resizeTo(width + chromeW, height + chromeH);
    } catch {
      // Some browser contexts ignore resizeTo; layout remains responsive inside the viewport.
    }
  }

  public async toggle(onOpened: () => void): Promise<void> {
    if (this.win && !this.win.closed) {
      this.win.close();
      this.win = null;
      this.editing = false;
      return;
    }

    const { fallbackHeight, windowName, defaultTitle } = this.config;
    const size = computePipWindowSize(this.prefs, false);
    const pipHost = window as WindowWithDocumentPip;
    let win: Window | null = null;
    if (pipHost.documentPictureInPicture) {
      try {
        win = await pipHost.documentPictureInPicture.requestWindow({
          width: size.width,
          height: size.height,
        });
      } catch {
        win = null;
      }
    }
    if (!win) {
      win = window.open(
        "",
        windowName,
        `width=${size.width},height=${Math.max(size.height, fallbackHeight)},menubar=no,toolbar=no,location=no,status=no`
      );
    }
    if (!win) return;

    this.win = win;
    this.editing = false;
    const d = win.document;
    d.title = defaultTitle;
    d.head.replaceChildren();
    d.body.replaceChildren();

    const link = d.createElement("link");
    link.rel = "stylesheet";
    link.href = this.cssHref;
    d.head.appendChild(link);

    this.buildShell(d);
    this.rebuildWidgets(d);
    this.rebuildEditor(d);
    onOpened();
  }

  private buildShell(d: Document): void {
    d.body.className = `mode-${this.prefs.mode}`;

    const top = d.createElement("div");
    top.className = "top";

    this.headerMapEl = d.createElement("span");
    this.headerMapEl.className = "map-name";
    this.headerMapEl.textContent = this.config.defaultTitle;

    const topRight = d.createElement("div");
    topRight.className = "top-right";

    this.headerStateEl = d.createElement("span");
    this.headerStateEl.className = "pill paused";
    this.headerStateEl.textContent = "PAUSED";

    this.gearBtnEl = d.createElement("button");
    this.gearBtnEl.type = "button";
    this.gearBtnEl.className = "gear-btn";
    this.gearBtnEl.title = "Customize Mini HUD layout & widgets";
    this.gearBtnEl.setAttribute("aria-label", "Customize Mini HUD");
    this.gearBtnEl.textContent = "⚙";
    this.gearBtnEl.addEventListener("click", () => {
      this.editing = !this.editing;
      this.gearBtnEl?.classList.toggle("active", this.editing);
      this.editorEl?.classList.toggle("hidden", !this.editing);
      this.applyWindowSize();
    });

    topRight.append(this.headerStateEl, this.gearBtnEl);
    top.append(this.headerMapEl, topRight);

    this.bodyGridEl = d.createElement("div");
    this.bodyGridEl.className = "widgets";

    this.editorEl = d.createElement("div");
    this.editorEl.className = "editor hidden";

    d.body.append(top, this.bodyGridEl, this.editorEl);
  }

  private rebuildWidgets(d: Document): void {
    if (!this.bodyGridEl) return;
    d.body.className = `mode-${this.prefs.mode}`;
    this.bodyGridEl.replaceChildren();
    this.widgetNodes.clear();

    const isTicker = this.prefs.mode === "ticker";
    for (const id of this.prefs.widgets) {
      const def = PIP_WIDGET_CATALOG.find((w) => w.id === id);
      if (!def) continue;

      const card = d.createElement("div");
      card.className = `tile tile-${id}`;
      card.draggable = true;
      card.dataset.widgetId = id;
      card.title = `${def.label} (drag to reorder)`;

      card.addEventListener("dragstart", (ev) => {
        this.dragWidgetId = id;
        card.classList.add("dragging");
        ev.dataTransfer?.setData("text/plain", id);
      });
      card.addEventListener("dragend", () => {
        this.dragWidgetId = null;
        card.classList.remove("dragging");
      });
      card.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        card.classList.add("drag-over");
      });
      card.addEventListener("dragleave", () => {
        card.classList.remove("drag-over");
      });
      card.addEventListener("drop", (ev) => {
        ev.preventDefault();
        card.classList.remove("drag-over");
        const fromId = (this.dragWidgetId || ev.dataTransfer?.getData("text/plain")) as PipWidgetId | null;
        if (!fromId || fromId === id) return;
        this.prefs.widgets = reorderPipWidgets(this.prefs.widgets, fromId, id);
        this.persistPrefs();
        this.rebuildWidgets(d);
        this.rebuildEditor(d);
        if (this.lastSnapshot) this.update(this.lastSnapshot);
      });

      const lbl = d.createElement("div");
      lbl.className = "lbl";
      lbl.textContent = isTicker ? def.shortLabel : def.label;

      const primary = d.createElement("div");
      primary.className = id === "level" ? "val gold" : "val";
      primary.textContent = "—";

      const nodes: WidgetRenderNodes = { primary };
      card.append(lbl, primary);

      if (!isTicker) {
        if (id === "vitals") {
          const bars = d.createElement("div");
          bars.className = "mini-bars";
          const hpTrack = d.createElement("div");
          hpTrack.className = "bar-track";
          const hpFill = d.createElement("div");
          hpFill.className = "bar-fill hp";
          hpTrack.appendChild(hpFill);

          const mpTrack = d.createElement("div");
          mpTrack.className = "bar-track";
          const mpFill = d.createElement("div");
          mpFill.className = "bar-fill mp";
          mpTrack.appendChild(mpFill);

          bars.append(hpTrack, mpTrack);
          card.appendChild(bars);
          nodes.bar = hpFill;
          nodes.bar2 = mpFill;
        } else {
          const sub = d.createElement("div");
          sub.className = "sub";
          card.appendChild(sub);
          nodes.sub = sub;
          if (id === "level" || id === "goal") {
            const track = d.createElement("div");
            track.className = "bar-track";
            const fill = d.createElement("div");
            fill.className = id === "level" ? "bar-fill gold" : "bar-fill accent";
            track.appendChild(fill);
            card.appendChild(track);
            nodes.bar = fill;
          }
        }
      }

      this.widgetNodes.set(id, nodes);
      this.bodyGridEl.appendChild(card);
    }
  }

  private rebuildEditor(d: Document): void {
    if (!this.editorEl) return;
    this.editorEl.replaceChildren();

    const modeRow = d.createElement("div");
    modeRow.className = "ed-row";
    const modeLbl = d.createElement("span");
    modeLbl.className = "ed-lbl";
    modeLbl.textContent = "Layout";
    modeRow.appendChild(modeLbl);

    const modeBtns = d.createElement("div");
    modeBtns.className = "ed-pills";
    const modes: Array<[PipLayoutMode, string]> = [
      ["ticker", "Slim Ticker"],
      ["grid", "Compact Grid"],
      ["vertical", "Side Dock"],
    ];
    for (const [m, label] of modes) {
      const btn = d.createElement("button");
      btn.type = "button";
      btn.className = `ed-pill ${this.prefs.mode === m ? "active" : ""}`;
      btn.textContent = label;
      btn.addEventListener("click", () => {
        this.prefs.mode = m;
        this.persistPrefs();
        this.rebuildWidgets(d);
        this.rebuildEditor(d);
        this.applyWindowSize();
        if (this.lastSnapshot) this.update(this.lastSnapshot);
      });
      modeBtns.appendChild(btn);
    }
    modeRow.appendChild(modeBtns);

    const hint = d.createElement("div");
    hint.className = "ed-hint";
    hint.textContent = "Toggle tiles below · Drag tiles above to reorder";

    const chips = d.createElement("div");
    chips.className = "ed-chips";
    const activeSet = new Set(this.prefs.widgets);

    for (const def of PIP_WIDGET_CATALOG) {
      const active = activeSet.has(def.id);
      const chip = d.createElement("button");
      chip.type = "button";
      chip.className = `ed-chip ${active ? "active" : ""}`;
      chip.textContent = `${active ? "✓ " : "+ "}${def.label}`;
      chip.addEventListener("click", () => {
        if (active) {
          if (this.prefs.widgets.length <= 1) return; // keep at least 1 widget
          this.prefs.widgets = this.prefs.widgets.filter((w) => w !== def.id);
        } else {
          this.prefs.widgets = [...this.prefs.widgets, def.id];
        }
        this.persistPrefs();
        this.rebuildWidgets(d);
        this.rebuildEditor(d);
        this.applyWindowSize();
        if (this.lastSnapshot) this.update(this.lastSnapshot);
      });
      chips.appendChild(chip);
    }

    this.editorEl.append(modeRow, hint, chips);
  }

  public update(snap: PipSnapshot): void {
    this.lastSnapshot = snap;
    if (!this.win || this.win.closed) return;

    if (this.headerStateEl) {
      this.headerStateEl.textContent = snap.isGrinding ? "ACTIVE" : "PAUSED";
      this.headerStateEl.className = `pill ${snap.isGrinding ? "active" : "paused"}`;
    }
    if (this.headerMapEl) {
      this.headerMapEl.textContent = snap.mapName || this.config.defaultTitle;
    }

    const isTicker = this.prefs.mode === "ticker";

    const xphNode = this.widgetNodes.get("xph");
    if (xphNode) {
      xphNode.primary.textContent = `${formatCompact(snap.xphVal)}/h`;
      if (xphNode.sub) xphNode.sub.textContent = `5m: ${formatCompact(snap.rolling5m)}/h`;
    }

    const lvNode = this.widgetNodes.get("level");
    if (lvNode) {
      const lvStr = snap.level !== null ? `Lv.${snap.level}` : "Lv.—";
      lvNode.primary.textContent = isTicker
        ? `${lvStr} ${snap.pct.toFixed(1)}%`
        : `${lvStr} · ${snap.pct.toFixed(2)}%`;
      if (lvNode.sub) lvNode.sub.textContent = snap.etaText || "ETA —";
      if (lvNode.bar) lvNode.bar.style.width = `${Math.max(0, Math.min(100, snap.pct)).toFixed(1)}%`;
    }

    const netNode = this.widgetNodes.get("net");
    if (netNode) {
      const net = snap.netMesos ?? 0;
      netNode.primary.textContent = `${net >= 0 ? "+" : ""}${formatCompact(net)}`;
      netNode.primary.className = `val ${net > 0 ? "pos" : net < 0 ? "neg" : ""}`;
      if (netNode.sub) {
        const m = snap.mesos ?? 0;
        const dVal = snap.dropsValue ?? 0;
        const sCost = snap.supplyCost ?? 0;
        netNode.sub.textContent = `M+${formatCompact(m)} D+${formatCompact(dVal)} S-${formatCompact(sCost)}`;
      }
    }

    const killsNode = this.widgetNodes.get("kills");
    if (killsNode) {
      const kpm = snap.kpm ?? 0;
      killsNode.primary.textContent = `${kpm.toFixed(1)}/m`;
      if (killsNode.sub) killsNode.sub.textContent = `${(snap.kills ?? 0).toLocaleString()} kills`;
    }

    const vitalsNode = this.widgetNodes.get("vitals");
    if (vitalsNode) {
      const hpStr = snap.hp != null ? `${snap.hp}${snap.maxHp ? `/${snap.maxHp}` : ""}` : "—";
      const mpStr = snap.mp != null ? `${snap.mp}${snap.maxMp ? `/${snap.maxMp}` : ""}` : "—";
      vitalsNode.primary.textContent = isTicker ? `${hpStr} · ${mpStr}` : `HP ${hpStr} · MP ${mpStr}`;
      vitalsNode.primary.className = "val sm";
      if (vitalsNode.bar) {
        const hpPct = snap.hp != null && snap.maxHp ? Math.max(0, Math.min(100, (snap.hp / snap.maxHp) * 100)) : 0;
        vitalsNode.bar.style.width = `${hpPct.toFixed(1)}%`;
      }
      if (vitalsNode.bar2) {
        const mpPct = snap.mp != null && snap.maxMp ? Math.max(0, Math.min(100, (snap.mp / snap.maxMp) * 100)) : 0;
        vitalsNode.bar2.style.width = `${mpPct.toFixed(1)}%`;
      }
    }

    const goalNode = this.widgetNodes.get("goal");
    if (goalNode) {
      if (snap.goalTitle && snap.goalPct != null) {
        goalNode.primary.textContent = isTicker
          ? `${snap.goalPct.toFixed(0)}%`
          : `${snap.goalPct.toFixed(0)}% · ${snap.goalEta || ""}`;
        if (goalNode.sub) goalNode.sub.textContent = snap.goalTitle;
        if (goalNode.bar) goalNode.bar.style.width = `${Math.max(0, Math.min(100, snap.goalPct)).toFixed(1)}%`;
      } else {
        goalNode.primary.textContent = "No goal";
        if (goalNode.sub) goalNode.sub.textContent = "Set via 🎯 Goal";
        if (goalNode.bar) goalNode.bar.style.width = "0%";
      }
    }

    const timerNode = this.widgetNodes.get("timer");
    if (timerNode) {
      const ms = snap.activeMs ?? 0;
      timerNode.primary.textContent = ms > 0 ? formatDurationShort(ms) : "0m";
      if (timerNode.sub) timerNode.sub.textContent = snap.isGrinding ? "Grinding" : "Idle / Paused";
    }
  }
}
