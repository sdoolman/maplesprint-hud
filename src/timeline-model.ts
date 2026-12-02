import { AUTO_PAUSE_IDLE_MS, isoDay } from "./constants.js";
import { loadJson, saveJson } from "./session-model.js";
import type { MapRecord, MobKillTally, StorageLike } from "./types.js";

export interface AutoSprintRules {
  minActiveMins: number;
  minKills: number;
  idleCloseMins: number;
  returnGraceSecs: number;
}

export const DEFAULT_AUTO_SPRINT_RULES: Readonly<AutoSprintRules> = Object.freeze({
  minActiveMins: 2,
  minKills: 10,
  idleCloseMins: 5,
  returnGraceSecs: 90,
});

export interface ExpRateSample {
  ts: number;
  xph: number;
}

export interface TimelineSegment {
  id: string;
  mapId: number;
  channel: number | null;
  isTown: boolean;
  startTs: number;
  endTs: number;
  lastActiveTs: number | null;
  activeMs: number;
  exp: number;
  kills: number;
  mesos: number;
  dropsValue: number;
  supplyCost: number;
  drops: number;
  damageTaken: number;
  killsByMob: Record<number, MobKillTally>;
  expSamples: ExpRateSample[];
  forcedSplit?: boolean;
  closed?: boolean;
}

export interface TimelineEdits {
  /** Block/segment IDs forced to merge with the following block. */
  mergedPairs: Array<[string, string]>;
  /** Segment IDs excluded/ignored by the user. */
  excludedIds: string[];
  /** Explicit split timestamps inserted by the user inside a segment. */
  splitMarkers: number[];
}

export type TimelineBlockKind = "sprint" | "live" | "transit" | "idle";

export interface TimelineBlock {
  id: string;
  kind: TimelineBlockKind;
  mapId: number | null;
  channel: number | null;
  startTs: number;
  endTs: number;
  activeMs: number;
  exp: number;
  xph: number;
  kills: number;
  kpm: number;
  mesos: number;
  dropsValue: number;
  supplyCost: number;
  netMesos: number;
  drops: number;
  damageTaken: number;
  killsByMob: Record<number, MobKillTally>;
  expSamples: ExpRateSample[];
  segmentIds: string[];
  excluded: boolean;
}

export interface MapRollupSummary {
  mapId: number;
  sprintCount: number;
  activeMs: number;
  exp: number;
  xph: number;
  bestXph: number;
  kills: number;
  netMesos: number;
  drops: number;
}

export interface PaceCalibrationProfile {
  hasData: boolean;
  xph: number;
  kpm: number;
  netMph: number;
  grossMph: number;
  dmgPerMin: number;
  sprintsCount: number;
}

export interface ComputedTimeline {
  blocks: TimelineBlock[];
  sprints: TimelineBlock[];
  byMap: MapRollupSummary[];
  windowStartTs: number;
  windowEndTs: number;
  totalActiveMs: number;
  peakXph: number;
}

export interface ArchivedDayRollup {
  day: string;
  activeMs: number;
  exp: number;
  kills: number;
  netMesos: number;
  drops: number;
  sprints: number;
  bestXph: number;
  bestXphMapId: number | null;
  longestMs: number;
  longestMapId: number | null;
  bestNet: number;
  bestNetMapId: number | null;
}

interface PersistedTimeline {
  segments: TimelineSegment[];
  rules: AutoSprintRules;
  edits: TimelineEdits;
  archivedDays?: Record<string, ArchivedDayRollup>;
}

const MAX_SEGMENTS = 120;
const MAX_SAMPLES_PER_SEG = 24;
const SAMPLE_INTERVAL_MS = 20_000;

