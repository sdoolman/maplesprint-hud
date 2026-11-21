import { formatCompact } from "./constants.js";
import type { PipSnapshot } from "./types.js";

interface DocumentPictureInPictureApi {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
}

interface WindowWithDocumentPip extends Window {
  documentPictureInPicture?: DocumentPictureInPictureApi;
}

export const DEFAULT_PIP_CONFIG = Object.freeze({
  width: 340,
  height: 145,
  fallbackHeight: 160,
  windowName: "MapleSprintMini",
  defaultTitle: "MapleSprint Mini",
});

export type PipConfig = typeof DEFAULT_PIP_CONFIG;

/**
 * Manages the always-on-top Document Picture-in-Picture mini overlay using DOM APIs
 * and an external stylesheet (pip.css) instead of inline HTML template strings.
 */
export class PipOverlay {
  private readonly cssHref: string;
  private readonly config: PipConfig;
  private win: Window | null = null;
  private readonly els: {
    map: HTMLElement | null;
    state: HTMLElement | null;
    xph: HTMLElement | null;
    pct: HTMLElement | null;
    eta: HTMLElement | null;
  } = { map: null, state: null, xph: null, pct: null, eta: null };

  constructor(cssHref: string, config: Partial<PipConfig> = DEFAULT_PIP_CONFIG) {
    this.cssHref = cssHref;
    this.config = { ...DEFAULT_PIP_CONFIG, ...config };
  }

  public async toggle(onOpened: () => void): Promise<void> {
    if (this.win && !this.win.closed) {
      this.win.close();
      this.win = null;
      return;
    }

    const { width, height, fallbackHeight, windowName, defaultTitle } = this.config;
    const pipHost = window as WindowWithDocumentPip;
    let win: Window | null = null;
    if (pipHost.documentPictureInPicture) {
      try {
        win = await pipHost.documentPictureInPicture.requestWindow({ width, height });
      } catch {
        win = null;
      }
    }
    if (!win) {
      win = window.open(
        "",
        windowName,
        `width=${width},height=${fallbackHeight},menubar=no,toolbar=no,location=no,status=no`
      );
    }
    if (!win) return;

    this.win = win;
    const d = win.document;
    d.title = defaultTitle;
    d.head.replaceChildren();
    d.body.replaceChildren();

    const link = d.createElement("link");
    link.rel = "stylesheet";
    link.href = this.cssHref;
    d.head.appendChild(link);

    const makeEl = (tag: string, cls: string, text = ""): HTMLElement => {
      const node = d.createElement(tag);
      if (cls) node.className = cls;
      if (text) node.textContent = text;
      return node;
    };

    const top = makeEl("div", "top");
    this.els.map = makeEl("span", "", defaultTitle);
    this.els.state = makeEl("span", "pill paused", "PAUSED");
    top.append(this.els.map, this.els.state);

    const row = makeEl("div", "row");
    const mXph = makeEl("div", "metric");
    this.els.xph = makeEl("div", "val", "0");
    mXph.append(makeEl("div", "lbl", "EXP / HR"), this.els.xph);

    const mPct = makeEl("div", "metric");
    const pctLbl = makeEl("div", "lbl", "LV PROGRESS · ");
    this.els.eta = makeEl("span", "", "ETA —");
    pctLbl.appendChild(this.els.eta);
    this.els.pct = makeEl("div", "val gold", "0.00%");
    mPct.append(pctLbl, this.els.pct);

    row.append(mXph, mPct);
    d.body.append(top, row);
    onOpened();
  }

  public update({ xphVal, rolling5m, level, pct, etaText, isGrinding, mapName }: PipSnapshot): void {
    if (!this.win || this.win.closed) return;
    if (this.els.xph) this.els.xph.textContent = `${formatCompact(xphVal)}/h (5m: ${formatCompact(rolling5m)})`;
    if (this.els.pct) this.els.pct.textContent = `${level !== null ? `Lv.${level}` : "Lv. N/A"} · ${pct.toFixed(2)}%`;
    if (this.els.eta) this.els.eta.textContent = etaText;
    if (this.els.state) {
      this.els.state.textContent = isGrinding ? "ACTIVE" : "PAUSED";
      this.els.state.className = `pill ${isGrinding ? "active" : "paused"}`;
    }
    if (this.els.map && mapName) {
      this.els.map.textContent = mapName;
    }
  }
}
