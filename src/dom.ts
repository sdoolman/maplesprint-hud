/**
 * Strongly-typed DOM element registry for MapleSprint HUD.
 * Maps every HTML element ID to its exact DOM subclass so callers never need manual casts.
 */
export interface HudElementMap {
  // Setup & Relay
  endpointUrl: HTMLInputElement;
  connectBtn: HTMLButtonElement;
  dbSource: HTMLSelectElement;
  dbStatus: HTMLElement;
  iconSource: HTMLSelectElement;
  iconSourceNote: HTMLElement;
  marketSource: HTMLSelectElement;
  marketSourceStatus: HTMLElement;
  marketSourceNote: HTMLElement;
  downloadWgConfBtn: HTMLButtonElement;
  wgTunnelStatus: HTMLElement;
  wgTunnelSub: HTMLElement;
  endpointStatusBadge: HTMLElement;
  getRelayLink: HTMLAnchorElement;
  outboundIpTag: HTMLElement;
  wasmNodeDetail: HTMLElement;
  resetBtn: HTMLButtonElement;

  // Header & Navigation
  softResetBtn: HTMLButtonElement;
  pipBtn: HTMLButtonElement;
  wakeBtn: HTMLButtonElement;
  statusDot: HTMLElement;
  grindStateBadge: HTMLElement;
  mapLine: HTMLElement;
  toastContainer: HTMLElement;
  tabHud: HTMLButtonElement;
  tabSessions: HTMLButtonElement;
  tabChallenges: HTMLButtonElement;
  tabGuide: HTMLButtonElement;
  tabHistory: HTMLButtonElement;
  tabSetup: HTMLButtonElement;
  viewHud: HTMLElement;
  viewSessions: HTMLElement;
  viewChallenges: HTMLElement;
  viewGuide: HTMLElement;
  viewHistory: HTMLElement;
  viewSetup: HTMLElement;

  // Live HUD
  charLevelBadge: HTMLElement;
  charJobBadge: HTMLElement;
  levelExpDetail: HTMLElement;
  levelPct: HTMLElement;
  ttl: HTMLElement;
  levelProgressBar: HTMLElement;
  hudSprintTitle: HTMLElement;
  hudSprintDetail: HTMLElement;
  hudSprintEta: HTMLElement;
  hudPlanSprintBtn: HTMLButtonElement;
  hudClearSprintBtn: HTMLButtonElement;
  hudSprintTrack: HTMLElement;
  hudSprintBar: HTMLElement;
  hudManageChallengesBtn: HTMLButtonElement;
  hudChallengesList: HTMLElement;
  feedFilters: HTMLElement;
  feed: HTMLElement;
  eventCount: HTMLElement;
  xph: HTMLElement;
  xph5m: HTMLElement;
  elapsed: HTMLElement;
  sessionExp: HTMLElement;
  lastExp: HTMLElement;
  kills: HTMLElement;
  lastMob: HTMLElement;
  killsBreakdown: HTMLElement;
  kpm: HTMLElement;
  dpm: HTMLElement;
  hp: HTMLElement;
  hpSub: HTMLElement;
  mp: HTMLElement;
  mpSub: HTMLElement;
  mesos: HTMLElement;
  npcValueTag: HTMLElement;
  mesoSub: HTMLElement;
  suppliesUsed: HTMLElement;
  supplySpendTag: HTMLElement;
  supplySub: HTMLElement;
  suppliesBreakdown: HTMLElement;
  supplyCostEditor: HTMLElement;
  supplyCostLabel: HTMLElement;
  supplyCostInput: HTMLInputElement;
  supplyCostSaveBtn: HTMLButtonElement;
  supplyCostResetBtn: HTMLButtonElement;
  drops: HTMLElement;
  dropSub: HTMLElement;
  dropsBreakdown: HTMLElement;

  // Target Sessions Planner
  sprintMapContext: HTMLElement;
  sprintTemplatesRow: HTMLElement;
  sprintTypeSelect: HTMLSelectElement;
  sprintValueLabel: HTMLElement;
  sprintValueInput: HTMLInputElement;
  sprintMobField: HTMLElement;
  sprintMobSelect: HTMLSelectElement;
  sprintPaceSelect: HTMLSelectElement;
  sprintMixRow: HTMLElement;
  sprintCompoundMode: HTMLSelectElement;
  sprintSecondaryType: HTMLSelectElement;
  sprintSecondaryValue: HTMLInputElement;
  sprintCalcEstimate: HTMLElement;
  startSprintBtn: HTMLButtonElement;

  // Challenges Board & Library
  challengesActiveZone: HTMLElement;
  challengesLibraryZone: HTMLElement;
  activeChallengesCount: HTMLElement;
  weeklySprintsTag: HTMLElement;
  rerollAllChallengesBtn: HTMLButtonElement;
  clearChallengesBtn: HTMLButtonElement;
  challengesActiveList: HTMLElement;
  challengeCategoryFilter: HTMLSelectElement;
  challengesLibraryList: HTMLElement;

  // Best Maps
  guideLevel: HTMLInputElement;
  guideJob: HTMLSelectElement;
  guideSort: HTMLSelectElement;
  guideSearch: HTMLInputElement;
  guideList: HTMLElement;

  // Map Log
  splitMinTime: HTMLInputElement;
  splitSort: HTMLSelectElement;
  splitSearch: HTMLInputElement;
  splitOnlyKills: HTMLInputElement;
  splitsTableBody: HTMLElement;
  exportSplitsBtn: HTMLButtonElement;
  clearSplitsBtn: HTMLButtonElement;
}

/**
 * Type-safe DOM lookup backed by `HudElementMap`.
 * Throws fast on boot if an expected HTML element ID is missing.
 */
export function getEl<K extends keyof HudElementMap>(id: K): HudElementMap[K] {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as HudElementMap[K];
}
