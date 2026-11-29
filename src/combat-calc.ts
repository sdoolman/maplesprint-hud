import { JOB_NAMES, escapeHtml } from "./constants.js";
import type { CharBuildSnapshot, EquippedGearStat, ItemRecord, MobRecord, SkillRecord } from "./types.js";

export type CombatBuffId =
  | "hyper_body"
  | "att_pill"
  | "magic_pill"
  | "bless"
  | "rage"
  | "booster";

export interface CombatBuildInput {
  level: number;
  job: number;
  str: number;
  dex: number;
  int: number;
  luk: number;
  wa: number;
  ma: number;
  accBonus: number;
  wdef: number;
  maxHp: number;
  critRate: number;
  critDmgPct: number;
  masteryLevel: number;
  weaponItemId: number | null;
  attackSpeed: number;
  skillId: number;
  skillLevel: number;
  buffs: Record<CombatBuffId, boolean>;
}

export interface ParsedSkillEffect {
  skillId: number;
  name: string;
  level: number;
  maxLevel: number;
  isMagic: boolean;
  damagePct: number;
  basicMagicAttack: number;
  hitsPerCast: number;
  mobCount: number;
  mpCost: number;
  element: string | null;
  summary: string;
}

export interface HitDistBucket {
  hits: number;
  pct: number;
}

export interface MobCombatResult {
  mobId: number;
  name: string;
  level: number;
  hp: number;
  exp: number;
  eva: number;
  pdd: number;
  pad: number;
  minCastDmg: number;
  maxCastDmg: number;
  avgCastDmg: number;
  hitRatePct: number;
  accNeeded100: number;
  hitsDist: HitDistBucket[];
  avgHits: number;
  avgTtkSec: number;
  dps: number;
  expPerSec: number;
  touchDmg: number;
  hitsToDie: number;
  elementNote: string | null;
}

export interface WeaponProfile {
  label: string;
  multiplier: number;
  isMagic: boolean;
  primary: "str" | "dex" | "int" | "luk";
  secondary: "str" | "dex" | "int" | "luk";
  defaultSpeed: number;
}

export const EQUIP_SLOT_NAMES: Record<number, string> = {
  1: "Hat",
  2: "Face",
  3: "Eye",
  4: "Earrings",
  5: "Top / Overall",
  6: "Bottom",
  7: "Shoes",
  8: "Gloves",
  9: "Cape",
  10: "Shield",
  11: "Weapon",
  12: "Ring",
  13: "Ring",
  14: "Ring",
  15: "Ring",
  17: "Pendant",
};

export const BUFF_DESCRIPTORS: ReadonlyArray<{ id: CombatBuffId; label: string; detail: string }> = Object.freeze([
  { id: "booster", label: "Booster", detail: "+2 Atk Speed" },
  { id: "att_pill", label: "Warrior / Sniper Pill", detail: "+5 WA · +10 Acc" },
  { id: "magic_pill", label: "Wizard Elixir", detail: "+20 MA" },
  { id: "bless", label: "Bless", detail: "+20 Acc · +20 WDEF" },
  { id: "rage", label: "Rage", detail: "+20 WA" },
  { id: "hyper_body", label: "Hyper Body", detail: "+60% Max HP" },
]);

