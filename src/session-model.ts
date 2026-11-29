import {
  AUTO_PAUSE_IDLE_MS,
  CLASSIC_EXP_TABLE,
  MAX_CLASSIC_LEVEL,
  ROLLING_WINDOW_MS,
  classifyItemDrop,
  normalizeJobForLevel,
  resolveConsumableUnitCost,
} from "./constants.js";
import type {
  CatalogData,
  CharBuildSnapshot,
  FeedItemDescriptor,
  InitPayload,
  ItemRecord,
  LevelProgress,
  MapSplit,
  MeasuredRates,
  SessionState,
  StorageLike,
  TelemetryEvent,
} from "./types.js";

export const SESSION_CONFIG = Object.freeze({
  maxSplits: 50,
  killCorrelationMs: 500,
  minRollingSpanMs: 15_000,
  msPerHour: 3_600_000,
  defaultWgPort: 51820,
  maxClassicTotalExp: 15_000_000_000,
  maxSingleExpGain: 50_000_000,
});

export function loadJson<T>(storage: StorageLike | null, key: string, fallback: T): T {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveJson(storage: StorageLike | null, key: string, value: unknown): void {
  if (!storage) return;
  try {
    if (value == null) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function createSessionState(
  savedLevel: number | string | null,
  savedJob: number | string | null,
  savedSplits: MapSplit[],
  defaultWgPort: number = SESSION_CONFIG.defaultWgPort
): SessionState {
  const parsedLevel = savedLevel != null && savedLevel !== "" ? Number(savedLevel) : NaN;
  const level =
    Number.isFinite(parsedLevel) && parsedLevel >= 1 && parsedLevel <= MAX_CLASSIC_LEVEL
      ? Math.floor(parsedLevel)
      : null;
  const parsedJob = savedJob != null && savedJob !== "" ? Number(savedJob) : NaN;
  const job =
    level !== null && Number.isFinite(parsedJob) && parsedJob >= 0
      ? normalizeJobForLevel(parsedJob, level)
      : null;
  return {
    startTs: null,
    activeMs: 0,
    lastActiveTs: null,
    sessionExp: 0,
    lastExp: 0,
    totalExp: 0,
    level,
    job,
    kills: 0,
    killsByMob: {},
    lastMobId: null,
    mesos: 0,
    npcLootValue: 0,
    fmLootValue: 0,
    consumablesUsed: 0,
    consumedByItem: {},
    lastUsedItemId: null,
    customItemCosts: {},
    drops: 0,
    dropsByItem: {},
    equipsLooted: 0,
    scrollsLooted: 0,
    oresLooted: 0,
    valuableDropsLooted: 0,
    maxSingleDropValue: 0,
    levelsGained: 0,
    deaths: 0,
    lastItemId: null,
    hp: null,
    mp: null,
    maxHp: null,
    maxMp: null,
    damageTaken: 0,
    damageDealt: 0,
    mapId: null,
    ch: null,
    events: 0,
    rawChunksReceived: 0,
    observedWgPort: defaultWgPort,
    expWindow: [],
    mapSplits: Array.isArray(savedSplits) ? savedSplits : [],
    currentSplit: null,
    charBuild: null,
  };
}

export interface SessionModelOptions {
  storage?: StorageLike | null;
  keys?: { level: string; job: string; splits: string; liveSession?: string; itemCosts?: string };
  defaultWgPort?: number;
}

interface PersistedLiveSnapshot {
  savedAt: number;
  startTs: number | null;
  activeMs: number;
  lastActiveTs: number | null;
  sessionExp: number;
  lastExp: number;
  totalExp: number;
  level: number | null;
  job: number | null;
  kills: number;
  killsByMob: Record<number, { count: number; exp: number }>;
  lastMobId: number | null;
  mesos: number;
  npcLootValue: number;
  fmLootValue?: number;
  consumablesUsed?: number;
  consumedByItem?: Record<number, number>;
  lastUsedItemId?: number | null;
  drops: number;
  dropsByItem: Record<number, number>;
  equipsLooted?: number;
  scrollsLooted?: number;
  oresLooted?: number;
  valuableDropsLooted?: number;
  maxSingleDropValue?: number;
  levelsGained?: number;
  deaths?: number;
  lastItemId: number | null;
  hp: number | null;
  mp: number | null;
  maxHp: number | null;
  maxMp: number | null;
  baseMaxHp?: number | null;
  baseMaxMp?: number | null;
  observedMaxHp?: number | null;
  observedMaxMp?: number | null;
  damageTaken: number;
  damageDealt: number;
  mapId: number | null;
  ch: number | null;
  events: number;
  currentSplitStartedTs: number | null;
  charBuild?: CharBuildSnapshot | null;
}

export interface TimelineEventDelta {
  mapId: number | null;
  channel: number | null;
  mapChanged?: boolean;
  exp?: number;
  kills?: number;
  mobId?: number | null;
  mesos?: number;
  dropsValue?: number;
  supplyCost?: number;
  drops?: number;
  damageTaken?: number;
  active?: boolean;
  ts: number;
}

export interface NetBalanceBreakdown {
  net: number;
  mesos: number;
  dropsValue: number;
  supplyCost: number;
  hasFmPricing: boolean;
}

export interface ApplyEventResult {
  feed: FeedItemDescriptor[];
  mpDeltaText: string | null;
  splitUpdated: boolean;
  levelChanged: boolean;
  jobChanged: boolean;
  buildUpdated: boolean;
  storageTransfer: { action: "deposit" | "withdraw"; itemId: number; qty: number; ts: number } | null;
  timelineDelta: TimelineEventDelta | null;
}

/**
 * Owns live grinding telemetry state, map split tracking, and rate calculations.
 * Pure Model — zero DOM dependencies so it can be unit-tested in Node.
 */
export class SessionModel {
  public readonly state: SessionState;
  private readonly storage: StorageLike | null;
  private readonly keys: { level: string; job: string; splits: string; liveSession: string; itemCosts: string };
  private readonly defaultWgPort: number;
  private pendingKillMobId: number | null = null;
  private pendingKillTs: number | null = null;
  private baseMaxHp: number | null = null;
  private baseMaxMp: number | null = null;
  private observedMaxHp: number | null = null;
  private observedMaxMp: number | null = null;

  constructor(opts: SessionModelOptions = {}) {
    this.storage = opts.storage ?? null;
    this.keys = {
      level: opts.keys?.level ?? "ms_char_level",
      job: opts.keys?.job ?? "ms_char_job",
      splits: opts.keys?.splits ?? "ms_map_splits",
      liveSession: opts.keys?.liveSession ?? "ms_live_session_v1",
      itemCosts: opts.keys?.itemCosts ?? "ms_custom_item_costs_v1",
    };
    this.defaultWgPort = opts.defaultWgPort ?? SESSION_CONFIG.defaultWgPort;
    const savedSplits = loadJson<MapSplit[]>(this.storage, this.keys.splits, []);
    const splits = Array.isArray(savedSplits) ? savedSplits : [];
    this.state = createSessionState(null, null, splits, this.defaultWgPort);
    const savedCosts = loadJson<Record<number, number>>(this.storage, this.keys.itemCosts, {});
    this.state.customItemCosts = savedCosts && typeof savedCosts === "object" ? savedCosts : {};
    this.restoreLiveSnapshot();
  }

  private restoreLiveSnapshot(): void {
    const snap = loadJson<PersistedLiveSnapshot | null>(this.storage, this.keys.liveSession, null);
    if (!snap || typeof snap !== "object") return;
    if (typeof snap.level === "number" && snap.level >= 1 && snap.level <= MAX_CLASSIC_LEVEL) {
      this.state.level = Math.floor(snap.level);
      if (typeof snap.job === "number" && snap.job >= 0) {
        this.state.job = normalizeJobForLevel(snap.job, this.state.level);
      }
    }
    this.state.startTs = snap.startTs ?? null;
    this.state.activeMs = Number(snap.activeMs) || 0;
    this.state.lastActiveTs = snap.lastActiveTs ?? null;
    this.state.sessionExp = Number(snap.sessionExp) || 0;
    this.state.lastExp = Number(snap.lastExp) || 0;
    this.state.totalExp = Number(snap.totalExp) || 0;
    this.state.kills = Number(snap.kills) || 0;
    this.state.killsByMob = snap.killsByMob && typeof snap.killsByMob === "object" ? snap.killsByMob : {};
    this.state.lastMobId = snap.lastMobId ?? null;
    this.state.mesos = Number(snap.mesos) || 0;
    this.state.npcLootValue = Number(snap.npcLootValue) || 0;
    this.state.fmLootValue = Number(snap.fmLootValue) || 0;
    this.state.consumablesUsed = Number(snap.consumablesUsed) || 0;
    this.state.consumedByItem =
      snap.consumedByItem && typeof snap.consumedByItem === "object" ? snap.consumedByItem : {};
    this.state.lastUsedItemId = snap.lastUsedItemId ?? null;
    this.state.drops = Number(snap.drops) || 0;
    this.state.dropsByItem = snap.dropsByItem && typeof snap.dropsByItem === "object" ? snap.dropsByItem : {};
    this.state.equipsLooted = Number(snap.equipsLooted) || 0;
    this.state.scrollsLooted = Number(snap.scrollsLooted) || 0;
    this.state.oresLooted = Number(snap.oresLooted) || 0;
    this.state.valuableDropsLooted = Number(snap.valuableDropsLooted) || 0;
    this.state.maxSingleDropValue = Number(snap.maxSingleDropValue) || 0;
    this.state.levelsGained = Number(snap.levelsGained) || 0;
    this.state.deaths = Number(snap.deaths) || 0;
    this.state.lastItemId = snap.lastItemId ?? null;
    this.state.hp = snap.hp ?? null;
    this.state.mp = snap.mp ?? null;
    this.state.maxHp = snap.maxHp ?? null;
    this.state.maxMp = snap.maxMp ?? null;
    this.baseMaxHp = snap.baseMaxHp ?? snap.maxHp ?? null;
    this.baseMaxMp = snap.baseMaxMp ?? snap.maxMp ?? null;
    this.observedMaxHp = snap.observedMaxHp ?? null;
    this.observedMaxMp = snap.observedMaxMp ?? null;
    if (snap.charBuild && typeof snap.charBuild === "object") {
      this.state.charBuild = snap.charBuild;
    }
    this.syncEffectiveVitalsMax();
    this.state.damageTaken = Number(snap.damageTaken) || 0;
    this.state.damageDealt = Number(snap.damageDealt) || 0;
    this.state.mapId = snap.mapId ?? null;
    this.state.ch = snap.ch ?? null;
    this.state.events = Number(snap.events) || 0;
    if (snap.currentSplitStartedTs != null) {
      this.state.currentSplit =
        this.state.mapSplits.find((s) => s.started_ts === snap.currentSplitStartedTs) ?? null;
    }
  }

  public saveLiveSnapshot(): void {
    const snap: PersistedLiveSnapshot = {
      savedAt: Date.now(),
      startTs: this.state.startTs,
      activeMs: this.state.activeMs,
      lastActiveTs: this.state.lastActiveTs,
      sessionExp: this.state.sessionExp,
      lastExp: this.state.lastExp,
      totalExp: this.state.totalExp,
      level: this.state.level,
      job: this.state.job,
      kills: this.state.kills,
      killsByMob: this.state.killsByMob,
      lastMobId: this.state.lastMobId,
      mesos: this.state.mesos,
      npcLootValue: this.state.npcLootValue,
      fmLootValue: this.state.fmLootValue || 0,
      consumablesUsed: this.state.consumablesUsed,
      consumedByItem: this.state.consumedByItem,
      lastUsedItemId: this.state.lastUsedItemId,
      drops: this.state.drops,
      dropsByItem: this.state.dropsByItem,
      equipsLooted: this.state.equipsLooted || 0,
      scrollsLooted: this.state.scrollsLooted || 0,
      oresLooted: this.state.oresLooted || 0,
      valuableDropsLooted: this.state.valuableDropsLooted || 0,
      maxSingleDropValue: this.state.maxSingleDropValue || 0,
      levelsGained: this.state.levelsGained || 0,
      deaths: this.state.deaths || 0,
      lastItemId: this.state.lastItemId,
      hp: this.state.hp,
      mp: this.state.mp,
      maxHp: this.state.maxHp,
      maxMp: this.state.maxMp,
      baseMaxHp: this.baseMaxHp,
      baseMaxMp: this.baseMaxMp,
      observedMaxHp: this.observedMaxHp,
      observedMaxMp: this.observedMaxMp,
      damageTaken: this.state.damageTaken,
      damageDealt: this.state.damageDealt,
      mapId: this.state.mapId,
      ch: this.state.ch,
      events: this.state.events,
      currentSplitStartedTs: this.state.currentSplit?.started_ts ?? null,
      charBuild: this.state.charBuild,
    };
    saveJson(this.storage, this.keys.liveSession, snap);
  }

  public saveSplits(): void {
    saveJson(this.storage, this.keys.splits, this.state.mapSplits.slice(0, SESSION_CONFIG.maxSplits));
  }

  /**
   * Computes deterministic Effective Max HP/MP from base MaxHP/MaxMP + equipped gear + OSMS passive
   * Max HP/MP Increase skills (1000001 / 2000001), while preserving a high-water mark when active
   * buffs (e.g. Hyper Body) raise HP above unbuffed max — so Max HP never drops or creeps on damage ticks.
   */
  private updateBaseVitalsMax(rawMaxHp?: number | null, rawMaxMp?: number | null): void {
    if (typeof rawMaxHp === "number" && rawMaxHp >= 1 && rawMaxHp <= 30_000) {
      if (this.baseMaxHp !== null && rawMaxHp !== this.baseMaxHp) {
        this.observedMaxHp = null;
      }
      this.baseMaxHp = rawMaxHp;
    }
    if (typeof rawMaxMp === "number" && rawMaxMp >= 1 && rawMaxMp <= 30_000) {
      if (this.baseMaxMp !== null && rawMaxMp !== this.baseMaxMp) {
        this.observedMaxMp = null;
      }
      this.baseMaxMp = rawMaxMp;
    }
  }

  private syncEffectiveVitalsMax(): void {
    const build = this.state.charBuild;
    let gearHp = 0;
    let gearMp = 0;
    let hpPct = 0;
    let mpPct = 0;
    if (build) {
      for (const eq of build.equips || []) {
        gearHp += Number(eq.max_hp) || 0;
        gearMp += Number(eq.max_mp) || 0;
      }
      const hpIncLv = Number(build.skills?.[1000001]) || 0;
      if (hpIncLv > 0) hpPct = hpIncLv >= 15 ? 25 : 9 + hpIncLv;
      const mpIncLv = Number(build.skills?.[2000001]) || 0;
      if (mpIncLv > 0) mpPct = mpIncLv >= 15 ? 25 : 9 + mpIncLv;
    }

    if (this.state.hp !== null && this.state.hp > 0 && this.state.hp <= 30_000) {
      if (this.observedMaxHp === null || this.state.hp > this.observedMaxHp) {
        this.observedMaxHp = this.state.hp;
      }
    }
    if (this.state.mp !== null && this.state.mp > 0 && this.state.mp <= 30_000) {
      if (this.observedMaxMp === null || this.state.mp > this.observedMaxMp) {
        this.observedMaxMp = this.state.mp;
      }
    }

    if (this.baseMaxHp !== null) {
      const calcMaxHp = Math.floor((this.baseMaxHp + gearHp) * (1 + hpPct / 100));
      this.state.maxHp = Math.max(calcMaxHp, this.observedMaxHp ?? 0);
    } else if (this.observedMaxHp !== null) {
      this.state.maxHp = Math.max(this.state.maxHp ?? 0, this.observedMaxHp);
    }

    if (this.baseMaxMp !== null) {
      const calcMaxMp = Math.floor((this.baseMaxMp + gearMp) * (1 + mpPct / 100));
      this.state.maxMp = Math.max(calcMaxMp, this.observedMaxMp ?? 0);
    } else if (this.observedMaxMp !== null) {
      this.state.maxMp = Math.max(this.state.maxMp ?? 0, this.observedMaxMp);
    }
  }

  public getSupplyCost(marketPrices: Readonly<Record<number, { usual: number }>> = {}): number {
    let total = 0;
    for (const [idStr, qty] of Object.entries(this.state.consumedByItem)) {
      const q = Number(qty) || 0;
      if (q <= 0) continue;
      total += resolveConsumableUnitCost(Number(idStr), this.state.customItemCosts, marketPrices) * q;
    }
    return total;
  }

  public getDropsValue(
    marketPrices: Readonly<Record<number, { usual: number }>> = {},
    catalogItems?: Readonly<Record<number, Pick<ItemRecord, "price">>>
  ): { value: number; hasFmPricing: boolean } {
    const entries = Object.entries(this.state.dropsByItem || {});
    if (entries.length === 0) {
      return { value: this.state.npcLootValue || 0, hasFmPricing: false };
    }
    let total = 0;
    let hasFmPricing = false;
    let usedCatalog = false;
    for (const [idStr, qtyRaw] of entries) {
      const qty = Number(qtyRaw) || 0;
      if (qty <= 0) continue;
      const id = Number(idStr);
      const fmUnit = marketPrices[id]?.usual;
      if (typeof fmUnit === "number" && Number.isFinite(fmUnit) && fmUnit > 0) {
        total += Math.round(fmUnit) * qty;
        hasFmPricing = true;
      } else if (catalogItems) {
        usedCatalog = true;
        const npcUnit = catalogItems[id]?.price ?? 0;
        if (npcUnit > 0) total += Math.round(npcUnit) * qty;
      }
    }
    if (!hasFmPricing && !usedCatalog) {
      return { value: this.state.npcLootValue || 0, hasFmPricing: false };
    }
    if (hasFmPricing && !catalogItems) {
      return { value: Math.max(total, this.state.npcLootValue || 0), hasFmPricing: true };
    }
    return { value: total, hasFmPricing };
  }

  public getNetBalanceBreakdown(
    marketPrices: Readonly<Record<number, { usual: number }>> = {},
    catalogItems?: Readonly<Record<number, Pick<ItemRecord, "price">>>
  ): NetBalanceBreakdown {
    const mesos = this.state.mesos || 0;
    const drops = this.getDropsValue(marketPrices, catalogItems);
    const supplyCost = this.getSupplyCost(marketPrices);
    return {
      net: mesos + drops.value - supplyCost,
      mesos,
      dropsValue: drops.value,
      supplyCost,
      hasFmPricing: drops.hasFmPricing,
    };
  }

  public getNetProfit(
    marketPrices: Readonly<Record<number, { usual: number }>> = {},
    catalogItems?: Readonly<Record<number, Pick<ItemRecord, "price">>>
  ): number {
    return this.getNetBalanceBreakdown(marketPrices, catalogItems).net;
  }

  public setCustomItemCost(
    itemId: number,
    unitCost: number | null,
    marketPrices: Readonly<Record<number, { usual: number }>> = {}
  ): void {
    if (unitCost === null || !Number.isFinite(unitCost) || unitCost < 0) {
      delete this.state.customItemCosts[itemId];
    } else {
      this.state.customItemCosts[itemId] = Math.round(unitCost);
    }
    saveJson(this.storage, this.keys.itemCosts, this.state.customItemCosts);
    if (this.state.currentSplit?.consumedByItem) {
      let splitCost = 0;
      for (const [idStr, qty] of Object.entries(this.state.currentSplit.consumedByItem)) {
        splitCost += resolveConsumableUnitCost(Number(idStr), this.state.customItemCosts, marketPrices) * (Number(qty) || 0);
      }
      this.state.currentSplit.supply_cost = splitCost;
      this.saveSplits();
    }
  }

  public setCharacterProgression(
    level: number | null | undefined,
    job: number | null | undefined
  ): { levelChanged: boolean; jobChanged: boolean } {
    const prevLevel = this.state.level;
    const prevJob = this.state.job;
    if (typeof level === "number" && level >= 1 && level <= MAX_CLASSIC_LEVEL) {
      this.state.level = Math.floor(level);
    }
    if (this.state.level !== null) {
      const rawJob = typeof job === "number" ? job : this.state.job;
      if (rawJob !== null) {
        this.state.job = normalizeJobForLevel(rawJob, this.state.level);
      }
    }
    return {
      levelChanged: this.state.level !== prevLevel,
      jobChanged: this.state.job !== prevJob,
    };
  }

  public clearPendingKill(): void {
    this.pendingKillMobId = null;
    this.pendingKillTs = null;
  }

  public stagePendingKill(mobId: number, now = Date.now()): void {
    this.pendingKillMobId = mobId;
    this.pendingKillTs = now;
  }

  public consumePendingKill(now: number): number | null {
    if (
      this.pendingKillMobId !== null &&
      this.pendingKillTs !== null &&
      now - this.pendingKillTs <= SESSION_CONFIG.killCorrelationMs
    ) {
      const id = this.pendingKillMobId;
      this.clearPendingKill();
      return id;
    }
    this.clearPendingKill();
    return null;
  }

  public recordActiveTime(ts = Date.now()): void {
    if (!this.state.startTs) this.state.startTs = ts;
    if (this.state.lastActiveTs !== null) {
      const delta = ts - this.state.lastActiveTs;
      if (delta > 0 && delta <= AUTO_PAUSE_IDLE_MS) {
        this.state.activeMs += delta;
        if (this.state.currentSplit) this.state.currentSplit.active_ms += delta;
      }
    }
    this.state.lastActiveTs = ts;
  }

  public ensureCurrentSplit(
    mapId: number | null | undefined,
    channel: number | null | undefined,
    ts = Date.now()
  ): MapSplit | null {
    if (mapId == null) return null;
    if (this.state.currentSplit && this.state.currentSplit.map_id === mapId) {
      if (channel != null) this.state.currentSplit.channel = channel;
      return this.state.currentSplit;
    }
    const split: MapSplit = {
      map_id: mapId,
      channel: channel ?? this.state.ch ?? null,
      started_ts: ts,
      active_ms: 0,
      exp_gained: 0,
      kills: 0,
      mesos_gained: 0,
      drops: 0,
    };
    this.state.currentSplit = split;
    this.state.mapSplits.unshift(split);
    if (this.state.mapSplits.length > SESSION_CONFIG.maxSplits) {
      this.state.mapSplits.length = SESSION_CONFIG.maxSplits;
    }
    this.saveSplits();
    return split;
  }

  public clearSplits(): void {
    this.state.mapSplits = [];
    this.state.currentSplit = null;
    this.saveSplits();
  }

  public computeRolling5mXph(now = Date.now()): number {
    const cutoff = now - ROLLING_WINDOW_MS;
    while (this.state.expWindow.length > 0 && this.state.expWindow[0].ts < cutoff) {
      this.state.expWindow.shift();
    }
    if (this.state.expWindow.length === 0) return 0;
    let sum = 0;
    for (const item of this.state.expWindow) sum += item.gain;
    const spanMs = Math.max(
      SESSION_CONFIG.minRollingSpanMs,
      Math.min(ROLLING_WINDOW_MS, now - this.state.expWindow[0].ts)
    );
    return Math.round((sum * SESSION_CONFIG.msPerHour) / spanMs);
  }

  public computeLevelProgress(rateForEta: number): LevelProgress {
    if (this.state.level === null) {
      return { pct: 0, pctLabel: "N/A", etaLabel: "ETA —", expDetail: "Waiting for character data..." };
    }
    const reqExp = CLASSIC_EXP_TABLE[this.state.level] || 0;
    if (this.state.level >= MAX_CLASSIC_LEVEL || reqExp <= 0) {
      return { pct: 100, pctLabel: "MAX", etaLabel: "Lv. Cap", expDetail: "Max Level" };
    }
    let pct = 0;
    let expDetail = `— / ${reqExp.toLocaleString()} EXP`;
    if (this.state.totalExp > 0) {
      const cur = Math.min(reqExp, this.state.totalExp);
      const rem = Math.max(0, reqExp - cur);
      pct = Math.min(99.99, Math.max(0, (cur / reqExp) * 100));
      expDetail = `${cur.toLocaleString()} / ${reqExp.toLocaleString()} (${rem.toLocaleString()} to Lv.${this.state.level + 1})`;
    } else if (this.state.sessionExp > 0) {
      const cur = this.state.sessionExp % reqExp;
      const rem = Math.max(0, reqExp - cur);
      pct = Math.min(99.99, Math.max(0, (cur / reqExp) * 100));
      expDetail = `~${rem.toLocaleString()} to Lv.${this.state.level + 1}`;
    }
    if (rateForEta <= 0) {
      return { pct, pctLabel: `${pct.toFixed(2)}%`, etaLabel: "ETA —", expDetail };
    }
    const curInLevel =
      this.state.totalExp > 0 ? Math.min(reqExp, this.state.totalExp) : this.state.sessionExp % reqExp;
    const minsLeft = (Math.max(0, reqExp - curInLevel) / rateForEta) * 60;
    const etaLabel =
      minsLeft < 1
        ? "ETA < 1m"
        : minsLeft < 60
        ? `ETA ${Math.ceil(minsLeft)}m`
        : `ETA ${Math.floor(minsLeft / 60)}h ${Math.round(minsLeft % 60)}m`;
    return { pct, pctLabel: `${pct.toFixed(2)}%`, etaLabel, expDetail };
  }

  public computeMeasuredRates(now = Date.now()): MeasuredRates {
    const isGrinding = this.state.lastActiveTs !== null && now - this.state.lastActiveTs <= AUTO_PAUSE_IDLE_MS;
    const pendingDelta = isGrinding && this.state.lastActiveTs ? Math.max(0, now - this.state.lastActiveTs) : 0;
    const effectiveActiveMs = this.state.activeMs + pendingDelta;
    if (!this.state.startTs || effectiveActiveMs < SESSION_CONFIG.minRollingSpanMs) return {};
    const activeSec = Math.max(effectiveActiveMs / 1000, 1);
    const rolling5m = this.computeRolling5mXph(now);
    const xph = rolling5m > 0 ? rolling5m : Math.max(0, Math.floor((this.state.sessionExp * 3600) / activeSec));
    return {
      xph,
      kpm: (this.state.kills * 60) / activeSec,
      mph: ((this.state.mesos + this.state.npcLootValue) * 3600) / activeSec,
      dpm: (this.state.drops * 60) / activeSec,
    };
  }

  public softReset(now = Date.now()): void {
    this.clearPendingKill();
    this.state.startTs = null;
    this.state.activeMs = 0;
    this.state.lastActiveTs = null;
    this.state.sessionExp = 0;
    this.state.lastExp = 0;
    this.state.kills = 0;
    this.state.killsByMob = {};
    this.state.lastMobId = null;
    this.state.mesos = 0;
    this.state.npcLootValue = 0;
    this.state.fmLootValue = 0;
    this.state.consumablesUsed = 0;
    this.state.consumedByItem = {};
    this.state.lastUsedItemId = null;
    this.state.drops = 0;
    this.state.dropsByItem = {};
    this.state.equipsLooted = 0;
    this.state.scrollsLooted = 0;
    this.state.oresLooted = 0;
    this.state.valuableDropsLooted = 0;
    this.state.maxSingleDropValue = 0;
    this.state.levelsGained = 0;
    this.state.deaths = 0;
    this.state.lastItemId = null;
    this.state.damageTaken = 0;
    this.state.damageDealt = 0;
    this.state.events = 0;
    this.state.expWindow = [];
    this.state.currentSplit = null;
    if (this.state.mapId !== null) {
      this.ensureCurrentSplit(this.state.mapId, this.state.ch, now);
    }
    this.saveLiveSnapshot();
  }

  public hardReset(): void {
    this.clearPendingKill();
    this.baseMaxHp = null;
    this.baseMaxMp = null;
    this.observedMaxHp = null;
    this.observedMaxMp = null;
    const preservedCosts = { ...this.state.customItemCosts };
    Object.assign(
      this.state,
      createSessionState(null, null, this.state.mapSplits, this.defaultWgPort)
    );
    this.state.customItemCosts = preservedCosts;
    saveJson(this.storage, this.keys.liveSession, null);
  }

  public applyInit(
    d: InitPayload,
    now = Date.now()
  ): { levelChanged: boolean; jobChanged: boolean; splitsMerged: boolean } {
    if (d.hp != null) this.state.hp = d.hp;
    if (d.mp != null) this.state.mp = d.mp;
    this.updateBaseVitalsMax(d.max_hp, d.max_mp);
    this.syncEffectiveVitalsMax();
    if (d.map_id != null) this.state.mapId = d.map_id;
    if (d.channel != null) this.state.ch = d.channel;
    if (d.total_exp) this.state.totalExp = d.total_exp;
    const prog = this.setCharacterProgression(d.level, d.job);

    if (typeof d.session_exp === "number" && d.session_exp > this.state.sessionExp) {
      this.state.sessionExp = d.session_exp;
      if (!this.state.startTs) this.state.startTs = d.session_start_ts || now;
    }
    if (typeof d.active_ms === "number" && d.active_ms > this.state.activeMs) this.state.activeMs = d.active_ms;
    if (typeof d.kills === "number" && d.kills > this.state.kills) this.state.kills = d.kills;
    if (typeof d.mesos === "number" && d.mesos > this.state.mesos) this.state.mesos = d.mesos;
    if (typeof d.drops === "number" && d.drops > this.state.drops) this.state.drops = d.drops;

    let splitsMerged = false;
    if (Array.isArray(d.map_splits)) {
      for (const s of d.map_splits) {
        if (!this.state.mapSplits.some((loc) => loc.map_id === s.map_id && loc.started_ts === s.started_ts)) {
          this.state.mapSplits.push(s);
          splitsMerged = true;
        }
      }
      if (splitsMerged) this.saveSplits();
    }
    if (this.state.mapId !== null) this.ensureCurrentSplit(this.state.mapId, this.state.ch, now);
    this.saveLiveSnapshot();
    return { ...prog, splitsMerged };
  }

  public applyEvent(
    ev: TelemetryEvent,
    catalog: Pick<CatalogData, "maps" | "mobs" | "items">,
    marketPrices: Readonly<Record<number, { usual: number }>> = {}
  ): ApplyEventResult {
    const feed: FeedItemDescriptor[] = [];
    let mpDeltaText: string | null = null;
    let splitUpdated = false;
    let levelChanged = false;
    let jobChanged = false;
    let buildUpdated = false;
    let storageTransfer: ApplyEventResult["storageTransfer"] = null;
    let timelineDelta: TimelineEventDelta | null = null;

    if (!ev || !ev.type) {
      return { feed, mpDeltaText, splitUpdated, levelChanged, jobChanged, buildUpdated, storageTransfer, timelineDelta };
    }
    const evTs = ev.ts || Date.now();

    switch (ev.type) {
      case "mob_kill": {
        if (typeof ev.mob_id === "number") {
          this.stagePendingKill(ev.mob_id, evTs);
        }
        return { feed, mpDeltaText, splitUpdated, levelChanged, jobChanged, buildUpdated, storageTransfer, timelineDelta };
      }

      case "exp_gain": {
        const gain = Number(ev.gain) || 0;
        if (!Number.isSafeInteger(gain) || Math.abs(gain) > SESSION_CONFIG.maxSingleExpGain) {
          return { feed, mpDeltaText, splitUpdated, levelChanged, jobChanged, buildUpdated, storageTransfer, timelineDelta };
        }
        this.state.events++;
        this.recordActiveTime(evTs);
        const mobId = typeof ev.mob_id === "number" ? ev.mob_id : this.consumePendingKill(evTs);
        if (gain > 0 && mobId !== null) {
          const mob = catalog.mobs[mobId];
          this.state.lastMobId = mobId;
          if (mob && typeof mob.hp === "number" && mob.hp > 0) {
            const dmg =
              ev.self_kill === true || !mob.exp ? mob.hp : Math.round(mob.hp * Math.min(1, gain / mob.exp));
            this.state.damageDealt += Math.max(0, dmg);
          }
          feed.push({
            text: `Killed ${mob ? `${mob.name} (Lv.${mob.level ?? "?"})` : `Mob #${mobId}`}`,
            category: "kills",
          });
          this.clearPendingKill();
        }
        this.state.sessionExp += gain;
        this.state.lastExp = gain;
        if (
          typeof ev.total_exp === "number" &&
          Number.isSafeInteger(ev.total_exp) &&
          ev.total_exp >= 0 &&
          ev.total_exp <= SESSION_CONFIG.maxClassicTotalExp
        ) {
          this.state.totalExp = ev.total_exp;
        }
        if (gain > 0) {
          this.state.kills += 1;
          const mobKey = mobId ?? 0;
          const prev = this.state.killsByMob[mobKey] || { count: 0, exp: 0 };
          this.state.killsByMob[mobKey] = { count: prev.count + 1, exp: prev.exp + gain };
          this.state.expWindow.push({ ts: evTs, gain });
        }
        const mapIdForSplit = ev.map_id ?? this.state.mapId;
        const split = this.ensureCurrentSplit(mapIdForSplit, this.state.ch, evTs);
        if (split) {
          split.exp_gained += gain;
          if (gain > 0) {
            split.kills += 1;
            if (!split.killsByMob) split.killsByMob = {};
            const mobKey = mobId ?? 0;
            const sPrev = split.killsByMob[mobKey] || { count: 0, exp: 0 };
            split.killsByMob[mobKey] = { count: sPrev.count + 1, exp: sPrev.exp + gain };
          }
          splitUpdated = true;
        }
        timelineDelta = {
          mapId: mapIdForSplit,
          channel: this.state.ch,
          exp: gain,
          kills: gain > 0 ? 1 : 0,
          mobId,
          active: true,
          ts: evTs,
        };
        this.saveSplits();
        feed.push({
          text:
            ev.loss || gain < 0
              ? `EXP Loss: ${gain.toLocaleString()} EXP (Total: ${(ev.total_exp ?? 0).toLocaleString()})`
              : `+${gain.toLocaleString()} EXP (Total: ${(ev.total_exp ?? 0).toLocaleString()})`,
          category: "exp",
          major: Boolean(ev.loss || gain < 0),
        });
        break;
      }

      case "char_stats": {
        this.state.events++;
        const prevLevel = this.state.level;
        const prog = this.setCharacterProgression(ev.level, ev.job);
        levelChanged = prog.levelChanged;
        jobChanged = prog.jobChanged;
        if (prevLevel !== null && this.state.level !== null && this.state.level > prevLevel) {
          this.state.levelsGained = (this.state.levelsGained || 0) + (this.state.level - prevLevel);
        }
        this.updateBaseVitalsMax(ev.max_hp, ev.max_mp);
        this.syncEffectiveVitalsMax();
        if (typeof ev.total_exp === "number" && ev.total_exp >= 0) this.state.totalExp = ev.total_exp;
        break;
      }

      case "hp_mp": {
        this.state.events++;
        const prevHp = this.state.hp;
        if (ev.hp != null) this.state.hp = ev.hp;
        if (ev.mp != null) this.state.mp = ev.mp;
        if (ev.hp === 0 && (prevHp === null || prevHp > 0)) {
          this.state.deaths = (this.state.deaths || 0) + 1;
        }
        this.updateBaseVitalsMax(ev.max_hp, ev.max_mp);
        this.syncEffectiveVitalsMax();
        const isActiveCombat = Boolean(ev.damage_taken || (typeof ev.mp_delta === "number" && ev.mp_delta < 0));
        if (isActiveCombat) {
          this.recordActiveTime(evTs);
        }
        if (ev.damage_taken) {
          this.state.damageTaken += ev.damage_taken;
          feed.push({ text: `Took ${ev.damage_taken} dmg (HP ${ev.hp ?? "?"})`, category: "kills" });
        }
        if (isActiveCombat && this.state.mapId != null) {
          timelineDelta = {
            mapId: this.state.mapId,
            channel: this.state.ch,
            damageTaken: ev.damage_taken || 0,
            active: true,
            ts: evTs,
          };
        }
        if (ev.mp_delta) mpDeltaText = `${ev.mp_delta > 0 ? "+" : ""}${ev.mp_delta} MP`;
        break;
      }

      case "map_change": {
        this.state.events++;
        if (ev.map_id != null) this.state.mapId = ev.map_id;
        if (ev.channel != null) this.state.ch = ev.channel;
        this.ensureCurrentSplit(ev.map_id, ev.channel, evTs);
        splitUpdated = true;
        if (ev.map_id != null) {
          timelineDelta = {
            mapId: ev.map_id,
            channel: ev.channel ?? this.state.ch,
            mapChanged: true,
            active: false,
            ts: evTs,
          };
        }
        const m = ev.map_id != null ? catalog.maps[ev.map_id] : null;
        feed.push({
          text: `Entered ${m ? m.name : `Map #${ev.map_id ?? "?"}`} (Ch. ${ev.channel ?? "?"})`,
          category: "general",
        });
        break;
      }

      case "item_loot": {
        this.state.events++;
        this.recordActiveTime(evTs);
        const itemId = Number(ev.item_id) || 0;
        const qty = ev.qty || 1;
        this.state.drops += qty;
        this.state.dropsByItem[itemId] = (this.state.dropsByItem[itemId] || 0) + qty;
        this.state.lastItemId = itemId;
        const it = catalog.items[itemId];
        const npcUnit = it && typeof it.price === "number" && it.price > 0 ? it.price : 0;
        const fmUnit = marketPrices[itemId]?.usual && marketPrices[itemId].usual > 0 ? Math.round(marketPrices[itemId].usual) : 0;
        const effectiveUnit = fmUnit > 0 ? fmUnit : npcUnit;
        const npcPrice = npcUnit * qty;
        const effectiveTotal = effectiveUnit * qty;
        this.state.npcLootValue += npcPrice;
        if (fmUnit > 0) this.state.fmLootValue = (this.state.fmLootValue || 0) + fmUnit * qty;

        const cls = classifyItemDrop(itemId, effectiveUnit);
        if (cls.isEquip) this.state.equipsLooted = (this.state.equipsLooted || 0) + qty;
        if (cls.isScroll) this.state.scrollsLooted = (this.state.scrollsLooted || 0) + qty;
        if (cls.isOre) this.state.oresLooted = (this.state.oresLooted || 0) + qty;
        if (cls.isValuable) this.state.valuableDropsLooted = (this.state.valuableDropsLooted || 0) + qty;
        if (effectiveUnit > (this.state.maxSingleDropValue || 0)) {
          this.state.maxSingleDropValue = effectiveUnit;
        }

        const split = this.ensureCurrentSplit(this.state.mapId, this.state.ch, evTs);
        if (split) {
          split.drops += qty;
          split.mesos_gained += effectiveTotal;
          splitUpdated = true;
        }
        timelineDelta = {
          mapId: this.state.mapId,
          channel: this.state.ch,
          drops: qty,
          dropsValue: effectiveTotal,
          active: true,
          ts: evTs,
        };
        this.saveSplits();
        const priceNote =
          fmUnit > 0
            ? ` (+${(fmUnit * qty).toLocaleString()} FM)`
            : npcPrice > 0
            ? ` (+${npcPrice.toLocaleString()} NPC)`
            : "";
        feed.push({
          text: `Loot: ${it ? it.name : `Item #${itemId}`} x${qty}${priceNote}`,
          category: "drops",
        });
        break;
      }

      case "meso_loot": {
        this.state.events++;
        const amount = Number(ev.amount) || 0;
        this.recordActiveTime(evTs);
        this.state.mesos += amount;
        const split = this.ensureCurrentSplit(this.state.mapId, this.state.ch, evTs);
        if (split) {
          split.mesos_gained += amount;
          splitUpdated = true;
        }
        timelineDelta = {
          mapId: this.state.mapId,
          channel: this.state.ch,
          mesos: amount,
          active: true,
          ts: evTs,
        };
        this.saveSplits();
        feed.push({ text: `+${amount.toLocaleString()} mesos`, category: "mesos" });
        break;
      }

      case "item_used": {
        this.state.events++;
        const itemId = Number(ev.item_id) || 0;
        const qty = Math.max(1, Number(ev.qty) || 1);
        this.state.consumablesUsed += qty;
        this.state.consumedByItem[itemId] = (this.state.consumedByItem[itemId] || 0) + qty;
        this.state.lastUsedItemId = itemId;
        const unitCost = resolveConsumableUnitCost(itemId, this.state.customItemCosts, marketPrices);
        const totalCost = unitCost * qty;
        const split = this.ensureCurrentSplit(this.state.mapId, this.state.ch, evTs);
        if (split) {
          if (!split.consumedByItem) split.consumedByItem = {};
          split.consumedByItem[itemId] = (split.consumedByItem[itemId] || 0) + qty;
          split.supply_cost = (split.supply_cost || 0) + totalCost;
          splitUpdated = true;
        }
        timelineDelta = {
          mapId: this.state.mapId,
          channel: this.state.ch,
          supplyCost: totalCost,
          active: false,
          ts: evTs,
        };
        this.saveSplits();
        const it = catalog.items[itemId];
        feed.push({
          text: `Used ${it ? it.name : `Item #${itemId}`} ×${qty}${totalCost > 0 ? ` (-${totalCost.toLocaleString()} mesos)` : ""}`,
          category: "mesos",
        });
        break;
      }

      case "char_build": {
        this.state.events++;
        const prevLevel = this.state.level;
        const prog = this.setCharacterProgression(ev.level, ev.job);
        levelChanged = prog.levelChanged;
        jobChanged = prog.jobChanged;
        if (prevLevel !== null && this.state.level !== null && this.state.level > prevLevel) {
          this.state.levelsGained = (this.state.levelsGained || 0) + (this.state.level - prevLevel);
        }
        this.state.charBuild = {
          syncedAt: evTs,
          level: this.state.level ?? (typeof ev.level === "number" ? ev.level : null),
          job: this.state.job ?? (typeof ev.job === "number" ? ev.job : null),
          str: Math.max(0, Math.round(Number(ev.str) || 0)),
          dex: Math.max(0, Math.round(Number(ev.dex) || 0)),
          int: Math.max(0, Math.round(Number(ev.int) || 0)),
          luk: Math.max(0, Math.round(Number(ev.luk) || 0)),
          ap: Math.max(0, Math.round(Number(ev.ap) || 0)),
          sp: Math.max(0, Math.round(Number(ev.sp) || 0)),
          equips: Array.isArray(ev.equips) ? ev.equips.map((e) => ({ ...e })) : [],
          skills: ev.skills && typeof ev.skills === "object" ? { ...ev.skills } : {},
        };
        this.syncEffectiveVitalsMax();
        buildUpdated = true;
        break;
      }

      case "storage_transfer": {
        this.state.events++;
        const itemId = Number(ev.item_id) || 0;
        const qty = Math.max(1, Math.round(Number(ev.qty) || 1));
        if (itemId > 0 && (ev.action === "deposit" || ev.action === "withdraw")) {
          storageTransfer = { action: ev.action, itemId, qty, ts: evTs };
        }
        break;
      }
    }

    this.saveLiveSnapshot();
    return { feed, mpDeltaText, splitUpdated, levelChanged, jobChanged, buildUpdated, storageTransfer, timelineDelta };
  }
}
