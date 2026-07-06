"use client";

import React from "react";

import type { ConsoleLine } from "@/components/emwaver/DeviceConsole";
import type { ScriptPickerGroup } from "@/components/emwaver/air/ScriptPicker";
import type { SignalPickerItem } from "@/components/emwaver/air/SignalPicker";
import type { AgentActions, AgentContextProvider } from "@/components/emwaver/air/AgentPanel";

/** Live engine/serial state shared across the workspace panels. */
export type ConnState = "idle" | "connecting" | "connected" | "error";
export type SerialState = "idle" | "connecting" | "connected" | "error";

/**
 * A UI node as serialized by the engine worker: functions stripped, with a stable
 * id and the list of events it handles so the renderer can dispatch back.
 */
export interface SNode {
  type: string;
  props: Record<string, unknown>;
  children?: SNode[];
  __id: number;
  __events: string[];
}

/**
 * A side-by-side script session: an additional engine worker with its own dock
 * panel, running concurrently with the main Script panel against the same
 * device link. Session panels register/unregister themselves on mount, so a
 * restored dockview layout recreates its sessions (script selection persists
 * via the panel's dockview params; the engine restarts on Run).
 */
export interface SessionView {
  id: string;
  /** Picker key of the chosen script (built-in name or `file:<path>`); null until picked. */
  scriptKey: string | null;
  /** Display name derived from the key, e.g. "sampler". */
  label: string;
  root: SNode | null;
  error: string | null;
  running: boolean;
}

/**
 * Everything the dockable panels need to render. AirControlPanel still owns all of
 * this state (and the relay/serial/engine plumbing); the workspace just threads it
 * to the panels via context so they render identically in the dockview workspace
 * (desktop) and the stacked fallback (mobile) without prop-drilling through
 * dockview's panel params.
 */
export interface WorkspaceContextValue {
  // ── Script runtime / editor ──
  editing: boolean;
  setEditing: React.Dispatch<React.SetStateAction<boolean>>;
  error: string | null;
  root: SNode | null;
  adapter: unknown;
  selected: string;
  connected: boolean;
  pickerGroups: ScriptPickerGroup[];
  selectedKey: string;
  selectedLabel: string;
  loadScript: (key: string) => void;
  removeScript: (key: string) => void;
  /** Open the script library / manager modal (create, browse, rename, delete). */
  openScripts: () => void;
  // editor buffer
  draftName: string;
  buffer: string;
  savedBody: string;
  dirty: boolean;
  isOwnedFile: boolean;
  saving: boolean;
  saveUpsell: string | null;
  setDraftName: React.Dispatch<React.SetStateAction<string>>;
  setBuffer: React.Dispatch<React.SetStateAction<string>>;
  runBuffer: () => void;
  /** Persist the buffer. `nameOverride` names a new file (Save as / Save a copy)
   *  without round-tripping through async `draftName` state. */
  saveBuffer: (forceNew: boolean, nameOverride?: string) => Promise<void>;
  // ── Saved signals (captured waveforms) ──
  // signalsEnabled is false when signed out / storage unavailable, hiding the
  // picker. Signals are workspace files under signals/ — item keys and
  // activeSignalId carry workspace paths ("signals/gate.raw"). saveSignal dumps
  // the worker's live capture buffer; loadSignal pushes a saved waveform back
  // into the worker; signalNotice carries a transient save-result message
  // (upsell or error).
  signalItems: SignalPickerItem[];
  activeSignalId: string | null;
  signalsEnabled: boolean;
  savingSignal: boolean;
  signalNotice: string | null;
  saveSignal: () => void;
  loadSignal: (id: string) => void;
  removeSignal: (id: string) => void;

  // ── Console (unified serial + relay) ──
  // One stream, two pipes. Relay traffic rides the wss link; USB serial is owned
  // headlessly by AirControlPanel via useSerialPort and flows into the same
  // `lines` tagged `transport: "usb"`. The Console panel filters by source and
  // routes the send box to the chosen pipe.
  lines: ConsoleLine[];
  paired: boolean;
  // Relay (text protocol over the wss link).
  sendRelay: (text: string) => void;
  loadBufferFromDebugger: () => void;
  // USB serial (Web Serial). `serialSupported` is false where the browser has no
  // Web Serial API (every mobile browser, plus Safari) — the Console panel hides
  // its USB controls there since there's nothing to connect to.
  serialSupported: boolean;
  serialState: SerialState;
  serialError: string | null;
  serialConnect: () => void;
  serialDisconnect: () => void;
  sendUsb: (text: string) => void;

  // ── Concurrent script sessions (side-by-side panels) ──
  // Each session runs its own engine worker against the shared device link.
  // The command lane multiplexes fine (FIFO request/response); the sampler
  // stream lane and the retransmit ring are single-owner, arbitrated by
  // AirControlPanel (last `sample start` owns the stream; a second concurrent
  // retransmit is refused with a readable error).
  sessions: SessionView[];
  /** Idempotent: called by a session panel on mount (fresh or layout-restored). */
  registerSession: (id: string, scriptKey: string | null) => void;
  /** Called on panel unmount: stops the session's engine and drops its state. */
  unregisterSession: (id: string) => void;
  /** Pick + run a script in a session (spawns its worker on first run). */
  runSession: (id: string, key: string) => void;
  stopSession: (id: string) => void;
  /** Dispatch a rendered-UI event back into a session's engine. */
  postSessionEvent: (id: string, nodeId: number, event: string, payload: { value?: unknown } | undefined) => void;
  /** Open a new side-by-side script panel; null where the dock isn't available (mobile). */
  addSessionPanel: (() => void) | null;

  // ── AI agent ──
  authEnabled: boolean;
  signedIn: boolean;
  getAgentContext: AgentContextProvider;
  agentActions: AgentActions;
}

const WorkspaceContext = React.createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({
  value,
  children,
}: {
  value: WorkspaceContextValue;
  children: React.ReactNode;
}) {
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = React.useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used within a WorkspaceProvider");
  return ctx;
}

// ── Status-LED helpers (shared by panel toolbars and the dockview LED tabs) ──

export function serialLedClass(s: SerialState): string {
  return s === "error"
    ? "air-led--err"
    : s === "connected"
      ? "air-led--cyan"
      : s === "connecting"
        ? "air-led--wait"
        : "";
}

export function relayLedClass(connected: boolean): string {
  return connected ? "air-led--on" : "";
}
