"use client";

/*
 * Device panel.
 *
 * Pairing/connection status, plus the maintenance flows reused verbatim from the
 * old shell: USB flash, relay OTA, Wi-Fi provisioning, and interface settings.
 * A minimal raw console sends text CLI commands over the shared relay link via
 * useAir().sendText.
 *
 * OTA needs the raw AppClient (binary sendOtaData / onOtaProgress) which the
 * shared device hook doesn't expose, so this page owns a dedicated relay client
 * that connects only while the OTA modal is open — keeping useAirDevice untouched.
 */

import React from "react";

import { AppClient } from "@/runtime/src/app-client.ts";
import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { DevicePicker } from "@/components/emwaver/air/DevicePicker";
import { SetupMenu, type SetupItem } from "@/components/emwaver/air/SetupMenu";
import { FlashModal } from "@/components/emwaver/air/FlashModal";
import { OtaModal } from "@/components/emwaver/air/OtaModal";
import { ProvisionModal } from "@/components/emwaver/air/ProvisionModal";
import { SettingsModal } from "@/components/emwaver/air/SettingsModal";
import { useAirSettings } from "@/components/emwaver/air/useAirSettings";
import { useSerialPort, type SerialTerminalHandle } from "@/components/emwaver/air/useSerialPort";

interface ConsoleLine {
  kind: "in" | "out" | "err" | "usb";
  text: string;
}

