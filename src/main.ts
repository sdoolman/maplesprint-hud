import { BuildViewController } from "./build-view.js";
import { fetchCatalog } from "./catalog.js";
import { ChallengesViewController } from "./challenges-view.js";
import { CodecLoader } from "./codec-loader.js";
import {
  AUTO_PAUSE_IDLE_MS,
  DEFAULT_DB,
  JOB_NAMES,
  MAX_CLASSIC_LEVEL,
  base64ToBytes,
  formatCompact,
  formatDuration,
  loadClassicTables,
  resolveConsumableUnitCost,
} from "./constants.js";
import { getEl } from "./dom.js";
import { DropFinderView } from "./drop-finder-view.js";
import { DropHunterStore } from "./drop-hunter.js";
import {
  ENDPOINT_CONFIG,
  EndpointClient,
  buildWireGuardConfFilename,
  compareSemver,
  fetchLatestRelayVersion,
  fetchWireGuardConf,
  probeEndpoint,
  sanitizeEndpointUrl,
  type EndpointProbeResult,
} from "./endpoint.js";
import { downloadTextFile } from "./external-links.js";
import { FeedView, ToastView } from "./feed-view.js";
import { renderGuideHtml } from "./guide.js";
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
import { ProgressViewController } from "./progress-view.js";
import { SessionModel } from "./session-model.js";
import { SprintStore, createTargetSprint } from "./sprints.js";
import { TimelineStore, type ComputedTimeline } from "./timeline-model.js";
import { TimelineView } from "./timeline-view.js";
import type {
  CatalogData,
  ChallengeMobContext,
  MeasuredRates,
  PlannerSubTab,
  ServerMessage,
  SprintGoalType,
  TabRoute,
  TargetSprint,
  TelemetryEvent,
} from "./types.js";

const HUD_CONFIG = Object.freeze({
  maxFeedItems: 60,
  renderIntervalMs: 1000,
  defaultGuideLevel: 25,
  disconnectGraceMs: 10_000,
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
  timeline: "ms_timeline_v1",
  dropHunter: "ms_drop_hunter_v1",
  pipLayout: "ms_pip_layout_v1",
});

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
const subTabGuide = getEl("subTabGuide");
const subTabBuild = getEl("subTabBuild");
const subTabPortfolio = getEl("subTabPortfolio");
const subTabProgress = getEl("subTabProgress");
const viewGuide = getEl("viewGuide");
const viewBuild = getEl("viewBuild");
const viewPortfolio = getEl("viewPortfolio");
const viewProgress = getEl("viewProgress");
const progressRoot = getEl("progressRoot");
const toastContainer = getEl("toastContainer");

const hudSprintTitle = getEl("hudSprintTitle");
const hudSprintDetail = getEl("hudSprintDetail");
const hudSprintEta = getEl("hudSprintEta");
const hudPlanSprintBtn = getEl("hudPlanSprintBtn");
const hudClearSprintBtn = getEl("hudClearSprintBtn");
const hudGoalPopover = getEl("hudGoalPopover");
const quickGoalType = getEl("quickGoalType");
const quickGoalValue = getEl("quickGoalValue");
const quickGoalStartBtn = getEl("quickGoalStartBtn");
const hudSprintTrack = getEl("hudSprintTrack");
const hudSprintBar = getEl("hudSprintBar");
const hudManageChallengesBtn = getEl("hudManageChallengesBtn");
const feedFiltersEl = getEl("feedFilters");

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
const netMesosPartEl = getEl("netMesosPart");
const netDropsPartEl = getEl("netDropsPart");
const netSupplyPartEl = getEl("netSupplyPart");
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

const finderModeExpBtn = getEl("finderModeExpBtn");
const finderModeDropBtn = getEl("finderModeDropBtn");
const finderExpWrap = getEl("finderExpWrap");
const finderDropWrap = getEl("finderDropWrap");
const dropFinderRoot = getEl("dropFinderRoot");
const guideLevelInput = getEl("guideLevel");
const guideJobSelect = getEl("guideJob");
const guideSortSelect = getEl("guideSort");
const guideSearchInput = getEl("guideSearch");
const guideListEl = getEl("guideList");

const timelineRoot = getEl("timelineRoot");

