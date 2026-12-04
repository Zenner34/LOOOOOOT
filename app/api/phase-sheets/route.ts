import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isPhaseSheetSlug, PHASE_SLUG } from "@/lib/raid-helper";
import { isRaidSlug, makeRaidSlug, RAID_SLUG_PREFIX, sanitizeRaidMeta } from "@/lib/raids";

export const dynamic = "force-dynamic";

// Live assignment sheets. Raids ("raid-…" slugs) are created with POST,
// saved with PUT (the full `data` JSON blob, coarse save), and removed
// with DELETE. The legacy per-day sheets still accept PUT/GET but are
// no longer shown. Mutations are admin-gated by the middleware.
//
// PUT body: { slug?, data }   POST body: { data }   DELETE: ?slug=

const knownSlug = (slug: string) => isPhaseSheetSlug(slug) || isRaidSlug(slug);

/** Shape checks shared by POST and PUT. Returns an error message or null. */
function checkData(data: unknown, raid: boolean): string | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return "data required";
  const d = data as Record<string, unknown>;
  for (const key of ["members", "buffs", "tankAssignments"] as const) {
    if (d[key] !== undefined && !Array.isArray(d[key])) return `${key} must be an array`;
  }
  for (const key of ["groups", "bossSheets", "raidBuffs"] as const) {
    if (d[key] !== undefined && (typeof d[key] !== "object" || d[key] === null || Array.isArray(d[key]))) {
      return `${key} must be an object`;
    }
  }
  if (raid && !sanitizeRaidMeta(d.meta)) return "raid needs a valid date";
  if (JSON.stringify(data).length > 1_500_000) return "sheet too large";
  return null;
}
export async function GET(req: Request) {
  const slug = new URL(req.url).searchParams.get("slug") || PHASE_SLUG;
  if (!knownSlug(slug)) {
    return NextResponse.json({ error: "unknown sheet" }, { status: 400 });
  }
  const sheet = await prisma.phaseSheet.findUnique({ where: { slug } });
  return NextResponse.json(sheet ?? { slug, data: null });
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => ({}));
  const slug = typeof body?.slug === "string" && body.slug ? body.slug : PHASE_SLUG;
  if (!knownSlug(slug)) {
    return NextResponse.json({ error: "unknown sheet" }, { status: 400 });
  }
  const data = body?.data;
  const err = checkData(data, isRaidSlug(slug));
  if (err) return NextResponse.json({ error: err }, { status: err === "sheet too large" ? 413 : 400 });

  if (isRaidSlug(slug)) {
    // Raids are only created via POST — a save for a deleted raid (stale
    // tab) must not quietly bring it back.
    const updated = await prisma.phaseSheet.updateMany({ where: { slug }, data: { data } });
    if (updated.count === 0) return NextResponse.json({ error: "raid not found" }, { status: 404 });
    return NextResponse.json({ slug });
  }

  const sheet = await prisma.phaseSheet.upsert({
    where: { slug },
    update: { data },
    create: { slug, data },
  });
  return NextResponse.json({ slug: sheet.slug, updatedAt: sheet.updatedAt });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const data = body?.data;
  const err = checkData(data, true);
  if (err) return NextResponse.json({ error: err }, { status: err === "sheet too large" ? 413 : 400 });
  const meta = sanitizeRaidMeta((data as Record<string, unknown>).meta)!;

  const existing = await prisma.phaseSheet.findMany({
    where: { slug: { startsWith: RAID_SLUG_PREFIX } },
    select: { slug: true },
  });
  const slug = makeRaidSlug(meta, new Set(existing.map(e => e.slug)));
  await prisma.phaseSheet.create({ data: { slug, data: { ...data, meta } } });
  return NextResponse.json({ slug }, { status: 201 });
}

export async function DELETE(req: Request) {
  const slug = new URL(req.url).searchParams.get("slug") ?? "";
  if (!isRaidSlug(slug)) {
    return NextResponse.json({ error: "only raids can be deleted" }, { status: 400 });
  }
  await prisma.phaseSheet.deleteMany({ where: { slug } });
  return NextResponse.json({ ok: true });
}
