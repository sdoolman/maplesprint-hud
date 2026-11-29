import type { GuideMapEntry, GuideMapMob, ItemRecord, ItemStatsRecord, MapRecord, MobPosition, MobRecord, SkillRecord } from "./types.js";

const SPATIAL_PAD_X = 200;
const SPATIAL_PAD_Y = 150;
const MIN_AREA_MPX = 0.1;
const RESIST_SHARE_THRESHOLD = 0.2;

interface RawMobLike {
  id?: number;
  name?: string;
  level?: number;
  exp?: number;
  hp?: number;
  max_hp?: number;
  PADamage?: number;
  PDDamage?: number;
  MDDamage?: number;
  acc?: number;
  eva?: number;
  undead?: unknown;
  boss?: unknown;
  elements?: Record<string, unknown>;
  elemAttr?: unknown;
  elem_attr?: unknown;
  maps?: Array<{ id: number; name?: string; count?: number }>;
}

interface RawMapLike {
  id?: number;
  name?: string;
  street?: string;
  street_name?: string;
  isTown?: unknown;
  is_town?: unknown;
  mobCapacity?: unknown;
  mob_capacity?: unknown;
  mobPositions?: MobPosition[];
  mob_positions?: MobPosition[];
  spawns?: Array<{ id: number; count: number }>;
}

interface RawItemLike {
  id?: number;
  name?: string;
  category?: string;
  price?: number | null;
  equip_slot?: string;
  stat_type?: string;
  tier?: string;
  success_rate?: number;
  description?: string;
  stats?: { price?: number | null } & ItemStatsRecord;
}

interface RawSkillLike {
  id?: string | number;
  name?: string;
  class_name?: string;
  job?: string;
  max_level?: number;
  attack_count?: number | number[];
  mob_count?: number | number[];
  mechanics?: { kind?: string };
  all_level_stats?: string[];
}

