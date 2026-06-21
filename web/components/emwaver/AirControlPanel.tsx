"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";

import { AppClient } from "@/runtime/src/app-client.ts";
import { STATUS_ERR, parseTextResponse } from "@/runtime/src/protocol.ts";
import {
  createTransportSAB,
  controlView,
  dataView,
  fulfillResponse,
} from "@/runtime/src/engine/sync-transport.ts";
import { EmwUiRenderer, type UiNodeLike } from "@/components/emwaver/EmwUiRenderer";
import { DeviceConsole, type ConsoleLine } from "@/components/emwaver/DeviceConsole";
import { SerialTerminal, type SerialTerminalHandle } from "@/components/emwaver/SerialTerminal";
import { FlashModal } from "@/components/emwaver/air/FlashModal";
import { ProvisionModal } from "@/components/emwaver/air/ProvisionModal";
import { ScriptPicker } from "@/components/emwaver/air/ScriptPicker";
import { DevicePicker } from "@/components/emwaver/air/DevicePicker";
import { AccountControls } from "@/components/emwaver/AccountControls";
import { useEmwaverSession } from "@/components/emwaver/useEmwaverSession";
import { fetchDevices, registerDevice, type DeviceInfo } from "@/lib/emwaver/clientAuth";

type ConnState = "idle" | "connecting" | "connected" | "error";
type SerialState = "idle" | "connecting" | "connected" | "error";

// A UI node as serialized by the engine worker: functions stripped, with a
// stable id and the list of events it handles so we can dispatch back.
interface SNode {
  type: string;
  props: Record<string, unknown>;
  children?: SNode[];
  __id: number;
  __events: string[];
}

export interface ScriptOption {
  name: string;
  label: string;
}

/** The runnable UI scripts (entry scripts, not the emw-* module libraries). */
export const ENTRY_SCRIPTS: ScriptOption[] = [
  { name: "blink", label: "Blink" },
  { name: "gpio", label: "GPIO" },
  { name: "sampler", label: "Sampler" },
  { name: "cc1101", label: "CC1101" },
  { name: "rfm69", label: "RFM69" },
  { name: "rfid", label: "RFID" },
  { name: "hello", label: "Hello" },
];

// Remembered "last used" device id only — never the relay URL. The relay
// endpoint is always derived from window.location (see effect below), so no stale
// ws://… string can ever be persisted or shown. When signed in, the device
// registry (not this key) is the source of truth; this just preselects.
const STORAGE_KEY = "emwaver-air-last-device";
const LEGACY_STORAGE_KEY = "emwaver-air-conn";
const GETSTARTED_KEY = "emwaver-air-getstarted-dismissed";

/** First-visit flow, three steps, matched to the docs quick start. */
const GETSTARTED_STEPS: { n: number; title: string; body: React.ReactNode }[] = [
  {
    n: 1,
    title: "Flash",
    body: (
      <>
        New ESP32-S3? Use <span className="font-semibold text-[color:var(--air-ink)]">Flash</span> to
        load EMWaver firmware over USB-C. Pre-flashed Airs skip this.
      </>
    ),
  },
  {
    n: 2,
    title: "Provision",
    body: (
      <>
        Use <span className="font-semibold text-[color:var(--air-ink)]">Provision</span> to join
        Wi-Fi and register the device ID — once per board.
      </>
    ),
  },
  {
    n: 3,
    title: "Connect & run",
    body: (
      <>
        Hit <span className="font-semibold text-[color:var(--air-ink)]">Connect</span> to pair through
        the relay, then pick an <span className="font-mono text-[color:var(--air-cyan)]">.emw</span>{" "}
        script to run.
      </>
    ),
  },
];

function loadGetStartedDismissed(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(GETSTARTED_KEY) === "1";
  } catch {
    return false;
  }
}

function loadLastDeviceId(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const id = window.localStorage.getItem(STORAGE_KEY);
    if (id) return id;
    // One-time migration off the legacy {deviceId} blob, then drop it so the
    // stale-state footgun (it used to also carry connection shape) is gone.
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      try {
        const parsed = JSON.parse(legacy) as { deviceId?: string };
        if (parsed?.deviceId) return parsed.deviceId;
      } catch {
        /* not JSON — ignore */
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function saveLastDeviceId(deviceId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, deviceId);
  } catch {
    /* ignore */
  }
}

