import {
  BUFF_DESCRIPTORS,
  attackIntervalForSpeed,
  buildInputFromSnapshot,
  computeAccuracy,
  computeBaseAccFromStats,
  computeBaseDamageRange,
  computeUnbuffedAccuracy,
  formatHitsDistributionHtml,
  formatJobLabel,
  isAttackSkill,
  parseSkillEffect,
  renderSyncedGearHtml,
  selectDefaultMobIds,
  simulateAgainstMob,
  type CombatBuffId,
  type CombatBuildInput,
  type MobCombatResult,
} from "./combat-calc.js";
import { escapeHtml, formatCompact } from "./constants.js";
import { getEl } from "./dom.js";
import type { CatalogData, CharBuildSnapshot, SkillRecord } from "./types.js";

export interface BuildControllerDeps {
  getCatalog: () => CatalogData;
  getCharBuild: () => CharBuildSnapshot | null;
  getFallbackLevel: () => number | null;
  getFallbackJob: () => number | null;
  getFallbackMaxHp: () => number | null;
}

export class BuildViewController {
  private readonly deps: BuildControllerDeps;
  private readonly syncBadge = getEl("buildSyncBadge");
  private readonly identityText = getEl("buildIdentityText");
  private readonly syncHint = getEl("buildSyncHint");
  private readonly resetSyncBtn = getEl("buildResetSyncBtn");
  private readonly gearDrawerBtn = getEl("buildGearDrawerBtn");
  private readonly gearDrawer = getEl("buildGearDrawer");
  private readonly levelInput = getEl("buildLevelInput");
  private readonly strInput = getEl("buildStrInput");
  private readonly dexInput = getEl("buildDexInput");
  private readonly intInput = getEl("buildIntInput");
  private readonly lukInput = getEl("buildLukInput");
  private readonly waInput = getEl("buildWaInput");
  private readonly maInput = getEl("buildMaInput");
  private readonly accInput = getEl("buildAccInput");
  private readonly critInput = getEl("buildCritInput");
  private readonly skillSelect = getEl("buildSkillSelect");
  private readonly skillLvInput = getEl("buildSkillLvInput");
  private readonly buffsRow = getEl("buildBuffsRow");
  private readonly rangeVal = getEl("buildRangeVal");
  private readonly accVal = getEl("buildAccVal");
  private readonly speedVal = getEl("buildSpeedVal");
  private readonly hpVal = getEl("buildHpVal");
  private readonly mobSearchInput = getEl("buildMobSearchInput");
  private readonly mobDatalist = getEl("buildMobDatalist");
  private readonly addMobBtn = getEl("buildAddMobBtn");
  private readonly mobSortSelect = getEl("buildMobSortSelect");
  private readonly resetMobsBtn = getEl("buildResetMobsBtn");
  private readonly mobsTableBody = getEl("buildMobsTableBody");

  private build: CombatBuildInput;
  private isOverridden = false;
  private hasSyncedSource = false;
  private pinnedMobIds: number[] = [];
  private hiddenMobIds = new Set<number>();
  private datalistPopulated = false;
  private skillsPopulatedKey = "";

  constructor(deps: BuildControllerDeps) {
    this.deps = deps;
    this.build = buildInputFromSnapshot(null, deps.getFallbackLevel(), deps.getFallbackJob(), deps.getFallbackMaxHp(), {}, {});
    this.renderBuffChips();
    this.wireEvents();
  }

  private renderBuffChips(): void {
    this.buffsRow.replaceChildren();
    for (const buff of BUFF_DESCRIPTORS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "buff-chip";
      btn.dataset.buffId = buff.id;
      btn.title = buff.detail;
      btn.textContent = buff.label;
      this.buffsRow.append(btn);
    }
  }

