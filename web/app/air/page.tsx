import type { Metadata } from "next";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { AirControlPanel } from "@/components/emwaver/AirControlPanel";

export const metadata: Metadata = {
  title: "EMWaver Air — Control panel",
  description: "Flash, provision, and run any .emw script against an EMWaver Air over the relay.",
};

export default function AirControlPage() {
  return (
    <div className="docs-mode min-h-dvh">
      <SiteHeader />
      <main className="mx-auto w-full max-w-[1500px] px-6 py-8 lg:px-10">
        <h1 className="text-3xl font-semibold tracking-tight text-[color:var(--ink)]">
          EMWaver Air control panel
        </h1>
        <p className="mt-2 max-w-3xl text-[15px] leading-7 text-[color:var(--ink-dim)]">
          Everything for an EMWaver Air in one place — flash &amp; provision over USB, drop into the
          serial terminal, and run any default <span className="font-mono">.emw</span> script over
          the pairing relay. The browser is the runtime; the device dials out.
        </p>

        <div className="mt-8">
          <AirControlPanel />
        </div>
      </main>
    </div>
  );
}
