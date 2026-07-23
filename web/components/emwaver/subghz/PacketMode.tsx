"use client";

/*
 * PacketMode — CC1101 synchronous fixed-length packet TX/RX over the FIFO.
 *
 * This is the register-accurate port of the .emw "Packet Mode" tool. It
 * initialises the radio for fixed-length, FIFO-based packets (PKTCTRL0 = 0x00,
 * APPEND_STATUS on so RX yields RSSI/LQI), sends a hex payload by bursting it
 * into the TX FIFO (0x3F) and strobing STX, and listens by strobing SRX and
 * polling RXBYTES (0x3B) for a complete packet, then burst-reading the RX FIFO.
 *
 * All device I/O flows through the Cc1101Device executor; every register value
 * and op list is computed by the pure cc1101.ts library (no maths lives here).
 */

import React from "react";

import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { createCc1101Device } from "@/lib/emwaver/subghz/cc1101Device.ts";
import {
  CC1101_REG,
  CC1101_STROBE,
  CC1101_MOD,
  CC1101_FIFO_ADDR,
  defaultConfigWrites,
  setFrequencyOps,
  setDataRateOps,
  setModulationAndPowerOps,
  bandForFrequencyMHz,
  toHexByte,
  strobe,
  write,
  type RadioOp,
} from "@/lib/emwaver/subghz/cc1101.ts";

/** Max FIFO payload (64-byte FIFO minus a little headroom; matches the .emw tool). */
const MAX_PAYLOAD = 61;
/** RX poll cadence while "Listen" is armed. */
const LISTEN_POLL_MS = 200;

/** Parse a loose hex string ("01 02, 0xAB") into up to `maxLen` bytes. */
function parseHexBytes(text: string, maxLen: number): number[] {
  const s = String(text || "")
    .replace(/0x/gi, "")
    .replace(/[^0-9a-f]/gi, "");
  const out: number[] = [];
  for (let i = 0; i + 1 < s.length && out.length < maxLen; i += 2) {
    out.push(parseInt(s.slice(i, i + 2), 16) & 0xff);
  }
  return out;
}

/** CC1101 RSSI status byte → dBm (datasheet offset 74 for the sub-GHz bands). */
function rssiToDbm(raw: number): number {
  const r = raw >= 128 ? raw - 256 : raw;
  return r / 2 - 74;
}

/**
 * Fixed-length FIFO packet init: reset → known-good defaults → flush FIFOs →
 * PKTCTRL1 append-status, PKTCTRL0 fixed-length FIFO, PKTLEN → carrier + rate →
 * ASK/OOK modulation + TX power (via the pure op builders) → IDLE.
 */
function packetInitOps(mhz: number, bps: number, len: number, dbm: number): RadioOp[] {
  const ops: RadioOp[] = [
    strobe(CC1101_STROBE.SRES, "reset"),
    ...defaultConfigWrites(),
    strobe(CC1101_STROBE.SIDLE),
    strobe(CC1101_STROBE.SFTX, "flush TX FIFO"),
    strobe(CC1101_STROBE.SFRX, "flush RX FIFO"),
    write(CC1101_REG.PKTCTRL1, 0x04, "APPEND_STATUS (RSSI+LQI)"),
    write(CC1101_REG.PKTCTRL0, 0x00, "fixed length, FIFO mode"),
    write(CC1101_REG.PKTLEN, len & 0xff),
    ...setFrequencyOps(mhz),
    ...setDataRateOps(bps),
  ];
  // MDMCFG2 modulation bits + FREND0 + PATABLE for TX power (ASK/OOK).
  const modPower = setModulationAndPowerOps(mhz, CC1101_MOD.ASK_OOK, dbm);
  if (modPower) ops.push(...modPower);
  ops.push(strobe(CC1101_STROBE.SIDLE, "idle"));
  return ops;
}

interface LogLine {
  id: number;
  kind: "tx" | "rx" | "info" | "err";
  text: string;
}

