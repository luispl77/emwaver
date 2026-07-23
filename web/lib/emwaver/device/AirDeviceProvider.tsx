"use client";

/*
 * AirDeviceProvider — one shared device connection for every /air route.
 *
 * useAirDevice is a bare hook: calling it in two components would open two relay
 * sockets and give each its own capture buffer. The Sub-GHz workspace, the
 * Infrared workspace, the Library, and the Device panel must all drive ONE
 * connection and see ONE live capture buffer, so we call the hook exactly once
 * here and hand its value down through React context.
 *
 * We also carry a small "loaded signal" slot: the Signal Library hands a decoded
 * buffer to the shared context (name + bytes) and pushes it into the capture plot
 * via setCaptureBuffer, so loading a saved signal in the Library shows up in the
 * workspace plot and is ready to replay.
 */

import React from "react";

import { useAirDevice, type UseAirDevice } from "@/lib/emwaver/device/useAirDevice.ts";

export interface LoadedSignal {
  /** Workspace path or display name it came from. */
  name: string;
  bytes: Uint8Array;
}

export interface AirContextValue extends UseAirDevice {
  /** The most recently "loaded into workspace" signal, or null. */
  loadedSignal: LoadedSignal | null;
  /**
   * Load a signal into the shared workspace: records it in the loaded slot AND
   * pushes it into the live capture buffer so the plot and replay pick it up.
   */
  loadSignal: (name: string, bytes: Uint8Array) => void;
  /** Clear the loaded-signal slot (does not touch the capture buffer). */
  clearLoadedSignal: () => void;
}

const AirContext = React.createContext<AirContextValue | null>(null);

export function AirDeviceProvider({ children }: { children: React.ReactNode }) {
  const device = useAirDevice();
  const [loadedSignal, setLoadedSignal] = React.useState<LoadedSignal | null>(null);

  const { setCaptureBuffer } = device;

  const loadSignal = React.useCallback(
    (name: string, bytes: Uint8Array) => {
      setLoadedSignal({ name, bytes });
      setCaptureBuffer(bytes);
    },
    [setCaptureBuffer],
  );

  const clearLoadedSignal = React.useCallback(() => setLoadedSignal(null), []);

  const value = React.useMemo<AirContextValue>(
    () => ({ ...device, loadedSignal, loadSignal, clearLoadedSignal }),
    [device, loadedSignal, loadSignal, clearLoadedSignal],
  );

  return <AirContext.Provider value={value}>{children}</AirContext.Provider>;
}

/** Consume the shared device connection. Throws if used outside the provider. */
export function useAir(): AirContextValue {
  const ctx = React.useContext(AirContext);
  if (!ctx) throw new Error("useAir() must be used inside <AirDeviceProvider>");
  return ctx;
}
