"use client";

/*
 * useAirDevice — the browser↔device seam for the hardcoded IR + Sub-GHz UI.
 *
 * This is the clean replacement for AirControlPanel's engine coupling: it wraps
 * AppClient (relay WebSocket, text CLI, FIFO request/response), accumulates the
 * device's capture stream into a packed buffer, and drives credit-paced replay —
 * WITHOUT any .emw script engine, Web Worker, or SharedArrayBuffer. Both the
 * Sub-GHz and Infrared workspaces consume this one hook.
 *
 * The device command vocabulary (unchanged firmware contract):
 *   capture : `sample start --pin=<n>` -> 0x02 stream frames ; `sample stop`
 *   replay  : `transmit start --pin=<n> --pwm --freq=<hz> --duty=<pct>` -> ring
 *             size reply, then credit-paced tx-data (0x04) topped up to the ring
 *             via tx-credit (0x05), then `transmit stop`
 *   generic : any text verb (e.g. `cc1101 read --reg=...`) via command()/sendText()
 */

import React from "react";
import { AppClient } from "@/runtime/src/app-client.ts";
import { parseTextResponse, type DeviceResponse } from "@/runtime/src/protocol.ts";

export type AirStatus = "idle" | "connecting" | "connected" | "error";

/** Chunk size for credit-paced tx-data frames (matches AirControlPanel.pumpTx). */
const TX_CHUNK = 1024;

interface TxState {
  bytes: Uint8Array;
  sent: number;
  consumed: number;
  ringsize: number;
  resolve?: () => void;
  reject?: (err: Error) => void;
}

export interface ReplayOptions {
  pin: number;
  /** PWM carrier frequency in Hz (e.g. 38000 for IR NEC). Omit for firmware default. */
  freqHz?: number;
  /** PWM duty cycle percent (default firmware-side ~50). */
  dutyPct?: number;
}

export interface UseAirDevice {
  deviceId: string;
  setDeviceId: (id: string) => void;
  relayUrl: string;
  status: AirStatus;
  paired: boolean;
  error: string | null;
  rttMs: number | null;

  connect: (id?: string) => Promise<void>;
  disconnect: () => void;

  /** Send a text CLI command; resolves to the raw reply line ("OK e7 0f"). */
  sendText: (cmd: string) => Promise<string>;
  /** Send a text command and parse the reply; rejects if the device answers ERR. */
  command: (cmd: string) => Promise<DeviceResponse>;

  // Capture
  capturing: boolean;
  /** Packed capture buffer (1 bit/sample, LSB-first). Fresh instance per version. */
  captureBuffer: Uint8Array;
  captureVersion: number;
  startCapture: (pin: number, opts?: { maxBytes?: number }) => Promise<void>;
  stopCapture: () => Promise<void>;
  clearCapture: () => void;
  /** Load an external buffer (e.g. from the signal library) for plotting/replay. */
  setCaptureBuffer: (bytes: Uint8Array) => void;

  // Replay
  transmitting: boolean;
  replay: (bytes: Uint8Array, opts: ReplayOptions) => Promise<void>;
}

function deriveRelayUrl(): string {
  if (typeof window === "undefined") return "ws://127.0.0.1:3922";
  const host = window.location.hostname;
  if (window.location.protocol === "https:") return `wss://${window.location.host}`;
  if (host && host !== "localhost" && host !== "127.0.0.1") return `ws://${host}:3922`;
  return "ws://127.0.0.1:3922";
}