export function PacketMode() {
  const air = useAir();
  const connected = air.status === "connected";
  const dev = React.useMemo(
    () => createCc1101Device({ command: air.command, sendText: air.sendText }),
    [air.command, air.sendText],
  );

  const [freq, setFreq] = React.useState("433.92");
  const [rate, setRate] = React.useState("100000");
  const [dbm, setDbm] = React.useState<number>(10);
  const [payloadHex, setPayloadHex] = React.useState("01 02 03 04");

  const [busy, setBusy] = React.useState<null | "init" | "send" | "rx">(null);
  const [initialized, setInitialized] = React.useState(false);
  const [listening, setListening] = React.useState(false);
  const [log, setLog] = React.useState<LogLine[]>([]);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const logIdRef = React.useRef(0);
  const listenRef = React.useRef(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const rxLenRef = React.useRef(4);

  const mhzNum = React.useMemo(() => {
    const n = parseFloat(freq);
    return Number.isFinite(n) ? n : NaN;
  }, [freq]);
  const bpsNum = React.useMemo(() => {
    const n = parseInt(rate, 10);
    return Number.isFinite(n) && n > 0 ? n : NaN;
  }, [rate]);
  const payloadBytes = React.useMemo(() => parseHexBytes(payloadHex, MAX_PAYLOAD), [payloadHex]);
  const band = Number.isFinite(mhzNum) ? bandForFrequencyMHz(mhzNum) : null;

  const pushLog = React.useCallback((kind: LogLine["kind"], text: string) => {
    setLog((prev) => {
      const next = [...prev, { id: (logIdRef.current += 1), kind, text }];
      return next.length > 200 ? next.slice(next.length - 200) : next;
    });
  }, []);

  const stopListen = React.useCallback(() => {
    listenRef.current = false;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setListening(false);
  }, []);

  React.useEffect(() => () => stopListen(), [stopListen]);

  // ── Init ─────────────────────────────────────────────────────────────────
  const onInit = React.useCallback(async () => {
    if (!Number.isFinite(mhzNum) || !Number.isFinite(bpsNum) || band === null) {
      setNotice({ kind: "err", text: "Enter a valid frequency (in an ISM band) and data rate." });
      return;
    }
    stopListen();
    setNotice(null);
    setBusy("init");
    const len = payloadBytes.length || 4;
    rxLenRef.current = len;
    try {
      await dev.runOps(packetInitOps(mhzNum, bpsNum, len, dbm));
      setInitialized(true);
      pushLog("info", `init fixed-length: len=${len} freq=${mhzNum} MHz rate=${bpsNum} bps ASK/OOK ${dbm} dBm`);
      setNotice({ kind: "ok", text: "Packet mode initialised." });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }, [dev, mhzNum, bpsNum, band, dbm, payloadBytes.length, pushLog, stopListen]);

  // ── Send ─────────────────────────────────────────────────────────────────
  const onSend = React.useCallback(async () => {
    setNotice(null);
    const bytes = payloadBytes;
    if (bytes.length === 0) {
      setNotice({ kind: "err", text: "Enter a hex payload first." });
      return;
    }
    stopListen();
    setBusy("send");
    try {
      // Re-assert PKTLEN for this payload, flush TX, load the FIFO, strobe STX.
      await dev.writeReg(CC1101_REG.PKTLEN, bytes.length & 0xff);
      await dev.strobe("SIDLE");
      await dev.strobe("SFTX");
      await dev.writeBurst(CC1101_FIFO_ADDR, bytes);
      await dev.strobe("STX");
      const marc = await dev.readReg(CC1101_REG.MARCSTATE);
      pushLog(
        "tx",
        `${bytes.length}B: ${bytes.map(toHexByte).join(" ")}  (MARCSTATE 0x${toHexByte(marc & 0x1f)})`,
      );
      setNotice({ kind: "ok", text: `Sent ${bytes.length} byte(s).` });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }, [dev, payloadBytes, pushLog, stopListen]);

  // ── RX one poll ────────────────────────────────────────────────────────────
  const rxPoll = React.useCallback(async () => {
    const wantLen = rxLenRef.current;
    const rxb = await dev.readReg(CC1101_REG.RXBYTES);
    const overflow = (rxb & 0x80) !== 0;
    const count = rxb & 0x7f;

    if (overflow) {
      await dev.strobe("SIDLE");
      await dev.strobe("SFRX");
      await dev.strobe("SRX");
      pushLog("err", "RX FIFO overflow — flushed, re-armed");
      return;
    }

    // Fixed length + APPEND_STATUS ⇒ a full packet is wantLen + 2 (RSSI, LQI) bytes.
    const full = wantLen + 2;
    if (count >= full) {
      const bytes = await dev.readBurst(CC1101_FIFO_ADDR, full);
      const payload = bytes.slice(0, wantLen);
      const rssiRaw = bytes[wantLen] ?? 0;
      const lqiRaw = bytes[wantLen + 1] ?? 0;
      const crcOk = (lqiRaw & 0x80) !== 0;
      const lqi = lqiRaw & 0x7f;
      pushLog(
        "rx",
        `${payload.length}B: ${payload.map(toHexByte).join(" ")}  ` +
          `RSSI ${rssiToDbm(rssiRaw).toFixed(0)} dBm · LQI ${lqi}${crcOk ? "" : " · CRC?"}`,
      );
      // Return to RX for the next packet (fixed-length auto-idles after a packet).
      await dev.strobe("SIDLE");
      await dev.strobe("SFRX");
      await dev.strobe("SRX");
    } else if (count > 0 && count < full) {
      // Partial FIFO with no more bytes arriving — likely a stray; leave it and
      // let the next poll accumulate. If it never completes the user can re-arm.
    }
  }, [dev, pushLog]);

  const scheduleNextPoll = React.useCallback(() => {
    if (!listenRef.current) return;
    timerRef.current = setTimeout(async () => {
      if (!listenRef.current) return;
      try {
        await rxPoll();
      } catch (e) {
        pushLog("err", e instanceof Error ? e.message : String(e));
      }
      scheduleNextPoll();
    }, LISTEN_POLL_MS);
  }, [rxPoll, pushLog]);

  const onToggleListen = React.useCallback(async () => {
    setNotice(null);
    if (listening) {
      stopListen();
      try {
        await dev.strobe("SIDLE");
      } catch {
        /* ignore */
      }
      pushLog("info", "listen stopped (IDLE)");
      return;
    }
    setBusy("rx");
    try {
      rxLenRef.current = payloadBytes.length || rxLenRef.current;
      await dev.writeReg(CC1101_REG.PKTLEN, rxLenRef.current & 0xff);
      await dev.strobe("SIDLE");
      await dev.strobe("SFRX");
      await dev.strobe("SRX");
      pushLog("info", `listening (SRX) · expecting ${rxLenRef.current}B fixed-length packets`);
      listenRef.current = true;
      setListening(true);
      scheduleNextPoll();
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }, [dev, listening, payloadBytes.length, pushLog, scheduleNextPoll, stopListen]);

  const guard = !connected || busy !== null;

  return (
    <div className="air-packet">
      <p className="air-field-cap">
        Synchronous fixed-length packets over the CC1101 FIFO (PKTCTRL0 = 0x00, APPEND_STATUS on). Init writes the
        known-good ASK/OOK config for the chosen band; Send bursts the payload into the TX FIFO (0x3F) and strobes STX;
        Listen strobes SRX and polls RXBYTES for a complete packet, then reads the RX FIFO with its RSSI/LQI status.
      </p>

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

      <label className="air-field-label">
        Payload (hex · up to {MAX_PAYLOAD} bytes)
        <textarea
          className="air-input air-packet__payload"
          value={payloadHex}
          onChange={(e) => setPayloadHex(e.target.value)}
          placeholder="01 02 03 04"
          rows={2}
        />
      </label>
      <span className="air-packet__meta">
        {payloadBytes.length} byte(s){payloadBytes.length ? ` · ${payloadBytes.map(toHexByte).join(" ")}` : ""}
      </span>

      {band === null && Number.isFinite(mhzNum) && (
        <div className="air-callout air-callout--err">
          {freq} MHz is outside the CC1101 ISM bands (315 / 433 / 868 / 915) — no TX-power table exists there.
        </div>
      )}

      <div className="air-preset__group">
        <button type="button" className="air-btn air-btn--primary" disabled={guard} onClick={onInit}>
          {busy === "init" ? "Init…" : "Init packet mode"}
        </button>
        <button type="button" className="air-btn" disabled={guard || !initialized || payloadBytes.length === 0} onClick={onSend}>
          {busy === "send" ? "Sending…" : "Send"}
        </button>
        <button
          type="button"
          className={`air-btn ${listening ? "air-btn--danger" : ""}`}
          disabled={!connected || (!listening && busy !== null) || !initialized}
          onClick={onToggleListen}
        >
          {listening ? "Stop listen" : "Listen (RX)"}
        </button>
        <button
          type="button"
          className="air-btn air-btn--sm"
          disabled={log.length === 0}
          onClick={() => setLog([])}
        >
          Clear log
        </button>
      </div>

      <div className="air-packet__statusrow">
        <span className={`air-led ${listening ? "air-led--on" : initialized ? "air-led--cyan" : "air-led--wait"}`} />
        <span>
          {!initialized
            ? "Not initialised — run Init packet mode first."
            : listening
              ? "Listening for packets…"
              : "Ready."}
        </span>
      </div>

      <div className="air-log air-packet__log" role="log">
        {log.length === 0 ? (
          <div className="air-log__empty">No packet activity yet.</div>
        ) : (
          log.map((l) => (
            <div key={l.id} className={`air-log__line air-log__line--${l.kind}`}>
              <span className="air-log__tag">{l.kind}</span>
              <span className="air-log__text">{l.text}</span>
            </div>
          ))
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
