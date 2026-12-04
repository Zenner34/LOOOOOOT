import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { isAdmin } from "@/lib/auth";
import { isPhaseDayKey } from "@/lib/raid-helper";
import { isRaidSlug, raidDisplayTitle, raidLongDate } from "@/lib/raids";
import PhaseAssignmentsClient from "../PhaseAssignmentsClient";
import { loadRaids } from "../loadRaids";

export const dynamic = "force-dynamic";

// Each raid owns its URL (/assignments/raid-2026-12-09-team-1) so a
// shared link opens that raid. Old per-day links (/assignments/tuesday)
// go to the homepage; anything else is a pre-raid team-slug bookmark,
// which admins still reach in the archived sheets.
export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const slug = decodeURIComponent(params.slug);
  if (!isRaidSlug(slug)) return {};
  const { raids } = await loadRaids(await isAdmin());
  const raid = raids.find(r => r.slug === slug);
  if (!raid) return {};
  const title = `${raidDisplayTitle(raid.meta)} — ${raidLongDate(raid.meta.date)}`;
  const description = `and he say me i noob LOL ${raid.meta.size}-man raid assignments: groups, buffs, cooldowns, and tanks.`;
  return { title, description, openGraph: { title, description } };
}

export default async function RaidPage({ params }: { params: { slug: string } }) {
  const slug = decodeURIComponent(params.slug);
  const admin = await isAdmin();

  if (!isRaidSlug(slug)) {
    if (admin && !isPhaseDayKey(slug)) redirect(`/admin/assignments/${encodeURIComponent(slug)}`);
    redirect("/");
  }

  const { raids, today } = await loadRaids(admin);
  // A past raid (non-admins) or a deleted one: send them to the current raid.
  if (!raids.some(r => r.slug === slug)) {
    if (!admin) redirect("/");
    notFound();
  }

  return <PhaseAssignmentsClient raids={raids} today={today} admin={admin} initialSlug={slug} />;
}
