"use client";

import React from "react";

import type { DeviceInfo } from "@/lib/emwaver/clientAuth";

/**
 * Account-scoped device picker for the /air top bar (Slice 3).
 *
 * Signed in: a dropdown of the user's registered Airs with live online/offline
 * dots; selecting one sets the active device id. A small "connect by id" escape
 * hatch stays available for dev / unregistered boards.
 *
 * Signed out (or auth disabled): `devices` is null and we fall back to the legacy
 * free-text device-id box so the existing manual flow keeps working unchanged.
 */
export function DevicePicker({
  devices,
  deviceId,
  onSelect,
  disabled,
  loading,
}: {
  /** Registered devices, or null when the registry is unavailable / signed out. */
  devices: DeviceInfo[] | null;
  deviceId: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
  /** Manual "connect by id" entry, exposed even when signed in (dev escape hatch). */
  loading?: boolean;
}) {
  const [manualOpen, setManualOpen] = React.useState(false);
  const [manualId, setManualId] = React.useState(deviceId);

  // Signed-out / no-registry fallback: the original free-text box.
  if (devices === null) {
    return (
      <label className="flex items-center gap-2">
        <span className="air-field-cap">Device ID</span>
        <input
          value={deviceId}
          disabled={disabled}
          onChange={(e) => onSelect(e.target.value)}
          className="air-input w-36"
        />
      </label>
    );
  }

  const known = devices.some((d) => d.deviceId === deviceId);

  const submitManual = () => {
    const id = manualId.trim();
    if (id) onSelect(id);
    setManualOpen(false);
  };

  return (
    <label className="flex items-center gap-2">
      <span className="air-field-cap">Device</span>
      {manualOpen ? (
        <span className="flex items-center gap-1">
          <input
            autoFocus
            value={manualId}
            disabled={disabled}
            placeholder="air-xxxxxx"
            onChange={(e) => setManualId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitManual();
              if (e.key === "Escape") setManualOpen(false);
            }}
            className="air-input w-32"
          />
          <button type="button" onClick={submitManual} className="air-btn text-xs" disabled={disabled}>
            Use
          </button>
        </span>
      ) : (
        <span className="flex items-center gap-1">
          <select
            value={known ? deviceId : ""}
            disabled={disabled}
            // Closed-state tooltip exposes the raw pairing id; option text stays name-first.
            title={known ? deviceId : undefined}
            onChange={(e) => {
              if (e.target.value) onSelect(e.target.value);
            }}
            className="air-input w-44"
          >
            {devices.length === 0 ? (
              <option value="">{loading ? "Loading…" : "No devices yet"}</option>
            ) : (
              <>
                {!known ? (
                  <option value="">{deviceId ? `Manual · ${deviceId}` : "Select a device"}</option>
                ) : null}
                {devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId} title={d.name ? d.deviceId : undefined}>
                    {d.online ? "● " : "○ "}
                    {d.name || d.deviceId}
                  </option>
                ))}
              </>
            )}
          </select>
          <button
            type="button"
            onClick={() => {
              setManualId(deviceId);
              setManualOpen(true);
            }}
            disabled={disabled}
            title="Connect by id (dev)"
            className="air-btn text-xs"
          >
            by id
          </button>
        </span>
      )}
    </label>
  );
}
