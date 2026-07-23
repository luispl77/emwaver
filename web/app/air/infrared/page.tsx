"use client";

/*
 * Infrared workspace.
 *
 * A remotes-and-buttons product on top of two upstreams (fronted by the Node IR
 * API on this origin):
 *   - IRDB, the crowd-sourced remote database (RemoteBrowser) — browse a brand →
 *     device type → remote → buttons, and pull codes into a remote.
 *   - IrpTransmogrifier, the render/decode sidecar — a button press renders its
 *     protocol code to microsecond pulses and transmits them out the IR LED
 *     (GPIO4), gated at the render's own carrier.
 *
 * A "remote" is a named set of buttons (IRDB codes and/or raw learned captures)
 * persisted as remotes/<name>.json in the Continual workspace. The Raw Capture
 * tab keeps the shared capture/replay engine for freeform IR work.
 */

import React from "react";

import { CapturePanel, type PinOption } from "@/components/emwaver/signal/CapturePanel";
import { RemoteBrowser } from "@/components/emwaver/infrared/RemoteBrowser.tsx";
import { RemoteView } from "@/components/emwaver/infrared/RemoteView.tsx";
import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import {
  listRemotes,
  readRemote,
  removeRemote,
  saveRemote,
  type Remote,
  type RemoteButton,
  type RemoteRef,
} from "@/lib/emwaver/infrared/remotes.ts";
import {
  fetchIrHealth,
  IR_DEFAULT_CARRIER_HZ,
  IR_DUTY_PCT,
  IR_RX_PIN,
  IR_TX_PIN,
  type IrHealth,
} from "@/lib/emwaver/infrared/transmit.ts";

const IR_PINS: PinOption[] = [
  { label: "GPIO2 · IR-RX", value: 2 },
  { label: "GPIO4 · IR-TX (default)", value: 4 },
  { label: "GPIO37 · IR-TX (shield)", value: 37 },
  { label: "GPIO1 · GDO0", value: 1 },
];

const EMPTY_REMOTE: Remote = { name: "New remote", buttons: [] };

type Tab = "remotes" | "raw";

