"use client";

import React from "react";

import { AirModal } from "@/components/emwaver/air/AirModal";

type FlashState = "idle" | "flashing" | "done" | "error";

interface ManifestPart {
  path: string;
  offset: number;
}
interface AirManifest {
  parts: ManifestPart[];
}

const FIRMWARE_BASE = "/firmware/air";

/** USB firmware flash, isolated in a modal — a one-shot step you don't keep open. */
export function FlashModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [flashState, setFlashState] = React.useState<FlashState>("idle");
  const [flashLog, setFlashLog] = React.useState<string[]>([]);
  const [flashPct, setFlashPct] = React.useState(0);
  const [flashError, setFlashError] = React.useState<string | null>(null);
  const logRef = React.useRef<HTMLPreElement | null>(null);

  const appendFlashLog = React.useCallback((line: string) => {
    setFlashLog((prev) => [...prev.slice(-200), line]);
  }, []);

  React.useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [flashLog]);

  const flash = React.useCallback(async () => {
    setFlashState("flashing");
    setFlashError(null);
    setFlashLog([]);
    setFlashPct(0);
    try {
      const { ESPLoader, Transport } = await import("esptool-js");
      const port = await navigator.serial.requestPort();
      const transport = new Transport(port, false);
      const terminal = {
        clean: () => setFlashLog([]),
        writeLine: (data: string) => appendFlashLog(data),
        write: (data: string) => appendFlashLog(data),
      };
      const loader = new ESPLoader({ transport, baudrate: 460800, terminal });
      const chip = await loader.main();
      appendFlashLog(`detected: ${chip}`);

      const manifest = (await (await fetch(`${FIRMWARE_BASE}/manifest.json`)).json()) as AirManifest;
      const fileArray: { data: Uint8Array; address: number }[] = [];
      let total = 0;
      for (const part of manifest.parts) {
        const res = await fetch(`${FIRMWARE_BASE}/${part.path}`);
        if (!res.ok) throw new Error(`missing firmware artifact: ${part.path} (run gen-air-firmware.mjs)`);
        const data = new Uint8Array(await res.arrayBuffer());
        total += data.length;
        fileArray.push({ data, address: part.offset });
      }

      await loader.writeFlash({
        fileArray,
        flashMode: "keep",
        flashFreq: "keep",
        flashSize: "keep",
        eraseAll: false,
        compress: true,
        reportProgress: (fileIndex, written, fileTotal) => {
          const base = fileArray.slice(0, fileIndex).reduce((a, f) => a + f.data.length, 0);
          setFlashPct(Math.round(((base + written) / Math.max(total, 1)) * 100));
          void fileTotal;
        },
      });
      setFlashPct(100);
      await loader.after();
      await transport.disconnect();
      appendFlashLog("flash complete; device rebooting into firmware");
      setFlashState("done");
    } catch (e) {
      setFlashError(e instanceof Error ? e.message : String(e));
      setFlashState("error");
    }
  }, [appendFlashLog]);

  return (
    <AirModal open={open} onClose={onClose} title="Flash firmware" step="01">
      <p className="text-[13px] leading-6 text-[color:var(--air-dim)]">
        Connect the Air over the CH340K USB port. The auto-reset circuit handles download mode
        automatically — no BOOT/RESET button dance. Click Flash, pick the serial port, and the
        EMWaver Air image is written over Web Serial.
      </p>

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={flash}
          disabled={flashState === "flashing"}
          className="air-btn air-btn--primary"
        >
          {flashState === "flashing"
            ? `Flashing… ${flashPct}%`
            : flashState === "done"
              ? "Re-flash"
              : "Flash device"}
        </button>
        {flashState === "done" && (
          <span className="flex items-center gap-2 text-xs font-semibold text-[color:var(--air-green)]">
            <span className="air-led air-led--on" /> firmware written
          </span>
        )}
      </div>

      {flashState === "flashing" && (
        <div className="air-meter mt-4">
          <div className="air-meter__fill" style={{ width: `${flashPct}%` }} />
        </div>
      )}

      {flashError && (
        <div className="air-callout air-callout--err mt-4">
          <span className="font-semibold text-[color:var(--air-red)]">Flash error:</span> {flashError}
        </div>
      )}

      {flashLog.length > 0 && (
        <pre
          ref={logRef}
          className="air-scroll mt-4 max-h-48 rounded-[10px] border border-[color:var(--air-edge-soft)] bg-[color:var(--image-well)] p-3 text-[11px] leading-5 text-[color:var(--air-dim)]"
        >
          {flashLog.join("\n")}
        </pre>
      )}
    </AirModal>
  );
}
