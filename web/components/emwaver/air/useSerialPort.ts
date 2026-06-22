"use client";

import React from "react";

import type { ConsoleLine } from "@/components/emwaver/DeviceConsole";

/**
 * Imperative handle for the Web Serial port. The panel UI drives connect/
 * disconnect through the hook's return value; this handle is what the one-shot
 * flows (ProvisionModal) and the relay's release-serial poll reach for, so it
 * stays a stable, transport-only surface even though the terminal UI is gone.
 */
export interface SerialTerminalHandle {
  send: (line: string) => Promise<void>;
  isConnected: () => boolean;
  /** Release the Web Serial port (e.g. so a CLI flash can grab it). */
  release: () => Promise<void>;
}

export type SerialState = "idle" | "connecting" | "connected" | "error";

interface UseSerialPortOptions {
  baudRate?: number;
  /** Populated with the imperative handle (for ProvisionModal + release poll). */
  handleRef: React.MutableRefObject<SerialTerminalHandle | null>;
  /** Each complete device line, for the `id`-capture matcher. */
  onLine?: (line: string) => void;
  /** Routes serial traffic into the unified console as `transport: "usb"`. */
  onEmit?: (kind: ConsoleLine["kind"], text: string) => void;
}

/**
 * Headless owner of the EMWaver Air's USB serial link. Holds the Web Serial
 * port, reader, and writer; runs the DTR/RTS auto-reset and the line-splitting
 * read loop; and surfaces an imperative handle for flashing/provisioning. It
 * renders nothing — incoming lines flow into the shared console stream via
 * `onEmit("usb", …)`, so serial and relay traffic share one terminal. Living in
 * AirControlPanel (not a panel) means the port survives docking/closing the
 * Console panel.
 */
export function useSerialPort({
  baudRate = 115200,
  handleRef,
  onLine,
  onEmit,
}: UseSerialPortOptions) {
  const [state, setState] = React.useState<SerialState>("idle");
  const [error, setError] = React.useState<string | null>(null);

  const onLineRef = React.useRef(onLine);
  onLineRef.current = onLine;
  const onEmitRef = React.useRef(onEmit);
  onEmitRef.current = onEmit;
  const emit = React.useCallback((kind: ConsoleLine["kind"], text: string) => {
    onEmitRef.current?.(kind, text);
  }, []);

  const portRef = React.useRef<SerialPort | null>(null);
  const readerRef = React.useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const writerRef = React.useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const readLoopRef = React.useRef<Promise<void> | null>(null);
  const closedRef = React.useRef(false);
  const lineBufferRef = React.useRef<string>("");

  const connect = React.useCallback(async () => {
    if (portRef.current) return;
    setState("connecting");
    setError(null);
    closedRef.current = false;
    lineBufferRef.current = "";
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate });
      portRef.current = port;

      if (!port.readable || !port.writable) {
        throw new Error("serial port has no readable/writable stream");
      }

      // Reset the device via DTR/RTS auto-reset circuit (same sequence
      // esptool/idf.py monitor use) so we catch the full boot log.
      try {
        await port.setSignals({ dataTerminalReady: false, requestToSend: true });
        await new Promise((r) => setTimeout(r, 100));
        await port.setSignals({ dataTerminalReady: false, requestToSend: false });
        await new Promise((r) => setTimeout(r, 50));
      } catch {
        /* some ports don't support setSignals — continue anyway */
      }

      readerRef.current = port.readable.getReader();
      writerRef.current = port.writable.getWriter();

      const reader = readerRef.current;
      const decoder = new TextDecoder();
      readLoopRef.current = (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done || closedRef.current) break;
            if (!value) continue;
            const text = decoder.decode(value, { stream: true });
            lineBufferRef.current += text;
            let buf = lineBufferRef.current;
            for (;;) {
              const nl = buf.indexOf("\n");
              if (nl < 0) break;
              const line = buf.slice(0, nl).replace(/\r$/, "");
              buf = buf.slice(nl + 1);
              if (line.trim()) {
                onLineRef.current?.(line);
                emit("log", line);
              }
            }
            lineBufferRef.current = buf;
          }
        } catch (e) {
          if (!closedRef.current) {
            emit("error", "[serial] read error: " + (e instanceof Error ? e.message : String(e)));
          }
        }
      })();

      setState("connected");
      emit("log", "[serial] connected @ " + baudRate + " baud");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
      closedRef.current = true;
      try {
        await portRef.current?.close();
      } catch {
        /* ignore */
      }
      portRef.current = null;
    }
  }, [baudRate, emit]);

  const disconnect = React.useCallback(async () => {
    closedRef.current = true;
    try {
      await readerRef.current?.cancel();
    } catch {
      /* ignore */
    }
    try {
      readerRef.current?.releaseLock();
      writerRef.current?.releaseLock();
    } catch {
      /* ignore */
    }
    await readLoopRef.current?.catch(() => {});
    try {
      await portRef.current?.close();
    } catch {
      /* ignore */
    }
    portRef.current = null;
    readerRef.current = null;
    writerRef.current = null;
    readLoopRef.current = null;
    setState("idle");
    emit("log", "[serial] disconnected");
  }, [emit]);

  React.useEffect(() => () => { void disconnect(); }, [disconnect]);

  const send = React.useCallback(async (line: string) => {
    const writer = writerRef.current;
    if (!writer) return;
    const text = line.endsWith("\n") ? line : line + "\n";
    try {
      await writer.write(new TextEncoder().encode(text));
      emit("sent", line);
    } catch (e) {
      emit("error", "[serial] write error: " + (e instanceof Error ? e.message : String(e)));
    }
  }, [emit]);

  // Keep the imperative handle (consumed by ProvisionModal + the relay's
  // release-serial poll) pointed at the live callbacks.
  React.useEffect(() => {
    handleRef.current = {
      send,
      isConnected: () => portRef.current !== null && !closedRef.current,
      release: disconnect,
    };
    return () => { handleRef.current = null; };
  }, [handleRef, send, disconnect]);

  return { state, error, connect, disconnect, send };
}
