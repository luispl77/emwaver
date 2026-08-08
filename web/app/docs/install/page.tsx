import { redirect } from "next/navigation";

// Nothing to install from here — the clients are the iOS and Android apps.
// Stray links land on the docs overview, which carries the quick start.
export default function InstallDocPage() {
  redirect("/docs");
}
