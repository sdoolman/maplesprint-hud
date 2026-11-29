import {
  CLASSIC_EXP_TABLE,
  DEFAULT_VALUABLE_DROP_MIN,
  DROP_FILTER_LABELS,
  MAX_CLASSIC_LEVEL,
  escapeHtml,
  formatCompact,
  formatDuration,
  matchesDropFilter,
} from "./constants.js";
import { categoryIconSvg, iconSvg } from "./icons.js";
import { loadJson, saveJson } from "./session-model.js";
import type { PaceCalibrationProfile } from "./timeline-model.js";
import { assertNever } from "./types.js";
import type {
  ActiveChallenge,
  ChallengeMobContext,
  ChallengeTemplate,
  DropFilterKind,
  ItemRecord,
  MeasuredRates,
  PlannedMapContext,
  SecondaryGoalType,
  SessionState,
  SprintCompoundRule,
  SprintEstimate,
  SprintGoal,
  SprintGoalType,
  SprintHistoryEntry,
  SprintPace,
  SprintProgress,
  StorageLike,
  SubGoalProgress,
  TargetSprint,
} from "./types.js";

export const SPRINT_CONFIG = Object.freeze({
  maxActiveChallenges: 10,
  defaultBoardSize: 3,
  maxHudChallengesPreview: 6,
  longSessionMins: 60,
  msPerMin: 60_000,
  msPerHour: 3_600_000,
  weekMs: 7 * 86_400_000,
  maxHistory: 50,
  defaultXphFallback: 45_000,
  defaultKpmFallback: 12,
  defaultMphFallback: 35_000,
  defaultDpmFallback: 4,
});

export interface SprintTemplate {
  id: string;
  name: string;
  type: SprintGoalType;
  value: number;
  pace: SprintPace;
  secondaryType?: SecondaryGoalType;
  secondaryValue?: number;
  compound?: SprintCompoundRule;
}

export const SPRINT_TEMPLATES: readonly SprintTemplate[] = Object.freeze([
  { id: "tpl_exp_5", name: "+5% EXP Push", type: "exp_pct", value: 5, pace: "balanced" },
  { id: "tpl_time_30", name: "30m Focused Grind", type: "time", value: 30, pace: "balanced" },
  { id: "tpl_kills_150", name: "150 Monster Hunt", type: "kills", value: 150, pace: "balanced" },
  { id: "tpl_mesos_50k", name: "50k Meso Farm", type: "mesos", value: 50_000, pace: "relaxed" },
  { id: "tpl_drops_40", name: "40 Item Drops", type: "drops", value: 40, pace: "relaxed" },
  {
    id: "tpl_mix_quick",
    name: "Smart Mix (20m or +3% EXP)",
    type: "mix",
    value: 20,
    secondaryType: "exp_pct",
    secondaryValue: 3,
    compound: "any",
    pace: "balanced",
  },
]);

/** Converts a requested "+X% EXP" target into exact absolute EXP across level boundaries. */
export function expForPercentDelta(startLevel: number, currentExpInLevel: number, pctDelta: number): number {
  let lv = Math.max(1, Math.min(MAX_CLASSIC_LEVEL - 1, Math.floor(Number(startLevel) || 1)));
  let remPct = Math.max(0.1, Number(pctDelta) || 0);
  let curExp = Math.max(0, Number(currentExpInLevel) || 0);
  let totalNeeded = 0;

  while (remPct > 0.0001 && lv < MAX_CLASSIC_LEVEL) {
    const req = CLASSIC_EXP_TABLE[lv] || 0;
    if (req <= 0) break;
    const pctLeftInLv = Math.max(0, ((req - Math.min(req, curExp)) / req) * 100);
    if (remPct <= pctLeftInLv || lv >= MAX_CLASSIC_LEVEL - 1) {
      totalNeeded += Math.ceil((remPct / 100) * req);
      remPct = 0;
    } else {
      totalNeeded += Math.max(0, req - Math.min(req, curExp));
      remPct -= pctLeftInLv;
      lv += 1;
      curExp = 0;
    }
  }
  return Math.max(1, Math.round(totalNeeded));
}

export interface CreateTargetSprintOptions {
  type?: SprintGoalType;
  value?: number;
  level?: number;
  totalExp?: number;
  pace?: SprintPace;
  compound?: SprintCompoundRule;
  secondaryType?: SecondaryGoalType;
  secondaryValue?: number;
  mobId?: number | string | null;
  mobName?: string | null;
  mapId?: number | string | null;
  mapName?: string | null;
  name?: string;
}

export function createTargetSprint(opts: CreateTargetSprintOptions): TargetSprint {
  const type: SprintGoalType = opts.type || "exp_pct";
  const value = Math.max(1, Number(opts.value) || 1);
  const level = Math.max(1, Math.min(MAX_CLASSIC_LEVEL, Number(opts.level) || 1));
  const totalExp = Math.max(0, Number(opts.totalExp) || 0);
  const pace: SprintPace = opts.pace || "balanced";
  const compound: SprintCompoundRule = opts.compound === "any" ? "any" : "all";
  const mobId = opts.mobId != null && opts.mobId !== "" ? Number(opts.mobId) : null;
  const mobName = opts.mobName || null;
  const mapId = opts.mapId != null && opts.mapId !== "" ? Number(opts.mapId) : null;
  const mapName = opts.mapName || null;

  const makeGoal = (gType: Exclude<SprintGoalType, "mix">, gVal: number): SprintGoal => {
    switch (gType) {
      case "exp_pct":
        return {
          type: "exp_pct",
          targetPct: gVal,
          targetExp: expForPercentDelta(level, totalExp, gVal),
          label: `+${gVal}% EXP`,
        };
      case "time":
        return { type: "time", targetMs: gVal * SPRINT_CONFIG.msPerMin, label: `${gVal} min active` };
      case "kills":
        return {
          type: "kills",
          targetKills: gVal,
          mobId,
          mobName,
          label: mobName ? `${gVal}× ${mobName}` : `${gVal} kills`,
        };
      case "mesos":
        return { type: "mesos", targetMesos: gVal, label: `${formatCompact(gVal)} mesos` };
      case "drops":
        return { type: "drops", targetDrops: gVal, label: `${gVal} drops` };
      default:
        return assertNever(gType);
    }
  };

  const goals: SprintGoal[] = [makeGoal(type === "mix" ? "time" : type, value)];
  if (type === "mix") {
    const secType: SecondaryGoalType = opts.secondaryType || "exp_pct";
    const secVal = Math.max(1, Number(opts.secondaryValue) || 3);
    goals.push(makeGoal(secType, secVal));
  }

  const title =
    opts.name ||
    (goals.length > 1
      ? `${goals[0].label} ${compound === "any" ? "or" : "+"} ${goals[1].label}`
      : goals[0].label);

  return {
    id: `sp_${Date.now()}`,
    title,
    type,
    pace,
    compound,
    mapId,
    mapName,
    goals,
    startedAt: Date.now(),
    completed: false,
    completedAt: null,
  };
}

