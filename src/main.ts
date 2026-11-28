import { BuildViewController } from "./build-view.js";
import { fetchCatalog } from "./catalog.js";
import { CodecLoader } from "./codec-loader.js";
import {
  AUTO_PAUSE_IDLE_MS,
  DEFAULT_DB,
  JOB_NAMES,
  MAX_CLASSIC_LEVEL,
  base64ToBytes,
  formatCompact,
  formatDuration,
  resolveConsumableUnitCost,
} from "./constants.js";
import { getEl } from "./dom.js";
import {
  ENDPOINT_CONFIG,
  EndpointClient,
  compareSemver,
  fetchLatestRelayVersion,
  fetchWireGuardConf,
  probeEndpoint,
  sanitizeEndpointUrl,
  type EndpointProbeResult,
} from "./endpoint.js";
import { FeedView, ToastView } from "./feed-view.js";
import { recordedRateForMap, renderGuideHtml, renderSplitsHtml } from "./guide.js";
import { createItemIconImg, getIconSource, type IconSourceId } from "./icon-source.js";
import {
  createEmptyMarketCatalog,
  fetchMarketPrices,
  getMarketSource,
  type MarketCatalog,
  type MarketSourceId,
} from "./market-source.js";
import { PipOverlay } from "./pip.js";
import { PortfolioStore } from "./portfolio-store.js";
import { PortfolioViewController } from "./portfolio-view.js";
import { SessionModel } from "./session-model.js";
import {
  SPRINT_CONFIG,
  SPRINT_TEMPLATES,
  SprintStore,
  buildChallengeLibrary,
  createTargetSprint,
  estimateSession,
  renderChallengesTabHtml,
  renderHudChallengesHtml,
} from "./sprints.js";
import type {
  CatalogData,
  ChallengeMobContext,
  MeasuredRates,
  PlannerSubTab,
  SecondaryGoalType,
  ServerMessage,
  SprintCompoundRule,
  SprintGoalType,
  SprintPace,
  TabRoute,
  TargetSprint,
  TelemetryEvent,
} from "./types.js";

const HUD_CONFIG = Object.freeze({
  maxFeedItems: 60,
  renderIntervalMs: 1000,
  defaultGuideLevel: 25,
});

const STORAGE_KEYS = Object.freeze({
  endpoint: "ms_endpoint",
  legacyWorker: "ms_worker",
  db: "ms_db",
  iconSource: "ms_icon_source",
  marketSource: "ms_market_source",
  splits: "ms_map_splits",
  level: "ms_char_level",
  job: "ms_char_job",
  wake: "ms_wake",
  codec: "ms_codec_url",
  activeSprint: "ms_active_sprint_v1",
  challenges: "ms_challenges_v1",
  sprintHistory: "ms_sprint_history_v1",
  portfolio: "ms_portfolio_v1",
});

const SPRINT_TYPE_LABELS: Record<SprintGoalType, string> = {
  exp_pct: "TARGET VALUE (% EXP)",
  time: "TARGET MINUTES",
  kills: "TARGET KILLS",
  mesos: "TARGET MESOS",
  drops: "TARGET DROPS",
  mix: "PRIMARY TIME (MIN)",
};

// --- Strongly-Typed DOM Bindings (zero manual casts) ---
const endpointInput = getEl("endpointUrl");
const connectBtn = getEl("connectBtn");
const dbSourceSelect = getEl("dbSource");
const iconSourceSelect = getEl("iconSource");
const iconSourceNote = getEl("iconSourceNote");
const marketSourceSelect = getEl("marketSource");
const marketSourceStatus = getEl("marketSourceStatus");
const marketSourceNote = getEl("marketSourceNote");
const downloadWgConfBtn = getEl("downloadWgConfBtn");
const wgTunnelStatus = getEl("wgTunnelStatus");
const wgTunnelSub = getEl("wgTunnelSub");
const endpointStatusBadge = getEl("endpointStatusBadge");
const getRelayLink = getEl("getRelayLink");
const outboundIpTag = getEl("outboundIpTag");
const wasmNodeDetail = getEl("wasmNodeDetail");
const softResetBtn = getEl("softResetBtn");
const pipBtn = getEl("pipBtn");
const wakeBtn = getEl("wakeBtn");
const statusDot = getEl("statusDot");
const grindStateBadge = getEl("grindStateBadge");
const mapLine = getEl("mapLine");
const feedEl = getEl("feed");
const eventCountEl = getEl("eventCount");

const tabHud = getEl("tabHud");
const tabChallenges = getEl("tabChallenges");
const tabHistory = getEl("tabHistory");
const tabPlanner = getEl("tabPlanner");
const tabSetup = getEl("tabSetup");
const viewHud = getEl("viewHud");
const viewChallenges = getEl("viewChallenges");
const viewHistory = getEl("viewHistory");
const viewPlanner = getEl("viewPlanner");
const viewSetup = getEl("viewSetup");
const subTabSessions = getEl("subTabSessions");
const subTabGuide = getEl("subTabGuide");
const subTabBuild = getEl("subTabBuild");
const subTabPortfolio = getEl("subTabPortfolio");
const viewSessions = getEl("viewSessions");
const viewGuide = getEl("viewGuide");
const viewBuild = getEl("viewBuild");
const viewPortfolio = getEl("viewPortfolio");
const toastContainer = getEl("toastContainer");

const hudSprintTitle = getEl("hudSprintTitle");
const hudSprintDetail = getEl("hudSprintDetail");
const hudSprintEta = getEl("hudSprintEta");
const hudPlanSprintBtn = getEl("hudPlanSprintBtn");
const hudClearSprintBtn = getEl("hudClearSprintBtn");
const hudSprintTrack = getEl("hudSprintTrack");
const hudSprintBar = getEl("hudSprintBar");
const hudManageChallengesBtn = getEl("hudManageChallengesBtn");
const hudChallengesList = getEl("hudChallengesList");
const feedFiltersEl = getEl("feedFilters");

const sprintMapContextEl = getEl("sprintMapContext");
const sprintTemplatesRow = getEl("sprintTemplatesRow");
const sprintTypeSelect = getEl("sprintTypeSelect");
const sprintValueLabel = getEl("sprintValueLabel");
const sprintValueInput = getEl("sprintValueInput");
const sprintMobField = getEl("sprintMobField");
const sprintMobSelect = getEl("sprintMobSelect");
const sprintPaceSelect = getEl("sprintPaceSelect");
const sprintMixRow = getEl("sprintMixRow");
const sprintCompoundMode = getEl("sprintCompoundMode");
const sprintSecondaryType = getEl("sprintSecondaryType");
const sprintSecondaryValue = getEl("sprintSecondaryValue");
const sprintCalcEstimateEl = getEl("sprintCalcEstimate");
const startSprintBtn = getEl("startSprintBtn");

const challengesActiveZone = getEl("challengesActiveZone");
const challengesLibraryZone = getEl("challengesLibraryZone");
const activeChallengesCount = getEl("activeChallengesCount");
const weeklySprintsTag = getEl("weeklySprintsTag");
const rerollAllChallengesBtn = getEl("rerollAllChallengesBtn");
const clearChallengesBtn = getEl("clearChallengesBtn");
const challengesActiveList = getEl("challengesActiveList");
const challengeCategoryFilter = getEl("challengeCategoryFilter");
const challengesLibraryList = getEl("challengesLibraryList");

const charLevelBadge = getEl("charLevelBadge");
const charJobBadge = getEl("charJobBadge");
const levelExpDetailEl = getEl("levelExpDetail");
const levelPctEl = getEl("levelPct");
const ttlEl = getEl("ttl");
const levelProgressBar = getEl("levelProgressBar");

