"use client";

import React from "react";

export interface SerialTerminalHandle {
  send: (line: string) => Promise<void>;
  isConnected: () => boolean;
  /** Release the Web Serial port (e.g. so a CLI flash can grab it). */
  release: () => Promise<void>;
}

type ConnState = "idle" | "connecting" | "connected" | "error";

interface SerialTerminalProps {
  baudRate?: number;
  onLine?: (line: string) => void;
  onState?: (state: ConnState) => void;
  className?: string;
}

export const SerialTerminal = React.forwardRef<SerialTerminalHandle, SerialTerminalProps>(
  function SerialTerminal({ baudRate = 115200, onLine, onState, className }, ref) {
  const [state, setState] = React.useState<ConnState>("idle");
  const onStateRef = React.useRef(onState);
  onStateRef.current = onState;
  React.useEffect(() => { onStateRef.current?.(state); }, [state]);
  const [error, setError] = React.useState<string | null>(null);
  const [output, setOutput] = React.useState<string[]>([]);
  const [input, setInput] = React.useState("");

  const portRef = React.useRef<SerialPort | null>(null);
  const readerRef = React.useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const writerRef = React.useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const readLoopRef = React.useRef<Promise<void> | null>(null);
  const closedRef = React.useRef(false);
  const lineBufferRef = React.useRef<string>("");
  const onLineRef = React.useRef(onLine);
  onLineRef.current = onLine;
  const preRef = React.useRef<HTMLPreElement | null>(null);

  const append = React.useCallback((text: string) => {
    setOutput((prev) => [...prev.slice(-500), text]);
  }, []);

  React.useEffect(() => {
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [output]);

  const connect = React.useCallback(async () => {
    if (portRef.current) return;
    setState("connecting");
    setError(null);
    closedRef.current = false;
    setOutput([]);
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
            setOutput((prev) => [...prev.slice(-500), text]);
            let buf = lineBufferRef.current;
            for (;;) {
              const nl = buf.indexOf("\n");
              if (nl < 0) break;
              const line = buf.slice(0, nl).replace(/\r$/, "");
              buf = buf.slice(nl + 1);
              if (line.trim()) onLineRef.current?.(line);
            }
            lineBufferRef.current = buf;
          }
        } catch (e) {
          if (!closedRef.current) {
            append("[serial] read error: " + (e instanceof Error ? e.message : String(e)));
          }
        }
      })();

      setState("connected");
      append("[serial] connected @ " + baudRate + " baud");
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
  }, [baudRate, append]);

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
    append("[serial] disconnected");
  }, [append]);

  React.useEffect(() => () => { void disconnect(); }, [disconnect]);

  const send = React.useCallback(async (line: string) => {
    const writer = writerRef.current;
    if (!writer) return;
    const text = line.endsWith("\n") ? line : line + "\n";
    try {
      await writer.write(new TextEncoder().encode(text));
      append(">>> " + line);
    } catch (e) {
      append("[serial] write error: " + (e instanceof Error ? e.message : String(e)));
    }
  }, [append]);

  React.useImperativeHandle(ref, () => ({
    send,
    isConnected: () => portRef.current !== null && !closedRef.current,
    release: disconnect,
  }), [send, disconnect]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const line = input.trim();
    if (!line || state !== "connected") return;
    void send(line);
    setInput("");
  };

  const connected = state === "connected";

  return (
    <div className={className ?? "flex h-full min-h-0 flex-col gap-2"}>
      <div className="flex flex-wrap items-center gap-2">
        {connected ? (
          <button type="button" onClick={() => void disconnect()} className="air-btn air-btn--sm air-btn--danger">
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void connect()}
            disabled={state === "connecting"}
            className="air-btn air-btn--sm air-btn--primary"
          >
            {state === "connecting" ? "Connecting…" : "Connect serial"}
          </button>
        )}
        {connected && (
          <div className="flex flex-wrap gap-1.5">
            {["id", "wifi status", "version", "reset"].map((cmd) => (
              <button key={cmd} type="button" onClick={() => void send(cmd)} className="air-chip">
                {cmd}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="air-callout air-callout--err">
          <span className="font-semibold text-[color:var(--air-red)]">Serial error:</span> {error}
        </div>
      )}

      <pre
        ref={preRef}
        className="air-scroll min-h-0 flex-1 rounded-[10px] border border-[color:var(--air-edge-soft)] bg-[color:var(--image-well)] p-3 text-[color:var(--air-dim)]"
      >
        {output.join("") ||
          "Connect a board over USB to see logs and command output… (the Air uses a CH340K USB-serial bridge at 115200 baud — no driver needed on most systems)."}
      </pre>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          type="text"
          value={input}
          disabled={!connected}
          onChange={(e) => setInput(e.target.value)}
          placeholder="type a command, e.g. gpio high --pin=4"
          className="air-input min-w-0 flex-1"
        />
        <button type="submit" disabled={!connected || !input.trim()} className="air-btn air-btn--sm">
          Send
        </button>
      </form>
    </div>
  );
});
