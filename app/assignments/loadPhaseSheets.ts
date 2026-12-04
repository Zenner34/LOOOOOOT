import { prisma } from "@/lib/db";
import { PHASE_DAYS, PHASE_SLUG, phaseDaySlug, type PhaseDayKey } from "@/lib/raid-helper";

// Loads every raid night's sheet (shared by / and /assignments/[day]).
export async function loadPhaseSheets(): Promise<Record<PhaseDayKey, unknown>> {
  const slugs = [PHASE_SLUG, ...PHASE_DAYS.map(d => phaseDaySlug(d.key))];
  const sheets = await prisma.phaseSheet.findMany({ where: { slug: { in: slugs } } });

  const bySlug = new Map(sheets.map(s => [s.slug, s.data as unknown]));
  // The pre-day single sheet reads as Tuesday until a Tuesday row exists.
  const legacy = bySlug.get(PHASE_SLUG) ?? null;
  const rawByDay = {} as Record<PhaseDayKey, unknown>;
  for (const d of PHASE_DAYS) {
    rawByDay[d.key] =
      bySlug.get(phaseDaySlug(d.key)) ?? (d.key === "tuesday" ? legacy : null);
  }
  return rawByDay;
}