const xphEl = getEl("xph");
const xph5mEl = getEl("xph5m");
const elapsedEl = getEl("elapsed");
const sessionExpEl = getEl("sessionExp");
const lastExpEl = getEl("lastExp");
const killsEl = getEl("kills");
const lastMobEl = getEl("lastMob");
const killsBreakdownEl = getEl("killsBreakdown");
const kpmEl = getEl("kpm");
const dpmEl = getEl("dpm");
const hpEl = getEl("hp");
const hpSubEl = getEl("hpSub");
const mpEl = getEl("mp");
const mpSubEl = getEl("mpSub");
const mesosEl = getEl("mesos");
const npcValueTagEl = getEl("npcValueTag");
const mesoSubEl = getEl("mesoSub");
const suppliesUsedEl = getEl("suppliesUsed");
const supplySpendTagEl = getEl("supplySpendTag");
const supplySubEl = getEl("supplySub");
const suppliesBreakdownEl = getEl("suppliesBreakdown");
const supplyCostEditorEl = getEl("supplyCostEditor");
const supplyCostLabelEl = getEl("supplyCostLabel");
const supplyCostInputEl = getEl("supplyCostInput");
const supplyCostSaveBtn = getEl("supplyCostSaveBtn");
const supplyCostResetBtn = getEl("supplyCostResetBtn");
const dropsEl = getEl("drops");
const dropSubEl = getEl("dropSub");
const dropsBreakdownEl = getEl("dropsBreakdown");

const guideLevelInput = getEl("guideLevel");
const guideJobSelect = getEl("guideJob");
const guideSortSelect = getEl("guideSort");
const guideSearchInput = getEl("guideSearch");
const guideListEl = getEl("guideList");

const splitMinTimeInput = getEl("splitMinTime");
const splitSortSelect = getEl("splitSort");
const splitSearchInput = getEl("splitSearch");
const splitOnlyKillsCheck = getEl("splitOnlyKills");
const splitsTableBody = getEl("splitsTableBody");
const exportSplitsBtn = getEl("exportSplitsBtn");
const clearSplitsBtn = getEl("clearSplitsBtn");

// --- Models, Services & Views ---
const params = new URLSearchParams(window.location.search);
endpointInput.value =
  params.get("endpoint") ||
  params.get("worker") ||
  localStorage.getItem(STORAGE_KEYS.endpoint) ||
  localStorage.getItem(STORAGE_KEYS.legacyWorker) ||
  ENDPOINT_CONFIG.defaultUrl;

const sessionModel = new SessionModel({
  storage: localStorage,
  keys: { level: STORAGE_KEYS.level, job: STORAGE_KEYS.job, splits: STORAGE_KEYS.splits },
  defaultWgPort: ENDPOINT_CONFIG.defaultWgPort,
});
const state = sessionModel.state;

const sprintStore = new SprintStore({
  storage: localStorage,
  keys: {
    activeSprint: STORAGE_KEYS.activeSprint,
    challenges: STORAGE_KEYS.challenges,
    sprintHistory: STORAGE_KEYS.sprintHistory,
  },
  initialLevel: state.level ?? HUD_CONFIG.defaultGuideLevel,
});

const codecLoader = new CodecLoader();
const feedView = new FeedView(feedEl, feedFiltersEl, HUD_CONFIG.maxFeedItems);
const toastView = new ToastView(toastContainer);
const pipOverlay = new PipOverlay(new URL("../css/pip.css?v=20261121i", import.meta.url).href);

const db: CatalogData = {
  maps: {},
  mobs: {},
  items: {},
  skills: {},
  loaded: false,
  guideMaps: [],
};

const portfolioStore = new PortfolioStore({
  storage: localStorage,
  key: STORAGE_KEYS.portfolio,
});

// --- Character Level & Job Read-Only Badges ---
function guideFilterForJob(jobId: number | null): string {
  if (jobId == null) return "all";
  const id = Number(jobId) || 0;
  if (id >= 230 && id <= 232) return "cleric";
  if (id >= 210 && id <= 212) return "magician_fp";
  if (id >= 220 && id <= 222) return "magician_il";
  if (id >= 100 && id < 200) return "warrior";
  if (id >= 300 && id < 400) return "bowman";
  if (id >= 400 && id < 500) return "thief";
  return "all";
}

function renderCharacterIdentity(): void {
  charLevelBadge.textContent = state.level !== null ? `Lv. ${state.level}` : "Lv. N/A";
  charJobBadge.textContent = state.job === null ? "N/A" : JOB_NAMES[state.job] || `Job #${state.job}`;
}

function syncDetectedCharacterToGuide(levelChanged: boolean, jobChanged: boolean): void {
  if (levelChanged && state.level !== null) {
    guideLevelInput.value = String(state.level);
  }
  if (jobChanged && state.job !== null) {
    guideJobSelect.value = guideFilterForJob(state.job);
  }
  renderCharacterIdentity();
}

renderCharacterIdentity();
guideLevelInput.value = String(state.level ?? HUD_CONFIG.defaultGuideLevel);

// --- Codec & Local Relay Endpoint ---
async function initCodec(): Promise<void> {
  const customCodec = params.get("codec") || localStorage.getItem(STORAGE_KEYS.codec) || "";
  if (params.get("codec")) localStorage.setItem(STORAGE_KEYS.codec, customCodec);

  const candidates: string[] = [];
  if (customCodec.trim()) {
    const clean = customCodec.trim();
    candidates.push(clean.endsWith(".mjs") || clean.endsWith(".js") ? clean : `${clean.replace(/\/+$/, "")}/codec.mjs`);
  }
  candidates.push(new URL("../codec.mjs", import.meta.url).href);

  const loaded = await codecLoader.load(candidates);
  wasmNodeDetail.textContent = loaded.statusLabel;
  wasmNodeDetail.classList.toggle("online", loaded.ready);
}

function ingestRawChunk(flow: string, seq: number, b64Data: string): void {
  if (!codecLoader.state.ready || !b64Data) return;
  const payload = base64ToBytes(b64Data);
  if (payload.length === 0) return;

  state.rawChunksReceived++;
  wgTunnelStatus.textContent = `Active (${state.rawChunksReceived.toLocaleString()} segs)`;
  wgTunnelStatus.classList.add("online");

  const events = codecLoader.feedChunk(flow, seq, payload);
  if (events.length > 0) {
    for (const ev of events) handleEvent(ev);
    render();
  } else if (state.rawChunksReceived === 1 || state.mapId === null) {
    render();
  }
}

let lastWgHandshake: boolean | null = null;
let lastWgActiveFlows: number | null = null;
let latestRelayVersion: string | null = null;

void fetchLatestRelayVersion().then((info) => {
  if (info?.version) {
    latestRelayVersion = info.version;
    void refreshEndpointStatus();
  }
});

