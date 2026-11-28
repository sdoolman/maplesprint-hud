import { escapeHtml, formatCompact } from "./constants.js";
import type { MarketItemDetail } from "./market-source.js";
import type { AllocationSlice, PortfolioSnapshotPoint, PortfolioSummary } from "./portfolio-store.js";

/** Renders a compacted SVG Portfolio Value Trend Plot (128px tall) with cost-basis reference line. */
export function renderPortfolioTrendSvg(summary: PortfolioSummary): string {
  const pts: PortfolioSnapshotPoint[] =
    summary.snapshots.length >= 2
      ? summary.snapshots.slice(-30)
      : summary.snapshots.length === 1
      ? [summary.snapshots[0], { ...summary.snapshots[0], day: "Now", totalValue: summary.totalValue, totalCost: summary.totalCost }]
      : [
          { day: "Start", totalValue: summary.totalCost, totalCost: summary.totalCost },
          { day: "Now", totalValue: summary.totalValue, totalCost: summary.totalCost },
        ];

  const vals = pts.flatMap((p) => [p.totalValue, p.totalCost]).filter((v) => Number.isFinite(v));
  const rawMax = Math.max(1, ...vals);
  const rawMin = Math.min(...vals);
  const pad = Math.max(1, (rawMax - rawMin) * 0.16);
  const minV = Math.max(0, rawMin - pad);
  const maxV = rawMax + pad;
  const spanV = Math.max(1, maxV - minV);

  const W = 440;
  const H = 128;
  const padL = 46;
  const padR = 12;
  const padT = 12;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xAt = (i: number): number => padL + (pts.length === 1 ? plotW : (i / (pts.length - 1)) * plotW);
  const yAt = (v: number): number => padT + plotH - ((v - minV) / spanV) * plotH;

  const valCoords = pts.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.totalValue).toFixed(1)}`);
  const costCoords = pts.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.totalCost).toFixed(1)}`);
  const areaPath = `M ${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} L ${valCoords.join(" L ")} L ${xAt(pts.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
  const valPath = `M ${valCoords.join(" L ")}`;
  const costPath = `M ${costCoords.join(" L ")}`;

  const midV = minV + spanV / 2;
  const firstDay = pts[0].day.slice(5) || pts[0].day;
  const lastDay = pts[pts.length - 1].day === "Now" ? "Now" : pts[pts.length - 1].day.slice(5) || pts[pts.length - 1].day;
  const lastX = xAt(pts.length - 1).toFixed(1);
  const lastY = yAt(pts[pts.length - 1].totalValue).toFixed(1);

  return `
    <svg class="pf-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Portfolio value trend">
      <defs>
        <linearGradient id="pfAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ff9429" stop-opacity="0.32" />
          <stop offset="100%" stop-color="#ff9429" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="pf-grid-line" />
      <line x1="${padL}" y1="${(padT + plotH / 2).toFixed(1)}" x2="${W - padR}" y2="${(padT + plotH / 2).toFixed(1)}" class="pf-grid-line" />
      <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" class="pf-grid-line" />
      <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" class="pf-axis-txt">${escapeHtml(formatCompact(Math.round(maxV)))}</text>
      <text x="${padL - 6}" y="${(padT + plotH / 2 + 4).toFixed(1)}" text-anchor="end" class="pf-axis-txt">${escapeHtml(formatCompact(Math.round(midV)))}</text>
      <text x="${padL - 6}" y="${padT + plotH + 3}" text-anchor="end" class="pf-axis-txt">${escapeHtml(formatCompact(Math.round(minV)))}</text>
      <text x="${padL}" y="${H - 5}" text-anchor="start" class="pf-axis-txt">${escapeHtml(firstDay)}</text>
      <text x="${W - padR}" y="${H - 5}" text-anchor="end" class="pf-axis-txt">${escapeHtml(lastDay)}</text>
      <path d="${areaPath}" fill="url(#pfAreaGrad)" />
      <path d="${costPath}" fill="none" stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="4 3" opacity="0.7" />
      <path d="${valPath}" fill="none" stroke="#ff9429" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${lastX}" cy="${lastY}" r="3.4" fill="#ff9429" stroke="#12101a" stroke-width="1.5" />
    </svg>
  `;
}

/** Renders the second Portfolio graphic: Allocation Donut Chart + Top Holdings Legend + Category Mix. */
export function renderPortfolioAllocationHtml(summary: PortfolioSummary): string {
  const slices: AllocationSlice[] = summary.allocation;
  const r = 44;
  const cx = 56;
  const cy = 56;
  const circ = 2 * Math.PI * r;

  let offset = 0;
  const arcs =
    slices.length > 0 && summary.totalValue > 0
      ? slices
          .map((s) => {
            const frac = Math.max(0.005, s.value / summary.totalValue);
            const dash = frac * circ;
            const gap = Math.max(0, circ - dash);
            const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="13" stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" />`;
            offset += dash;
            return seg;
          })
          .join("")
      : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#2d2640" stroke-width="13" />`;

  const legendRows =
    slices.length > 0
      ? slices
          .map(
            (s) =>
              `<div class="pf-alloc-row"><span class="pf-dot" style="background:${s.color}"></span><span class="pf-alloc-name" title="${escapeHtml(s.label)}">${escapeHtml(s.label)}</span><span class="pf-alloc-pct num">${s.pct.toFixed(0)}%</span><span class="pf-alloc-val num">${escapeHtml(formatCompact(s.value))}</span></div>`
          )
          .join("")
      : `<div class="muted small">Add items or record a Storage deposit to visualize portfolio allocation.</div>`;

  const catChips = summary.categoryBreakdown
    .slice(0, 4)
    .map(
      (c) =>
        `<span class="breakdown-chip">${escapeHtml(c.category)} <strong>${c.pct.toFixed(0)}%</strong></span>`
    )
    .join("");

  return `
    <div class="pf-alloc-body">
      <div class="pf-donut-wrap">
        <svg width="112" height="112" viewBox="0 0 112 112" role="img" aria-label="Portfolio allocation">
          ${arcs}
          <text x="56" y="53" text-anchor="middle" class="pf-donut-big">${summary.holdings.length}</text>
          <text x="56" y="67" text-anchor="middle" class="pf-donut-sub">${summary.holdings.length === 1 ? "ITEM" : "ITEMS"}</text>
        </svg>
      </div>
      <div class="pf-alloc-legend">${legendRows}</div>
    </div>
    ${catChips ? `<div class="pf-cat-bar">${catChips}</div>` : ""}
  `;
}