/**
 * Estimates completion duration and difficulty for a planned target sprint.
 * Uses only exact time goals or real measured rates — never fabricates estimates when uncalibrated.
 */
export function estimateSession(sprint: TargetSprint, rates: MeasuredRates = {}): SprintEstimate {
  const minsPerGoal: Array<number | null> = sprint.goals.map((g) => {
    switch (g.type) {
      case "time":
        return g.targetMs / SPRINT_CONFIG.msPerMin;
      case "exp_pct":
        return rates.xph && rates.xph > 0 ? (g.targetExp / rates.xph) * 60 : null;
      case "kills":
        return rates.kpm && rates.kpm > 0 ? g.targetKills / rates.kpm : null;
      case "mesos":
        return rates.mph && rates.mph > 0 ? (g.targetMesos / rates.mph) * 60 : null;
      case "drops":
        return rates.dpm && rates.dpm > 0 ? g.targetDrops / rates.dpm : null;
      default:
        return assertNever(g);
    }
  });

  const validMins = minsPerGoal.filter((m): m is number => typeof m === "number" && Number.isFinite(m));
  const allTimeOnly = sprint.goals.every((g) => g.type === "time");
  const canEstimate =
    sprint.goals.length > 1 && sprint.compound === "any"
      ? validMins.length > 0
      : validMins.length === sprint.goals.length;

  if (!canEstimate) {
    return {
      estMins: null,
      difficulty: "Unestimated",
      suggestSplit: false,
      splitHint: null,
      rateSource: "No measured rate yet — grind 15s (or select a logged map from Best Maps) to calibrate",
    };
  }

  const estMins =
    sprint.goals.length > 1 && sprint.compound === "any" ? Math.min(...validMins) : Math.max(...validMins);
  const roundedMins = Math.max(1, Math.round(estMins));
  const difficulty: "Relaxed" | "Balanced" | "Ambitious" =
    roundedMins <= 20 ? "Relaxed" : roundedMins <= 45 ? "Balanced" : "Ambitious";
  const suggestSplit = roundedMins > SPRINT_CONFIG.longSessionMins;

  const rateParts: string[] = [];
  if (rates.xph && rates.xph > 0) rateParts.push(`${formatCompact(Math.round(rates.xph))} EXP/h`);
  if (rates.kpm && rates.kpm > 0) rateParts.push(`${rates.kpm.toFixed(1)} kills/m`);
  if (rates.mph && rates.mph > 0) rateParts.push(`${formatCompact(Math.round(rates.mph))} mesos/h`);
  if (rates.dpm && rates.dpm > 0) rateParts.push(`${rates.dpm.toFixed(1)} drops/m`);

  return {
    estMins: roundedMins,
    difficulty,
    suggestSplit,
    splitHint: suggestSplit
      ? `Long session (~${roundedMins}m) — consider splitting into two ~${Math.round(roundedMins / 2)}m sprints.`
      : null,
    rateSource: allTimeOnly
      ? "Exact active time target"
      : rateParts.length > 0
      ? `Calibrated from measured pace (${rateParts.slice(0, 2).join(" · ")})`
      : "Calibrated from measured pace",
  };
}