export function useAirDevice(initialDeviceId = ""): UseAirDevice {
  const [deviceId, setDeviceId] = React.useState(initialDeviceId);
  const [relayUrl, setRelayUrl] = React.useState("ws://127.0.0.1:3922");
  const [status, setStatus] = React.useState<AirStatus>("idle");
  const [paired, setPaired] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [rttMs, setRttMs] = React.useState<number | null>(null);

  const [capturing, setCapturing] = React.useState(false);
  const [captureVersion, setCaptureVersion] = React.useState(0);
  const [transmitting, setTransmitting] = React.useState(false);

  const clientRef = React.useRef<AppClient | null>(null);
  const relayUrlRef = React.useRef(relayUrl);
  const deviceIdRef = React.useRef(deviceId);

  // Capture accumulation (ref so stream frames don't re-render on every lane).
  const bufRef = React.useRef<number[]>([]);
  const capturingRef = React.useRef(false);
  const maxBytesRef = React.useRef(0);
  const bumpTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Replay pacer state (one transmit ring on the device -> one replay at a time).
  const txRef = React.useRef<TxState | null>(null);

  React.useEffect(() => {
    setRelayUrl(deriveRelayUrl());
  }, []);
  React.useEffect(() => {
    relayUrlRef.current = relayUrl;
  }, [relayUrl]);
  React.useEffect(() => {
    deviceIdRef.current = deviceId;
  }, [deviceId]);

  // Throttle capture-buffer UI updates to ~12 fps while streaming.
  const scheduleBump = React.useCallback(() => {
    if (bumpTimerRef.current) return;
    bumpTimerRef.current = setTimeout(() => {
      bumpTimerRef.current = null;
      setCaptureVersion((v) => v + 1);
    }, 80);
  }, []);

  const bumpNow = React.useCallback(() => {
    if (bumpTimerRef.current) {
      clearTimeout(bumpTimerRef.current);
      bumpTimerRef.current = null;
    }
    setCaptureVersion((v) => v + 1);
  }, []);

  // Stable device-stream handler (reads refs only, so one assignment lasts).
  const handleStreamLane = React.useCallback(
    (lane: Uint8Array) => {
      if (!capturingRef.current) return;
      const cap = maxBytesRef.current > 0 ? maxBytesRef.current : Infinity;
      const buf = bufRef.current;
      for (let i = 0; i < lane.length && buf.length < cap; i += 1) buf.push(lane[i]);
      scheduleBump();
    },
    [scheduleBump],
  );

  const pumpTx = React.useCallback(() => {
    const tx = txRef.current;
    const client = clientRef.current;
    if (!tx || !client) return;
    while (tx.sent < tx.bytes.length) {
      const windowSpace = tx.consumed + tx.ringsize - tx.sent;
      if (windowSpace <= 0) break;
      const len = Math.min(TX_CHUNK, tx.bytes.length - tx.sent, windowSpace);
      client.sendTxData(tx.bytes.subarray(tx.sent, tx.sent + len));
      tx.sent += len;
    }
  }, []);

  const finishTx = React.useCallback(async () => {
    const tx = txRef.current;
    if (!tx) return;
    txRef.current = null;
    try {
      await clientRef.current?.sendText("transmit stop");
    } catch {
      /* device may have auto-stopped when the ring drained */
    }
    setTransmitting(false);
    tx.resolve?.();
  }, []);

  const handleTxCredit = React.useCallback(
    (consumed: number) => {
      const tx = txRef.current;
      if (!tx) return;
      tx.consumed = consumed;
      if (consumed >= tx.bytes.length) void finishTx();
      else pumpTx();
    },
    [finishTx, pumpTx],
  );

  const disconnect = React.useCallback(() => {
    clientRef.current?.close();
    clientRef.current = null;
    capturingRef.current = false;
    txRef.current = null;
    setCapturing(false);
    setTransmitting(false);
    setPaired(false);
    setStatus("idle");
  }, []);

  const connect = React.useCallback(
    async (id?: string) => {
      const useId = (id ?? deviceIdRef.current).trim();
      if (!useId) throw new Error("no device id");
      disconnect();
      setStatus("connecting");
      setError(null);
      setPaired(false);

      const client = new AppClient({
        url: relayUrlRef.current,
        id: useId,
        onRtt: (ms) => setRttMs(ms),
      });
      client.onStreamLane = handleStreamLane;
      client.onTxCredit = (consumed) => handleTxCredit(consumed);
      clientRef.current = client;

      try {
        await client.connect();
        setStatus("connected");
        client.waitForPaired(10000).then(
          () => setPaired(true),
          () => {
            /* stays connected-but-unpaired until the device dials in */
          },
        );
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setStatus("error");
        setError(message);
        clientRef.current = null;
        throw e;
      }
    },
    [disconnect, handleStreamLane, handleTxCredit],
  );

  const sendText = React.useCallback((cmd: string) => {
    const client = clientRef.current;
    if (!client) return Promise.reject(new Error("not connected"));
    return client.sendText(cmd);
  }, []);

  const command = React.useCallback(
    async (cmd: string): Promise<DeviceResponse> => {
      const r = parseTextResponse(await sendText(cmd));
      if (!r.ok) throw new Error(`device rejected: ${cmd}`);
      return r;
    },
    [sendText],
  );

  const startCapture = React.useCallback(
    async (pin: number, opts?: { maxBytes?: number }) => {
      const client = clientRef.current;
      if (!client) throw new Error("not connected");
      bufRef.current = [];
      maxBytesRef.current = opts?.maxBytes ?? 0;
      capturingRef.current = true;
      setCapturing(true);
      bumpNow();
      const r = parseTextResponse(await client.sendText(`sample start --pin=${pin & 0xff}`));
      if (!r.ok) {
        capturingRef.current = false;
        setCapturing(false);
        throw new Error("sample start rejected");
      }
    },
    [bumpNow],
  );

  const stopCapture = React.useCallback(async () => {
    capturingRef.current = false;
    setCapturing(false);
    try {
      await clientRef.current?.sendText("sample stop");
    } catch {
      /* ignore — may already be stopped */
    }
    bumpNow();
  }, [bumpNow]);

  const clearCapture = React.useCallback(() => {
    bufRef.current = [];
    bumpNow();
  }, [bumpNow]);

  const setCaptureBuffer = React.useCallback(
    (bytes: Uint8Array) => {
      bufRef.current = Array.from(bytes);
      bumpNow();
    },
    [bumpNow],
  );

  const replay = React.useCallback(
    async (bytes: Uint8Array, opts: ReplayOptions) => {
      const client = clientRef.current;
      if (!client) throw new Error("not connected");
      if (txRef.current) throw new Error("already transmitting");
      if (!bytes.length) return;

      const tx: TxState = { bytes, sent: 0, consumed: 0, ringsize: 0 };
      txRef.current = tx;
      setTransmitting(true);

      const cmd =
        `transmit start --pin=${opts.pin & 0xff} --pwm` +
        (opts.freqHz ? ` --freq=${opts.freqHz}` : "") +
        (opts.dutyPct ? ` --duty=${opts.dutyPct}` : "");

      let reply: string;
      try {
        reply = await client.sendText(cmd);
      } catch (e) {
        txRef.current = null;
        setTransmitting(false);
        throw e instanceof Error ? e : new Error(String(e));
      }

      const r = parseTextResponse(reply);
      if (!r.ok) {
        txRef.current = null;
        setTransmitting(false);
        throw new Error("transmit start rejected");
      }

      // Ring size is u32 LE (a 64 KiB ring overflows u16); fall back to u16, then 4096.
      tx.ringsize =
        r.payload.length >= 4
          ? (r.payload[0] | (r.payload[1] << 8) | (r.payload[2] << 16) | (r.payload[3] << 24)) >>> 0
          : r.payload.length >= 2
            ? r.payload[0] | (r.payload[1] << 8)
            : 4096;

      await new Promise<void>((resolve, reject) => {
        tx.resolve = resolve;
        tx.reject = reject;
        pumpTx();
      });
    },
    [pumpTx],
  );

  React.useEffect(() => {
    return () => {
      if (bumpTimerRef.current) clearTimeout(bumpTimerRef.current);
      clientRef.current?.close();
      clientRef.current = null;
    };
  }, []);

  const captureBuffer = React.useMemo(
    () => new Uint8Array(bufRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [captureVersion],
  );

  return {
    deviceId,
    setDeviceId,
    relayUrl,
    status,
    paired,
    error,
    rttMs,
    connect,
    disconnect,
    sendText,
    command,
    capturing,
    captureBuffer,
    captureVersion,
    startCapture,
    stopCapture,
    clearCapture,
    setCaptureBuffer,
    transmitting,
    replay,
  };
}