function applyEndpointProbeUI(result: EndpointProbeResult): void {
  if (!result.ok && result.invalid) {
    lastWgHandshake = null;
    lastWgActiveFlows = null;
    endpointStatusBadge.textContent = result.error;
    endpointStatusBadge.classList.remove("online");
    connectBtn.disabled = true;
    connectBtn.textContent = "Invalid URL";
    return;
  }
  if (result.ok) {
    const st = result.status;
    const runningVer = st.version && st.version !== "dev" ? st.version : null;
    const updateAvailable = Boolean(latestRelayVersion && (!runningVer || compareSemver(runningVer, latestRelayVersion) < 0));
    if (updateAvailable && latestRelayVersion) {
      endpointStatusBadge.textContent = `ONLINE (${runningVer ?? "legacy"} → Update ${latestRelayVersion})`;
      getRelayLink.textContent = `Update ${latestRelayVersion} ↗`;
      getRelayLink.title = `Download newer relay ${latestRelayVersion} (currently running ${runningVer ?? "pre-versioned binary"})`;
    } else if (runningVer) {
      endpointStatusBadge.textContent = `ONLINE (${runningVer} · Up to date)`;
      getRelayLink.textContent = "Get Relay ↗";
    } else {
      endpointStatusBadge.textContent = `ONLINE (${st.mode || "relay"})`;
      getRelayLink.textContent = "Get Relay ↗";
    }
    endpointStatusBadge.classList.add("online");
    connectBtn.disabled = false;
    connectBtn.textContent = endpointClient.isOpen() ? "Reconnect Endpoint" : "Connect Endpoint";
    connectBtn.title = "Connect to local endpoint WebSocket";

    if (typeof st.wg_port === "number" && st.wg_port > 0) {
      state.observedWgPort = st.wg_port;
    }
    if (st.outbound_ip) outboundIpTag.textContent = `Outbound NIC: ${st.outbound_ip} (No-Loop)`;

    const hasHandshake = Boolean(st.wg_handshake);
    const ageSec = typeof st.wg_handshake_age_sec === "number" ? st.wg_handshake_age_sec : -1;
    const activeFlows = typeof st.active_flows === "number" ? st.active_flows : null;
    const pkts = typeof st.packets_relayed === "number" ? st.packets_relayed : 0;
    lastWgHandshake = hasHandshake;
    lastWgActiveFlows = activeFlows;

    if (hasHandshake) {
      const ageLabel = ageSec >= 0 ? `${ageSec}s ago` : "live";
      wgTunnelStatus.textContent = `Handshake OK (${ageLabel})`;
      wgTunnelStatus.classList.add("online");
      if (activeFlows !== null && activeFlows > 0) {
        wgTunnelSub.textContent = `${activeFlows} game flow${activeFlows === 1 ? "" : "s"} · ${pkts.toLocaleString()} pkts`;
      } else if (activeFlows === 0) {
        wgTunnelSub.textContent = "0 game flows — Launch game or CC once";
      } else if (pkts > 0) {
        wgTunnelSub.textContent = `${pkts.toLocaleString()} pkts relayed`;
      } else {
        wgTunnelSub.textContent = "Tunnel live — Launch game or CC once";
      }
    } else if (ageSec > 0) {
      wgTunnelStatus.textContent = `Handshake Stale (${ageSec}s ago)`;
      wgTunnelStatus.classList.remove("online");
      wgTunnelSub.textContent = "Reactivate WG or re-download MapleSprint.conf";
    } else {
      wgTunnelStatus.textContent = `No Handshake (:${state.observedWgPort})`;
      wgTunnelStatus.classList.remove("online");
      wgTunnelSub.textContent = "Re-download & activate MapleSprint.conf";
    }
    return;
  }

  lastWgHandshake = null;
  lastWgActiveFlows = null;
  if (endpointClient.isOpen()) {
    endpointStatusBadge.textContent = "Connected (Active)";
    endpointStatusBadge.classList.add("online");
    connectBtn.disabled = false;
    connectBtn.textContent = "Reconnect Endpoint";
  } else {
    endpointStatusBadge.textContent = "Offline — Start relay";
    endpointStatusBadge.classList.remove("online");
    wgTunnelStatus.textContent = "Waiting for Relay…";
    wgTunnelStatus.classList.remove("online");
    wgTunnelSub.textContent = "Start Relay before activating WireGuard";
    connectBtn.disabled = true;
    connectBtn.textContent = "Endpoint Offline";
    connectBtn.title = "Start the endpoint relay binary first";
  }
}

async function refreshEndpointStatus(): Promise<void> {
  applyEndpointProbeUI(await probeEndpoint(endpointInput.value));
}

const endpointClient = new EndpointClient({
  onOpen() {
    statusDot.textContent = "LIVE";
    statusDot.className = "pill live";
    endpointStatusBadge.textContent = "ONLINE (Connected)";
    endpointStatusBadge.classList.add("online");
    if (state.mapId === null) mapLine.textContent = "Connected — waiting for WireGuard game traffic...";
  },
  onClose() {
    statusDot.textContent = "OFFLINE";
    statusDot.className = "pill offline";
    if (state.mapId === null) mapLine.textContent = "Not connected";
  },
  onError(reason) {
    statusDot.textContent = "ERROR";
    statusDot.className = "pill offline";
    endpointStatusBadge.textContent = reason;
    endpointStatusBadge.classList.remove("online");
  },
  onMessage(rawJson) {
    handleServerMessage(rawJson);
  },
});

function connectToEndpoint(): void {
  const check = sanitizeEndpointUrl(endpointInput.value);
  if (!check.ok) {
    endpointStatusBadge.textContent = check.error;
    endpointStatusBadge.classList.remove("online");
    return;
  }
  localStorage.setItem(STORAGE_KEYS.endpoint, check.httpBase);
  localStorage.setItem(STORAGE_KEYS.db, dbSourceSelect.value || DEFAULT_DB);
  void refreshEndpointStatus();
  endpointClient.connect(check.httpBase);
}

downloadWgConfBtn.addEventListener("click", async () => {
  const text = await fetchWireGuardConf(endpointInput.value, state.observedWgPort);
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "MapleSprint.conf";
  a.click();
});

async function loadCatalog(): Promise<void> {
  const dbStatus = getEl("dbStatus");
  dbStatus.textContent = "Loading...";
  try {
    const loaded = await fetchCatalog(dbSourceSelect.value || DEFAULT_DB);
    db.maps = loaded.maps;
    db.mobs = loaded.mobs;
    db.items = loaded.items;
    db.skills = loaded.skills;
    db.guideMaps = loaded.guideMaps;
    db.loaded = true;
    dbStatus.textContent = `${Object.keys(db.maps).length} maps · ${Object.keys(db.mobs).length} mobs · ${Object.keys(db.items).length} items · ${Object.keys(db.skills).length} skills`;
    render();
    renderGuide();
    renderSplitsTable();
    renderSessionsPlanner();
    renderChallenges();
    buildView.syncFromSnapshot();
    buildView.render();
    portfolioView.render();
  } catch {
    dbStatus.textContent = "DB error";
  }
}

// --- HUD View Renderers ---
function renderBreakdownChips<T>(
  container: HTMLElement,
  entries: readonly T[],
  formatEntry: (entry: T) => string
): void {
  container.replaceChildren();
  for (const entry of entries.slice(0, 4)) {
    const chip = document.createElement("span");
    chip.className = "breakdown-chip";
    chip.textContent = formatEntry(entry);
    container.append(chip);
  }
}

