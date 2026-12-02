/**
 * Exhaustiveness guard for discriminated unions.
 * TypeScript flags a compile-time error if any union variant is unhandled.
 */
export function assertNever(value: never): never {
  throw new Error(`Unhandled discriminated union member: ${JSON.stringify(value)}`);
}

/** Minimal storage contract compatible with `localStorage` and in-memory test doubles. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type TabRoute = "hud" | "challenges" | "history" | "planner" | "setup";

export type PlannerSubTab = "guide" | "build" | "portfolio" | "progress";

export type FeedCategory = "all" | "general" | "exp" | "kills" | "drops" | "mesos" | "challenges";

export interface FeedItemDescriptor {
  text: string;
  category: Exclude<FeedCategory, "all">;
  major?: boolean;
}

export interface MobPosition {
  id: number;
  x: number;
  y: number;
}

export interface MapSpawnRef {
  id: number;
  count: number;
}

export interface MapRecord {
  name: string;
  street: string;
  region?: string;
  isTown?: boolean;
  mobCapacity?: number;
  mobPositions?: MobPosition[];
  spawns?: MapSpawnRef[];
}

export interface MobRecord {
  name: string;
  level?: number;
  exp?: number;
  hp?: number;
  pad?: number;
  pdd?: number;
  mdd?: number;
  acc?: number;
  eva?: number;
  undead: boolean;
  elements?: Record<string, string>;
  boss?: boolean;
}

export interface ItemStatsRecord {
  reqLevel?: number;
  reqJob?: number;
  incSTR?: number;
  incDEX?: number;
  incINT?: number;
  incLUK?: number;
  incWAT?: number;
  incMAT?: number;
  incPDD?: number;
  incMDD?: number;
  incACC?: number;
  incEVA?: number;
  incMHP?: number;
  incMMP?: number;
  attackSpeed?: number;
  tuc?: number;
}

export interface ItemRecord {
  name: string;
  cat?: string;
  price: number | null;
  successRate?: number;
  searchTerms?: string;
  stats?: ItemStatsRecord;
}

export interface SkillRecord {
  id: number;
  name: string;
  className: string;
  job: string;
  kind: string;
  maxLevel: number;
  attackCount: number | number[];
  mobCount: number | number[];
  allLevelStats: string[];
}

export interface GuideMapMob {
  id: number;
  name: string;
  level: number;
  exp: number;
  hp: number;
  hpPerExp?: number;
  count: number;
  undead?: boolean;
  elements?: Record<string, string>;
}

export interface GuideMapEntry {
  mapId?: number;
  id?: number;
  name: string;
  street: string;
  region?: string;
  isTown?: boolean;
  avgLevel: number;
  avgExp: number;
  avgHpPerExp?: number;
  avgRatio?: number;
  totalSpawns: number;
  effectiveMobs?: number;
  widthPx?: number | null;
  heightPx?: number | null;
  surfaceAreaMPx?: number | null;
  spatialDensity?: number | null;
  dominantMob?: GuideMapMob;
  hasUndead?: boolean;
  hasFireWeak?: boolean;
  hasIceWeak?: boolean;
  hasLightningWeak?: boolean;
  hasHolyWeak?: boolean;
  hasPoisonWeak?: boolean;
  dominantHolyWeak?: boolean;
  hasHolyResist?: boolean;
  dominantFpWeak?: boolean;
  hasFpResist?: boolean;
  dominantIlWeak?: boolean;
  hasIlResist?: boolean;
  hasBoss?: boolean;
  mobs: GuideMapMob[];
}

export interface CatalogData {
  maps: Record<number, MapRecord>;
  mobs: Record<number, MobRecord>;
  items: Record<number, ItemRecord>;
  skills: Record<number, SkillRecord>;
  guideMaps: GuideMapEntry[];
  loaded: boolean;
}

export interface EquippedGearStat {
  slot: number;
  item_id: number;
  str: number;
  dex: number;
  int: number;
  luk: number;
  max_hp: number;
  max_mp: number;
  wa: number;
  ma: number;
  wdef: number;
  mdef: number;
  acc: number;
  eva: number;
  crt: number;
  crd: number;
}

export interface CharBuildSnapshot {
  syncedAt: number;
  level: number | null;
  job: number | null;
  str: number;
  dex: number;
  int: number;
  luk: number;
  ap: number;
  sp: number;
  equips: EquippedGearStat[];
  skills: Record<number, number>;
}

export interface MobKillTally {
  count: number;
  exp: number;
}

export interface MapSplit {
  map_id: number;
  channel: number | null;
  started_ts: number;
  active_ms: number;
  exp_gained: number;
  kills: number;
  killsByMob?: Record<number, MobKillTally>;
  mesos_gained: number;
  supply_cost?: number;
  consumedByItem?: Record<number, number>;
  drops: number;
}

export interface SessionState {
  startTs: number | null;
  activeMs: number;
  lastActiveTs: number | null;
  sessionExp: number;
  lastExp: number;
  totalExp: number;
  level: number | null;
  job: number | null;
  kills: number;
  killsByMob: Record<number, MobKillTally>;
  lastMobId: number | null;
  mesos: number;
  npcLootValue: number;
  fmLootValue?: number;
  consumablesUsed: number;
  consumedByItem: Record<number, number>;
  lastUsedItemId: number | null;
  customItemCosts: Record<number, number>;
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
  damageTaken: number;
  damageDealt: number;
  mapId: number | null;
  ch: number | null;
  events: number;
  rawChunksReceived: number;
  observedWgPort: number;
  expWindow: Array<{ ts: number; gain: number }>;
  mapSplits: MapSplit[];
  currentSplit: MapSplit | null;
  charBuild: CharBuildSnapshot | null;
}

export interface MeasuredRates {
  xph?: number;
  kpm?: number;
  mph?: number;
  dpm?: number;
}

export interface LevelProgress {
  pct: number;
  pctLabel: string;
  etaLabel: string;
  expDetail: string;
}

// --- Discriminated Union: Decoded Telemetry Events ---
export type TelemetryEvent =
  | {
      type: "exp_gain";
      ts?: number;
      gain: number;
      loss?: boolean;
      total_exp?: number;
      mob_id?: number | null;
      self_kill?: boolean;
      map_id?: number | null;
    }
  | {
      type: "char_stats";
      ts?: number;
      level?: number;
      job?: number;
      max_hp?: number;
      max_mp?: number;
      total_exp?: number;
    }
  | {
      type: "hp_mp";
      ts?: number;
      hp?: number | null;
      mp?: number | null;
      max_hp?: number;
      max_mp?: number;
      damage_taken?: number;
      mp_delta?: number;
    }
  | {
      type: "map_change";
      ts?: number;
      map_id: number | null;
      channel?: number | null;
    }
  | {
      type: "mob_kill";
      ts?: number;
      mob_id: number;
    }
  | {
      type: "item_loot";
      ts?: number;
      item_id: number;
      qty?: number;
    }
  | {
      type: "meso_loot";
      ts?: number;
      amount: number;
    }
  | {
      type: "item_used";
      ts?: number;
      item_id: number;
      qty?: number;
    }
  | {
      type: "char_build";
      ts?: number;
      level?: number | null;
      job?: number | null;
      str: number;
      dex: number;
      int: number;
      luk: number;
      ap?: number;
      sp?: number;
      equips?: EquippedGearStat[];
      skills?: Record<number, number>;
    }
  | {
      type: "storage_transfer";
      ts?: number;
      action: "deposit" | "withdraw";
      item_id: number;
      qty: number;
    };

export interface InitPayload {
  hp?: number | null;
  mp?: number | null;
  max_hp?: number;
  max_mp?: number;
  map_id?: number | null;
  channel?: number | null;
  total_exp?: number;
  level?: number;
  job?: number;
  session_exp?: number;
  session_start_ts?: number;
  active_ms?: number;
  kills?: number;
  mesos?: number;
  drops?: number;
  map_splits?: MapSplit[];
}

export type ServerMessage =
  | { type: "raw_chunk"; flow?: string; seq?: number; data?: string }
  | { type: "endpoint_ready" }
  | { type: "flow_state"; active_flows?: number; ts?: number }
  | { type: "init"; data: InitPayload }
  | { type: "events"; events: TelemetryEvent[] }
  | TelemetryEvent;

// --- Discriminated Union: Target Sprint Goals ---
export type SprintGoalType = "exp_pct" | "time" | "kills" | "mesos" | "drops" | "mix";
export type SecondaryGoalType = "exp_pct" | "kills" | "mesos" | "drops";
export type SprintPace = "relaxed" | "balanced" | "ambitious";
export type SprintCompoundRule = "any" | "all";

export type SprintGoal =
  | { type: "exp_pct"; label: string; targetPct: number; targetExp: number }
  | { type: "time"; label: string; targetMs: number }
  | { type: "kills"; label: string; targetKills: number; mobId: number | null; mobName: string | null }
  | { type: "mesos"; label: string; targetMesos: number }
  | { type: "drops"; label: string; targetDrops: number };

export interface TargetSprint {
  id: string;
  title: string;
  type: SprintGoalType;
  pace: SprintPace;
  compound: SprintCompoundRule;
  mapId: number | null;
  mapName: string | null;
  goals: SprintGoal[];
  startedAt: number;
  completed: boolean;
  completedAt: number | null;
}

export interface SprintEstimate {
  estMins: number | null;
  difficulty: "Relaxed" | "Balanced" | "Ambitious" | "Unestimated";
  suggestSplit: boolean;
  splitHint: string | null;
  rateSource: string;
}

export type SubGoalProgress = SprintGoal & {
  cur: number;
  target: number;
  pct: number;
  done: boolean;
  curLabel: string;
  targetLabel: string;
  remMins: number | null;
};

export interface SprintProgress {
  pct: number;
  completed: boolean;
  etaLabel: string;
  summaryLabel: string;
  subGoals: SubGoalProgress[];
}

export interface SprintHistoryEntry {
  id: string;
  title: string;
  completedAt: number;
}

// --- Discriminated Union: Challenges (Top 20 Configurable Suite) ---
export type ChallengeCategory = "EXP" | "Combat" | "Economy" | "Loot" | "Pace" | "Exploration" | "Consistency" | "Special";
export type DropFilterKind = "equips" | "scrolls" | "ores" | "valuable" | "all";

interface ChallengeBase {
  id: string;
  category: ChallengeCategory;
  title: string;
  target: number;
  unit: string;
  configurable?: boolean;
  syncable?: boolean;
}

export type ChallengeTemplate =
  | (ChallengeBase & {
      metric:
        | "exp"
        | "level_up"
        | "kills"
        | "mesos"
        | "mesos_net"
        | "drops"
        | "maps"
        | "active_mins"
        | "weekly_sprints"
        | "jackpot";
      pctTarget?: number;
    })
  | (ChallengeBase & { metric: "mob_kills"; mobId: number; mobName?: string })
  | (ChallengeBase & { metric: "specific_item"; itemId: number; itemName?: string })
  | (ChallengeBase & { metric: "drop_category"; dropFilter: DropFilterKind; minValue?: number })
  | (ChallengeBase & { metric: "untouchable"; damageCap: number })
  | (ChallengeBase & { metric: "frugal"; potionCap: number; pctTarget?: number })
  | (ChallengeBase & { metric: "pace_xph"; minXph: number })
  | (ChallengeBase & { metric: "pace_kpm"; minKpm: number })
  | (ChallengeBase & { metric: "kills_and_drops"; secondaryTarget: number });

export type ActiveChallenge = ChallengeTemplate & {
  progress: number;
  secondaryProgress: number;
  completed: boolean;
  completedAt: number | null;
  failed?: boolean;
  visitedMaps: number[];
};

export interface ChallengeMobContext {
  mobId?: number | null;
  mobName?: string | null;
}

export interface PlannedMapContext {
  mapId: number;
  name: string;
  mobs: GuideMapMob[];
}

export interface PipSnapshot {
  xphVal: number;
  rolling5m: number;
  level: number | null;
  pct: number;
  etaText: string;
  isGrinding: boolean;
  mapName: string;
  netMesos?: number;
  mesos?: number;
  dropsValue?: number;
  supplyCost?: number;
  kpm?: number;
  kills?: number;
  hp?: number | null;
  maxHp?: number | null;
  mp?: number | null;
  maxMp?: number | null;
  activeMs?: number;
  goalTitle?: string | null;
  goalPct?: number | null;
  goalEta?: string | null;
}

// --- Dynamic Codec Boundary Contract ---
export interface MapleDecoderContract {
  feedChunk(flow: string, seq: number, payload: Uint8Array): TelemetryEvent[];
  reset?(): void;
}

export interface CodecModule {
  MapleDecoder: new () => MapleDecoderContract;
}