export function sanitizeRules(raw?: Partial<AutoSprintRules> | null): AutoSprintRules {
  const num = (v: unknown, def: number, min: number, max: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def;
  };
  return {
    minActiveMins: num(raw?.minActiveMins, DEFAULT_AUTO_SPRINT_RULES.minActiveMins, 0, 120),
    minKills: num(raw?.minKills, DEFAULT_AUTO_SPRINT_RULES.minKills, 0, 5000),
    idleCloseMins: num(raw?.idleCloseMins, DEFAULT_AUTO_SPRINT_RULES.idleCloseMins, 1, 60),
    returnGraceSecs: num(raw?.returnGraceSecs, DEFAULT_AUTO_SPRINT_RULES.returnGraceSecs, 0, 600),
  };
}

function mergeKillMaps(a: Record<number, MobKillTally>, b: Record<number, MobKillTally>): Record<number, MobKillTally> {
  const out: Record<number, MobKillTally> = {};
  for (const [k, v] of Object.entries(a)) out[Number(k)] = { count: v.count, exp: v.exp };
  for (const [k, v] of Object.entries(b)) {
    const id = Number(k);
    const prev = out[id] || { count: 0, exp: 0 };
    out[id] = { count: prev.count + v.count, exp: prev.exp + v.exp };
  }
  return out;
}

function makeBlockFromSegments(
  segs: TimelineSegment[],
  kind: TimelineBlockKind,
  excluded: boolean
): TimelineBlock {
  const first = segs[0];
  const last = segs[segs.length - 1];
  let activeMs = 0;
  let exp = 0;
  let kills = 0;
  let mesos = 0;
  let dropsValue = 0;
  let supplyCost = 0;
  let drops = 0;
  let damageTaken = 0;
  let killsByMob: Record<number, MobKillTally> = {};
  const expSamples: ExpRateSample[] = [];
  const segmentIds: string[] = [];

  for (const s of segs) {
    activeMs += s.activeMs;
    exp += s.exp;
    kills += s.kills;
    mesos += s.mesos;
    dropsValue += s.dropsValue;
    supplyCost += s.supplyCost;
    drops += s.drops;
    damageTaken += s.damageTaken;
    killsByMob = mergeKillMaps(killsByMob, s.killsByMob);
    for (const pt of s.expSamples) expSamples.push(pt);
    segmentIds.push(s.id);
  }
  const activeSec = Math.max(1, activeMs / 1000);
  const xph = activeMs >= 5_000 ? Math.max(0, Math.round((exp * 3600) / activeSec)) : 0;
  const kpm = activeMs >= 5_000 ? Number(((kills * 60) / activeSec).toFixed(1)) : 0;

  return {
    id: segs.map((s) => s.id).join("+"),
    kind,
    mapId: first.mapId,
    channel: last.channel,
    startTs: first.startTs,
    endTs: Math.max(last.endTs, first.startTs + Math.max(1000, activeMs)),
    activeMs,
    exp,
    xph,
    kills,
    kpm,
    mesos,
    dropsValue,
    supplyCost,
    netMesos: mesos + dropsValue - supplyCost,
    drops,
    damageTaken,
    killsByMob,
    expSamples: expSamples.slice(-MAX_SAMPLES_PER_SEG),
    segmentIds,
    excluded,
  };
}

