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
};

const PRIEST: Eligibility = { classes: ["Priest"] };
const DRUID: Eligibility = { classes: ["Druid"] };
const PALADIN: Eligibility = { classes: ["Paladin"] };
const MAGE: Eligibility = { classes: ["Mage"] };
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
      { id: "fortitude",      name: "Power Word: Fortitude", icon: "spell_holy_wordfortitude",    caster: PRIEST },
      { id: "divine-spirit",  name: "Divine Spirit",         icon: "spell_holy_divinespirit",     caster: PRIEST },
      { id: "mark-wild",      name: "Mark of the Wild",      icon: "spell_nature_regeneration",   caster: DRUID },
      { id: "thorns",         name: "Thorns",                icon: "spell_nature_thorns",         caster: DRUID },
      { id: "kings",          name: "Blessing of Kings",     icon: "spell_magic_magearmor",       caster: PALADIN },
      { id: "wisdom",         name: "Blessing of Wisdom",    icon: "spell_holy_sealofwisdom",     caster: PALADIN },
      { id: "might",          name: "Blessing of Might",     icon: "spell_holy_fistofjustice",    caster: PALADIN },
      { id: "arcane-int",     name: "Arcane Intellect",      icon: "spell_holy_magicalsentry",    caster: MAGE },
      { id: "blood-pact",     name: "Blood Pact",            icon: "spell_shadow_bloodboil",      caster: WARLOCK },
      { id: "stoneskin",      name: "Stoneskin Totem",       icon: "spell_nature_stoneskintotem", caster: SHAMAN },
      { id: "inspiration",    name: "Inspiration",           icon: "inv_shield_06",               caster: PRIEST },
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
    rows: [
      { id: "innervate-1",  name: "Innervate 1",  icon: "spell_nature_lightning", caster: DRUID,   target: HEALERS },
      { id: "innervate-2",  name: "Innervate 2",  icon: "spell_nature_lightning", caster: DRUID,   target: HEALERS },
      { id: "innervate-3",  name: "Innervate 3",  icon: "spell_nature_lightning", caster: DRUID,   target: HEALERS },
      { id: "fear-ward-1",  name: "Fear Ward 1",  icon: "spell_holy_excorcism",   caster: PRIEST,  target: TANKS },
      { id: "fear-ward-2",  name: "Fear Ward 2",  icon: "spell_holy_excorcism",   caster: PRIEST,  target: TANKS },
      { id: "fear-ward-3",  name: "Fear Ward 3",  icon: "spell_holy_excorcism",   caster: PRIEST,  target: TANKS },
      { id: "soulstone-1",  name: "Soulstone 1",  icon: "spell_shadow_soulgem",   caster: WARLOCK, target: HEALERS },
      { id: "soulstone-2",  name: "Soulstone 2",  icon: "spell_shadow_soulgem",   caster: WARLOCK, target: HEALERS },
      { id: "soulstone-3",  name: "Soulstone 3",  icon: "spell_shadow_soulgem",   caster: WARLOCK, target: HEALERS },
    ],
  },
];

const ROW_IDS = new Set(RAID_BUFF_COLUMNS.flatMap(c => c.rows.map(r => r.id)));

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
    if (!ROW_IDS.has(id) || !raw || typeof raw !== "object") continue;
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
