"use client";

import React from "react";

import { AirScriptRunner } from "@/components/emwaver/AirScriptRunner";
import { AirSetup } from "@/components/emwaver/AirSetup";

/**
 * The full-page EMWaver Air control panel: device setup (USB flash / provision /
 * serial terminal) alongside the relay-driven script runner with every default
 * .emw script. One connection, one page.
 */
export function AirControlPanel() {
  return (
    <div className="grid gap-8 lg:grid-cols-12">
      {/* Run — relay connection + script picker + live UI (the hero). */}
      <section className="min-w-0 lg:col-span-7 xl:col-span-8">
        <header className="mb-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-[color:var(--ink-dim)]">
            Run
          </h2>
          <p className="mt-1 text-[13px] leading-6 text-[color:var(--ink-dim)]">
            Connect to the relay, then switch between scripts. Each runs in the browser engine and
            drives the device over the pairing relay — the same scripts the native apps run.
          </p>
        </header>
        <AirScriptRunner defaultDeviceId="air-bd0598" />
      </section>

      {/* Device — one-time USB flash / provision + the live serial terminal. */}
      <aside className="min-w-0 lg:col-span-5 xl:col-span-4">
        <header className="mb-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-[color:var(--ink-dim)]">
            Device
          </h2>
          <p className="mt-1 text-[13px] leading-6 text-[color:var(--ink-dim)]">
            Flash &amp; provision a new Air over USB, then use the serial terminal for direct text
            commands and live device logs.
          </p>
        </header>
        <AirSetup />
      </aside>
    </div>
  );
}