function extractElements(mob: RawMobLike | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (mob?.elements && typeof mob.elements === "object") {
    for (const [k, v] of Object.entries(mob.elements)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  }
  const wzAttr = String(mob?.elemAttr || mob?.elem_attr || "");
  const map: ReadonlyArray<[string, string]> = [
    ["H", "Holy"],
    ["F", "Fire"],
    ["I", "Ice"],
    ["L", "Lightning"],
    ["S", "Poison"],
  ];
  for (const [code, name] of map) {
    if (wzAttr.includes(`${code}3`)) out[name] = "Weak";
    else if (wzAttr.includes(`${code}1`)) out[name] = "Immune";
    else if (wzAttr.includes(`${code}2`)) out[name] = "Strong";
  }
  return out;
}

export function normalizeMaps(mapsData: unknown): Record<number, MapRecord> {
  const maps: Record<number, MapRecord> = {};
  const data = mapsData as { regions?: Array<{ region?: string; maps?: RawMapLike[] }> } | Record<string, RawMapLike> | null;
  if (data && "regions" in data && Array.isArray(data.regions)) {
    for (const reg of data.regions) {
      for (const m of reg.maps || []) {
        if (m.id == null) continue;
        maps[m.id] = {
          name: m.name || `Map #${m.id}`,
          street: m.street_name || reg.region || "",
          isTown: Boolean(m.is_town),
          mobCapacity: Number(m.mob_capacity) || 0,
          mobPositions: Array.isArray(m.mob_positions) ? m.mob_positions : [],
          spawns: [],
        };
      }
    }
    return maps;
  }

  for (const [id, raw] of Object.entries((data as Record<string, RawMapLike>) || {})) {
    if (raw && typeof raw === "object") {
      maps[Number(id)] = {
        name: raw.name || `Map #${id}`,
        street: raw.street || raw.street_name || "",
        isTown: Boolean(raw.isTown || raw.is_town),
        mobCapacity: Number(raw.mobCapacity || raw.mob_capacity) || 0,
        mobPositions: Array.isArray(raw.mobPositions || raw.mob_positions)
          ? (raw.mobPositions || raw.mob_positions)!
          : [],
        spawns: Array.isArray(raw.spawns) ? raw.spawns : [],
      };
    }
  }
  return maps;
}

export function normalizeMonsters(mobsData: unknown, maps: Record<number, MapRecord>): Record<number, MobRecord> {
  const mobs: Record<number, MobRecord> = {};
  const data = mobsData as { monsters?: RawMobLike[] } | Record<string, RawMobLike> | null;
  const list = data && "monsters" in data && Array.isArray(data.monsters) ? data.monsters : null;
  if (list) {
    for (const m of list) {
      if (m.id == null) continue;
      const elements = extractElements(m);
      mobs[m.id] = {
        name: m.name || `Mob #${m.id}`,
        level: m.level,
        exp: m.exp,
        hp: m.hp ?? m.max_hp,
        pad: typeof m.PADamage === "number" ? m.PADamage : undefined,
        pdd: typeof m.PDDamage === "number" ? m.PDDamage : undefined,
        mdd: typeof m.MDDamage === "number" ? m.MDDamage : undefined,
        acc: typeof m.acc === "number" ? m.acc : undefined,
        eva: typeof m.eva === "number" ? m.eva : undefined,
        undead: Boolean(m.undead),
        elements,
        boss: Boolean(m.boss),
      };
      for (const sp of m.maps || []) {
        if (!maps[sp.id]) {
          maps[sp.id] = { name: sp.name || `Map #${sp.id}`, street: "", spawns: [] };
        }
        if (!maps[sp.id].spawns) maps[sp.id].spawns = [];
        maps[sp.id].spawns!.push({ id: m.id, count: sp.count || 1 });
      }
    }
    return mobs;
  }

  for (const [id, m] of Object.entries((data as Record<string, RawMobLike>) || {})) {
    if (m && typeof m === "object") {
      mobs[Number(id)] = {
        name: m.name || `Mob #${id}`,
        level: m.level,
        exp: m.exp,
        hp: m.max_hp ?? m.hp,
        undead: Boolean(m.undead),
        elements: extractElements(m),
        boss: Boolean(m.boss),
      };
    }
  }
  return mobs;
}

export function normalizeItems(itemsData: unknown): Record<number, ItemRecord> {
  const items: Record<number, ItemRecord> = {};
  const data = itemsData as { items?: RawItemLike[]; scrolls?: RawItemLike[] } | Record<string, RawItemLike> | null;
  if (data && ("items" in data || "scrolls" in data) && (Array.isArray(data.items) || Array.isArray(data.scrolls))) {
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const rawScrolls = Array.isArray(data.scrolls) ? data.scrolls : [];
    for (const it of rawItems) {
      if (it.id == null) continue;
      items[it.id] = {
        name: it.name || `Item #${it.id}`,
        cat: it.category || "",
        price: it.stats?.price ?? null,
        ...(it.description ? { searchTerms: it.description.toLowerCase() } : {}),
        ...(it.stats ? { stats: it.stats } : {}),
      };
    }
    for (const sc of rawScrolls) {
      if (sc.id == null) continue;
      const rate = typeof sc.success_rate === "number" ? sc.success_rate : undefined;
      const terms = [
        sc.name || "",
        sc.equip_slot || "",
        sc.stat_type || "",
        sc.tier || "",
        rate != null ? `${rate}% ${rate}` : "",
        sc.description || "",
      ]
        .join(" ")
        .toLowerCase();
      items[sc.id] = {
        name: sc.name || `Scroll #${sc.id}`,
        cat: "Scroll",
        price: sc.price ?? sc.stats?.price ?? null,
        ...(rate != null ? { successRate: rate } : {}),
        searchTerms: terms,
      };
    }
    return items;
  }

  for (const [id, it] of Object.entries((data as Record<string, RawItemLike>) || {})) {
    if (it && typeof it === "object") {
      items[Number(id)] = {
        name: it.name || `Item #${id}`,
        cat: it.category || "",
        price: it.price ?? it.stats?.price ?? null,
        ...(it.stats ? { stats: it.stats } : {}),
      };
    }
  }
  return items;
}

export function normalizeSkills(skillsData: unknown): Record<number, SkillRecord> {
  const skills: Record<number, SkillRecord> = {};
  if (!skillsData || typeof skillsData !== "object") return skills;
  const ingest = (raw: RawSkillLike | null | undefined): void => {
    if (!raw || raw.id == null) return;
    const numId = Number(String(raw.id).replace(/^0+/, "") || "0");
    if (!Number.isFinite(numId) || numId <= 0) return;
    skills[numId] = {
      id: numId,
      name: String(raw.name || `Skill #${numId}`),
      className: String(raw.class_name || ""),
      job: String(raw.job || ""),
      kind: String(raw.mechanics?.kind || ""),
      maxLevel: Math.max(1, Number(raw.max_level) || (Array.isArray(raw.all_level_stats) ? raw.all_level_stats.length : 1)),
      attackCount: Array.isArray(raw.attack_count)
        ? raw.attack_count.map((n) => Number(n) || 1)
        : Math.max(1, Number(raw.attack_count) || 1),
      mobCount: Array.isArray(raw.mob_count)
        ? raw.mob_count.map((n) => Number(n) || 1)
        : Math.max(1, Number(raw.mob_count) || 1),
      allLevelStats: Array.isArray(raw.all_level_stats) ? raw.all_level_stats.map(String) : [],
    };
  };
  for (const val of Object.values(skillsData as Record<string, unknown>)) {
    if (!Array.isArray(val)) continue;
    for (const grp of val) {
      if (grp && typeof grp === "object" && "skills" in grp && Array.isArray((grp as { skills?: unknown[] }).skills)) {
        for (const s of (grp as { skills: RawSkillLike[] }).skills) ingest(s);
      } else {
        ingest(grp as RawSkillLike);
      }
    }
  }
  return skills;
}

function isResist(val: unknown): boolean {
  return val === "Strong" || val === "Immune";
}

interface SpatialSummary {
  widthPx: number | null;
  heightPx: number | null;
  surfaceAreaMPx: number | null;
  effectiveMobs: number;
  spatialDensity: number | null;
}

function computeMapSpatial(m: MapRecord, totalSpawns: number): SpatialSummary {
  const pos = Array.isArray(m.mobPositions) ? m.mobPositions : [];
  const cap = Number(m.mobCapacity) || 0;
  if (pos.length < 2) {
    return {
      widthPx: null,
      heightPx: null,
      surfaceAreaMPx: null,
      effectiveMobs: cap > 0 ? Math.min(cap, totalSpawns) : totalSpawns,
      spatialDensity: null,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of pos) {
    const x = Number(pt.x);
    const y = Number(pt.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return {
      widthPx: null,
      heightPx: null,
      surfaceAreaMPx: null,
      effectiveMobs: cap > 0 ? Math.min(cap, totalSpawns) : totalSpawns,
      spatialDensity: null,
    };
  }
  const widthPx = Math.round(maxX - minX + SPATIAL_PAD_X);
  const heightPx = Math.round(maxY - minY + SPATIAL_PAD_Y);
  const surfaceAreaMPx = Number(Math.max(MIN_AREA_MPX, (widthPx * heightPx) / 1_000_000).toFixed(2));
  const effectiveMobs = cap > 0 ? Math.min(cap, pos.length) : pos.length;
  const spatialDensity = Number((effectiveMobs / surfaceAreaMPx).toFixed(1));
  return { widthPx, heightPx, surfaceAreaMPx, effectiveMobs, spatialDensity };
}

/** Builds pre-aggregated map spawn summaries from explicit OSMS catalog fields. */
export function buildGuideIndex(
  maps: Record<number, MapRecord>,
  mobs: Record<number, MobRecord>
): GuideMapEntry[] {
  const list: GuideMapEntry[] = [];
  for (const [mapIdStr, m] of Object.entries(maps)) {
    const mapId = Number(mapIdStr);
    if (!m || m.isTown || !Array.isArray(m.spawns) || m.spawns.length === 0) continue;

    const countsByMob: Record<number, number> = {};
    for (const sp of m.spawns) {
      countsByMob[sp.id] = (countsByMob[sp.id] || 0) + Math.max(1, Number(sp.count) || 1);
    }

    const mobDetails: GuideMapMob[] = [];
    let totalSpawns = 0;
    let weightedLevel = 0;
    let weightedExp = 0;
    let weightedRatio = 0;
    let weightedHpPerExp = 0;
    let holyResistSpawns = 0;
    let fpResistSpawns = 0;
    let ilResistSpawns = 0;
    let hasUndead = false;
    let hasHolyWeak = false;
    let hasFireWeak = false;
    let hasPoisonWeak = false;
    let hasIceWeak = false;
    let hasLightningWeak = false;
    let hasBoss = false;

    for (const [mobIdStr, count] of Object.entries(countsByMob)) {
      const mob = mobs[Number(mobIdStr)];
      if (!mob) continue;
      if (mob.boss) {
        hasBoss = true;
        continue;
      }
      if (!mob.level || !mob.exp) continue;
      const hp = Math.max(1, Number(mob.hp) || 1);
      const elems = mob.elements || {};
      const undead = Boolean(mob.undead);

      if (undead) hasUndead = true;
      if (elems.Holy === "Weak") hasHolyWeak = true;
      if (elems.Fire === "Weak") hasFireWeak = true;
      if (elems.Poison === "Weak") hasPoisonWeak = true;
      if (elems.Ice === "Weak") hasIceWeak = true;
      if (elems.Lightning === "Weak") hasLightningWeak = true;

      if (isResist(elems.Holy)) holyResistSpawns += count;
      if ((isResist(elems.Fire) && elems.Poison !== "Weak") || (isResist(elems.Poison) && elems.Fire !== "Weak")) {
        fpResistSpawns += count;
      }
      if ((isResist(elems.Ice) && elems.Lightning !== "Weak") || (isResist(elems.Lightning) && elems.Ice !== "Weak")) {
        ilResistSpawns += count;
      }

      const hpPerExp = Number((hp / mob.exp).toFixed(2));
      totalSpawns += count;
      weightedLevel += mob.level * count;
      weightedExp += mob.exp * count;
      weightedRatio += (mob.exp / hp) * count;
      weightedHpPerExp += hpPerExp * count;
      mobDetails.push({
        id: Number(mobIdStr),
        name: mob.name,
        level: mob.level,
        exp: mob.exp,
        hp,
        hpPerExp,
        count,
        undead,
        elements: elems,
      });
    }

    if (totalSpawns === 0 || mobDetails.length === 0) continue;
    mobDetails.sort((a, b) => b.count - a.count || b.count * b.exp - a.count * a.exp);
    const dominantMob = mobDetails[0];
    const domElems = dominantMob.elements || {};
    const spatial = computeMapSpatial(m, totalSpawns);

    const dominantHolyWeak = Boolean(dominantMob.undead || domElems.Holy === "Weak");
    const hasHolyResist = isResist(domElems.Holy) || holyResistSpawns / totalSpawns >= RESIST_SHARE_THRESHOLD;
    const dominantFpWeak = domElems.Fire === "Weak" || domElems.Poison === "Weak";
    const hasFpResist =
      (isResist(domElems.Fire) && domElems.Poison !== "Weak") ||
      (isResist(domElems.Poison) && domElems.Fire !== "Weak") ||
      fpResistSpawns / totalSpawns >= RESIST_SHARE_THRESHOLD;
    const dominantIlWeak = domElems.Ice === "Weak" || domElems.Lightning === "Weak";
    const hasIlResist =
      (isResist(domElems.Ice) && domElems.Lightning !== "Weak") ||
      (isResist(domElems.Lightning) && domElems.Ice !== "Weak") ||
      ilResistSpawns / totalSpawns >= RESIST_SHARE_THRESHOLD;

    list.push({
      mapId,
      name: m.name,
      street: m.street || "Maple World",
      totalSpawns,
      ...spatial,
      avgLevel: Math.round(weightedLevel / totalSpawns),
      avgExp: Math.round(weightedExp / totalSpawns),
      avgRatio: weightedRatio / totalSpawns,
      avgHpPerExp: Number((weightedHpPerExp / totalSpawns).toFixed(2)),
      dominantMob,
      hasUndead,
      hasHolyWeak,
      hasFireWeak,
      hasPoisonWeak,
      hasIceWeak,
      hasLightningWeak,
      dominantHolyWeak,
      hasHolyResist,
      dominantFpWeak,
      hasFpResist,
      dominantIlWeak,
      hasIlResist,
      hasBoss,
      mobs: mobDetails,
    });
  }
  return list;
}

export async function fetchCatalog(baseUrl: string): Promise<{
  maps: Record<number, MapRecord>;
  mobs: Record<number, MobRecord>;
  items: Record<number, ItemRecord>;
  skills: Record<number, SkillRecord>;
  guideMaps: GuideMapEntry[];
}> {
  const base = baseUrl.replace(/\/+$/, "") + "/";
  const fetchMobResponse = async (): Promise<Response> => {
    const r = await fetch(base + "monsters.json");
    return r.ok ? r : fetch(base + "mobs.json");
  };
  const [mapsRes, mobsRes, itemsRes, skillsRes] = await Promise.all([
    fetch(base + "maps.json"),
    fetchMobResponse(),
    fetch(base + "items.json"),
    fetch(base + "skills.json").catch(() => new Response("{}", { status: 404 })),
  ]);
  const [mapsData, mobsData, itemsData, skillsData] = await Promise.all([
    mapsRes.ok ? mapsRes.json() : {},
    mobsRes.ok ? mobsRes.json() : {},
    itemsRes.ok ? itemsRes.json() : {},
    skillsRes.ok ? skillsRes.json() : {},
  ]);
  const maps = normalizeMaps(mapsData);
  const mobs = normalizeMonsters(mobsData, maps);
  const items = normalizeItems(itemsData);
  const skills = normalizeSkills(skillsData);
  const guideMaps = buildGuideIndex(maps, mobs);
  return { maps, mobs, items, skills, guideMaps };
}
