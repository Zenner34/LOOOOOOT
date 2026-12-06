// Buffs, Debuffs & Cooldowns for the live raid-night sheet.
//
// A fixed list of rows (the order the officers asked for), each with one
// hand-picked caster and — for cooldowns — a target. Nothing is
// auto-filled on import; admins plug players in from the roster.

import type { Eligibility } from "./assignments";

export type RaidBuffRow = {
  /** Stable key — persisted in PhaseAssignmentData.raidBuffs. Never rename. */
  id: string;
  name: string;
  /** Wowhead icon slug (wow.zamimg.com/images/wow/icons/…). */
  icon: string;
  /** Who can provide it — listed first in the picker. */
  caster: Eligibility;
  /** Cooldowns only: who it's usually cast on — listed first in the
   *  target picker. Presence of this field makes the row caster → target. */
  target?: Eligibility;
};

export type RaidBuffColumn = {
  key: "buffs" | "debuffs" | "cooldowns";
  title: string;
  rows: RaidBuffRow[];
  /** Muted notes under the rows, e.g. "No warlocks — no soulstones". */
  notes?: string[];
};

const PRIEST: Eligibility = { classes: ["Priest"] };
const DRUID: Eligibility = { classes: ["Druid"] };
const PALADIN: Eligibility = { classes: ["Paladin"] };
const WARLOCK: Eligibility = { classes: ["Warlock"] };
const SHAMAN: Eligibility = { classes: ["Shaman"] };
const WARRIOR: Eligibility = { classes: ["Warrior"] };
const HEALERS: Eligibility = { roles: ["heal"] };
const TANKS: Eligibility = { roles: ["tank"] };

export const RAID_BUFF_COLUMNS: RaidBuffColumn[] = [
  {
    key: "buffs",
    title: "Buffs",
    rows: [
      { id: "kings",          name: "Blessing of Kings",     icon: "spell_magic_magearmor",       caster: PALADIN },
      { id: "wisdom",         name: "Blessing of Wisdom",    icon: "spell_holy_sealofwisdom",     caster: PALADIN },
      { id: "might",          name: "Blessing of Might",     icon: "spell_holy_fistofjustice",    caster: PALADIN },
      { id: "devotion",       name: "Devotion Aura",         icon: "spell_holy_devotionaura",     caster: PALADIN },
      { id: "blood-pact",     name: "Blood Pact",            icon: "spell_shadow_bloodboil",      caster: WARLOCK },
      { id: "stoneskin",      name: "Stoneskin Totem",       icon: "spell_nature_stoneskintotem", caster: SHAMAN },
      { id: "grace-of-air",   name: "Grace of Air Totem",    icon: "spell_nature_invisibilitytotem", caster: SHAMAN },
      { id: "windfury",       name: "Windfury Totem",        icon: "spell_nature_windfury",       caster: SHAMAN },
      { id: "nature-res",     name: "Nature Resistance Totem", icon: "spell_nature_natureresistancetotem", caster: SHAMAN },
      { id: "inspiration",    name: "Inspiration",           icon: "inv_shield_06",               caster: PRIEST },
      { id: "thorns",         name: "Thorns",                icon: "spell_nature_thorns",         caster: DRUID },
    ],
  },
  {
    key: "debuffs",
    title: "Debuffs",
    rows: [
      { id: "faerie-fire",    name: "Faerie Fire",               icon: "spell_nature_faeriefire",       caster: DRUID },
      { id: "demo-shout",     name: "Demoralizing Shout",        icon: "ability_warrior_warcry",        caster: WARRIOR },
      { id: "thunder-clap",   name: "Thunder Clap",              icon: "spell_nature_thunderclap",      caster: WARRIOR },
      { id: "recklessness",   name: "Curse of Recklessness",     icon: "spell_shadow_unholystrength",   caster: WARLOCK },
      { id: "elements",       name: "Curse of the Elements",     icon: "spell_shadow_chilltouch",       caster: WARLOCK },
      { id: "jud-wisdom",     name: "Judgement of Wisdom",       icon: "spell_holy_righteousnessaura",  caster: PALADIN },
      { id: "jud-crusader",   name: "Judgement of the Crusader", icon: "spell_holy_holysmite",          caster: PALADIN },
    ],
  },
  {
    key: "cooldowns",
    title: "Cooldowns",
    // Filled per raid from the roster — see raidBuffColumns().
    rows: [],
  },
];