export function resolveWeaponProfile(weaponItemId: number | null, job: number): WeaponProfile {
  const prefix = weaponItemId ? Math.floor(weaponItemId / 10_000) : 0;
  switch (prefix) {
    case 130: return { label: "1H Sword", multiplier: 4.0, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 5 };
    case 131: return { label: "1H Axe", multiplier: 4.4, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 6 };
    case 132: return { label: "1H Blunt", multiplier: 4.4, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 6 };
    case 133: return { label: "Dagger", multiplier: 3.6, isMagic: false, primary: "luk", secondary: "dex", defaultSpeed: 4 };
    case 137: return { label: "Wand", multiplier: 1.0, isMagic: true, primary: "int", secondary: "luk", defaultSpeed: 6 };
    case 138: return { label: "Staff", multiplier: 1.0, isMagic: true, primary: "int", secondary: "luk", defaultSpeed: 7 };
    case 140: return { label: "2H Sword", multiplier: 4.6, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 6 };
    case 141: return { label: "2H Axe", multiplier: 4.8, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 7 };
    case 142: return { label: "2H Blunt", multiplier: 4.8, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 7 };
    case 143: return { label: "Spear", multiplier: 5.0, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 7 };
    case 144: return { label: "Polearm", multiplier: 5.0, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 8 };
    case 145: return { label: "Bow", multiplier: 3.4, isMagic: false, primary: "dex", secondary: "str", defaultSpeed: 6 };
    case 146: return { label: "Crossbow", multiplier: 3.6, isMagic: false, primary: "dex", secondary: "str", defaultSpeed: 6 };
    case 147: return { label: "Claw", multiplier: 3.6, isMagic: false, primary: "luk", secondary: "dex", defaultSpeed: 4 };
    default: {
      if (job >= 200 && job < 300) return { label: "Staff / Wand", multiplier: 1.0, isMagic: true, primary: "int", secondary: "luk", defaultSpeed: 6 };
      if (job >= 300 && job < 400) return { label: "Bow", multiplier: 3.4, isMagic: false, primary: "dex", secondary: "str", defaultSpeed: 6 };
      if (job >= 400 && job < 500) return { label: "Claw", multiplier: 3.6, isMagic: false, primary: "luk", secondary: "dex", defaultSpeed: 4 };
      return { label: "Polearm / 2H", multiplier: 4.6, isMagic: false, primary: "str", secondary: "dex", defaultSpeed: 6 };
    }
  }
}

export function attackIntervalForSpeed(speedStage: number, boosted: boolean): number {
  const effective = Math.max(2, Math.min(9, Math.round(speedStage) - (boosted ? 2 : 0)));
  // Classic MapleStory attack frame cadence (seconds per cast)
  const table: Record<number, number> = {
    2: 0.54,
    3: 0.60,
    4: 0.66,
    5: 0.72,
    6: 0.78,
    7: 0.87,
    8: 0.96,
    9: 1.05,
  };
  return table[effective] ?? 0.78;
}

export function sumEquippedGear(equips: readonly EquippedGearStat[]): {
  str: number;
  dex: number;
  int: number;
  luk: number;
  maxHp: number;
  maxMp: number;
  wa: number;
  ma: number;
  wdef: number;
  mdef: number;
  acc: number;
  eva: number;
  crt: number;
  crd: number;
  weaponItemId: number | null;
} {
  const totals = {
    str: 0,
    dex: 0,
    int: 0,
    luk: 0,
    maxHp: 0,
    maxMp: 0,
    wa: 0,
    ma: 0,
    wdef: 0,
    mdef: 0,
    acc: 0,
    eva: 0,
    crt: 0,
    crd: 0,
    weaponItemId: null as number | null,
  };
  for (const eq of equips) {
    totals.str += Number(eq.str) || 0;
    totals.dex += Number(eq.dex) || 0;
    totals.int += Number(eq.int) || 0;
    totals.luk += Number(eq.luk) || 0;
    totals.maxHp += Number(eq.max_hp) || 0;
    totals.maxMp += Number(eq.max_mp) || 0;
    totals.wa += Number(eq.wa) || 0;
    totals.ma += Number(eq.ma) || 0;
    totals.wdef += Number(eq.wdef) || 0;
    totals.mdef += Number(eq.mdef) || 0;
    totals.acc += Number(eq.acc) || 0;
    totals.eva += Number(eq.eva) || 0;
    totals.crt += Number(eq.crt) || 0;
    totals.crd += Number(eq.crd) || 0;
    if (eq.slot === 11) totals.weaponItemId = eq.item_id;
  }
  return totals;
}

export function isAttackSkill(skill: SkillRecord): boolean {
  if (!skill) return false;
  const kind = skill.kind;
  if (kind === "attack" || kind === "action_hitbox" || kind === "weapon_projectile") {
    const sample = skill.allLevelStats[skill.allLevelStats.length - 1] || "";
    return /damage\s+\d+%|\d+%\s+(?:in\s+)?damage|basic attack\s+\d+/i.test(sample);
  }
  const sample = skill.allLevelStats[skill.allLevelStats.length - 1] || "";
  return /basic attack\s+\d+|damage\s+\d+%/i.test(sample) && kind !== "self_buff" && kind !== "passive";
}