export default function DevicePage() {
  const air = useAir();
  const { settings, update, reset } = useAirSettings();

  const [flashOpen, setFlashOpen] = React.useState(false);
  const [otaOpen, setOtaOpen] = React.useState(false);
  const [provisionOpen, setProvisionOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  const [lines, setLines] = React.useState<ConsoleLine[]>([]);
  const [cmd, setCmd] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const logRef = React.useRef<HTMLDivElement | null>(null);

  const append = React.useCallback((kind: ConsoleLine["kind"], text: string) => {
    setLines((prev) => [...prev.slice(-300), { kind, text }]);
  }, []);

  React.useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [lines]);

  // ── USB serial (for provisioning + a USB console) ───────────────────────────
  const terminalRef = React.useRef<SerialTerminalHandle | null>(null);
  const idCaptureRef = React.useRef<string | null>(null);
  const onTerminalLine = React.useCallback((line: string) => {
    const m = line.match(/^OK\s+air-[0-9a-f]{6}$/i);
    if (m) idCaptureRef.current = m[0].slice(3);
  }, []);
  const {
    state: serialState,
    connect: serialConnect,
    disconnect: serialDisconnect,
  } = useSerialPort({
    handleRef: terminalRef,
    onLine: onTerminalLine,
    onEmit: (kind, text) => append(kind === "error" ? "err" : "usb", text),
  });

  // ── Dedicated OTA relay client (connected only while the OTA modal is open) ──
  const otaClientRef = React.useRef<AppClient | null>(null);
  React.useEffect(() => {
    if (!otaOpen) {
      otaClientRef.current?.close();
      otaClientRef.current = null;
      return;
    }
    const id = air.deviceId.trim();
    if (!id) return;
    const client = new AppClient({ url: air.relayUrl, id });
    otaClientRef.current = client;
    client.connect().catch(() => {
      /* OtaModal surfaces "connect first" when getClient() stays unpaired */
    });
    return () => {
      client.close();
      if (otaClientRef.current === client) otaClientRef.current = null;
    };
  }, [otaOpen, air.deviceId, air.relayUrl]);

  const onSend = React.useCallback(async () => {
    const line = cmd.trim();
    if (!line) return;
    setCmd("");
    append("out", `» ${line}`);
    if (air.status !== "connected") {
      append("err", "Not connected — Connect a device in the top bar first.");
      return;
    }
    setSending(true);
    try {
      const reply = await air.sendText(line);
      append("in", reply);
    } catch (e) {
      append("err", e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }, [cmd, air, append]);

  const setupItems: SetupItem[] = [
    { key: "ota", label: "Update firmware (OTA)", onSelect: () => setOtaOpen(true) },
    { key: "flash", label: "Flash over USB", onSelect: () => setFlashOpen(true) },
    { key: "provision", label: "Wi-Fi provisioning", onSelect: () => setProvisionOpen(true) },
    { key: "settings", label: "Interface settings", onSelect: () => setSettingsOpen(true) },
  ];

  const linkText =
    air.status === "connected"
      ? air.paired
        ? "Paired — device online"
        : "Connected — waiting for the device to dial in"
      : air.status === "connecting"
        ? "Linking…"
        : air.status === "error"
          ? air.error || "Link fault"
          : "Offline";

  return (
    <div className="air-workspace">
      <header className="air-workspace__head">
        <div>
          <h1 className="air-workspace__title">Device</h1>
          <p className="air-workspace__sub">Pair over the relay, flash or update firmware, and provision Wi-Fi.</p>
        </div>
        <div className="air-workspace__stats">
          <SetupMenu items={setupItems} />
        </div>
      </header>

      {/* Connection */}
      <div className="air-panel air-workspace__panel">
        <div className="air-panel__head">
          <span
            className={`air-led ${
              air.status === "connected" ? (air.paired ? "air-led--on" : "air-led--wait") : air.status === "error" ? "air-led--err" : ""
            }`}
          />
          <span className="air-panel__title">Connection</span>
          <span className="air-panel__sub">{air.relayUrl}</span>
        </div>
        <div className="air-panel__body">
          <div className="air-capture__row">
            <DevicePicker devices={null} deviceId={air.deviceId} onSelect={air.setDeviceId} disabled={air.status === "connecting"} />
            {air.status === "connected" ? (
              <button type="button" className="air-btn air-btn--danger" onClick={() => air.disconnect()}>
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                className="air-btn air-btn--primary"
                disabled={air.status === "connecting" || !air.deviceId.trim()}
                onClick={() => void air.connect().catch(() => {})}
              >
                {air.status === "connecting" ? "Linking…" : "Connect"}
              </button>
            )}
          </div>
          <p className="air-status air-device__linktext">{linkText}</p>
        </div>
      </div>

      {/* Raw console */}
      <div className="air-panel air-workspace__panel">
        <div className="air-panel__head">
          <span className="air-panel__title">Console</span>
          <span className="air-panel__sub">
            USB: {serialState}
            {serialState === "connected" ? "" : ""}
          </span>
          <div className="air-nav__spacer" />
          {serialState === "connected" ? (
            <button type="button" className="air-btn air-btn--sm" onClick={() => void serialDisconnect()}>
              Release USB
            </button>
          ) : (
            <button type="button" className="air-btn air-btn--sm" onClick={() => void serialConnect()}>
              Connect USB
            </button>
          )}
          <button type="button" className="air-btn air-btn--sm" onClick={() => setLines([])}>
            Clear
          </button>
        </div>
        <div className="air-panel__body air-panel__body--tight">
          <div ref={logRef} className="air-scroll air-device__console">
            {lines.length === 0 ? (
              <div className="air-device__console-empty">
                Send a text command over the relay (e.g. <code>id</code>, <code>fwver</code>) or connect USB.
              </div>
            ) : (
              lines.map((l, i) => (
                <div key={i} className={`air-device__line air-device__line--${l.kind}`}>
                  {l.text}
                </div>
              ))
            )}
          </div>
          <form
            className="air-device__cmd"
            onSubmit={(e) => {
              e.preventDefault();
              void onSend();
            }}
          >
            <input
              className="air-input air-capture__grow"
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              placeholder="type a command and press Enter…"
              spellCheck={false}
            />
            <button type="submit" className="air-btn air-btn--primary" disabled={sending || !cmd.trim()}>
              Send
            </button>
          </form>
        </div>
      </div>

      {/* Maintenance modals */}
      <FlashModal open={flashOpen} onClose={() => setFlashOpen(false)} />
      <OtaModal
        open={otaOpen}
        onClose={() => setOtaOpen(false)}
        getClient={() => otaClientRef.current}
        paired={air.paired}
      />
      <ProvisionModal
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        getTerminal={() => terminalRef.current}
        idCaptureRef={idCaptureRef}
        defaultRelayUrl={air.relayUrl}
        onProvisioned={(id) => air.setDeviceId(id)}
      />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} update={update} reset={reset} />
    </div>
  );
}
