import { isAdmin } from "@/lib/auth";
import PhaseAssignmentsClient from "./assignments/PhaseAssignmentsClient";
import { currentRaidSlug, loadRaids } from "./assignments/loadRaids";

export const dynamic = "force-dynamic";

// The homepage is the assignment sheet for the next raid (today
// included). Switching tabs swaps the URL to /assignments/<raid>.
export default async function Home() {
  const admin = await isAdmin();
  const { raids, today } = await loadRaids(admin);
  return (
    <PhaseAssignmentsClient
      raids={raids}
      today={today}
      admin={admin}
      initialSlug={currentRaidSlug(raids, today)}
    />
  );
}