function detectSkillElement(skillName: string): string | null {
  if (/fire|flame|explosion|meteor/i.test(skillName)) return "Fire";
  if (/poison|mist/i.test(skillName)) return "Poison";
  if (/cold|ice|blizzard/i.test(skillName)) return "Ice";
  if (/thunder|lightning|chain/i.test(skillName)) return "Lightning";
  if (/holy|heal|shining|genesis/i.test(skillName)) return "Holy";
  return null;
}

export function parseSkillEffect(skill: SkillRecord | null | undefined, requestedLevel: number): ParsedSkillEffect {
  if (!skill) {
    return {
      skillId: 0,
      name: "Basic Attack",
      level: 1,
      maxLevel: 1,
      isMagic: false,
      damagePct: 100,
      basicMagicAttack: 0,
      hitsPerCast: 1,
      mobCount: 1,
      mpCost: 0,
      element: null,
      summary: "100% × 1 hit",
    };
  }
  const lv = Math.max(1, Math.min(skill.maxLevel || 1, Math.round(requestedLevel) || 1));
  const statStr = skill.allLevelStats[Math.min(lv - 1, Math.max(0, skill.allLevelStats.length - 1))] || "";

  const hitsFromArray = Array.isArray(skill.attackCount)
    ? skill.attackCount[Math.min(lv - 1, skill.attackCount.length - 1)] || 1
    : skill.attackCount || 1;
  const xHitsMatch = statStr.match(/attack\s+(\d+)x/i);
  const hitsPerCast = xHitsMatch ? Math.max(1, Number(xHitsMatch[1])) : Math.max(1, hitsFromArray);

  const mobCount = Array.isArray(skill.mobCount)
    ? skill.mobCount[Math.min(lv - 1, skill.mobCount.length - 1)] || 1
    : skill.mobCount || 1;

  const mpMatch = statStr.match(/MP\s*-(\d+)/i);
  const mpCost = mpMatch ? Number(mpMatch[1]) : 0;

  const basicMagicMatch = statStr.match(/basic attack\s+(\d+)/i);
  if (basicMagicMatch) {
    const basicMagicAttack = Number(basicMagicMatch[1]) || 40;
    return {
      skillId: skill.id,
      name: skill.name,
      level: lv,
      maxLevel: skill.maxLevel,
      isMagic: true,
      damagePct: 100,
      basicMagicAttack,
      hitsPerCast,
      mobCount,
      mpCost,
      element: detectSkillElement(skill.name),
      summary: `Spell Atk ${basicMagicAttack}${hitsPerCast > 1 ? ` ×${hitsPerCast}` : ""}${mobCount > 1 ? ` (${mobCount} mobs)` : ""}`,
    };
  }

  const dmgPctMatch =
    statStr.match(/damage\s+(\d+)%/i) ||
    statStr.match(/(\d+)%\s+(?:in\s+)?damage/i) ||
    statStr.match(/with\s+(\d+)%\s+damage/i);
  const damagePct = dmgPctMatch ? Math.max(10, Number(dmgPctMatch[1])) : 100;

  return {
    skillId: skill.id,
    name: skill.name,
    level: lv,
    maxLevel: skill.maxLevel,
    isMagic: false,
    damagePct,
    basicMagicAttack: 0,
    hitsPerCast,
    mobCount,
    mpCost,
    element: detectSkillElement(skill.name),
    summary: `${damagePct}%${hitsPerCast > 1 ? ` ×${hitsPerCast}` : ""}${mobCount > 1 ? ` · ${mobCount} mobs` : ""}`,
  };
}

