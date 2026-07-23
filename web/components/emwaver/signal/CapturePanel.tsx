"use client";

/*
 * CapturePanel — the shared capture/replay engine UI for both /air workspaces.
 *
 * It is the one place the raw-signal loop lives: a connection guard, a pin
 * selector, Start/Stop capture into the shared device buffer with a live
 * SignalPlot, Save-to-library (a packed .raw plus a signed-µs .txt), inline
 * Load-from-library, and credit-paced Replay with a configurable carrier.
 *
 * Both the Sub-GHz and Infrared pages render this; props preset the capture pin,
 * the replay pin, and the replay carrier (Sub-GHz replays baseband on GDO0, IR
 * replays a gated 38 kHz / 50 % carrier), so the panel itself stays generic.
 */

import React from "react";

import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { SignalPlot } from "@/components/emwaver/signal/SignalPlot";
import { bytesToSignedTimings, parseTimings, timingsToBytes } from "@/lib/emwaver/signal/timings.ts";
import {
  fetchWorkspace,
  readWorkspaceBytes,
  readWorkspaceText,
  writeWorkspaceFile,
  type WorkspaceFile,
} from "@/lib/emwaver/clientFiles.ts";

export interface PinOption {
  label: string;
  value: number;
}

export interface CapturePanelProps {
  /** GPIO the device samples on (Sub-GHz: GDO0; IR: the IR receiver pin). */
  capturePin: number;
  /** GPIO the device transmits on for replay. */
  replayPin: number;
  /** Replay carrier in Hz (IR ≈ 38000; Sub-GHz baseband leaves this undefined). */
  replayFreqHz?: number;
  /** Replay PWM duty percent (IR ≈ 50). */
  replayDutyPct?: number;
  /** Sample tick (µs) used for .txt timing encode/decode + replay quantization. */
  tickUs?: number;
  /** Pins offered in the capture/replay pin selectors. */
  pinOptions?: PinOption[];
  /** Workspace directory saves land in (default "signals"). */
  libraryDir?: string;
  /** Default file name stem for new saves. */
  defaultName?: string;
  /** Cap on captured bytes (0 = unbounded). */
  maxCaptureBytes?: number;
}

const DEFAULT_PINS: PinOption[] = [
  { label: "GPIO1 · GDO0", value: 1 },
  { label: "GPIO2", value: 2 },
  { label: "GPIO3", value: 3 },
  { label: "GPIO4", value: 4 },
  { label: "GPIO5", value: 5 },
  { label: "GPIO6", value: 6 },
  { label: "GPIO7", value: 7 },
];

/** Decode a stored signal file into a packed sample buffer. */
async function loadSignalBytes(file: WorkspaceFile, tickUs: number): Promise<Uint8Array | null> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".txt")) {
    const text = await readWorkspaceText(file.path);
    if (text === null) return null;
    return timingsToBytes(parseTimings(text), tickUs, 1 << 20);
  }
  // .raw (and anything else) → raw packed bytes.
  return readWorkspaceBytes(file.path);
}

