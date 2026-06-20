import type { Metadata } from "next";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { AirScriptRunner } from "@/components/emwaver/AirScriptRunner";

export const metadata: Metadata = {
  title: "EMWaver Air — Console",
  description: "Run .emw scripts against an EMWaver Air over the relay.",
};

export default function AirConsolePage() {
  return (
    <div className="docs-mode min-h-dvh">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 py-10">
        <h1 className="text-3xl font-semibold tracking-tight text-[color:var(--ink)]">
          EMWaver Air console
        </h1>
        <p className="mt-3 text-[15px] leading-7 text-[color:var(--ink-dim)]">
          Runs the canonical <span className="font-mono">blink.emw</span> in the browser engine
          and drives an EMWaver Air over the pairing relay. The browser is the runtime; the device
          dials out. This is the same script the native apps run, unchanged.
        </p>
        <p className="mt-3 text-[13px] leading-6 text-[color:var(--ink-dim)]">
          New device?{" "}
          <a href="/air/setup" className="font-semibold underline">
            Flash &amp; provision an Air over USB
          </a>{" "}
          first.
        </p>

        <div className="mt-8">
          <AirScriptRunner script="blink" defaultDeviceId="air-bd0598" />
        </div>

        <section className="mt-10 rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
          <h2 className="text-sm font-semibold text-[color:var(--ink)]">Bench setup (no hardware)</h2>
          <p className="mt-2 text-[13px] leading-6 text-[color:var(--ink-dim)]">
            Start the relay and a software device, then Connect above and tap Start:
          </p>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-[color:var(--line)] bg-[color:var(--image-well)] p-3 font-mono text-xs text-[color:var(--ink)]">
{`# terminal 1 — relay
node web/runtime/src/relay.ts

# terminal 2 — software EMWaver Air (device id must match)
RELAY_URL=ws://127.0.0.1:3922 DEVICE_ID=bench-air \\
  node web/runtime/src/mock-device.ts`}
          </pre>
          <p className="mt-3 text-[13px] leading-6 text-[color:var(--ink-dim)]">
            The mock device logs <span className="font-mono">GPIO0 = HIGH/LOW</span> as the script
            blinks. For real hardware, flash the Air firmware profile and point its relay URI at
            this host.
          </p>
        </section>
      </main>
    </div>
  );
}