// --- Models, Services & Views ---
const params = new URLSearchParams(window.location.search);
const savedEndpointRaw = localStorage.getItem(STORAGE_KEYS.endpoint) || localStorage.getItem(STORAGE_KEYS.legacyWorker);
// Auto-migrate legacy default 127.0.0.1:8080 -> 127.0.0.1:47821 once so existing users connect seamlessly
const migratedSavedEndpoint =
  savedEndpointRaw && savedEndpointRaw.replace(/\/+$/, "") === ENDPOINT_CONFIG.legacyDefaultUrl
    ? ENDPOINT_CONFIG.defaultUrl
    : savedEndpointRaw;
if (migratedSavedEndpoint === ENDPOINT_CONFIG.defaultUrl && savedEndpointRaw !== migratedSavedEndpoint) {
  localStorage.setItem(STORAGE_KEYS.endpoint, ENDPOINT_CONFIG.defaultUrl);
}
endpointInput.value = params.get("endpoint") || params.get("worker") || migratedSavedEndpoint || ENDPOINT_CONFIG.defaultUrl;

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
const pipOverlay = new PipOverlay(
  new URL("../css/pip.css?v=20261202a", import.meta.url).href,
  undefined,
  localStorage,
  STORAGE_KEYS.pipLayout
);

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

const timelineStore = new TimelineStore({
  storage: localStorage,
  key: STORAGE_KEYS.timeline,
});