export function buildInputFromSnapshot(
  snap: CharBuildSnapshot | null,
  fallbackLevel: number | null,
  fallbackJob: number | null,
  fallbackMaxHp: number | null,
  items: Record<number, ItemRecord>,
  skills: Record<number, SkillRecord>
): CombatBuildInput {
  const emptyBuffs: Record<CombatBuffId, boolean> = {
    hyper_body: false,
    att_pill: false,
    magic_pill: false,
    bless: false,
    rage: false,
    booster: false,
  };

  if (!snap) {
    const lv = fallbackLevel ?? 30;
    const job = fallbackJob ?? 130;
    const isMage = job >= 200 && job < 300;
    const isBow = job >= 300 && job < 400;
    const isThief = job >= 400 && job < 500;
    return {
      level: lv,
      job,
      str: !isMage && !isBow && !isThief ? Math.round(lv * 3.8) : 4,
      dex: isBow ? Math.round(lv * 3.8) : isMage ? 4 : Math.round(lv * 1.5),
      int: isMage ? Math.round(lv * 4.2) : 4,
      luk: isThief ? Math.round(lv * 3.8) : isMage ? Math.round(lv * 0.8) : 4,
      wa: isMage ? 0 : 45,
      ma: isMage ? 45 : 0,
      accBonus: 10,
      wdef: 150,
      maxHp: fallbackMaxHp ?? Math.max(500, lv * 45),
      critRate: 5,
      critDmgPct: 140,
      masteryLevel: lv >= 30 ? 5 : 0,
      weaponItemId: null,
      attackSpeed: 6,
      skillId: 0,
      skillLevel: 1,
      buffs: emptyBuffs,
    };
  }

  const gear = sumEquippedGear(snap.equips);
  const weaponItem = gear.weaponItemId ? items[gear.weaponItemId] : null;
  const profile = resolveWeaponProfile(gear.weaponItemId, snap.job ?? fallbackJob ?? 100);

  // Extract passive accuracy, crit, and mastery from learned skills
  let passiveAcc = 0;
  let passiveCrit = 0;
  let masteryLevel = 0;
  let bestAttackSkillId = 0;
  let bestAttackSkillLv = 1;
  let bestAttackScore = -1;

  for (const [sidStr, lv] of Object.entries(snap.skills)) {
    const sid = Number(sidStr);
    if (!lv || lv <= 0) continue;
    const sk = skills[sid];
    const name = sk?.name || "";
    const statLine = sk?.allLevelStats?.[Math.min(lv - 1, Math.max(0, (sk.allLevelStats?.length ?? 1) - 1))] || "";
    if (/mastery/i.test(name)) {
      masteryLevel = Math.max(masteryLevel, lv);
    }
    if (sk?.kind === "passive" || sid === 1000002 || sid === 4000000) {
      const accMatch = statLine.match(/Accuracy\s*\+(\d+)/i);
      if (accMatch) passiveAcc += Number(accMatch[1]) || 0;
      else if (sid === 1000002) passiveAcc += lv >= 15 ? 20 : 4 + lv;
      else if (sid === 4000000) passiveAcc += lv;

      const critMatch = statLine.match(/Critical Rate\s*\+(\d+)%/i);
      if (critMatch) passiveCrit += Number(critMatch[1]) || 0;
      else if (sid === 1000002) passiveCrit += Math.min(5, Math.ceil(lv / 3));
    }
    if (sk && isAttackSkill(sk)) {
      const parsed = parseSkillEffect(sk, lv);
      const score = parsed.isMagic
        ? parsed.basicMagicAttack * parsed.hitsPerCast
        : parsed.damagePct * parsed.hitsPerCast * (parsed.mobCount > 1 ? 1.15 : 1);
      if (score > bestAttackScore) {
        bestAttackScore = score;
        bestAttackSkillId = sid;
        bestAttackSkillLv = lv;
      }
    }
  }

  const hasBooster = Object.keys(snap.skills).some((sid) => /booster/i.test(skills[Number(sid)]?.name || ""));

  return {
    level: snap.level ?? fallbackLevel ?? 30,
    job: snap.job ?? fallbackJob ?? 100,
    str: snap.str + gear.str,
    dex: snap.dex + gear.dex,
    int: snap.int + gear.int,
    luk: snap.luk + gear.luk,
    wa: gear.wa || weaponItem?.stats?.incWAT || 0,
    ma: gear.ma || weaponItem?.stats?.incMAT || 0,
    accBonus: gear.acc + passiveAcc,
    wdef: gear.wdef,
    maxHp: fallbackMaxHp ?? Math.max(400, (snap.level ?? 30) * 45 + gear.maxHp),
    critRate: Math.min(100, gear.crt + passiveCrit),
    critDmgPct: 140 + gear.crd,
    masteryLevel,
    weaponItemId: gear.weaponItemId,
    attackSpeed: weaponItem?.stats?.attackSpeed ?? profile.defaultSpeed,
    skillId: bestAttackSkillId,
    skillLevel: bestAttackSkillLv,
    buffs: {
      ...emptyBuffs,
      booster: hasBooster,
    },
  };
}

