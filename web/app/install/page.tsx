import { redirect } from "next/navigation";

// There is no app to install — the EMWaver Air platform is web-native. This
// route is retired; anything that still points here lands on the home page.
export default function InstallPage() {
  redirect("/");
}