function renderCombatAndVitals(activeSec: number): void {
  killsEl.textContent = String(state.kills);
  if (state.lastMobId !== null) {
    const mob = db.mobs[state.lastMobId];
    lastMobEl.textContent = `Last: ${mob ? `${mob.name} (Lv.${mob.level ?? "?"})` : `Mob #${state.lastMobId}`}`;
  } else {
    lastMobEl.textContent = "No kills yet";
  }

  const mobEntries = Object.entries(state.killsByMob)
    .map(([id, info]) => ({ id: Number(id), count: info.count }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count);
  renderBreakdownChips(killsBreakdownEl, mobEntries, (e) => {
    const mob = db.mobs[e.id];
    const label = mob ? mob.name : e.id === 0 ? "Other" : `Mob #${e.id}`;
    return `${label} ×${e.count}`;
  });

  kpmEl.textContent = state.startTs ? ((state.kills * 60) / activeSec).toFixed(1) : "0.0";
  dpmEl.textContent =
    state.startTs && state.damageDealt > 0
      ? `${Math.round((state.damageDealt * 60) / activeSec).toLocaleString()} dmg/m`
      : "0 dmg/m";

  hpEl.textContent =
    state.hp !== null ? (state.maxHp ? `${state.hp.toLocaleString()}/${state.maxHp.toLocaleString()}` : String(state.hp)) : "--";
  hpSubEl.textContent = `${state.damageTaken.toLocaleString()} dmg taken`;

  mpEl.textContent =
    state.mp !== null ? (state.maxMp ? `${state.mp.toLocaleString()}/${state.maxMp.toLocaleString()}` : String(state.mp)) : "--";
}

let marketCatalog: MarketCatalog = createEmptyMarketCatalog("none");
const marketProxyBase = params.get("marketProxy") || "https://maplesprint-hub.sdoolman.workers.dev";

async function loadMarketCatalog(sourceId: MarketSourceId): Promise<void> {
  const desc = getMarketSource(sourceId);
  marketSourceSelect.value = desc.id;
  marketSourceNote.textContent = desc.note;
  if (desc.id === "none") {
    marketCatalog = createEmptyMarketCatalog("none", "Disabled");
    marketSourceStatus.textContent = marketCatalog.statusText;
    render();
    portfolioView.render();
    return;
  }
  marketSourceStatus.textContent = "Loading…";
  marketCatalog = await fetchMarketPrices(desc.id, marketProxyBase);
  marketSourceStatus.textContent = marketCatalog.statusText;
  render();
  portfolioView.render();
}

const initialMarketSource = getMarketSource(localStorage.getItem(STORAGE_KEYS.marketSource)).id;
marketSourceSelect.addEventListener("change", () => {
  const src = getMarketSource(marketSourceSelect.value);
  localStorage.setItem(STORAGE_KEYS.marketSource, src.id);
  void loadMarketCatalog(src.id);
});

let editingSupplyItemId: number | null = null;

function openSupplyCostEditor(itemId: number): void {
  editingSupplyItemId = itemId;
  const it = db.items[itemId];
  const currentCost = resolveConsumableUnitCost(itemId, state.customItemCosts, marketCatalog.byGameId);
  supplyCostLabelEl.textContent = `${it ? it.name : `Item #${itemId}`}:`;
  supplyCostInputEl.value = String(currentCost);
  supplyCostEditorEl.classList.remove("hidden");
  supplyCostInputEl.focus();
  supplyCostInputEl.select();
}

function closeSupplyCostEditor(): void {
  editingSupplyItemId = null;
  supplyCostEditorEl.classList.add("hidden");
}

supplyCostSaveBtn.addEventListener("click", () => {
  if (editingSupplyItemId === null) return;
  const val = Math.max(0, Math.round(Number(supplyCostInputEl.value) || 0));
  sessionModel.setCustomItemCost(editingSupplyItemId, val, marketCatalog.byGameId);
  closeSupplyCostEditor();
  render();
});

supplyCostResetBtn.addEventListener("click", () => {
  if (editingSupplyItemId === null) return;
  sessionModel.setCustomItemCost(editingSupplyItemId, null, marketCatalog.byGameId);
  closeSupplyCostEditor();
  render();
});

supplyCostInputEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") supplyCostSaveBtn.click();
  else if (ev.key === "Escape") closeSupplyCostEditor();
});

let activeIconSource: IconSourceId = getIconSource(localStorage.getItem(STORAGE_KEYS.iconSource)).id;
iconSourceSelect.value = activeIconSource;
iconSourceNote.textContent = getIconSource(activeIconSource).disclaimer;
iconSourceSelect.addEventListener("change", () => {
  const src = getIconSource(iconSourceSelect.value);
  activeIconSource = src.id;
  localStorage.setItem(STORAGE_KEYS.iconSource, src.id);
  iconSourceNote.textContent = src.disclaimer;
  render();
  portfolioView.render();
});

const buildView = new BuildViewController({
  getCatalog: () => db,
  getCharBuild: () => state.charBuild,
  getFallbackLevel: () => state.level,
  getFallbackJob: () => state.job,
  getFallbackMaxHp: () => state.maxHp,
});

const portfolioView = new PortfolioViewController({
  store: portfolioStore,
  getCatalog: () => db,
  getMarketCatalog: () => marketCatalog,
  getMarketProxyBase: () => marketProxyBase,
  getIconSource: () => activeIconSource,
  onToast: (title, msg) => toastView.show(title, msg),
});