export function computeBaseAccFromStats(dex: number, luk: number, job: number): number {
  const isMage = job >= 200 && job < 300;
  const isBowOrThief = job >= 300 && job < 500;
  const dexMult = isBowOrThief ? 0.6 : 0.8;
  const lukMult = isMage ? 0.3 : 0.5;
  return Math.max(0, Math.floor(dex * dexMult + luk * lukMult));
}

export function computeUnbuffedAccuracy(build: Pick<CombatBuildInput, "dex" | "luk" | "job" | "accBonus">): number {
  return Math.max(0, computeBaseAccFromStats(build.dex, build.luk, build.job) + build.accBonus);
}

export function computeAccuracy(build: CombatBuildInput): number {
  const baseAcc = computeUnbuffedAccuracy(build);
  const buffAcc = (build.buffs.att_pill ? 10 : 0) + (build.buffs.bless ? 20 : 0);
  return Math.max(0, baseAcc + buffAcc);
}

export function computeHitRatePct(acc: number, charLevel: number, mobLevel: number, mobEva: number): { hitPct: number; accNeeded100: number } {
  const eva = Math.max(0, Number(mobEva) || 0);
  if (eva <= 0) return { hitPct: 100, accNeeded100: 0 };
  const lvDiff = Math.max(0, mobLevel - charLevel);
  const acc100 = Math.ceil((55.2 + 2.15 * lvDiff) * (eva / 15));
  if (acc >= acc100) return { hitPct: 100, accNeeded100: acc100 };
  const acc0 = acc100 * 0.5;
  if (acc <= acc0) return { hitPct: 0, accNeeded100: acc100 };
  const pct = Math.max(0, Math.min(100, ((acc - acc0) / (acc100 - acc0)) * 100));
  return { hitPct: Number(pct.toFixed(1)), accNeeded100: acc100 };
}

export function computeBaseDamageRange(build: CombatBuildInput): {
  min: number;
  max: number;
  weaponLabel: string;
  isMagic: boolean;
  effectiveWa: number;
  effectiveMa: number;
  masteryPct: number;
} {
  const profile = resolveWeaponProfile(build.weaponItemId, build.job);
  const masteryPct = Math.min(0.6, 0.1 + Math.max(0, build.masteryLevel) * 0.025);
  const effectiveWa = Math.max(1, build.wa + (build.buffs.att_pill ? 5 : 0) + (build.buffs.rage ? 20 : 0));
  const effectiveMa = Math.max(1, build.ma + build.int + (build.buffs.magic_pill ? 20 : 0));

  if (profile.isMagic) {
    const max = Math.max(1, Math.round(((effectiveMa * effectiveMa) / 1000 + effectiveMa) / 30 + build.int / 200));
    const min = Math.max(1, Math.round(((effectiveMa * effectiveMa) / 1000 + effectiveMa * masteryPct * 0.9) / 30 + build.int / 200));
    return { min, max, weaponLabel: profile.label, isMagic: true, effectiveWa, effectiveMa, masteryPct };
  }

  const statMap = { str: build.str, dex: build.dex, int: build.int, luk: build.luk };
  const primary = statMap[profile.primary];
  const secondary = statMap[profile.secondary];
  const max = Math.max(1, Math.round(((primary * profile.multiplier + secondary) * effectiveWa) / 100));
  const min = Math.max(1, Math.round(((primary * profile.multiplier * 0.9 * masteryPct + secondary) * effectiveWa) / 100));
  return {
    min: Math.min(min, max),
    max,
    weaponLabel: profile.label,
    isMagic: false,
    effectiveWa,
    effectiveMa,
    masteryPct,
  };
}

