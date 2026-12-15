// Raids — the tabs on the live assignment sheet. Each raid is one
// PhaseSheet row (slug "raid-…") whose JSON data carries a `meta` block
// with the raid's title, date, and size. Safe to import on client and
// server (no Prisma here).

export type RaidSize = 20 | 40;

export type RaidMeta = {
  title: string;
  /** Calendar date of the raid, "YYYY-MM-DD" (no time / timezone). */
  date: string;
  size: RaidSize;
  /**
   * Order among raids on the same date — set when one import creates
   * several raids (Red Team 0, Blue Team 1) so the tabs keep the
   * comp's order instead of sorting by name.
   */
  seq?: number;
};

export const RAID_SLUG_PREFIX = "raid-";

/** Groups of 5 in a raid of this size: 20 → 4, 40 → 8. */
export function groupCountFor(size: RaidSize): number {
  return size / 5;
}

/** Most groups any raid can have — the data model always carries this many. */
export const MAX_GROUPS = 8;
export const GROUP_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8"] as const;
export type GroupKey = (typeof GROUP_KEYS)[number];

export function isRaidSlug(slug: string): boolean {
  return /^raid-[a-z0-9-]{1,90}$/.test(slug);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isRaidDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function sanitizeRaidMeta(v: unknown): RaidMeta | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!isRaidDate(o.date)) return null;
  const size: RaidSize = o.size === 40 ? 40 : 20;
  const title = typeof o.title === "string" ? o.title.trim().slice(0, 80) : "";
  const seq = typeof o.seq === "number" && Number.isInteger(o.seq) && o.seq >= 0 && o.seq < 10 ? o.seq : undefined;
  return seq === undefined ? { title, date: o.date, size } : { title, date: o.date, size, seq };
}

/** Readable, unique slug: raid-2026-12-09-team-1 (suffix -2, -3… on clash). */
export function makeRaidSlug(meta: RaidMeta, taken: Set<string>): string {
  const words = meta.title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  const base = `${RAID_SLUG_PREFIX}${meta.date}-${words || `${meta.size}m`}`;
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/**
 * Today's date as "YYYY-MM-DD" in US Pacific time. A raid stays
 * "upcoming" (on the tabs, eligible for the homepage) until its day has
 * ended on the West Coast, so a late-night raid never vanishes mid-run
 * for anyone in the US.
 */
export function todayKey(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function isUpcoming(meta: RaidMeta, today: string): boolean {
  return meta.date >= today;
}

/** Date order, then title — the tab order. */
export function compareRaids(a: RaidMeta, b: RaidMeta): number {
  return a.date.localeCompare(b.date) || (a.seq ?? 0) - (b.seq ?? 0) || a.title.localeCompare(b.title);
}

function asDate(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

/** "Tue" */
export function raidWeekday(date: string): string {
  return asDate(date).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
}

/** "Dec 9" */
export function raidShortDate(date: string): string {
  return asDate(date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** "Tue, Dec 9" */
export function raidLongDate(date: string): string {
  return `${raidWeekday(date)}, ${raidShortDate(date)}`;
}

/** The title to show when the admin left it blank: "20-man". */
export function raidDisplayTitle(meta: RaidMeta): string {
  return meta.title || `${meta.size}-man`;
}

/**
 * Default date for a new raid: the next Tuesday (20-man) or Sunday
 * (40-man), today included — the guild's usual nights.
 */
export function defaultRaidDate(size: RaidSize, today: string = todayKey()): string {
  const target = size === 40 ? 0 : 2; // Sun / Tue
  const d = asDate(today);
  const diff = (target - d.getUTCDay() + 7) % 7;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

/** Raid-Helper's generic comp title isn't worth carrying over. */
export function usefulImportTitle(title: string | undefined): string {
  const t = (title ?? "").trim();
  return /^composition tool$/i.test(t) ? "" : t;
}
