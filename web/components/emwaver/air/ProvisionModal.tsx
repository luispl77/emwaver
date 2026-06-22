"use client";

import React from "react";

import { AirModal } from "@/components/emwaver/air/AirModal";
import type { SerialTerminalHandle } from "@/components/emwaver/air/useSerialPort";

type ProvState = "idle" | "working" | "done" | "error";

/**
 * Wi-Fi + relay provisioning over the serial terminal, isolated in a modal.
 * The terminal itself lives on the main panel (so its logs stay visible), so
 * this modal reaches it through `getTerminal()` and reads the captured device
 * id from the shared `idCaptureRef` that the panel fills from terminal lines.
 */
export function ProvisionModal({
  open,
  onClose,
  getTerminal,
  idCaptureRef,
  defaultRelayUrl,
  onProvisioned,
}: {
  open: boolean;
  onClose: () => void;
  getTerminal: () => SerialTerminalHandle | null;
  idCaptureRef: React.MutableRefObject<string | null>;
  defaultRelayUrl: string;
  onProvisioned?: (deviceId: string) => void;
}) {
  const [ssid, setSsid] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [relayUrl, setRelayUrl] = React.useState(defaultRelayUrl);
  const [deviceId, setDeviceId] = React.useState<string | null>(null);
  const [provState, setProvState] = React.useState<ProvState>("idle");
  const [provError, setProvError] = React.useState<string | null>(null);

  // The parent resolves the real relay URL (e.g. wss://emwaver.ai in prod) in a
  // post-mount effect, so its first render still carries the loopback default.
  // Re-seed the field whenever that resolved value changes so the prompt shows
  // the URL the device should actually dial, not ws://127.0.0.1:3922.
  React.useEffect(() => {
    setRelayUrl(defaultRelayUrl);
  }, [defaultRelayUrl]);

  const provision = React.useCallback(async () => {
    const handle = getTerminal();
    if (!handle || !handle.isConnected()) {
      setProvError("Connect the serial terminal first (right rail).");
      setProvState("error");
      return;
    }
    setProvState("working");
    setProvError(null);
    setDeviceId(null);
    idCaptureRef.current = null;
    try {
      await handle.send("id");
      await new Promise((r) => setTimeout(r, 300));
      const id = idCaptureRef.current;
      if (!id) {
        setProvError("Could not read device id — check the serial output.");
        setProvState("error");
        return;
      }
      setDeviceId(id);

      const relay = relayUrl.trim();
      const cmd = relay
        ? `wifi provision --ssid=${ssid} --password=${password} --relay=${relay}`
        : `wifi provision --ssid=${ssid} --password=${password}`;
      await handle.send(cmd);
      await new Promise((r) => setTimeout(r, 500));

      await handle.send("reset");
      setProvState("done");
      onProvisioned?.(id);
    } catch (e) {
      setProvError(e instanceof Error ? e.message : String(e));
      setProvState("error");
    }
  }, [ssid, password, relayUrl, getTerminal, idCaptureRef, onProvisioned]);

  return (
    <AirModal open={open} onClose={onClose} title="Provision Wi-Fi & relay" step="02">
      <p className="text-[13px] leading-6 text-[color:var(--air-dim)]">
        With the serial terminal connected, enter your Wi-Fi credentials and relay URL, then
        provision. The commands run as text over the same USB cable — watch the full exchange in the
        serial terminal on the main panel.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="air-field-label">
          Wi-Fi SSID
          <input value={ssid} onChange={(e) => setSsid(e.target.value)} className="air-input" />
        </label>
        <label className="air-field-label">
          Wi-Fi password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="air-input"
          />
        </label>
        <label className="air-field-label sm:col-span-2">
          Relay URL
          <input value={relayUrl} onChange={(e) => setRelayUrl(e.target.value)} className="air-input" />
          <span className="text-[10px] font-normal normal-case tracking-normal text-[color:var(--air-faint)]">
            Use your computer&apos;s LAN IP, not 127.0.0.1, so the device can reach the relay — e.g.
            ws://192.168.1.42:3922.
          </span>
        </label>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={provision}
          disabled={provState === "working" || !ssid}
          className="air-btn air-btn--primary"
        >
          {provState === "working" ? "Provisioning…" : "Provision over serial"}
        </button>
        {deviceId && (
          <span className="text-xs text-[color:var(--air-dim)]">
            Device id: <span className="font-mono text-[color:var(--air-green)]">{deviceId}</span>
          </span>
        )}
      </div>

      {provState === "done" && (
        <div className="air-callout air-callout--ok mt-4">
          Provisioned — the device is rebooting to join Wi-Fi and dial the relay. Its id{" "}
          <span className="font-mono text-[color:var(--air-green)]">{deviceId}</span> has been loaded
          into the runner. Close this and hit Connect.
        </div>
      )}
      {provError && (
        <div className="air-callout air-callout--err mt-4">
          <span className="font-semibold text-[color:var(--air-red)]">Provision error:</span> {provError}
        </div>
      )}
    </AirModal>
  );
}
