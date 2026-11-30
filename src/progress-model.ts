import { CLASSIC_EXP_TABLE, MAX_CLASSIC_LEVEL, isoDay } from "./constants.js";
import { GUIDE_CONFIG, scoreMap } from "./guide.js";
import type { ArchivedDayRollup, ComputedTimeline, MapRollupSummary } from "./timeline-model.js";
import type { GuideMapEntry, MapRecord, MobRecord } from "./types.js";

export type TrendMetricKey = "exp" | "time" | "net" | "xph";
export type PaceSourceMode = "median" | "peak" | "custom";

export interface DailyTrendBucket {
  day: string;
  label: string;
  exp: number;
  activeMs: number;
  activeMins: number;
  netMesos: number;
  xph: number;
  sprints: number;
}

export interface LifetimeProgressSummary {
  hasData: boolean;
  totalActiveMs: number;
  sprintsCount: number;
  uniqueMaps: number;
  totalExp: number;
  medianXph: number;
  peakXph: number;
  totalKills: number;
  avgKpm: number;
  topMobName: string | null;
  topMobKills: number;
  totalNetMesos: number;
  netMph: number;
  totalDrops: number;
  activeDays: number;
  avgDailyHours: number;
  dailyBuckets: DailyTrendBucket[];
  records: {
    bestXph: { value: number; mapName: string } | null;
    longestSprint: { activeMs: number; mapName: string } | null;
    bestNet: { value: number; mapName: string } | null;
    topMap: { mapName: string; avgXph: number; activeMs: number } | null;
  };
}

export interface RoadmapBand {
  fromLv: number;
  toLv: number;
  expNeeded: number;
  estHours: number | null;
  recommendedMapId: number | null;
  recommendedMapName: string;
  recordedXph: number;
  paceLabel: string;
  paceIsRecorded: boolean;
}