export function evaluateSprintProgress(
  sprint: TargetSprint | null,
  state: Partial<SessionState>,
  effectiveActiveMs: number,
  rates: MeasuredRates = {}
): SprintProgress | null {
  if (!sprint || !Array.isArray(sprint.goals) || sprint.goals.length === 0) return null;

  const subGoals: SubGoalProgress[] = sprint.goals.map((g) => {
    let cur = 0;
    let target = 1;
    let curLabel = "0";
    let targetLabel = g.label;
    let remMins: number | null = null;

    switch (g.type) {
      case "exp_pct":
        cur = Math.max(0, state.sessionExp || 0);
        target = Math.max(1, g.targetExp);
        curLabel = `${formatCompact(cur)} EXP`;
        targetLabel = `${formatCompact(target)} EXP (+${g.targetPct}%)`;
        if (rates.xph && rates.xph > 0) remMins = (Math.max(0, target - cur) / rates.xph) * 60;
        break;
      case "time":
        cur = Math.max(0, effectiveActiveMs || 0);
        target = Math.max(1, g.targetMs);
        curLabel = formatDuration(cur);
        targetLabel = formatDuration(target);
        remMins = Math.max(0, target - cur) / SPRINT_CONFIG.msPerMin;
        break;
      case "kills":
        cur = g.mobId != null ? Number(state.killsByMob?.[g.mobId]?.count || 0) : Math.max(0, state.kills || 0);
        target = Math.max(1, g.targetKills);
        curLabel = `${cur}`;
        targetLabel = g.label;
        if (rates.kpm && rates.kpm > 0) remMins = Math.max(0, target - cur) / rates.kpm;
        break;
      case "mesos":
        cur = Math.max(0, (state.mesos || 0) + (state.npcLootValue || 0));
        target = Math.max(1, g.targetMesos);
        curLabel = formatCompact(cur);
        targetLabel = `${formatCompact(target)} mesos`;
        if (rates.mph && rates.mph > 0) remMins = (Math.max(0, target - cur) / rates.mph) * 60;
        break;
      case "drops":
        cur = Math.max(0, state.drops || 0);
        target = Math.max(1, g.targetDrops);
        curLabel = `${cur}`;
        targetLabel = `${target} drops`;
        if (rates.dpm && rates.dpm > 0) remMins = Math.max(0, target - cur) / rates.dpm;
        break;
      default:
        assertNever(g);
    }

    const pct = Math.min(100, Math.max(0, (cur / target) * 100));
    return { ...g, cur, target, pct, done: cur >= target, curLabel, targetLabel, remMins };
  });

  const completed =
    sprint.compound === "any" ? subGoals.some((g) => g.done) : subGoals.every((g) => g.done);
  const pct =
    sprint.compound === "any"
      ? Math.max(...subGoals.map((g) => g.pct))
      : subGoals.reduce((acc, g) => acc + g.pct, 0) / subGoals.length;

  const validMins = subGoals
    .map((g) => g.remMins)
    .filter((m): m is number => typeof m === "number" && Number.isFinite(m));
  let etaLabel = "ETA —";
  if (completed) {
    etaLabel = "Target Complete!";
  } else if (validMins.length > 0) {
    const mins = sprint.compound === "any" ? Math.min(...validMins) : Math.max(...validMins);
    etaLabel =
      mins < 1
        ? "ETA < 1m"
        : mins < 60
        ? `ETA ${Math.ceil(mins)}m`
        : `ETA ${Math.floor(mins / 60)}h ${Math.round(mins % 60)}m`;
  }

  return {
    pct,
    completed,
    etaLabel,
    summaryLabel: subGoals
      .map((g) => `${g.curLabel} / ${g.targetLabel}`)
      .join(sprint.compound === "any" ? " · OR · " : " · "),
    subGoals,
  };
}

export interface ChallengeSyncContext {
  weeklySprintsCompleted?: number;
  rates?: MeasuredRates;
  marketPrices?: Readonly<Record<number, { usual: number }>>;
  catalogItems?: Readonly<Record<number, Pick<ItemRecord, "price">>>;
  netProfit?: number;
  grossEarnings?: number;
  autoSprintsCount?: number;
}

function roundNice(n: number, step: number): number {
  return Math.max(step, Math.round(n / step) * step);
}

/**
 * Approved Top 20 Configurable Challenge Library.
 * Constant defaults match the user-approved 10x-scaled targets; pace-sensitive entries
 * can be dynamically calibrated via `calibrateChallengesToPace` ("Sync to My Pace").
 */
export function buildChallengeLibrary(level = 25, ctx: ChallengeMobContext = {}): ChallengeTemplate[] {
  const lv = Math.max(1, Math.min(MAX_CLASSIC_LEVEL, Number(level) || 25));
  const reqExp = CLASSIC_EXP_TABLE[lv] || 50_000;
  const exp30 = Math.max(1_000, Math.round(reqExp * 0.3));
  const exp50 = Math.max(2_000, Math.round(reqExp * 0.5));
  const exp15 = Math.max(500, Math.round(reqExp * 0.15));
  const mobName = ctx.mobName || "Orange Mushroom";
  const mobId = ctx.mobId ?? 1210102;

  return [
    // EXP (1-3)
    { id: "ch_exp_30", category: "EXP", title: "Gain +30% EXP", metric: "exp", target: exp30, pctTarget: 30, unit: "EXP", configurable: true, syncable: true },
    { id: "ch_exp_50", category: "EXP", title: "Gain +50% EXP", metric: "exp", target: exp50, pctTarget: 50, unit: "EXP", configurable: true, syncable: true },
    { id: "ch_level_up", category: "EXP", title: "Level Up! (+1 Level)", metric: "level_up", target: 1, unit: "level", configurable: false, syncable: false },

    // Combat (4-7)
    { id: "ch_kills_1000", category: "Combat", title: "Slay 1,000 monsters", metric: "kills", target: 1_000, unit: "kills", configurable: true, syncable: true },
    { id: "ch_kills_2500", category: "Combat", title: "Slay 2,500 monsters", metric: "kills", target: 2_500, unit: "kills", configurable: true, syncable: true },
    { id: "ch_mob_hunt", category: "Combat", title: `Hunt 100× ${mobName}`, metric: "mob_kills", mobId, mobName, target: 100, unit: "kills", configurable: true, syncable: true },
    { id: "ch_untouchable", category: "Combat", title: "Untouchable: 150 kills < 2,000 dmg", metric: "untouchable", target: 150, damageCap: 2_000, unit: "kills", configurable: true, syncable: true },

    // Economy (8-11)
    { id: "ch_mesos_100k", category: "Economy", title: "Earn 100k gross (mesos + drops)", metric: "mesos", target: 100_000, unit: "mesos", configurable: true, syncable: true },
    { id: "ch_net_100k", category: "Economy", title: "Net Profit +100k (after supplies)", metric: "mesos_net", target: 100_000, unit: "net", configurable: true, syncable: true },
    { id: "ch_net_500k", category: "Economy", title: "Net Profit +500k (after supplies)", metric: "mesos_net", target: 500_000, unit: "net", configurable: true, syncable: true },
    { id: "ch_frugal", category: "Economy", title: "Frugal: +15% EXP ≤ 15 pots", metric: "frugal", target: exp15, pctTarget: 15, potionCap: 15, unit: "EXP", configurable: true, syncable: false },

    // Loot (12-15)
    { id: "ch_drop_cat", category: "Loot", title: "Loot 10 Equipment", metric: "drop_category", dropFilter: "equips", target: 10, unit: "equips", configurable: true, syncable: false },
    { id: "ch_scrolls_3", category: "Loot", title: "Loot 3 Scrolls", metric: "drop_category", dropFilter: "scrolls", target: 3, unit: "scrolls", configurable: true, syncable: false },
    { id: "ch_item_hunt", category: "Loot", title: "Loot 1× Specific Item", metric: "specific_item", itemId: 2040804, itemName: "Scroll for Gloves for ATT 60%", target: 1, unit: "item", configurable: true, syncable: false },
    { id: "ch_jackpot", category: "Loot", title: "Jackpot Drop ≥ 250k FM", metric: "jackpot", target: 250_000, unit: "FM", configurable: true, syncable: false },

    // Pace (16-17)
    { id: "ch_pace_xph", category: "Pace", title: "Speedrun: ≥ 50k EXP/h for 15m", metric: "pace_xph", target: 15, minXph: 50_000, unit: "min", configurable: true, syncable: true },
    { id: "ch_pace_kpm", category: "Pace", title: "Kill Frenzy: ≥ 25 kills/m for 10m", metric: "pace_kpm", target: 10, minKpm: 25, unit: "min", configurable: true, syncable: true },

    // Exploration & Consistency (18-20)
    { id: "ch_maps_20", category: "Exploration", title: "Train across 20 hunting maps", metric: "maps", target: 20, unit: "maps", configurable: true, syncable: false },
    { id: "ch_time_200", category: "Consistency", title: "200 min active grinding", metric: "active_mins", target: 200, unit: "min", configurable: true, syncable: false },
    { id: "ch_sprints_30", category: "Consistency", title: "Complete 30 auto-sprints", metric: "weekly_sprints", target: 30, unit: "sprints", configurable: true, syncable: false },
  ];
}

