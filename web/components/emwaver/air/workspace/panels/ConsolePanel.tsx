"use client";

import React from "react";
import Link from "next/link";

import { DeviceConsole, type SendTarget } from "@/components/emwaver/DeviceConsole";
import { relayLedClass, serialLedClass, useWorkspace } from "@/components/emwaver/air/workspace/WorkspaceContext";

type Filter = "all" | "relay" | "usb";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "relay", label: "Relay" },
  { id: "usb", label: "USB" },
];

/** USB quick commands, mirroring what the old serial terminal exposed. */
const USB_CHIPS = ["id", "wifi status", "version", "reset"];

/**
 * Unified console panel: serial (USB) and relay traffic in one stream, filtered
 * by source and colored by transport (relay aqua, USB sky). One send box drives
 * either pipe via a target selector that defaults to whatever is connected, so
 * the two old terminals collapse into a single instrument.
 */
export function ConsolePanel() {
  const w = useWorkspace();
  const [filter, setFilter] = React.useState<Filter>("all");
  const [target, setTarget] = React.useState<SendTarget>("relay");
  const [showUsbSuggestions, setShowUsbSuggestions] = React.useState(false);
  const wasUsbConnected = React.useRef(false);

  const relayConnected = w.connected;
  const usbConnected = w.serialState === "connected";

  const sendTargets = React.useMemo<SendTarget[]>(
    () => [
      ...(relayConnected ? (["relay"] as SendTarget[]) : []),
      ...(usbConnected ? (["usb"] as SendTarget[]) : []),
    ],
    [relayConnected, usbConnected],
  );

  // Keep the send target on a live pipe: if the selected one drops and another
  // is up, follow it. Never override a still-valid choice.
  React.useEffect(() => {
    if (sendTargets.length > 0 && !sendTargets.includes(target)) setTarget(sendTargets[0]);
  }, [sendTargets, target]);

  React.useEffect(() => {
    if (usbConnected && !wasUsbConnected.current) setShowUsbSuggestions(true);
    if (!usbConnected) setShowUsbSuggestions(false);
    wasUsbConnected.current = usbConnected;
  }, [usbConnected]);

  const filtered = React.useMemo(
    () => (filter === "all" ? w.lines : w.lines.filter((l) => l.transport === filter)),
    [filter, w.lines],
  );

  const handleSend = React.useCallback(
    (text: string, t: SendTarget) => {
      if (t === "usb") w.sendUsb(text);
      else w.sendRelay(text);
    },
    [w],
  );

  const usbSuggestions = React.useMemo(
    () =>
      USB_CHIPS.map((cmd) => ({
        label: cmd,
        onSelect: () => handleSend(cmd, target),
      })),
    [handleSend, target],
  );

  return (
    <div className="air-pane">
      <div className="air-panel__head">
        <span className={`air-led ${relayLedClass(relayConnected)}`} title="Relay link" />
        <span className={`air-led ${serialLedClass(w.serialState)}`} title="USB serial" />
        <span className="air-panel__title">Console</span>

        <div className="ml-3 flex gap-1.5" role="group" aria-label="Filter console by source">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              data-active={filter === f.id}
              className="air-chip air-chip--sm"
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          {/* Web Serial is desktop-Chromium only; on mobile/Safari there's no USB
              stack to drive, so the connect controls are hidden entirely. */}
          {w.serialSupported ? (
            usbConnected ? (
              <button
                type="button"
                onClick={() => void w.serialDisconnect()}
                className="air-btn air-btn--sm air-btn--danger"
              >
                Disconnect USB
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void w.serialConnect()}
                disabled={w.serialState === "connecting"}
                className="air-btn air-btn--sm"
              >
                {w.serialState === "connecting" ? "Connecting…" : "Connect USB"}
              </button>
            )
          ) : null}
          <button
            type="button"
            onClick={w.loadBufferFromDebugger}
            disabled={!relayConnected}
            title="Load the buffer from /api/debug/buffer into the running script"
            className="air-btn air-btn--sm text-xs disabled:opacity-40"
          >
            Load buffer
          </button>
          <Link href="/docs" className="air-link air-panel__sub">
            How it works →
          </Link>
        </div>
      </div>

      {w.serialError ? (
        <div className="air-callout air-callout--err mx-3 mt-3">
          <span className="font-semibold text-[color:var(--air-red)]">Serial error:</span> {w.serialError}
        </div>
      ) : null}

      <div className="air-panel__body">
        <DeviceConsole
          lines={filtered}
          sendTargets={sendTargets}
          target={target}
          onTargetChange={setTarget}
          onSend={handleSend}
          suggestions={usbConnected && showUsbSuggestions ? usbSuggestions : undefined}
          onDismissSuggestions={() => setShowUsbSuggestions(false)}
          emptyHint={
            filter === "usb"
              ? "No USB traffic yet. Connect a board over USB-C (CH340K · 115200) to see its boot log and command output."
              : filter === "relay"
                ? "No relay traffic yet. Once paired, this shows the text-protocol commands and responses exchanged with the Air over the relay."
                : "No traffic yet. Pair over the relay or connect over USB to see the Air's command/response stream."
          }
        />
      </div>
    </div>
  );
}