/** Pure, deterministic timeline computation from raw segments + user rules + user edits. */
export function computeTimeline(
  rawSegments: readonly TimelineSegment[],
  rules: AutoSprintRules,
  edits: TimelineEdits,
  now = Date.now()
): ComputedTimeline {
  const excludedSet = new Set(edits.excludedIds || []);
  const manualMergeSet = new Set((edits.mergedPairs || []).map(([a, b]) => `${a}=>${b}`));

  if (rawSegments.length === 0) {
    return {
      blocks: [],
      sprints: [],
      byMap: [],
      windowStartTs: now,
      windowEndTs: now,
      totalActiveMs: 0,
      peakXph: 0,
    };
  }

  const ordered = [...rawSegments].sort((a, b) => a.startTs - b.startTs);
  const idleCloseMs = rules.idleCloseMins * 60_000;
  const graceMs = rules.returnGraceSecs * 1000;
  const minActiveMs = rules.minActiveMins * 60_000;

  // Step 1: Group consecutive segments honoring quick-return grace & manual merges
  const groups: Array<{ segs: TimelineSegment[]; hasManualMerge: boolean }> = [];
  for (let i = 0; i < ordered.length; i++) {
    const seg = ordered[i];
    const prevGroup = groups[groups.length - 1];
    if (!prevGroup) {
      groups.push({ segs: [seg], hasManualMerge: false });
      continue;
    }
    const prevLast = prevGroup.segs[prevGroup.segs.length - 1];
    const gapMs = Math.max(0, seg.startTs - prevLast.endTs);
    const manualMerged = manualMergeSet.has(`${prevLast.id}=>${seg.id}`);

    // Quick-return merge: [Hunt A] -> [Brief Town/Transit < grace] -> [Hunt A]
    if (
      !seg.forcedSplit &&
      !seg.isTown &&
      groups.length >= 2 &&
      prevGroup.segs.length === 1 &&
      prevLast.kills === 0 &&
      prevLast.endTs - prevLast.startTs <= graceMs &&
      groups[groups.length - 2].segs[0].mapId === seg.mapId &&
      !groups[groups.length - 2].segs[0].isTown
    ) {
      const priorHunt = groups[groups.length - 2];
      const totalGap = seg.startTs - priorHunt.segs[priorHunt.segs.length - 1].endTs;
      if (totalGap <= graceMs) {
        groups.pop(); // absorb brief transit/pot-run
        priorHunt.segs.push(seg);
        continue;
      }
    }

    // Same-map continuation (e.g. CC within grace window) or explicit user merge
    const sameMapQuick = !seg.forcedSplit && prevLast.mapId === seg.mapId && gapMs <= graceMs;
    if (manualMerged || sameMapQuick) {
      prevGroup.segs.push(seg);
      if (manualMerged) prevGroup.hasManualMerge = true;
      continue;
    }

    groups.push({ segs: [seg], hasManualMerge: false });
  }

  // Step 2: Emit chronological blocks (inserting explicit idle gap blocks when > idleCloseMs)
  const blocks: TimelineBlock[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const first = g.segs[0];
    const last = g.segs[g.segs.length - 1];
    const prevBlock = blocks[blocks.length - 1];

    if (prevBlock && first.startTs - prevBlock.endTs >= idleCloseMs) {
      blocks.push({
        id: `idle_${prevBlock.endTs}_${first.startTs}`,
        kind: "idle",
        mapId: null,
        channel: null,
        startTs: prevBlock.endTs,
        endTs: first.startTs,
        activeMs: 0,
        exp: 0,
        xph: 0,
        kills: 0,
        kpm: 0,
        mesos: 0,
        dropsValue: 0,
        supplyCost: 0,
        netMesos: 0,
        drops: 0,
        damageTaken: 0,
        killsByMob: {},
        expSamples: [],
        segmentIds: [],
        excluded: true,
      });
    }

    const totalActive = g.segs.reduce((s, x) => s + x.activeMs, 0);
    const totalKills = g.segs.reduce((s, x) => s + x.kills, 0);
    const anyTownOnly = g.segs.every((x) => x.isTown && x.kills === 0);
    const isLatest = i === groups.length - 1;
    const isLiveNow = isLatest && last.lastActiveTs !== null && now - last.lastActiveTs <= idleCloseMs && !anyTownOnly;
    const qualifiesSprint =
      !anyTownOnly && (totalActive >= minActiveMs || totalKills >= rules.minKills || g.hasManualMerge);

    const kind: TimelineBlockKind = isLiveNow
      ? qualifiesSprint || totalKills > 0
        ? "live"
        : "transit"
      : qualifiesSprint
      ? "sprint"
      : "transit";
    const excluded = g.segs.every((s) => excludedSet.has(s.id));
    blocks.push(makeBlockFromSegments(g.segs, kind, excluded));
  }

  const sprints = blocks.filter((b) => (b.kind === "sprint" || b.kind === "live") && !b.excluded);

  // Step 3: Per-map rollup across non-excluded sprints
  const mapAgg = new Map<number, MapRollupSummary>();
  for (const sp of sprints) {
    if (sp.mapId == null) continue;
    const cur = mapAgg.get(sp.mapId) ?? {
      mapId: sp.mapId,
      sprintCount: 0,
      activeMs: 0,
      exp: 0,
      xph: 0,
      bestXph: 0,
      kills: 0,
      netMesos: 0,
      drops: 0,
    };
    cur.sprintCount += 1;
    cur.activeMs += sp.activeMs;
    cur.exp += sp.exp;
    cur.kills += sp.kills;
    cur.netMesos += sp.netMesos;
    cur.drops += sp.drops;
    if (sp.xph > cur.bestXph) cur.bestXph = sp.xph;
    mapAgg.set(sp.mapId, cur);
  }
  const byMap = [...mapAgg.values()]
    .map((m) => ({
      ...m,
      xph: m.activeMs >= 5_000 ? Math.round((m.exp * 3600) / (m.activeMs / 1000)) : 0,
    }))
    .sort((a, b) => b.xph - a.xph || b.activeMs - a.activeMs);

  const windowStartTs = blocks[0].startTs;
  const windowEndTs = blocks[blocks.length - 1].endTs;
  const totalActiveMs = sprints.reduce((s, b) => s + b.activeMs, 0);
  const peakXph = sprints.reduce((m, b) => Math.max(m, b.xph), 0);

  return { blocks, sprints, byMap, windowStartTs, windowEndTs, totalActiveMs, peakXph };
}

