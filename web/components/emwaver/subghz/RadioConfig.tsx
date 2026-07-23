"use client";

/*
 * RadioConfig — the CC1101 RF-parameter editor.
 *
 * Band (315/433/868/915), modulation (2-FSK/GFSK/ASK-OOK/4-FSK/MSK), data rate,
 * and TX power (dBm). Apply writes through the executor's setFreqMHz /
 * setDataRate / setModPower verbs (the firmware solves the register maths on
 * device and picks the per-band PATABLE byte), then reads freq / data-rate /
 * modulation back to confirm. Every derived-byte preview here comes from the
 * pure cc1101.ts encoders — this component owns no RF maths of its own.
 */

import React from "react";

import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { createCc1101Device } from "@/lib/emwaver/subghz/cc1101Device.ts";
import {
  CC1101_MODULATION_OPTIONS,
  CC1101_POWER_LEVELS_DBM,
  bandForFrequencyMHz,
  encodeDataRate,
  freqRegBytes,
  freqWordFromMHz,
  powerSettingByte,
  toHexByte,
  formatFrequencyMHz,
  type CC1101Band,
} from "@/lib/emwaver/subghz/cc1101.ts";

const BANDS: { label: string; band: CC1101Band; mhz: number }[] = [
  { label: "315", band: 315, mhz: 315.0 },
  { label: "433", band: 433, mhz: 433.92 },
  { label: "868", band: 868, mhz: 868.35 },
  { label: "915", band: 915, mhz: 915.0 },
];

interface Readback {
  mhz: number;
  bps: number;
  mod: number;
}

export function RadioConfig() {
  const air = useAir();
  const connected = air.status === "connected";
  const dev = React.useMemo(
    () => createCc1101Device({ command: air.command, sendText: air.sendText }),
    [air.command, air.sendText],
  );

  const [freq, setFreq] = React.useState("433.92");
  const [mod, setMod] = React.useState<number>(CC1101_MODULATION_OPTIONS[2].value); // ASK/OOK
  const [rate, setRate] = React.useState("100000");
  const [dbm, setDbm] = React.useState<number>(10);

  const [busy, setBusy] = React.useState(false);
  const [readback, setReadback] = React.useState<Readback | null>(null);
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
  const powerByte = Number.isFinite(mhzNum) ? powerSettingByte(mhzNum, dbm) : null;

  // Derived-register previews (pure lib maths).
  const regs = Number.isFinite(mhzNum) ? freqRegBytes(mhzNum) : { freq2: 0, freq1: 0, freq0: 0 };
  const word = Number.isFinite(mhzNum) ? freqWordFromMHz(mhzNum) : 0;
  const drate = Number.isFinite(bpsNum) ? encodeDataRate(bpsNum) : { mantissa: 0, exponent: 0 };
  const drateActual = Number.isFinite(bpsNum)
    ? ((256 + drate.mantissa) * Math.pow(2, drate.exponent) * 26_000_000) / Math.pow(2, 28)
    : NaN;

  const canApply =
    connected && !busy && Number.isFinite(mhzNum) && Number.isFinite(bpsNum) && band !== null && powerByte !== null;

  const onApply = React.useCallback(async () => {
    setNotice(null);
    setBusy(true);
    try {
      await dev.setFreqMHz(mhzNum);
      await dev.setDataRate(bpsNum);
      await dev.setModPower(mod, dbm); // sets MDMCFG2 modulation + FREND0 + PATABLE together
      const [mhz, bps, m] = [await dev.getFreqMHz(), await dev.getDataRate(), await dev.getModulation()];
      setReadback({ mhz, bps, mod: m });
      setNotice({ kind: "ok", text: "Applied and read back from the radio." });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }, [dev, mhzNum, bpsNum, mod, dbm]);

  return (
    <div className="air-rf">
      {/* Band quick-select */}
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
          Modulation
          <select className="air-input" value={mod} onChange={(e) => setMod(parseInt(e.target.value, 10))}>
            {CC1101_MODULATION_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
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
            {CC1101_POWER_LEVELS_DBM.map((v) => (
              <option key={v} value={v}>
                {v > 0 ? `+${v}` : v}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Derived-register preview */}
      <div className="air-rf__derived">
        <div className="air-rf__derived-item">
          <span className="air-rf__derived-k">FREQ2/1/0</span>
          <span className="air-rf__derived-v">
            {toHexByte(regs.freq2)} {toHexByte(regs.freq1)} {toHexByte(regs.freq0)}
            <em> · word 0x{word.toString(16).toUpperCase()}</em>
          </span>
        </div>
        <div className="air-rf__derived-item">
          <span className="air-rf__derived-k">DRATE_E/M</span>
          <span className="air-rf__derived-v">
            {drate.exponent} / {drate.mantissa}
            <em> · {Number.isFinite(drateActual) ? `${Math.round(drateActual)} bps` : "--"}</em>
          </span>
        </div>
        <div className="air-rf__derived-item">
          <span className="air-rf__derived-k">PATABLE</span>
          <span className="air-rf__derived-v">
            {powerByte !== null ? `0x${toHexByte(powerByte)}` : "—"}
            <em> · {band !== null ? `${band} band` : "out of band"}</em>
          </span>
        </div>
      </div>

      {band === null && Number.isFinite(mhzNum) && (
        <div className="air-callout air-callout--err">
          {formatFrequencyMHz(mhzNum)} MHz is outside the CC1101 ISM bands (315 / 433 / 868 / 915). TX power tables
          only exist inside a band.
        </div>
      )}

      <div className="air-rf__actions">
        <button type="button" className="air-btn air-btn--primary" disabled={!canApply} onClick={onApply}>
          {busy ? "Applying…" : "Apply to radio"}
        </button>
        {readback && (
          <span className="air-rf__readback">
            <span className="air-led air-led--on" /> read back: {formatFrequencyMHz(readback.mhz)} MHz ·{" "}
            {readback.bps} bps · MDMCFG2 mod {readback.mod}
          </span>
        )}
      </div>

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
