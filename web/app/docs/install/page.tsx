import { redirect } from "next/navigation";

// There is nothing to install — EMWaver Air is web-native. Just open emwaver.ai.
// Stray links land on the docs overview, which carries the quick start.
export default function InstallDocPage() {
  redirect("/docs");
}
