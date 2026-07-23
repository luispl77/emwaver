"use client";

/*
 * Infrared workspace (scaffold).
 *
 * The shared CapturePanel wired for IR: capture on the IR receiver pin, replay a
 * gated 38 kHz / 50 % carrier out the IR LED (GPIO4). The IRDB remote-database
 * browser (search a device, pick a button, transmit its protocol frame) lands
 * next phase; raw capture, save/load, and carrier replay work now.
 */

import { CapturePanel, type PinOption } from "@/components/emwaver/signal/CapturePanel";

const IR_RX_PIN = 2;
const IR_TX_PIN = 4; // GPIO4 = IR_TX default on EMWaver Air.
const IR_CARRIER_HZ = 38000;
const IR_DUTY_PCT = 50;

const IR_PINS: PinOption[] = [
  { label: "GPIO2 · IR-RX", value: 2 },
  { label: "GPIO4 · IR-TX (default)", value: 4 },
  { label: "GPIO37 · IR-TX (shield)", value: 37 },
  { label: "GPIO1 · GDO0", value: 1 },
];

export default function InfraredPage() {
  return (
    <div className="air-workspace">
      <header className="air-workspace__head">
        <div>
          <h1 className="air-workspace__title">Infrared</h1>
          <p className="air-workspace__sub">
            Capture on the IR receiver, replay a gated 38 kHz carrier out the IR LED (GPIO4).
          </p>
        </div>
        <div className="air-workspace__stats">
          <div className="air-stat">
            <span className="air-stat__label">Carrier</span>
            <span className="air-stat__value">{(IR_CARRIER_HZ / 1000).toFixed(0)} kHz</span>
          </div>
          <div className="air-stat">
            <span className="air-stat__label">Duty</span>
            <span className="air-stat__value">{IR_DUTY_PCT}%</span>
          </div>
          <div className="air-stat">
            <span className="air-stat__label">TX pin</span>
            <span className="air-stat__value">GPIO{IR_TX_PIN}</span>
          </div>
        </div>
      </header>

      <div className="air-note">
        <b>Next phase:</b> the IRDB remotes browser — search a device, pick a button, and transmit its decoded protocol
        frame. Until then, capture a remote here and replay it raw.
      </div>

      <div className="air-panel air-workspace__panel">
        <div className="air-panel__head">
          <span className="air-led air-led--cyan" />
          <span className="air-panel__title">Capture · Replay</span>
          <span className="air-panel__sub">IR · 38 kHz</span>
        </div>
        <div className="air-panel__body">
          <CapturePanel
            capturePin={IR_RX_PIN}
            replayPin={IR_TX_PIN}
            replayFreqHz={IR_CARRIER_HZ}
            replayDutyPct={IR_DUTY_PCT}
            pinOptions={IR_PINS}
            tickUs={50}
            defaultName="ir-remote"
          />
        </div>
      </div>
    </div>
  );
}