  private wireEvents(): void {
    this.gearDrawerBtn.addEventListener("click", () => {
      const opening = this.gearDrawer.classList.contains("hidden");
      this.gearDrawer.classList.toggle("hidden", !opening);
      this.gearDrawerBtn.setAttribute("aria-expanded", String(opening));
    });

    this.resetSyncBtn.addEventListener("click", () => {
      this.isOverridden = false;
      this.syncFromSnapshot(true);
      this.render();
    });

    const onStatEdit = (ev: Event): void => {
      this.isOverridden = true;
      this.readInputsIntoBuild(ev.target === this.accInput);
      if (ev.target === this.dexInput || ev.target === this.lukInput) {
        this.accInput.value = String(computeUnbuffedAccuracy(this.build));
      }
      this.render();
    };
    for (const el of [
      this.levelInput,
      this.strInput,
      this.dexInput,
      this.intInput,
      this.lukInput,
      this.waInput,
      this.maInput,
      this.accInput,
      this.critInput,
      this.skillLvInput,
    ]) {
      el.addEventListener("input", onStatEdit);
      el.addEventListener("change", onStatEdit);
    }

    this.skillSelect.addEventListener("change", () => {
      this.isOverridden = true;
      const sid = Number(this.skillSelect.value) || 0;
      this.build.skillId = sid;
      const snap = this.deps.getCharBuild();
      const catalog = this.deps.getCatalog();
      const sk = catalog.skills[sid];
      const learnedLv = snap?.skills[sid];
      this.build.skillLevel = learnedLv && learnedLv > 0 ? learnedLv : sk ? sk.maxLevel : 1;
      this.skillLvInput.value = String(this.build.skillLevel);
      this.render();
    });

    this.buffsRow.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const btn = target?.closest("[data-buff-id]");
      if (!btn) return;
      const id = btn.getAttribute("data-buff-id") as CombatBuffId | null;
      if (!id) return;
      this.isOverridden = true;
      this.build.buffs[id] = !this.build.buffs[id];
      this.render();
    });

    const addMobFromSearch = (): void => {
      const q = this.mobSearchInput.value.trim().toLowerCase();
      if (!q) return;
      const mobs = this.deps.getCatalog().mobs;
      const idMatch = q.match(/#(\d+)$/);
      let foundId: number | null = idMatch ? Number(idMatch[1]) : null;
      if (foundId === null || !mobs[foundId]) {
        const exact = Object.entries(mobs).find(([, m]) => m.name.toLowerCase() === q);
        const partial = exact ?? Object.entries(mobs).find(([, m]) => m.name.toLowerCase().includes(q));
        foundId = partial ? Number(partial[0]) : null;
      }
      if (foundId !== null && mobs[foundId]) {
        this.hiddenMobIds.delete(foundId);
        if (!this.pinnedMobIds.includes(foundId)) this.pinnedMobIds.unshift(foundId);
        this.mobSearchInput.value = "";
        this.render();
      }
    };
    this.addMobBtn.addEventListener("click", addMobFromSearch);
    this.mobSearchInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        addMobFromSearch();
      }
    });

    this.mobSortSelect.addEventListener("change", () => this.render());
    this.resetMobsBtn.addEventListener("click", () => {
      this.pinnedMobIds = [];
      this.hiddenMobIds.clear();
      this.render();
    });

    this.mobsTableBody.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const btn = target?.closest("[data-remove-mob-id]");
      if (!btn) return;
      const id = Number(btn.getAttribute("data-remove-mob-id"));
      if (!Number.isFinite(id)) return;
      this.pinnedMobIds = this.pinnedMobIds.filter((x) => x !== id);
      this.hiddenMobIds.add(id);
      this.render();
    });
  }

  public syncFromSnapshot(force = false): void {
    const snap = this.deps.getCharBuild();
    const catalog = this.deps.getCatalog();
    this.hasSyncedSource = snap !== null;
    if (!force && this.isOverridden) return;
    this.build = buildInputFromSnapshot(
      snap,
      this.deps.getFallbackLevel(),
      this.deps.getFallbackJob(),
      this.deps.getFallbackMaxHp(),
      catalog.items,
      catalog.skills
    );
    this.writeBuildToInputs();
  }

  private writeBuildToInputs(): void {
    this.levelInput.value = String(this.build.level);
    this.strInput.value = String(this.build.str);
    this.dexInput.value = String(this.build.dex);
    this.intInput.value = String(this.build.int);
    this.lukInput.value = String(this.build.luk);
    this.waInput.value = String(this.build.wa);
    this.maInput.value = String(this.build.ma);
    this.accInput.value = String(computeUnbuffedAccuracy(this.build));
    this.critInput.value = String(this.build.critRate);
    this.skillLvInput.value = String(this.build.skillLevel);
  }

  private readInputsIntoBuild(accEditedDirectly = false): void {
    this.build.level = Math.max(1, Math.min(200, Math.round(Number(this.levelInput.value) || 1)));
    this.build.str = Math.max(4, Math.min(9999, Math.round(Number(this.strInput.value) || 4)));
    this.build.dex = Math.max(4, Math.min(9999, Math.round(Number(this.dexInput.value) || 4)));
    this.build.int = Math.max(4, Math.min(9999, Math.round(Number(this.intInput.value) || 4)));
    this.build.luk = Math.max(4, Math.min(9999, Math.round(Number(this.lukInput.value) || 4)));
    this.build.wa = Math.max(0, Math.min(999, Math.round(Number(this.waInput.value) || 0)));
    this.build.ma = Math.max(0, Math.min(999, Math.round(Number(this.maInput.value) || 0)));
    if (accEditedDirectly) {
      const desiredTotal = Math.max(0, Math.min(999, Math.round(Number(this.accInput.value) || 0)));
      const statBase = computeBaseAccFromStats(this.build.dex, this.build.luk, this.build.job);
      this.build.accBonus = desiredTotal - statBase;
    }
    this.build.critRate = Math.max(0, Math.min(100, Math.round(Number(this.critInput.value) || 0)));
    this.build.skillLevel = Math.max(1, Math.min(30, Math.round(Number(this.skillLvInput.value) || 1)));
  }

  private ensureCatalogOptions(): void {
    const catalog = this.deps.getCatalog();
    if (!this.datalistPopulated && Object.keys(catalog.mobs).length > 0) {
      const frag = document.createDocumentFragment();
      const sorted = Object.entries(catalog.mobs)
        .filter(([, m]) => m && m.name && m.hp && m.level)
        .sort((a, b) => (a[1].level ?? 0) - (b[1].level ?? 0) || a[1].name.localeCompare(b[1].name));
      for (const [id, m] of sorted) {
        const opt = document.createElement("option");
        opt.value = `${m.name} (Lv.${m.level}) #${id}`;
        frag.append(opt);
      }
      this.mobDatalist.replaceChildren(frag);
      this.datalistPopulated = true;
    }

    const snap = this.deps.getCharBuild();
    const key = `${Object.keys(catalog.skills).length}:${snap ? Object.keys(snap.skills).join(",") : ""}`;
    if (key !== this.skillsPopulatedKey) {
      this.skillsPopulatedKey = key;
      const frag = document.createDocumentFragment();
      const baseOpt = document.createElement("option");
      baseOpt.value = "0";
      baseOpt.textContent = "Basic Attack (100%)";
      frag.append(baseOpt);

      const allAttackSkills = Object.values(catalog.skills).filter(isAttackSkill);
      const learnedIds = new Set<number>(snap ? Object.keys(snap.skills).map(Number) : []);
      allAttackSkills.sort((a, b) => {
        const la = learnedIds.has(a.id) ? 0 : 1;
        const lb = learnedIds.has(b.id) ? 0 : 1;
        if (la !== lb) return la - lb;
        return a.name.localeCompare(b.name);
      });
      const nameCounts = new Map<string, number>();
      for (const sk of allAttackSkills) {
        nameCounts.set(sk.name, (nameCounts.get(sk.name) || 0) + 1);
      }
      for (const sk of allAttackSkills) {
        const learnedLv = snap?.skills[sk.id];
        const eff = parseSkillEffect(sk, learnedLv || sk.maxLevel);
        const opt = document.createElement("option");
        opt.value = String(sk.id);
        const clsTag = (nameCounts.get(sk.name) || 0) > 1 && sk.className ? ` · ${sk.className}` : "";
        opt.textContent = `${learnedLv ? "★ " : ""}${sk.name}${clsTag} (${eff.summary})`;
        frag.append(opt);
      }
      this.skillSelect.replaceChildren(frag);
      this.skillSelect.value = String(this.build.skillId);
    }
  }

  public render(): void {
    const catalog = this.deps.getCatalog();
    const snap = this.deps.getCharBuild();
    this.ensureCatalogOptions();
    this.skillSelect.value = String(this.build.skillId);

    const range = computeBaseDamageRange(this.build);
    const acc = computeAccuracy(this.build);
    const castSec = attackIntervalForSpeed(this.build.attackSpeed, this.build.buffs.booster);
    const effHp = Math.round(this.build.maxHp * (this.build.buffs.hyper_body ? 1.6 : 1));

    // Clear sync status badge
    if (this.hasSyncedSource && !this.isOverridden) {
      this.syncBadge.textContent = "● Auto-Synced";
      this.syncBadge.className = "pill active-state";
      this.syncHint.textContent = `${snap?.equips.length ?? 0} equips & ${Object.keys(snap?.skills ?? {}).length} skills synced live`;
      this.resetSyncBtn.classList.add("hidden");
    } else if (this.hasSyncedSource && this.isOverridden) {
      this.syncBadge.textContent = "✎ What-If Override";
      this.syncBadge.className = "pill paused";
      this.syncHint.textContent = "Testing custom stats/buffs against synced baseline";
      this.resetSyncBtn.classList.remove("hidden");
    } else {
      this.syncBadge.textContent = "○ Manual / Preview";
      this.syncBadge.className = "pill offline";
      this.syncHint.textContent = "Change map or CC once in-game to auto-sync stats, gear & skills.";
      this.resetSyncBtn.classList.add("hidden");
    }

    this.identityText.textContent = `Lv. ${this.build.level} ${formatJobLabel(this.build.job)} · ${range.weaponLabel}`;
    this.gearDrawerBtn.textContent = `🎒 Synced Gear & Skills${snap ? ` (${snap.equips.length})` : ""}`;
    this.gearDrawer.innerHTML = renderSyncedGearHtml(snap, catalog.items, catalog.skills);

    // Update buff chip active states
    for (const btn of this.buffsRow.querySelectorAll("[data-buff-id]")) {
      const id = btn.getAttribute("data-buff-id") as CombatBuffId;
      btn.classList.toggle("active", Boolean(this.build.buffs[id]));
    }

    this.rangeVal.textContent = `${range.min.toLocaleString()} ~ ${range.max.toLocaleString()}`;
    this.accVal.textContent = String(acc);
    this.speedVal.textContent = `${castSec.toFixed(2)}s / cast`;
    this.hpVal.textContent = `${effHp.toLocaleString()} HP`;

    // Render multi-mob comparison table
    if (Object.keys(catalog.mobs).length === 0) {
      this.mobsTableBody.innerHTML = `<tr><td colspan="10" class="empty-cell">Loading monster catalog…</td></tr>`;
      return;
    }

    const mobIds = selectDefaultMobIds(catalog.mobs, this.build.level, this.pinnedMobIds, this.hiddenMobIds, 10);
    const skill = this.build.skillId > 0 ? catalog.skills[this.build.skillId] : null;
    const rows: MobCombatResult[] = mobIds
      .map((id) => simulateAgainstMob(this.build, id, catalog.mobs[id], skill))
      .filter((r) => r.hp > 0);

    const sortBy = this.mobSortSelect.value || "exp_sec";
    rows.sort((a, b) => {
      if (sortBy === "ttk") return a.avgTtkSec - b.avgTtkSec;
      if (sortBy === "hit") return b.hitRatePct - a.hitRatePct || b.expPerSec - a.expPerSec;
      if (sortBy === "level") return b.level - a.level;
      if (sortBy === "hp") return a.hp - b.hp;
      return b.expPerSec - a.expPerSec;
    });

    if (rows.length === 0) {
      this.mobsTableBody.innerHTML = `<tr><td colspan="10" class="empty-cell">No monsters selected. Use <strong>+ Add</strong> or click <strong>↺ ±4 Lv</strong>.</td></tr>`;
      return;
    }

    this.mobsTableBody.innerHTML = rows
      .map((r) => {
        const hitClass = r.hitRatePct >= 99.9 ? "hit-perfect" : r.hitRatePct >= 80 ? "hit-warn" : "hit-low";
        const hitTitle = r.accNeeded100 > 0 ? `Need ${r.accNeeded100} ACC for 100% hit (Mob EVA ${r.eva})` : "100% accuracy";
        const elemBadge = r.elementNote ? `<span class="mini-tag" style="margin-left:6px">${escapeHtml(r.elementNote)}</span>` : "";
        return `
          <tr>
            <td><strong>${escapeHtml(r.name)}</strong>${elemBadge}</td>
            <td class="num">Lv.${r.level}</td>
            <td class="num">${r.hp.toLocaleString()} <span class="muted small">/ ${r.exp.toLocaleString()}</span></td>
            <td class="num">${r.minCastDmg.toLocaleString()}–${r.maxCastDmg.toLocaleString()}</td>
            <td class="num ${hitClass}" title="${escapeHtml(hitTitle)}">${r.hitRatePct.toFixed(r.hitRatePct === 100 ? 0 : 1)}%</td>
            <td>${formatHitsDistributionHtml(r.hitsDist)}</td>
            <td class="num">${r.avgTtkSec.toFixed(2)}s</td>
            <td class="num accent"><strong>${formatCompact(Math.round(r.expPerSec * 3600))}/h</strong> <span class="muted small">(${r.expPerSec}/s)</span></td>
            <td class="num muted" title="Estimated touch damage ~${r.touchDmg}">${r.hitsToDie} hits</td>
            <td class="num"><button class="row-remove-btn" type="button" data-remove-mob-id="${r.mobId}" title="Remove from comparison">✕</button></td>
          </tr>
        `;
      })
      .join("");
  }

  public getCombatContext(): { buildInput: CombatBuildInput; skill: SkillRecord | null } {
    const cat = this.deps.getCatalog();
    const skill = this.build.skillId > 0 ? cat.skills[this.build.skillId] ?? null : null;
    return { buildInput: { ...this.build, buffs: { ...this.build.buffs } }, skill };
  }
}
