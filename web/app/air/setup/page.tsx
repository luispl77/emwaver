import type { Metadata } from "next";
import { SiteHeader } from "@/components/emwaver/SiteHeader";
import { AirSetup } from "@/components/emwaver/AirSetup";

export const metadata: Metadata = {
  title: "EMWaver Air — Setup",
  description: "Flash and provision an EMWaver Air over USB, straight from the browser.",
};

export default function AirSetupPage() {
  return (
    <div className="docs-mode min-h-dvh">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 py-10">
        <h1 className="text-3xl font-semibold tracking-tight text-[color:var(--ink)]">
          Set up an EMWaver Air
        </h1>
        <p className="mt-3 text-[15px] leading-7 text-[color:var(--ink-dim)]">
          Flash the firmware and provision Wi-Fi over a single USB cable — all from the browser,
          over Web Serial. Flashing uses the chip&apos;s ROM bootloader (auto-reset via DTR/RTS, no
          button pressing); provisioning sends text commands over the CH340K serial port. A live
          terminal shows device logs and the full command exchange. When it&apos;s done, the device
          dials the relay and the{" "}
          <a href="/air" className="font-semibold underline">
            Air console
          </a>{" "}
          drives it.
        </p>

        <div className="mt-8">
          <AirSetup />
        </div>
      </main>
    </div>
  );
}
