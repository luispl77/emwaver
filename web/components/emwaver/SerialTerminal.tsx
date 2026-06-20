"use client";

import React from "react";

export interface SerialTerminalHandle {
  send: (line: string) => Promise<void>;
  isConnected: () => boolean;
}

interface SerialTerminalProps {
  baudRate?: number;
  onLine?: (line: string) => void;
  className?: string;
}

type ConnState = "idle" | "connecting" | "connected" | "error";

export const SerialTerminal = React.forwardRef<SerialTerminalHandle, SerialTerminalProps>(
  function SerialTerminal({ baudRate = 115200, onLine, className }, ref) {
  const [state, setState] = React.useState<ConnState>("idle");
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
  }), [send]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const line = input.trim();
    if (!line || state !== "connected") return;
    void send(line);
    setInput("");
  };

  const connected = state === "connected";

  return (
    <div className={className ?? "space-y-3"}>
      <div className="flex flex-wrap items-center gap-3">
        {connected ? (
          <button
            type="button"
            onClick={() => void disconnect()}
            className="rounded-xl border border-[color:var(--line)] px-4 py-2 text-sm font-semibold text-[color:var(--ink)]"
          >
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void connect()}
            disabled={state === "connecting"}
            className="rounded-xl bg-[color:var(--ink)] px-4 py-2 text-sm font-semibold text-[color:var(--paper)] disabled:opacity-40"
          >
            {state === "connecting" ? "Connecting…" : "Connect serial"}
          </button>
        )}
        {connected && (
          <div className="flex flex-wrap gap-2">
            {["id", "wifi status", "version", "reset"].map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => void send(cmd)}
                className="rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-3)] px-3 py-1 font-mono text-xs text-[color:var(--ink)]"
              >
                {cmd}
              </button>
            ))}
          </div>
        )}
        <span
          className={
            connected
              ? "text-xs font-semibold text-[color:var(--aqua)]"
              : "text-xs font-semibold text-[color:var(--ink-dim)]"
          }
        >
          {state === "idle" && "Not connected"}
          {state === "connecting" && "Connecting…"}
          {connected && "Connected"}
          {state === "error" && "Error"}
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-3 text-xs text-[color:var(--ink)]">
          <span className="font-semibold">Serial error:</span> {error}
        </div>
      )}

      <pre ref={preRef} className="h-64 overflow-auto rounded-xl border border-[color:var(--line)] bg-[color:var(--image-well)] p-3 font-mono text-[11px] leading-5 text-[color:var(--ink)]">
        {output.join("") || "Connect to see device logs and command output…"}
      </pre>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          type="text"
          value={input}
          disabled={!connected}
          onChange={(e) => setInput(e.target.value)}
          placeholder="type a command, e.g. gpio high --pin=4"
          className="flex-1 rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-2)] p-2 font-mono text-xs text-[color:var(--ink)] disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!connected || !input.trim()}
          className="rounded-lg bg-[color:var(--ink)] px-4 py-2 text-sm font-semibold text-[color:var(--paper)] disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </div>
  );
});
