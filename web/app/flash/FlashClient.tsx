"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DfuError,
  flashFirmware,
  isInDfuMode,
  isWebUsbAvailable,
  requestDfuDevice,
  type FlashProgress,
} from "@/lib/emwaver/dfu";

type Phase = "idle" | "flashing" | "done" | "error";

/** The image this site ships, described by `public/firmware/emwaver.json`. */
type Shipped = {
  bytes: number;
  sha256: string;
  /**
   * The commit the image was COMMITTED IN — not the one it was built from,
   * which necessarily precedes it (firmware/README.md). Labelled that way on
   * the page so the two are never conflated.
   */
  committedIn: string | null;
};

type Firmware = {
  name: string;
  bytes: Uint8Array;
  /** True for the build we serve, false for a file the user picked. */
  shipped: boolean;
};

/**
 * Both files are generated at build time by scripts/copy-firmware.mjs from the
 * committed firmware/emwaver.bin. If they are missing the build should already
 * have failed, so a fetch error here means a deploy problem, not a normal state.
 */
const FIRMWARE_URL = "/firmware/emwaver.bin";
const MANIFEST_URL = "/firmware/emwaver.json";

async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function FlashClient() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState<FlashProgress | null>(null);
  const [firmware, setFirmware] = useState<Firmware | null>(null);
  const [shipped, setShipped] = useState<Shipped | null>(null);
  const [shippedError, setShippedError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const supported = typeof window !== "undefined" && isWebUsbAvailable();

  // Load the manifest up front so the page can name what it is about to flash
  // before the user commits to anything.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(MANIFEST_URL, { cache: "no-cache" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as Shipped;
        if (!cancelled) setShipped(data);
      } catch {
        if (!cancelled) {
          setShippedError(
            "This site could not supply its firmware image. You can still flash a build of your own below.",
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onUseShipped = useCallback(async () => {
    setPhase("idle");
    setMessage("");
    setProgress(null);
    try {
      const response = await fetch(FIRMWARE_URL, { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());

      // Check what actually arrived against what the manifest says. This is the
      // part that makes the flash checkable rather than hopeful — a truncated or
      // wrong file is caught here instead of on the board.
      if (shipped?.sha256) {
        const actual = await sha256Hex(bytes);
        if (actual && actual !== shipped.sha256) {
          throw new Error(
            "The firmware this site served does not match its published SHA-256, so it was not used. Reload, or flash a build of your own.",
          );
        }
      }

      setFirmware({ name: "emwaver.bin", bytes, shipped: true });
    } catch (error) {
      setPhase("error");
      setMessage(
        error instanceof Error && error.message.startsWith("The firmware")
          ? error.message
          : "This site could not supply its firmware image. You can still flash a build of your own below.",
      );
    }
  }, [shipped]);

  const onPickFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    setFirmware({ name: file.name, bytes: new Uint8Array(buffer), shipped: false });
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
            Written to <code>0x08000000</code>. Most people want the build below.
          </p>

          <div className="mt-4 rounded-lg border border-[color:var(--line)] bg-[color:var(--bg-soft)] p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[15px] font-semibold text-[color:var(--ink)]">
                The build this site ships
              </span>
              {shipped && (
                <span className="font-mono text-xs text-[color:var(--ink-soft)]">
                  {(shipped.bytes / 1024).toFixed(1)} KB
                  {shipped.committedIn ? ` · committed in ${shipped.committedIn}` : ""}
                </span>
              )}
            </div>

            {shipped && (
              <p className="mt-2 break-all font-mono text-xs leading-relaxed text-[color:var(--ink-soft)]">
                SHA-256 {shipped.sha256}
              </p>
            )}

            {shippedError ? (
              <p className="mt-3 text-sm leading-relaxed text-[color:var(--ink-soft)]">
                {shippedError}
              </p>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-[color:var(--ink-soft)]">
                Checked against that hash after it downloads, so a truncated or substituted file is
                caught here rather than on the board.
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onUseShipped}
                disabled={!!shippedError}
                className="rounded-full bg-[color:var(--ink)] px-5 py-2.5 text-sm font-semibold text-[color:var(--bg)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Use this build
              </button>
              {firmware?.shipped && (
                <span className="font-mono text-sm text-[color:var(--ink-soft)]">
                  Selected — {(firmware.bytes.byteLength / 1024).toFixed(1)} KB
                </span>
              )}
            </div>
          </div>

          <details className="mt-4">
            <summary className="cursor-pointer text-sm text-[color:var(--ink-soft)]">
              Flash a custom build
            </summary>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[color:var(--ink-soft)]">
              A <code>.bin</code> you built yourself from <code>stm/emwaver-firmware</code> — for
              testing firmware that has not shipped yet.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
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
              {firmware && !firmware.shipped && (
                <span className="font-mono text-sm text-[color:var(--ink-soft)]">
                  {firmware.name} — {(firmware.bytes.byteLength / 1024).toFixed(1)} KB
                </span>
              )}
            </div>
          </details>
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