/** Exact discrete convolution for Hits-to-Kill probability distribution (zero random jitter). */
export function computeHitsToKillDistribution(
  mobHp: number,
  minHit: number,
  maxHit: number,
  hitProb: number,
  critProb: number,
  critMult: number,
  maxCasts = 12
): { dist: HitDistBucket[]; avgHits: number } {
  const hp = Math.max(1, Math.round(mobHp));
  if (hitProb <= 0.001 || maxHit <= 0) {
    return { dist: [{ hits: maxCasts, pct: 100 }], avgHits: maxCasts };
  }
  const BINS = 24;
  // Build single-cast outcome PMF: array of { dmg, p }
  const outcomes: Array<{ dmg: number; p: number }> = [];
  if (hitProb < 0.999) outcomes.push({ dmg: 0, p: 1 - hitProb });
  const pBinNormal = (hitProb * (1 - critProb)) / BINS;
  const pBinCrit = (hitProb * critProb) / BINS;
  for (let i = 0; i < BINS; i++) {
    const frac = i / (BINS - 1);
    const raw = Math.max(1, Math.round(minHit + (maxHit - minHit) * frac));
    if (pBinNormal > 0) outcomes.push({ dmg: raw, p: pBinNormal });
    if (pBinCrit > 0) outcomes.push({ dmg: Math.max(1, Math.round(raw * critMult)), p: pBinCrit });
  }

  // Bucket HP progress into 120 states (0..119 = alive, 120 = dead)
  const STATES = Math.min(hp, 120);
  const scale = STATES / hp;
  let alive = new Float64Array(STATES);
  alive[0] = 1.0;

  const killProbs: Array<{ hits: number; p: number }> = [];
  let totalKilled = 0;
  let expectedHits = 0;

  for (let cast = 1; cast <= maxCasts; cast++) {
    const next = new Float64Array(STATES);
    let killedThisCast = 0;
    for (let s = 0; s < STATES; s++) {
      const ps = alive[s];
      if (ps < 1e-9) continue;
      for (const o of outcomes) {
        if (o.dmg === 0) {
          next[s] += ps * o.p;
          continue;
        }
        const curDmg = s / scale + o.dmg;
        if (curDmg >= hp) {
          killedThisCast += ps * o.p;
        } else {
          const ns = Math.min(STATES - 1, Math.floor(curDmg * scale));
          next[ns] += ps * o.p;
        }
      }
    }
    if (killedThisCast > 0.005) {
      killProbs.push({ hits: cast, p: killedThisCast });
    }
    totalKilled += killedThisCast;
    expectedHits += cast * killedThisCast;
    alive = next;
    if (totalKilled >= 0.998) break;
  }

  const remaining = Math.max(0, 1 - totalKilled);
  if (remaining > 0.005) {
    const avgSingle = outcomes.reduce((s, o) => s + o.dmg * o.p, 0);
    const tailHits = avgSingle > 0 ? Math.max(maxCasts + 1, Math.ceil(hp / avgSingle)) : maxCasts + 1;
    expectedHits += remaining * tailHits;
    killProbs.push({ hits: tailHits, p: remaining });
  }

  const dist: HitDistBucket[] = killProbs
    .map((k) => ({ hits: k.hits, pct: Math.round(k.p * 100) }))
    .filter((k) => k.pct >= 1);

  return {
    dist: dist.length > 0 ? dist : [{ hits: Math.max(1, Math.round(expectedHits)), pct: 100 }],
    avgHits: Number(Math.max(1, expectedHits).toFixed(2)),
  };
}

