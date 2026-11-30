import { MAX_CLASSIC_LEVEL, escapeHtml, formatCompact, formatDurationShort } from "./constants.js";
import { buildMapLookupUrls } from "./external-links.js";
import {
  computeLevelingRoadmap,
  computeLifetimeProgress,
  type DailyTrendBucket,
  type PaceSourceMode,
  type TrendMetricKey,
} from "./progress-model.js";
import type { TimelineStore } from "./timeline-model.js";
import type { CatalogData } from "./types.js";

export interface ProgressViewDeps {
  timelineStore: TimelineStore;
  getCatalog: () => CatalogData;
  getLiveLevel: () => number | null;
  getLiveLevelPct: () => number;
  getLiveJobFilter: () => string;
  getLiveXph: () => number;
}

const MILESTONE_CHIPS: ReadonlyArray<{ lv: number; label: string }> = [
  { lv: 30, label: "Lv.30 · 2nd Job" },
  { lv: 50, label: "Lv.50" },
  { lv: 70, label: "Lv.70 · 3rd Job" },
  { lv: 80, label: "Lv.80" },
  { lv: 100, label: "Lv.100" },
];

function metricValueOf(b: DailyTrendBucket, metric: TrendMetricKey): number {
  switch (metric) {
    case "exp":
      return b.exp;
    case "time":
      return b.activeMins;
    case "net":
      return Math.max(0, b.netMesos);
    case "xph":
      return b.xph;
  }
}

function formatMetricVal(val: number, metric: TrendMetricKey): string {
  if (metric === "time") return val >= 60 ? `${(val / 60).toFixed(1)}h` : `${Math.round(val)}m`;
  if (metric === "xph") return `${formatCompact(val)}/h`;
  return formatCompact(val);
}