interface Channel {
  sab: SharedArrayBuffer;
  ctl: Int32Array;
  data: Uint8Array;
}

/**
 * The full /air control panel: a fixed, non-scrolling instrument surface. The
 * three live panels — script runtime, serial terminal, relay console — render
 * together; one-shot flows (flash, provision) open as modals. All relay state
 * lives here so the console panel and the script hero share one connection.
 */
export function AirControlPanel({
  scripts = ENTRY_SCRIPTS,
  defaultRelayUrl = "ws://127.0.0.1:3922",
  defaultDeviceId = "air-bd0598",
}: {
  scripts?: ScriptOption[];
  defaultRelayUrl?: string;
  defaultDeviceId?: string;
}) {
  // The relay endpoint is deterministic, not user config: same-origin wss in
  // production, derived from window.location for LAN/localhost dev (see effect).
  const [relayUrl, setRelayUrl] = React.useState(defaultRelayUrl);
  const [deviceId, setDeviceId] = React.useState(defaultDeviceId);
  const [selected, setSelected] = React.useState(scripts[0]?.name ?? "blink");
  const [state, setState] = React.useState<ConnState>("idle");
  const [paired, setPaired] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Account-scoped device registry. `devices === null` means signed out / no
  // registry → the picker falls back to the legacy free-text id box. When signed
  // in it's the source of truth for the picker; we still remember a "last used"
  // id locally to preselect across reloads.
  const { user, authEnabled } = useEmwaverSession();
  const [devices, setDevices] = React.useState<DeviceInfo[] | null>(null);
  const [devicesLoading, setDevicesLoading] = React.useState(false);

  // Link telemetry surfaced in the top bar (browser-side only — no wire change).
  // rttMs: most recent browser↔relay↔device round-trip. throughput: live bytes/s
  // while a retransmit (or capture) is flowing, else null.
  const [rttMs, setRttMs] = React.useState<number | null>(null);
  const [throughput, setThroughput] = React.useState<number | null>(null);
  const [root, setRoot] = React.useState<SNode | null>(null);
  const [lines, setLines] = React.useState<ConsoleLine[]>([]);

  // Serial terminal + provisioning plumbing.
  const terminalRef = React.useRef<SerialTerminalHandle>(null);
  const idCaptureRef = React.useRef<string | null>(null);
  const [serialState, setSerialState] = React.useState<SerialState>("idle");

  // Modals.
  const [flashOpen, setFlashOpen] = React.useState(false);
  const [provisionOpen, setProvisionOpen] = React.useState(false);

  // First-visit "get started" hint. Start hidden to avoid a hydration mismatch,
  // then reveal on mount if the user has not dismissed it before.
  const [showGetStarted, setShowGetStarted] = React.useState(false);
  React.useEffect(() => {
    if (!loadGetStartedDismissed()) setShowGetStarted(true);
  }, []);
  const dismissGetStarted = React.useCallback(() => {
    setShowGetStarted(false);
    try {
      window.localStorage.setItem(GETSTARTED_KEY, "1");
    } catch {
      /* ignore */
    }
  }, []);

  const appRef = React.useRef<AppClient | null>(null);
  const workerRef = React.useRef<Worker | null>(null);
  const channelRef = React.useRef<Channel | null>(null);
  const lineId = React.useRef(0);
  // Active retransmission: credit-paced sender state. The device reports
  // cumulative `consumed` via tx-credit (0x05); we keep the device's ring topped
  // up to `ringsize` bytes in flight so the internet RTT is hidden by its runway.
  const txRef = React.useRef<{
    id: number;
    bytes: Uint8Array;
    sent: number;
    consumed: number;
    ringsize: number;
  } | null>(null);

  // Throughput meter: bytes seen flowing in either direction since the last
  // sample tick. pumpTx adds tx-data bytes; onStreamLane/onTxCredit add rx
  // bytes. A 1 s interval converts the delta into a bytes/s readout and clears
  // it after a quiet window so the chip reads idle when nothing is moving.
  const flowBytesRef = React.useRef(0);
  const flowIdleTicksRef = React.useRef(0);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const host = window.location.hostname;
    if (window.location.protocol === "https:") {
      // Served from the container that also runs the relay: same origin, wss on
      // the ingress port (443). The browser appends /app?id=… to this base.
      setRelayUrl(`wss://${window.location.host}`);
    } else if (host && host !== "localhost" && host !== "127.0.0.1") {
      // LAN dev: the relay runs as its own process on :3922.
      setRelayUrl(`ws://${host}:3922`);
    }
  }, []);

  const appendLine = React.useCallback(
    (transport: ConsoleLine["transport"], kind: ConsoleLine["kind"], text: string) => {
      setLines((prev) => {
        const next = [...prev, { id: lineId.current++, transport, kind, text }];
        return next.length > 500 ? next.slice(-500) : next;
      });
    },
    [],
  );

  const sendManual = React.useCallback(
    (text: string) => {
      const client = appRef.current;
      if (!client) return;
      appendLine("relay", "sent", text);
      client.sendText(text).then(
        (line) => appendLine("relay", "response", line),
        () => appendLine("relay", "error", "send failed"),
      );
    },
    [appendLine],
  );

  // Keep the device's transmit ring topped up: send chunks while there is window
  // room (sent - consumed < ringsize) and data left.
  const pumpTx = React.useCallback(() => {
    const tx = txRef.current;
    const client = appRef.current;
    if (!tx || !client) return;
    const CHUNK = 1024;
    while (tx.sent < tx.bytes.length) {
      const windowSpace = tx.consumed + tx.ringsize - tx.sent;
      if (windowSpace <= 0) break;
      const len = Math.min(CHUNK, tx.bytes.length - tx.sent, windowSpace);
      client.sendTxData(tx.bytes.subarray(tx.sent, tx.sent + len));
      tx.sent += len;
      flowBytesRef.current += len;
    }
  }, []);

  const finishTx = React.useCallback(async () => {
    const tx = txRef.current;
    if (!tx) return;
    const total = tx.bytes.length;
    const id = tx.id;
    txRef.current = null;
    appendLine("relay", "sent", "transmit stop");
    try {
      await appRef.current?.sendText("transmit stop");
    } catch {
      /* device may have auto-stopped already */
    }
    appendLine("relay", "log", `retransmit complete (${total} bytes)`);
    workerRef.current?.postMessage({ type: "tx-done", id });
  }, [appendLine]);

  // Device-driven flow control: each tx-credit advances `consumed`; refill or,
  // once the device has clocked out everything, finish.
  const onTxCredit = React.useCallback(
    (consumed: number) => {
      const tx = txRef.current;
      if (!tx) return;
      tx.consumed = consumed;
      if (consumed >= tx.bytes.length) {
        void finishTx();
      } else {
        pumpTx();
      }
    },
    [finishTx, pumpTx],
  );

  // Capture the device id printed by the serial `id` command (used by provision).
  const onTerminalLine = React.useCallback((line: string) => {
    const m = line.match(/^OK\s+air-[0-9a-f]{6}$/i);
    if (m) idCaptureRef.current = m[0].slice(3);
  }, []);

  React.useEffect(() => { if (deviceId) saveLastDeviceId(deviceId); }, [deviceId]);

  // Restore the last-used device id on mount (effect, not initial state, to avoid
  // a hydration mismatch between server render and localStorage).
  React.useEffect(() => {
    const last = loadLastDeviceId();
    if (last) setDeviceId(last);
  }, []);

  // Load the signed-in user's registered devices and refresh presence. Falls back
  // to the manual-id box (devices = null) when signed out or auth is disabled.
  // Refresh the registry list + presence dots without disturbing the current
  // selection (used after register/pair and on the presence poll).
  const refreshDevices = React.useCallback(async () => {
    const list = await fetchDevices();
    setDevices(list);
  }, []);

  React.useEffect(() => {
    if (!authEnabled || !user) {
      setDevices(null);
      return;
    }
    let cancelled = false;
    setDevicesLoading(true);
    void (async () => {
      const list = await fetchDevices();
      if (cancelled) return;
      setDevices(list);
      setDevicesLoading(false);
      if (list && list.length > 0) {
        setDeviceId((cur) => (list.some((d) => d.deviceId === cur) ? cur : list[0].deviceId));
      }
    })();
    // Refresh presence on a slow cadence so online/offline dots stay live.
    const poll = setInterval(() => { void refreshDevices(); }, 15000);
    return () => {
      cancelled = true;
      clearInterval(poll);
    };
  }, [authEnabled, user, refreshDevices]);

  // Poll the relay's control slot so tooling can ask the browser to release the
  // Web Serial port (it can't be grabbed by a CLI flash while we hold it).
  // PUT "release-serial" to <relay>/debug/control to trigger it.
  React.useEffect(() => {
    const ctrlUrl = relayUrl.replace(/^ws/, "http") + "/debug/control";
    let lastSeq = -1;
    const id = setInterval(() => {
      void (async () => {
        try {
          const r = await fetch(ctrlUrl, { cache: "no-store" });
          const { seq, cmd } = (await r.json()) as { seq: number; cmd: string };
          if (lastSeq === -1) { lastSeq = seq; return; } // ignore commands from before mount
          if (seq > lastSeq) {
            lastSeq = seq;
            if (cmd === "release-serial") {
              appendLine("usb", "log", "releasing serial port (debugger request)");
              await terminalRef.current?.release();
            }
          }
        } catch {
          /* relay down or endpoint absent — ignore */
        }
      })();
    }, 1500);
    return () => clearInterval(id);
  }, [relayUrl, appendLine]);

  // Periodic RTT probe: once paired, ping the device on a slow cadence so a live
  // latency readout stays fresh even when the user is idle. Reuses the text
  // round-trip (no new wire protocol); real commands also refresh rttMs via
  // onRtt, so this only fills the quiet gaps.
  React.useEffect(() => {
    if (!paired) {
      setRttMs(null);
      return;
    }
    let cancelled = false;
    const probe = () => {
      const client = appRef.current;
      if (!client) return;
      client.pingDevice(4000).catch(() => {
        if (!cancelled) setRttMs(null);
      });
    };
    probe();
    const id = setInterval(probe, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [paired]);

  // Throughput sampler: convert bytes seen since the last tick into bytes/s.
  // After a couple of quiet ticks, clear the readout so the chip reads idle.
  React.useEffect(() => {
    if (state !== "connected") {
      setThroughput(null);
      flowBytesRef.current = 0;
      flowIdleTicksRef.current = 0;
      return;
    }
    const PERIOD_MS = 1000;
    const id = setInterval(() => {
      const bytes = flowBytesRef.current;
      flowBytesRef.current = 0;
      if (bytes > 0) {
        flowIdleTicksRef.current = 0;
        setThroughput(Math.round((bytes * 1000) / PERIOD_MS));
      } else if (flowIdleTicksRef.current < 2) {
        flowIdleTicksRef.current += 1;
      } else {
        setThroughput((prev) => (prev === null ? prev : null));
      }
    }, PERIOD_MS);
    return () => clearInterval(id);
  }, [state]);

  const teardown = React.useCallback(() => {
    workerRef.current?.postMessage({ type: "stop" });
    workerRef.current?.terminate();
    workerRef.current = null;
    appRef.current?.close();
    appRef.current = null;
    channelRef.current = null;
  }, []);

  React.useEffect(() => () => teardown(), [teardown]);

  const connect = React.useCallback(async () => {
    teardown();
    setError(null);
    setPaired(false);
    setRoot(null);

    if (typeof SharedArrayBuffer === "undefined" || !window.crossOriginIsolated) {
      setError(
        "This page must be cross-origin isolated (COOP/COEP headers) to run the device engine. " +
          "Restart the dev server to pick up the headers, then hard-reload.",
      );
      setState("error");
      return;
    }

    setState("connecting");
    const app = new AppClient({ url: relayUrl, id: deviceId });
    appRef.current = app;

    try {
      await app.connect();
      setState("connected");
      app.waitForPaired(10000).then(
        () => {
          setPaired(true);
          // First successful pair for a signed-in user registers/upserts the
          // device against their account (no-op name keeps any existing one), then
          // refreshes the picker so the online dot lights up.
          if (authEnabled && user) {
            void registerDevice(deviceId).then(() => { void refreshDevices(); });
          }
        },
        () => setPaired(false),
      );

      const sab = createTransportSAB();
      const channel: Channel = { sab, ctl: controlView(sab), data: dataView(sab) };
      channelRef.current = channel;

      const worker = new Worker("/engine-worker.js");
      workerRef.current = worker;

      worker.onerror = (ev: ErrorEvent) => {
        const where = ev.filename ? ` (${ev.filename}:${ev.lineno})` : "";
        const detail = ev.message || "worker crashed";
        console.error("[engine-worker] error", ev);
        setError(`Engine worker failed: ${detail}${where}`);
      };
      worker.onmessageerror = () => setError("Engine worker message could not be decoded.");

      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as Record<string, unknown>;
        switch (msg.type) {
          case "tx-text": {
            const text = msg.text as string;
            const ch = channelRef.current;
            const client = appRef.current;
            if (!ch || !client) return;
            appendLine("relay", "sent", text);
            client.sendText(text).then(
              (line) => {
                const r = parseTextResponse(line);
                fulfillResponse(ch.ctl, ch.data, r.status, r.payload);
                appendLine("relay", "response", line);
                // Debug buffer bridge: after a capture ends, push the buffer to
                // the dev route (small delay lets trailing stream lanes land).
                if (text.startsWith("sample stop")) {
                  setTimeout(() => workerRef.current?.postMessage({ type: "dump-buffer" }), 400);
                }
              },
              () => {
                fulfillResponse(ch.ctl, ch.data, STATUS_ERR, new Uint8Array());
                appendLine("relay", "error", "timed out");
              },
            );
            break;
          }
          case "buffer": {
            // Worker handed us the captured buffer; mirror it to the relay's
            // dev-only /debug/buffer endpoint (the static /air page has no server).
            const bytes = msg.bytes as Uint8Array;
            const httpUrl = relayUrl.replace(/^ws/, "http") + "/debug/buffer";
            fetch(httpUrl, { method: "PUT", body: bytes }).then(
              () => appendLine("relay", "log", `buffer → debugger (${bytes.length} bytes)`),
              () => {},
            );
            break;
          }
          case "tx-start": {
            // Retransmission: arm the device, learn its ring (window) size, then
            // credit-pace the waveform out. Bulk data rides tx-data (0x04); the
            // device's tx-credit (0x05) drives onTxCredit above.
            const id = msg.id as number;
            const bytes = msg.bytes as Uint8Array;
            const o = msg.opts as { pin: number; pwm?: boolean; freqHz?: number; dutyPercent?: number };
            const client = appRef.current;
            if (!client) {
              worker.postMessage({ type: "tx-done", id, error: "not connected" });
              break;
            }
            const cmd =
              `transmit start --pin=${o.pin}` +
              (o.pwm ? " --pwm" : "") +
              (o.freqHz ? ` --freq=${o.freqHz}` : "") +
              (o.dutyPercent ? ` --duty=${o.dutyPercent}` : "");
            appendLine("relay", "sent", cmd);
            client.sendText(cmd).then(
              (line) => {
                appendLine("relay", "response", line);
                const r = parseTextResponse(line);
                if (!r.ok) {
                  appendLine("relay", "error", "transmit start rejected");
                  worker.postMessage({ type: "tx-done", id, error: "transmit start rejected" });
                  return;
                }
                // Ring size is u32 LE (a 64 KiB ring overflows u16); fall back
                // to u16 for older firmware, or 4096 if absent.
                const ringsize =
                  r.payload.length >= 4
                    ? (r.payload[0] | (r.payload[1] << 8) | (r.payload[2] << 16) | (r.payload[3] << 24)) >>> 0
                    : r.payload.length >= 2
                      ? r.payload[0] | (r.payload[1] << 8)
                      : 4096;
                txRef.current = { id, bytes, sent: 0, consumed: 0, ringsize };
                appendLine("relay", "log", `transmitting ${bytes.length} bytes (ring ${ringsize})`);
                pumpTx();
              },
              () => {
                appendLine("relay", "error", "transmit start timed out");
                worker.postMessage({ type: "tx-done", id, error: "transmit start timed out" });
              },
            );
            break;
          }
          case "render":
            setRoot(msg.root as SNode);
            break;
          case "error":
            setError(String(msg.message));
            break;
          case "log":
            appendLine("relay", "log", String(msg.line));
            break;
        }
      };

      worker.postMessage({ type: "init", sab, boardType: "esp32s3" });
      app.onStreamLane = (lane: Uint8Array) => {
        flowBytesRef.current += lane.length;
        worker.postMessage({ type: "stream", lane: new Uint8Array(lane) });
      };
      app.onTxCredit = onTxCredit;
      app.onRtt = (ms: number) => setRttMs(ms);
      worker.postMessage({ type: "run", script: selected });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
      teardown();
    }
  }, [relayUrl, deviceId, selected, teardown, appendLine, pumpTx, onTxCredit, authEnabled, user, refreshDevices]);

  const selectScript = React.useCallback((name: string) => {
    setSelected(name);
    if (workerRef.current) {
      setRoot(null);
      workerRef.current.postMessage({ type: "run", script: name });
    }
  }, []);

  // Debug buffer bridge: pull a buffer pushed to the dev route and load it into
  // the running script (refreshes the plot). Lets tooling inject a waveform.
  const loadBufferFromDebugger = React.useCallback(async () => {
    const worker = workerRef.current;
    if (!worker) return;
    try {
      const httpUrl = relayUrl.replace(/^ws/, "http") + "/debug/buffer";
      const res = await fetch(httpUrl, { cache: "no-store" });
      const bytes = new Uint8Array(await res.arrayBuffer());
      worker.postMessage({ type: "load-buffer", bytes }, [bytes.buffer]);
      appendLine("relay", "log", `buffer ← debugger (${bytes.length} bytes)`);
    } catch {
      appendLine("relay", "error", "load buffer failed");
    }
  }, [appendLine, relayUrl]);

  const disconnect = React.useCallback(() => {
    teardown();
    setState("idle");
    setPaired(false);
    setRoot(null);
  }, [teardown]);

  const adapter = React.useMemo(
    () => ({
      getKey: (n: SNode, i: number) =>
        n.props && n.props.id != null ? String(n.props.id) : `${n.type}-${n.__id}-${i}`,
      getType: (n: SNode) => n.type,
      getProps: (n: SNode) => n.props ?? {},
      getChildren: (n: SNode) => n.children ?? [],
      isEnabled: (n: SNode, ev: string) => (n.__events ?? []).includes(ev),
      onEvent: (n: SNode, ev: string, payload: { value?: unknown } | undefined) => {
        const worker = workerRef.current;
        if (!worker || !(n.__events ?? []).includes(ev)) return;
        const value = ev === "tap" ? undefined : ev === "viewport" ? payload : payload?.value;
        worker.postMessage({ type: "event", id: n.__id, event: ev, value });
      },
    }),
    [],
  );

  const connected = state === "connected";
  // Link state: a single source of truth for the top-bar status cluster.
  //   standby            — not connected
  //   linking            — dialing the relay
  //   waiting-for-device — relay reached, device not yet present
  //   paired             — device present, link live
  //   fault              — connection error
  const linkState: "standby" | "linking" | "waiting-for-device" | "paired" | "fault" =
    state === "error"
      ? "fault"
      : state === "connecting"
        ? "linking"
        : connected
          ? paired
            ? "paired"
            : "waiting-for-device"
          : "standby";
  const relayLed =
    linkState === "fault"
      ? "air-led--err"
      : linkState === "paired"
        ? "air-led--on"
        : linkState === "waiting-for-device" || linkState === "linking"
          ? "air-led--wait"
          : "";
  const relayLabel =
    linkState === "standby"
      ? "Standby"
      : linkState === "linking"
        ? "Linking relay…"
        : linkState === "fault"
          ? "Fault"
          : linkState === "paired"
            ? "Paired"
            : "Waiting for device";
  const rttText = rttMs == null ? "—" : `${Math.round(rttMs)} ms`;
  const throughputText =
    throughput == null
      ? null
      : throughput >= 1_000_000
        ? `${(throughput / 1_000_000).toFixed(1)} MB/s`
        : throughput >= 1000
          ? `${(throughput / 1000).toFixed(1)} kB/s`
          : `${throughput} B/s`;
  const serialLed =
    serialState === "error"
      ? "air-led--err"
      : serialState === "connected"
        ? "air-led--cyan"
        : serialState === "connecting"
          ? "air-led--wait"
          : "";

  return (
    <div className="air-app air-scope">
      <div className="air-shell flex flex-col">
        {/* ── Instrument top bar ── */}
        <header className="air-topbar flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <a href="https://continualmi.com" className="air-logo" aria-label="Continual MI">
              <Image src="/continuous-logo.png" alt="Continual MI" width={34} height={34} className="object-contain p-1" />
            </a>
            <div className="flex flex-col">
              <span className="air-wordmark text-sm">
                EMWAVER<span className="sep">{"//"}</span><b>AIR</b>
              </span>
              <span className="air-eyebrow">Relay control surface</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <DevicePicker
              devices={devices}
              deviceId={deviceId}
              onSelect={setDeviceId}
              disabled={connected || state === "connecting"}
              loading={devicesLoading}
            />
            {connected ? (
              <button type="button" onClick={disconnect} className="air-btn air-btn--danger">
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                onClick={connect}
                disabled={state === "connecting"}
                className="air-btn air-btn--primary"
              >
                {state === "connecting" ? "Connecting…" : "Connect"}
              </button>
            )}
            <span className="air-linkstat self-center" data-state={linkState}>
              <span className={`air-led ${relayLed}`} />
              <span className="air-status">{relayLabel}</span>
              {linkState === "paired" ? (
                <>
                  <span className="air-linkstat__sep" />
                  <span className="air-linkstat__metric" title="Round-trip latency (browser ↔ relay ↔ device)">
                    <span className="air-linkstat__cap">RTT</span>
                    <span className="air-linkstat__val">{rttText}</span>
                  </span>
                  {throughputText ? (
                    <span className="air-linkstat__metric" title="Live link throughput">
                      <span className="air-linkstat__cap">FLOW</span>
                      <span className="air-linkstat__val">{throughputText}</span>
                    </span>
                  ) : null}
                </>
              ) : null}
            </span>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <Link href="/" className="air-btn" aria-label="Back to emwaver.ai">
              ← Home
            </Link>
            <button type="button" onClick={() => setFlashOpen(true)} className="air-btn">
              Flash
            </button>
            <button type="button" onClick={() => setProvisionOpen(true)} className="air-btn">
              Provision
            </button>
            <AccountControls />
          </div>
        </header>

        {/* ── Live panels ── */}
        <main className="min-h-0 flex-1 overflow-y-auto p-3 lg:overflow-hidden lg:flex lg:flex-col lg:gap-3">
          {showGetStarted ? (
            <div className="air-getstarted mb-3 lg:mb-0">
              <div className="air-getstarted__head">
                <span className="air-led air-led--cyan" />
                <span className="air-getstarted__title">Get started with EMWaver Air</span>
                <Link href="/docs" className="air-getstarted__docs ml-auto">
                  Read the quick start →
                </Link>
                <button
                  type="button"
                  onClick={dismissGetStarted}
                  className="air-getstarted__close"
                  aria-label="Dismiss get started"
                >
                  ✕
                </button>
              </div>
              <ol className="air-getstarted__steps">
                {GETSTARTED_STEPS.map((s) => (
                  <li key={s.n} className="air-getstarted__step">
                    <span className="air-getstarted__num">{s.n}</span>
                    <div>
                      <div className="air-getstarted__steptitle">{s.title}</div>
                      <p className="air-getstarted__stepbody">{s.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          <div className="grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-12">
            {/* Script runtime — the hero. */}
            <section className="air-panel min-h-[340px] lg:col-span-6 lg:min-h-0">
              <span className="air-panel__ticks" />
              <div className="air-panel__head">
                <span className="air-led air-led--cyan" />
                <span className="air-panel__title">Script · runtime</span>
                <div className="ml-auto">
                  <ScriptPicker scripts={scripts} selected={selected} onSelect={selectScript} />
                </div>
              </div>
              <div className="air-panel__body air-scroll">
                {error ? (
                  <div className="air-callout air-callout--err mb-3">
                    <span className="font-semibold text-[color:var(--air-red)]">Error:</span> {error}
                  </div>
                ) : null}
                {root ? (
                  <EmwUiRenderer<UiNodeLike>
                    root={root as unknown as UiNodeLike}
                    adapter={adapter as never}
                  />
                ) : (
                  <div className="grid h-full place-items-center text-center">
                    <div className="max-w-sm">
                      <div className="air-led air-led--wait mx-auto mb-3" />
                      <p className="text-sm text-[color:var(--air-dim)]">
                        Connect to the relay to run{" "}
                        <span className="font-mono text-[color:var(--air-cyan)]">{selected}.emw</span>.
                      </p>
                      <p className="mt-2 text-xs leading-relaxed text-[color:var(--air-faint)]">
                        <span className="font-mono text-[color:var(--air-cyan)]">.emw</span> scripts are
                        JavaScript + JSX that run in your browser, render this panel, and plot the
                        signal live. Pick one above, or{" "}
                        <Link href="/docs/scripts" className="air-link">
                          learn the scripting model
                        </Link>
                        .
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Right rail: serial terminal + relay console. */}
            <aside className="flex min-h-0 flex-col gap-3 lg:col-span-6">
              <section className="air-panel min-h-[260px] flex-1 lg:min-h-0">
                <span className="air-panel__ticks" />
                <div className="air-panel__head">
                  <span className={`air-led ${serialLed}`} />
                  <span className="air-panel__title">Serial · USB</span>
                  <Link href="/docs" className="air-link air-panel__sub ml-auto">
                    USB setup →
                  </Link>
                  <span className="air-panel__sub">CH340K · 115200</span>
                </div>
                <div className="air-panel__body">
                  <SerialTerminal ref={terminalRef} onLine={onTerminalLine} onState={setSerialState} />
                </div>
              </section>

              <section className="air-panel min-h-[260px] flex-1 lg:min-h-0">
                <span className="air-panel__ticks" />
                <div className="air-panel__head">
                  <span className={`air-led ${connected ? "air-led--on" : ""}`} />
                  <span className="air-panel__title">Relay · console</span>
                  <button
                    type="button"
                    onClick={loadBufferFromDebugger}
                    disabled={!connected}
                    title="Load the buffer from /api/debug/buffer into the running script"
                    className="air-btn ml-auto text-xs disabled:opacity-40"
                  >
                    Load buffer
                  </button>
                  <Link href="/docs" className="air-link air-panel__sub">
                    How pairing works →
                  </Link>
                  <span className="air-panel__sub">text protocol</span>
                </div>
                <div className="air-panel__body">
                  <DeviceConsole lines={lines} canSend={connected} onSend={sendManual} />
                </div>
              </section>
            </aside>
          </div>
        </main>
      </div>

      <FlashModal open={flashOpen} onClose={() => setFlashOpen(false)} />
      <ProvisionModal
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        getTerminal={() => terminalRef.current}
        idCaptureRef={idCaptureRef}
        defaultRelayUrl={relayUrl}
        onProvisioned={(id) => {
          setDeviceId(id);
          // Provisioning while signed in registers the device on the account so it
          // shows up in the picker immediately.
          if (authEnabled && user) {
            void registerDevice(id).then(() => { void refreshDevices(); });
          }
        }}
      />
    </div>
  );
}
