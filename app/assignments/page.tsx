import { redirect } from "next/navigation";

// The sheet lives on the homepage now; /assignments (and its old ?day=
// links) just go there.
export default function AssignmentsIndex() {
  redirect("/");
}