const dropHunterStore = new DropHunterStore({
  storage: localStorage,
  key: STORAGE_KEYS.dropHunter,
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
  cancelDisconnectCleanup();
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
let disconnectCleanupTimer: ReturnType<typeof setTimeout> | null = null;

function cancelDisconnectCleanup(): void {
  if (disconnectCleanupTimer !== null) {
    clearTimeout(disconnectCleanupTimer);
    disconnectCleanupTimer = null;
  }
}

function hasLiveSessionState(): boolean {
  return state.mapId !== null || state.startTs !== null || state.rawChunksReceived > 0 || state.hp !== null;
}

function performDisconnectCleanup(): void {
  disconnectCleanupTimer = null;
  if (!hasLiveSessionState()) return;
  const saved = timelineStore.closeActiveSegment();
  sessionModel.hardReset();
  codecLoader.reset();
  feedView.clear();
  feedView.add(
    saved
      ? "Game disconnected — active sprint saved to Timeline & live HUD cleared"
      : "Game disconnected — live HUD cleared",
    "general"
  );
  if (!viewHistory.classList.contains("hidden")) timelineView.render();
  if (!viewPlanner.classList.contains("hidden") && !viewProgress.classList.contains("hidden")) {
    progressView.render();
  }
  render();
}

function scheduleDisconnectCleanup(): void {
  if (disconnectCleanupTimer !== null || !hasLiveSessionState()) return;
  disconnectCleanupTimer = setTimeout(performDisconnectCleanup, HUD_CONFIG.disconnectGraceMs);
}

function handleActiveFlowCount(activeFlows: number | null): void {
  lastWgActiveFlows = activeFlows;
  if (activeFlows === null) return;
  if (activeFlows > 0) {
    cancelDisconnectCleanup();
  } else if (activeFlows === 0) {
    scheduleDisconnectCleanup();
  }
}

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
    handleActiveFlowCount(activeFlows);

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
    scheduleDisconnectCleanup();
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
  const filename = buildWireGuardConfFilename();
  downloadTextFile(filename, text, "text/plain;charset=utf-8");
  toastView.show("WireGuard Config Ready", `Saved ${filename} — import directly into WireGuard.`);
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
    dropFinderView.render();
    timelineView.render();
    renderChallenges();
    buildView.syncFromSnapshot();
    buildView.render();
    portfolioView.render();
    progressView.render();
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
const marketProxyBase = params.get("marketProxy") || "https://maplesprint-hub.stav973.workers.dev";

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
  dropFinderView.render();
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

function exportTimelineCsv(computed: ComputedTimeline): void {
  const header = "Start,End,Map,Channel,ActiveSec,EXP,EXP_Per_Hr,Kills,KPM,Mesos,DropsValue,SupplyCost,NetMesos,Drops";
  const lines = computed.sprints.map((b) => {
    const mapName = b.mapId != null ? (db.maps[b.mapId]?.name || `Map #${b.mapId}`).replace(/"/g, '""') : "Unknown";
    return [
      new Date(b.startTs).toISOString(),
      new Date(b.endTs).toISOString(),
      `"${mapName}"`,
      b.channel ?? "",
      Math.round(b.activeMs / 1000),
      b.exp,
      b.xph,
      b.kills,
      b.kpm,
      b.mesos,
      b.dropsValue,
      b.supplyCost,
      b.netMesos,
      b.drops,
    ].join(",");
  });
  downloadTextFile(
    `maplesprint-sprints-${new Date().toISOString().slice(0, 10)}.csv`,
    [header, ...lines].join("\n"),
    "text/csv;charset=utf-8"
  );
}

const timelineView = new TimelineView(timelineStore, timelineRoot, () => db.maps, {
  onMutate: () => {
    renderGuide();
    renderChallenges();
    if (!viewPlanner.classList.contains("hidden") && !viewProgress.classList.contains("hidden")) {
      progressView.render();
    }
  },
  onExportCsv: exportTimelineCsv,
  onToast: (title, msg) => toastView.show(title, msg),
});

const progressView = new ProgressViewController(progressRoot, {
  timelineStore,
  getCatalog: () => db,
  getLiveLevel: () => state.level,
  getLiveLevelPct: () => sessionModel.computeLevelProgress(0).pct,
  getLiveJobFilter: () => guideFilterForJob(state.job),
  getLiveXph: () => sessionModel.computeMeasuredRates().xph ?? 0,
});

const dropFinderView = new DropFinderView(dropHunterStore, dropFinderRoot, {
  getCatalog: () => db,
  getMarketPrices: () => marketCatalog.byGameId,
  getCombatContext: () => buildView.getCombatContext(),
  onTrackItemHunt: (itemId, itemName) => {
    sprintStore.pinCustomChallenge({
      id: `ch_item_${itemId}`,
      category: "Loot",
      title: `Loot 1× ${itemName}`,
      metric: "specific_item",
      itemId,
      itemName,
      target: 1,
      unit: "item",
      configurable: true,
    });
    renderChallenges();
    toastView.show("🎯 Item Hunt Pinned", `Tracking 1× ${itemName} on your Challenges board.`);
    switchTab("challenges");
  },
  onTrackMobHunt: (mobId, mobName) => {
    sprintStore.pinCustomChallenge({
      id: `ch_mob_${mobId}`,
      category: "Combat",
      title: `Hunt 100× ${mobName}`,
      metric: "mob_kills",
      mobId,
      mobName,
      target: 100,
      unit: "kills",
      configurable: true,
    });
    renderChallenges();
    toastView.show("🎯 Mob Hunt Pinned", `Tracking 100× ${mobName} on your Challenges board.`);
    switchTab("challenges");
  },
});

function renderInventory(activeSec: number): void {
  const bal = sessionModel.getNetBalanceBreakdown(marketCatalog.byGameId, db.items);
  const netPerHr = state.startTs ? Math.round((bal.net * 3600) / activeSec) : 0;

  mesosEl.textContent = bal.net < 0 ? `-${Math.abs(bal.net).toLocaleString()}` : bal.net.toLocaleString();
  mesosEl.classList.toggle("neg", bal.net < 0);
  mesosEl.classList.toggle("gold", bal.net >= 0);
  npcValueTagEl.textContent = bal.hasFmPricing ? "FM+NPC" : "NPC";
  npcValueTagEl.title = `Mesos: +${bal.mesos.toLocaleString()} · Drops (${bal.hasFmPricing ? "FM+NPC" : "NPC"}): +${bal.dropsValue.toLocaleString()} · Supplies: -${bal.supplyCost.toLocaleString()}`;
  netMesosPartEl.textContent = `Mesos +${formatCompact(bal.mesos)}`;
  netDropsPartEl.textContent = `Drops +${formatCompact(bal.dropsValue)}`;
  netSupplyPartEl.textContent = `Supplies -${formatCompact(bal.supplyCost)}`;
  mesoSubEl.textContent = `${netPerHr < 0 ? `-${Math.abs(netPerHr).toLocaleString()}` : netPerHr.toLocaleString()} net / hr`;

  dropsEl.textContent = state.drops.toLocaleString();
  const dropEntries = Object.entries(state.dropsByItem)
    .map(([id, qty]) => ({ id: Number(id), qty: Number(qty) || 0 }))
    .filter((e) => e.qty > 0)
    .sort((a, b) => b.qty - a.qty);
  if (dropEntries.length > 0) {
    dropSubEl.textContent = `${dropEntries.length} type${dropEntries.length === 1 ? "" : "s"} · +${formatCompact(bal.dropsValue)} ${bal.hasFmPricing ? "FM+NPC" : "NPC"}`;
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
  supplySpendTagEl.textContent = bal.supplyCost > 0 ? `-${formatCompact(bal.supplyCost)} mesos` : "-0 mesos";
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

const challengesView = new ChallengesViewController({
  store: sprintStore,
  getCatalog: () => db,
  getMarketPrices: () => marketCatalog.byGameId,
  getEffectiveLevel: getEffectiveGuideLevel,
  getMobContext: getChallengeMobContext,
  getAutoSprintsCount: () => timelineStore.compute().sprints.length,
  getPaceProfile: () => {
    const pace = timelineStore.getPaceProfile();
    if (pace.hasData) return pace;
    const live = sessionModel.computeMeasuredRates();
    if (live.xph || live.kpm) {
      return {
        hasData: true,
        xph: Math.round(live.xph || 0),
        kpm: Number((live.kpm || 0).toFixed(1)),
        netMph: Math.round(live.mph || 0),
        grossMph: Math.round(live.mph || 0),
        dmgPerMin: 0,
        sprintsCount: 0,
      };
    }
    return pace;
  },
  onToast: (title, msg) => toastView.show(title, msg),
});

function renderChallenges(): void {
  challengesView.render();
}

function renderActiveSprintAndChallenges(
  effectiveActiveMs: number,
  rates: MeasuredRates
): {
  bal: ReturnType<SessionModel["getNetBalanceBreakdown"]>;
  sprintProgress: ReturnType<SprintStore["evaluateAndSync"]>["sprintProgress"];
} {
  const bal = sessionModel.getNetBalanceBreakdown(marketCatalog.byGameId, db.items);
  const autoSprintsCount = timelineStore.compute().sprints.length;
  const { sprintProgress, sprintJustCompleted, newlyCompletedChallenges } = sprintStore.evaluateAndSync(
    state,
    effectiveActiveMs,
    rates,
    Date.now(),
    {
      marketPrices: marketCatalog.byGameId,
      catalogItems: db.items,
      netProfit: bal.net,
      grossEarnings: bal.mesos + bal.dropsValue,
      autoSprintsCount,
    }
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
      toastView.show("🎯 Goal Complete!", `${sprintJustCompleted.title}${mapSuffix}`);
      feedView.add(`Goal Complete: ${sprintJustCompleted.title}${mapSuffix}`, "challenges", true);
    }
  } else {
    hudSprintTitle.textContent = "Free Grind (Auto-Sprint)";
    hudSprintDetail.textContent = "Sprints segment automatically on your Timeline — or set a quick goal.";
    hudSprintEta.textContent = "Auto";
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
  return { bal, sprintProgress };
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
      mapLine.textContent = "WireGuard disconnected — Download & import .conf in Setup";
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
    timelineView.render();
  }

  const measuredRates: MeasuredRates = {
    xph: rolling5m > 0 ? rolling5m : xphVal,
    kpm: state.startTs ? (state.kills * 60) / activeSec : 0,
    mph: state.startTs ? ((state.mesos + state.npcLootValue) * 3600) / activeSec : 0,
    dpm: state.startTs ? (state.drops * 60) / activeSec : 0,
  };
  const { bal, sprintProgress } = renderActiveSprintAndChallenges(effectiveActiveMs, measuredRates);
  const activeGoal = sprintStore.activeSprint;

  pipOverlay.update({
    xphVal,
    rolling5m,
    level: state.level,
    pct: prog.pct,
    etaText: prog.etaLabel,
    isGrinding,
    mapName: currentMapName,
    netMesos: bal.net,
    mesos: bal.mesos,
    dropsValue: bal.dropsValue,
    supplyCost: bal.supplyCost,
    kpm: measuredRates.kpm ?? 0,
    kills: state.kills,
    hp: state.hp,
    maxHp: state.maxHp,
    mp: state.mp,
    maxMp: state.maxMp,
    activeMs: effectiveActiveMs,
    goalTitle: activeGoal?.title ?? null,
    goalPct: sprintProgress?.pct ?? null,
    goalEta: sprintProgress?.etaLabel ?? null,
  });
}

// --- Event Ingestion ---
function handleEvent(ev: TelemetryEvent): void {
  const res = sessionModel.applyEvent(ev, db, marketCatalog.byGameId);
  if (res.timelineDelta) {
    const td = res.timelineDelta;
    if (td.mapChanged && td.mapId != null) {
      timelineStore.onMapEnter(td.mapId, td.channel, db.maps, td.ts);
    } else if (td.mapId != null) {
      timelineStore.recordTelemetry(td.mapId, td.channel, db.maps, td, td.ts);
    }
  }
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
  if (res.splitUpdated && !viewHistory.classList.contains("hidden")) timelineView.render();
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
  if (msg.type === "flow_state") {
    const flows = typeof msg.active_flows === "number" ? msg.active_flows : null;
    handleActiveFlowCount(flows);
    render();
    return;
  }
  if (msg.type === "init") {
    if (msg.data) {
      const res = sessionModel.applyInit(msg.data);
      syncDetectedCharacterToGuide(res.levelChanged, res.jobChanged);
      if (res.splitsMerged && !viewHistory.classList.contains("hidden")) timelineView.render();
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
  // Combine legacy splits with non-excluded timeline sprints for recorded EXP/h lookup
  const tlSprints = timelineStore.compute().sprints.map((s) => ({
    map_id: s.mapId ?? 0,
    channel: s.channel,
    started_ts: s.startTs,
    active_ms: s.activeMs,
    exp_gained: s.exp,
    kills: s.kills,
    mesos_gained: s.mesos + s.dropsValue,
    drops: s.drops,
  }));
  guideListEl.innerHTML = renderGuideHtml({
    loaded: db.loaded,
    guideMaps: db.guideMaps,
    mapSplits: tlSprints.length > 0 ? tlSprints : state.mapSplits,
    charLv,
    jobFilter: guideJobSelect.value,
    sortBy: guideSortSelect.value,
    query: guideSearchInput.value,
  });
}

// --- Inline Live HUD Quick Goal Popover ---
function launchQuickGoal(type: Exclude<SprintGoalType, "mix">, value: number, mapId?: number | null, mapName?: string | null): void {
  const sprint: TargetSprint = createTargetSprint({
    type,
    value: Math.max(1, value),
    level: getEffectiveGuideLevel(),
    totalExp: state.totalExp,
    mapId: mapId ?? state.mapId,
    mapName: mapName ?? (state.mapId != null ? db.maps[state.mapId]?.name || null : null),
  });
  sprintStore.startSprint(sprint);
  hudGoalPopover.classList.add("hidden");
  toastView.show("🎯 Goal Set", sprint.title);
  feedView.add(`Goal Set: ${sprint.title}`, "challenges", true);
  render();
}

hudPlanSprintBtn.addEventListener("click", () => {
  hudGoalPopover.classList.toggle("hidden");
});

hudGoalPopover.addEventListener("click", (ev) => {
  const target = ev.target instanceof Element ? ev.target : null;
  const preset = target?.closest<HTMLButtonElement>("[data-quick-goal]");
  if (!preset) return;
  const [gType, gVal] = (preset.dataset.quickGoal || "").split(":");
  if (gType && gVal) {
    launchQuickGoal(gType as Exclude<SprintGoalType, "mix">, Number(gVal));
  }
});

quickGoalStartBtn.addEventListener("click", () => {
  const type = (quickGoalType.value || "exp_pct") as Exclude<SprintGoalType, "mix">;
  const val = Math.max(1, Number(quickGoalValue.value) || 1);
  launchQuickGoal(type, val);
});

// --- Navigation & UI Event Wiring (4 Top Tabs + 3-Way Planner & Vault) ---
const TAB_ROUTES: ReadonlyArray<readonly [HTMLElement, HTMLElement, TabRoute]> = [
  [tabHud, viewHud, "hud"],
  [tabChallenges, viewChallenges, "challenges"],
  [tabHistory, viewHistory, "history"],
  [tabPlanner, viewPlanner, "planner"],
  [tabSetup, viewSetup, "setup"],
];

const PLANNER_SUB_ROUTES: ReadonlyArray<readonly [HTMLElement, HTMLElement, PlannerSubTab]> = [
  [subTabGuide, viewGuide, "guide"],
  [subTabBuild, viewBuild, "build"],
  [subTabPortfolio, viewPortfolio, "portfolio"],
  [subTabProgress, viewProgress, "progress"],
];

let activePlannerSub: PlannerSubTab = "guide";
let finderMode: "exp" | "drop" = "exp";

function setFinderMode(mode: "exp" | "drop"): void {
  finderMode = mode;
  finderModeExpBtn.classList.toggle("active", mode === "exp");
  finderModeDropBtn.classList.toggle("active", mode === "drop");
  finderExpWrap.classList.toggle("hidden", mode !== "exp");
  finderDropWrap.classList.toggle("hidden", mode !== "drop");
  if (mode === "exp") renderGuide();
  else dropFinderView.render();
}

finderModeExpBtn.addEventListener("click", () => setFinderMode("exp"));
finderModeDropBtn.addEventListener("click", () => setFinderMode("drop"));

function renderActivePlannerSub(): void {
  if (activePlannerSub === "guide") {
    if (finderMode === "exp") renderGuide();
    else dropFinderView.render();
  }
  if (activePlannerSub === "build") {
    buildView.syncFromSnapshot();
    buildView.render();
  }
  if (activePlannerSub === "portfolio") portfolioView.render();
  if (activePlannerSub === "progress") progressView.render();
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
  if (tabName === "history") timelineView.render();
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
subTabGuide.addEventListener("click", () => switchPlannerSubTab("guide"));
subTabBuild.addEventListener("click", () => switchPlannerSubTab("build"));
subTabPortfolio.addEventListener("click", () => switchPlannerSubTab("portfolio"));
subTabProgress.addEventListener("click", () => switchPlannerSubTab("progress"));
pipBtn.addEventListener("click", () => void pipOverlay.toggle(render));

hudManageChallengesBtn.addEventListener("click", () => switchTab("challenges"));
hudClearSprintBtn.addEventListener("click", () => {
  sprintStore.clearSprint();
  render();
});

guideListEl.addEventListener("click", (ev) => {
  const target = ev.target instanceof Element ? ev.target : null;
  const btn = target?.closest("[data-plan-map-id]");
  if (!btn) return;
  const mapId = Number(btn.getAttribute("data-plan-map-id"));
  const entry = db.guideMaps.find((m) => (m.mapId ?? m.id) === mapId);
  if (!entry) return;
  sprintStore.setPlannedMapContext({ mapId: entry.mapId ?? mapId, name: entry.name, mobs: entry.mobs || [] });
  launchQuickGoal("exp_pct", 30, entry.mapId ?? mapId, entry.name);
  switchTab("hud");
});

guideLevelInput.addEventListener("input", renderGuide);
guideJobSelect.addEventListener("change", renderGuide);
guideSortSelect.addEventListener("change", renderGuide);
guideSearchInput.addEventListener("input", renderGuide);

function splitSprintNow(): void {
  if (state.mapId != null) {
    timelineStore.splitNow(state.mapId, state.ch, db.maps);
  }
  sessionModel.softReset();
  sprintStore.resetForNewSprint();
  feedView.clear();
  feedView.add("Split sprint boundary on timeline (live connection & character state preserved)", "general");
  if (!viewHistory.classList.contains("hidden")) timelineView.render();
  render();
}

softResetBtn.addEventListener("click", splitSprintNow);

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

void loadClassicTables("./data/classic-tables.json");
renderChallenges();
timelineView.render();
buildView.syncFromSnapshot();
buildView.render();
portfolioView.render();
void loadMarketCatalog(initialMarketSource);
void initCodec();
void loadCatalog();
void refreshEndpointStatus();
if (endpointInput.value.trim()) connectToEndpoint();
