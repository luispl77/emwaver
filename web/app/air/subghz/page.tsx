"use client";

/*
 * Sub-GHz workspace (scaffold).
 *
 * A radio status header (target carrier + the FREQ register bytes the CC1101 maths
 * derive for it) over the shared CapturePanel, wired to GDO0 for raw OOK capture
 * and baseband replay. The full CC1101 register/config editor lands next phase;
 * capture, save/load, and replay are fully functional now.
 */

import { CapturePanel, type PinOption } from "@/components/emwaver/signal/CapturePanel";
import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import {
  formatFrequencyMHz,
  freqRegBytes,
  freqWordFromMHz,
  toHexByte,
} from "@/lib/emwaver/subghz/cc1101.ts";

const GDO0_PIN = 1;
const TARGET_MHZ = 433.92;

const SUBGHZ_PINS: PinOption[] = [
  { label: "GPIO1 · GDO0 (default)", value: 1 },
  { label: "GPIO2", value: 2 },
  { label: "GPIO3", value: 3 },
  { label: "GPIO6", value: 6 },
  { label: "GPIO7", value: 7 },
];

export default function SubGhzPage() {
  const air = useAir();
  const regs = freqRegBytes(TARGET_MHZ);
  const word = freqWordFromMHz(TARGET_MHZ);

  return (
    <div className="air-workspace">
      <header className="air-workspace__head">
        <div>
          <h1 className="air-workspace__title">Sub-GHz</h1>
          <p className="air-workspace__sub">
            CC1101 433 MHz OOK capture and replay on GDO0. Register/preset control arrives next phase.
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
            <span className="air-stat__value">{air.status === "connected" ? (air.paired ? "paired" : "waiting") : air.status}</span>
          </div>
        </div>
      </header>

      <div className="air-note">
        <b>Next phase:</b> a full CC1101 register map + RF-parameter editor (frequency, data rate, bandwidth,
        deviation, modulation, TX power) and the known-good ASK/OOK presets. The pure register/RF library is already in
        place under <code>lib/emwaver/subghz/cc1101.ts</code>.
      </div>

      <div className="air-panel air-workspace__panel">
        <div className="air-panel__head">
          <span className="air-led air-led--cyan" />
          <span className="air-panel__title">Capture · Replay</span>
          <span className="air-panel__sub">GDO0 raw OOK</span>
        </div>
        <div className="air-panel__body">
          <CapturePanel
            capturePin={GDO0_PIN}
            replayPin={GDO0_PIN}
            pinOptions={SUBGHZ_PINS}
            tickUs={100}
            defaultName="subghz"
          />
        </div>
      </div>
    </div>
  );
}