function renderInventory(activeSec: number): void {
  const grossMesos = state.mesos + state.npcLootValue;
  const supplyCost = sessionModel.getSupplyCost(marketCatalog.byGameId);
  const netMesos = grossMesos - supplyCost;
  const netPerHr = state.startTs ? Math.round((netMesos * 3600) / activeSec) : 0;

  mesosEl.textContent = netMesos < 0 ? `-${Math.abs(netMesos).toLocaleString()}` : netMesos.toLocaleString();
  mesosEl.classList.toggle("neg", netMesos < 0);
  mesosEl.classList.toggle("gold", netMesos >= 0);
  npcValueTagEl.textContent =
    supplyCost > 0
      ? `Gross +${formatCompact(grossMesos)} · -${formatCompact(supplyCost)}`
      : `Gross +${formatCompact(grossMesos)}`;
  npcValueTagEl.title = `Looted: ${state.mesos.toLocaleString()} · NPC Drops: +${state.npcLootValue.toLocaleString()} · Supplies: -${supplyCost.toLocaleString()}`;
  mesoSubEl.textContent = `${netPerHr < 0 ? `-${Math.abs(netPerHr).toLocaleString()}` : netPerHr.toLocaleString()} net / hr`;

  dropsEl.textContent = state.drops.toLocaleString();
  const dropEntries = Object.entries(state.dropsByItem)
    .map(([id, qty]) => ({ id: Number(id), qty: Number(qty) || 0 }))
    .filter((e) => e.qty > 0)
    .sort((a, b) => b.qty - a.qty);
  if (dropEntries.length > 0) {
    dropSubEl.textContent = `${dropEntries.length} type${dropEntries.length === 1 ? "" : "s"} · +${formatCompact(state.npcLootValue)} NPC`;
  } else {
    dropSubEl.textContent = "No drops yet";
  }
  dropsBreakdownEl.replaceChildren();
  for (const entry of dropEntries.slice(0, 4)) {
    const it = db.items[entry.id];
    const chip = document.createElement("span");
    chip.className = "breakdown-chip";
    const icon = createItemIconImg(entry.id, activeIconSource);
    if (icon) chip.append(icon);
    chip.append(document.createTextNode(`${it ? it.name : `Item #${entry.id}`} ×${entry.qty}`));
    dropsBreakdownEl.append(chip);
  }

  // R11: Supplies Used breakdown + click-to-edit unit cost
  suppliesUsedEl.textContent = state.consumablesUsed.toLocaleString();
  supplySpendTagEl.textContent = supplyCost > 0 ? `-${formatCompact(supplyCost)} mesos` : "-0 mesos";
  const supplyEntries = Object.entries(state.consumedByItem)
    .map(([id, qty]) => {
      const numId = Number(id);
      const q = Number(qty) || 0;
      const unitCost = resolveConsumableUnitCost(numId, state.customItemCosts, marketCatalog.byGameId);
      return { id: numId, qty: q, totalCost: unitCost * q };
    })
    .filter((e) => e.qty > 0)
    .sort((a, b) => b.totalCost - a.totalCost || b.qty - a.qty);
  if (supplyEntries.length > 0) {
    supplySubEl.textContent = "Click any item to edit unit price";
  } else {
    supplySubEl.textContent = "No consumables used";
  }

  suppliesBreakdownEl.replaceChildren();
  for (const entry of supplyEntries.slice(0, 5)) {
    const it = db.items[entry.id];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "breakdown-chip editable";
    btn.title = "Click to set custom unit cost (mesos)";
    const icon = createItemIconImg(entry.id, activeIconSource);
    if (icon) btn.append(icon);
    const costLabel = entry.totalCost > 0 ? ` · ${formatCompact(entry.totalCost)}` : " · Set price";
    btn.append(document.createTextNode(`${it ? it.name : `Item #${entry.id}`} ×${entry.qty}${costLabel} ✎`));
    btn.addEventListener("click", () => openSupplyCostEditor(entry.id));
    suppliesBreakdownEl.append(btn);
  }
}

function getChallengeMobContext(): ChallengeMobContext {
  if (sprintStore.plannedMapContext?.mobs?.length) {
    const top = sprintStore.plannedMapContext.mobs[0];
    return { mobId: top.id ?? null, mobName: top.name ?? null };
  }
  if (state.lastMobId != null && db.mobs[state.lastMobId]) {
    return { mobId: state.lastMobId, mobName: db.mobs[state.lastMobId].name };
  }
  return {};
}

function getEffectiveGuideLevel(): number {
  return (
    state.level ??
    Math.max(1, Math.min(MAX_CLASSIC_LEVEL, Number(guideLevelInput.value) || HUD_CONFIG.defaultGuideLevel))
  );
}

function renderChallenges(): void {
  const lib = buildChallengeLibrary(getEffectiveGuideLevel(), getChallengeMobContext());
  const weeklyCount = sprintStore.getWeeklySprintCount();
  activeChallengesCount.textContent = `${sprintStore.activeChallenges.length} / ${SPRINT_CONFIG.maxActiveChallenges} active`;
  weeklySprintsTag.textContent = `${weeklyCount} sprint${weeklyCount === 1 ? "" : "s"} this week`;
  hudChallengesList.innerHTML = renderHudChallengesHtml(sprintStore.activeChallenges);
  if (!viewChallenges.classList.contains("hidden")) {
    const { activeHtml, libHtml } = renderChallengesTabHtml(
      sprintStore.activeChallenges,
      lib,
      challengeCategoryFilter.value || "All"
    );
    challengesActiveList.innerHTML = activeHtml;
    challengesLibraryList.innerHTML = libHtml;
  }
}

function renderActiveSprintAndChallenges(effectiveActiveMs: number, rates: MeasuredRates): void {
  const { sprintProgress, sprintJustCompleted, newlyCompletedChallenges } = sprintStore.evaluateAndSync(
    state,
    effectiveActiveMs,
    rates
  );

  if (sprintStore.activeSprint && sprintProgress) {
    const mapSuffix = sprintStore.activeSprint.mapName ? ` @ ${sprintStore.activeSprint.mapName}` : "";
    hudSprintTitle.textContent = `${sprintStore.activeSprint.title}${mapSuffix}`;
    hudSprintDetail.textContent = sprintProgress.summaryLabel;
    hudSprintEta.textContent = sprintProgress.etaLabel;
    hudSprintTrack.classList.remove("hidden");
    hudClearSprintBtn.classList.remove("hidden");
    hudSprintBar.style.width = `${sprintProgress.pct.toFixed(1)}%`;
    hudSprintBar.classList.toggle("done", sprintProgress.completed);
    if (sprintJustCompleted) {
      toastView.show("🎯 Sprint Complete!", `${sprintJustCompleted.title}${mapSuffix}`);
      feedView.add(`Sprint Complete: ${sprintJustCompleted.title}${mapSuffix}`, "challenges", true);
    }
  } else {
    hudSprintTitle.textContent = "No target active";
    hudSprintDetail.textContent = "Plan a target session or start grinding freely.";
    hudSprintEta.textContent = "No target";
    hudSprintTrack.classList.add("hidden");
    hudClearSprintBtn.classList.add("hidden");
    hudSprintBar.style.width = "0%";
    hudSprintBar.classList.remove("done");
  }

  for (const ch of newlyCompletedChallenges) {
    toastView.show("🏆 Challenge Complete!", ch.title);
    feedView.add(`Challenge Complete: ${ch.title}`, "challenges", true);
  }
  renderChallenges();
}

function render(): void {
  const now = Date.now();
  const isGrinding = state.lastActiveTs !== null && now - state.lastActiveTs <= AUTO_PAUSE_IDLE_MS;
  if (isGrinding) {
    grindStateBadge.textContent = "ACTIVE";
    grindStateBadge.className = "pill active-state";
  } else if (state.startTs) {
    grindStateBadge.textContent = "PAUSED";
    grindStateBadge.className = "pill paused";
  } else {
    grindStateBadge.textContent = "STANDBY";
    grindStateBadge.className = "pill";
  }

  const pendingDelta = isGrinding && state.lastActiveTs ? Math.max(0, now - state.lastActiveTs) : 0;
  const effectiveActiveMs = state.activeMs + pendingDelta;
  const activeSec = Math.max(effectiveActiveMs / 1000, 1);

  sessionExpEl.textContent = state.sessionExp.toLocaleString();
  lastExpEl.textContent =
    state.lastExp < 0 ? `${state.lastExp.toLocaleString()} (Death loss)` : `+${state.lastExp.toLocaleString()} last gain`;

  const xphVal = state.startTs ? Math.max(0, Math.floor((state.sessionExp * 3600) / activeSec)) : 0;
  const rolling5m = sessionModel.computeRolling5mXph(now);
  xphEl.textContent = xphVal.toLocaleString();
  xph5mEl.textContent = `5m: ${formatCompact(rolling5m)}/h`;
  elapsedEl.textContent = `${formatDuration(effectiveActiveMs)} active`;

  renderCombatAndVitals(activeSec);
  renderInventory(activeSec);

  renderCharacterIdentity();
  const prog = sessionModel.computeLevelProgress(rolling5m > 0 ? rolling5m : xphVal);
  levelExpDetailEl.textContent = prog.expDetail;
  levelPctEl.textContent = prog.pctLabel;
  levelProgressBar.style.width = `${prog.pct.toFixed(2)}%`;
  ttlEl.textContent = prog.etaLabel;

  let currentMapName = "";
  if (state.mapId !== null) {
    const m = db.maps[state.mapId];
    currentMapName = m ? m.name : `Map #${state.mapId}`;
    mapLine.textContent = `${m ? `${m.name} (${m.street})` : `Map #${state.mapId}`} • Ch. ${state.ch ?? "?"}`;
  } else if (endpointClient.isOpen()) {
    if (lastWgHandshake === false) {
      mapLine.textContent = "WireGuard disconnected — Download & activate MapleSprint.conf in Setup";
    } else if (state.rawChunksReceived > 0) {
      mapLine.textContent = `Live stream active (${state.rawChunksReceived.toLocaleString()} segs) — Change map or Ch. once to sync character & map`;
    } else if (lastWgHandshake === true && lastWgActiveFlows === 0) {
      mapLine.textContent = "WireGuard handshake OK — Launch game or Change Channel (CC) once to attach";
    } else {
      mapLine.textContent = "Connected — waiting for WireGuard game traffic...";
    }
  } else {
    mapLine.textContent = "Not connected";
  }
  eventCountEl.textContent = `${state.events.toLocaleString()} events`;

  if (!viewHistory.classList.contains("hidden")) {
    const liveSplitMs =
      state.currentSplit && isGrinding ? (state.currentSplit.active_ms || 0) + pendingDelta : null;
    renderSplitsTable(liveSplitMs);
  }

  renderActiveSprintAndChallenges(effectiveActiveMs, {
    xph: rolling5m > 0 ? rolling5m : xphVal,
    kpm: state.startTs ? (state.kills * 60) / activeSec : 0,
    mph: state.startTs ? ((state.mesos + state.npcLootValue) * 3600) / activeSec : 0,
    dpm: state.startTs ? (state.drops * 60) / activeSec : 0,
  });

  pipOverlay.update({
    xphVal,
    rolling5m,
    level: state.level,
    pct: prog.pct,
    etaText: prog.etaLabel,
    isGrinding,
    mapName: currentMapName,
  });
}

// --- Event Ingestion ---
function handleEvent(ev: TelemetryEvent): void {
  const res = sessionModel.applyEvent(ev, db, marketCatalog.byGameId);
  if (res.levelChanged || res.jobChanged) {
    syncDetectedCharacterToGuide(res.levelChanged, res.jobChanged);
    buildView.syncFromSnapshot();
  }
  if (res.buildUpdated) {
    buildView.syncFromSnapshot();
    if (!viewPlanner.classList.contains("hidden") && !viewBuild.classList.contains("hidden")) {
      buildView.render();
    }
  }
  if (res.storageTransfer) {
    const applied = portfolioStore.applyStorageTransfer(res.storageTransfer, db.items, marketCatalog.byGameId);
    if (applied) {
      const itName = db.items[res.storageTransfer.itemId]?.name || `Item #${res.storageTransfer.itemId}`;
      const verb = res.storageTransfer.action === "deposit" ? "Deposited" : "Withdrew";
      feedView.add(`Vault: ${verb} ${itName} ×${res.storageTransfer.qty}`, "drops");
      if (!viewPlanner.classList.contains("hidden") && !viewPortfolio.classList.contains("hidden")) {
        portfolioView.render();
      }
    }
  }
  if (res.mpDeltaText) mpSubEl.textContent = res.mpDeltaText;
  for (const item of res.feed) feedView.add(item.text, item.category, Boolean(item.major));
  if (res.splitUpdated && !viewHistory.classList.contains("hidden")) renderSplitsTable();
}

function handleServerMessage(rawJson: string): void {
  let msg: ServerMessage;
  try {
    msg = JSON.parse(rawJson) as ServerMessage;
  } catch {
    return;
  }
  if (msg.type === "raw_chunk") {
    ingestRawChunk(String(msg.flow || "default"), Number(msg.seq) || 0, String(msg.data || ""));
    return;
  }
  if (msg.type === "endpoint_ready") {
    endpointStatusBadge.textContent = "ONLINE (Connected)";
    endpointStatusBadge.classList.add("online");
    return;
  }
  if (msg.type === "init") {
    if (msg.data) {
      const res = sessionModel.applyInit(msg.data);
      syncDetectedCharacterToGuide(res.levelChanged, res.jobChanged);
      if (res.splitsMerged) renderSplitsTable();
      render();
    }
  } else if (msg.type === "events") {
    for (const ev of msg.events || []) handleEvent(ev);
    render();
  } else if (msg.type) {
    handleEvent(msg);
    render();
  }
}

function renderGuide(): void {
  const charLv = Math.max(
    1,
    Math.min(MAX_CLASSIC_LEVEL, Number(guideLevelInput.value) || state.level || HUD_CONFIG.defaultGuideLevel)
  );
  guideListEl.innerHTML = renderGuideHtml({
    loaded: db.loaded,
    guideMaps: db.guideMaps,
    mapSplits: state.mapSplits,
    charLv,
    jobFilter: guideJobSelect.value,
    sortBy: guideSortSelect.value,
    query: guideSearchInput.value,
  });
}

function renderSplitsTable(liveActiveMs: number | null = null): void {
  splitsTableBody.innerHTML = renderSplitsHtml(state.mapSplits, db.maps, {
    mobsDb: db.mobs,
    minTimeSec: Math.max(0, Number(splitMinTimeInput.value) || 0),
    onlyKills: splitOnlyKillsCheck.checked,
    query: splitSearchInput.value,
    sortBy: splitSortSelect.value,
    activeStartedTs: state.currentSplit?.started_ts ?? null,
    liveActiveMs,
  });
}

// --- Sessions Planner Controller ---
function populateSprintMobOptions(): void {
  const prevVal = sprintMobSelect.value;
  sprintMobSelect.replaceChildren();
  const anyOpt = document.createElement("option");
  anyOpt.value = "";
  anyOpt.textContent = "Any monster";
  sprintMobSelect.append(anyOpt);

  const mobs: Array<{ id: number; name: string }> = [];
  const seen = new Set<number>();
  const addMob = (id: number | null | undefined, name: string | undefined): void => {
    if (id == null || seen.has(Number(id))) return;
    seen.add(Number(id));
    mobs.push({ id: Number(id), name: name || `Mob #${id}` });
  };

  if (sprintStore.plannedMapContext?.mobs) {
    for (const m of sprintStore.plannedMapContext.mobs) addMob(m.id, m.name);
  }
  if (state.mapId != null) {
    const mapEntry = db.guideMaps.find((m) => (m.mapId ?? m.id) === state.mapId);
    if (mapEntry?.mobs) {
      for (const m of mapEntry.mobs) addMob(m.id, m.name);
    }
  }
  for (const idStr of Object.keys(state.killsByMob)) {
    const id = Number(idStr);
    if (id > 0) addMob(id, db.mobs[id]?.name);
  }

  for (const m of mobs) {
    const opt = document.createElement("option");
    opt.value = String(m.id);
    opt.textContent = m.name;
    sprintMobSelect.append(opt);
  }
  if ([...sprintMobSelect.options].some((o) => o.value === prevVal)) {
    sprintMobSelect.value = prevVal;
  }
}

let selectedTemplateId: string | null = SPRINT_TEMPLATES[0]?.id ?? null;

function highlightSelectedTemplate(): void {
  for (const btn of sprintTemplatesRow.querySelectorAll("[data-template-id]")) {
    const active = selectedTemplateId !== null && btn.getAttribute("data-template-id") === selectedTemplateId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
}

function buildSprintDraftFromForm(): TargetSprint {
  const type = (sprintTypeSelect.value || "exp_pct") as SprintGoalType;
  const value = Math.max(1, Number(sprintValueInput.value) || 1);
  const mobId = type === "kills" && sprintMobSelect.value ? Number(sprintMobSelect.value) : null;
  const mobName = mobId != null ? sprintMobSelect.selectedOptions[0]?.textContent || db.mobs[mobId]?.name || null : null;
  const mapId = sprintStore.plannedMapContext?.mapId ?? state.mapId ?? null;
  const mapName =
    sprintStore.plannedMapContext?.name ?? (state.mapId != null ? db.maps[state.mapId]?.name || null : null);
  return createTargetSprint({
    type,
    value,
    level: getEffectiveGuideLevel(),
    totalExp: state.totalExp,
    pace: (sprintPaceSelect.value || "balanced") as SprintPace,
    compound: (sprintCompoundMode.value || "any") as SprintCompoundRule,
    secondaryType: (sprintSecondaryType.value || "exp_pct") as SecondaryGoalType,
    secondaryValue: Math.max(1, Number(sprintSecondaryValue.value) || 3),
    mobId,
    mobName,
    mapId,
    mapName,
  });
}

function resolveEstimateRates(): MeasuredRates {
  const live = sessionModel.computeMeasuredRates();
  if (live.xph || live.kpm || live.mph || live.dpm) return live;
  const targetMapId = sprintStore.plannedMapContext?.mapId ?? state.mapId ?? null;
  if (targetMapId != null) {
    const mapXph = recordedRateForMap(state.mapSplits, targetMapId);
    if (mapXph > 0) return { xph: mapXph };
  }
  return {};
}

function updateSprintCalculator(): void {
  const type = (sprintTypeSelect.value || "exp_pct") as SprintGoalType;
  sprintValueLabel.textContent = SPRINT_TYPE_LABELS[type] || "TARGET VALUE";
  sprintMobField.classList.toggle("hidden", type !== "kills");
  sprintMixRow.classList.toggle("hidden", type !== "mix");

  const draft = buildSprintDraftFromForm();
  const est = estimateSession(draft, resolveEstimateRates());
  sprintCalcEstimateEl.replaceChildren();

  const line1 = document.createElement("strong");
  line1.textContent =
    est.estMins !== null
      ? `Est. ~${est.estMins} min · ${est.difficulty} (${draft.title})`
      : `Est. — · ${draft.title}`;
  const line2 = document.createElement("span");
  line2.className = "muted small";
  const levelNote =
    state.level === null && draft.goals.some((g) => g.type === "exp_pct")
      ? ` (preview at Lv.${getEffectiveGuideLevel()} until detected in-game)`
      : "";
  line2.textContent = `${est.splitHint ? `${est.rateSource} — ${est.splitHint}` : est.rateSource}${levelNote}`;
  sprintCalcEstimateEl.append(line1, line2);
}

function renderSessionsPlanner(): void {
  if (sprintTemplatesRow.children.length === 0) {
    for (const tpl of SPRINT_TEMPLATES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pill wake";
      btn.textContent = tpl.name;
      btn.dataset.templateId = tpl.id;
      sprintTemplatesRow.append(btn);
    }
  }
  highlightSelectedTemplate();

  const ctx = sprintStore.plannedMapContext;
  if (ctx) {
    sprintMapContextEl.classList.remove("hidden");
    sprintMapContextEl.replaceChildren();
    const text = document.createElement("span");
    text.textContent = `Planned Map: ${ctx.name} (${ctx.mobs.map((m) => m.name).slice(0, 3).join(", ")})`;
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "pill wake";
    clearBtn.textContent = "✕ Clear Map";
    clearBtn.addEventListener("click", () => {
      sprintStore.setPlannedMapContext(null);
      renderSessionsPlanner();
    });
    sprintMapContextEl.append(text, clearBtn);
  } else {
    sprintMapContextEl.classList.add("hidden");
  }

  populateSprintMobOptions();
  updateSprintCalculator();
}

function launchTargetSprint(sprint: TargetSprint): void {
  softResetSprint();
  sprintStore.startSprint(sprint);
  toastView.show("🎯 Target Sprint Started", sprint.title);
  feedView.add(`Started Target Sprint: ${sprint.title}`, "challenges", true);
  render();
  switchTab("hud");
}

// --- Navigation & UI Event Wiring (Option B: 4 Top Tabs + Planner & Vault Sub-Switch) ---
const TAB_ROUTES: ReadonlyArray<readonly [HTMLElement, HTMLElement, TabRoute]> = [
  [tabHud, viewHud, "hud"],
  [tabChallenges, viewChallenges, "challenges"],
  [tabHistory, viewHistory, "history"],
  [tabPlanner, viewPlanner, "planner"],
  [tabSetup, viewSetup, "setup"],
];

const PLANNER_SUB_ROUTES: ReadonlyArray<readonly [HTMLElement, HTMLElement, PlannerSubTab]> = [
  [subTabSessions, viewSessions, "sessions"],
  [subTabGuide, viewGuide, "guide"],
  [subTabBuild, viewBuild, "build"],
  [subTabPortfolio, viewPortfolio, "portfolio"],
];

let activePlannerSub: PlannerSubTab = "sessions";

function renderActivePlannerSub(): void {
  if (activePlannerSub === "sessions") renderSessionsPlanner();
  if (activePlannerSub === "guide") renderGuide();
  if (activePlannerSub === "build") {
    buildView.syncFromSnapshot();
    buildView.render();
  }
  if (activePlannerSub === "portfolio") portfolioView.render();
}

function switchPlannerSubTab(sub: PlannerSubTab): void {
  activePlannerSub = sub;
  for (const [btn, view, key] of PLANNER_SUB_ROUTES) {
    const active = key === sub;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
    view.classList.toggle("hidden", !active);
  }
  renderActivePlannerSub();
}

function switchTab(tabName: TabRoute, plannerSub?: PlannerSubTab): void {
  for (const [btn, view, key] of TAB_ROUTES) {
    const active = key === tabName;
    btn.classList.toggle("active", active);
    view.classList.toggle("hidden", !active);
  }
  if (tabName === "challenges") renderChallenges();
  if (tabName === "history") renderSplitsTable();
  if (tabName === "planner") {
    if (plannerSub) switchPlannerSubTab(plannerSub);
    else renderActivePlannerSub();
  }
}

tabHud.addEventListener("click", () => switchTab("hud"));
tabChallenges.addEventListener("click", () => switchTab("challenges"));
tabHistory.addEventListener("click", () => switchTab("history"));
tabPlanner.addEventListener("click", () => switchTab("planner"));
tabSetup.addEventListener("click", () => switchTab("setup"));
subTabSessions.addEventListener("click", () => switchPlannerSubTab("sessions"));
subTabGuide.addEventListener("click", () => switchPlannerSubTab("guide"));
subTabBuild.addEventListener("click", () => switchPlannerSubTab("build"));
subTabPortfolio.addEventListener("click", () => switchPlannerSubTab("portfolio"));
pipBtn.addEventListener("click", () => void pipOverlay.toggle(render));

hudPlanSprintBtn.addEventListener("click", () => switchTab("planner", "sessions"));
hudManageChallengesBtn.addEventListener("click", () => switchTab("challenges"));
hudClearSprintBtn.addEventListener("click", () => {
  sprintStore.clearSprint();
  render();
});

sprintTemplatesRow.addEventListener("click", (ev) => {
  const target = ev.target instanceof Element ? ev.target : null;
  const btn = target?.closest("[data-template-id]");
  if (!btn) return;
  const tpl = SPRINT_TEMPLATES.find((t) => t.id === btn.getAttribute("data-template-id"));
  if (!tpl) return;
  selectedTemplateId = tpl.id;
  sprintTypeSelect.value = tpl.type;
  sprintValueInput.value = String(tpl.value);
  sprintPaceSelect.value = tpl.pace || "balanced";
  if (tpl.type === "mix") {
    sprintCompoundMode.value = tpl.compound || "any";
    sprintSecondaryType.value = tpl.secondaryType || "exp_pct";
    sprintSecondaryValue.value = String(tpl.secondaryValue || 3);
  }
  highlightSelectedTemplate();
  updateSprintCalculator();
});

for (const ctrl of [
  sprintTypeSelect,
  sprintValueInput,
  sprintMobSelect,
  sprintPaceSelect,
  sprintCompoundMode,
  sprintSecondaryType,
  sprintSecondaryValue,
]) {
  const onManualEdit = (): void => {
    selectedTemplateId = null;
    highlightSelectedTemplate();
    updateSprintCalculator();
  };
  ctrl.addEventListener("input", onManualEdit);
  ctrl.addEventListener("change", onManualEdit);
}

startSprintBtn.addEventListener("click", () => {
  launchTargetSprint(buildSprintDraftFromForm());
});

guideListEl.addEventListener("click", (ev) => {
  const target = ev.target instanceof Element ? ev.target : null;
  const btn = target?.closest("[data-plan-map-id]");
  if (!btn) return;
  const mapId = Number(btn.getAttribute("data-plan-map-id"));
  const entry = db.guideMaps.find((m) => (m.mapId ?? m.id) === mapId);
  if (!entry) return;
  sprintStore.setPlannedMapContext({ mapId: entry.mapId ?? mapId, name: entry.name, mobs: entry.mobs || [] });
  switchTab("planner", "sessions");
});

challengesActiveList.addEventListener("click", (ev) => {
  const target = ev.target instanceof Element ? ev.target : null;
  const rerollBtn = target?.closest("[data-reroll-challenge]");
  if (rerollBtn) {
    const id = rerollBtn.getAttribute("data-reroll-challenge");
    if (!id) return;
    sprintStore.rerollSlot(id, getEffectiveGuideLevel(), getChallengeMobContext());
    renderChallenges();
    return;
  }
  const unpinBtn = target?.closest("[data-unpin-challenge]");
  if (unpinBtn) {
    const id = unpinBtn.getAttribute("data-unpin-challenge");
    if (!id) return;
    sprintStore.unpinChallenge(id);
    renderChallenges();
  }
});

challengesLibraryList.addEventListener("click", (ev) => {
  const target = ev.target instanceof Element ? ev.target : null;
  const pinBtn = target?.closest("[data-pin-challenge]");
  if (pinBtn) {
    const id = pinBtn.getAttribute("data-pin-challenge");
    if (!id) return;
    sprintStore.pinChallenge(id, getEffectiveGuideLevel(), getChallengeMobContext());
    renderChallenges();
    return;
  }
  const unpinBtn = target?.closest("[data-unpin-challenge]");
  if (unpinBtn) {
    const id = unpinBtn.getAttribute("data-unpin-challenge");
    if (!id) return;
    sprintStore.unpinChallenge(id);
    renderChallenges();
  }
});

// --- Challenges Drag & Drop (Board <-> Library) ---
let draggedChallenge: { id: string; source: "active" | "library" } | null = null;

viewChallenges.addEventListener("dragstart", (ev) => {
  const target = ev.target instanceof Element ? ev.target : null;
  const item = target?.closest("[data-challenge-id][data-drag-source]");
  if (!item) return;
  const id = item.getAttribute("data-challenge-id");
  const src = item.getAttribute("data-drag-source");
  if (!id || (src !== "active" && src !== "library")) return;
  draggedChallenge = { id, source: src };
  item.classList.add("is-dragging");
  if (ev.dataTransfer) {
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", `${src}:${id}`);
  }
});

viewChallenges.addEventListener("dragend", () => {
  draggedChallenge = null;
  for (const el of viewChallenges.querySelectorAll(".is-dragging, .drag-over")) {
    el.classList.remove("is-dragging", "drag-over");
  }
});

function wireChallengeDropZone(
  zoneEl: HTMLElement,
  expectedSource: "active" | "library",
  onDropId: (id: string) => void
): void {
  zoneEl.addEventListener("dragover", (ev) => {
    if (!draggedChallenge || draggedChallenge.source !== expectedSource) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    zoneEl.classList.add("drag-over");
  });
  zoneEl.addEventListener("dragleave", (ev) => {
    const related = ev.relatedTarget instanceof Node ? ev.relatedTarget : null;
    if (!related || !zoneEl.contains(related)) zoneEl.classList.remove("drag-over");
  });
  zoneEl.addEventListener("drop", (ev) => {
    zoneEl.classList.remove("drag-over");
    if (!draggedChallenge || draggedChallenge.source !== expectedSource) return;
    ev.preventDefault();
    const { id } = draggedChallenge;
    draggedChallenge = null;
    onDropId(id);
    renderChallenges();
  });
}

wireChallengeDropZone(challengesActiveZone, "library", (id) => {
  sprintStore.pinChallenge(id, getEffectiveGuideLevel(), getChallengeMobContext());
});

wireChallengeDropZone(challengesLibraryZone, "active", (id) => {
  sprintStore.unpinChallenge(id);
});

rerollAllChallengesBtn.addEventListener("click", () => {
  sprintStore.rerollAll(getEffectiveGuideLevel(), getChallengeMobContext());
  renderChallenges();
});

clearChallengesBtn.addEventListener("click", () => {
  sprintStore.clearBoard();
  renderChallenges();
});

challengeCategoryFilter.addEventListener("change", renderChallenges);

guideLevelInput.addEventListener("input", renderGuide);
guideJobSelect.addEventListener("change", renderGuide);
guideSortSelect.addEventListener("change", renderGuide);
guideSearchInput.addEventListener("input", renderGuide);

splitMinTimeInput.addEventListener("input", () => renderSplitsTable());
splitMinTimeInput.addEventListener("change", () => renderSplitsTable());
splitSortSelect.addEventListener("change", () => renderSplitsTable());
splitSearchInput.addEventListener("input", () => renderSplitsTable());
splitOnlyKillsCheck.addEventListener("change", () => renderSplitsTable());

function softResetSprint(): void {
  sessionModel.softReset();
  sprintStore.resetForNewSprint();
  feedView.clear();
  feedView.add("Started new sprint (live connection & character state preserved)", "general");
  renderSplitsTable();
  render();
}

softResetBtn.addEventListener("click", softResetSprint);

exportSplitsBtn.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state.mapSplits, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `maplesprint-splits-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});

clearSplitsBtn.addEventListener("click", () => {
  sessionModel.clearSplits();
  renderSplitsTable();
  renderGuide();
});

dbSourceSelect.addEventListener("change", () => {
  localStorage.setItem(STORAGE_KEYS.db, dbSourceSelect.value || DEFAULT_DB);
  void loadCatalog();
});

connectBtn.addEventListener("click", () => {
  if (Object.keys(db.mobs).length === 0) void loadCatalog();
  connectToEndpoint();
});

getEl("resetBtn").addEventListener("click", () => {
  sessionModel.hardReset();
  codecLoader.reset();
  feedView.clear();
  mapLine.textContent = endpointClient.isOpen() ? "Connected — waiting for WireGuard game traffic..." : "Not connected";
  render();
});

// --- Wake Lock ---
let wakeLock: WakeLockSentinel | null = null;
let wakeWanted = localStorage.getItem(STORAGE_KEYS.wake) === "1";

function updateWakeUi(): void {
  const active = wakeLock !== null;
  wakeBtn.classList.toggle("active", active);
  wakeBtn.setAttribute("aria-pressed", String(active));
  wakeBtn.textContent = active ? "☀ Awake" : "☀ Wake";
}

async function requestWakeLock(): Promise<void> {
  if (!("wakeLock" in navigator)) {
    wakeBtn.disabled = true;
    wakeBtn.title = "Screen Wake Lock unsupported in this browser";
    return;
  }
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
      updateWakeUi();
    });
  } catch {
    wakeLock = null;
  }
  updateWakeUi();
}

async function releaseWakeLock(): Promise<void> {
  if (wakeLock) {
    try {
      await wakeLock.release();
    } catch {}
    wakeLock = null;
  }
  updateWakeUi();
}

if (!("wakeLock" in navigator)) {
  wakeBtn.disabled = true;
  wakeBtn.title = "Screen Wake Lock unsupported in this browser";
} else if (wakeWanted) {
  void requestWakeLock();
}

wakeBtn.addEventListener("click", async () => {
  if (wakeLock) {
    wakeWanted = false;
    localStorage.setItem(STORAGE_KEYS.wake, "0");
    await releaseWakeLock();
  } else {
    wakeWanted = true;
    localStorage.setItem(STORAGE_KEYS.wake, "1");
    await requestWakeLock();
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && wakeWanted && !wakeLock) void requestWakeLock();
});

// --- Boot ---
setInterval(() => {
  if (state.startTs || state.rawChunksReceived > 0) render();
}, HUD_CONFIG.renderIntervalMs);

setInterval(() => void refreshEndpointStatus(), ENDPOINT_CONFIG.probeIntervalMs);

renderSessionsPlanner();
renderChallenges();
buildView.syncFromSnapshot();
buildView.render();
portfolioView.render();
void loadMarketCatalog(initialMarketSource);
void initCodec();
void loadCatalog();
void refreshEndpointStatus();
if (endpointInput.value.trim()) connectToEndpoint();
