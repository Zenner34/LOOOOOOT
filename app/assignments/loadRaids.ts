import { prisma } from "@/lib/db";
import {
  compareRaids,
  isUpcoming,
  RAID_SLUG_PREFIX,
  sanitizeRaidMeta,
  todayKey,
  type RaidMeta,
} from "@/lib/raids";

export type RaidRecord = { slug: string; meta: RaidMeta; data: unknown };

/**
 * Every raid visible to this viewer, in tab order. Admins get past raids
 * too (shown under "Past raids"); everyone else only sees today onward.
 */
export async function loadRaids(admin: boolean): Promise<{ raids: RaidRecord[]; today: string }> {
  const rows = await prisma.phaseSheet.findMany({
    where: { slug: { startsWith: RAID_SLUG_PREFIX } },
  });
  const today = todayKey();
  const raids: RaidRecord[] = [];
  for (const r of rows) {
    const meta = sanitizeRaidMeta((r.data as Record<string, unknown> | null)?.meta);
    if (!meta) continue;
    if (!admin && !isUpcoming(meta, today)) continue;
    raids.push({ slug: r.slug, meta, data: r.data });
  }
  raids.sort((a, b) => compareRaids(a.meta, b.meta));
  return { raids, today };
}

/** The raid the homepage opens: the first one today or later. */
export function currentRaidSlug(raids: RaidRecord[], today: string): string | null {
  return raids.find(r => isUpcoming(r.meta, today))?.slug ?? null;
}