export default function InfraredPage() {
  const air = useAir();

  const [tab, setTab] = React.useState<Tab>("remotes");
  const [health, setHealth] = React.useState<IrHealth | null>(null);

  const [remote, setRemote] = React.useState<Remote>(EMPTY_REMOTE);
  const [savedPath, setSavedPath] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<RemoteRef[] | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);

  React.useEffect(() => {
    void fetchIrHealth().then(setHealth);
  }, []);

  const refreshSaved = React.useCallback(async () => {
    setSaved(await listRemotes());
  }, []);

  React.useEffect(() => {
    void refreshSaved();
  }, [refreshSaved]);

  // ── Remote editing ──────────────────────────────────────────────────────
  const onRename = React.useCallback((name: string) => setRemote((r) => ({ ...r, name })), []);
  const onAddButton = React.useCallback(
    (button: RemoteButton) => setRemote((r) => ({ ...r, buttons: [...r.buttons, button] })),
    [],
  );
  const onRemoveButton = React.useCallback(
    (index: number) => setRemote((r) => ({ ...r, buttons: r.buttons.filter((_, i) => i !== index) })),
    [],
  );
  const onImport = React.useCallback((name: string, buttons: RemoteButton[]) => {
    setRemote({ name, buttons });
    setSavedPath(null);
    setNotice({ kind: "ok", text: `Imported ${buttons.length} buttons — review and save.` });
  }, []);

  const onNew = React.useCallback(() => {
    setRemote(EMPTY_REMOTE);
    setSavedPath(null);
    setNotice(null);
  }, []);

  const onLoad = React.useCallback(async (ref: RemoteRef) => {
    setNotice(null);
    const loaded = await readRemote(ref.path);
    if (!loaded) {
      setNotice({ kind: "err", text: `Couldn't open ${ref.name}.` });
      return;
    }
    setRemote(loaded);
    setSavedPath(ref.path);
  }, []);

  const onSave = React.useCallback(async () => {
    setNotice(null);
    setSaving(true);
    try {
      const res = await saveRemote(remote);
      if (!res.ok) {
        setNotice({ kind: "err", text: res.error });
        return;
      }
      setSavedPath(res.path);
      setNotice({ kind: "ok", text: `Saved “${remote.name}”.` });
      await refreshSaved();
    } finally {
      setSaving(false);
    }
  }, [remote, refreshSaved]);

  const onDelete = React.useCallback(async () => {
    if (!savedPath) return;
    setNotice(null);
    setSaving(true);
    try {
      const ok = await removeRemote(savedPath);
      if (!ok) {
        setNotice({ kind: "err", text: "Couldn't delete that remote." });
        return;
      }
      onNew();
      await refreshSaved();
    } finally {
      setSaving(false);
    }
  }, [savedPath, onNew, refreshSaved]);

  const linkState = air.status === "connected" ? (air.paired ? "paired" : "waiting") : air.status;

  return (
    <div className="air-workspace">
      <header className="air-workspace__head">
        <div>
          <h1 className="air-workspace__title">Infrared</h1>
          <p className="air-workspace__sub">
            Build remotes from the IRDB database, learn keys from real remotes, and transmit out the IR LED (GPIO
            {IR_TX_PIN}) at each protocol&rsquo;s own carrier.
          </p>
        </div>
        <div className="air-workspace__stats">
          <div className="air-stat">
            <span className="air-stat__label">IR service</span>
            <span className="air-stat__value">
              {health === null ? "…" : health.available ? `online · ${health.protocols ?? "?"} protocols` : "offline"}
            </span>
          </div>
          <div className="air-stat">
            <span className="air-stat__label">TX / RX</span>
            <span className="air-stat__value">
              GPIO{IR_TX_PIN} / GPIO{IR_RX_PIN}
            </span>
          </div>
          <div className="air-stat">
            <span className="air-stat__label">Link</span>
            <span className="air-stat__value">{linkState}</span>
          </div>
        </div>
      </header>

      <div className="air-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "remotes"}
          className={`air-tabs__btn ${tab === "remotes" ? "is-active" : ""}`}
          onClick={() => setTab("remotes")}
        >
          Remotes
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "raw"}
          className={`air-tabs__btn ${tab === "raw" ? "is-active" : ""}`}
          onClick={() => setTab("raw")}
        >
          Raw Capture · Replay
        </button>
      </div>

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}

      {tab === "remotes" && (
        <>
          {/* Active remote + saved-remotes list */}
          <div className="air-panel air-workspace__panel">
            <div className="air-panel__head">
              <span className="air-led air-led--cyan" />
              <span className="air-panel__title">Remote</span>
              <span className="air-panel__sub">{remote.buttons.length} buttons</span>
              <div className="air-ir-saved">
                <select
                  className="air-input"
                  value={savedPath ?? ""}
                  disabled={!saved || saved.length === 0}
                  onChange={(e) => {
                    const ref = saved?.find((r) => r.path === e.target.value);
                    if (ref) void onLoad(ref);
                  }}
                >
                  <option value="">
                    {saved === null
                      ? "Sign in to load remotes"
                      : saved.length === 0
                        ? "No saved remotes"
                        : "Load a remote…"}
                  </option>
                  {(saved ?? []).map((r) => (
                    <option key={r.path} value={r.path}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="air-btn air-btn--sm" onClick={onNew}>
                  New
                </button>
              </div>
            </div>
            <div className="air-panel__body">
              <RemoteView
                remote={remote}
                onRename={onRename}
                onAddButton={onAddButton}
                onRemoveButton={onRemoveButton}
                onSave={onSave}
                onDelete={onDelete}
                saving={saving}
                savedPath={savedPath}
              />
            </div>
          </div>

          {/* IRDB browser */}
          <div className="air-panel air-workspace__panel">
            <div className="air-panel__head">
              <span className="air-led air-led--blue" />
              <span className="air-panel__title">IRDB library</span>
              <span className="air-panel__sub">crowd-sourced remotes · jsDelivr CDN</span>
            </div>
            <div className="air-panel__body">
              <RemoteBrowser onAddCode={onAddButton} onImport={onImport} />
            </div>
          </div>
        </>
      )}

      {tab === "raw" && (
        <div className="air-panel air-workspace__panel">
          <div className="air-panel__head">
            <span className="air-led air-led--cyan" />
            <span className="air-panel__title">Raw Capture · Replay</span>
            <span className="air-panel__sub">IR · 38 kHz</span>
          </div>
          <div className="air-panel__body">
            <CapturePanel
              capturePin={IR_RX_PIN}
              replayPin={IR_TX_PIN}
              replayFreqHz={IR_DEFAULT_CARRIER_HZ}
              replayDutyPct={IR_DUTY_PCT}
              pinOptions={IR_PINS}
              tickUs={10}
              defaultName="ir-remote"
            />
          </div>
        </div>
      )}
    </div>
  );
}
