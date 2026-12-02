import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { buildGuideIndex, normalizeItems, normalizeMaps, normalizeMonsters, normalizeSkills } from "../web/js/catalog.js";
import { CodecLoader, isCodecModule } from "../web/js/codec-loader.js";
import {
  buildInputFromSnapshot,
  computeAccuracy,
  computeBaseDamageRange,
  computeHitRatePct,
  computeHitsToKillDistribution,
  parseSkillEffect,
  renderSyncedGearHtml,
  simulateAgainstMob,
} from "../web/js/combat-calc.js";
import { CLASSIC_EXP_TABLE, JOB_NAMES, MAX_CLASSIC_LEVEL, base64ToBytes, classifyItemDrop, eligibleJobsForLevel, escapeHtml, formatCompact, formatDuration, matchesDropFilter, minLevelForJob, normalizeJobForLevel, resolveConsumableUnitCost } from "../web/js/constants.js";
import { buildMergedItemCatalog, resolveItemFromQuery, resolveMobFromQuery, searchMergedItems } from "../web/js/catalog-search.js";
import { buildMapLookupUrls, buildMobLookupUrls } from "../web/js/external-links.js";
import { DropHunterStore, buildItemLookupUrls, matchesItemSearch, rankMapsForDrop } from "../web/js/drop-hunter.js";
import { ENDPOINT_CONFIG, buildWireGuardConfFilename, compareSemver, fetchWireGuardConf, probeEndpoint, sanitizeEndpointUrl } from "../web/js/endpoint.js";
import { recordedRateForMap, renderGuideHtml, renderSplitsHtml, scoreMap } from "../web/js/guide.js";
import { ICON_SOURCES, getIconSource, isIconSourceId } from "../web/js/icon-source.js";
import { COZY_ATTRIBUTION, MARKET_SOURCES, getMarketSource, isMarketSourceId, normalizeCozyUsualPrices } from "../web/js/market-source.js";
import { categoryIconSvg, iconSvg } from "../web/js/icons.js";
import { renderItemHistoryExpansionHtml, renderPortfolioAllocationHtml, renderPortfolioTrendSvg } from "../web/js/portfolio-charts.js";
import { PortfolioStore } from "../web/js/portfolio-store.js";
import { computePipWindowSize, reorderPipWidgets, sanitizePipLayoutPrefs } from "../web/js/pip.js";
import { computeExpBetweenLevels, computeLevelingRoadmap, computeLifetimeProgress } from "../web/js/progress-model.js";
import { renderDailyTrendSvg } from "../web/js/progress-view.js";
import { SessionModel } from "../web/js/session-model.js";
import {
  SPRINT_CONFIG,
  SPRINT_TEMPLATES,
  SprintStore,
  buildChallengeLibrary,
  calibrateChallengesToPace,
  createDefaultChallenges,
  createTargetSprint,
  estimateSession,
  evaluateSprintProgress,
  expForPercentDelta,
  renderChallengesTabHtml,
  renderHudChallengesHtml,
  rerollChallenge,
  syncChallengesWithState,
} from "../web/js/sprints.js";
import { TimelineStore, computeTimeline } from "../web/js/timeline-model.js";

const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const srcDir = path.join(rootDir, "src");
const webDir = path.join(rootDir, "web");
const html = readFileSync(path.join(webDir, "index.html"), "utf8");
const css = readFileSync(path.join(webDir, "css/style.css"), "utf8");
const mainJs = readFileSync(path.join(webDir, "js/main.js"), "utf8");
const sessionModelJs = readFileSync(path.join(webDir, "js/session-model.js"), "utf8");
const tsFiles = readdirSync(srcDir)
  .filter((f) => f.endsWith(".ts"))
  .map((f) => path.join(srcDir, f));
const jsFiles = readdirSync(path.join(webDir, "js"))
  .filter((f) => f.endsWith(".js"))
  .map((f) => path.join(webDir, "js", f));

test("all ES modules in js/ have valid JavaScript syntax", () => {
  for (const filePath of jsFiles) {
    execFileSync(process.execPath, ["--check", filePath]);
  }
});

test("index.html uses cache-busted css/style.css and js/main.js module", () => {
  const cssMatch = html.match(/href="css\/style\.css\?v=([^"]+)"/);
  const jsMatch = html.match(/type="module"\s+src="js\/main\.js\?v=([^"]+)"/);
  assert.ok(cssMatch, "css/style.css must include ?v= cache-buster");
  assert.ok(jsMatch, "js/main.js must be loaded as type=module with ?v= cache-buster");
  assert.equal(cssMatch[1], jsMatch[1], "css/style.css and js/main.js cache-buster versions should match");
});

test("all getEl()/requireEl() IDs across compiled js modules exist uniquely in index.html", () => {
  const htmlIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(htmlIds).size, htmlIds.length, "Duplicate element IDs found in index.html");
  const allJs = jsFiles.map((f) => readFileSync(f, "utf8")).join("\n");
  const requiredIds = [...allJs.matchAll(/(?:getEl|requireEl)\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(requiredIds.length > 0, "Expected getEl() calls in compiled web/js/*.js");
  for (const id of requiredIds) {
    assert.ok(htmlIds.includes(id), `Missing #${id} in index.html`);
  }
});

test("Classic World EXP table and job names match MapleStory Classic World (no Pirate, accurate Lv 51+ curve)", () => {
  assert.equal(CLASSIC_EXP_TABLE.length, MAX_CLASSIC_LEVEL);
  assert.equal(CLASSIC_EXP_TABLE[1], 15);
  assert.equal(CLASSIC_EXP_TABLE[51], 748_608);
  assert.equal(CLASSIC_EXP_TABLE[90], 11_938_059);
  assert.equal(CLASSIC_EXP_TABLE[99], 9_482_161_548);
  for (const [id, name] of Object.entries(JOB_NAMES)) {
    assert.ok(Number(id) < 500, `Unexpected non-Classic job ID ${id} (${name})`);
    assert.notEqual(name, "Pirate");
  }
});

test("endpoint URL sanitizer accepts only valid HTTP(S) origins", () => {
  const okRes = sanitizeEndpointUrl("http://127.0.0.1:8080/");
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.httpBase, "http://127.0.0.1:8080");
    assert.equal(okRes.wsUrl, "ws://127.0.0.1:8080/ws");
  }
  const tlsRes = sanitizeEndpointUrl("https://relay.example.com:8443/sub/");
  assert.equal(tlsRes.ok, true);
  if (tlsRes.ok) {
    assert.equal(tlsRes.wsUrl, "wss://relay.example.com:8443/sub/ws");
  }
  for (const bad of ["", "javascript:alert(1)", "file:///etc/passwd", "ws://127.0.0.1:8080", "not a url"]) {
    assert.equal(sanitizeEndpointUrl(bad).ok, false, `Expected ${bad} to fail sanitization`);
  }
});

test("OSMS elements schema, transparent 0-100 suitability rating, escaping, and MeowDB/Henesys links behave accurately", () => {
  assert.equal(escapeHtml(`<script>"'&`), "&lt;script&gt;&quot;&#39;&amp;");
  assert.equal(formatCompact(1_250_000), "1.25M");
  assert.equal(formatDuration(3661_000), "01:01:01");

  const maps = normalizeMaps({
    regions: [
      { region: "Victoria", maps: [{ id: 10004140, name: "<Ant Tunnel>", street_name: "Sleepywood", is_town: false }] },
    ],
  });
  const mobs = normalizeMonsters(
    {
      monsters: [
        {
          id: 21,
          name: "Rotten Mushroom",
          level: 24,
          exp: 45,
          hp: 436,
          undead: 1,
          elements: { Holy: "Weak", Fire: "Weak" },
          maps: [{ id: 10004140, count: 32 }],
        },
      ],
    },
    maps
  );
  const items = normalizeItems({ items: [{ id: 4000015, name: "Mushroom Cap", stats: { price: 15 } }] });
  assert.equal(items[4000015].price, 15);

  const guide = buildGuideIndex(maps, mobs);
  assert.equal(guide.length, 1);
  assert.equal(guide[0].hasUndead, true);
  assert.equal(guide[0].hasFireWeak, true);
  assert.equal(guide[0].hasHolyWeak, true);

  const clericScore = scoreMap(guide[0], 23, "cleric");
  const mageScore = scoreMap(guide[0], 23, "magician");
  const baseScore = scoreMap(guide[0], 23, "all");
  assert.ok(clericScore.score > baseScore.score && clericScore.score <= 100);
  assert.ok(mageScore.score > baseScore.score && mageScore.score <= 100);
  assert.equal(clericScore.parts.distFromIdeal, 0.5);

  const outOfRange = scoreMap(guide[0], 10, "all");
  assert.ok(outOfRange.parts.distFromIdeal > 0 && outOfRange.parts.levelFit < baseScore.parts.levelFit);

  const guideHtml = renderGuideHtml({
    loaded: true,
    guideMaps: guide,
    mapSplits: [],
    charLv: 23,
    jobFilter: "cleric",
    sortBy: "score",
    query: "",
  });
  assert.ok(!guideHtml.includes("<Ant Tunnel>"), "Map names must be HTML-escaped");
  assert.ok(guideHtml.includes("&lt;Ant Tunnel&gt;"));
  assert.ok(guideHtml.includes("https://meowdb.com/msclassic/maps/010004140"));
  assert.ok(guideHtml.includes("https://henesys.gg/maps/10004140"));
  assert.match(guideHtml, /<details class="guide-card">/);
  assert.match(guideHtml, /<table class="mob-table">/);
  assert.match(guideHtml, />\d+<span>\/100<\/span>/);
  assert.ok(!html.includes('id="workerUrl"'), "Legacy workerUrl ID must not appear in index.html");

  const splitsHtml = renderSplitsHtml(
    [{ map_id: 10004140, channel: 2, active_ms: 60_000, exp_gained: 5000, kills: 120, mesos_gained: 1500, drops: 3 }],
    maps
  );
  assert.ok(splitsHtml.includes("&lt;Ant Tunnel&gt;"));
  assert.ok(splitsHtml.includes("300,000/h"));
});

