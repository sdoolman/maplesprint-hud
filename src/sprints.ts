import { CLASSIC_EXP_TABLE, MAX_CLASSIC_LEVEL, escapeHtml, formatCompact, formatDuration } from "./constants.js";
import { categoryIconSvg, iconSvg } from "./icons.js";
import { loadJson, saveJson } from "./session-model.js";
import { assertNever } from "./types.js";
import type {
  ActiveChallenge,
  ChallengeMobContext,
  ChallengeTemplate,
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

export function buildChallengeLibrary(level = 25, ctx: ChallengeMobContext = {}): ChallengeTemplate[] {
  const lv = Math.max(1, Math.min(MAX_CLASSIC_LEVEL, Number(level) || 25));
  const reqExp = CLASSIC_EXP_TABLE[lv] || 50_000;
  const exp3 = Math.max(500, Math.round(reqExp * 0.03));
  const exp5 = Math.max(1000, Math.round(reqExp * 0.05));
  const mobName = ctx.mobName || null;
  const mobId = ctx.mobId ?? null;

  const list: ChallengeTemplate[] = [
    { id: "ch_exp_3", category: "EXP", title: "Gain +3% EXP", metric: "exp", target: exp3, unit: "EXP" },
    { id: "ch_exp_5", category: "EXP", title: "Gain +5% EXP", metric: "exp", target: exp5, unit: "EXP" },
    { id: "ch_kills_100", category: "Combat", title: "Slay 100 monsters", metric: "kills", target: 100, unit: "kills" },
    { id: "ch_kills_250", category: "Combat", title: "Slay 250 monsters", metric: "kills", target: 250, unit: "kills" },
  ];
  if (mobId != null && mobName) {
    list.push({
      id: `ch_mob_${mobId}`,
      category: "Combat",
      title: `Hunt 75× ${mobName}`,
      metric: "mob_kills",
      mobId,
      target: 75,
      unit: "kills",
    });
  }
  list.push(
    { id: "ch_mesos_25k", category: "Economy", title: "Earn 25,000 mesos (incl. NPC)", metric: "mesos", target: 25_000, unit: "mesos" },
    { id: "ch_mesos_75k", category: "Economy", title: "Earn 75,000 mesos (incl. NPC)", metric: "mesos", target: 75_000, unit: "mesos" },
    { id: "ch_drops_30", category: "Loot", title: "Collect 30 item drops", metric: "drops", target: 30, unit: "drops" },
    { id: "ch_explore_2", category: "Exploration", title: "Train across 2 hunting maps", metric: "maps", target: 2, unit: "maps" },
    { id: "ch_time_20", category: "Consistency", title: "20 min active grinding", metric: "active_mins", target: 20, unit: "min" },
    { id: "ch_sprints_3", category: "Consistency", title: "Complete 3 sprints this week", metric: "weekly_sprints", target: 3, unit: "sprints" },
    { id: "ch_special_1", category: "Special", title: "Gain 150 kills + 20 drops", metric: "kills_and_drops", target: 150, secondaryTarget: 20, unit: "kills" }
  );
  return list;
}

function activateChallenge(tpl: ChallengeTemplate): ActiveChallenge {
  return { ...tpl, progress: 0, secondaryProgress: 0, completed: false, completedAt: null, visitedMaps: [] };
}

export function createDefaultChallenges(level = 25, ctx: ChallengeMobContext = {}): ActiveChallenge[] {
  const lib = buildChallengeLibrary(level, ctx);
  const picks = ["ch_exp_5", "ch_kills_100", "ch_mesos_25k"];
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

export function syncChallengesWithState(
  challenges: ActiveChallenge[],
  state: Partial<SessionState>,
  effectiveActiveMs: number,
  weeklySprintsCompleted = 0
): ActiveChallenge[] {
  const newlyCompleted: ActiveChallenge[] = [];
  const mapsWithKills = new Set(
    (state.mapSplits || []).filter((s) => (s.kills || 0) > 0 && s.map_id != null).map((s) => s.map_id)
  );
  if (state.mapId != null && (state.kills || 0) > 0) mapsWithKills.add(state.mapId);

  for (const ch of challenges) {
    if (ch.completed) continue;
    switch (ch.metric) {
      case "exp":
        ch.progress = Math.max(0, state.sessionExp || 0);
        break;
      case "kills":
        ch.progress = Math.max(0, state.kills || 0);
        break;
      case "mob_kills":
        ch.progress = Number(state.killsByMob?.[ch.mobId]?.count || 0);
        break;
      case "mesos":
        ch.progress = Math.max(0, (state.mesos || 0) + (state.npcLootValue || 0));
        break;
      case "drops":
        ch.progress = Math.max(0, state.drops || 0);
        break;
      case "maps":
        ch.progress = mapsWithKills.size;
        break;
      case "active_mins":
        ch.progress = Math.floor((effectiveActiveMs || 0) / SPRINT_CONFIG.msPerMin);
        break;
      case "weekly_sprints":
        ch.progress = weeklySprintsCompleted;
        break;
      case "kills_and_drops":
        ch.progress = Math.max(0, state.kills || 0);
        ch.secondaryProgress = Math.max(0, state.drops || 0);
        break;
      default:
        assertNever(ch);
    }

    const done =
      ch.metric === "kills_and_drops"
        ? ch.progress >= ch.target && ch.secondaryProgress >= ch.secondaryTarget
        : ch.progress >= ch.target;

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
  const cur = ch.progress >= 1000 ? formatCompact(ch.progress) : String(ch.progress);
  const tgt = ch.target >= 1000 ? formatCompact(ch.target) : String(ch.target);
  return `${cur} / ${tgt} ${ch.unit || ""}`.trim();
}

export function renderHudChallengesHtml(challenges: ActiveChallenge[]): string {
  if (!challenges || challenges.length === 0) {
    return `<div class="muted small">No active challenges — open Challenges to drag or add goals onto your board.</div>`;
  }
  const visible = challenges.slice(0, SPRINT_CONFIG.maxHudChallengesPreview);
  const extra = challenges.length - visible.length;
  const itemsHtml = visible
    .map((ch) => {
      const pct = challengeProgressPct(ch);
      return `<div class="hud-ch-item ${ch.completed ? "done" : ""}">
        <div class="hud-ch-top">
          <span class="hud-ch-title">${ch.completed ? iconSvg("check", 13, "done-icon") : categoryIconSvg(ch.category, 13)}<span>${escapeHtml(ch.title)}</span></span>
          <span class="hud-ch-val num">${escapeHtml(challengeProgressText(ch))}</span>
        </div>
        <div class="mini-track"><div class="mini-fill ${ch.completed ? "done" : ""}" style="width:${pct.toFixed(1)}%"></div></div>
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
      ? `<div class="drop-empty">Drop challenges here from the Library below, click <strong>+ Add</strong>, or roll a fresh board.</div>`
      : active
          .map((ch) => {
            const pct = challengeProgressPct(ch);
            return `<article class="ch-card ${ch.completed ? "done" : ""}" draggable="true" data-drag-source="active" data-challenge-id="${escapeHtml(ch.id)}">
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
        <div class="progress-track"><div class="progress-fill ${ch.completed ? "done" : ""}" style="width:${pct.toFixed(1)}%"></div></div>
        <div class="ch-meta"><span>${escapeHtml(challengeProgressText(ch))}</span><span>${ch.completed ? "Completed" : "Active"}</span></div>
      </article>`;
          })
          .join("");

  const filteredLib = library.filter((c) => categoryFilter === "All" || c.category === categoryFilter);
  const libHtml = filteredLib
    .map((ch) => {
      const pinned = activeIds.has(ch.id);
      return `<div class="lib-row ${pinned ? "is-active" : ""}" draggable="${pinned ? "false" : "true"}" data-drag-source="library" data-challenge-id="${escapeHtml(ch.id)}">
        <div class="lib-row-lead">
          <span class="drag-handle ${pinned ? "muted-handle" : ""}" title="${pinned ? "Already on active board" : "Drag to Active Board"}">${iconSvg("grip", 14)}</span>
          <span class="lib-icon-badge">${categoryIconSvg(ch.category, 15)}</span>
          <div class="lib-row-text">
            <span class="ch-cat">${escapeHtml(ch.category)}</span>
            <strong>${escapeHtml(ch.title)}</strong>
          </div>
        </div>
        ${
          pinned
            ? `<div class="lib-row-actions"><span class="active-state-chip">${iconSvg("check", 12)} Active</span><button class="pill wake icon-only" type="button" data-unpin-challenge="${escapeHtml(ch.id)}" aria-label="Remove from board" title="Remove from active board">${iconSvg("x", 13)}</button></div>`
            : `<button class="pill wake icon-pill" type="button" data-pin-challenge="${escapeHtml(ch.id)}" title="Add to active board">${iconSvg("plus", 13)}<span>Add</span></button>`
        }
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
      }
    }
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
  }

  public clearBoard(): void {
    this.activeChallenges = [];
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
  }

  public rerollSlot(replaceId: string, level: number, ctx: ChallengeMobContext = {}): void {
    this.activeChallenges = rerollChallenge(this.activeChallenges, replaceId, level, ctx);
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
  }

  public rerollAll(level: number, ctx: ChallengeMobContext = {}): void {
    const lib = buildChallengeLibrary(level, ctx);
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

  public pinChallenge(id: string, level: number, ctx: ChallengeMobContext = {}): boolean {
    if (this.activeChallenges.some((c) => c.id === id)) return false;
    const lib = buildChallengeLibrary(level, ctx);
    const pick = lib.find((c) => c.id === id);
    if (!pick) return false;
    const fresh = activateChallenge(pick);
    if (this.activeChallenges.length < SPRINT_CONFIG.maxActiveChallenges) {
      this.activeChallenges.push(fresh);
    } else {
      const doneIdx = this.activeChallenges.findIndex((c) => c.completed);
      this.activeChallenges[doneIdx >= 0 ? doneIdx : this.activeChallenges.length - 1] = fresh;
    }
    saveJson(this.storage, this.keys.challenges, this.activeChallenges);
    return true;
  }

  public evaluateAndSync(
    sessionState: Partial<SessionState>,
    effectiveActiveMs: number,
    rates: MeasuredRates,
    now = Date.now()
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
      this.getWeeklySprintCount(now)
    );
    if (newlyCompletedChallenges.length > 0) {
      saveJson(this.storage, this.keys.challenges, this.activeChallenges);
    }

    return { sprintProgress, sprintJustCompleted, newlyCompletedChallenges };
  }
}
