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
import {
  FS_BAD_PATH,
  FS_IO,
  FS_NOT_FOUND,
  FS_OK,
  FS_QUOTA,
  FS_TOO_LARGE,
  FS_UNAUTHORIZED,
  createFsTransportSAB,
  fsControlView,
  fsDataView,
  fulfillFsResponse,
} from "@/runtime/src/engine/fs-transport.ts";
import { type ConsoleLine } from "@/components/emwaver/DeviceConsole";
import { ENGINE_WORKER_VERSION } from "@/lib/emwaver/engineWorkerVersion";
import { useSerialPort, type SerialTerminalHandle } from "@/components/emwaver/air/useSerialPort";
import { FlashModal } from "@/components/emwaver/air/FlashModal";
import { OtaModal } from "@/components/emwaver/air/OtaModal";
import { ProvisionModal } from "@/components/emwaver/air/ProvisionModal";
import { ScriptsModal } from "@/components/emwaver/air/ScriptsModal";
import { type ScriptPickerGroup } from "@/components/emwaver/air/ScriptPicker";
import { formatBytes, type SignalPickerItem } from "@/components/emwaver/air/SignalPicker";
import { DevicePicker } from "@/components/emwaver/air/DevicePicker";
import { SetupMenu } from "@/components/emwaver/air/SetupMenu";
import { ViewMenu } from "@/components/emwaver/air/ViewMenu";
import { SettingsModal } from "@/components/emwaver/air/SettingsModal";
import { useRadio, RadioHost, RadioButton } from "@/components/emwaver/air/RadioToggle";
import { AirMobileMenu } from "@/components/emwaver/air/AirMobileMenu";
import { useAirSettings } from "@/components/emwaver/air/useAirSettings";
import { AccountControls } from "@/components/emwaver/AccountControls";
import {
  WorkspaceProvider,
  type WorkspaceContextValue,
  type SNode,
  type ConnState,
  type SessionView,
} from "@/components/emwaver/air/workspace/WorkspaceContext";
import {
  AirWorkspace,
  PANEL_DEFS,
  type PanelId,
  type WorkspaceHandle,
} from "@/components/emwaver/air/workspace/AirWorkspace";
import { AirMobileWorkspace } from "@/components/emwaver/air/workspace/AirMobileWorkspace";
import { useEmwaverSession } from "@/components/emwaver/useEmwaverSession";
import { fetchDevices, registerDevice, type DeviceInfo } from "@/lib/emwaver/clientAuth";
import {
  fetchWorkspace,
  readWorkspaceBytes,
  readWorkspaceText,
  writeWorkspaceFile,
  deleteWorkspaceFile,
  workspaceFsOp,
  type Workspace,
  type WorkspaceFile,
} from "@/lib/emwaver/clientFiles";
import { EMW_MODULE_SOURCES } from "@/lib/emwaver/emwModuleSources";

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
  // Second, larger SAB lane for synchronous workspace-file ops (FS module).
  fsCtl: Int32Array;
  fsData: Uint8Array;
}

/**
 * A live engine runtime: one worker plus its transport SABs. One per running
 * script — the main Script panel is session "main"; each side-by-side session
 * panel gets its own. They all multiplex the same AppClient (command/response
 * is FIFO-matched per WebSocket message, so concurrent senders stay paired);
 * the sampler stream lane and the device's single transmit ring are the only
 * shared resources needing arbitration (see spawnEngine).
 */
interface EngineSession {
  worker: Worker;
  channel: Channel;
}

/** Human name for a script picker key: built-in name, or the file's basename. */
function scriptKeyLabel(key: string): string {
  return key.startsWith("file:")
    ? (key.slice(5).split("/").pop() ?? key.slice(5)).replace(/\.emw$/i, "")
    : key;
}

// Map a workspace fs-op result code to the transport's numeric status.
const FS_CODE_TO_STATUS: Record<string, number> = {
  ok: FS_OK,
  "not-found": FS_NOT_FOUND,
  unauthorized: FS_UNAUTHORIZED,
  quota: FS_QUOTA,
  "bad-path": FS_BAD_PATH,
  "too-large": FS_TOO_LARGE,
  io: FS_IO,
};

// The engine worker's sync transport needs SharedArrayBuffer, which browsers
// only expose on cross-origin-isolated pages. Returns a diagnosis when the
// page isn't isolated: in dev the usual cause is a `next dev` started before
// next.config.ts gained the COOP/COEP headers (the config is not hot-reloaded);
// anywhere else it means the host serving /air isn't sending the headers at all
// (e.g. a plain static file server instead of the runtime server).
function isolationIssue(): string | null {
  if (typeof window === "undefined") return null;
  if (typeof SharedArrayBuffer !== "undefined" && window.crossOriginIsolated) return null;
  const base = "This page must be cross-origin isolated (COOP/COEP headers) to run the device engine. ";
  return process.env.NODE_ENV === "development"
    ? base + "Restart `npm run dev` so next dev picks up the headers from next.config.ts, then hard-reload this page."
    : base + "This host is not sending the headers — serve /air through the EMWaver runtime server (`npm run preview`), not a plain static host.";
}

// useLayoutEffect runs before the browser paints (so we can pick the layout
// without a flash), but warns under SSR where it's a no-op; fall back to
// useEffect on the server.
const useIsomorphicLayoutEffect = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

// Desktop gate for the dockable workspace. The viewport is unknowable during
// SSR, so this starts `null` (undetermined) — callers render a neutral
// placeholder for that tick rather than committing to the stacked fallback,
// which would otherwise flash the old layout before the dockview workspace
// mounts on desktop. Resolved in a layout effect so the real layout is in place
// before the first post-hydration paint. Matches Tailwind's `lg` (≥ 1024px).
function useIsDesktop(): boolean | null {
  const [desktop, setDesktop] = React.useState<boolean | null>(null);
  useIsomorphicLayoutEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return desktop;
}

