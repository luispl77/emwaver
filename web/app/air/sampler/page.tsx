import type { Metadata } from "next";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { AirScriptRunner } from "@/components/emwaver/AirScriptRunner";

export const metadata: Metadata = {
  title: "EMWaver Air — Sampler",
  description: "Capture and retransmit raw signal data from a pin on the EMWaver Air.",
};

export default function AirSamplerPage() {
  return (
    <div className="docs-mode min-h-dvh">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 py-10">
        <h1 className="text-3xl font-semibold tracking-tight text-[color:var(--ink)]">
          EMWaver Air sampler
        </h1>
        <p className="mt-3 text-[15px] leading-7 text-[color:var(--ink-dim)]">
          Runs the canonical <span className="font-mono">sampler.emw</span> in the browser engine
          and captures raw pin data from an EMWaver Air over the pairing relay. Each byte carries
          8 samples (LSB-first) at the configured sample period.
        </p>
        <p className="mt-3 text-[13px] leading-6 text-[color:var(--ink-dim)]">
          New device?{" "}
          <a href="/air/setup" className="font-semibold underline">
            Flash &amp; provision an Air over USB
          </a>{" "}
          first.
        </p>

        <div className="mt-8">
          <AirScriptRunner script="sampler" defaultDeviceId="air-bd0598" />
        </div>
      </main>
    </div>
  );
}