test("layout CSS guards and full-width responsive layout", () => {
  assert.match(css, /\.wrap\s*\{[^}]*max-width:\s*1360px/);
  assert.match(css, /\.hud-layout\s*\{/);
  assert.match(css, /\.hidden\s*\{\s*display:\s*none;\s*\}/);
  assert.ok(css.lastIndexOf(".hidden") > css.indexOf(".tab-view"), ".hidden must come after .tab-view in CSS cascade");
  assert.match(css, /color-scheme:\s*dark;/);
  assert.match(css, /input\[type="number"\]/, "Numerical inputs (including Map Log min-time) must be styled consistently");
});

test("public repo contains zero codec files, static ICO resource exists, safe URL validation, and zero plaintext opcodes", () => {
  assert.ok(!existsSync(path.join(rootDir, "relay/codec.go")), "relay/codec.go must not exist in public repo");
  assert.ok(!existsSync(path.join(rootDir, "codec.wasm")), "codec.wasm must not exist in public repo");
  assert.ok(existsSync(path.join(rootDir, "relay/assets/maplesprint.ico")), "Windows .ico asset must exist on disk");

  const mainGo = readFileSync(path.join(rootDir, "relay/main.go"), "utf8");
  const packetGo = readFileSync(path.join(rootDir, "relay/packet.go"), "utf8");
  const trayWinGo = readFileSync(path.join(rootDir, "relay/tray_windows.go"), "utf8");
  const allCode = [
    ...tsFiles.map((f) => readFileSync(f, "utf8")),
    ...jsFiles.map((f) => readFileSync(f, "utf8")),
    mainGo,
    packetGo,
    trayWinGo,
  ].join("\n");

  for (const forbidden of [
    "0x007e", "0x008b", "0x01a9", "0x02a8", "0x02a9", "0x02aa",
    "0x03c9", "0x03d4", "0x03d5", "0x03f3", "0x5A3C",
    "You have gained", "StatChanged", "SetField", "MobLeaveField",
  ]) {
    assert.ok(!allCode.includes(forbidden), `Secret protocol token "${forbidden}" must not appear in public repo`);
  }

  assert.match(mainGo, /golang\.org\/x\/net\/websocket/);
  assert.match(mainGo, /Access-Control-Allow-Private-Network/);
  assert.match(mainGo, /NewPhysicalNICDialer/);
  assert.match(trayWinGo, /validateHTTPURL/);
  assert.match(trayWinGo, /validateLogPath/);
  assert.ok(!trayWinGo.includes("createMapleIcon"), "In-memory icon pixel drawing must not exist");
  assert.ok(!mainGo.includes("<!DOCTYPE html>"), "relay/main.go must not embed its own HTML UI");
});

test("constants formatCompact, formatDuration, and base64ToBytes handle edge cases", () => {
  assert.equal(formatCompact(0), "0");
  assert.equal(formatCompact(9_999), "9,999");
  assert.equal(formatCompact(12_340), "12.3k");
  assert.equal(formatCompact(2_500_000), "2.50M");

  assert.equal(formatDuration(-5000), "00:00:00");
  assert.equal(formatDuration(45_000), "00:00:45");
  assert.equal(formatDuration(125_000), "00:02:05");
  assert.equal(formatDuration(3661_000), "01:01:01");

  assert.deepEqual(Array.from(base64ToBytes("SGVsbG8=")), [72, 101, 108, 108, 111]);
  assert.deepEqual(Array.from(base64ToBytes("!!!not-base64!!!")), []);
});

test("probeEndpoint and fetchWireGuardConf handle valid, error, and offline relay states", async () => {
  const origFetch = globalThis.fetch;
  try {
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      return new Response(JSON.stringify({ ok: true, wg_port: 51825 }), { status: 200 });
    };

    const invalid = await probeEndpoint("ftp://127.0.0.1:8080");
    assert.equal(invalid.ok, false);
    assert.equal(invalid.invalid, true);
    assert.equal(fetchCalls, 0);

    const okProbe = await probeEndpoint("http://127.0.0.1:8080/");
    assert.equal(okProbe.ok, true);
    assert.equal(okProbe.status?.wg_port, 51825);

    globalThis.fetch = async () => new Response("nope", { status: 503 });
    const httpErr = await probeEndpoint("http://127.0.0.1:8080");
    assert.equal(httpErr.ok, false);
    assert.equal(httpErr.invalid, false);
    assert.equal(httpErr.error, "HTTP 503");

    globalThis.fetch = async () => {
      throw new Error("ECONNREFUSED");
    };
    const netErr = await probeEndpoint("http://127.0.0.1:8080");
    assert.equal(netErr.ok, false);
    assert.equal(netErr.error, "ECONNREFUSED");

    const fallbackConf = await fetchWireGuardConf("http://127.0.0.1:8080", 51899);
    assert.match(fallbackConf, /Endpoint = 127\.0\.0\.1:51899/);
    assert.match(fallbackConf, /^PrivateKey = [A-Za-z0-9+/]{43}=$/m);
    assert.match(fallbackConf, /^PublicKey = [A-Za-z0-9+/]{43}=$/m);
    const defaultPortConf = await fetchWireGuardConf("invalid", -1);
    assert.match(defaultPortConf, /Endpoint = 127\.0\.0\.1:51820/);

    globalThis.fetch = async () => new Response("[Interface]\nAddress = 10.66.66.2/32\n", { status: 200 });
    const liveConf = await fetchWireGuardConf("http://127.0.0.1:8080");
    assert.match(liveConf, /Address = 10\.66\.66\.2\/32/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("guide scoring, filtering, sorting, recordedRateForMap, and empty states work accurately", () => {
  const highSpawnEntry = {
    id: 100040000,
    name: "Wild Boar Land",
    region: "Victoria",
    street: "Perion",
    isTown: false,
    avgLevel: 25,
    avgExp: 42,
    avgRatio: 0.12,
    totalSpawns: 30,
    hasUndead: false,
    hasFireWeak: false,
    hasIceWeak: true,
    hasLightningWeak: false,
    hasHolyWeak: false,
    mobs: [{ name: "Wild Boar", level: 25, exp: 42, hp: 350, count: 30 }],
  };
  const lowSpawnEntry = {
    ...highSpawnEntry,
    id: 100040001,
    name: "Quiet Field",
    avgExp: 60,
    totalSpawns: 8,
    hasIceWeak: false,
    mobs: [{ name: "Jr. Boogie", level: 26, exp: 60, hp: 600, count: 8 }],
  };

  assert.ok(scoreMap(highSpawnEntry, 24, "warrior").affinityTags.some((t) => t.includes("High Spawn AoE")));
  assert.ok(scoreMap(highSpawnEntry, 24, "magician_il").affinityTags.some((t) => t.includes("Ice / Lightning Weak")));
  assert.ok(scoreMap(highSpawnEntry, 24, "bowman").affinityTags.some((t) => t.includes("Low HP/EXP")));
  assert.ok(scoreMap(highSpawnEntry, 24, "thief").affinityTags.some((t) => t.includes("Low HP/EXP")));
  assert.ok(scoreMap(highSpawnEntry, 24, "cleric").score < scoreMap(highSpawnEntry, 24, "all").score);

  const splits = [
    { map_id: 100040000, active_ms: 2000, exp_gained: 9999 }, // below minRecordedMs (5000)
    { map_id: 100040000, active_ms: 30_000, exp_gained: 1500 },
    { map_id: 100040000, active_ms: 30_000, exp_gained: 4500 },
  ];
  assert.equal(recordedRateForMap(splits, 100040000), 360_000);
  assert.equal(recordedRateForMap(splits, 999999), 0);

  assert.match(renderGuideHtml({ loaded: false, guideMaps: [], mapSplits: [], charLv: 24, jobFilter: "all", sortBy: "score", query: "" }), /Loading OSMS map &amp; monster catalog/);
  assert.match(renderGuideHtml({ loaded: true, guideMaps: [highSpawnEntry], mapSplits: [], charLv: 24, jobFilter: "all", sortBy: "score", query: "no-such-map" }), /No matching maps found/);

  const sortedByMobExp = renderGuideHtml({
    loaded: true,
    guideMaps: [highSpawnEntry, lowSpawnEntry],
    mapSplits: splits,
    charLv: 24,
    jobFilter: "all",
    sortBy: "exp",
    query: "",
  });
  assert.ok(sortedByMobExp.indexOf("Quiet Field") < sortedByMobExp.indexOf("Wild Boar Land"));

  assert.match(renderSplitsHtml([], new Map()), /No map splits recorded yet/);
  const shortSplitHtml = renderSplitsHtml(
    [{ map_id: 999999, channel: 1, active_ms: 1500, exp_gained: 100, kills: 2, mesos_gained: 0, drops: 0 }],
    new Map()
  );
  assert.match(shortSplitHtml, /Map #999999/);
  assert.match(shortSplitHtml, /0\/h/);
});

test("mob_kill and map-wide mob_damage do not pollute kills, lastMobId, feed, or active timer", () => {
  const mobKillMatch = sessionModelJs.match(/case "mob_kill":\s*\{([\s\S]*?)return \{/);
  assert.ok(mobKillMatch, "Expected mob_kill case in compiled web/js/session-model.js");
  const body = mobKillMatch[1];
  assert.ok(!body.includes("recordActiveTime"), "mob_kill must not call recordActiveTime for other players' kills");
  assert.ok(!body.includes("lastMobId"), "mob_kill must not update lastMobId before exp_gain");
  assert.ok(!body.includes("kills +="), "mob_kill must not increment kills directly");
  assert.ok(!sessionModelJs.includes('"mob_damage"') && !mainJs.includes("mob_damage("), "map-wide mob_damage must not be handled in Live Events feed");
  assert.ok(!sessionModelJs.includes('"attack_hit"') && !mainJs.includes("attack_hit("), "unattributed attack_hit must not be handled in Live Events feed");
  assert.match(html, /id="charLevelBadge"[^>]*>Lv\. N\/A</, "Live HUD level badge must be read-only N/A until detected");
  assert.match(html, /id="charJobBadge"[^>]*>N\/A</, "Live HUD job badge must be read-only N/A until detected");
  assert.ok(!html.includes('id="manualLevelInput"') && !html.includes('id="charJob"'), "Live HUD character level/job must not be editable");
  assert.ok(!html.includes('id="quickSprintBtn"'), "Quick Sprint button must be removed");
  assert.match(html, /id="clearChallengesBtn"/, "Challenges tab must include Clear Board button");
  assert.match(html, /id="timelineRoot"/, "Sprints & Timeline tab must mount #timelineRoot");
  assert.match(mainJs, /Live stream active/, "mapLine must update when raw chunks are flowing prior to SetField");
  assert.match(sessionModelJs, /ev\.mob_id/, "exp_gain must consume decoder-attributed mob_id directly");
});

test("job selector enforces Classic World advancement level gates (1st Lv8/10, 2nd Lv30, 3rd Lv70, 4th Lv120)", () => {
  assert.equal(minLevelForJob(0), 1);
  assert.equal(minLevelForJob(200), 8);
  assert.equal(minLevelForJob(100), 10);
  assert.equal(minLevelForJob(110), 30);
  assert.equal(minLevelForJob(111), 70);
  assert.equal(minLevelForJob(112), 120);

  const idsAt = (lv) => eligibleJobsForLevel(lv).map(([id]) => Number(id));
  assert.deepEqual(idsAt(7), [0]);
  assert.deepEqual(idsAt(8), [0, 200]);
  assert.deepEqual(idsAt(29), [0, 100, 200, 300, 400]);
  assert.ok(idsAt(30).includes(110) && !idsAt(30).includes(111));
  assert.ok(idsAt(69).includes(230) && !idsAt(69).includes(231));
  assert.ok(idsAt(70).includes(231) && !idsAt(70).includes(232));
  assert.ok(!idsAt(100).some((id) => id % 10 === 2));
  assert.ok(idsAt(120).includes(112) && idsAt(120).includes(422));

  assert.equal(normalizeJobForLevel(112, 100), 111);
  assert.equal(normalizeJobForLevel(111, 50), 110);
  assert.equal(normalizeJobForLevel(111, 29), 100);
  assert.equal(normalizeJobForLevel(230, 8), 200);
  assert.equal(normalizeJobForLevel(100, 9), 0);
});

test("R8 formula uses ±4 level window, inverse HP/EXP (max 35 at <=6), spatial density, and elemental resistance penalties", () => {
  const maps = normalizeMaps({
    regions: [
      {
        region: "Victoria",
        maps: [
          {
            id: 10003090,
            name: "Compact Swamp",
            street_name: "Warning Street",
            is_town: false,
            mob_capacity: 24,
            mob_positions: [
              { id: 18, x: 100, y: 100 },
              { id: 18, x: 900, y: 400 },
            ],
          },
          {
            id: 10005076,
            name: "Huge Sprawling Tunnel",
            street_name: "Dungeon",
            is_town: false,
            mob_capacity: 24,
            mob_positions: [
              { id: 18, x: 0, y: 0 },
              { id: 18, x: 3000, y: 3500 },
            ],
          },
        ],
      },
    ],
  });
  const mobs = normalizeMonsters(
    {
      monsters: [
        {
          id: 18,
          name: "Jr. Necki",
          level: 21,
          exp: 40,
          hp: 240, // 6.0 HP/EXP -> max 35 pts
          undead: 0,
          elements: { Holy: "Strong", Fire: "Weak", Ice: "Strong" },
          maps: [
            { id: 10003090, count: 24 },
            { id: 10005076, count: 24 },
          ],
        },
      ],
    },
    maps
  );
  const idx = buildGuideIndex(maps, mobs);
  const compact = idx.find((m) => m.mapId === 10003090);
  const huge = idx.find((m) => m.mapId === 10005076);
  assert.ok(compact && huge);
  assert.equal(compact.avgHpPerExp, 6);
  assert.ok(compact.spatialDensity > huge.spatialDensity);

  const sCompact = scoreMap(compact, 21, "all");
  const sHuge = scoreMap(huge, 21, "all");
  assert.equal(sCompact.parts.efficiency, 35);
  assert.ok(sCompact.parts.density > sHuge.parts.density);

  // Cleric: -15 on Holy:Strong; F/P: +12 on Fire:Weak; I/L: -12 on Ice:Strong
  assert.equal(scoreMap(compact, 21, "cleric").parts.classBonus, -15);
  assert.equal(scoreMap(compact, 21, "magician_fp").parts.classBonus, 12);
  assert.equal(scoreMap(compact, 21, "magician_il").parts.classBonus, -12);

  // Strict ±4 level window excludes Lv.21 map when char is Lv.15 (diff +6) or Lv.27 (diff -6)
  const tooLow = renderGuideHtml({ loaded: true, guideMaps: idx, mapSplits: [], charLv: 15, jobFilter: "all", sortBy: "score", query: "" });
  assert.match(tooLow, /No matching maps found/);
});

test("Phase 0/3 HUD: split sprint reset, per-mob kills, EXP detail, dmg/m, and filtered real-time Map Log work accurately", () => {
  assert.match(mainJs, /function splitSprintNow\(\)/);
  const softResetBlock = mainJs.match(/function splitSprintNow\(\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
  assert.ok(!softResetBlock.includes("decoder.reset"), "Split sprint must not reset the live packet decoder");
  assert.ok(sessionModelJs.includes("this.state.damageDealt += Math.max(0, dmg)"), "exp_gain must update damageDealt for dmg/m");
  assert.ok(sessionModelJs.includes("this.state.killsByMob"), "SessionModel must track exact killsByMob");
  assert.ok(mainJs.includes("levelExpDetailEl.textContent"), "HUD must render EXP-to-next-level detail");

  const splits = [
    { map_id: 10003090, channel: 33, started_ts: 1000, active_ms: 4000, exp_gained: 0, kills: 0, mesos_gained: 0, drops: 0 },
    { map_id: 10003090, channel: 33, started_ts: 2000, active_ms: 60_000, exp_gained: 1160, kills: 20, killsByMob: { 29: { count: 20, exp: 1160 } }, mesos_gained: 500, drops: 4 },
  ];
  const filteredHtml = renderSplitsHtml(
    splits,
    { 10003090: { name: "The Swamp of Despair I", street: "Warning Street" } },
    {
      mobsDb: { 29: { name: "Ligator" } },
      minTimeSec: 10,
      onlyKills: true,
      activeStartedTs: 2000,
      liveActiveMs: 90_000,
    }
  );
  assert.match(filteredHtml, /LIVE/);
  assert.match(filteredHtml, /Ligator ×20/);
  assert.match(filteredHtml, /00:01:30/);
  assert.ok(!filteredHtml.includes("00:00:04"), "0-kill visit below minTimeSec must be filtered out");
});

test("Phase 1 Target Sessions: expForPercentDelta, estimator split hint, and all 6 measurable goal types work accurately", () => {
  assert.equal(SPRINT_TEMPLATES.length, 6);

  // Within level: Lv.10 req is CLASSIC_EXP_TABLE[10], 10% should be ceil(0.1 * req)
  const lv10Req = CLASSIC_EXP_TABLE[10];
  assert.equal(expForPercentDelta(10, 0, 10), Math.ceil(lv10Req * 0.1));

  // Across level boundary: 95% of Lv.10 already filled -> +10% needs 5% of Lv.10 + 5% of Lv.11
  const lv11Req = CLASSIC_EXP_TABLE[11];
  const cur95 = Math.round(lv10Req * 0.95);
  const crossExp = expForPercentDelta(10, cur95, 10);
  assert.ok(crossExp > lv10Req - cur95 && crossExp <= (lv10Req - cur95) + Math.ceil(lv11Req * 0.06));

  // Uncalibrated non-time sprint returns null estimate instead of fake numbers
  const expSprint = createTargetSprint({ type: "exp_pct", value: 5, level: 25 });
  const uncal = estimateSession(expSprint, {});
  assert.equal(uncal.estMins, null);
  assert.equal(uncal.difficulty, "Unestimated");
  const cal = estimateSession(expSprint, { xph: 50_000 });
  assert.ok(cal.estMins !== null && cal.estMins > 0);

  // Long session estimator suggests splitting > 60m
  const longTimeSprint = createTargetSprint({ type: "time", value: 90, level: 25 });
  const longEst = estimateSession(longTimeSprint, {});
  assert.equal(longEst.estMins, 90);
  assert.equal(longEst.suggestSplit, true);
  assert.ok(longEst.splitHint && longEst.splitHint.includes("splitting"));

  // Specific mob kills evaluation
  const mobSprint = createTargetSprint({ type: "kills", value: 50, mobId: 29, mobName: "Ligator", level: 25 });
  const halfMob = evaluateSprintProgress(mobSprint, { kills: 80, killsByMob: { 29: { count: 25, exp: 1450 } } }, 60_000, { kpm: 10 });
  assert.equal(halfMob?.pct, 50);
  assert.equal(halfMob?.completed, false);
  const doneMob = evaluateSprintProgress(mobSprint, { kills: 80, killsByMob: { 29: { count: 50, exp: 2900 } } }, 60_000, { kpm: 10 });
  assert.equal(doneMob?.completed, true);
  assert.equal(doneMob?.etaLabel, "Target Complete!");

  // Compound "any" vs "all" mix
  const mixAny = createTargetSprint({ type: "mix", value: 30, secondaryType: "drops", secondaryValue: 10, compound: "any", level: 25 });
  const anyProg = evaluateSprintProgress(mixAny, { drops: 10 }, 5 * 60_000, { dpm: 2 });
  assert.equal(anyProg?.completed, true);

  const mixAll = createTargetSprint({ type: "mix", value: 30, secondaryType: "drops", secondaryValue: 10, compound: "all", level: 25 });
  const allProg = evaluateSprintProgress(mixAll, { drops: 10 }, 15 * 60_000, { dpm: 2 });
  assert.equal(allProg?.completed, false);
  assert.equal(allProg?.pct, 75);
});

test("Phase 1/3 Challenges, Plan Sprint Here CTA, 3-way Planner navigation, and Live Feed filters work accurately", () => {
  const lib = buildChallengeLibrary(25, { mobId: 29, mobName: "Ligator" });
  assert.equal(lib.length, 20, "Approved Top 20 challenge library must contain exactly 20 entries");
  assert.ok(lib.some((c) => c.id === "ch_mob_hunt" && c.metric === "mob_kills" && c.mobId === 29 && c.title.includes("Ligator")));

  const active = createDefaultChallenges(25);
  assert.equal(active.length, 3);
  const rerolled = rerollChallenge(active, active[0].id, 25);
  assert.equal(rerolled.length, 3);
  assert.notEqual(rerolled[0].id, active[0].id);

  // Sync completion detection (defaults: +30% EXP, 1000 kills, 10 Equipment)
  const newlyDone = syncChallengesWithState(
    active,
    {
      sessionExp: 0,
      kills: 1000,
      mesos: 30_000,
      npcLootValue: 0,
      drops: 10,
      dropsByItem: { 1302000: 10 },
      mapSplits: [],
    },
    60_000,
    1
  );
  assert.equal(newlyDone.length, 2); // 1000 kills + 10 Equipment
  assert.equal(
    syncChallengesWithState(
      active,
      { sessionExp: 0, kills: 1000, mesos: 30_000, npcLootValue: 0, drops: 10, dropsByItem: { 1302000: 10 }, mapSplits: [] },
      60_000,
      1
    ).length,
    0
  );

  const hudChHtml = renderHudChallengesHtml(active);
  assert.match(hudChHtml, /hud-ch-item done/);
  const tabCh = renderChallengesTabHtml(active, lib, "Combat");
  assert.match(tabCh.activeHtml, /data-reroll-challenge=/);
  assert.match(tabCh.activeHtml, /data-unpin-challenge=/);
  assert.match(tabCh.activeHtml, /draggable="true"/);
  assert.match(tabCh.activeHtml, /data-drag-source="active"/);
  assert.match(tabCh.activeHtml, /<svg class="ui-icon"/, "Challenge cards & Reroll buttons must include Lucide SVG icons");
  assert.match(tabCh.libHtml, /data-pin-challenge=/);
  assert.match(tabCh.libHtml, /data-drag-source="library"/);
  assert.match(iconSvg("dices"), /<svg/);
  assert.match(categoryIconSvg("Combat"), /<svg/);

  // Guide card includes Plan Sprint Here CTA & richer gameplay badges
  const scoredBossMap = scoreMap(
    {
      mapId: 10003090,
      name: "Swamp I",
      street: "Warning Street",
      avgLevel: 21,
      avgExp: 40,
      avgHpPerExp: 6,
      totalSpawns: 24,
      spatialDensity: 20,
      hasBoss: true,
      mobs: [{ id: 18, name: "Jr. Necki", level: 21, exp: 40, hp: 240, count: 24 }],
    },
    21,
    "all"
  );
  assert.ok(scoredBossMap.affinityTags.includes("Top HP/EXP"));
  assert.ok(scoredBossMap.affinityTags.includes("Compact Map"));
  assert.ok(scoredBossMap.affinityTags.includes("Pure 1-Mob"));
  assert.ok(scoredBossMap.affinityTags.includes("Boss Spawn"));
  const guideHtml = renderGuideHtml({
    loaded: true,
    guideMaps: [
      {
        mapId: 10003090,
        name: "Swamp I",
        street: "Warning Street",
        region: "Victoria",
        avgLevel: 21,
        avgExp: 40,
        avgHpPerExp: 6,
        totalSpawns: 24,
        spatialDensity: 20,
        mobs: [{ id: 18, name: "Jr. Necki", level: 21, exp: 40, hp: 240, count: 24 }],
      },
    ],
    mapSplits: [],
    charLv: 21,
    jobFilter: "all",
    sortBy: "score",
    query: "",
  });
  assert.match(guideHtml, /data-plan-map-id="10003090"/);
  assert.match(guideHtml, /Plan Sprint Here/);

  // Phase 3 4-tab nav + 3-way Planner & Vault sub-tabs (Map & Drop Finder | Build | Portfolio) + inline Goal Popover
  assert.match(html, /id="tabPlanner"/);
  assert.ok(!html.includes('id="subTabSessions"'), "Separate Target Sprint sub-tab must be removed in Phase 3");
  assert.match(html, /id="hudGoalPopover"/);
  assert.match(html, /id="subTabGuide"/);
  assert.match(html, /id="subTabBuild"/);
  assert.match(html, /id="subTabPortfolio"/);
  assert.match(html, /id="finderModeExpBtn"/);
  assert.match(html, /id="finderModeDropBtn"/);
  assert.match(html, /id="tabChallenges"/);
  assert.match(html, /id="feedFilters"/);
  assert.match(html, /data-feed-cat="challenges"/);
});

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
  };
}

test("SessionModel (MVC Model): telemetry ingestion, self/party damage, loot NPC value, rolling XPH, and softReset", () => {
  const storage = createMemoryStorage();
  const model = new SessionModel({ storage });
  assert.equal(model.state.level, null, "Unseen character level must default to null (N/A)");
  assert.equal(model.state.job, null, "Unseen character job must default to null (N/A)");
  assert.equal(model.computeLevelProgress(0).pctLabel, "N/A");
  const catalog = {
    maps: { 10003090: { name: "The Swamp of Despair I", street: "Warning Street" } },
    mobs: { 29: { name: "Ligator", level: 32, exp: 60, hp: 1200, undead: false } },
    items: { 4000015: { name: "Alligator Skin", price: 32 } },
  };

  // Character stats & level gate enforcement
  model.applyEvent({ type: "char_stats", level: 32, job: 111, max_hp: 1500, max_mp: 200, total_exp: 50_000 }, catalog);
  assert.equal(model.state.level, 32);
  assert.equal(model.state.job, 110, "Lv.32 must clamp 3rd job 111 down to 2nd job 110");
  assert.equal(model.state.totalExp, 50_000);

  // Map change creates split
  const enterRes = model.applyEvent({ type: "map_change", map_id: 10003090, channel: 5, ts: 10_000 }, catalog);
  assert.equal(model.state.mapId, 10003090);
  assert.equal(model.state.mapSplits.length, 1);
  assert.equal(enterRes.feed[0].category, "general");

  // Uncorrelated mob_kill must not increment kills or active time
  model.applyEvent({ type: "mob_kill", mob_id: 29, ts: 11_000 }, catalog);
  assert.equal(model.state.kills, 0);
  assert.equal(model.state.startTs, null);

  // Self kill exp_gain correlates staged mob_kill within 500ms & adds full mob.hp damage
  const killRes = model.applyEvent({ type: "exp_gain", gain: 60, total_exp: 50_060, self_kill: true, ts: 11_200 }, catalog);
  assert.equal(model.state.kills, 1);
  assert.equal(model.state.lastMobId, 29);
  assert.equal(model.state.damageDealt, 1200);
  assert.equal(model.state.killsByMob[29].count, 1);
  assert.equal(killRes.feed.some((f) => f.category === "kills"), true);
  assert.equal(killRes.feed.some((f) => f.category === "exp"), true);

  // Party kill (30/60 EXP, self_kill: false) attributes proportional 50% HP damage
  model.applyEvent({ type: "exp_gain", gain: 30, mob_id: 29, total_exp: 50_090, self_kill: false, ts: 21_200 }, catalog);
  assert.equal(model.state.kills, 2);
  assert.equal(model.state.damageDealt, 1800);
  assert.equal(model.state.activeMs, 10_000);

  // Stale mob_kill (>500ms) is ignored
  model.applyEvent({ type: "mob_kill", mob_id: 29, ts: 25_000 }, catalog);
  model.applyEvent({ type: "exp_gain", gain: 60, total_exp: 50_150, ts: 26_000 }, catalog);
  assert.equal(model.state.killsByMob[0].count, 1, "Stale pending kill >500ms must not be falsely attributed");

  // Item loot + meso loot + hp/mp
  const lootRes = model.applyEvent({ type: "item_loot", item_id: 4000015, qty: 3, ts: 26_500 }, catalog);
  assert.equal(model.state.drops, 3);
  assert.equal(model.state.dropsByItem[4000015], 3);
  assert.equal(model.state.npcLootValue, 96);
  assert.equal(lootRes.feed[0].category, "drops");

  model.applyEvent({ type: "meso_loot", amount: 500, ts: 27_000 }, catalog);
  assert.equal(model.state.mesos, 500);

  const hpRes = model.applyEvent({ type: "hp_mp", hp: 1400, mp: 180, damage_taken: 100, mp_delta: -20, ts: 27_500 }, catalog);
  assert.equal(model.state.damageTaken, 100);
  assert.equal(hpRes.mpDeltaText, "-20 MP");

  // Gear/Hyper Body raising HP above base max_hp must update effective maxHp and NOT drop back down when taking damage
  model.applyEvent({ type: "hp_mp", hp: 1750, mp: 260, max_hp: 1500, max_mp: 200, ts: 27_600 }, catalog);
  assert.equal(model.state.maxHp, 1750);
  assert.equal(model.state.maxMp, 260);
  // Taking damage (hp drops to 1400 while base max_hp stays 1500) must preserve effective maxHp=1750 (no creeping/dropping)
  model.applyEvent({ type: "hp_mp", hp: 1400, mp: 180, max_hp: 1500, max_mp: 200, ts: 27_700 }, catalog);
  assert.equal(model.state.maxHp, 1750);
  assert.equal(model.state.maxMp, 260);
  // Deterministic Max HP Increase passive (1000001 Lv.6 = +15% on base 1510 -> 1736) sets exact maxHp immediately
  model.applyEvent({ type: "char_stats", level: 32, job: 110, max_hp: 1510, max_mp: 677, ts: 27_800 }, catalog);
  model.applyEvent({ type: "char_build", level: 32, job: 110, str: 121, dex: 51, int: 4, luk: 4, equips: [], skills: { 1000001: 6 }, ts: 27_850 }, catalog);
  assert.equal(model.state.maxHp, 1736);

  // Rolling 5m XPH & level progress
  assert.ok(model.computeRolling5mXph(27_500) > 0);
  const lvlProg = model.computeLevelProgress(100_000);
  assert.ok(lvlProg.pct > 0 && lvlProg.expDetail.includes("to Lv.33"));

  // Browser reload (F5 mid-game) seamlessly restores live session & character state
  const reloadedModel = new SessionModel({ storage });
  assert.equal(reloadedModel.state.level, 32);
  assert.equal(reloadedModel.state.job, 110);
  assert.equal(reloadedModel.state.totalExp, 50_150);
  assert.equal(reloadedModel.state.mapId, 10003090);
  assert.equal(reloadedModel.state.kills, 3);
  assert.equal(reloadedModel.state.drops, 3);
  assert.equal(reloadedModel.state.mesos, 500);
  assert.equal(reloadedModel.state.currentSplit?.map_id, 10003090);

  // Soft reset clears sprint counters but preserves character & map (and persists across reload)
  model.softReset(30_000);
  assert.equal(model.state.sessionExp, 0);
  assert.equal(model.state.kills, 0);
  assert.deepEqual(model.state.killsByMob, {});
  assert.equal(model.state.drops, 0);
  assert.equal(model.state.damageDealt, 0);
  assert.equal(model.state.level, 32);
  assert.equal(model.state.job, 110);
  assert.equal(model.state.totalExp, 50_150);
  assert.equal(model.state.hp, 1400);
  assert.equal(model.state.mapId, 10003090);
  assert.equal(model.state.ch, 5);
  assert.equal(model.state.mapSplits.length, 2, "Soft reset starts a fresh split while keeping history");

  // Hard reset clears persisted snapshot back to Lv. N/A
  model.hardReset();
  const afterHard = new SessionModel({ storage });
  assert.equal(afterHard.state.level, null);
  assert.equal(afterHard.state.job, null);
});

test("SprintStore (MVC Store): persistence, single-fire sprint completion, weekly counter, pin/reroll, and resetForNewSprint", () => {
  const storage = createMemoryStorage();
  const store = new SprintStore({ storage, initialLevel: 25 });
  assert.equal(store.activeChallenges.length, 3);
  assert.equal(store.getWeeklySprintCount(100_000), 0);

  // Start a 50-kill sprint
  const sprint = createTargetSprint({ type: "kills", value: 50, level: 25 });
  store.startSprint(sprint);

  // Partial progress
  const mid = store.evaluateAndSync({ kills: 25, sessionExp: 0, mesos: 0, npcLootValue: 0, drops: 0, mapSplits: [] }, 60_000, { kpm: 10 }, 100_000);
  assert.equal(mid.sprintProgress?.pct, 50);
  assert.equal(mid.sprintJustCompleted, null);
  assert.equal(mid.newlyCompletedChallenges.length, 0);

  // Complete sprint + 1,000-kill & 10-Equipment default challenges
  const done = store.evaluateAndSync(
    { kills: 1000, sessionExp: 0, mesos: 30_000, npcLootValue: 0, drops: 10, dropsByItem: { 1302000: 10 }, mapSplits: [] },
    120_000,
    { kpm: 20 },
    110_000
  );
  assert.ok(done.sprintJustCompleted !== null);
  assert.equal(store.getWeeklySprintCount(110_000), 1);
  assert.equal(done.newlyCompletedChallenges.length, 2);

  // Second tick does NOT double-fire completion or double-count history
  const repeat = store.evaluateAndSync(
    { kills: 1005, sessionExp: 0, mesos: 30_000, npcLootValue: 0, drops: 10, dropsByItem: { 1302000: 10 }, mapSplits: [] },
    125_000,
    { kpm: 20 },
    115_000
  );
  assert.equal(repeat.sprintJustCompleted, null);
  assert.equal(store.getWeeklySprintCount(115_000), 1);
  assert.equal(repeat.newlyCompletedChallenges.length, 0);

  // Persistence survives reload
  const reloaded = new SprintStore({ storage, initialLevel: 25 });
  assert.equal(reloaded.activeSprint?.completed, true);
  assert.equal(reloaded.getWeeklySprintCount(115_000), 1);

  // Pin appends up to maxActiveChallenges (10) and rejects duplicates; unpin removes cleanly
  assert.equal(SPRINT_CONFIG.maxActiveChallenges, 10);
  assert.equal(reloaded.pinChallenge("ch_scrolls_3", 25), true);
  assert.equal(reloaded.pinChallenge("ch_scrolls_3", 25), false);
  assert.equal(reloaded.activeChallenges.length, 4);
  assert.ok(reloaded.activeChallenges.some((c) => c.id === "ch_scrolls_3"));
  assert.equal(reloaded.unpinChallenge("ch_scrolls_3"), true);
  assert.equal(reloaded.unpinChallenge("ch_scrolls_3"), false);
  assert.equal(reloaded.activeChallenges.length, 3);

  // Reroll all maintains distinct challenges
  reloaded.rerollAll(25);
  assert.equal(reloaded.activeChallenges.length, 3);
  assert.equal(new Set(reloaded.activeChallenges.map((c) => c.id)).size, 3);

  // resetForNewSprint clears completed sprint & preserves weekly history
  reloaded.resetForNewSprint();
  assert.equal(reloaded.activeSprint, null);
  assert.equal(reloaded.getWeeklySprintCount(120_000), 1);

  // clearBoard empties active challenges and persists empty board across reloads
  reloaded.clearBoard();
  assert.equal(reloaded.activeChallenges.length, 0);
  const afterClear = new SprintStore({ storage, initialLevel: 25 });
  assert.equal(afterClear.activeChallenges.length, 0, "Cleared board must stay empty after reload");
});

test("CodecLoader & isCodecModule validate dynamic codec boundary safely", async () => {
  assert.equal(isCodecModule(null), false);
  assert.equal(isCodecModule({}), false);
  assert.equal(isCodecModule({ MapleDecoder: 123 }), false);
  assert.equal(isCodecModule({ MapleDecoder: class {} }), true);

  const loader = new CodecLoader();
  assert.equal(loader.state.ready, false);
  assert.deepEqual(loader.feedChunk("f", 1, new Uint8Array([1, 2])), []);
  const res = await loader.load(["file:///nonexistent/codec-does-not-exist.mjs"]);
  assert.equal(res.ready, false);
  assert.equal(res.statusLabel, "Standby");
});

test("Phase 1.2 (R11): Consumables Spend uses API or custom prices only (zero hardcoded shop table), Net Balance, persistence, and Map Log Net Profit", () => {
  const storage = createMemoryStorage();
  const model = new SessionModel({ storage });
  const catalog = {
    maps: { 10003111: { name: "Swamp of the Silent Crocodile", street: "Swamp Region" } },
    mobs: {},
    items: {
      2000002: { name: "White Potion", price: 35 },
      2010005: { name: "Lemon", price: 15 },
    },
  };
  const marketPrices = {
    2010005: { usual: 300 }, // From Cozy Markets API
  };

  // Zero hardcoded shop table: unpriced NPC items default to 0, market API provides FM items, custom always wins
  assert.equal(resolveConsumableUnitCost(2000002, {}, marketPrices), 0);
  assert.equal(resolveConsumableUnitCost(2010005, {}, marketPrices), 300);
  assert.equal(resolveConsumableUnitCost(2010005, { 2010005: 250 }, marketPrices), 250);
  assert.equal(formatCompact(-12_400), "-12.4k");

  // Map enter + gross income (500 mesos) + 3 Lemons @ 300 API price (-900 mesos) -> Net -400
  model.applyEvent({ type: "map_change", map_id: 10003111, channel: 24, ts: 10_000 }, catalog, marketPrices);
  model.applyEvent({ type: "meso_loot", amount: 500, ts: 11_000 }, catalog, marketPrices);
  const usedRes = model.applyEvent({ type: "item_used", item_id: 2010005, qty: 3, ts: 12_000 }, catalog, marketPrices);
  assert.equal(model.state.consumablesUsed, 3);
  assert.equal(model.state.consumedByItem[2010005], 3);
  assert.equal(model.getSupplyCost(marketPrices), 900);
  assert.equal(model.getNetProfit(marketPrices), -400);
  assert.equal(model.state.currentSplit?.supply_cost, 900);
  assert.equal(usedRes.feed[0].category, "mesos");
  assert.match(usedRes.feed[0].text, /Lemon ×3/);

  // Override unit cost of Lemon to 100 -> supply cost recalculates live to 300, net becomes +200
  model.setCustomItemCost(2010005, 100, marketPrices);
  assert.equal(model.getSupplyCost(marketPrices), 300);
  assert.equal(model.getNetProfit(marketPrices), 200);
  assert.equal(model.state.currentSplit?.supply_cost, 300);

  // Reload restores consumables AND custom unit costs
  const reloaded = new SessionModel({ storage });
  assert.equal(reloaded.state.consumablesUsed, 3);
  assert.equal(reloaded.state.consumedByItem[2010005], 3);
  assert.equal(reloaded.state.customItemCosts[2010005], 100);
  assert.equal(reloaded.getNetProfit(marketPrices), 200);

  // Soft reset clears consumablesUsed but preserves custom unit costs
  reloaded.softReset(20_000);
  assert.equal(reloaded.state.consumablesUsed, 0);
  assert.deepEqual(reloaded.state.consumedByItem, {});
  assert.equal(reloaded.state.customItemCosts[2010005], 100);

  // Map Log renders Net Mesos + supply spend note and sorts by Net Profit
  const splitsHtml = renderSplitsHtml(
    [
      { map_id: 10003111, channel: 24, started_ts: 10_000, active_ms: 60_000, exp_gained: 1000, kills: 10, mesos_gained: 500, supply_cost: 900, drops: 1 },
    ],
    catalog.maps,
    { sortBy: "mesos" }
  );
  assert.match(splitsHtml, /-400/);
  assert.match(splitsHtml, /-900 pots/);
  assert.match(html, /id="suppliesUsed"/);
  assert.match(html, /id="supplyCostEditor"/);
});

test("Relay semantic versioning: relay/VERSION is valid semver and compareSemver detects updates accurately", () => {
  const versionRaw = readFileSync(path.join(rootDir, "relay/VERSION"), "utf8").trim();
  assert.match(versionRaw, /^\d+\.\d+\.\d+$/);
  assert.equal(compareSemver("v1.1.0", "v1.2.0"), -1);
  assert.equal(compareSemver("v1.2.0", "v1.2.0"), 0);
  assert.equal(compareSemver("v1.2.1", "v1.2.0"), 1);
  assert.equal(compareSemver(null, "v1.2.0"), -1);
  assert.equal(compareSemver("dev", "v1.2.0"), -1);
});

test("Encapsulated icon-source provider: defaults to none, resolves Henesys 8-digit item URLs, rejects unknown/invalid inputs", () => {
  assert.equal(ICON_SOURCES.length, 2);
  assert.equal(isIconSourceId("none"), true);
  assert.equal(isIconSourceId("henesys"), true);
  assert.equal(isIconSourceId("https://evil.test/{id}.png"), false);

  const def = getIconSource(null);
  assert.equal(def.id, "none");
  assert.equal(def.resolveItemIconUrl(2000002), null);

  const henesys = getIconSource("henesys");
  assert.equal(henesys.resolveItemIconUrl(2000002), "https://henesys.gg/datamine/items/02000002.png");
  assert.equal(henesys.resolveItemIconUrl(4000018), "https://henesys.gg/datamine/items/04000018.png");
  assert.equal(henesys.resolveItemIconUrl(0), null);
  assert.equal(henesys.resolveItemIconUrl(-5), null);
  assert.match(henesys.disclaimer, /may break/i);
  assert.match(html, /id="iconSource"/);
  assert.match(html, /<option value="none" selected>/);
});

test("Encapsulated market-source provider: normalizes Cozy Markets payload by game_id & cozyItemId and renders attribution link", () => {
  assert.equal(MARKET_SOURCES.length, 3);
  assert.equal(isMarketSourceId("cozy_windia"), true);
  assert.equal(isMarketSourceId("cozy_zenith"), true);
  assert.equal(getMarketSource("bad").id, "none");

  const norm = normalizeCozyUsualPrices(
    {
      updated_at: "2026-11-28T12:00:00Z",
      items: [
        { item_id: 397, game_id: 1002071, name: "Brown Loosecap", usual: 45_000, basis: "sold", window: "week", listings: 12, sales: 8, url: "https://cozy.markets/items/397" },
        { item_id: 999, game_id: null, name: "Mystery Scroll", usual: 200_000, basis: "listed", window: "3d", listings: 3, sales: 0 },
      ],
    },
    "cozy_windia"
  );
  assert.equal(norm.loaded, true);
  assert.equal(norm.world, "windia");
  assert.equal(norm.byGameId[1002071]?.usual, 45_000);
  assert.equal(norm.byCozyId[999]?.url, "https://cozy.markets/items/999");
  assert.equal(COZY_ATTRIBUTION.url, "https://cozy.markets");
  assert.match(html, /href="https:\/\/cozy\.markets"[^>]*>Prices from Cozy Markets<\/a>/);
  assert.ok(!readFileSync(path.join(srcDir, "constants.ts"), "utf8").includes("CONSUMABLE_SHOP_PRICES"), "constants.ts must not contain hardcoded shop prices");
});

test("Phase 2 (R9): Skills normalization, synced char_build ingestion, combat damage range, Hit %, and exact Hits-to-Kill distribution", () => {
  const skills = normalizeSkills({
    warrior: [
      {
        class_name: "Warrior",
        job: "1st Job",
        skills: [
          {
            id: "1001001",
            name: "Power Strike",
            class_name: "Warrior",
            job: "1st Job",
            max_level: 20,
            attack_count: 1,
            mob_count: 1,
            mechanics: { kind: "action_hitbox" },
            all_level_stats: ["MP -4; Damage 165%", "MP -12; Damage 260%"],
          },
          {
            id: "1000002",
            name: "Precise Strikes",
            class_name: "Warrior",
            job: "1st Job",
            max_level: 15,
            mechanics: { kind: "passive" },
            all_level_stats: Array.from({ length: 15 }, (_, i) =>
              `Accuracy +${i === 14 ? 20 : 5 + i}, Critical Rate +${i === 14 ? 5 : 1}%`
            ),
          },
        ],
      },
      {
        class_name: "Spearman",
        job: "2nd Job",
        skills: [
          {
            id: "1300001",
            name: "Polearm Mastery",
            class_name: "Spearman",
            job: "2nd Job",
            max_level: 20,
            mechanics: { kind: "passive" },
            all_level_stats: ["Polearm Mastery level 1, Speed +1"],
          },
        ],
      },
    ],
  });
  assert.equal(skills[1001001]?.name, "Power Strike");
  assert.equal(parseSkillEffect(skills[1001001], 2).damagePct, 260);

  const items = normalizeItems({
    items: [
      { id: 1442004, name: "Mithril Pole Arm", category: "Equipment", stats: { incWAT: 55, attackSpeed: 8 } },
    ],
  });
  assert.equal(items[1442004]?.stats?.incWAT, 55);

  const storage = createMemoryStorage();
  const model = new SessionModel({ storage });
  const buildRes = model.applyEvent(
    {
      type: "char_build",
      level: 32,
      job: 130,
      str: 121,
      dex: 51,
      int: 4,
      luk: 4,
      ap: 0,
      sp: 1,
      equips: [
        { slot: 11, item_id: 1442004, str: 0, dex: 0, int: 0, luk: 0, max_hp: 0, max_mp: 0, wa: 55, ma: 0, wdef: 0, mdef: 0, acc: 0, eva: 0, crt: 0, crd: 0 },
      ],
      skills: { 1000002: 15, 1001001: 2, 1300001: 5 },
    },
    { maps: {}, mobs: {}, items }
  );
  assert.equal(buildRes.buildUpdated, true);
  assert.equal(model.state.charBuild?.str, 121);

  const input = buildInputFromSnapshot(model.state.charBuild, 32, 130, 1510, items, skills);
  assert.equal(input.wa, 55);
  assert.equal(input.masteryLevel, 5);
  assert.equal(input.skillId, 1001001);
  assert.equal(input.accBonus, 20); // Precise Strikes Lv.15 = +20 ACC from OSMS skills.json
  assert.equal(computeAccuracy(input), Math.floor(51 * 0.8 + 4 * 0.5) + 20);

  const range = computeBaseDamageRange(input);
  assert.ok(range.min > 0 && range.max > range.min);

  const hitHigh = computeHitRatePct(80, 32, 25, 15);
  const hitLow = computeHitRatePct(30, 32, 40, 25);
  assert.equal(hitHigh.hitPct, 100);
  assert.ok(hitLow.hitPct < 100);

  const mob = { name: "Wild Boar", level: 25, hp: 510, exp: 46, pad: 131, pdd: 20, eva: 15, undead: false };
  const simBase = simulateAgainstMob(input, 22, mob, skills[1001001]);
  const simBoosted = simulateAgainstMob({ ...input, wa: input.wa + 30, buffs: { ...input.buffs, hyper_body: true } }, 22, mob, skills[1001001]);
  assert.equal(simBase.hitRatePct, 100);
  assert.ok(simBase.hitsDist.length > 0);
  assert.ok(simBoosted.maxCastDmg > simBase.maxCastDmg);
  assert.ok(simBoosted.avgHits <= simBase.avgHits);
  assert.ok(simBoosted.hitsToDie > simBase.hitsToDie, "Hyper Body must increase survivability hits-to-die");

  const distRes = computeHitsToKillDistribution(500, 180, 260, 1.0, 0.05, 1.4);
  const pctSum = distRes.dist.reduce((s, d) => s + d.pct, 0);
  assert.ok(pctSum >= 98 && pctSum <= 102);

  const gearHtml = renderSyncedGearHtml(model.state.charBuild, items, skills);
  assert.match(gearHtml, /Mithril Pole Arm/);
  assert.match(gearHtml, /\+55 WA/);
  assert.match(gearHtml, /Power Strike/);
});

test("Phase 2 (R12): PortfolioStore stays disarmed by default, records armed storage transfers, computes P/L + allocation donut & trend SVG", () => {
  const storage = createMemoryStorage();
  const store = new PortfolioStore({ storage });
  const items = {
    2040807: { name: "Scroll for Gloves for ATT 60%", cat: "Use", price: 1 },
    4000015: { name: "Firewood", cat: "Etc", price: 12 },
  };
  const market = {
    2040807: { cozyItemId: 501, gameId: 2040807, name: "Gloves ATT 60%", usual: 1_500_000, basis: "sold", window: "week", listings: 10, sales: 6, url: "https://cozy.markets/items/501" },
  };

  // Disarmed by default: live storage_transfer MUST be ignored
  assert.equal(store.isArmed, false);
  assert.equal(store.applyStorageTransfer({ action: "deposit", itemId: 2040807, qty: 2 }, items, market), false);
  assert.equal(store.holdings.length, 0);

  // Armed mode: records deposit & withdraw accurately, then disarms on stopBankSync
  store.startBankSync(100_000);
  assert.equal(store.isArmed, true);
  assert.equal(store.applyStorageTransfer({ action: "deposit", itemId: 2040807, qty: 2, ts: 101_000 }, items, market), true);
  assert.equal(store.applyStorageTransfer({ action: "deposit", itemId: 4000015, qty: 50, ts: 102_000 }, items, market), true);
  assert.equal(store.applyStorageTransfer({ action: "withdraw", itemId: 4000015, qty: 10, ts: 103_000 }, items, market), true);
  const log = store.stopBankSync();
  assert.equal(store.isArmed, false);
  assert.equal(log.length, 3);

  // Edit Avg Cost to 1,000,000 -> unrealized profit = (1.5M - 1.0M) * 2 = +1,000,000
  store.updateHoldingField(2040807, { avgCost: 1_000_000 }, items, market);
  const summary = store.evaluate(items, market);
  assert.equal(summary.holdings.length, 2);
  assert.equal(summary.totalValue, 3_000_480); // 2 * 1.5M + 40 * 12 NPC
  assert.equal(summary.unrealizedPL, 1_000_480);
  assert.equal(summary.allocation.length, 2);
  assert.equal(summary.categoryBreakdown[0].category, "Scrolls");

  // Persistence survives reload
  const reloaded = new PortfolioStore({ storage });
  assert.equal(reloaded.holdings.length, 2);
  assert.equal(reloaded.holdings.find((h) => h.itemId === 4000015)?.qty, 40);

  // SVG charts & 30-day history panel render cleanly
  const trendSvg = renderPortfolioTrendSvg(summary);
  assert.match(trendSvg, /<svg class="pf-chart-svg"/);
  const allocHtml = renderPortfolioAllocationHtml(summary);
  assert.match(allocHtml, /pf-donut-big/);
  assert.match(allocHtml, /Scrolls/);
  const histHtml = renderItemHistoryExpansionHtml(
    {
      cozyItemId: 501,
      name: "Gloves ATT 60%",
      usual: 1_500_000,
      change7d: 12.4,
      low7d: 1_300_000,
      high7d: 1_600_000,
      url: "https://cozy.markets/items/501",
      history: [
        { day: "2026-11-01", usual: 1_320_000 },
        { day: "2026-11-15", usual: 1_450_000 },
        { day: "2026-11-28", usual: 1_500_000 },
      ],
    },
    false,
    ""
  );
  assert.match(histHtml, /\+12\.4% \(7d\)/);
  assert.match(histHtml, /pf-spark-svg/);
});

test("Phase 3 Infra: private default port 47821, WireGuard-legal ms_HHMMSS.conf filename, and externalized classic-tables.json", () => {
  assert.equal(ENDPOINT_CONFIG.defaultUrl, "http://127.0.0.1:47821");
  assert.equal(ENDPOINT_CONFIG.legacyDefaultUrl, "http://127.0.0.1:8080");
  const relayMain = readFileSync(path.join(rootDir, "relay/main.go"), "utf8");
  assert.match(relayMain, /127\.0\.0\.1:47821/, "Go relay default HTTPAddr must be 127.0.0.1:47821");

  const fname = buildWireGuardConfFilename(new Date("2026-11-29T14:05:09Z"));
  assert.match(fname, /^ms_\d{6}\.conf$/, "WireGuard conf filename must match ms_HHMMSS.conf");
  const tunnelName = fname.replace(/\.conf$/, "");
  assert.ok(tunnelName.length <= 15 && /^[a-zA-Z0-9_=+.-]+$/.test(tunnelName), "Tunnel name must satisfy WireGuard Windows 15-char ASCII rule");

  const tablesPath = path.join(webDir, "data/classic-tables.json");
  assert.ok(existsSync(tablesPath), "web/data/classic-tables.json must exist");
  const tables = JSON.parse(readFileSync(tablesPath, "utf8"));
  assert.equal(tables.expTable.length, 100);
  assert.equal(tables.expTable[50], CLASSIC_EXP_TABLE[50]);
  assert.equal(tables.jobs["230"], "Cleric");
});

test("Phase 3 Autonomous Timeline: auto-sprint promotion, quick pot-run grace merge, idle gap, and non-destructive merge/split/exclude", () => {
  const storage = createMemoryStorage();
  const store = new TimelineStore({ storage });
  const maps = {
    10003090: { name: "Swamp I", street: "Warning Street", isTown: false },
    103000000: { name: "Kerning City", street: "Victoria", isTown: true },
    102020300: { name: "Wild Boar Land", street: "Perion", isTown: false },
  };
  const t0 = 1_700_000_000_000;

  // Hunt at Swamp I (12 kills over 60s -> qualifies via minKills=10)
  store.onMapEnter(10003090, 5, maps, t0);
  for (let i = 0; i < 12; i++) {
    store.recordTelemetry(10003090, 5, maps, { exp: 500, kills: 1, mobId: 18, mesos: 120, active: true }, t0 + i * 5_000);
  }
  // Brief 30s Kerning City pot run (within default 90s returnGraceSecs -> absorbed into Swamp I sprint!)
  store.onMapEnter(103000000, 5, maps, t0 + 65_000);
  store.onMapEnter(10003090, 5, maps, t0 + 95_000);
  for (let i = 0; i < 6; i++) {
    store.recordTelemetry(10003090, 5, maps, { exp: 500, kills: 1, mobId: 18, mesos: 100, active: true }, t0 + 100_000 + i * 5_000);
  }
  // 10-minute idle gap -> explicit idle block + new sprint at Wild Boar Land
  const t2 = t0 + 12 * 60_000;
  store.onMapEnter(102020300, 5, maps, t2);
  for (let i = 0; i < 15; i++) {
    store.recordTelemetry(102020300, 5, maps, { exp: 800, kills: 1, mobId: 2230101, mesos: 200, active: true }, t2 + i * 5_000);
  }

  const computed = store.compute(t2 + 10 * 60_000);
  assert.equal(computed.sprints.length, 2, "Quick pot-run must merge into Swamp I, leaving 2 distinct sprints");
  assert.ok(computed.blocks.some((b) => b.kind === "idle"), "10m gap must produce an explicit idle gap block");
  assert.equal(computed.sprints[0].kills, 18);

  // Non-destructive exclude & restore
  const firstId = computed.sprints[0].id;
  assert.equal(store.toggleExcludeBlock(firstId, t2 + 10 * 60_000), true);
  assert.equal(store.compute(t2 + 10 * 60_000).sprints.length, 1);
  store.resetEdits();
  assert.equal(store.compute(t2 + 10 * 60_000).sprints.length, 2);

  // Merge adjacent sprints across idle gap & split back
  assert.equal(store.mergeBlockWithNext(firstId, t2 + 10 * 60_000), true);
  assert.equal(store.compute(t2 + 10 * 60_000).sprints.length, 1);
  const mergedId = store.compute(t2 + 10 * 60_000).sprints[0].id;
  assert.equal(store.splitBlock(mergedId, t2 + 10 * 60_000), true);
  assert.ok(store.compute(t2 + 10 * 60_000).sprints.length >= 2);

  // Configurable Auto-Sprint rules recalibrate live
  store.resetEdits();
  store.setRules({ minKills: 50, minActiveMins: 30 });
  assert.equal(store.compute(t2 + 10 * 60_000).sprints.length, 0);
  store.setRules({ minKills: 10, minActiveMins: 2 });
  const pace = store.getPaceProfile(t2 + 10 * 60_000);
  assert.equal(pace.hasData, true);
  assert.ok(pace.xph > 0 && pace.kpm > 0);
});

test("Phase 3 Guided Drop Hunting: Henesys/MeowDB lookup URLs, OSMS scrolls ingestion, alias search, manual mob tagging, and Build-aware map ranking", () => {
  const urls = buildItemLookupUrls(2070005, "Steely Throwing Knives");
  assert.equal(urls.henesys, "https://henesys.gg/items/steely-throwing-knives");
  assert.equal(urls.meowdb, "https://meowdb.com/msclassic/item-db?search=Steely%20Throwing%20Knives");

  // OSMS items.json separates scrolls into a top-level `scrolls` array
  const normalized = normalizeItems({
    items: [{ id: 2070005, name: "Steely Throwing Knives", category: "Consumable", stats: { price: 10000 } }],
    scrolls: [
      {
        id: 2040801,
        name: "Gloves Attack Scroll: Intermediate",
        equip_slot: "Glove",
        stat_type: "Attack",
        tier: "Intermediate",
        success_rate: 60,
        description: "Improves Weapon Attack on gloves. Success rate: 60%",
      },
    ],
  });
  assert.equal(normalized[2040801]?.name, "Gloves Attack Scroll: Intermediate");
  assert.equal(normalized[2040801]?.successRate, 60);
  assert.equal(
    matchesItemSearch("Gloves ATT 60%", 2040801, normalized[2040801].name, normalized[2040801].searchTerms),
    true,
    "Multi-token alias search must match 'Gloves ATT 60%' to Classic 'Gloves Attack Scroll: Intermediate'"
  );
  assert.equal(
    matchesItemSearch("gfa 60", 2040801, normalized[2040801].name, normalized[2040801].searchTerms),
    true
  );

  const storage = createMemoryStorage();
  const dh = new DropHunterStore({ storage });
  dh.addMobToItem(2040804, 2230101);
  const reloaded = new DropHunterStore({ storage });
  assert.deepEqual(reloaded.getMobIds(2040804), [2230101]);

  const mobs = {
    2230101: { name: "Wild Boar", level: 25, exp: 42, hp: 550, pad: 80, pdd: 35, mdd: 30, acc: 50, eva: 8, undead: false },
    100100: { name: "Snail", level: 1, exp: 3, hp: 8, pad: 10, pdd: 0, mdd: 0, acc: 10, eva: 0, undead: false },
  };
  const guideMaps = [
    {
      mapId: 102020300,
      name: "Wild Boar Land",
      street: "Perion",
      avgLevel: 25,
      avgExp: 42,
      totalSpawns: 20,
      spatialDensity: 18,
      mobs: [{ id: 2230101, name: "Wild Boar", level: 25, exp: 42, hp: 550, count: 20 }],
    },
    {
      mapId: 102020100,
      name: "Mixed Trail",
      street: "Perion",
      avgLevel: 20,
      avgExp: 25,
      totalSpawns: 20,
      spatialDensity: 6,
      mobs: [
        { id: 2230101, name: "Wild Boar", level: 25, exp: 42, hp: 550, count: 4 },
        { id: 100100, name: "Snail", level: 1, exp: 3, hp: 8, count: 16 },
      ],
    },
  ];
  const buildInput = buildInputFromSnapshot(null, 30, 130, 1200, {}, {});
  const ranked = rankMapsForDrop([2230101], guideMaps, mobs, buildInput, null);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].mapId, 102020300, "Pure 100% Wild Boar high-density map must outrank diluted mixed map");
  assert.equal(ranked[0].targetSharePct, 100);
  assert.ok(ranked[0].score > ranked[1].score);
});

test("Phase 3 3-Part Net Balance (FM+NPC), Drop Classification, and Top 20 Pace Calibration", () => {
  assert.equal(classifyItemDrop(1302000).isEquip, true);
  assert.equal(classifyItemDrop(2040804).isScroll, true);
  assert.equal(classifyItemDrop(4010000).isOre, true);
  assert.equal(matchesDropFilter(2040804, "scrolls", 1_500_000), true);
  assert.equal(matchesDropFilter(2040804, "valuable", 1_500_000, 250_000), true);
  assert.equal(matchesDropFilter(4000000, "equips", 10), false);

  const model = new SessionModel({ storage: createMemoryStorage() });
  const catalog = {
    maps: { 102020300: { name: "Wild Boar Land", street: "Perion" } },
    mobs: { 2230101: { name: "Wild Boar", level: 25, exp: 42, hp: 550, undead: false } },
    items: {
      2040804: { name: "Gloves ATT 60%", price: 1 },
      2000000: { name: "Red Potion", price: 25 },
      1302000: { name: "Sword", price: 500 },
    },
  };
  const market = { 2040804: { usual: 2_000_000 } };
  model.setCustomItemCost(2000000, 50, market);
  model.applyEvent({ type: "map_change", map_id: 102020300, channel: 1, ts: 1_000 }, catalog, market);
  model.applyEvent({ type: "meso_loot", amount: 10_000, ts: 2_000 }, catalog, market);
  model.applyEvent({ type: "item_loot", item_id: 2040804, qty: 1, ts: 3_000 }, catalog, market);
  model.applyEvent({ type: "item_loot", item_id: 1302000, qty: 2, ts: 4_000 }, catalog, market);
  model.applyEvent({ type: "item_used", item_id: 2000000, qty: 10, ts: 5_000 }, catalog, market);

  const bal = model.getNetBalanceBreakdown(market, catalog.items);
  assert.equal(bal.hasFmPricing, true);
  assert.equal(bal.mesos, 10_000);
  assert.equal(bal.dropsValue, 2_001_000); // 2M FM scroll + 2x500 NPC sword
  assert.equal(bal.supplyCost, 500); // 10x50 custom Red Potion
  assert.equal(bal.net, 2_010_500);
  assert.equal(model.state.equipsLooted, 2);
  assert.equal(model.state.scrollsLooted, 1);
  assert.equal(model.state.maxSingleDropValue, 2_000_000);

  // Sync to My Pace calibrates pace-sensitive Top 20 challenges cleanly
  const baseLib = buildChallengeLibrary(35);
  const calibrated = calibrateChallengesToPace(
    baseLib,
    { hasData: true, xph: 120_000, kpm: 40, netMph: 200_000, grossMph: 260_000, dmgPerMin: 500, sprintsCount: 4 },
    35
  );
  const speedrun = calibrated.find((c) => c.id === "ch_pace_xph");
  const frenzy = calibrated.find((c) => c.id === "ch_pace_kpm");
  assert.ok(speedrun && speedrun.metric === "pace_xph" && speedrun.minXph >= 135_000);
  assert.ok(frenzy && frenzy.metric === "pace_kpm" && frenzy.minKpm === 46);
  // Fixed challenge stays untouched
  assert.equal(calibrated.find((c) => c.id === "ch_level_up")?.target, 1);
});

test("Shared catalog-search & external-links: unified OSMS+Cozy item/mob lookup and centralized Henesys/MeowDB URLs", () => {
  const mapUrls = buildMapLookupUrls(10003090);
  assert.equal(mapUrls.henesys, "https://henesys.gg/maps/10003090");
  assert.equal(mapUrls.meowdb, "https://meowdb.com/msclassic/maps/010003090");

  const mobUrls = buildMobLookupUrls(2230101, "Wild Boar");
  assert.equal(mobUrls.henesys, "https://henesys.gg/monsters/wild-boar");
  assert.equal(mobUrls.meowdb, "https://meowdb.com/msclassic/monsters?search=Wild%20Boar");

  const items = {
    2040801: { name: "Gloves Attack Scroll: Intermediate", cat: "Scroll", price: null, successRate: 60, searchTerms: "glove attack intermediate 60%" },
  };
  const market = {
    2040801: { cozyItemId: 10, gameId: 2040801, name: "Scroll for Gloves for ATT 60%", usual: 4_500_000, basis: "sold", window: "7d", listings: 5, sales: 12, url: "https://cozy.markets/items/10" },
  };
  const merged = buildMergedItemCatalog(items, market);
  assert.equal(merged.get(2040801)?.fmUsual, 4_500_000);
  assert.equal(searchMergedItems(merged, "gloves att 60%")[0]?.id, 2040801);
  assert.equal(resolveItemFromQuery("gfa 60", items, market)?.id, 2040801);
  assert.equal(resolveMobFromQuery("wild boar", { 2230101: { name: "Wild Boar", level: 25, undead: false } })?.id, 2230101);
});

test("Progress & Leveling Roadmap: lifetime rollups, 14-day trend SVG, exact multi-level EXP, and band recommendations", () => {
  assert.match(html, /id="subTabProgress"/);
  assert.match(html, /id="viewProgress"/);

  const now = new Date("2026-11-30T18:00:00Z").getTime();
  const maps = {
    102020300: { name: "Wild Boar Land", street: "Perion", isTown: false },
    105040300: { name: "Ant Tunnel II", street: "Dungeon", isTown: false },
  };
  const mobs = { 2230101: { name: "Wild Boar", level: 25, exp: 42, hp: 550, undead: false } };
  const store = new TimelineStore({ storage: createMemoryStorage() });
  const t0 = now - 3_600_000;
  store.onMapEnter(102020300, 3, maps, t0);
  for (let i = 0; i < 20; i++) {
    store.recordTelemetry(
      102020300,
      3,
      maps,
      { exp: 1200, kills: 1, mobId: 2230101, mesos: 400, dropsValue: 100, supplyCost: 50, drops: 1, active: true },
      t0 + i * 10_000
    );
  }
  // Include an archived past day to verify long-term rollup preservation
  store.archivedDays["2026-11-25"] = {
    day: "2026-11-25",
    activeMs: 3_600_000,
    exp: 140_000,
    kills: 1200,
    netMesos: 250_000,
    drops: 45,
    sprints: 2,
    bestXph: 160_000,
    bestXphMapId: 105040300,
    longestMs: 2_400_000,
    longestMapId: 105040300,
    bestNet: 180_000,
    bestNetMapId: 105040300,
  };

  const computed = store.compute(now);
  const stats = computeLifetimeProgress(computed, store.archivedDays, maps, mobs, now, 14);
  assert.equal(stats.hasData, true);
  assert.equal(stats.sprintsCount, 3);
  assert.equal(stats.totalExp, 140_000 + 24_000);
  assert.equal(stats.totalKills, 1220);
  assert.equal(stats.topMobName, "Wild Boar");
  assert.equal(stats.dailyBuckets.length, 14);
  assert.ok(stats.records.bestXph && stats.records.bestXph.value >= 160_000);

  const svg = renderDailyTrendSvg(stats.dailyBuckets, "exp");
  assert.match(svg, /<svg class="pr-trend-svg"/);
  assert.match(svg, /<polyline/);

  // Exact EXP from Lv. 30 (50%) -> Lv. 32 = 0.5 * exp[30] + exp[31]
  const expectedExp = Math.round(CLASSIC_EXP_TABLE[30] * 0.5) + CLASSIC_EXP_TABLE[31];
  assert.equal(computeExpBetweenLevels(30, 50, 32), expectedExp);

  const guideMaps = [
    {
      mapId: 102020300,
      name: "Wild Boar Land",
      street: "Perion",
      avgLevel: 31,
      avgExp: 42,
      avgHpPerExp: 9,
      totalSpawns: 25,
      spatialDensity: 18,
      mobs: [{ id: 2230101, name: "Wild Boar", level: 31, exp: 42, hp: 378, count: 25 }],
    },
  ];
  const roadmap = computeLevelingRoadmap({
    fromLevel: 30,
    currentPct: 50,
    targetLevel: 35,
    paceXph: 100_000,
    netMph: 150_000,
    avgDailyHours: 2,
    guideMaps,
    jobFilter: "warrior",
    byMap: computed.byMap,
  });
  assert.equal(roadmap.bands.length, 5);
  assert.equal(roadmap.bands[0].recommendedMapName, "Wild Boar Land");
  assert.equal(roadmap.bands[0].paceIsRecorded, true);
  assert.ok(roadmap.estTotalHours !== null && roadmap.estTotalHours > 0);
  assert.ok(roadmap.projectedNetMesos !== null && roadmap.projectedNetMesos > 0);
});

test("Disconnect cleanup (closeActiveSegment) and Customizable Mini HUD layout helpers", () => {
  const storage = createMemoryStorage();
  const tl = new TimelineStore({ storage });
  const maps = { 102020300: { name: "Wild Boar Land", street: "Perion", isTown: false } };
  tl.onMapEnter(102020300, 1, maps, 1_000_000);
  tl.recordTelemetry(102020300, 1, maps, { exp: 5000, kills: 10 }, 1_010_000);
  assert.equal(tl.closeActiveSegment(1_015_000), true);
  assert.equal(tl.closeActiveSegment(1_016_000), false, "closing an already closed segment returns false");

  // Re-entering same map immediately after disconnect must start a fresh segment, not mutate closed one
  tl.onMapEnter(102020300, 1, maps, 1_020_000);
  const segCount = tl.compute(1_025_000).blocks.reduce((sum, b) => sum + b.segmentIds.length, 0);
  assert.equal(segCount, 2);

  // Mini HUD layout sanitization, drag-reorder, and compact window sizing
  const sanitized = sanitizePipLayoutPrefs({ mode: "ticker", widgets: ["net", "xph", "invalid", "net"] });
  assert.deepEqual(sanitized, { mode: "ticker", widgets: ["net", "xph"] });

  const reordered = reorderPipWidgets(["xph", "level", "net", "kills"], "kills", "level");
  assert.deepEqual(reordered, ["xph", "kills", "level", "net"]);

  const tickerClosed = computePipWindowSize({ mode: "ticker", widgets: ["xph", "level", "net"] }, false);
  const tickerEditing = computePipWindowSize({ mode: "ticker", widgets: ["xph", "level", "net"] }, true);
  assert.ok(tickerClosed.height < 60, "Ticker mode must stay ultra-slim when not editing");
  assert.ok(tickerEditing.height > tickerClosed.height + 100, "Editing drawer expands window cleanly");

  const grid2 = computePipWindowSize({ mode: "grid", widgets: ["xph", "level"] }, false);
  const grid4 = computePipWindowSize({ mode: "grid", widgets: ["xph", "level", "net", "kills"] }, false);
  assert.ok(grid4.height > grid2.height, "Grid mode auto-fits height to row count");

  const dock = computePipWindowSize({ mode: "vertical", widgets: ["xph", "level", "vitals"] }, false);
  assert.ok(dock.width < 200, "Vertical side dock stays narrow");
});
