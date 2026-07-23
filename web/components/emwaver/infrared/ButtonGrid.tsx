"use client";

/*
 * ButtonGrid — the pressable face of a remote. Presentational: it renders each
 * RemoteButton as a key and reports presses (and optional removals) upward.
 * RemoteView owns the render→replay logic; this file owns none of it.
 */

import React from "react";

import type { RemoteButton } from "@/lib/emwaver/infrared/remotes.ts";

export interface ButtonGridProps {
  buttons: RemoteButton[];
  onPress: (button: RemoteButton, index: number) => void;
  onRemove?: (index: number) => void;
  /** Index currently transmitting (shows a busy state and disables the grid). */
  pressingIndex?: number | null;
  /** Disable every key (e.g. device not connected). */
  disabled?: boolean;
}

function buttonMeta(b: RemoteButton): string {
  if (b.kind === "raw") return "raw";
  const dsf = [b.device, b.subdevice, b.function]
    .map((v) => (v === undefined || v === "" ? "·" : v))
    .join("/");
  return `${b.protocol ?? "?"} · ${dsf}`;
}

export function ButtonGrid({ buttons, onPress, onRemove, pressingIndex = null, disabled = false }: ButtonGridProps) {
  if (buttons.length === 0) {
    return (
      <div className="air-ir-grid__empty">
        No buttons yet. Add codes from the IRDB library below, or learn one from a real remote.
      </div>
    );
  }

  return (
    <div className="air-ir-grid">
      {buttons.map((b, i) => {
        const busy = pressingIndex === i;
        return (
          <div key={`${b.label}-${i}`} className={`air-ir-key air-ir-key--${b.kind}`} data-busy={busy}>
            <button
              type="button"
              className="air-ir-key__press"
              disabled={disabled || pressingIndex !== null}
              onClick={() => onPress(b, i)}
              title={buttonMeta(b)}
            >
              <span className="air-ir-key__label">{b.label || "(unnamed)"}</span>
              <span className="air-ir-key__meta">{busy ? "sending…" : buttonMeta(b)}</span>
            </button>
            {onRemove && (
              <button
                type="button"
                className="air-ir-key__x"
                aria-label={`Remove ${b.label}`}
                disabled={pressingIndex !== null}
                onClick={() => onRemove(i)}
              >
                ×
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
