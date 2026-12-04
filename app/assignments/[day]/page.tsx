import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/auth";
import { isPhaseDayKey, PHASE_DAYS, type PhaseDayKey } from "@/lib/raid-helper";
import PhaseAssignmentsClient from "../PhaseAssignmentsClient";
import { loadPhaseSheets } from "../loadPhaseSheets";

export const dynamic = "force-dynamic";

// Each raid night owns its URL (/assignments/tuesday|thursday|sunday),
// so shared links preview and open the right night. Anything else in
// this segment is a pre-BT/Hyjal team-slug bookmark: admins go to the
// archived sheet, everyone else to the live one.
export function generateMetadata({ params }: { params: { day: string } }): Metadata {
  const seg = decodeURIComponent(params.day);
  if (!isPhaseDayKey(seg)) return {};
  const label = PHASE_DAYS.find(d => d.key === seg)!.label;
  const title = `${label} Assignments — BT/Hyjal`;
  const description = `Rising Sun raid assignments for ${label} — Black Temple & Mount Hyjal: groups, buffs, tanks, and every boss.`;
  return { title, description, openGraph: { title, description } };
}

export default async function DayAssignmentsPage({
  params,
}: {
  params: { day: string };
}) {
  const seg = decodeURIComponent(params.day);

  if (!isPhaseDayKey(seg)) {
    // Legacy /assignments/<team-slug> bookmark.
    if (await isAdmin()) redirect(`/admin/assignments/${encodeURIComponent(seg)}`);
    redirect("/assignments");
  }
  const day = seg as PhaseDayKey;

  const [admin, rawByDay] = await Promise.all([isAdmin(), loadPhaseSheets()]);

  return (
    <PhaseAssignmentsClient
      rawByDay={rawByDay}
      admin={admin}
      initialDay={day}
    />
  );
}
