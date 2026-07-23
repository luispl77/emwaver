"use client";

/*
 * Presets — one-tap CC1101 setups replayed from the pure cc1101.ts RadioOp[]
 * builders over the device executor.
 *
 * Init RX / Init TX apply the known-good ASK/OOK 433.92 MHz, 100 kbps preset
 * (reset → defaults → async serial → GDO0 = serial data → freq → rate → mod/power)
 * then strobe SRX / STX. Carrier ON / OFF and IDLE are single strobes. Probe reads
 * PARTNUM + VERSION. The op lists live in cc1101.ts; this component only replays
 * them and reports progress.
 */

import React from "react";

import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { createCc1101Device } from "@/lib/emwaver/subghz/cc1101Device.ts";
import {
  initRxAsk433Ops,
  initTxAsk433Ops,
  idleOps,
  CC1101_STROBE,
  toHexByte,
  type RadioOp,
} from "@/lib/emwaver/subghz/cc1101.ts";

export function Presets() {
  const air = useAir();
  const connected = air.status === "connected";
  const dev = React.useMemo(
    () => createCc1101Device({ command: air.command, sendText: air.sendText }),
    [air.command, air.sendText],
  );

  const [running, setRunning] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [statusText, setStatusText] = React.useState("Ready.");
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const guard = !connected || running !== null;

  const runOps = React.useCallback(
    async (label: string, ops: RadioOp[], okText: string) => {
      setNotice(null);
      setRunning(label);
      setProgress({ done: 0, total: ops.length });
      setStatusText(`${label}…`);
      try {
        await dev.runOps(ops, (done, total) => setProgress({ done, total }));
        setStatusText(okText);
        setNotice({ kind: "ok", text: okText });
      } catch (e) {
        setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
        setStatusText("Error.");
      } finally {
        setRunning(null);
        setProgress(null);
      }
    },
    [dev],
  );

  const runStrobe = React.useCallback(
    async (label: string, cmd: number, okText: string) => {
      setNotice(null);
      setRunning(label);
      setStatusText(`${label}…`);
      try {
        await dev.strobe(cmd);
        setStatusText(okText);
        setNotice({ kind: "ok", text: okText });
      } catch (e) {
        setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
        setStatusText("Error.");
      } finally {
        setRunning(null);
      }
    },
    [dev],
  );

  const onProbe = React.useCallback(async () => {
    setNotice(null);
    setRunning("Probe");
    setStatusText("Probe…");
    try {
      const part = await dev.probePartnum();
      const ver = await dev.probeVersion();
      const text = `PARTNUM 0x${toHexByte(part)} · VERSION 0x${toHexByte(ver)}${ver === 0x14 ? " (CC1101)" : ""}`;
      setStatusText(text);
      setNotice({ kind: ver === 0x14 ? "ok" : "err", text });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
      setStatusText("Error.");
    } finally {
      setRunning(null);
    }
  }, [dev]);

  return (
    <div className="air-preset">
      <div className="air-preset__group">
        <button
          type="button"
          className="air-btn air-btn--primary"
          disabled={guard}
          onClick={() => runOps("Init RX", initRxAsk433Ops(10), "RX ready · 433.92 ASK/OOK · GDO0 = modem out")}
        >
          Init RX · 433.92 ASK/OOK
        </button>
        <button
          type="button"
          className="air-btn air-btn--primary"
          disabled={guard}
          onClick={() => runOps("Init TX", initTxAsk433Ops(10), "TX ready · 433.92 ASK/OOK · GDO0 = modem in")}
        >
          Init TX · 433.92 ASK/OOK
        </button>
      </div>

      <div className="air-preset__group">
        <button
          type="button"
          className="air-btn"
          disabled={guard}
          onClick={() => runStrobe("Carrier ON", CC1101_STROBE.STX, "Carrier ON (STX · in TX state)")}
        >
          Carrier ON
        </button>
        <button
          type="button"
          className="air-btn"
          disabled={guard}
          onClick={() => runStrobe("Carrier OFF", CC1101_STROBE.SIDLE, "Carrier OFF (SIDLE)")}
        >
          Carrier OFF
        </button>
        <button
          type="button"
          className="air-btn"
          disabled={guard}
          onClick={() => runOps("IDLE", idleOps(), "IDLE (SIDLE)")}
        >
          IDLE
        </button>
        <button type="button" className="air-btn" disabled={guard} onClick={onProbe}>
          Probe
        </button>
      </div>

      {progress && (
        <div className="air-preset__progress">
          <div className="air-meter">
            <div
              className="air-meter__fill"
              style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
            />
          </div>
          <span className="air-reg__progress-txt">
            {progress.done} / {progress.total} ops
          </span>
        </div>
      )}

      <div className="air-preset__status">
        <span className={`air-led ${running ? "air-led--wait" : "air-led--on"}`} />
        {statusText}
      </div>

      <p className="air-field-cap">
        GDO0 is the async serial data line: in RX it is the demodulated OOK output (Stage 2 raw capture reads it); in TX
        the modem input gates the carrier. Carrier ON keys TX; Carrier OFF returns to IDLE.
      </p>

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
