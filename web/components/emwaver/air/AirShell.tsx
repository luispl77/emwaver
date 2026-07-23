"use client";

/*
 * AirShell — the fresh purpose-built /air chrome.
 *
 * Replaces the Dockview IDE with a plain top-bar shell: a wordmark, a four-way
 * nav (Sub-GHz · Infrared · Library · Device), a compact device picker + Connect
 * control, and a live link-status readout. Everything is wrapped in
 * <AirDeviceProvider> so every route shares ONE relay connection and ONE capture
 * buffer. No engine, agent, store, or .emw wiring lives here.
 */

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { AirDeviceProvider, useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { DevicePicker } from "@/components/emwaver/air/DevicePicker";

const NAV = [
  { href: "/air/subghz", label: "Sub-GHz" },
  { href: "/air/infrared", label: "Infrared" },
  { href: "/air/library", label: "Library" },
  { href: "/air/device", label: "Device" },
];

function statusMeta(status: string, paired: boolean): { led: string; text: string; state: string } {
  if (status === "connected" && paired) return { led: "air-led--on", text: "Paired", state: "paired" };
  if (status === "connected") return { led: "air-led--wait", text: "Waiting for device", state: "waiting-for-device" };
  if (status === "connecting") return { led: "air-led--wait", text: "Linking…", state: "linking" };
  if (status === "error") return { led: "air-led--err", text: "Link fault", state: "fault" };
  return { led: "", text: "Offline", state: "idle" };
}

function TopBar() {
  const air = useAir();
  const pathname = usePathname();
  const meta = statusMeta(air.status, air.paired);
  const busy = air.status === "connecting";
  const isConnected = air.status === "connected";

  return (
    <header className="air-topbar air-nav">
      <Link href="/air/subghz" className="air-nav__brand">
        <span className="air-wordmark">
          <b>EMWaver</b>
          <span className="sep">/</span>Air
        </span>
      </Link>

      <nav className="air-nav__links">
        {NAV.map((item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          return (
            <Link
              key={item.href}
              href={item.href}
              className="air-nav__link"
              data-active={active || undefined}
              aria-current={active ? "page" : undefined}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="air-nav__spacer" />

      <div className="air-nav__device">
        <DevicePicker devices={null} deviceId={air.deviceId} onSelect={air.setDeviceId} disabled={busy} />
        {isConnected ? (
          <button type="button" className="air-btn air-btn--sm" onClick={() => air.disconnect()}>
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            className="air-btn air-btn--sm air-btn--primary"
            disabled={busy || !air.deviceId.trim()}
            onClick={() => {
              void air.connect().catch(() => {
                /* status/error surfaced via context */
              });
            }}
          >
            {busy ? "Linking…" : "Connect"}
          </button>
        )}
      </div>

      <div className="air-linkstat" data-state={meta.state}>
        <span className={`air-led ${meta.led}`} />
        <span className="air-status">{meta.text}</span>
        {air.rttMs !== null && isConnected && (
          <>
            <span className="air-linkstat__sep" />
            <span className="air-linkstat__metric">
              <span className="air-linkstat__cap">RTT</span>
              <span className="air-linkstat__val">{Math.round(air.rttMs)}ms</span>
            </span>
          </>
        )}
      </div>
    </header>
  );
}

export function AirShell({ children }: { children: React.ReactNode }) {
  return (
    <AirDeviceProvider>
      <div className="air-scope air-app">
        <div className="air-shell air-shell--col">
          <TopBar />
          <main className="air-main air-scroll">{children}</main>
        </div>
      </div>
    </AirDeviceProvider>
  );
}
