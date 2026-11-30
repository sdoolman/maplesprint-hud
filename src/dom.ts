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
  tabChallenges: HTMLButtonElement;
  tabHistory: HTMLButtonElement;
  tabPlanner: HTMLButtonElement;
  tabSetup: HTMLButtonElement;
  viewHud: HTMLElement;
  viewChallenges: HTMLElement;
  viewHistory: HTMLElement;
  viewPlanner: HTMLElement;
  viewSetup: HTMLElement;
  subTabGuide: HTMLButtonElement;
  subTabBuild: HTMLButtonElement;
  subTabPortfolio: HTMLButtonElement;
  subTabProgress: HTMLButtonElement;
  viewGuide: HTMLElement;
  viewBuild: HTMLElement;
  viewPortfolio: HTMLElement;
  viewProgress: HTMLElement;
  progressRoot: HTMLElement;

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
  hudGoalPopover: HTMLElement;
  quickGoalType: HTMLSelectElement;
  quickGoalValue: HTMLInputElement;
  quickGoalStartBtn: HTMLButtonElement;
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
  netMesosPart: HTMLElement;
  netDropsPart: HTMLElement;
  netSupplyPart: HTMLElement;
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

  // Challenges Board & Library
  challengesActiveZone: HTMLElement;
  challengesLibraryZone: HTMLElement;
  activeChallengesCount: HTMLElement;
  weeklySprintsTag: HTMLElement;
  syncChallengesBtn: HTMLButtonElement;
  resetChallengesSyncBtn: HTMLButtonElement;
  rerollAllChallengesBtn: HTMLButtonElement;
  clearChallengesBtn: HTMLButtonElement;
  challengesActiveList: HTMLElement;
  challengeCategoryFilter: HTMLSelectElement;
  challengeConfigDrawer: HTMLElement;
  challengesLibraryList: HTMLElement;

  // Unified Map & Drop Finder
  finderModeExpBtn: HTMLButtonElement;
  finderModeDropBtn: HTMLButtonElement;
  finderExpWrap: HTMLElement;
  finderDropWrap: HTMLElement;
  dropFinderRoot: HTMLElement;
  guideLevel: HTMLInputElement;
  guideJob: HTMLSelectElement;
  guideSort: HTMLSelectElement;
  guideSearch: HTMLInputElement;
  guideList: HTMLElement;

  // Autonomous Sprints & Studio Timeline
  timelineRoot: HTMLElement;

  // Build & Combat Simulator (R9)
  buildSyncBadge: HTMLElement;
  buildIdentityText: HTMLElement;
  buildSyncHint: HTMLElement;
  buildResetSyncBtn: HTMLButtonElement;
  buildGearDrawerBtn: HTMLButtonElement;
  buildGearDrawer: HTMLElement;
  buildLevelInput: HTMLInputElement;
  buildStrInput: HTMLInputElement;
  buildDexInput: HTMLInputElement;
  buildIntInput: HTMLInputElement;
  buildLukInput: HTMLInputElement;
  buildWaInput: HTMLInputElement;
  buildMaInput: HTMLInputElement;
  buildAccInput: HTMLInputElement;
  buildCritInput: HTMLInputElement;
  buildSkillSelect: HTMLSelectElement;
  buildSkillLvInput: HTMLInputElement;
  buildBuffsRow: HTMLElement;
  buildRangeVal: HTMLElement;
  buildAccVal: HTMLElement;
  buildSpeedVal: HTMLElement;
  buildHpVal: HTMLElement;
  buildMobSearchInput: HTMLInputElement;
  buildMobDatalist: HTMLDataListElement;
  buildAddMobBtn: HTMLButtonElement;
  buildMobSortSelect: HTMLSelectElement;
  buildResetMobsBtn: HTMLButtonElement;
  buildMobsTableBody: HTMLElement;

  // Investment Portfolio (R12)
  pfArmBtn: HTMLButtonElement;
  pfArmStatusTitle: HTMLElement;
  pfArmStatusSub: HTMLElement;
  pfToggleAddBtn: HTMLButtonElement;
  pfAddDrawer: HTMLElement;
  pfAddItemInput: HTMLInputElement;
  pfItemDatalist: HTMLDataListElement;
  pfAddQtyInput: HTMLInputElement;
  pfAddCostInput: HTMLInputElement;
  pfAddMarketInput: HTMLInputElement;
  pfAddSubmitBtn: HTMLButtonElement;
  pfTotalValue: HTMLElement;
  pfTotalCost: HTMLElement;
  pfUnrealizedPl: HTMLElement;
  pfTrendChartWrap: HTMLElement;
  pfPriceSourceTag: HTMLElement;
  pfAllocationWrap: HTMLElement;
  pfTableBody: HTMLElement;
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