/** Stateful Autonomous Sprint & Timeline Store (pure model, zero DOM). */
export class TimelineStore {
  private readonly storage: StorageLike | null;
  private readonly key: string;
  public segments: TimelineSegment[] = [];
  public rules: AutoSprintRules = { ...DEFAULT_AUTO_SPRINT_RULES };
  public edits: TimelineEdits = { mergedPairs: [], excludedIds: [], splitMarkers: [] };
  public archivedDays: Record<string, ArchivedDayRollup> = {};

  constructor(opts: { storage?: StorageLike | null; key?: string } = {}) {
    this.storage = opts.storage ?? null;
    this.key = opts.key ?? "ms_timeline_v1";
    this.load();
  }

  private load(): void {
    const saved = loadJson<PersistedTimeline | null>(this.storage, this.key, null);
    if (!saved || typeof saved !== "object") return;
    if (Array.isArray(saved.segments)) this.segments = saved.segments.slice(-MAX_SEGMENTS);
    if (saved.rules) this.rules = sanitizeRules(saved.rules);
    if (saved.edits) {
      this.edits = {
        mergedPairs: Array.isArray(saved.edits.mergedPairs) ? saved.edits.mergedPairs : [],
        excludedIds: Array.isArray(saved.edits.excludedIds) ? saved.edits.excludedIds : [],
        splitMarkers: Array.isArray(saved.edits.splitMarkers) ? saved.edits.splitMarkers : [],
      };
    }
    if (saved.archivedDays && typeof saved.archivedDays === "object") {
      this.archivedDays = saved.archivedDays;
    }
  }

  public save(): void {
    saveJson(this.storage, this.key, {
      segments: this.segments.slice(-MAX_SEGMENTS),
      rules: this.rules,
      edits: this.edits,
      archivedDays: this.archivedDays,
    } satisfies PersistedTimeline);
  }

