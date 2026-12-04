import { isAdmin } from "@/lib/auth";
import { nextPhaseDayKey } from "@/lib/raid-helper";
import PhaseAssignmentsClient from "./assignments/PhaseAssignmentsClient";
import { loadPhaseSheets } from "./assignments/loadPhaseSheets";

export const dynamic = "force-dynamic";

// The homepage is the assignment sheet for the next raid night (today
// included). Switching nights swaps the URL to /assignments/<day>.
export default async function Home() {
  const [admin, rawByDay] = await Promise.all([isAdmin(), loadPhaseSheets()]);
  return (
    <PhaseAssignmentsClient
      rawByDay={rawByDay}
      admin={admin}
      initialDay={nextPhaseDayKey(new Date())}
    />
  );
}
