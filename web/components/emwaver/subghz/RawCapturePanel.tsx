"use client";

/*
 * RawCapturePanel — the Flipper-style RAW sub-GHz capture / replay (R1).
 *
 * This resolves raw sub-GHz capture WITHOUT any firmware change, using only the
 * existing verbs:
 *
 *   1. Configure the CC1101 for asynchronous serial OOK on GDO0: reset →
 *      known-good defaults → PKTCTRL0 = 0x32 (async serial, infinite length) →
 *      IOCFG0 = 0x0D (GDO0 = serial data, async modem I/O) → carrier + rate +
 *      ASK/OOK modulation/power → strobe SRX (RX) or STX (TX). All of that is the
 *      pure cc1101.ts op-list builders replayed through the Cc1101Device executor.
 *   2. In RX, GDO0 (wired to GPIO1) emits the demodulated OOK; useAir().startCapture(1)
 *      streams it into the shared capture buffer and the live SignalPlot.
 *   3. Save the packed buffer to the signal library (.raw + signed-µs .txt) and
 *      Replay it back out on GDO0 through the credit-paced transmit path.
 *
 * The capture / save / load / replay loop is the shared CapturePanel, so the raw
 * signal engine is reused verbatim; this component adds the CC1101 async-serial
 * arming (RX/TX) around it.
 *
 * ⚠ HARDWARE VALIDATION: this async-RX path is register-correct against the
 * firmware verbs but has not yet been bench-validated end-to-end on a real Air +
 * CC1101. See the note in the UI.
 */

import React from "react";

import { CapturePanel, type PinOption } from "@/components/emwaver/signal/CapturePanel";
import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { createCc1101Device } from "@/lib/emwaver/subghz/cc1101Device.ts";
import {
  CC1101_REG,
  CC1101_STROBE,
  CC1101_MOD,
  defaultConfigWrites,
  setGdoWrites,
  setFrequencyOps,
  setDataRateOps,
  setModulationAndPowerOps,
  bandForFrequencyMHz,
  formatFrequencyMHz,
  strobe,
  write,
  type CC1101Band,
  type RadioOp,
} from "@/lib/emwaver/subghz/cc1101.ts";

/** GDO0 is wired to GPIO1 on the Air; the sampler captures / drives that pin. */
const GDO0_PIN = 1;

const SUBGHZ_PINS: PinOption[] = [
  { label: "GPIO1 · GDO0 (default)", value: 1 },
  { label: "GPIO2", value: 2 },
  { label: "GPIO3", value: 3 },
  { label: "GPIO6", value: 6 },
  { label: "GPIO7", value: 7 },
];

const BANDS: { label: string; band: CC1101Band; mhz: number }[] = [
  { label: "315", band: 315, mhz: 315.0 },
  { label: "433", band: 433, mhz: 433.92 },
  { label: "868", band: 868, mhz: 868.35 },
  { label: "915", band: 915, mhz: 915.0 },
];

/**
 * Async-serial OOK op list for `mode`. Identical config for RX and TX (the CC1101
 * auto-directions GDO0 by state); only the terminal strobe differs (SRX vs STX).
 * Built entirely from the pure cc1101.ts op builders — no maths here.
 */
function asyncSerialOps(mhz: number, bps: number, dbm: number, mode: "rx" | "tx"): RadioOp[] {
  const ops: RadioOp[] = [
    strobe(CC1101_STROBE.SRES, "reset"),
    ...defaultConfigWrites(),
    write(CC1101_REG.PKTCTRL0, 0x32, "async serial, infinite length"),
    ...setGdoWrites(0x2e, 0x2e, 0x0d), // GDO2/1 = 3-state, GDO0 = async serial data
    ...setFrequencyOps(mhz),
    ...setDataRateOps(bps),
  ];
  const modPower = setModulationAndPowerOps(mhz, CC1101_MOD.ASK_OOK, dbm);
  if (modPower) ops.push(...modPower);
  ops.push(strobe(mode === "rx" ? CC1101_STROBE.SRX : CC1101_STROBE.STX, mode === "rx" ? "enter RX" : "enter TX"));
  return ops;
}