export function CapturePanel({
  capturePin,
  replayPin,
  replayFreqHz,
  replayDutyPct,
  tickUs = 100,
  pinOptions = DEFAULT_PINS,
  libraryDir = "signals",
  defaultName = "capture",
  maxCaptureBytes = 0,
}: CapturePanelProps) {
  const air = useAir();
  const connected = air.status === "connected";

  const [capPin, setCapPin] = React.useState(capturePin);
  const [txPin, setTxPin] = React.useState(replayPin);
  const [freqHz, setFreqHz] = React.useState<string>(replayFreqHz ? String(replayFreqHz) : "");
  const [dutyPct, setDutyPct] = React.useState<string>(replayDutyPct ? String(replayDutyPct) : "");
  const [tick, setTick] = React.useState<string>(String(tickUs));

  const [saveName, setSaveName] = React.useState(defaultName);
  const [files, setFiles] = React.useState<WorkspaceFile[] | null>(null);
  const [selectedPath, setSelectedPath] = React.useState("");
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = React.useState<null | "save" | "load">(null);

  const buffer = air.captureBuffer;
  const hasBuffer = buffer.length > 0;

  const refreshLibrary = React.useCallback(async () => {
    const ws = await fetchWorkspace();
    if (!ws) {
      setFiles(null);
      return;
    }
    const prefix = libraryDir ? `${libraryDir}/` : "";
    const sigs = ws.files.filter((f) => {
      const l = f.name.toLowerCase();
      return f.path.startsWith(prefix) && (l.endsWith(".raw") || l.endsWith(".txt"));
    });
    setFiles(sigs);
  }, [libraryDir]);

  React.useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  const tickNum = React.useMemo(() => {
    const n = parseInt(tick, 10);
    return Number.isFinite(n) && n > 0 ? n : tickUs;
  }, [tick, tickUs]);

  // ── Capture ────────────────────────────────────────────────────────────────
  const onToggleCapture = React.useCallback(async () => {
    setNotice(null);
    try {
      if (air.capturing) {
        await air.stopCapture();
      } else {
        await air.startCapture(capPin, maxCaptureBytes ? { maxBytes: maxCaptureBytes } : undefined);
      }
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    }
  }, [air, capPin, maxCaptureBytes]);

  // ── Replay ───────────────────────────────────────────────────────────────
  const onReplay = React.useCallback(async () => {
    setNotice(null);
    if (!hasBuffer) {
      setNotice({ kind: "err", text: "Nothing to replay — capture or load a signal first." });
      return;
    }
    const f = parseInt(freqHz, 10);
    const d = parseInt(dutyPct, 10);
    try {
      await air.replay(buffer, {
        pin: txPin,
        freqHz: Number.isFinite(f) && f > 0 ? f : undefined,
        dutyPct: Number.isFinite(d) && d > 0 ? d : undefined,
      });
      setNotice({ kind: "ok", text: "Transmit complete." });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    }
  }, [air, buffer, hasBuffer, freqHz, dutyPct, txPin]);

  // ── Save to library (.raw packed + .txt signed-µs) ──────────────────────────
  const onSave = React.useCallback(async () => {
    setNotice(null);
    if (!hasBuffer) {
      setNotice({ kind: "err", text: "Capture something before saving." });
      return;
    }
    const stem = saveName.trim().replace(/[^a-zA-Z0-9._-]+/g, "_") || "capture";
    const base = libraryDir ? `${libraryDir}/${stem}` : stem;
    setBusy("save");
    try {
      const raw = await writeWorkspaceFile(`${base}.raw`, buffer);
      if (!raw.ok) {
        setNotice({ kind: "err", text: raw.error });
        return;
      }
      const timings = bytesToSignedTimings(buffer, tickNum);
      const txt = await writeWorkspaceFile(`${base}.txt`, timings);
      if (!txt.ok) {
        setNotice({ kind: "err", text: txt.error });
        return;
      }
      setNotice({ kind: "ok", text: `Saved ${stem}.raw + ${stem}.txt` });
      await refreshLibrary();
    } finally {
      setBusy(null);
    }
  }, [buffer, hasBuffer, saveName, libraryDir, tickNum, refreshLibrary]);

  // ── Load from library into the shared buffer ────────────────────────────────
  const onLoad = React.useCallback(async () => {
    setNotice(null);
    if (!selectedPath || !files) return;
    const file = files.find((f) => f.path === selectedPath);
    if (!file) return;
    setBusy("load");
    try {
      const bytes = await loadSignalBytes(file, tickNum);
      if (!bytes) {
        setNotice({ kind: "err", text: "Could not read that signal." });
        return;
      }
      air.loadSignal(file.path, bytes);
      setNotice({ kind: "ok", text: `Loaded ${file.name} (${bytes.length} bytes)` });
    } finally {
      setBusy(null);
    }
  }, [air, selectedPath, files, tickNum]);

  return (
    <div className="air-capture">
      {/* Connection guard */}
      {!connected && (
        <div className="air-callout air-capture__guard">
          <span className={`air-led ${air.status === "connecting" ? "air-led--wait" : "air-led--err"}`} />
          <span>
            {air.status === "connecting"
              ? "Linking to the device…"
              : "Not connected. Pick a device and Connect in the top bar (or the Device tab) to capture and replay."}
          </span>
        </div>
      )}

      {/* Live plot */}
      <div className="air-capture__plot">
        <SignalPlot buffer={buffer} height={240} />
      </div>

      {/* Capture controls */}
      <div className="air-capture__section">
        <div className="air-capture__row">
          <label className="air-field-label">
            Capture pin
            <select
              className="air-input"
              value={capPin}
              disabled={air.capturing}
              onChange={(e) => setCapPin(parseInt(e.target.value, 10))}
            >
              {pinOptions.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`air-btn ${air.capturing ? "air-btn--danger" : "air-btn--primary"}`}
            disabled={!connected}
            onClick={onToggleCapture}
          >
            {air.capturing ? "Stop capture" : "Start capture"}
          </button>
          <button
            type="button"
            className="air-btn"
            disabled={!hasBuffer || air.capturing}
            onClick={() => air.clearCapture()}
          >
            Clear
          </button>
          {air.capturing && <span className="air-status"><span className="air-led air-led--on" /> capturing…</span>}
        </div>
      </div>

      {/* Save / Load */}
      <div className="air-capture__section">
        <div className="air-capture__row">
          <label className="air-field-label air-capture__grow">
            Save as
            <input
              className="air-input"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="my-signal"
            />
          </label>
          <button type="button" className="air-btn" disabled={!hasBuffer || busy === "save"} onClick={onSave}>
            {busy === "save" ? "Saving…" : "Save to library"}
          </button>
        </div>
        <div className="air-capture__row">
          <label className="air-field-label air-capture__grow">
            Load signal
            <select
              className="air-input"
              value={selectedPath}
              disabled={!files || files.length === 0}
              onChange={(e) => setSelectedPath(e.target.value)}
            >
              <option value="">
                {files === null
                  ? "Sign in to load saved signals"
                  : files.length === 0
                    ? "No saved signals yet"
                    : "Select a signal…"}
              </option>
              {(files ?? []).map((f) => (
                <option key={f.path} value={f.path}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="air-btn" disabled={!selectedPath || busy === "load"} onClick={onLoad}>
            {busy === "load" ? "Loading…" : "Load into workspace"}
          </button>
        </div>
      </div>

      {/* Replay controls */}
      <div className="air-capture__section">
        <div className="air-capture__row">
          <label className="air-field-label">
            Replay pin
            <select className="air-input" value={txPin} onChange={(e) => setTxPin(parseInt(e.target.value, 10))}>
              {pinOptions.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="air-field-label">
            Carrier (Hz)
            <input
              className="air-input air-capture__num"
              value={freqHz}
              onChange={(e) => setFreqHz(e.target.value)}
              placeholder="baseband"
              inputMode="numeric"
            />
          </label>
          <label className="air-field-label">
            Duty (%)
            <input
              className="air-input air-capture__num"
              value={dutyPct}
              onChange={(e) => setDutyPct(e.target.value)}
              placeholder="50"
              inputMode="numeric"
            />
          </label>
          <label className="air-field-label">
            Tick (µs)
            <input
              className="air-input air-capture__num"
              value={tick}
              onChange={(e) => setTick(e.target.value)}
              inputMode="numeric"
            />
          </label>
          <button
            type="button"
            className="air-btn air-btn--primary"
            disabled={!connected || !hasBuffer || air.transmitting}
            onClick={onReplay}
          >
            {air.transmitting ? "Transmitting…" : "Replay"}
          </button>
        </div>
      </div>

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