export function simulateAgainstMob(
  build: CombatBuildInput,
  mobId: number,
  mob: MobRecord,
  skill: SkillRecord | null | undefined
): MobCombatResult {
  const mobLv = mob.level ?? 1;
  const mobHp = Math.max(1, mob.hp ?? 100);
  const mobExp = Math.max(0, mob.exp ?? 0);
  const mobEva = Math.max(0, mob.eva ?? 0);
  const mobPdd = Math.max(0, mob.pdd ?? 0);
  const mobPad = Math.max(0, mob.pad ?? 0);

  const range = computeBaseDamageRange(build);
  const effect = parseSkillEffect(skill, build.skillLevel);
  const acc = computeAccuracy(build);
  const { hitPct, accNeeded100 } = effect.isMagic
    ? { hitPct: 100, accNeeded100: 0 }
    : computeHitRatePct(acc, build.level, mobLv, mobEva);

  let elemMult = 1.0;
  let elementNote: string | null = null;
  if (effect.element && mob.elements) {
    const rel = mob.elements[effect.element];
    if (rel === "Weak" || (effect.element === "Holy" && mob.undead)) {
      elemMult = 1.5;
      elementNote = `${effect.element} Weak (1.5×)`;
    } else if (rel === "Strong") {
      elemMult = 0.5;
      elementNote = `${effect.element} Resist (0.5×)`;
    } else if (rel === "Immune") {
      elemMult = 0;
      elementNote = `${effect.element} Immune`;
    }
  }

  let minPerLine: number;
  let maxPerLine: number;
  if (effect.isMagic) {
    const scale = effect.basicMagicAttack / 100;
    const mddCut = (mob.mdd ?? 0) * 0.45;
    minPerLine = Math.max(elemMult === 0 ? 0 : 1, Math.round(range.min * scale * elemMult - mddCut));
    maxPerLine = Math.max(elemMult === 0 ? 0 : 1, Math.round(range.max * scale * elemMult - mddCut));
  } else {
    const mult = (effect.damagePct / 100) * elemMult;
    const defCut = mobPdd * 0.55;
    minPerLine = Math.max(elemMult === 0 ? 0 : 1, Math.round(range.min * mult - defCut));
    maxPerLine = Math.max(elemMult === 0 ? 0 : 1, Math.round(range.max * mult - defCut));
  }
  const minCastDmg = minPerLine * effect.hitsPerCast;
  const maxCastDmg = Math.max(minCastDmg, maxPerLine * effect.hitsPerCast);

  const critProb = Math.max(0, Math.min(1, build.critRate / 100));
  const critMult = Math.max(1, build.critDmgPct / 100);
  const { dist, avgHits } = computeHitsToKillDistribution(
    mobHp,
    minCastDmg,
    maxCastDmg,
    hitPct / 100,
    critProb,
    critMult
  );

  const castSec = attackIntervalForSpeed(build.attackSpeed, build.buffs.booster);
  const avgSingleDmg = ((minCastDmg + maxCastDmg) / 2) * (1 - critProb + critProb * critMult) * (hitPct / 100);
  const avgTtkSec = Number((avgHits * castSec).toFixed(2));
  const dps = Math.round(avgSingleDmg / castSec);
  const expPerSec = avgTtkSec > 0 ? Number((mobExp / avgTtkSec).toFixed(1)) : 0;

  const effWdef = build.wdef + (build.buffs.bless ? 20 : 0);
  const effMaxHp = Math.round(build.maxHp * (build.buffs.hyper_body ? 1.6 : 1));
  const touchDmg = mobPad > 0 ? Math.max(1, Math.round(mobPad - effWdef * 0.55)) : 1;
  const hitsToDie = Math.max(1, Math.ceil(effMaxHp / touchDmg));

  return {
    mobId,
    name: mob.name,
    level: mobLv,
    hp: mobHp,
    exp: mobExp,
    eva: mobEva,
    pdd: mobPdd,
    pad: mobPad,
    minCastDmg,
    maxCastDmg,
    avgCastDmg: Math.round(avgSingleDmg),
    hitRatePct: hitPct,
    accNeeded100,
    hitsDist: dist,
    avgHits,
    avgTtkSec,
    dps,
    expPerSec,
    touchDmg,
    hitsToDie,
    elementNote,
  };
}