  private archiveEvictedSegment(seg: TimelineSegment): void {
    if (seg.isTown && seg.kills === 0) return;
    if (seg.activeMs <= 0 && seg.exp <= 0 && seg.kills <= 0) return;
    const day = isoDay(seg.startTs);
    const net = seg.mesos + seg.dropsValue - seg.supplyCost;
    const xph = seg.activeMs >= 5_000 ? Math.max(0, Math.round((seg.exp * 3600) / (seg.activeMs / 1000))) : 0;
    const cur = this.archivedDays[day] ?? {
      day,
      activeMs: 0,
      exp: 0,
      kills: 0,
      netMesos: 0,
      drops: 0,
      sprints: 0,
      bestXph: 0,
      bestXphMapId: null,
      longestMs: 0,
      longestMapId: null,
      bestNet: 0,
      bestNetMapId: null,
    };
    cur.activeMs += seg.activeMs;
    cur.exp += seg.exp;
    cur.kills += seg.kills;
    cur.netMesos += net;
    cur.drops += seg.drops;
    if (seg.activeMs >= this.rules.minActiveMins * 60_000 || seg.kills >= this.rules.minKills) {
      cur.sprints += 1;
    }
    if (xph > cur.bestXph) {
      cur.bestXph = xph;
      cur.bestXphMapId = seg.mapId;
    }
    if (seg.activeMs > cur.longestMs) {
      cur.longestMs = seg.activeMs;
      cur.longestMapId = seg.mapId;
    }
    if (net > cur.bestNet) {
      cur.bestNet = net;
      cur.bestNetMapId = seg.mapId;
    }
    this.archivedDays[day] = cur;
  }

  public setRules(next: Partial<AutoSprintRules>): void {
    this.rules = sanitizeRules({ ...this.rules, ...next });
    this.save();
  }

