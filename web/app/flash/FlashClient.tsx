"use client";

import { useCallback, useRef, useState } from "react";
import {
  DfuError,
  flashFirmware,
  isInDfuMode,
  isWebUsbAvailable,
  requestDfuDevice,
  type FlashProgress,
} from "@/lib/emwaver/dfu";

type Phase = "idle" | "flashing" | "done" | "error";

export function FlashClient() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState<FlashProgress | null>(null);
  const [firmware, setFirmware] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const supported = typeof window !== "undefined" && isWebUsbAvailable();

  const onPickFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    setFirmware({ name: file.name, bytes: new Uint8Array(buffer) });
    setPhase("idle");
    setMessage("");
    setProgress(null);
  }, []);

  const onFlash = useCallback(async () => {
    if (!firmware) return;

    setPhase("flashing");
    setMessage("");
    setProgress(null);

    try {
      const device = await requestDfuDevice();

      if (!isInDfuMode(device)) {
        throw new DfuError(
          "That board is running its application, not the bootloader. Put it in Update Mode first, then try again.",
        );
      }

      const result = await flashFirmware(device, firmware.bytes, setProgress);
      setPhase("done");
      setMessage(
        result.verified
          ? "Flashed and verified. The board has restarted into the new firmware."
          : "Flashed. This board does not support reading flash back, so the write could not be verified — reconnect it in the app to confirm.",
      );
    } catch (error) {
      setPhase("error");
      if (error instanceof Error && error.name === "NotFoundError") {
        setMessage("No device was selected.");
      } else {
        setMessage(error instanceof Error ? error.message : String(error));
      }
    }
  }, [firmware]);

  const percent = progress && progress.total > 0
    ? Math.round((progress.written / progress.total) * 100)
    : 0;

  return (
    <div className="mt-10">
      {!supported && (
        <div className="rounded-lg border border-[color:var(--line)] bg-[color:var(--bg-soft)] p-5">
          <p className="text-[15px] font-semibold text-[color:var(--ink)]">
            This browser cannot talk to USB devices.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-[color:var(--ink-soft)]">
            Flashing needs WebUSB, which means Chrome or Edge — on a desktop, or on an Android
            phone. Safari and iOS do not expose USB devices to web pages at all, so an iPhone cannot
            perform this step. If you only have an iPhone, borrow a laptop or an Android phone; it
            is a one-off.
          </p>
        </div>
      )}

      <ol className="mt-2 space-y-8">
        <li>
          <h3 className="text-base font-semibold text-[color:var(--ink)]">
            1. Put the board in Update Mode
          </h3>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[color:var(--ink-soft)]">
            In the app, open the terminal on the Home screen and run <code>dfu</code>. The board
            erases the start of its flash and restarts into the STM32 ROM bootloader. If the board is
            already bricked and the app cannot see it, hold BOOT0 while plugging it in instead.
          </p>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[color:var(--ink-soft)]">
            Either way the board will now appear as <code>0483:DF11</code> and stay in Update Mode
            until it is flashed. On Windows you may need to bind the WinUSB driver to it once with
            Zadig — the ROM bootloader&rsquo;s descriptors are fixed and cannot advertise WinUSB for
            themselves.
          </p>
        </li>

        <li>
          <h3 className="text-base font-semibold text-[color:var(--ink)]">
            2. Choose the firmware
          </h3>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[color:var(--ink-soft)]">
            A <code>.bin</code> built from <code>stm/emwaver-firmware</code>. It is written to
            0x08000000.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input
              ref={fileInput}
              type="file"
              accept=".bin"
              onChange={onPickFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="rounded-full border border-[color:var(--line)] px-5 py-2.5 text-sm font-semibold text-[color:var(--ink)] transition hover:border-[color:var(--ink)]"
            >
              Choose firmware file
            </button>
            {firmware && (
              <span className="font-mono text-sm text-[color:var(--ink-soft)]">
                {firmware.name} — {(firmware.bytes.byteLength / 1024).toFixed(1)} KB
              </span>
            )}
          </div>
        </li>

        <li>
          <h3 className="text-base font-semibold text-[color:var(--ink)]">3. Flash</h3>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[color:var(--ink-soft)]">
            The browser will ask which USB device to use. Pick the one named STM32 BOOTLOADER.
          </p>
          <div className="mt-4">
            <button
              type="button"
              onClick={onFlash}
              disabled={!supported || !firmware || phase === "flashing"}
              className="rounded-full bg-[color:var(--ink)] px-5 py-2.5 text-sm font-semibold text-[color:var(--bg)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {phase === "flashing" ? "Flashing…" : "Flash the board"}
            </button>
          </div>
        </li>
      </ol>

      {progress && phase === "flashing" && (
        <div className="mt-8">
          <div className="flex items-baseline justify-between">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--ink-soft)]">
              {progress.message ?? progress.phase}
            </span>
            <span className="font-mono text-sm text-[color:var(--ink)]">{percent}%</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--line)]">
            <div
              className="h-full rounded-full bg-[color:var(--aqua)] transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}

      {message && (
        <div
          className={`mt-8 rounded-lg border p-5 ${
            phase === "error"
              ? "border-red-500/40 bg-red-500/5"
              : "border-[color:var(--line)] bg-[color:var(--bg-soft)]"
          }`}
        >
          <p className="text-[15px] leading-relaxed text-[color:var(--ink)]">{message}</p>
        </div>
      )}
    </div>
  );
}