export function selectDefaultMobIds(
  mobs: Record<number, MobRecord>,
  charLevel: number,
  pinnedMobIds: readonly number[],
  hiddenMobIds: ReadonlySet<number>,
  limit = 10
): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const id of pinnedMobIds) {
    if (mobs[id] && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  const candidates = Object.entries(mobs)
    .map(([idStr, m]) => ({ id: Number(idStr), m }))
    .filter(({ id, m }) => {
      if (seen.has(id) || hiddenMobIds.has(id)) return false;
      if (!m || m.boss || !m.level || !m.exp || !m.hp) return false;
      return Math.abs(m.level - charLevel) <= 4;
    })
    .sort((a, b) => {
      const da = Math.abs((a.m.level ?? 0) - charLevel);
      const db = Math.abs((b.m.level ?? 0) - charLevel);
      if (da !== db) return da - db;
      return (b.m.exp ?? 0) / Math.max(1, b.m.hp ?? 1) - (a.m.exp ?? 0) / Math.max(1, a.m.hp ?? 1);
    });

  for (const c of candidates) {
    if (out.length >= limit) break;
    out.push(c.id);
    seen.add(c.id);
  }
  return out;
}

export function formatHitsDistributionHtml(dist: readonly HitDistBucket[]): string {
  const top = [...dist]
    .sort((a, b) => b.pct - a.pct || a.hits - b.hits)
    .slice(0, 3)
    .sort((a, b) => a.hits - b.hits);
  return top
    .map((b) => `<span class="htk-chip"><strong>${b.hits}H</strong> ${b.pct}%</span>`)
    .join(" ");
}

export function formatJobLabel(jobId: number | null): string {
  if (jobId === null) return "N/A";
  return JOB_NAMES[jobId] || `Job #${jobId}`;
}

export function renderSyncedGearHtml(
  snap: CharBuildSnapshot | null,
  items: Record<number, ItemRecord>,
  skills: Record<number, SkillRecord>
): string {
  if (!snap) {
    return `<div class="muted small">Waiting for live character sync — change map or channel (CC) once in-game to auto-populate base stats, equipped gear, and learned skills.</div>`;
  }
  const equipRows = snap.equips
    .map((eq) => {
      const slotName = EQUIP_SLOT_NAMES[eq.slot] || `Slot ${eq.slot}`;
      const itemName = items[eq.item_id]?.name || `Item #${eq.item_id}`;
      const statParts: string[] = [];
      if (eq.wa) statParts.push(`+${eq.wa} WA`);
      if (eq.ma) statParts.push(`+${eq.ma} MA`);
      if (eq.str) statParts.push(`+${eq.str} STR`);
      if (eq.dex) statParts.push(`+${eq.dex} DEX`);
      if (eq.int) statParts.push(`+${eq.int} INT`);
      if (eq.luk) statParts.push(`+${eq.luk} LUK`);
      if (eq.acc) statParts.push(`+${eq.acc} ACC`);
      if (eq.wdef) statParts.push(`+${eq.wdef} WDEF`);
      if (eq.crt) statParts.push(`+${eq.crt}% Crit`);
      return `<div class="gear-row"><span class="gear-slot">${escapeHtml(slotName)}</span><strong class="gear-name">${escapeHtml(itemName)}</strong><span class="gear-stats">${escapeHtml(statParts.join(" · ") || "Base")}</span></div>`;
    })
    .join("");

  const skillChips = Object.entries(snap.skills)
    .map(([sidStr, lv]) => ({ sid: Number(sidStr), lv: Number(lv) || 0 }))
    .filter((s) => s.lv > 0)
    .sort((a, b) => b.lv - a.lv)
    .map((s) => {
      const name = skills[s.sid]?.name || `Skill #${s.sid}`;
      return `<span class="breakdown-chip">${escapeHtml(name)} <strong>Lv.${s.lv}</strong></span>`;
    })
    .join("");

  return `
    <div class="synced-drawer-grid">
      <div>
        <div class="label">EQUIPPED GEAR (${snap.equips.length})</div>
        <div class="gear-list">${equipRows || '<span class="muted small">No equipped gear detected</span>'}</div>
      </div>
      <div>
        <div class="label">BASE STATS &amp; LEARNED SKILLS</div>
        <div class="muted small" style="margin-bottom:6px">Base: STR ${snap.str} · DEX ${snap.dex} · INT ${snap.int} · LUK ${snap.luk} · AP ${snap.ap} · SP ${snap.sp}</div>
        <div class="breakdown-list">${skillChips || '<span class="muted small">No skills detected</span>'}</div>
      </div>
    </div>
  `;
}