/** Renders a 30-day item price history expansion panel (Cozy Markets API or helpful fallback). */
export function renderItemHistoryExpansionHtml(
  detail: MarketItemDetail | null,
  loading: boolean,
  fallbackNote: string
): string {
  if (loading) {
    return `<div class="pf-history-box"><span class="muted small">Loading 30-day Cozy Markets history…</span></div>`;
  }
  if (!detail || detail.history.every((h) => h.usual === null)) {
    return `<div class="pf-history-box"><span class="muted small">${escapeHtml(fallbackNote)}</span></div>`;
  }
  const valid = detail.history.filter((h): h is { day: string; usual: number } => typeof h.usual === "number" && h.usual > 0);
  if (valid.length < 2) {
    return `<div class="pf-history-box"><span class="muted small">Not enough 30-day sales history yet on Cozy Markets.</span></div>`;
  }
  const vals = valid.map((v) => v.usual);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(1, maxV - minV);
  const W = 380;
  const H = 64;
  const coords = valid.map((p, i) => {
    const x = 6 + (i / (valid.length - 1)) * (W - 12);
    const y = 8 + (H - 16) - ((p.usual - minV) / span) * (H - 16);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const chg = detail.change7d;
  const chgText = chg !== null ? `${chg >= 0 ? "+" : ""}${chg.toFixed(1)}% (7d)` : "7d —";
  const chgClass = chg !== null ? (chg >= 0 ? "pos" : "neg") : "";

  return `
    <div class="pf-history-box">
      <div class="pf-history-head">
        <span>30-Day FM Trend · Low ${formatCompact(detail.low7d ?? minV)} · High ${formatCompact(detail.high7d ?? maxV)}</span>
        <span class="pf-history-meta">
          <strong class="${chgClass}">${escapeHtml(chgText)}</strong>
          <a class="hs-link" href="${escapeHtml(detail.url)}" target="_blank" rel="noopener noreferrer">Cozy Markets ↗</a>
        </span>
      </div>
      <svg class="pf-spark-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <path d="M ${coords.join(" L ")}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </div>
  `;
}