export function RawCapturePanel() {
  const air = useAir();
  const connected = air.status === "connected";
  const dev = React.useMemo(
    () => createCc1101Device({ command: air.command, sendText: air.sendText }),
    [air.command, air.sendText],
  );

  const [freq, setFreq] = React.useState("433.92");
  const [rate, setRate] = React.useState("100000");
  const [dbm, setDbm] = React.useState<number>(10);

  const [busy, setBusy] = React.useState<null | "rx" | "tx" | "idle">(null);
  const [armed, setArmed] = React.useState<null | "rx" | "tx">(null);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const mhzNum = React.useMemo(() => {
    const n = parseFloat(freq);
    return Number.isFinite(n) ? n : NaN;
  }, [freq]);
  const bpsNum = React.useMemo(() => {
    const n = parseInt(rate, 10);
    return Number.isFinite(n) && n > 0 ? n : NaN;
  }, [rate]);
  const band = Number.isFinite(mhzNum) ? bandForFrequencyMHz(mhzNum) : null;
  const canArm = connected && busy === null && Number.isFinite(mhzNum) && Number.isFinite(bpsNum) && band !== null;

  const arm = React.useCallback(
    async (mode: "rx" | "tx") => {
      setNotice(null);
      setBusy(mode);
      try {
        await dev.runOps(asyncSerialOps(mhzNum, bpsNum, dbm, mode));
        setArmed(mode);
        setNotice({
          kind: "ok",
          text:
            mode === "rx"
              ? `RX armed · ${formatFrequencyMHz(mhzNum)} MHz async OOK → GDO0 (GPIO1). Start capture below.`
              : `TX armed · ${formatFrequencyMHz(mhzNum)} MHz async OOK ← GDO0 (GPIO1). Replay below.`,
        });
      } catch (e) {
        setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
      } finally {
        setBusy(null);
      }
    },
    [dev, mhzNum, bpsNum, dbm],
  );

  const onIdle = React.useCallback(async () => {
    setNotice(null);
    setBusy("idle");
    try {
      await dev.strobe("SIDLE");
      setArmed(null);
      setNotice({ kind: "ok", text: "Radio in IDLE." });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }, [dev]);

  return (
    <div className="air-raw">
      <div className="air-note air-raw__validate">
        <b>Raw async-RX · needs a hardware validation pass.</b> This uses only existing firmware verbs (no firmware
        change): GDO0 (IOCFG0 = 0x0D) is set to the async-serial data output, PKTCTRL0 = 0x32 puts the modem in async
        serial / infinite-length mode, then SRX streams the demodulated OOK out of GDO0 → GPIO1 for the sampler. It is
        register-correct but not yet bench-verified on a real Air + CC1101 — validate before relying on captures.
      </div>

      {/* Async-serial radio arming */}
      <div className="air-raw__arm">
        <div className="air-rf__row">
          <span className="air-rf__label">Band (MHz)</span>
          <div className="air-rf__bands">
            {BANDS.map((b) => (
              <button
                key={b.band}
                type="button"
                className={`air-chip air-chip--sm air-rf__band ${band === b.band ? "is-active" : ""}`}
                onClick={() => setFreq(String(b.mhz))}
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>

        <div className="air-rf__grid">
          <label className="air-field-label">
            Frequency (MHz)
            <input
              className="air-input"
              value={freq}
              inputMode="decimal"
              onChange={(e) => setFreq(e.target.value)}
              placeholder="433.92"
            />
          </label>
          <label className="air-field-label">
            Data rate (bps)
            <input
              className="air-input"
              value={rate}
              inputMode="numeric"
              onChange={(e) => setRate(e.target.value)}
              placeholder="100000"
            />
          </label>
          <label className="air-field-label">
            TX power (dBm)
            <select className="air-input" value={dbm} onChange={(e) => setDbm(parseInt(e.target.value, 10))}>
              {[-30, -20, -15, -10, 0, 5, 7, 10].map((v) => (
                <option key={v} value={v}>
                  {v > 0 ? `+${v}` : v}
                </option>
              ))}
            </select>
          </label>
        </div>

        {band === null && Number.isFinite(mhzNum) && (
          <div className="air-callout air-callout--err">
            {freq} MHz is outside the CC1101 ISM bands (315 / 433 / 868 / 915).
          </div>
        )}

        <div className="air-preset__group">
          <button
            type="button"
            className={`air-btn air-btn--primary ${armed === "rx" ? "is-active" : ""}`}
            disabled={!canArm}
            onClick={() => arm("rx")}
          >
            {busy === "rx" ? "Arming RX…" : "Arm RX (async serial)"}
          </button>
          <button
            type="button"
            className={`air-btn ${armed === "tx" ? "is-active" : ""}`}
            disabled={!canArm}
            onClick={() => arm("tx")}
          >
            {busy === "tx" ? "Arming TX…" : "Arm TX (async serial)"}
          </button>
          <button type="button" className="air-btn air-btn--sm" disabled={!connected || busy !== null} onClick={onIdle}>
            {busy === "idle" ? "…" : "IDLE"}
          </button>
        </div>

        <div className="air-packet__statusrow">
          <span className={`air-led ${armed ? "air-led--on" : "air-led--wait"}`} />
          <span>
            {armed === "rx"
              ? "RX armed — GDO0 outputs demodulated OOK. Start capture below."
              : armed === "tx"
                ? "TX armed — GDO0 gates the carrier. Replay below drives GDO0."
                : "Not armed. Arm RX to capture, or Arm TX to replay."}
          </span>
        </div>
      </div>

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}

      {/* Shared raw capture / save / load / replay engine, wired to GDO0. */}
      <div className="air-raw__engine">
        <div className="air-reg__section-title">Capture · Save · Replay — GDO0 (GPIO1)</div>
        <CapturePanel
          capturePin={GDO0_PIN}
          replayPin={GDO0_PIN}
          pinOptions={SUBGHZ_PINS}
          tickUs={10}
          replayDutyPct={100}
          defaultName="subghz-raw"
          libraryDir="signals"
        />
        <p className="air-field-cap">
          The sampler ticks at 10 µs, so each captured sample is 10 µs (the .txt export uses this tick). Sub-GHz replay
          is baseband on GDO0: the CC1101 makes the RF, so the transmit path runs at ~100 % duty to hold a clean level
          per bit rather than chopping a carrier. Arm TX above before replaying.
        </p>
      </div>
    </div>
  );
}