/**
 * Cooldowns with one row per raider who can cast them: a raid with
 * three druids gets Innervate 1-3, one warlock gets a single Soulstone,
 * no priests means no Fear Ward rows.
 */
const COOLDOWNS: Array<{
  key: string;
  name: string;
  icon: string;
  cls: string;
  plural: string;
  caster: Eligibility;
  target: Eligibility;
}> = [
  { key: "innervate", name: "Innervate", icon: "spell_nature_lightning", cls: "Druid",   plural: "druids",   caster: DRUID,   target: HEALERS },
  { key: "fear-ward", name: "Fear Ward", icon: "spell_holy_excorcism",   cls: "Priest",  plural: "priests",  caster: PRIEST,  target: TANKS },
  { key: "soulstone", name: "Soulstone", icon: "spell_shadow_soulgem",   cls: "Warlock", plural: "warlocks", caster: WARLOCK, target: HEALERS },
];

/** The three columns for a raid whose roster has these classes. */
export function raidBuffColumns(rosterClasses: string[]): RaidBuffColumn[] {
  const rows: RaidBuffRow[] = [];
  const notes: string[] = [];
  for (const cd of COOLDOWNS) {
    const n = rosterClasses.filter(c => c === cd.cls).length;
    if (n === 0) notes.push(`No ${cd.plural} on the roster, so no ${cd.name}.`);
    for (let i = 1; i <= n; i++) {
      rows.push({
        id: `${cd.key}-${i}`,
        name: n === 1 ? cd.name : `${cd.name} ${i}`,
        icon: cd.icon,
        caster: cd.caster,
        target: cd.target,
      });
    }
  }
  return RAID_BUFF_COLUMNS.map(c => (c.key === "cooldowns" ? { ...c, rows, notes } : c));
}

const STATIC_IDS = new Set(RAID_BUFF_COLUMNS.flatMap(c => c.rows.map(r => r.id)));
const COOLDOWN_ID = new RegExp(`^(${COOLDOWNS.map(c => c.key).join("|")})-([1-9]|[1-3][0-9]|40)$`);
const isRowId = (id: string) => STATIC_IDS.has(id) || COOLDOWN_ID.test(id);

/** One row's picks. 0/absent = empty. */
export type RaidBuffPick = { casterId?: number; targetId?: number };
export type RaidBuffPicks = Record<string, RaidBuffPick>;

const pos = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined;

/** Keep only known rows with well-formed ids — the blob renders on the
 *  public page, so a malformed save must degrade, never throw. */
export function sanitizeRaidBuffs(v: unknown): RaidBuffPicks {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: RaidBuffPicks = {};
  for (const [id, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!isRowId(id) || !raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const pick: RaidBuffPick = {};
    const c = pos(r.casterId);
    const t = pos(r.targetId);
    if (c) pick.casterId = c;
    if (t) pick.targetId = t;
    if (c || t) out[id] = pick;
  }
  return out;
}

/** Drop picks that point at raiders no longer on the night's roster. */
export function pruneRaidBuffs(picks: RaidBuffPicks, rosterIds: Set<number>): RaidBuffPicks {
  const out: RaidBuffPicks = {};
  for (const [id, p] of Object.entries(picks)) {
    const pick: RaidBuffPick = {};
    if (p.casterId && rosterIds.has(p.casterId)) pick.casterId = p.casterId;
    if (p.targetId && rosterIds.has(p.targetId)) pick.targetId = p.targetId;
    if (pick.casterId || pick.targetId) out[id] = pick;
  }
  return out;
}
