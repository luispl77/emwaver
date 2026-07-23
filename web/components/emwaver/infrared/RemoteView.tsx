"use client";

/*
 * RemoteView — the active remote: an editable name, the pressable ButtonGrid,
 * and the LearnButton for adding raw keys. It owns the transmit path:
 *
 *   IRDB button → POST /api/ir/render → flatten intro+repeat×N+ending to signed
 *                 µs → timingsToBytes(tick=5) → replay gated at the render's own
 *                 carrier (38.4 kHz NEC, 40 kHz Sony, …). 503/400 degrade to a
 *                 clear message that points at the raw-learn fallback.
 *   raw button  → read the saved .raw bytes → replay verbatim at its carrier.
 *
 * Save/rename/delete of the whole remote are lifted to the page (props), which
 * owns the saved-remotes list.
 */

import React from "react";

import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { timingsToBytes } from "@/lib/emwaver/signal/timings.ts";
import { readWorkspaceBytes } from "@/lib/emwaver/clientFiles.ts";
import type { Remote, RemoteButton } from "@/lib/emwaver/infrared/remotes.ts";
import {
  carrierFromRender,
  IR_DEFAULT_CARRIER_HZ,
  IR_DUTY_PCT,
  IR_MAX_BYTES,
  IR_TICK_US,
  IR_TX_PIN,
  renderCode,
  renderToSignedTimings,
} from "@/lib/emwaver/infrared/transmit.ts";
import { ButtonGrid } from "@/components/emwaver/infrared/ButtonGrid.tsx";
import { LearnButton } from "@/components/emwaver/infrared/LearnButton.tsx";

export interface RemoteViewProps {
  remote: Remote;
  onRename: (name: string) => void;
  onAddButton: (button: RemoteButton) => void;
  onRemoveButton: (index: number) => void;
  onSave: () => void;
  onDelete?: () => void;
  saving?: boolean;
  /** Workspace path if this remote is already saved (enables Delete). */
  savedPath?: string | null;
}

export function RemoteView({
  remote,
  onRename,
  onAddButton,
  onRemoveButton,
  onSave,
  onDelete,
  saving = false,
  savedPath = null,
}: RemoteViewProps) {
  const air = useAir();
  const connected = air.status === "connected";
  const [pressingIndex, setPressingIndex] = React.useState<number | null>(null);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const pressButton = React.useCallback(
    async (button: RemoteButton, index: number) => {
      setNotice(null);
      if (!connected) {
        setNotice({ kind: "err", text: "Connect to a device in the top bar before transmitting." });
        return;
      }
      if (air.transmitting) return;
      setPressingIndex(index);
      try {
        if (button.kind === "raw") {
          const bytes = button.rawFile ? await readWorkspaceBytes(button.rawFile) : null;
          if (!bytes || bytes.length === 0) {
            setNotice({ kind: "err", text: `The raw capture for “${button.label}” is missing — re-learn it.` });
            return;
          }
          await air.replay(bytes, {
            pin: IR_TX_PIN,
            freqHz: button.frequencyHz && button.frequencyHz > 0 ? button.frequencyHz : IR_DEFAULT_CARRIER_HZ,
            dutyPct: IR_DUTY_PCT,
          });
          setNotice({ kind: "ok", text: `Sent “${button.label}”.` });
          return;
        }

        // IRDB code → render → replay at the render's own carrier.
        const outcome = await renderCode({
          protocol: button.protocol ?? "",
          device: button.device,
          subdevice: button.subdevice,
          function: button.function,
        });
        if (!outcome.ok) {
          const tail =
            outcome.reason === "error" ? "" : " Learn this key from the real remote as a raw button instead.";
          setNotice({ kind: "err", text: outcome.message + tail });
          return;
        }
        const signed = renderToSignedTimings(outcome.render);
        if (signed.length === 0) {
          setNotice({ kind: "err", text: "The render produced no pulses — try learning it raw." });
          return;
        }
        const bytes = timingsToBytes(signed, IR_TICK_US, IR_MAX_BYTES);
        const carrier = carrierFromRender(outcome.render);
        await air.replay(bytes, { pin: IR_TX_PIN, freqHz: carrier, dutyPct: IR_DUTY_PCT });
        setNotice({
          kind: "ok",
          text: `Sent “${button.label}” (${outcome.render.protocol ?? button.protocol} @ ${(carrier / 1000).toFixed(1)} kHz).`,
        });
      } catch (e) {
        setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
      } finally {
        setPressingIndex(null);
      }
    },
    [air, connected],
  );

  return (
    <div className="air-ir-remote">
      <div className="air-capture__row">
        <label className="air-field-label air-capture__grow">
          Remote name
          <input
            className="air-input"
            value={remote.name}
            onChange={(e) => onRename(e.target.value)}
            placeholder="Living room TV"
          />
        </label>
        <button type="button" className="air-btn air-btn--primary" disabled={saving} onClick={onSave}>
          {saving ? "Saving…" : savedPath ? "Save" : "Save remote"}
        </button>
        {savedPath && onDelete && (
          <button type="button" className="air-btn air-btn--danger" disabled={saving} onClick={onDelete}>
            Delete
          </button>
        )}
      </div>

      {!connected && (
        <div className="air-callout air-callout--err">
          Not connected — pick a device and Connect in the top bar to transmit.
        </div>
      )}

      <ButtonGrid
        buttons={remote.buttons}
        onPress={pressButton}
        onRemove={onRemoveButton}
        pressingIndex={pressingIndex}
        disabled={!connected}
      />

      <div className="air-ir-remote__learn">
        <div className="air-ir-remote__learn-head">Learn a key from a real remote</div>
        <LearnButton remoteName={remote.name} onLearned={onAddButton} />
      </div>

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