/** Renders the Concept A 14-Day Bar + Moving-Average Line SVG chart. */
export function renderDailyTrendSvg(buckets: readonly DailyTrendBucket[], metric: TrendMetricKey): string {
  const values = buckets.map((b) => metricValueOf(b, metric));
  const maxRaw = Math.max(0, ...values);
  if (maxRaw <= 0) {
    return `<div class="pr-chart-empty muted small">Grind a sprint and your 14-day trend bars &amp; moving average will appear here automatically.</div>`;
  }

  const w = 680;
  const h = 166;
  const padL = 44;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxVal = maxRaw * 1.12;

  const gridLevels = [0, 0.33, 0.66, 1];
  const gridHtml = gridLevels
    .map((frac) => {
      const y = (padT + plotH * (1 - frac)).toFixed(1);
      const lbl = frac === 0 ? "0" : formatMetricVal(Math.round(maxVal * frac), metric);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" class="pf-grid-line" />
        <text x="${padL - 6}" y="${Number(y) + 3}" text-anchor="end" class="pf-axis-txt">${escapeHtml(lbl)}</text>`;
    })
    .join("");

  const n = buckets.length;
  const slotW = plotW / Math.max(1, n);
  const barW = Math.max(10, Math.min(24, slotW * 0.56));
  const linePts: string[] = [];

  // 3-day trailing average for smooth trendline
  const barsHtml = buckets
    .map((b, i) => {
      const v = values[i];
      const barH = v > 0 ? Math.max(3, (v / maxVal) * plotH) : 0;
      const cx = padL + slotW * i + slotW / 2;
      const x = cx - barW / 2;
      const y = padT + plotH - barH;

      const winStart = Math.max(0, i - 2);
      let winSum = 0;
      for (let j = winStart; j <= i; j++) winSum += values[j];
      const avg = winSum / (i - winStart + 1);
      const ly = padT + plotH - (avg / maxVal) * plotH;
      linePts.push(`${cx.toFixed(1)},${ly.toFixed(1)}`);

      const tip = `${b.label} (${b.day}): ${formatMetricVal(v, metric)} · ${b.sprints} sprint${b.sprints === 1 ? "" : "s"}`;
      const showLbl = i === 0 || i === n - 1 || i % 2 === 0;
      return `<g>
        <title>${escapeHtml(tip)}</title>
        ${
          barH > 0
            ? `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="url(#prBarGrad)" />`
            : `<rect x="${x.toFixed(1)}" y="${(padT + plotH - 2).toFixed(1)}" width="${barW.toFixed(1)}" height="2" rx="1" fill="rgba(255,255,255,0.08)" />`
        }
        ${showLbl ? `<text x="${cx.toFixed(1)}" y="${h - 7}" text-anchor="middle" class="pf-axis-txt">${escapeHtml(b.label)}</text>` : ""}
      </g>`;
    })
    .join("");

  return `<svg class="pr-trend-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="14-day grind trend">
    <defs>
      <linearGradient id="prBarGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffb155" />
        <stop offset="100%" stop-color="#e97714" />
      </linearGradient>
    </defs>
    ${gridHtml}
    ${barsHtml}
    <polyline points="${linePts.join(" ")}" fill="none" stroke="#4ade80" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" opacity="0.9" />
  </svg>`;
}

/**
 * Concept A Unified Dashboard View Controller for Planner & Vault -> Progress & Roadmap.
 */
export class ProgressViewController {
  private metric: TrendMetricKey = "exp";
  private paceMode: PaceSourceMode = "median";
  private customPaceXph = 80_000;
  private manualFromLevel: number | null = null;
  private targetLevel: number | null = null;

  constructor(
    private readonly rootEl: HTMLElement,
    private readonly deps: ProgressViewDeps
  ) {
    this.bindEvents();
  }

  private defaultTargetFor(fromLv: number): number {
    if (fromLv < 30) return 30;
    if (fromLv < 50) return 50;
    if (fromLv < 70) return 70;
    if (fromLv < 80) return 80;
    return 100;
  }

  private bindEvents(): void {
    this.rootEl.addEventListener("click", (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      const metricBtn = target.closest<HTMLButtonElement>("[data-pr-metric]");
      if (metricBtn) {
        this.metric = (metricBtn.dataset.prMetric as TrendMetricKey) || "exp";
        this.render();
        return;
      }

      const targetBtn = target.closest<HTMLButtonElement>("[data-pr-target]");
      if (targetBtn) {
        const lv = Number(targetBtn.dataset.prTarget);
        if (Number.isFinite(lv) && lv >= 2 && lv <= MAX_CLASSIC_LEVEL) {
          this.targetLevel = lv;
          this.render();
        }
        return;
      }

      const paceBtn = target.closest<HTMLButtonElement>("[data-pr-pace]");
      if (paceBtn) {
        this.paceMode = (paceBtn.dataset.prPace as PaceSourceMode) || "median";
        this.render();
      }
    });

    this.rootEl.addEventListener("change", (ev) => {
      const input = ev.target as HTMLInputElement | null;
      if (!input) return;
      if (input.id === "prFromLevel") {
        const v = Math.max(1, Math.min(MAX_CLASSIC_LEVEL - 1, Math.round(Number(input.value) || 1)));
        this.manualFromLevel = v;
        if (this.targetLevel !== null && this.targetLevel <= v) {
          this.targetLevel = this.defaultTargetFor(v);
        }
        this.render();
      } else if (input.id === "prCustomTarget") {
        const fromLv = this.getEffectiveFromLevel();
        const v = Math.max(fromLv + 1, Math.min(MAX_CLASSIC_LEVEL, Math.round(Number(input.value) || fromLv + 1)));
        this.targetLevel = v;
        this.render();
      } else if (input.id === "prCustomPace") {
        this.customPaceXph = Math.max(1_000, Math.round(Number(input.value) || 50_000));
        this.paceMode = "custom";
        this.render();
      }
    });
  }

  private getEffectiveFromLevel(): number {
    if (this.manualFromLevel !== null) return this.manualFromLevel;
    const live = this.deps.getLiveLevel();
    return live !== null ? Math.max(1, Math.min(MAX_CLASSIC_LEVEL - 1, live)) : 30;
  }

  public render(): void {
    const cat = this.deps.getCatalog();
    const computed = this.deps.timelineStore.compute();
    const stats = computeLifetimeProgress(computed, this.deps.timelineStore.archivedDays, cat.maps, cat.mobs);

    const fromLv = this.getEffectiveFromLevel();
    const usingLiveLv = this.manualFromLevel === null && this.deps.getLiveLevel() !== null;
    const currentPct = usingLiveLv ? this.deps.getLiveLevelPct() : 0;
    const targetLv =
      this.targetLevel !== null && this.targetLevel > fromLv ? this.targetLevel : this.defaultTargetFor(fromLv);

    const medianFallback = stats.medianXph > 0 ? stats.medianXph : this.deps.getLiveXph();
    const peakFallback = stats.peakXph > 0 ? stats.peakXph : medianFallback;
    const effectivePaceXph =
      this.paceMode === "custom"
        ? this.customPaceXph
        : this.paceMode === "peak"
        ? peakFallback
        : medianFallback;

    const roadmap = computeLevelingRoadmap({
      fromLevel: fromLv,
      currentPct,
      targetLevel: targetLv,
      paceXph: effectivePaceXph,
      netMph: stats.netMph,
      avgDailyHours: stats.avgDailyHours,
      guideMaps: cat.guideMaps,
      jobFilter: this.deps.getLiveJobFilter(),
      byMap: computed.byMap,
    });

    const netSign = stats.totalNetMesos >= 0 ? "+" : "";
    const netCls = stats.totalNetMesos >= 0 ? "pos" : "neg";
    const netMphSign = stats.netMph >= 0 ? "+" : "";

    const kpiHtml = `<div class="pr-kpi-grid">
      <div class="card pr-kpi-card">
        <div class="label">TOTAL ACTIVE TIME</div>
        <div class="val num">${formatDurationShort(stats.totalActiveMs)}</div>
        <div class="sub">${stats.sprintsCount} sprint${stats.sprintsCount === 1 ? "" : "s"} · ${stats.uniqueMaps} map${stats.uniqueMaps === 1 ? "" : "s"}</div>
      </div>
      <div class="card pr-kpi-card">
        <div class="label">LIFETIME EXP</div>
        <div class="val accent num">${formatCompact(stats.totalExp)}</div>
        <div class="sub">${stats.medianXph > 0 ? `${formatCompact(stats.medianXph)}/h median · ${formatCompact(stats.peakXph)}/h peak` : "No sprints recorded yet"}</div>
      </div>
      <div class="card pr-kpi-card">
        <div class="label">LIFETIME KILLS</div>
        <div class="val num">${stats.totalKills.toLocaleString()}</div>
        <div class="sub">${stats.avgKpm > 0 ? `${stats.avgKpm}/m` : "0/m"}${stats.topMobName ? ` · Top: ${escapeHtml(stats.topMobName)}` : ""}</div>
      </div>
      <div class="card pr-kpi-card">
        <div class="label">LIFETIME NET</div>
        <div class="val ${netCls} num">${netSign}${formatCompact(stats.totalNetMesos)}</div>
        <div class="sub">${netMphSign}${formatCompact(stats.netMph)}/h · ${stats.totalDrops.toLocaleString()} drops</div>
      </div>
    </div>`;

    const r = stats.records;
    const recordsHtml = `<section class="card pr-records-card">
      <div class="label">PERSONAL RECORDS</div>
      <div class="pr-rec-list">
        <div class="pr-rec-row">
          <span class="muted">Best EXP/h Sprint</span>
          <strong class="accent num">${r.bestXph ? `${formatCompact(r.bestXph.value)}/h · ${escapeHtml(r.bestXph.mapName)}` : "—"}</strong>
        </div>
        <div class="pr-rec-row">
          <span class="muted">Longest Sprint</span>
          <strong class="num">${r.longestSprint ? `${formatDurationShort(r.longestSprint.activeMs)} · ${escapeHtml(r.longestSprint.mapName)}` : "—"}</strong>
        </div>
        <div class="pr-rec-row">
          <span class="muted">Best Net Sprint</span>
          <strong class="pos num">${r.bestNet ? `+${formatCompact(r.bestNet.value)} · ${escapeHtml(r.bestNet.mapName)}` : "—"}</strong>
        </div>
        <div class="pr-rec-row">
          <span class="muted">Top Map</span>
          <strong class="num">${r.topMap ? `${escapeHtml(r.topMap.mapName)} · ${formatCompact(r.topMap.avgXph)}/h` : "—"}</strong>
        </div>
      </div>
    </section>`;

    const metricPills: Array<[TrendMetricKey, string]> = [
      ["exp", "EXP"],
      ["time", "Time"],
      ["net", "Net"],
      ["xph", "EXP/h"],
    ];

    const midRowHtml = `<div class="pr-mid-grid">
      <section class="card pr-trend-card">
        <div class="label-row">
          <div class="label">14-DAY GRIND TREND</div>
          <div class="pr-pill-group">
            ${metricPills
              .map(
                ([k, lbl]) =>
                  `<button type="button" class="pill ${this.metric === k ? "active" : ""}" data-pr-metric="${k}">${lbl}</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="pr-chart-wrap">${renderDailyTrendSvg(stats.dailyBuckets, this.metric)}</div>
      </section>
      ${recordsHtml}
    </div>`;

    const chipsHtml = MILESTONE_CHIPS.filter((c) => c.lv > fromLv)
      .map(
        (c) =>
          `<button type="button" class="pill ${targetLv === c.lv ? "active" : ""}" data-pr-target="${c.lv}">${escapeHtml(c.label)}</button>`
      )
      .join("");

    const estTimeStr =
      roadmap.estTotalHours !== null
        ? `${roadmap.estTotalHours}h (~${roadmap.estDays}d @ ${roadmap.dailyHoursUsed}h/d)`
        : "Record a sprint or set Custom EXP/h";
    const projNetStr =
      roadmap.projectedNetMesos !== null
        ? `${roadmap.projectedNetMesos >= 0 ? "+" : ""}${formatCompact(roadmap.projectedNetMesos)} mesos`
        : "—";

    const bandsHtml = roadmap.bands
      .map((b) => {
        const mapCell =
          b.recommendedMapId != null
            ? `<a class="hs-link" href="${escapeHtml(buildMapLookupUrls(b.recommendedMapId).henesys)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.recommendedMapName)} ↗</a>`
            : `<span class="muted">${escapeHtml(b.recommendedMapName)}</span>`;
        const paceVal = b.recordedXph > 0 ? b.recordedXph : roadmap.effectivePaceXph;
        const paceText = paceVal > 0 ? `${formatCompact(paceVal)}/h (${b.paceLabel})` : "—";
        return `<tr>
          <td style="font-variant-numeric:tabular-nums"><strong>Lv. ${b.fromLv} → ${b.toLv}</strong></td>
          <td class="num">${formatCompact(b.expNeeded)}</td>
          <td class="num accent">${b.estHours !== null ? `${b.estHours}h` : "—"}</td>
          <td>${mapCell}</td>
          <td class="num ${b.paceIsRecorded ? "pos" : "muted"}">${escapeHtml(paceText)}</td>
        </tr>`;
      })
      .join("");

    const roadmapHtml = `<section class="card pr-roadmap-card">
      <div class="pr-roadmap-toolbar">
        <div class="pr-roadmap-left">
          <span class="label">LEVELING MILESTONE ROADMAP</span>
          <div class="pr-from-target">
            <label class="pr-inline-input">
              <span class="muted small">From Lv.</span>
              <input id="prFromLevel" type="number" min="1" max="${MAX_CLASSIC_LEVEL - 1}" value="${fromLv}" />
              ${usingLiveLv ? `<span class="muted small num">(${currentPct.toFixed(0)}%)</span>` : ""}
            </label>
            <span class="muted">→</span>
            <div class="pr-pill-group">${chipsHtml}</div>
            <label class="pr-inline-input">
              <input id="prCustomTarget" type="number" min="${fromLv + 1}" max="${MAX_CLASSIC_LEVEL}" value="${targetLv}" title="Custom target level" aria-label="Custom target level" />
            </label>
          </div>
        </div>
        <div class="pr-roadmap-right">
          <span class="muted small">Pace</span>
          <div class="pr-pill-group">
            <button type="button" class="pill ${this.paceMode === "median" ? "active" : ""}" data-pr-pace="median">Median${medianFallback > 0 ? ` ${formatCompact(medianFallback)}/h` : ""}</button>
            <button type="button" class="pill ${this.paceMode === "peak" ? "active" : ""}" data-pr-pace="peak">Peak${peakFallback > 0 ? ` ${formatCompact(peakFallback)}/h` : ""}</button>
            <button type="button" class="pill ${this.paceMode === "custom" ? "active" : ""}" data-pr-pace="custom">Custom</button>
          </div>
          ${
            this.paceMode === "custom"
              ? `<input id="prCustomPace" class="pr-pace-input" type="number" min="1000" step="5000" value="${this.customPaceXph}" title="Custom EXP/hr" />`
              : ""
          }
        </div>
      </div>

      <div class="pr-summary-strip num">
        <span>Total EXP Needed: <strong>${formatCompact(roadmap.totalExpNeeded)}</strong></span>
        <span class="sep">|</span>
        <span>Est. Grind Time: <strong class="accent">${escapeHtml(estTimeStr)}</strong></span>
        <span class="sep">|</span>
        <span>Projected Net: <strong class="${(roadmap.projectedNetMesos ?? 0) >= 0 ? "pos" : "neg"}">${escapeHtml(projNetStr)}</strong></span>
      </div>

      <div class="table-wrap">
        <table class="splits-table">
          <thead>
            <tr>
              <th>Band</th>
              <th class="num">EXP Needed</th>
              <th class="num">Est. Time</th>
              <th>Top Recommended Map</th>
              <th class="num">Your Pace</th>
            </tr>
          </thead>
          <tbody>${bandsHtml}</tbody>
        </table>
      </div>
    </section>`;

    this.rootEl.innerHTML = `${kpiHtml}${midRowHtml}${roadmapHtml}`;
  }
}
