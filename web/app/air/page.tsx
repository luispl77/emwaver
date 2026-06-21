import type { Metadata } from "next";

import { AirControlPanel } from "@/components/emwaver/AirControlPanel";
import "./air-theme.css";

export const metadata: Metadata = {
  title: "EMWaver Air — Control panel",
  description: "Flash, provision, and run any .emw script against an EMWaver Air over the relay.",
};

export default function AirControlPage() {
  return <AirControlPanel />;
}