export interface LevelingRoadmapResult {
  fromLevel: number;
  currentPct: number;
  targetLevel: number;
  totalExpNeeded: number;
  effectivePaceXph: number;
  estTotalHours: number | null;
  estDays: number | null;
  dailyHoursUsed: number;
  projectedNetMesos: number | null;
  bands: RoadmapBand[];
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDayLabel(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  const mIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
  return `${MONTHS_SHORT[mIdx]} ${Number(parts[2])}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mapNameOf(mapId: number | null, maps: Readonly<Record<number, MapRecord>>): string {
  if (mapId == null) return "Unknown Map";
  return maps[mapId]?.name || `Map #${mapId}`;
}

/**
 * Pure aggregation of lifetime grind KPIs, 14-day trend buckets, and Personal Records
 * combining active Timeline sprints with long-term archived day rollups.
 */
export function computeLifetimeProgress(
  computed: ComputedTimeline,
  archivedDays: Readonly<Record<string, ArchivedDayRollup>>,
  maps: Readonly<Record<number, MapRecord>>,
  mobs: Readonly<Record<number, MobRecord>>,
  now = Date.now(),
  windowDays = 14
): LifetimeProgressSummary {
  const byDay = new Map<string, { exp: number; activeMs: number; netMesos: number; sprints: number }>();
  const addToDay = (day: string, exp: number, activeMs: number, netMesos: number, sprints: number): void => {
    const cur = byDay.get(day) ?? { exp: 0, activeMs: 0, netMesos: 0, sprints: 0 };
    cur.exp += exp;
    cur.activeMs += activeMs;
    cur.netMesos += netMesos;
    cur.sprints += sprints;
    byDay.set(day, cur);
  };

  let totalActiveMs = 0;
  let sprintsCount = 0;
  let totalExp = 0;
  let totalKills = 0;
  let totalNetMesos = 0;
  let totalDrops = 0;
  const uniqueMapIds = new Set<number>();
  const mobTallies = new Map<number, number>();
  const sprintXphs: number[] = [];

  let bestXph: { value: number; mapName: string } | null = null;
  let longestSprint: { activeMs: number; mapName: string } | null = null;
  let bestNet: { value: number; mapName: string } | null = null;

  for (const arch of Object.values(archivedDays || {})) {
    if (!arch || !arch.day) continue;
    totalActiveMs += arch.activeMs || 0;
    sprintsCount += arch.sprints || 0;
    totalExp += arch.exp || 0;
    totalKills += arch.kills || 0;
    totalNetMesos += arch.netMesos || 0;
    totalDrops += arch.drops || 0;
    addToDay(arch.day, arch.exp || 0, arch.activeMs || 0, arch.netMesos || 0, arch.sprints || 0);
    if (arch.bestXphMapId != null) uniqueMapIds.add(arch.bestXphMapId);
    if (arch.bestXph > (bestXph?.value ?? 0)) {
      bestXph = { value: arch.bestXph, mapName: mapNameOf(arch.bestXphMapId, maps) };
    }
    if (arch.longestMs > (longestSprint?.activeMs ?? 0)) {
      longestSprint = { activeMs: arch.longestMs, mapName: mapNameOf(arch.longestMapId, maps) };
    }
    if (arch.bestNet > (bestNet?.value ?? 0)) {
      bestNet = { value: arch.bestNet, mapName: mapNameOf(arch.bestNetMapId, maps) };
    }
  }

  for (const sp of computed.sprints) {
    totalActiveMs += sp.activeMs;
    sprintsCount += 1;
    totalExp += sp.exp;
    totalKills += sp.kills;
    totalNetMesos += sp.netMesos;
    totalDrops += sp.drops;
    if (sp.mapId != null) uniqueMapIds.add(sp.mapId);
    addToDay(isoDay(sp.startTs), sp.exp, sp.activeMs, sp.netMesos, 1);

    if (sp.activeMs >= 30_000 && sp.xph > 0) sprintXphs.push(sp.xph);
    const mName = mapNameOf(sp.mapId, maps);
    if (sp.xph > (bestXph?.value ?? 0)) bestXph = { value: sp.xph, mapName: mName };
    if (sp.activeMs > (longestSprint?.activeMs ?? 0)) longestSprint = { activeMs: sp.activeMs, mapName: mName };
    if (sp.netMesos > (bestNet?.value ?? 0)) bestNet = { value: sp.netMesos, mapName: mName };

    for (const [midStr, tally] of Object.entries(sp.killsByMob || {})) {
      const mid = Number(midStr);
      if (mid > 0 && tally.count > 0) {
        mobTallies.set(mid, (mobTallies.get(mid) ?? 0) + tally.count);
      }
    }
  }

  let topMobId: number | null = null;
  let topMobKills = 0;
  for (const [mid, count] of mobTallies.entries()) {
    if (count > topMobKills) {
      topMobKills = count;
      topMobId = mid;
    }
  }
  const topMobName = topMobId != null ? mobs[topMobId]?.name || `Mob #${topMobId}` : null;

  const activeSec = Math.max(1, totalActiveMs / 1000);
  const avgXph = totalActiveMs >= 5_000 ? Math.round((totalExp * 3600) / activeSec) : 0;
  const medianXph = sprintXphs.length > 0 ? Math.round(median(sprintXphs)) : avgXph;
  const peakXph = bestXph?.value ?? 0;
  const avgKpm = totalActiveMs >= 5_000 ? Number(((totalKills * 60) / activeSec).toFixed(1)) : 0;
  const netMph = totalActiveMs >= 5_000 ? Math.round((totalNetMesos * 3600) / activeSec) : 0;

  const topMapEntry = computed.byMap[0] ?? null;
  const topMap = topMapEntry
    ? { mapName: mapNameOf(topMapEntry.mapId, maps), avgXph: topMapEntry.xph, activeMs: topMapEntry.activeMs }
    : null;

  // Build continuous trailing `windowDays` calendar buckets ending today
  const dailyBuckets: DailyTrendBucket[] = [];
  const baseDate = new Date(now);
  baseDate.setHours(12, 0, 0, 0);
  for (let offset = windowDays - 1; offset >= 0; offset--) {
    const d = new Date(baseDate.getTime() - offset * 86_400_000);
    const key = isoDay(d.getTime());
    const agg = byDay.get(key);
    const exp = agg?.exp ?? 0;
    const activeMs = agg?.activeMs ?? 0;
    const netMesos = agg?.netMesos ?? 0;
    const xph = activeMs >= 5_000 ? Math.round((exp * 3600) / (activeMs / 1000)) : 0;
    dailyBuckets.push({
      day: key,
      label: shortDayLabel(key),
      exp,
      activeMs,
      activeMins: Math.round(activeMs / 60_000),
      netMesos,
      xph,
      sprints: agg?.sprints ?? 0,
    });
  }

  const activeDays = [...byDay.values()].filter((d) => d.activeMs > 0).length;
  const avgDailyHours = activeDays > 0 ? Number((totalActiveMs / 3_600_000 / activeDays).toFixed(2)) : 0;

  return {
    hasData: sprintsCount > 0 || totalActiveMs > 0,
    totalActiveMs,
    sprintsCount,
    uniqueMaps: uniqueMapIds.size,
    totalExp,
    medianXph,
    peakXph,
    totalKills,
    avgKpm,
    topMobName,
    topMobKills,
    totalNetMesos,
    netMph,
    totalDrops,
    activeDays,
    avgDailyHours,
    dailyBuckets,
    records: { bestXph, longestSprint, bestNet, topMap },
  };
}

/** Exact total Classic World EXP required to advance from `(fromLevel, currentPct%)` to `targetLevel`. */
export function computeExpBetweenLevels(fromLevel: number, currentPct: number, targetLevel: number): number {
  const start = Math.max(1, Math.min(MAX_CLASSIC_LEVEL - 1, Math.floor(fromLevel)));
  const end = Math.max(start + 1, Math.min(MAX_CLASSIC_LEVEL, Math.floor(targetLevel)));
  const pct = Math.max(0, Math.min(99.99, Number(currentPct) || 0));

  let total = Math.round((CLASSIC_EXP_TABLE[start] || 0) * (1 - pct / 100));
  for (let lv = start + 1; lv < end; lv++) {
    total += CLASSIC_EXP_TABLE[lv] || 0;
  }
  return Math.max(0, total);
}

function buildMilestoneBoundaries(fromLv: number, toLv: number): Array<[number, number]> {
  const span = toLv - fromLv;
  if (span <= 0) return [];
  if (span <= 5) {
    const out: Array<[number, number]> = [];
    for (let lv = fromLv; lv < toLv; lv++) out.push([lv, lv + 1]);
    return out;
  }
  // Pick clean milestone stops (5 or 10 level increments) keeping table compact (<= 5 rows)
  const step = span <= 15 ? 5 : span <= 35 ? 10 : Math.ceil(span / 5 / 5) * 5;
  const out: Array<[number, number]> = [];
  let cur = fromLv;
  while (cur < toLv) {
    let next = Math.min(toLv, Math.ceil((cur + 1) / step) * step);
    if (next <= cur) next = Math.min(toLv, cur + step);
    // Avoid a tiny 1-level stub at the very end when span is large
    if (toLv - next > 0 && toLv - next <= 2 && span > 8) next = toLv;
    out.push([cur, next]);
    cur = next;
  }
  return out;
}

function bestGuideMapForBand(
  midLv: number,
  guideMaps: readonly GuideMapEntry[],
  jobFilter: string
): { mapId: number; name: string } | null {
  let best: { mapId: number; name: string; score: number } | null = null;
  for (const gm of guideMaps) {
    const mapId = gm.mapId ?? gm.id;
    if (mapId == null) continue;
    const diff = gm.avgLevel - midLv;
    if (diff < GUIDE_CONFIG.minLevelDelta - 2 || diff > GUIDE_CONFIG.maxLevelDelta + 2) continue;
    const res = scoreMap(gm, midLv, jobFilter);
    if (!best || res.score > best.score) {
      best = { mapId, name: gm.name, score: res.score };
    }
  }
  return best ? { mapId: best.mapId, name: best.name } : null;
}

export interface LevelingRoadmapOptions {
  fromLevel: number;
  currentPct: number;
  targetLevel: number;
  paceXph: number;
  netMph: number;
  avgDailyHours: number;
  guideMaps: readonly GuideMapEntry[];
  jobFilter: string;
  byMap: readonly MapRollupSummary[];
}

export function computeLevelingRoadmap(opts: LevelingRoadmapOptions): LevelingRoadmapResult {
  const fromLevel = Math.max(1, Math.min(MAX_CLASSIC_LEVEL - 1, Math.floor(opts.fromLevel || 1)));
  const currentPct = Math.max(0, Math.min(99.9, Number(opts.currentPct) || 0));
  const targetLevel = Math.max(fromLevel + 1, Math.min(MAX_CLASSIC_LEVEL, Math.floor(opts.targetLevel || fromLevel + 10)));
  const paceXph = Math.max(0, Math.round(Number(opts.paceXph) || 0));
  const dailyHoursUsed = opts.avgDailyHours >= 0.25 ? opts.avgDailyHours : 2;

  const byMapId = new Map<number, MapRollupSummary>();
  for (const m of opts.byMap) byMapId.set(m.mapId, m);

  const rawBands = buildMilestoneBoundaries(fromLevel, targetLevel);
  let totalExpNeeded = 0;
  let totalHoursAccum = 0;
  let anyHoursValid = paceXph > 0;

  const bands: RoadmapBand[] = rawBands.map(([bStart, bEnd], idx) => {
    const expNeeded = computeExpBetweenLevels(bStart, idx === 0 ? currentPct : 0, bEnd);
    totalExpNeeded += expNeeded;
    const midLv = Math.round((bStart + bEnd) / 2);
    const rec = bestGuideMapForBand(midLv, opts.guideMaps, opts.jobFilter);
    const recorded = rec ? byMapId.get(rec.mapId)?.xph ?? 0 : 0;
    const bandRate = recorded > 0 ? recorded : paceXph;
    const estHours = bandRate > 0 ? Number((expNeeded / bandRate).toFixed(1)) : null;
    if (estHours !== null) {
      totalHoursAccum += estHours;
      anyHoursValid = true;
    }
    return {
      fromLv: bStart,
      toLv: bEnd,
      expNeeded,
      estHours,
      recommendedMapId: rec?.mapId ?? null,
      recommendedMapName: rec?.name ?? "—",
      recordedXph: recorded,
      paceLabel: recorded > 0 ? "Recorded" : paceXph > 0 ? "Est." : "—",
      paceIsRecorded: recorded > 0,
    };
  });

  const estTotalHours = anyHoursValid && bands.every((b) => b.estHours !== null)
    ? Number(totalHoursAccum.toFixed(1))
    : paceXph > 0
    ? Number((totalExpNeeded / paceXph).toFixed(1))
    : null;
  const estDays = estTotalHours !== null ? Math.max(1, Math.ceil(estTotalHours / dailyHoursUsed)) : null;
  const projectedNetMesos = estTotalHours !== null && opts.netMph !== 0 ? Math.round(estTotalHours * opts.netMph) : null;

  return {
    fromLevel,
    currentPct,
    targetLevel,
    totalExpNeeded,
    effectivePaceXph: paceXph,
    estTotalHours,
    estDays,
    dailyHoursUsed: Number(dailyHoursUsed.toFixed(1)),
    projectedNetMesos,
    bands,
  };
}
