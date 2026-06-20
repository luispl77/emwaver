"use client";

import React from "react";

import { AppClient } from "@/runtime/src/app-client.ts";
import { Engine, type UiNode } from "@/runtime/src/engine/runtime.ts";
import { EMW_MODULE_SOURCES } from "@/lib/emwaver/emwModuleSources";
import { EmwUiRenderer, type UiNodeLike } from "@/components/emwaver/EmwUiRenderer";

type ConnState = "idle" | "connecting" | "connected" | "error";

// Map the renderer's event names to the .emw component prop handlers.
function handlerFor(n: UiNode, ev: string): ((arg?: unknown) => void) | undefined {
  const p = (n.props ?? {}) as Record<string, unknown>;
  const fn =
    ev === "tap" ? p.onTap :
    ev === "change" ? p.onChange :
    ev === "select" ? p.onSelect :
    ev === "submit" ? p.onSubmit :
    ev === "viewport" ? p.onViewport :
    undefined;
  return typeof fn === "function" ? (fn as (arg?: unknown) => void) : undefined;
}

const adapter = {
  getKey: (n: UiNode, i: number) =>
    n.props && n.props.id != null ? String(n.props.id) : `${n.type}-${i}`,
  getType: (n: UiNode) => n.type,
  getProps: (n: UiNode) => (n.props ?? {}) as Record<string, unknown>,
  getChildren: (n: UiNode) => (n.children ?? []) as UiNode[],
  isEnabled: (n: UiNode, ev: string) => handlerFor(n, ev) !== undefined,
  onEvent: (n: UiNode, ev: string, payload: { value?: unknown } | undefined) => {
    const fn = handlerFor(n, ev);
    if (!fn) return;
    if (ev === "tap") fn();
    else if (ev === "viewport") fn(payload);
    else fn(payload?.value);
  },
};

export interface AirScriptRunnerProps {
  /** Module name from EMW_MODULE_SOURCES to run as the entry script. */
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

export function AirScriptRunner({
  script = "blink",
  defaultRelayUrl = "ws://127.0.0.1:3922",
  defaultDeviceId = "bench-air",
}: AirScriptRunnerProps) {
  const stored = loadStoredConn();
  const [relayUrl, setRelayUrl] = React.useState(stored.relayUrl ?? defaultRelayUrl);
  const [deviceId, setDeviceId] = React.useState(stored.deviceId ?? defaultDeviceId);
  const [state, setState] = React.useState<ConnState>("idle");
  const [paired, setPaired] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [root, setRoot] = React.useState<UiNode | null>(null);

  const appRef = React.useRef<AppClient | null>(null);
  const engineRef = React.useRef<Engine | null>(null);

  React.useEffect(() => { saveStoredConn(relayUrl, deviceId); }, [relayUrl, deviceId]);

  const teardown = React.useCallback(() => {
    engineRef.current?.stop();
    engineRef.current = null;
    appRef.current?.close();
    appRef.current = null;
  }, []);

  React.useEffect(() => () => teardown(), [teardown]);

  const connect = React.useCallback(async () => {
    teardown();
    setError(null);
    setPaired(false);
    setRoot(null);
    setState("connecting");

    const app = new AppClient({ url: relayUrl, id: deviceId });
    appRef.current = app;

    try {
      await app.connect();
      setState("connected");
      // Don't block the UI on a device being present; reflect pairing async.
      app.waitForPaired(10000).then(
        () => setPaired(true),
        () => setPaired(false),
      );

      const engine = new Engine({
        loadModule: (name) => {
          const src = EMW_MODULE_SOURCES[name];
          if (src == null) throw new Error(`unknown .emw module: ${name}`);
          return src;
        },
        sendPacket: (packet) => app.sendPacket(packet),
        boardType: "esp32s3",
        onRender: (next) => setRoot(next),
        onLog: (line) => console.log(`[engine] ${line}`),
      });
      engineRef.current = engine;

      app.onStreamLane = (lane: Uint8Array) => engine.feedStreamLane(lane);

      engine.run(EMW_MODULE_SOURCES[script]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
      teardown();
    }
  }, [relayUrl, deviceId, script, teardown]);

  const disconnect = React.useCallback(() => {
    teardown();
    setState("idle");
    setPaired(false);
    setRoot(null);
  }, [teardown]);

  const connected = state === "connected";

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
              connected
                ? paired
                  ? "text-[color:var(--aqua)]"
                  : "text-[color:var(--ink-dim)]"
                : "text-[color:var(--ink-dim)]"
            }
          >
            {state === "idle" && "Not connected"}
            {state === "connecting" && "Connecting to relay…"}
            {connected && (paired ? "Paired with device" : "Connected — waiting for device")}
            {state === "error" && "Error"}
          </span>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-3 text-xs text-[color:var(--ink)]">
          <span className="font-semibold">Connection error:</span> {error}
        </div>
      ) : null}

      <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface)] p-4">
        {root ? (
          <EmwUiRenderer<UiNodeLike> root={root as UiNodeLike} adapter={adapter as never} />
        ) : (
          <div className="text-sm text-[color:var(--ink-dim)]">
            Connect to a relay to run <span className="font-mono">{script}.emw</span>.
          </div>
        )}
      </div>
    </div>
  );
}
