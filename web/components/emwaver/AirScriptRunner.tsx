"use client";

import React from "react";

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

type ConnState = "idle" | "connecting" | "connected" | "error";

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
  /** Module name from EMW_MODULE_SOURCES. */
  name: string;
  /** Human label shown in the picker. */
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

export interface AirScriptRunnerProps {
  /** Selectable scripts. When more than one, a picker is shown. */
  scripts?: ScriptOption[];
  /** Module name to select initially. Defaults to the first script. */
  script?: string;
  defaultRelayUrl?: string;
  defaultDeviceId?: string;
}

const STORAGE_KEY = "emwaver-air-conn";

function loadStoredConn(): { relayUrl?: string; deviceId?: string } {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as { relayUrl?: string; deviceId?: string };
  } catch {
    return {};
  }
}

function saveStoredConn(relayUrl: string, deviceId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ relayUrl, deviceId }));
  } catch {
    /* ignore */
  }
}

interface Channel {
  sab: SharedArrayBuffer;
  ctl: Int32Array;
  data: Uint8Array;
}

export function AirScriptRunner({
  scripts = ENTRY_SCRIPTS,
  script,
  defaultRelayUrl = "ws://127.0.0.1:3922",
  defaultDeviceId = "bench-air",
}: AirScriptRunnerProps) {
  const stored = loadStoredConn();
  const [relayUrl, setRelayUrl] = React.useState(stored.relayUrl ?? defaultRelayUrl);
  const [deviceId, setDeviceId] = React.useState(stored.deviceId ?? defaultDeviceId);
  const [selected, setSelected] = React.useState(script ?? scripts[0]?.name ?? "blink");
  const [state, setState] = React.useState<ConnState>("idle");
  const [paired, setPaired] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [root, setRoot] = React.useState<SNode | null>(null);
  const [lines, setLines] = React.useState<ConsoleLine[]>([]);

  const appRef = React.useRef<AppClient | null>(null);
  const workerRef = React.useRef<Worker | null>(null);
  const channelRef = React.useRef<Channel | null>(null);
  const lineId = React.useRef(0);

  const appendLine = React.useCallback(
    (transport: ConsoleLine["transport"], kind: ConsoleLine["kind"], text: string) => {
      setLines((prev) => {
        const next = [...prev, { id: lineId.current++, transport, kind, text }];
        return next.length > 500 ? next.slice(-500) : next;
      });
    },
    [],
  );

  // Manual command from the console send box, over the relay.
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

  React.useEffect(() => { saveStoredConn(relayUrl, deviceId); }, [relayUrl, deviceId]);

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

    // SharedArrayBuffer (and the worker's Atomics.wait) require the document to
    // be cross-origin isolated (COOP + COEP headers).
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
        () => setPaired(true),
        () => setPaired(false),
      );

      const sab = createTransportSAB();
      const channel: Channel = { sab, ctl: controlView(sab), data: dataView(sab) };
      channelRef.current = channel;

      // Pre-bundled by scripts/build-worker.mjs and served from /public, so we
      // don't depend on Next/webpack emitting `new Worker(new URL(...))`.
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
          case "tx": {
            // The worker is blocked waiting for this reply; fulfill it always,
            // even on transport error, so it never deadlocks.
            const packet = msg.packet as Uint8Array;
            const ch = channelRef.current;
            const client = appRef.current;
            if (!ch || !client) return;
            client.sendPacket(packet).then(
              (resp) => fulfillResponse(ch.ctl, ch.data, resp.status, resp.payload),
              () => fulfillResponse(ch.ctl, ch.data, STATUS_ERR, new Uint8Array()),
            );
            break;
          }
          case "tx-text": {
            // Text-CLI round-trip: send the command string, decode "OK <hex>"/
            // "ERR" into [status, payload] and fulfill the blocked worker.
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
              },
              () => {
                fulfillResponse(ch.ctl, ch.data, STATUS_ERR, new Uint8Array());
                appendLine("relay", "error", "timed out");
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
      app.onStreamLane = (lane: Uint8Array) =>
        worker.postMessage({ type: "stream", lane: new Uint8Array(lane) });
      worker.postMessage({ type: "run", script: selected });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
      teardown();
    }
  }, [relayUrl, deviceId, selected, teardown, appendLine]);

  const selectScript = React.useCallback((name: string) => {
    setSelected(name);
    if (workerRef.current) {
      setRoot(null);
      workerRef.current.postMessage({ type: "run", script: name });
    }
  }, []);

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
  const showPicker = scripts.length > 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-4">
        <label className="flex flex-col gap-1 text-xs font-semibold text-[color:var(--ink-dim)]">
          Relay URL
          <input
            value={relayUrl}
            disabled={connected || state === "connecting"}
            onChange={(e) => setRelayUrl(e.target.value)}
            className="w-64 rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-2)] p-2 font-mono text-xs text-[color:var(--ink)] disabled:opacity-50"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-[color:var(--ink-dim)]">
          Device ID
          <input
            value={deviceId}
            disabled={connected || state === "connecting"}
            onChange={(e) => setDeviceId(e.target.value)}
            className="w-40 rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-2)] p-2 font-mono text-xs text-[color:var(--ink)] disabled:opacity-50"
          />
        </label>
        {connected ? (
          <button
            type="button"
            onClick={disconnect}
            className="rounded-xl border border-[color:var(--line)] px-4 py-2 text-sm font-semibold text-[color:var(--ink)]"
          >
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            onClick={connect}
            disabled={state === "connecting"}
            className="rounded-xl bg-[color:var(--ink)] px-4 py-2 text-sm font-semibold text-[color:var(--paper)] disabled:opacity-40"
          >
            {state === "connecting" ? "Connecting…" : "Connect"}
          </button>
        )}

        <div className="ml-auto flex items-center gap-2 text-xs font-semibold">
          <span
            className={
              connected && paired ? "text-[color:var(--aqua)]" : "text-[color:var(--ink-dim)]"
            }
          >
            {state === "idle" && "Not connected"}
            {state === "connecting" && "Connecting to relay…"}
            {connected && (paired ? "Paired with device" : "Connected — waiting for device")}
            {state === "error" && "Error"}
          </span>
        </div>
      </div>

      {showPicker ? (
        <div className="flex flex-wrap items-center gap-2">
          {scripts.map((s) => {
            const active = s.name === selected;
            return (
              <button
                key={s.name}
                type="button"
                onClick={() => selectScript(s.name)}
                className={
                  "rounded-full border px-4 py-1.5 text-sm font-semibold transition-colors " +
                  (active
                    ? "border-transparent bg-[color:var(--ink)] text-[color:var(--paper)]"
                    : "border-[color:var(--line)] text-[color:var(--ink-dim)] hover:text-[color:var(--ink)]")
                }
              >
                {s.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-3 text-xs text-[color:var(--ink)]">
          <span className="font-semibold">Connection error:</span> {error}
        </div>
      ) : null}

      <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface)] p-4">
        {root ? (
          <EmwUiRenderer<UiNodeLike> root={root as unknown as UiNodeLike} adapter={adapter as never} />
        ) : (
          <div className="text-sm text-[color:var(--ink-dim)]">
            Connect to a relay to run <span className="font-mono">{selected}.emw</span>.
          </div>
        )}
      </div>

      <DeviceConsole lines={lines} canSend={connected} onSend={sendManual} />
    </div>
  );
}