  private createSegment(
    mapId: number,
    channel: number | null,
    isTown: boolean,
    ts: number,
    forcedSplit = false
  ): TimelineSegment {
    const seg: TimelineSegment = {
      id: `seg_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      mapId,
      channel,
      isTown,
      startTs: ts,
      endTs: ts,
      lastActiveTs: null,
      activeMs: 0,
      exp: 0,
      kills: 0,
      mesos: 0,
      dropsValue: 0,
      supplyCost: 0,
      drops: 0,
      damageTaken: 0,
      killsByMob: {},
      expSamples: [],
      ...(forcedSplit ? { forcedSplit: true } : {}),
    };
    this.segments.push(seg);
    if (this.segments.length > MAX_SEGMENTS) {
      const evicted = this.segments.shift();
      if (evicted) this.archiveEvictedSegment(evicted);
    }
    return seg;
  }

  private getOrStartSegment(
    mapId: number,
    channel: number | null,
    maps: Record<number, MapRecord>,
    ts: number
  ): TimelineSegment {
    const isTown = Boolean(maps[mapId]?.isTown);
    const cur = this.segments[this.segments.length - 1];
    const idleCloseMs = this.rules.idleCloseMins * 60_000;
    if (!cur || cur.closed || cur.mapId !== mapId || ts - cur.endTs >= idleCloseMs) {
      return this.createSegment(mapId, channel, isTown, ts);
    }
    if (channel != null) cur.channel = channel;
    if (isTown) cur.isTown = true;
    cur.endTs = Math.max(cur.endTs, ts);
    return cur;
  }

  private touchSegmentActivity(seg: TimelineSegment, ts: number): void {
    if (seg.lastActiveTs !== null) {
      const delta = ts - seg.lastActiveTs;
      if (delta > 0 && delta <= AUTO_PAUSE_IDLE_MS) seg.activeMs += delta;
    }
    seg.lastActiveTs = ts;
    seg.endTs = Math.max(seg.endTs, ts);

    const lastSample = seg.expSamples[seg.expSamples.length - 1];
    if (seg.activeMs >= 5_000 && (!lastSample || ts - lastSample.ts >= SAMPLE_INTERVAL_MS)) {
      const xph = Math.max(0, Math.round((seg.exp * 3600) / (seg.activeMs / 1000)));
      seg.expSamples.push({ ts, xph });
      if (seg.expSamples.length > MAX_SAMPLES_PER_SEG) seg.expSamples.shift();
    }
  }

  public onMapEnter(mapId: number, channel: number | null, maps: Record<number, MapRecord>, ts = Date.now()): void {
    this.getOrStartSegment(mapId, channel, maps, ts);
    this.save();
  }

  public recordTelemetry(
    mapId: number | null,
    channel: number | null,
    maps: Record<number, MapRecord>,
    delta: {
      exp?: number;
      kills?: number;
      mobId?: number | null;
      mesos?: number;
      dropsValue?: number;
      supplyCost?: number;
      drops?: number;
      damageTaken?: number;
      active?: boolean;
    },
    ts = Date.now()
  ): void {
    if (mapId == null) return;
    const seg = this.getOrStartSegment(mapId, channel, maps, ts);
    if (delta.active !== false) this.touchSegmentActivity(seg, ts);
    if (delta.exp) seg.exp += delta.exp;
    if (delta.kills && delta.kills > 0) {
      seg.kills += delta.kills;
      const mKey = delta.mobId ?? 0;
      const prev = seg.killsByMob[mKey] || { count: 0, exp: 0 };
      seg.killsByMob[mKey] = { count: prev.count + delta.kills, exp: prev.exp + Math.max(0, delta.exp || 0) };
    }
    if (delta.mesos) seg.mesos += delta.mesos;
    if (delta.dropsValue) seg.dropsValue += delta.dropsValue;
    if (delta.supplyCost) seg.supplyCost += delta.supplyCost;
    if (delta.drops) seg.drops += delta.drops;
    if (delta.damageTaken) seg.damageTaken += delta.damageTaken;
    this.save();
  }

  /** Forces a clean sprint cut on the live timeline without wiping character/session context. */
  public splitNow(mapId: number | null, channel: number | null, maps: Record<number, MapRecord>, ts = Date.now()): void {
    if (mapId == null) return;
    this.createSegment(mapId, channel, Boolean(maps[mapId]?.isTown), ts, true);
    this.save();
  }

  /** Cleanly closes & persists the currently active segment on game disconnect so the next login starts fresh. */
  public closeActiveSegment(ts = Date.now()): boolean {
    const cur = this.segments[this.segments.length - 1];
    if (!cur || cur.closed) return false;
    cur.lastActiveTs = null;
    cur.endTs = Math.max(cur.endTs, ts);
    cur.closed = true;
    this.save();
    return true;
  }

  /** Merges a block with the next non-idle block on the timeline. */
  public mergeBlockWithNext(blockId: string, now = Date.now()): boolean {
    const computed = this.compute(now);
    const idx = computed.blocks.findIndex((b) => b.id === blockId);
    if (idx < 0) return false;
    const cur = computed.blocks[idx];
    let nextIdx = idx + 1;
    while (nextIdx < computed.blocks.length && computed.blocks[nextIdx].kind === "idle") nextIdx++;
    if (nextIdx >= computed.blocks.length) return false;
    const next = computed.blocks[nextIdx];
    const lastSegOfCur = cur.segmentIds[cur.segmentIds.length - 1];
    const firstSegOfNext = next.segmentIds[0];
    if (!lastSegOfCur || !firstSegOfNext) return false;
    const exists = this.edits.mergedPairs.some(([a, b]) => a === lastSegOfCur && b === firstSegOfNext);
    if (!exists) this.edits.mergedPairs.push([lastSegOfCur, firstSegOfNext]);
    this.save();
    return true;
  }

  /** Splits a multi-segment block back apart, or halves a single segment cleanly for user timeline correction. */
  public splitBlock(blockId: string, now = Date.now()): boolean {
    const computed = this.compute(now);
    const blk = computed.blocks.find((b) => b.id === blockId);
    if (!blk || blk.segmentIds.length === 0) return false;

    if (blk.segmentIds.length > 1) {
      const segSet = new Set(blk.segmentIds);
      this.edits.mergedPairs = this.edits.mergedPairs.filter(([a, b]) => !(segSet.has(a) && segSet.has(b)));
      const midSegId = blk.segmentIds[Math.floor(blk.segmentIds.length / 2)];
      const seg = this.segments.find((s) => s.id === midSegId);
      if (seg) seg.forcedSplit = true;
      this.save();
      return true;
    }

    const idx = this.segments.findIndex((s) => s.id === blk.segmentIds[0]);
    if (idx < 0) return false;
    const orig = this.segments[idx];
    if (orig.endTs - orig.startTs < 2000) return false;
    const midTs = Math.round((orig.startTs + orig.endTs) / 2);
    const firstHalf: TimelineSegment = {
      ...orig,
      id: `${orig.id}_a`,
      endTs: midTs,
      activeMs: Math.round(orig.activeMs / 2),
      exp: Math.round(orig.exp / 2),
      kills: Math.round(orig.kills / 2),
      mesos: Math.round(orig.mesos / 2),
      dropsValue: Math.round(orig.dropsValue / 2),
      supplyCost: Math.round(orig.supplyCost / 2),
      drops: Math.round(orig.drops / 2),
      damageTaken: Math.round(orig.damageTaken / 2),
      expSamples: orig.expSamples.filter((p) => p.ts <= midTs),
    };
    const secondHalf: TimelineSegment = {
      ...orig,
      id: `${orig.id}_b`,
      startTs: midTs,
      activeMs: Math.max(0, orig.activeMs - firstHalf.activeMs),
      exp: Math.max(0, orig.exp - firstHalf.exp),
      kills: Math.max(0, orig.kills - firstHalf.kills),
      mesos: Math.max(0, orig.mesos - firstHalf.mesos),
      dropsValue: Math.max(0, orig.dropsValue - firstHalf.dropsValue),
      supplyCost: Math.max(0, orig.supplyCost - firstHalf.supplyCost),
      drops: Math.max(0, orig.drops - firstHalf.drops),
      damageTaken: Math.max(0, orig.damageTaken - firstHalf.damageTaken),
      expSamples: orig.expSamples.filter((p) => p.ts > midTs),
      forcedSplit: true,
    };
    this.segments.splice(idx, 1, firstHalf, secondHalf);
    this.save();
    return true;
  }

  public toggleExcludeBlock(blockId: string, now = Date.now()): boolean {
    const computed = this.compute(now);
    const blk = computed.blocks.find((b) => b.id === blockId);
    if (!blk || blk.segmentIds.length === 0) return false;
    const set = new Set(this.edits.excludedIds);
    const allExcluded = blk.segmentIds.every((id) => set.has(id));
    for (const id of blk.segmentIds) {
      if (allExcluded) set.delete(id);
      else set.add(id);
    }
    this.edits.excludedIds = [...set];
    this.save();
    return true;
  }

  public resetEdits(): void {
    this.edits = { mergedPairs: [], excludedIds: [], splitMarkers: [] };
    for (const s of this.segments) delete s.forcedSplit;
    this.save();
  }

  public clearHistory(): void {
    this.segments = [];
    this.edits = { mergedPairs: [], excludedIds: [], splitMarkers: [] };
    this.archivedDays = {};
    this.save();
  }

  public compute(now = Date.now()): ComputedTimeline {
    return computeTimeline(this.segments, this.rules, this.edits, now);
  }

  public getPaceProfile(now = Date.now()): PaceCalibrationProfile {
    const { sprints } = this.compute(now);
    const valid = sprints.filter((s) => s.activeMs >= 30_000);
    if (valid.length === 0) {
      return { hasData: false, xph: 0, kpm: 0, netMph: 0, grossMph: 0, dmgPerMin: 0, sprintsCount: sprints.length };
    }
    const median = (arr: number[]): number => {
      const sorted = [...arr].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    return {
      hasData: true,
      xph: Math.round(median(valid.map((s) => s.xph))),
      kpm: Number(median(valid.map((s) => s.kpm)).toFixed(1)),
      netMph: Math.round(median(valid.map((s) => (s.netMesos * 3600) / Math.max(1, s.activeMs / 1000)))),
      grossMph: Math.round(median(valid.map((s) => ((s.mesos + s.dropsValue) * 3600) / Math.max(1, s.activeMs / 1000)))),
      dmgPerMin: Math.round(median(valid.map((s) => (s.damageTaken * 60) / Math.max(1, s.activeMs / 1000)))),
      sprintsCount: sprints.length,
    };
  }
}