/**
 * Calibrates pace-sensitive challenge targets to the player's measured Timeline pace
 * (triggered on demand by the user's "Sync to My Pace" button).
 */
export function calibrateChallengesToPace(
  templates: readonly ChallengeTemplate[],
  pace: PaceCalibrationProfile,
  level = 25
): ChallengeTemplate[] {
  if (!pace.hasData) return templates.map((t) => ({ ...t }));
  const lv = Math.max(1, Math.min(MAX_CLASSIC_LEVEL, Number(level) || 25));
  const reqExp = Math.max(100, CLASSIC_EXP_TABLE[lv] || 50_000);

  return templates.map((tpl): ChallengeTemplate => {
    if (!tpl.syncable) return { ...tpl };
    switch (tpl.id) {
      case "ch_exp_30": {
        if (pace.xph <= 0) return { ...tpl };
        const pct = Math.max(5, Math.min(95, roundNice(((pace.xph * 0.5) / reqExp) * 100, 5)));
        return { ...tpl, metric: "exp", pctTarget: pct, target: Math.max(500, Math.round(reqExp * (pct / 100))), title: `Gain +${pct}% EXP` };
      }
      case "ch_exp_50": {
        if (pace.xph <= 0) return { ...tpl };
        const pct = Math.max(10, Math.min(99, roundNice(((pace.xph * 0.9) / reqExp) * 100, 5)));
        return { ...tpl, metric: "exp", pctTarget: pct, target: Math.max(1000, Math.round(reqExp * (pct / 100))), title: `Gain +${pct}% EXP` };
      }
      case "ch_kills_1000": {
        if (pace.kpm <= 0) return { ...tpl };
        const k = Math.max(100, roundNice(pace.kpm * 30, 50));
        return { ...tpl, metric: "kills", target: k, title: `Slay ${k.toLocaleString()} monsters` };
      }
      case "ch_kills_2500": {
        if (pace.kpm <= 0) return { ...tpl };
        const k = Math.max(250, roundNice(pace.kpm * 75, 50));
        return { ...tpl, metric: "kills", target: k, title: `Slay ${k.toLocaleString()} monsters` };
      }
      case "ch_mob_hunt": {
        if (pace.kpm <= 0 || tpl.metric !== "mob_kills") return { ...tpl };
        const k = Math.max(25, roundNice(pace.kpm * 10, 25));
        return { ...tpl, target: k, title: `Hunt ${k}× ${tpl.mobName || `Mob #${tpl.mobId}`}` };
      }
      case "ch_untouchable": {
        if (pace.kpm <= 0 || tpl.metric !== "untouchable") return { ...tpl };
        const k = Math.max(50, roundNice(pace.kpm * 10, 25));
        const dmgCap = pace.dmgPerMin > 0 ? Math.max(500, roundNice(pace.dmgPerMin * 5, 250)) : tpl.damageCap;
        return { ...tpl, target: k, damageCap: dmgCap, title: `Untouchable: ${k} kills < ${dmgCap.toLocaleString()} dmg` };
      }
      case "ch_mesos_100k": {
        if (pace.grossMph <= 0) return { ...tpl };
        const m = Math.max(10_000, roundNice(pace.grossMph * 0.5, 5_000));
        return { ...tpl, metric: "mesos", target: m, title: `Earn ${formatCompact(m)} gross (mesos + drops)` };
      }
      case "ch_net_100k": {
        if (pace.netMph <= 0) return { ...tpl };
        const m = Math.max(10_000, roundNice(pace.netMph * 0.5, 5_000));
        return { ...tpl, metric: "mesos_net", target: m, title: `Net Profit +${formatCompact(m)} (after supplies)` };
      }
      case "ch_net_500k": {
        if (pace.netMph <= 0) return { ...tpl };
        const m = Math.max(25_000, roundNice(pace.netMph * 2, 10_000));
        return { ...tpl, metric: "mesos_net", target: m, title: `Net Profit +${formatCompact(m)} (after supplies)` };
      }
      case "ch_pace_xph": {
        if (pace.xph <= 0 || tpl.metric !== "pace_xph") return { ...tpl };
        const req = Math.max(5_000, roundNice(pace.xph * 1.15, 5_000));
        return { ...tpl, minXph: req, title: `Speedrun: ≥ ${formatCompact(req)} EXP/h for ${tpl.target}m` };
      }
      case "ch_pace_kpm": {
        if (pace.kpm <= 0 || tpl.metric !== "pace_kpm") return { ...tpl };
        const req = Math.max(5, Math.round(pace.kpm * 1.15));
        return { ...tpl, minKpm: req, title: `Kill Frenzy: ≥ ${req} kills/m for ${tpl.target}m` };
      }
      default:
        return { ...tpl };
    }
  });
}

function activateChallenge(tpl: ChallengeTemplate): ActiveChallenge {
  return { ...tpl, progress: 0, secondaryProgress: 0, completed: false, completedAt: null, failed: false, visitedMaps: [] };
}

export function createDefaultChallenges(level = 25, ctx: ChallengeMobContext = {}): ActiveChallenge[] {
  const lib = buildChallengeLibrary(level, ctx);
  const picks = ["ch_exp_30", "ch_kills_1000", "ch_drop_cat"];
  const out: ActiveChallenge[] = [];
  for (const id of picks) {
    const found = lib.find((c) => c.id === id);
    if (found) out.push(activateChallenge(found));
  }
  return out;
}

export function rerollChallenge(
  active: ActiveChallenge[],
  replaceId: string,
  level = 25,
  ctx: ChallengeMobContext = {}
): ActiveChallenge[] {
  const lib = buildChallengeLibrary(level, ctx);
  const usedIds = new Set(active.map((c) => c.id));
  const pool = lib.filter((c) => !usedIds.has(c.id));
  if (pool.length === 0) return active;
  const next = pool[Math.floor(Math.random() * pool.length)];
  return active.map((c) => (c.id === replaceId ? activateChallenge(next) : c));
}

function countDropsMatchingFilter(
  dropsByItem: Record<number, number> | undefined,
  filter: DropFilterKind,
  minValue: number,
  marketPrices: Readonly<Record<number, { usual: number }>> = {},
  catalogItems?: Readonly<Record<number, Pick<ItemRecord, "price">>>
): number {
  if (!dropsByItem) return 0;
  let total = 0;
  for (const [idStr, qtyRaw] of Object.entries(dropsByItem)) {
    const qty = Number(qtyRaw) || 0;
    if (qty <= 0) continue;
    const id = Number(idStr);
    const fmUnit = marketPrices[id]?.usual || 0;
    const npcUnit = catalogItems?.[id]?.price || 0;
    const unitVal = fmUnit > 0 ? fmUnit : npcUnit;
    if (matchesDropFilter(id, filter, unitVal, minValue)) total += qty;
  }
  return total;
}

export function syncChallengesWithState(
  challenges: ActiveChallenge[],
  state: Partial<SessionState>,
  effectiveActiveMs: number,
  weeklySprintsOrCtx: number | ChallengeSyncContext = 0
): ActiveChallenge[] {
  const ctx: ChallengeSyncContext =
    typeof weeklySprintsOrCtx === "number" ? { weeklySprintsCompleted: weeklySprintsOrCtx } : weeklySprintsOrCtx;
  const weeklySprints = Math.max(ctx.weeklySprintsCompleted ?? 0, ctx.autoSprintsCount ?? 0);
  const marketPrices = ctx.marketPrices ?? {};
  const catalogItems = ctx.catalogItems;
  const rates = ctx.rates ?? {};

  const newlyCompleted: ActiveChallenge[] = [];
  const mapsWithKills = new Set(
    (state.mapSplits || []).filter((s) => (s.kills || 0) > 0 && s.map_id != null).map((s) => s.map_id)
  );
  if (state.mapId != null && (state.kills || 0) > 0) mapsWithKills.add(state.mapId);

  const activeMins = Math.floor((effectiveActiveMs || 0) / SPRINT_CONFIG.msPerMin);
  const grossMesos =
    typeof ctx.grossEarnings === "number"
      ? ctx.grossEarnings
      : Math.max(0, (state.mesos || 0) + (state.npcLootValue || 0));
  const netProfit = typeof ctx.netProfit === "number" ? ctx.netProfit : grossMesos;

  for (const ch of challenges) {
    if (ch.completed) continue;
    let done = false;

    switch (ch.metric) {
      case "exp":
        ch.progress = Math.max(0, state.sessionExp || 0);
        done = ch.progress >= ch.target;
        break;
      case "level_up":
        ch.progress = Math.max(0, state.levelsGained || 0);
        done = ch.progress >= ch.target;
        break;
      case "kills":
        ch.progress = Math.max(0, state.kills || 0);
        done = ch.progress >= ch.target;
        break;
      case "mob_kills":
        ch.progress = Number(state.killsByMob?.[ch.mobId]?.count || 0);
        done = ch.progress >= ch.target;
        break;
      case "untouchable": {
        const dmg = Math.max(0, state.damageTaken || 0);
        ch.progress = Math.max(0, state.kills || 0);
        ch.secondaryProgress = dmg;
        ch.failed = dmg >= ch.damageCap;
        done = !ch.failed && ch.progress >= ch.target;
        break;
      }
      case "mesos":
        ch.progress = Math.max(0, grossMesos);
        done = ch.progress >= ch.target;
        break;
      case "mesos_net":
        ch.progress = Math.max(0, netProfit);
        done = ch.progress >= ch.target;
        break;
      case "frugal": {
        const pots = Math.max(0, state.consumablesUsed || 0);
        ch.progress = Math.max(0, state.sessionExp || 0);
        ch.secondaryProgress = pots;
        ch.failed = pots > ch.potionCap;
        done = !ch.failed && ch.progress >= ch.target;
        break;
      }
      case "drops":
        ch.progress = Math.max(0, state.drops || 0);
        done = ch.progress >= ch.target;
        break;
      case "drop_category": {
        const minVal = ch.minValue ?? DEFAULT_VALUABLE_DROP_MIN;
        ch.progress = countDropsMatchingFilter(state.dropsByItem, ch.dropFilter, minVal, marketPrices, catalogItems);
        done = ch.progress >= ch.target;
        break;
      }
      case "specific_item":
        ch.progress = Number(state.dropsByItem?.[ch.itemId] || 0);
        done = ch.progress >= ch.target;
        break;
      case "jackpot":
        ch.progress = Math.max(0, state.maxSingleDropValue || 0);
        done = ch.progress >= ch.target;
        break;
      case "pace_xph": {
        const curXph = rates.xph || 0;
        ch.secondaryProgress = Math.round(curXph);
        ch.progress = curXph >= ch.minXph ? activeMins : 0;
        done = curXph >= ch.minXph && activeMins >= ch.target;
        break;
      }
      case "pace_kpm": {
        const curKpm = rates.kpm || 0;
        ch.secondaryProgress = Math.round(curKpm * 10) / 10;
        ch.progress = curKpm >= ch.minKpm ? activeMins : 0;
        done = curKpm >= ch.minKpm && activeMins >= ch.target;
        break;
      }
      case "maps":
        ch.progress = mapsWithKills.size;
        done = ch.progress >= ch.target;
        break;
      case "active_mins":
        ch.progress = activeMins;
        done = ch.progress >= ch.target;
        break;
      case "weekly_sprints":
        ch.progress = weeklySprints;
        done = ch.progress >= ch.target;
        break;
      case "kills_and_drops":
        ch.progress = Math.max(0, state.kills || 0);
        ch.secondaryProgress = Math.max(0, state.drops || 0);
        done = ch.progress >= ch.target && ch.secondaryProgress >= ch.secondaryTarget;
        break;
      default:
        assertNever(ch);
    }

    if (done) {
      ch.completed = true;
      ch.completedAt = Date.now();
      newlyCompleted.push(ch);
    }
  }
  return newlyCompleted;
}

export function challengeProgressPct(ch: ActiveChallenge): number {
  if (ch.completed) return 100;
  if (ch.metric === "kills_and_drops") {
    const p1 = Math.min(100, (ch.progress / Math.max(1, ch.target)) * 100);
    const p2 = Math.min(100, ((ch.secondaryProgress || 0) / Math.max(1, ch.secondaryTarget)) * 100);
    return (p1 + p2) / 2;
  }
  return Math.min(100, Math.max(0, (ch.progress / Math.max(1, ch.target)) * 100));
}

export function challengeProgressText(ch: ActiveChallenge): string {
  if (ch.metric === "kills_and_drops") {
    return `${ch.progress}/${ch.target} kills · ${ch.secondaryProgress || 0}/${ch.secondaryTarget} drops`;
  }
  if (ch.metric === "untouchable") {
    return `${ch.progress}/${ch.target} kills · ${formatCompact(ch.secondaryProgress || 0)}/${formatCompact(ch.damageCap)} dmg`;
  }
  if (ch.metric === "frugal") {
    return `${formatCompact(ch.progress)}/${formatCompact(ch.target)} EXP · ${ch.secondaryProgress || 0}/${ch.potionCap} pots`;
  }
  if (ch.metric === "pace_xph") {
    return `${ch.progress}/${ch.target}m @ ${formatCompact(ch.secondaryProgress || 0)}/h (req ${formatCompact(ch.minXph)}/h)`;
  }
  if (ch.metric === "pace_kpm") {
    return `${ch.progress}/${ch.target}m @ ${ch.secondaryProgress || 0}/m (req ${ch.minKpm}/m)`;
  }
  const cur = ch.progress >= 1000 ? formatCompact(ch.progress) : String(ch.progress);
  const tgt = ch.target >= 1000 ? formatCompact(ch.target) : String(ch.target);
  return `${cur} / ${tgt} ${ch.unit || ""}`.trim();
}

export function renderHudChallengesHtml(challenges: ActiveChallenge[]): string {
  if (!challenges || challenges.length === 0) {
    return `<div class="muted small">No active challenges — open Challenges to add or customize goals onto your board.</div>`;
  }
  const visible = challenges.slice(0, SPRINT_CONFIG.maxHudChallengesPreview);
  const extra = challenges.length - visible.length;
  const itemsHtml = visible
    .map((ch) => {
      const pct = challengeProgressPct(ch);
      const cls = ch.completed ? "done" : ch.failed ? "failed" : "";
      return `<div class="hud-ch-item ${cls}">
        <div class="hud-ch-top">
          <span class="hud-ch-title">${ch.completed ? iconSvg("check", 13, "done-icon") : categoryIconSvg(ch.category, 13)}<span>${escapeHtml(ch.title)}</span></span>
          <span class="hud-ch-val num">${escapeHtml(challengeProgressText(ch))}</span>
        </div>
        <div class="mini-track"><div class="mini-fill ${cls}" style="width:${pct.toFixed(1)}%"></div></div>
      </div>`;
    })
    .join("");
  return extra > 0 ? `${itemsHtml}<div class="hud-ch-more muted small">+${extra} more active in Challenges</div>` : itemsHtml;
}

export function renderChallengesTabHtml(
  active: ActiveChallenge[],
  library: ChallengeTemplate[],
  categoryFilter = "All"
): { activeHtml: string; libHtml: string } {
  const activeIds = new Set(active.map((c) => c.id));
  const activeHtml =
    active.length === 0
      ? `<div class="drop-empty">Drop challenges here from the Library below, click <strong>+ Add</strong>, or customize a goal.</div>`
      : active
          .map((ch) => {
            const pct = challengeProgressPct(ch);
            const stateCls = ch.completed ? "done" : ch.failed ? "failed" : "";
            const stateLabel = ch.completed ? "Completed" : ch.failed ? "Cap Exceeded" : "Active";
            return `<article class="ch-card ${stateCls}" draggable="true" data-drag-source="active" data-challenge-id="${escapeHtml(ch.id)}">
        <div class="ch-card-top">
          <div class="ch-card-lead">
            <span class="drag-handle" title="Drag to Library to remove">${iconSvg("grip", 14)}</span>
            <span class="ch-cat">${categoryIconSvg(ch.category, 13)}<span>${escapeHtml(ch.category)}</span></span>
          </div>
          <div class="ch-actions">
            <span class="num ch-pct">${Math.round(pct)}%</span>
            <button class="pill wake icon-pill" type="button" data-reroll-challenge="${escapeHtml(ch.id)}" title="Reroll this slot into a random challenge">${iconSvg("dices", 13)}<span>Reroll</span></button>
            <button class="pill wake icon-only" type="button" data-unpin-challenge="${escapeHtml(ch.id)}" aria-label="Remove challenge" title="Remove from active board">${iconSvg("x", 13)}</button>
          </div>
        </div>
        <h3>${ch.completed ? iconSvg("check", 14, "done-icon") : ""}<span>${escapeHtml(ch.title)}</span></h3>
        <div class="progress-track"><div class="progress-fill ${stateCls}" style="width:${pct.toFixed(1)}%"></div></div>
        <div class="ch-meta"><span>${escapeHtml(challengeProgressText(ch))}</span><span>${stateLabel}</span></div>
      </article>`;
          })
          .join("");

  const filteredLib = library.filter((c) => categoryFilter === "All" || c.category === categoryFilter);
  const libHtml = filteredLib
    .map((ch) => {
      const pinned = activeIds.has(ch.id);
      const filterBadge =
        ch.metric === "drop_category"
          ? `<span class="lib-meta-chip">${escapeHtml(DROP_FILTER_LABELS[ch.dropFilter])}</span>`
          : ch.syncable
          ? `<span class="lib-meta-chip sync">Pace-Sync</span>`
          : "";
      return `<div class="lib-row ${pinned ? "is-active" : ""}" draggable="${pinned ? "false" : "true"}" data-drag-source="library" data-challenge-id="${escapeHtml(ch.id)}">
        <div class="lib-row-lead">
          <span class="drag-handle ${pinned ? "muted-handle" : ""}" title="${pinned ? "Already on active board" : "Drag to Active Board"}">${iconSvg("grip", 14)}</span>
          <span class="lib-icon-badge">${categoryIconSvg(ch.category, 15)}</span>
          <div class="lib-row-text">
            <div class="lib-row-catline"><span class="ch-cat">${escapeHtml(ch.category)}</span>${filterBadge}</div>
            <strong>${escapeHtml(ch.title)}</strong>
          </div>
        </div>
        <div class="lib-row-actions">
          ${
            ch.configurable
              ? `<button class="pill wake icon-only" type="button" data-config-challenge="${escapeHtml(ch.id)}" title="Customize target before adding">${iconSvg("sliders", 13)}</button>`
              : ""
          }
          ${
            pinned
              ? `<span class="active-state-chip">${iconSvg("check", 12)} Active</span><button class="pill wake icon-only" type="button" data-unpin-challenge="${escapeHtml(ch.id)}" aria-label="Remove from board" title="Remove from active board">${iconSvg("x", 13)}</button>`
              : `<button class="pill wake icon-pill" type="button" data-pin-challenge="${escapeHtml(ch.id)}" title="Add to active board">${iconSvg("plus", 13)}<span>Add</span></button>`
          }
        </div>
      </div>`;
    })
    .join("");

  return { activeHtml, libHtml };
}

export interface SprintStoreOptions {
  storage?: StorageLike | null;
  keys?: { activeSprint: string; challenges: string; sprintHistory: string };
  initialLevel?: number;
}

export interface SprintSyncResult {
  sprintProgress: SprintProgress | null;
  sprintJustCompleted: TargetSprint | null;
  newlyCompletedChallenges: ActiveChallenge[];
}

/**
 * Owns Target Sprint persistence, Sprint History, Active Challenges board, and Planned Map context.
 * Pure Model/Store — zero DOM dependencies.
 */
export class SprintStore {
  public activeSprint: TargetSprint | null;
  public sprintHistory: SprintHistoryEntry[];
  public activeChallenges: ActiveChallenge[];
  public plannedMapContext: PlannedMapContext | null = null;
  public paceProfile: PaceCalibrationProfile | null = null;
  private readonly storage: StorageLike | null;
  private readonly keys: { activeSprint: string; challenges: string; sprintHistory: string };

  constructor(opts: SprintStoreOptions = {}) {
    this.storage = opts.storage ?? null;
    this.keys = opts.keys ?? {
      activeSprint: "ms_active_sprint_v1",
      challenges: "ms_challenges_v1",
      sprintHistory: "ms_sprint_history_v1",
    };

    this.activeSprint = loadJson<TargetSprint | null>(this.storage, this.keys.activeSprint, null);
    const savedHist = loadJson<SprintHistoryEntry[]>(this.storage, this.keys.sprintHistory, []);
    this.sprintHistory = Array.isArray(savedHist) ? savedHist : [];
    const savedCh = loadJson<ActiveChallenge[] | null>(this.storage, this.keys.challenges, null);
    this.activeChallenges = Array.isArray(savedCh)
      ? savedCh.slice(0, SPRINT_CONFIG.maxActiveChallenges)
      : createDefaultChallenges(opts.initialLevel ?? 25);
  }

  public getLibrary(level: number, ctx: ChallengeMobContext = {}): ChallengeTemplate[] {
    const base = buildChallengeLibrary(level, ctx);
    return this.paceProfile?.hasData ? calibrateChallengesToPace(base, this.paceProfile, level) : base;
  }

  public applyPaceSync(pace: PaceCalibrationProfile, level: number, ctx: ChallengeMobContext = {}): boolean {
    if (!pace.hasData) return false;
    this.paceProfile = pace;
    const calibrated = this.getLibrary(level, ctx);
    const byId = new Map(calibrated.map((t) => [t.id, t]));
    this.activeChallenges = this.activeChallenges.map((ch) => {
      if (ch.completed) return ch;
      const updated = byId.get(ch.id);
      if (!updated || !updated.syncable) return ch;
      return {
        ...updated,
        progress: ch.progress,
        secondaryProgress: ch.secondaryProgress,
        completed: false,
        completedAt: null,
        failed: false,
        visitedMaps: ch.visitedMaps,
      };
    });
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
    return true;
  }

  public resetPaceSync(level: number, ctx: ChallengeMobContext = {}): void {
    this.paceProfile = null;
    const defaults = buildChallengeLibrary(level, ctx);
    const byId = new Map(defaults.map((t) => [t.id, t]));
    this.activeChallenges = this.activeChallenges.map((ch) => {
      if (ch.completed) return ch;
      const def = byId.get(ch.id);
      if (!def || !def.syncable) return ch;
      return {
        ...def,
        progress: ch.progress,
        secondaryProgress: ch.secondaryProgress,
        completed: false,
        completedAt: null,
        failed: false,
        visitedMaps: ch.visitedMaps,
      };
    });
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
  }

  public getWeeklySprintCount(now = Date.now()): number {
    const cutoff = now - SPRINT_CONFIG.weekMs;
    return this.sprintHistory.filter((s) => (s.completedAt || 0) >= cutoff).length;
  }

  public setPlannedMapContext(ctx: PlannedMapContext | null): void {
    this.plannedMapContext = ctx;
  }

  public startSprint(sprint: TargetSprint): void {
    this.activeSprint = sprint;
    saveJson(this.storage, this.keys.activeSprint, this.activeSprint);
  }

  public clearSprint(): void {
    this.activeSprint = null;
    saveJson(this.storage, this.keys.activeSprint, null);
  }

  public resetForNewSprint(): void {
    if (this.activeSprint?.completed) {
      this.clearSprint();
    }
    for (const ch of this.activeChallenges) {
      if (!ch.completed && ch.metric !== "weekly_sprints") {
        ch.progress = 0;
        ch.secondaryProgress = 0;
        ch.failed = false;
      }
    }
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
  }

  public clearBoard(): void {
    this.activeChallenges = [];
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
  }

  public rerollSlot(replaceId: string, level: number, ctx: ChallengeMobContext = {}): void {
    const lib = this.getLibrary(level, ctx);
    const usedIds = new Set(this.activeChallenges.map((c) => c.id));
    const pool = lib.filter((c) => !usedIds.has(c.id));
    if (pool.length === 0) return;
    const next = pool[Math.floor(Math.random() * pool.length)];
    this.activeChallenges = this.activeChallenges.map((c) => (c.id === replaceId ? activateChallenge(next) : c));
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
  }

  public rerollAll(level: number, ctx: ChallengeMobContext = {}): void {
    const lib = this.getLibrary(level, ctx);
    const shuffled = [...lib].sort(() => Math.random() - 0.5);
    const count = Math.max(
      SPRINT_CONFIG.defaultBoardSize,
      Math.min(this.activeChallenges.length || SPRINT_CONFIG.defaultBoardSize, SPRINT_CONFIG.maxActiveChallenges)
    );
    this.activeChallenges = shuffled.slice(0, count).map(activateChallenge);
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
  }

  public unpinChallenge(id: string): boolean {
    const before = this.activeChallenges.length;
    this.activeChallenges = this.activeChallenges.filter((c) => c.id !== id);
    if (this.activeChallenges.length === before) return false;
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
    return true;
  }

  public pinCustomChallenge(tpl: ChallengeTemplate): boolean {
    const existingIdx = this.activeChallenges.findIndex((c) => c.id === tpl.id);
    const fresh = activateChallenge(tpl);
    if (existingIdx >= 0) {
      this.activeChallenges[existingIdx] = fresh;
    } else if (this.activeChallenges.length < SPRINT_CONFIG.maxActiveChallenges) {
      this.activeChallenges.push(fresh);
    } else {
      const doneIdx = this.activeChallenges.findIndex((c) => c.completed);
      this.activeChallenges[doneIdx >= 0 ? doneIdx : this.activeChallenges.length - 1] = fresh;
    }
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
    return true;
  }

  public pinChallenge(id: string, level: number, ctx: ChallengeMobContext = {}): boolean {
    if (this.activeChallenges.some((c) => c.id === id)) return false;
    const lib = this.getLibrary(level, ctx);
    const pick = lib.find((c) => c.id === id);
    if (!pick) return false;
    return this.pinCustomChallenge(pick);
  }

  public evaluateAndSync(
    sessionState: Partial<SessionState>,
    effectiveActiveMs: number,
    rates: MeasuredRates,
    now = Date.now(),
    extraCtx: Omit<ChallengeSyncContext, "weeklySprintsCompleted" | "rates"> = {}
  ): SprintSyncResult {
    let sprintJustCompleted: TargetSprint | null = null;
    const sprintProgress = this.activeSprint
      ? evaluateSprintProgress(this.activeSprint, sessionState, effectiveActiveMs, rates)
      : null;

    if (this.activeSprint && sprintProgress?.completed && !this.activeSprint.completed) {
      this.activeSprint.completed = true;
      this.activeSprint.completedAt = now;
      saveJson(this.storage, this.keys.activeSprint, this.activeSprint);
      this.sprintHistory.unshift({
        id: this.activeSprint.id,
        title: this.activeSprint.title,
        completedAt: now,
      });
      if (this.sprintHistory.length > SPRINT_CONFIG.maxHistory) {
        this.sprintHistory.length = SPRINT_CONFIG.maxHistory;
      }
      saveJson(this.storage, this.keys.sprintHistory, this.sprintHistory);
      sprintJustCompleted = this.activeSprint;
    }

    const newlyCompletedChallenges = syncChallengesWithState(
      this.activeChallenges,
      sessionState,
      effectiveActiveMs,
      {
        ...extraCtx,
        rates,
        weeklySprintsCompleted: this.getWeeklySprintCount(now),
      }
    );
    if (newlyCompletedChallenges.length > 0) {
      saveJson(this.storage, this.keys.challenges, this.activeChallenges);
    }

    return { sprintProgress, sprintJustCompleted, newlyCompletedChallenges };
  }
}
