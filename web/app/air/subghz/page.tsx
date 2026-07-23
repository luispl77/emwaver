"use client";

/*
 * Sub-GHz workspace.
 *
 * The CC1101 radio bench: an RF-parameter editor (RadioConfig), the full
 * register map (RegisterGrid), one-tap presets (Presets), and the shared
 * capture/replay engine (CapturePanel) on GDO0. All device I/O flows through the
 * cc1101Device executor over the shared Air connection; every RF/register value
 * is computed by the pure cc1101.ts library.
 *
 * Stage 2 adds Packet mode (fixed-length FIFO TX/RX) and the raw sub-GHz
 * capture/replay panel (GDO0 async-serial OOK demod stream) as their own tabs.
 */

import React from "react";

import { RadioConfig } from "@/components/emwaver/subghz/RadioConfig.tsx";
import { RegisterGrid } from "@/components/emwaver/subghz/RegisterGrid.tsx";
import { Presets } from "@/components/emwaver/subghz/Presets.tsx";
import { PacketMode } from "@/components/emwaver/subghz/PacketMode.tsx";
import { RawCapturePanel } from "@/components/emwaver/subghz/RawCapturePanel.tsx";
import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { formatFrequencyMHz, freqRegBytes, freqWordFromMHz, toHexByte } from "@/lib/emwaver/subghz/cc1101.ts";

const TARGET_MHZ = 433.92;

type Tab = "config" | "registers" | "presets" | "packet" | "capture";

const TABS: { id: Tab; label: string }[] = [
  { id: "config", label: "RF Config" },
  { id: "presets", label: "Presets" },
  { id: "registers", label: "Registers" },
  { id: "packet", label: "Packet" },
  { id: "capture", label: "Raw Capture · Replay" },
];

export default function SubGhzPage() {
  const air = useAir();
  const regs = freqRegBytes(TARGET_MHZ);
  const word = freqWordFromMHz(TARGET_MHZ);
  const [tab, setTab] = React.useState<Tab>("config");

  return (
    <div className="air-workspace">
      <header className="air-workspace__head">
        <div>
          <h1 className="air-workspace__title">Sub-GHz</h1>
          <p className="air-workspace__sub">
            CC1101 radio bench — configure RF, edit registers, run presets, and capture/replay OOK on GDO0.
          </p>
        </div>
        <div className="air-workspace__stats">
          <div className="air-stat">
            <span className="air-stat__label">Target</span>
            <span className="air-stat__value">{formatFrequencyMHz(TARGET_MHZ)} MHz</span>
          </div>
          <div className="air-stat">
            <span className="air-stat__label">FREQ word</span>
            <span className="air-stat__value">0x{word.toString(16).toUpperCase()}</span>
          </div>
          <div className="air-stat">
            <span className="air-stat__label">FREQ2/1/0</span>
            <span className="air-stat__value">
              {toHexByte(regs.freq2)} {toHexByte(regs.freq1)} {toHexByte(regs.freq0)}
            </span>
          </div>
          <div className="air-stat">
            <span className="air-stat__label">Link</span>
            <span className="air-stat__value">
              {air.status === "connected" ? (air.paired ? "paired" : "waiting") : air.status}
            </span>
          </div>
        </div>
      </header>

      {/* Tab bar */}
      <div className="air-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`air-tabs__btn ${tab === t.id ? "is-active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "config" && (
        <div className="air-panel air-workspace__panel">
          <div className="air-panel__head">
            <span className="air-led air-led--cyan" />
            <span className="air-panel__title">RF parameters</span>
            <span className="air-panel__sub">frequency · modulation · data rate · TX power</span>
          </div>
          <div className="air-panel__body">
            <RadioConfig />
          </div>
        </div>
      )}

      {tab === "presets" && (
        <div className="air-panel air-workspace__panel">
          <div className="air-panel__head">
            <span className="air-led air-led--cyan" />
            <span className="air-panel__title">Presets</span>
            <span className="air-panel__sub">known-good ASK/OOK setups + carrier gate</span>
          </div>
          <div className="air-panel__body">
            <Presets />
          </div>
        </div>
      )}

      {tab === "registers" && (
        <div className="air-panel air-workspace__panel">
          <div className="air-panel__head">
            <span className="air-led air-led--cyan" />
            <span className="air-panel__title">Register map</span>
            <span className="air-panel__sub">CONFIG · STATUS · PATABLE</span>
          </div>
          <div className="air-panel__body">
            <RegisterGrid />
          </div>
        </div>
      )}

      {tab === "packet" && (
        <div className="air-panel air-workspace__panel">
          <div className="air-panel__head">
            <span className="air-led air-led--cyan" />
            <span className="air-panel__title">Packet mode</span>
            <span className="air-panel__sub">fixed-length FIFO TX / RX</span>
          </div>
          <div className="air-panel__body">
            <PacketMode />
          </div>
        </div>
      )}

      {tab === "capture" && (
        <div className="air-panel air-workspace__panel">
          <div className="air-panel__head">
            <span className="air-led air-led--cyan" />
            <span className="air-panel__title">Raw Capture · Replay</span>
            <span className="air-panel__sub">GDO0 async-serial OOK demod</span>
          </div>
          <div className="air-panel__body">
            <RawCapturePanel />
          </div>
        </div>
      )}
    </div>
  );
}