/**
 * The full /air control panel: an instrument surface built on a dockable,
 * IDE-style workspace. The live panels — script runtime, serial terminal, relay
 * console, AI agent — can be reordered, resized, tabbed, and docked to any edge;
 * the arrangement persists per-browser. One-shot flows (flash, provision, OTA)
 * open as modals. All relay state lives here so every panel shares one
 * connection; panels read it through WorkspaceProvider. Below `lg` the panels
 * fall back to a simple vertical stack.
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
  // The user's workspace: one per-user directory tree on the server holding
  // every file type (scripts/*.emw, signals/*.raw|.txt, …). `workspace === null`
  // means signed out / storage unavailable; the picker then shows built-ins
  // only. When a saved file is open `activeScriptPath` is its workspace path
  // ("scripts/blink.emw"); for a built-in it is null and `selected` names the
  // bundled entry script. `buffer` is the live editor body that the worker
  // actually runs; `editing` toggles the editor surface.
  const [workspace, setWorkspace] = React.useState<Workspace | null>(null);
  const [activeScriptPath, setActiveScriptPath] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [buffer, setBuffer] = React.useState<string>(() => EMW_MODULE_SOURCES[scripts[0]?.name ?? "blink"] ?? "");
  const [draftName, setDraftName] = React.useState<string>(scripts[0]?.name ?? "blink");
  const [savedBody, setSavedBody] = React.useState<string>(() => EMW_MODULE_SOURCES[scripts[0]?.name ?? "blink"] ?? "");
  const [saving, setSaving] = React.useState(false);
  const [saveUpsell, setSaveUpsell] = React.useState<string | null>(null);
  // Saved signals live in the same workspace under signals/. `activeSignalPath`
  // marks the file currently loaded into the worker's sampler buffer (picker
  // checkmark); `signalNotice` carries a transient save result (upsell/error).
  const [activeSignalPath, setActiveSignalPath] = React.useState<string | null>(null);
  const [savingSignal, setSavingSignal] = React.useState(false);
  const [signalNotice, setSignalNotice] = React.useState<string | null>(null);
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
  // Side-by-side script sessions (extra engine workers with their own dock
  // panels). The views render the panels; the live runtimes live in enginesRef.
  const [sessions, setSessions] = React.useState<SessionView[]>([]);

  // USB serial + provisioning plumbing. The serial link is owned headlessly by
  // useSerialPort (set up below, once appendLine/onTerminalLine exist); its
  // imperative handle is parked in terminalRef for ProvisionModal + the relay's
  // release-serial poll. Lines flow into the shared console stream as "usb".
  const terminalRef = React.useRef<SerialTerminalHandle>(null);
  const idCaptureRef = React.useRef<string | null>(null);

  // Modals.
  const [flashOpen, setFlashOpen] = React.useState(false);
  const [otaOpen, setOtaOpen] = React.useState(false);
  const [provisionOpen, setProvisionOpen] = React.useState(false);
  const [scriptsOpen, setScriptsOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  // Cosmetic, per-browser interface preferences (glass opacity, backdrop,
  // accent, motion). The hook applies them to <html> (where a pre-paint script
  // also sets them, so reloads don't flash); the Settings modal edits them.
  const { settings, update: updateSetting, reset: resetSettings } = useAirSettings();

  // Dockable workspace: the imperative handle the View menu drives (show/hide a
  // panel, reset the layout) plus the live set of open panels for its checkmarks.
  const isDesktop = useIsDesktop();
  // Whether this browser exposes Web Serial at all. Resolved after mount (it's
  // unknowable during SSR) so the Console panel can hide its USB controls where
  // there's no serial stack — every mobile browser, and desktop Safari.
  const [serialSupported, setSerialSupported] = React.useState(false);
  React.useEffect(() => {
    setSerialSupported(typeof navigator !== "undefined" && "serial" in navigator);
  }, []);
  // Surface a missing-isolation diagnosis immediately on mount instead of
  // waiting for the user to hit Connect and be refused.
  React.useEffect(() => {
    const issue = isolationIssue();
    if (issue) setError(issue);
  }, []);
  const workspaceHandleRef = React.useRef<WorkspaceHandle | null>(null);
  const [openPanels, setOpenPanels] = React.useState<PanelId[]>(() => PANEL_DEFS.map((d) => d.id));
  const togglePanel = React.useCallback((id: PanelId) => workspaceHandleRef.current?.toggle(id), []);
  const resetLayout = React.useCallback(() => workspaceHandleRef.current?.reset(), []);
  // Below lg there's no dock — one view shows at a time, picked from the mobile
  // menu. Defaults to Script; the get-started effect below flips it to Welcome
  // on first run (kept out of initial state to avoid a hydration mismatch).
  const [mobileView, setMobileView] = React.useState<PanelId>("script");

  // The ambient "tune in" radio. One player instance drives both the desktop
  // top-bar button and the mobile menu item; its off-screen host is mounted once
  // (persistently) so opening/closing the mobile menu never stops the track.
  const radio = useRadio(settings.autoplayRadio);

  // Running firmware version of the paired device + whether a bundled update is
  // newer. Read once on pair via `fwver` (3 bytes), compared to the firmware
  // manifest's version. Drives the top-bar version chip and the OTA affordance.
  const [fwVersion, setFwVersion] = React.useState<string | null>(null);
  const [updateAvailable, setUpdateAvailable] = React.useState(false);

  // First-visit "get started" hint. Start hidden to avoid a hydration mismatch,
  // then reveal on mount if the user has not dismissed it before.
  const [showGetStarted, setShowGetStarted] = React.useState(false);
  React.useEffect(() => {
    if (!loadGetStartedDismissed()) {
      setShowGetStarted(true);
      setMobileView("welcome");
    }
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
  // The live editor buffer, mirrored into a ref so the connect callback can run
  // it without re-subscribing (and reconnecting) on every keystroke.
  const bufferRef = React.useRef<string>(buffer);
  React.useEffect(() => { bufferRef.current = buffer; }, [buffer]);
  // One-shot resolvers waiting on the worker's next `buffer` dump (Slice 8 save).
  // The worker already mirrors captures to the debug bridge; a "Save signal" click
  // posts dump-buffer and parks a resolver here until the bytes come back.
  const bufferWaitersRef = React.useRef<((bytes: Uint8Array) => void)[]>([]);
  const channelRef = React.useRef<Channel | null>(null);
  // Live engine runtimes by session id ("main" + each side-by-side panel).
  const enginesRef = React.useRef(new Map<string, EngineSession>());
  // The device streams one capture at a time, so stream frames route to the
  // session that most recently sent `sample start` (a later start reconfigures
  // the device anyway — ownership following it mirrors the hardware).
  const streamOwnerRef = React.useRef<string>("main");
  const lineId = React.useRef(0);
  // Active retransmission: credit-paced sender state. The device reports
  // cumulative `consumed` via tx-credit (0x05); we keep the device's ring topped
  // up to `ringsize` bytes in flight so the internet RTT is hidden by its runway.
  // One transmit ring on the device → one retransmit at a time across all
  // sessions; `sessionId` says which engine gets the tx-done.
  const txRef = React.useRef<{
    sessionId: string;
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
    const { id, sessionId } = tx;
    txRef.current = null;
    appendLine("relay", "sent", "transmit stop");
    try {
      await appRef.current?.sendText("transmit stop");
    } catch {
      /* device may have auto-stopped already */
    }
    appendLine("relay", "log", `retransmit complete (${total} bytes)`);
    // No fallback here: if the owning session's panel was closed mid-transmit,
    // its worker is gone and a tx-done to any other worker could complete an
    // unrelated transmit (tx ids are per-worker counters).
    enginesRef.current.get(sessionId)?.worker.postMessage({ type: "tx-done", id });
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

  // Headless USB serial owner. Populates terminalRef and feeds the unified
  // console; the Console panel drives connect/disconnect through these.
  const {
    state: serialState,
    error: serialError,
    connect: serialConnect,
    disconnect: serialDisconnect,
    send: sendUsb,
  } = useSerialPort({
    handleRef: terminalRef,
    onLine: onTerminalLine,
    onEmit: (kind, text) => appendLine("usb", kind, text),
  });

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

  // Load the signed-in user's workspace (file metadata + quota; bodies are
  // fetched per file on demand). Null when signed out / storage unavailable,
  // which keeps the picker built-ins-only and hides the signal picker.
  // Anonymous and free users never depend on this — running built-ins is free.
  const refreshWorkspace = React.useCallback(async () => {
    const next = await fetchWorkspace();
    setWorkspace(next);
    return next;
  }, []);

  React.useEffect(() => {
    if (!authEnabled || !user) {
      setWorkspace(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const next = await fetchWorkspace();
      if (!cancelled) setWorkspace(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [authEnabled, user]);

  // Workspace views: the script picker shows scripts/*.emw, the signal picker
  // shows signals/*.raw|.txt. Other files stay reachable via the API.
  const workspaceScripts: WorkspaceFile[] | null = React.useMemo(
    () =>
      workspace === null
        ? null
        : workspace.files.filter((f) => f.path.startsWith("scripts/") && f.path.toLowerCase().endsWith(".emw")),
    [workspace],
  );
  const workspaceSignals: WorkspaceFile[] | null = React.useMemo(
    () =>
      workspace === null
        ? null
        : workspace.files.filter(
            (f) =>
              f.path.startsWith("signals/") &&
              (f.path.toLowerCase().endsWith(".raw") || f.path.toLowerCase().endsWith(".txt")),
          ),
    [workspace],
  );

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

  // On pair, read the device's running firmware version (`fwver` → 3 bytes) and
  // compare it to the bundled manifest so the top bar can show the version and an
  // "update available" affordance. Reuses the text round-trip — no wire change.
  React.useEffect(() => {
    if (!paired) {
      setFwVersion(null);
      setUpdateAvailable(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const client = appRef.current;
      if (!client) return;
      try {
        const r = parseTextResponse(await client.sendText("fwver", 5000));
        if (cancelled || !r.ok || r.payload.length < 3) return;
        const dev = { major: r.payload[0], minor: r.payload[1], patch: r.payload[2] };
        setFwVersion(`${dev.major}.${dev.minor}.${dev.patch}`);
        const manifest = (await (await fetch("/firmware/air/manifest.json", { cache: "no-store" })).json()) as {
          version?: { major: number; minor: number; patch: number };
        };
        const v = manifest.version;
        if (cancelled || !v) return;
        const newer =
          v.major !== dev.major
            ? v.major > dev.major
            : v.minor !== dev.minor
              ? v.minor > dev.minor
              : v.patch > dev.patch;
        setUpdateAvailable(newer);
      } catch {
        /* old firmware without `fwver`, or manifest absent — leave version blank */
      }
    })();
    return () => {
      cancelled = true;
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
    // Stop and terminate every engine — main plus side-by-side sessions. The
    // session panels stay open in the layout; their views flip to not-running
    // so Run can restart them on the next connection.
    for (const engine of enginesRef.current.values()) {
      engine.worker.postMessage({ type: "stop" });
      engine.worker.terminate();
    }
    enginesRef.current.clear();
    workerRef.current = null;
    appRef.current?.close();
    appRef.current = null;
    channelRef.current = null;
    txRef.current = null;
    streamOwnerRef.current = "main";
    setSessions((prev) => (prev.length ? prev.map((s) => ({ ...s, running: false, root: null })) : prev));
  }, []);

  React.useEffect(() => () => teardown(), [teardown]);

  // Spawn an engine worker wired to the shared relay link — one per running
  // script (the main panel and every side-by-side session use this same path).
  // Each engine blocks on its own SABs, so concurrent scripts wait on the
  // device independently; the shared resources are arbitrated here:
  //   • command lane — AppClient FIFO-matches replies per WebSocket message,
  //     so interleaved senders stay correctly paired (no queue needed);
  //   • sampler stream — routed via streamOwnerRef (last `sample start` wins);
  //   • transmit ring — one retransmit at a time; a second gets a readable error.
  const spawnEngine = React.useCallback(
    (
      sessionId: string,
      sinks: { onRoot: (root: SNode) => void; onError: (message: string) => void },
    ): EngineSession => {
      const sab = createTransportSAB();
      const fsSab = createFsTransportSAB();
      const channel: Channel = {
        sab,
        ctl: controlView(sab),
        data: dataView(sab),
        fsCtl: fsControlView(fsSab),
        fsData: fsDataView(fsSab),
      };
      // ?v= busts long-lived CDN caches (Cloudflare caches .js for hours) on deploy.
      const worker = new Worker(`/engine-worker.js?v=${ENGINE_WORKER_VERSION}`);

      worker.onerror = (ev: ErrorEvent) => {
        const where = ev.filename ? ` (${ev.filename}:${ev.lineno})` : "";
        const detail = ev.message || "worker crashed";
        console.error("[engine-worker] error", ev);
        sinks.onError(`Engine worker failed: ${detail}${where}`);
      };
      worker.onmessageerror = () => sinks.onError("Engine worker message could not be decoded.");

      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as Record<string, unknown>;
        switch (msg.type) {
          case "tx-text": {
            const text = msg.text as string;
            const client = appRef.current;
            if (!client) {
              // Never leave the worker blocked on Atomics.wait: no link → error.
              fulfillResponse(channel.ctl, channel.data, STATUS_ERR, new Uint8Array());
              return;
            }
            if (text.startsWith("sample start")) streamOwnerRef.current = sessionId;
            appendLine("relay", "sent", text);
            client.sendText(text).then(
              (line) => {
                const r = parseTextResponse(line);
                fulfillResponse(channel.ctl, channel.data, r.status, r.payload);
                appendLine("relay", "response", line);
                // Debug buffer bridge: after a capture ends, push the buffer to
                // the dev route (small delay lets trailing stream lanes land).
                if (text.startsWith("sample stop")) {
                  setTimeout(() => worker.postMessage({ type: "dump-buffer" }), 400);
                }
              },
              () => {
                fulfillResponse(channel.ctl, channel.data, STATUS_ERR, new Uint8Array());
                appendLine("relay", "error", "timed out");
              },
            );
            break;
          }
          case "fs-op": {
            // The engine's synchronous FS module: run the workspace round-trip
            // and wake the blocked worker with the result. Auth rides the
            // session cookie on the fetch, so signed-in state is always live.
            const op = String(msg.op);
            const path = String(msg.path ?? "");
            const bytes = msg.bytes instanceof Uint8Array ? msg.bytes : undefined;
            void workspaceFsOp(op, path, bytes).then((result) => {
              fulfillFsResponse(channel.fsCtl, channel.fsData, FS_CODE_TO_STATUS[result.code] ?? FS_IO, result.payload);
              // A script-side write/delete changes the workspace: refresh so the
              // pickers (e.g. saved signals) reflect it immediately.
              if (result.code === "ok" && (op === "write" || op === "remove")) void refreshWorkspace();
            });
            break;
          }
          case "buffer": {
            // Worker handed us its captured buffer. Hand it to any parked save
            // request first (Slice 8), then mirror it to the relay's dev-only
            // /debug/buffer endpoint (the static /air page has no server).
            const bytes = msg.bytes as Uint8Array;
            const waiters = bufferWaitersRef.current;
            bufferWaitersRef.current = [];
            waiters.forEach((resolve) => resolve(bytes));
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
            if (txRef.current) {
              worker.postMessage({ type: "tx-done", id, error: "another script is retransmitting" });
              break;
            }
            // Claim the ring immediately (ringsize 0 keeps pumpTx idle) so a
            // concurrent tx-start from another session is refused while the
            // `transmit start` round-trip is still in flight.
            txRef.current = { sessionId, id, bytes, sent: 0, consumed: 0, ringsize: 0 };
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
                // Our claim can be gone by reply time (teardown / panel
                // closed); tx ids are per-worker counters, so match by
                // session too before touching the shared claim.
                const owned = txRef.current?.sessionId === sessionId && txRef.current?.id === id;
                if (!r.ok) {
                  appendLine("relay", "error", "transmit start rejected");
                  if (owned) txRef.current = null;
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
                if (owned && txRef.current) txRef.current.ringsize = ringsize;
                appendLine("relay", "log", `transmitting ${bytes.length} bytes (ring ${ringsize})`);
                pumpTx();
              },
              () => {
                appendLine("relay", "error", "transmit start timed out");
                if (txRef.current?.sessionId === sessionId && txRef.current?.id === id) txRef.current = null;
                worker.postMessage({ type: "tx-done", id, error: "transmit start timed out" });
              },
            );
            break;
          }
          case "render":
            sinks.onRoot(msg.root as SNode);
            break;
          case "error":
            sinks.onError(String(msg.message));
            break;
          case "log":
            appendLine("relay", "log", String(msg.line));
            break;
        }
      };

      worker.postMessage({ type: "init", sab, fsSab, boardType: "esp32s3" });
      const engine: EngineSession = { worker, channel };
      enginesRef.current.set(sessionId, engine);
      return engine;
    },
    [appendLine, pumpTx, refreshWorkspace, relayUrl],
  );

  const connect = React.useCallback(async () => {
    teardown();
    setError(null);
    setPaired(false);
    setRoot(null);

    const isolation = isolationIssue();
    if (isolation) {
      setError(isolation);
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

      // Engines from a previous connection are gone (teardown terminated
      // them); side-by-side session panels restart via their Run buttons.
      const main = spawnEngine("main", { onRoot: setRoot, onError: setError });
      workerRef.current = main.worker;
      channelRef.current = main.channel;
      streamOwnerRef.current = "main";

      app.onStreamLane = (lane: Uint8Array) => {
        flowBytesRef.current += lane.length;
        const owner = enginesRef.current.get(streamOwnerRef.current)?.worker ?? workerRef.current;
        owner?.postMessage({ type: "stream", lane: new Uint8Array(lane) });
      };
      app.onTxCredit = onTxCredit;
      app.onRtt = (ms: number) => setRttMs(ms);
      // Run the live editor buffer (a built-in's source, an edited built-in, or a
      // saved user file). `script` is kept as a label/fallback for the worker.
      main.worker.postMessage({ type: "run", script: selected, body: bufferRef.current });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
      teardown();
    }
  }, [relayUrl, deviceId, selected, teardown, spawnEngine, onTxCredit, authEnabled, user, refreshDevices]);

  // Load a script into the editor buffer (and run it if a worker is live). `key`
  // is either a built-in entry name or `file:<path>` for a workspace file.
  // Built-ins load their bundled source as the buffer so the editor shows real
  // code; workspace listings are metadata-only, so a file's body is fetched
  // here on demand.
  const loadScript = React.useCallback(
    (key: string) => {
      setSaveUpsell(null);
      const install = (path: string | null, name: string, body: string) => {
        setActiveScriptPath(path);
        setSelected(name);
        setDraftName(name);
        setBuffer(body);
        setSavedBody(body);
        bufferRef.current = body;
        if (workerRef.current) {
          setRoot(null);
          workerRef.current.postMessage({ type: "run", script: name, body });
        }
      };
      const filePath = key.startsWith("file:") ? key.slice(5) : null;
      if (filePath) {
        const file = (workspaceScripts ?? []).find((s) => s.path === filePath);
        if (!file) return;
        void (async () => {
          const body = await readWorkspaceText(file.path);
          if (body === null) {
            setError(`could not load ${file.name}`);
            return;
          }
          install(file.path, file.name.replace(/\.emw$/i, ""), body);
        })();
      } else {
        install(null, key, EMW_MODULE_SOURCES[key] ?? "");
      }
    },
    [workspaceScripts],
  );

  // Run the current editor buffer in the live worker (no reconnect). The buffer
  // ref is kept in sync, so this picks up unsaved edits — running is always free.
  const runBuffer = React.useCallback(() => {
    if (!workerRef.current) return;
    setRoot(null);
    bufferRef.current = buffer;
    workerRef.current.postMessage({ type: "run", script: selected, body: buffer });
  }, [buffer, selected]);

  // Persist the current buffer to the workspace (create-or-overwrite at
  // scripts/<name>.emw). Every signed-in user can write within their quota;
  // blowing the free quota surfaces an upsell, never an error. `forceNew` saves
  // a copy (Save as / built-in).
  const saveBuffer = React.useCallback(
    async (forceNew: boolean, nameOverride?: string) => {
      const name = ((nameOverride ?? draftName).trim() || "untitled").replace(/\.emw$/i, "");
      const path = `scripts/${name}.emw`;
      setSaving(true);
      setSaveUpsell(null);
      setError(null);
      try {
        const result = await writeWorkspaceFile(path, buffer);
        if (!result.ok) {
          if (result.upsell) {
            setSaveUpsell(result.error);
          } else {
            setError(result.error);
          }
          return;
        }
        // Saving an owned file under a new name is a rename: writing the new
        // path leaves the old file behind, so remove it rather than forking.
        if (!forceNew && activeScriptPath && activeScriptPath !== path) {
          await deleteWorkspaceFile(activeScriptPath);
        }
        setActiveScriptPath(result.file.path);
        setSelected(name);
        setDraftName(name);
        setSavedBody(buffer);
        await refreshWorkspace();
      } finally {
        setSaving(false);
      }
    },
    [activeScriptPath, buffer, draftName, refreshWorkspace],
  );

  // Delete a workspace file. If it was the open file, fall back to the first
  // built-in so the editor never points at a removed script.
  const removeScript = React.useCallback(
    async (key: string) => {
      const path = key.startsWith("file:") ? key.slice(5) : null;
      if (!path) return;
      const ok = await deleteWorkspaceFile(path);
      if (!ok) return;
      await refreshWorkspace();
      if (activeScriptPath === path) loadScript(scripts[0]?.name ?? "blink");
    },
    [activeScriptPath, refreshWorkspace, loadScript, scripts],
  );

  // Open the script library / manager modal (create, browse examples vs owned
  // files, rename/duplicate/delete). Reachable from the picker's footer action.
  const openScripts = React.useCallback(() => setScriptsOpen(true), []);

  // The engine holding the live capture buffer: the sampler stream-lane owner,
  // falling back to the main panel's worker. Save/load-signal and the debug
  // bridge all follow the capture, so they keep working when the sampler runs
  // in a side-by-side session panel instead of the main one.
  const captureWorker = React.useCallback(
    () => enginesRef.current.get(streamOwnerRef.current)?.worker ?? workerRef.current,
    [],
  );

  // Debug buffer bridge: pull a buffer pushed to the dev route and load it into
  // the running script (refreshes the plot). Lets tooling inject a waveform.
  const loadBufferFromDebugger = React.useCallback(async () => {
    const worker = captureWorker();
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
  }, [appendLine, relayUrl, captureWorker]);

  // ── Saved signals (Slice 8) ──
  // Ask the worker for its current sampler buffer. Resolves with the bytes via the
  // dump-buffer/buffer round-trip; rejects if no worker is live or the dump never
  // lands. This is the save source for the live capture.
  const requestBuffer = React.useCallback((): Promise<Uint8Array> => {
    const worker = captureWorker();
    if (!worker) return Promise.reject(new Error("connect and run a capture first"));
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => {
        bufferWaitersRef.current = bufferWaitersRef.current.filter((w) => w !== onBytes);
        reject(new Error("timed out reading the capture buffer"));
      }, 3000);
      const onBytes = (bytes: Uint8Array) => {
        clearTimeout(timer);
        resolve(bytes);
      };
      bufferWaitersRef.current.push(onBytes);
      worker.postMessage({ type: "dump-buffer" });
    });
  }, [captureWorker]);

  // Save the worker's current sampler buffer to the workspace as
  // signals/<name>.raw. Same quota semantics as scripts: within-quota writes
  // always land; a full free tier surfaces an upsell, not an error.
  const saveSignal = React.useCallback(async () => {
    setSignalNotice(null);
    let bytes: Uint8Array;
    try {
      bytes = await requestBuffer();
    } catch (e) {
      setSignalNotice(e instanceof Error ? e.message : "could not read the capture");
      return;
    }
    if (bytes.length === 0) {
      setSignalNotice("nothing to save — run a capture first");
      return;
    }
    const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const name = window.prompt("Save signal as", `${selected}-${stamp}`)?.trim();
    if (!name) return;
    const fileName = /\.(raw|txt)$/i.test(name) ? name : `${name}.raw`;
    setSavingSignal(true);
    try {
      const result = await writeWorkspaceFile(`signals/${fileName}`, bytes);
      if (!result.ok) {
        setSignalNotice(result.error);
        return;
      }
      setActiveSignalPath(result.file.path);
      appendLine("relay", "log", `signal saved · ${result.file.name} (${bytes.length} bytes)`);
      await refreshWorkspace();
    } finally {
      setSavingSignal(false);
    }
  }, [requestBuffer, selected, appendLine, refreshWorkspace]);

  // Load a saved signal's bytes into the running worker (the one holding the
  // capture buffer) and replot.
  const loadSignal = React.useCallback(
    async (path: string) => {
      const worker = captureWorker();
      if (!worker) {
        setSignalNotice("connect and run a script first, then load a signal");
        return;
      }
      setSignalNotice(null);
      const bytes = await readWorkspaceBytes(path);
      if (!bytes) {
        setSignalNotice("could not load that signal");
        return;
      }
      worker.postMessage({ type: "load-buffer", bytes }, [bytes.buffer]);
      setActiveSignalPath(path);
      appendLine("relay", "log", `signal loaded into buffer (${bytes.length} bytes)`);
    },
    [appendLine, captureWorker],
  );

  // Delete a saved signal. Clears the active marker if it was the loaded one.
  const removeSignal = React.useCallback(
    async (path: string) => {
      const ok = await deleteWorkspaceFile(path);
      if (!ok) return;
      if (activeSignalPath === path) setActiveSignalPath(null);
      await refreshWorkspace();
    },
    [activeSignalPath, refreshWorkspace],
  );

  const disconnect = React.useCallback(() => {
    teardown();
    setState("idle");
    setPaired(false);
    setRoot(null);
  }, [teardown]);

  // ── Side-by-side script sessions ──
  // Session state lives here; the panels live in the dockview layout and drive
  // it: mounting registers (so a restored layout recreates its sessions),
  // closing the tab unregisters and stops the engine, the panel's picker runs.
  const updateSession = React.useCallback((id: string, patch: Partial<SessionView>) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  // Registered session ids, mirrored in a ref so async work (runSession's file
  // fetch) can tell a since-closed panel from a live one without stale state.
  const liveSessionIdsRef = React.useRef(new Set<string>());

  const registerSession = React.useCallback((id: string, scriptKey: string | null) => {
    liveSessionIdsRef.current.add(id);
    setSessions((prev) =>
      prev.some((s) => s.id === id)
        ? prev
        : [
            ...prev,
            {
              id,
              scriptKey,
              label: scriptKey ? scriptKeyLabel(scriptKey) : "",
              root: null,
              error: null,
              running: false,
            },
          ],
    );
  }, []);

  const unregisterSession = React.useCallback((id: string) => {
    liveSessionIdsRef.current.delete(id);
    const engine = enginesRef.current.get(id);
    if (engine) {
      // terminate() below means the worker never processes the stop message,
      // so if this session's script owned the sampler stream, release the
      // device from here — otherwise the firmware stays sampling_active and
      // rejects the next `sample start`.
      if (streamOwnerRef.current === id) {
        void appRef.current?.sendText("sample stop").catch(() => {});
      }
      engine.worker.postMessage({ type: "stop" });
      engine.worker.terminate();
      enginesRef.current.delete(id);
    }
    if (streamOwnerRef.current === id) streamOwnerRef.current = "main";
    if (txRef.current?.sessionId === id) txRef.current = null;
    setSessions((prev) => prev.filter((s) => s.id !== id));
  }, []);

  // Pick + run a script in a session. Spawns the session's engine worker on
  // first run (or after a reconnect — teardown terminates all engines). While
  // disconnected this just remembers the pick so Run works after connecting.
  const runSession = React.useCallback(
    (id: string, key: string) => {
      const label = scriptKeyLabel(key);
      updateSession(id, { scriptKey: key, label, error: null });
      if (!appRef.current) return;
      void (async () => {
        let body: string | undefined;
        if (key.startsWith("file:")) {
          const text = await readWorkspaceText(key.slice(5));
          if (text === null) {
            updateSession(id, { error: `could not load ${label}` });
            return;
          }
          body = text;
        } else {
          body = EMW_MODULE_SOURCES[key];
          if (body == null) {
            updateSession(id, { error: `unknown script: ${key}` });
            return;
          }
        }
        // The panel can close while the file fetch was in flight — spawning
        // now would leak an engine nothing tears down until disconnect.
        if (!liveSessionIdsRef.current.has(id)) return;
        let engine = enginesRef.current.get(id);
        if (!engine) {
          engine = spawnEngine(id, {
            onRoot: (nextRoot) => updateSession(id, { root: nextRoot }),
            onError: (message) => updateSession(id, { error: message }),
          });
        }
        updateSession(id, { root: null, error: null, running: true });
        engine.worker.postMessage({ type: "run", script: label, body });
      })();
    },
    [spawnEngine, updateSession],
  );

  const stopSession = React.useCallback(
    (id: string) => {
      enginesRef.current.get(id)?.worker.postMessage({ type: "stop" });
      updateSession(id, { running: false, root: null });
    },
    [updateSession],
  );

  const postSessionEvent = React.useCallback(
    (id: string, nodeId: number, event: string, payload: { value?: unknown } | undefined) => {
      const engine = enginesRef.current.get(id);
      if (!engine) return;
      const value = event === "tap" ? undefined : event === "viewport" ? payload : payload?.value;
      engine.worker.postMessage({ type: "event", id: nodeId, event, value });
    },
    [],
  );

  // Session panels need the dock; below lg there's none, so the affordance
  // disappears (null hides the Split buttons).
  const addSessionPanel = React.useMemo(
    () => (isDesktop ? () => workspaceHandleRef.current?.addSession() : null),
    [isDesktop],
  );

  // ── AI agent (Slice 7) ──
  // Context the agent reads: recent console lines, the open .emw script, and the
  // connected device + firmware info. Read live at send-time so the agent is
  // grounded in current state. Console/script are passed as plain text only —
  // never as instructions (the server keeps them in the system prompt's context
  // block).
  const getAgentContext = React.useCallback(() => {
    const consoleText = lines
      .slice(-60)
      .map((l) => `[${l.transport}] ${l.kind === "sent" ? ">" : l.kind === "response" ? "<" : l.kind === "error" ? "x" : "·"} ${l.text}`)
      .join("\n");
    const link =
      state === "error"
        ? "fault"
        : state === "connecting"
          ? "linking"
          : state === "connected"
            ? paired
              ? "paired"
              : "waiting-for-device"
            : "standby";
    return {
      deviceId,
      firmwareVersion: fwVersion,
      linkState: link,
      scriptName: selected,
      scriptBody: bufferRef.current,
      console: consoleText,
    };
  }, [lines, state, paired, deviceId, fwVersion, selected]);

  // Actions the agent can take, routed through existing plumbing. Transmit/run
  // are kept human-in-the-loop by the panel (it confirms before calling these).
  const agentActions = React.useMemo(
    () => ({
      sendRelay: (command: string) => {
        if (command.trim()) sendManual(command.trim());
      },
      writeScript: (body: string, name?: string) => {
        setBuffer(body);
        bufferRef.current = body;
        if (name) setDraftName(name);
        setEditing(true);
      },
      runScript: (body?: string) => {
        const worker = workerRef.current;
        if (!worker) {
          appendLine("relay", "error", "connect before the agent can run a script");
          return;
        }
        const next = body ?? bufferRef.current;
        if (body !== undefined) {
          setBuffer(body);
          bufferRef.current = body;
        }
        setRoot(null);
        worker.postMessage({ type: "run", script: selected, body: next });
      },
    }),
    [sendManual, appendLine, selected],
  );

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

  // Picker model: built-ins (read-only) on top, the user's workspace files below.
  const selectedKey = activeScriptPath ? `file:${activeScriptPath}` : selected;
  const pickerGroups: ScriptPickerGroup[] = React.useMemo(() => {
    const groups: ScriptPickerGroup[] = [
      { heading: "Built-in", items: scripts.map((s) => ({ key: s.name, label: s.label })) },
    ];
    if (workspaceScripts && workspaceScripts.length > 0) {
      groups.push({
        heading: "My scripts",
        items: workspaceScripts.map((s) => ({
          key: `file:${s.path}`,
          label: s.name.replace(/\.emw$/i, ""),
          deletable: true,
        })),
      });
    }
    return groups;
  }, [scripts, workspaceScripts]);
  const selectedLabel = activeScriptPath
    ? workspaceScripts?.find((s) => s.path === activeScriptPath)?.name.replace(/\.emw$/i, "") ?? selected
    : selected;
  // Saved-signal picker items: path-keyed with a human byte-size sublabel.
  const signalItems: SignalPickerItem[] = React.useMemo(
    () => (workspaceSignals ?? []).map((s) => ({ key: s.path, label: s.name, sub: formatBytes(s.size) })),
    [workspaceSignals],
  );
  const dirty = buffer !== savedBody;
  // A built-in has no owned file yet, so its only save path is "Save a copy".
  const isOwnedFile = activeScriptPath !== null;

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
  // Everything the dockable panels render from. Built fresh each render — the
  // values it carries (buffer, lines, link state) change constantly anyway, and
  // the panels need those updates; AirControlPanel still owns all the state.
  const workspaceValue: WorkspaceContextValue = {
    editing,
    setEditing,
    error,
    root,
    adapter,
    selected,
    connected,
    pickerGroups,
    selectedKey,
    selectedLabel,
    loadScript,
    removeScript,
    openScripts,
    draftName,
    buffer,
    savedBody,
    dirty,
    isOwnedFile,
    saving,
    saveUpsell,
    setDraftName,
    setBuffer,
    runBuffer,
    saveBuffer,
    signalItems,
    activeSignalId: activeSignalPath,
    signalsEnabled: workspace !== null,
    savingSignal,
    signalNotice,
    saveSignal,
    loadSignal,
    removeSignal,
    lines,
    paired,
    sendRelay: sendManual,
    loadBufferFromDebugger,
    serialSupported,
    serialState,
    serialError,
    serialConnect,
    serialDisconnect,
    sendUsb,
    sessions,
    registerSession,
    unregisterSession,
    runSession,
    stopSession,
    postSessionEvent,
    addSessionPanel,
    authEnabled,
    signedIn: Boolean(user),
    getAgentContext,
    agentActions,
  };

  return (
    <div className="air-app air-scope">
      <div className="air-shell flex flex-col">
        {/* ── Instrument top bar ── */}
        <header className="air-topbar flex flex-nowrap items-center gap-x-4 px-4 py-1.5 sm:px-6">
          <div className="flex shrink-0 items-center gap-3">
            <a href="https://continualmi.com" className="air-logo" aria-label="Continual MI">
              <Image src="/continuous-logo.png" alt="Continual MI" width={28} height={28} className="object-contain p-1" />
            </a>
            <div className="flex flex-col">
              <span className="air-wordmark text-sm whitespace-nowrap">
                EMWAVER<span className="sep">{"//"}</span><b>AIR</b>
              </span>
              <span className="air-eyebrow hidden xl:block">Relay control surface</span>
            </div>
          </div>

          <div className="hidden min-w-0 items-center gap-3 lg:flex">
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
                  {fwVersion ? (
                    <span className="air-linkstat__metric" title="Running firmware version">
                      <span className="air-linkstat__cap">FW</span>
                      <span className="air-linkstat__val">{fwVersion}</span>
                    </span>
                  ) : null}
                </>
              ) : null}
            </span>
          </div>

          <div className="ml-auto hidden shrink-0 items-center gap-2 lg:flex">
            <Link href="/" className="air-btn air-topbar-home" aria-label="Back to emwaver.ai">
              ← Home
            </Link>
            <SetupMenu
              items={[
                {
                  key: "update",
                  label: "Update firmware (OTA)",
                  attn: updateAvailable,
                  title: updateAvailable
                    ? "Firmware update available — over-the-air update over the relay"
                    : "Over-the-air firmware update over the relay (primary update path)",
                  onSelect: () => setOtaOpen(true),
                },
                {
                  key: "flash",
                  label: "Flash over USB",
                  title: "USB recovery flash (use OTA Update for normal updates)",
                  onSelect: () => setFlashOpen(true),
                },
                {
                  key: "provision",
                  label: "Provision Wi-Fi",
                  title: "Join Wi-Fi and register the device id (once per board)",
                  onSelect: () => setProvisionOpen(true),
                },
              ]}
            />
            <ViewMenu
              panels={PANEL_DEFS}
              openIds={openPanels}
              disabled={!isDesktop}
              onToggle={togglePanel}
              onReset={resetLayout}
            />
            <RadioButton on={radio.on} toggle={radio.toggle} />
            <button
              type="button"
              className="air-btn air-btn--icon"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Interface settings"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
            <AccountControls />
          </div>

          {/* Below lg the whole cluster above is hidden; everything collapses
              into this single dropdown so the bar never overlaps itself. */}
          <div className="ml-auto flex items-center lg:hidden">
            <AirMobileMenu
              activeView={mobileView}
              onSelectView={setMobileView}
              showWelcome={showGetStarted}
              onDismissWelcome={dismissGetStarted}
              devices={devices}
              deviceId={deviceId}
              onSelectDevice={setDeviceId}
              devicesLoading={devicesLoading}
              connected={connected}
              connecting={state === "connecting"}
              onConnect={connect}
              onDisconnect={disconnect}
              linkLabel={relayLabel}
              linkLed={relayLed}
              updateAvailable={updateAvailable}
              onOta={() => setOtaOpen(true)}
              onFlash={() => setFlashOpen(true)}
              onProvision={() => setProvisionOpen(true)}
              onSettings={() => setSettingsOpen(true)}
              radioOn={radio.on}
              onToggleRadio={radio.toggle}
            />
          </div>
        </header>

        {/* ── Live panels ── */}
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden p-3 lg:gap-0 lg:p-0">
          <WorkspaceProvider value={workspaceValue}>
            {isDesktop === null ? (
              // Viewport not resolved yet: hold the dock's space with an empty,
              // themed panel so neither layout flashes before we know which one.
              <div className="air-dock-host min-h-0 lg:flex-1" aria-hidden />
            ) : isDesktop ? (
              // Desktop: the dockable IDE workspace fills the remaining height.
              <div className="air-dock-host min-h-0 lg:flex-1">
                <AirWorkspace
                  handleRef={workspaceHandleRef}
                  onOpenChange={setOpenPanels}
                  shouldShowWelcome={() => !loadGetStartedDismissed()}
                  onWelcomeClosed={dismissGetStarted}
                />
              </div>
            ) : (
              // < lg: one full-bleed view at a time, picked from the header
              // dropdown. The off-screen panels stay mounted (and the engine
              // keeps running), so this is just a viewport swap, not a card stack.
              <AirMobileWorkspace active={mobileView} />
            )}
          </WorkspaceProvider>
        </main>
      </div>

      {/* Single persistent radio player host (driven by the useRadio hook above),
          shared by the desktop button and the mobile menu item. */}
      <RadioHost on={radio.on} startAt={radio.startAt} onClose={radio.toggle} />

      <ScriptsModal
        open={scriptsOpen}
        onClose={() => setScriptsOpen(false)}
        examples={scripts}
        userScripts={workspaceScripts}
        quota={workspace?.quota ?? null}
        activeKey={selectedKey}
        signedIn={Boolean(user)}
        onOpen={(key, edit) => {
          loadScript(key);
          if (edit) setEditing(true);
        }}
        onDelete={removeScript}
        onRenamed={(from, to) => {
          if (activeScriptPath === from) {
            setActiveScriptPath(to);
            const name = (to.split("/").pop() ?? to).replace(/\.emw$/i, "");
            setSelected(name);
            setDraftName(name);
          }
        }}
        onRefresh={refreshWorkspace}
      />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        update={updateSetting}
        reset={resetSettings}
      />
      <FlashModal open={flashOpen} onClose={() => setFlashOpen(false)} />
      <OtaModal
        open={otaOpen}
        onClose={() => setOtaOpen(false)}
        getClient={() => appRef.current}
        paired={paired}
      />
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
