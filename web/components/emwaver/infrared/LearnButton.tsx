"use client";

/*
 * LearnButton — capture a real remote's key on the IR receiver and turn it into
 * a raw button. It drives the shared capture seam (useAir().startCapture on the
 * IR-RX pin → stopCapture), saves the packed buffer as a signals/*.raw file, and
 * optionally runs /api/ir/decode to label the button with its detected protocol.
 * The button that comes out replays the captured bytes verbatim — no re-render.
 */

import React from "react";

import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { bytesToSignedTimings, parseTimings } from "@/lib/emwaver/signal/timings.ts";
import { writeWorkspaceFile } from "@/lib/emwaver/clientFiles.ts";
import { slugify, type RemoteButton } from "@/lib/emwaver/infrared/remotes.ts";
import { decodeTimings, IR_DEFAULT_CARRIER_HZ, IR_RX_PIN, IR_TICK_US } from "@/lib/emwaver/infrared/transmit.ts";

export interface LearnButtonProps {
  /** Owning remote name — used to namespace the saved .raw file. */
  remoteName: string;
  onLearned: (button: RemoteButton) => void;
}

export function LearnButton({ remoteName, onLearned }: LearnButtonProps) {
  const air = useAir();
  const connected = air.status === "connected";

  const [label, setLabel] = React.useState("");
  const [detected, setDetected] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<null | "save" | "identify">(null);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const buffer = air.captureBuffer;
  const hasCapture = buffer.length > 0;

  const onToggleCapture = React.useCallback(async () => {
    setNotice(null);
    try {
      if (air.capturing) {
        await air.stopCapture();
      } else {
        setDetected(null);
        await air.startCapture(IR_RX_PIN);
      }
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    }
  }, [air]);

  const onIdentify = React.useCallback(async () => {
    setNotice(null);
    if (!hasCapture) {
      setNotice({ kind: "err", text: "Learn a signal first, then identify it." });
      return;
    }
    setBusy("identify");
    try {
      const timingsUs = parseTimings(bytesToSignedTimings(buffer, IR_TICK_US)).map((n) => Math.abs(n));
      const result = await decodeTimings(timingsUs, IR_DEFAULT_CARRIER_HZ);
      if (!result) {
        setNotice({ kind: "err", text: "The decode service is offline — you can still save it raw." });
        return;
      }
      if (result.protocol) {
        setDetected(result.protocol);
        if (!label.trim()) setLabel(result.protocol);
        setNotice({ kind: "ok", text: `Detected ${result.protocol}.` });
      } else {
        setDetected(null);
        setNotice({ kind: "ok", text: "No known protocol matched — save it as a raw button." });
      }
    } finally {
      setBusy(null);
    }
  }, [buffer, hasCapture, label]);

  const onSave = React.useCallback(async () => {
    setNotice(null);
    if (!hasCapture) {
      setNotice({ kind: "err", text: "Learn a signal before saving." });
      return;
    }
    const name = label.trim() || detected || "button";
    const file = `signals/ir-${slugify(remoteName)}-${slugify(name)}.raw`;
    setBusy("save");
    try {
      const res = await writeWorkspaceFile(file, buffer);
      if (!res.ok) {
        setNotice({ kind: "err", text: res.error });
        return;
      }
      onLearned({
        label: name,
        kind: "raw",
        rawFile: res.file.path,
        frequencyHz: IR_DEFAULT_CARRIER_HZ,
        ...(detected ? { protocol: detected } : {}),
      });
      setNotice({ kind: "ok", text: `Added “${name}” (${buffer.length} bytes).` });
      setLabel("");
      setDetected(null);
    } finally {
      setBusy(null);
    }
  }, [buffer, hasCapture, label, detected, remoteName, onLearned]);

  return (
    <div className="air-ir-learn">
      <div className="air-capture__row">
        <button
          type="button"
          className={`air-btn ${air.capturing ? "air-btn--danger" : "air-btn--primary"}`}
          disabled={!connected}
          onClick={onToggleCapture}
        >
          {air.capturing ? "Stop learning" : "Learn from remote"}
        </button>
        {air.capturing && (
          <span className="air-status">
            <span className="air-led air-led--on" /> point the remote at IR-RX and press a key…
          </span>
        )}
        {!air.capturing && hasCapture && (
          <span className="air-status">
            <span className="air-led air-led--cyan" /> {buffer.length} bytes captured
          </span>
        )}
      </div>

      {!air.capturing && hasCapture && (
        <div className="air-capture__row">
          <label className="air-field-label air-capture__grow">
            Button name
            <input
              className="air-input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={detected ?? "power"}
            />
          </label>
          <button type="button" className="air-btn" disabled={busy !== null} onClick={onIdentify}>
            {busy === "identify" ? "Identifying…" : "Identify"}
          </button>
          <button type="button" className="air-btn air-btn--primary" disabled={busy !== null} onClick={onSave}>
            {busy === "save" ? "Adding…" : "Add button"}
          </button>
        </div>
      )}

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
