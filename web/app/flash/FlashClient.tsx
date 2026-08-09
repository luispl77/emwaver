"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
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
   * which necessarily precedes it (firmware/README.md). Labelled that way
   * wherever it is shown so the two are never conflated.
   */
  committedIn: string | null;
};

/**
 * Both files are generated at build time by scripts/copy-firmware.mjs from the
 * committed firmware/emwaver.bin. If they are missing the build should already
 * have failed, so a fetch error here means a deploy problem, not a normal state.
 */
const FIRMWARE_URL = "/firmware/emwaver.bin";
const MANIFEST_URL = "/firmware/emwaver.json";

const SUPPLY_FAILED =
  "This site could not supply its firmware image. You can still flash a build of your own.";

async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** A collapsed answer — true, occasionally vital, needed by almost nobody. */
function Aside({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group border-b border-[color:var(--line)] py-3">
      <summary className="cursor-pointer list-none text-sm font-medium text-[color:var(--ink)] transition hover:opacity-80">
        <span className="mr-2 inline-block text-[color:var(--ink-dim)] transition group-open:rotate-90">
          ›
        </span>
        {title}
      </summary>
      <div className="mt-3 space-y-3 pl-5 text-sm leading-relaxed text-[color:var(--ink-dim)]">
        {children}
      </div>
    </details>
  );
}

export function FlashClient() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState<FlashProgress | null>(null);
  const [shipped, setShipped] = useState<Shipped | null>(null);
  const [shippedError, setShippedError] = useState(false);
  const [custom, setCustom] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // WebUSB support is a client-only fact. Computing it during render made the
  // server emit one tree and the browser hydrate a different one — React #418,
  // which is what left the page throwing in the console. useSyncExternalStore
  // is the primitive for exactly this: the server snapshot is null ("not known
  // yet"), so SSR and the first client paint agree, and the real value arrives
  // without a setState-in-effect cascade.
  const supported = useSyncExternalStore<boolean | null>(
    () => () => {},          // support does not change for the life of the page
    () => isWebUsbAvailable(),
    () => null,
  );
  const busy = phase === "flashing";

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(MANIFEST_URL, { cache: "no-cache" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as Shipped;
        if (!cancelled) setShipped(data);
      } catch {
        if (!cancelled) setShippedError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Fetch the served build and check it against its published hash. */
  const loadShipped = useCallback(async (): Promise<Uint8Array> => {
    const response = await fetch(FIRMWARE_URL, { cache: "no-cache" });
    if (!response.ok) throw new DfuError(SUPPLY_FAILED);
    const bytes = new Uint8Array(await response.arrayBuffer());

    // Catch a truncated or substituted file here rather than on the board.
    if (shipped?.sha256) {
      const actual = await sha256Hex(bytes);
      if (actual && actual !== shipped.sha256) {
        throw new DfuError(
          "The firmware this site served does not match its published SHA-256, so it was not used. Reload, or flash a build of your own.",
        );
      }
    }
    return bytes;
  }, [shipped]);

  const run = useCallback(async (getBytes: () => Promise<Uint8Array>) => {
    setPhase("flashing");
    setMessage("");
    setProgress(null);

    try {
      const bytes = await getBytes();
      const device = await requestDfuDevice();

      if (!isInDfuMode(device)) {
        throw new DfuError(
          "That board is running its application, not the bootloader. Put it in Update Mode first, then try again.",
        );
      }

      const result = await flashFirmware(device, bytes, setProgress);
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
  }, []);

  const onPickFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    setCustom({ name: file.name, bytes: new Uint8Array(buffer) });
    setPhase("idle");
    setMessage("");
    setProgress(null);
  }, []);

  const percent = progress && progress.total > 0
    ? Math.round((progress.written / progress.total) * 100)
    : 0;

  return (
    <div className="mt-10">
      {/* The action. One button, and what it will write. */}
      <button
        type="button"
        onClick={() => run(loadShipped)}
        disabled={supported === false || shippedError || busy}
        className="w-full rounded-2xl bg-[color:var(--ink)] px-6 py-5 text-left transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <span className="block text-lg font-semibold text-[color:var(--paper)]">
          {busy ? "Flashing…" : "Flash this board"}
        </span>
        <span className="mt-1 block font-mono text-xs text-[color:var(--paper)] opacity-70">
          {shippedError
            ? "firmware unavailable"
            : shipped
              ? `emwaver.bin · ${(shipped.bytes / 1024).toFixed(1)} KB${shipped.committedIn ? ` · ${shipped.committedIn}` : ""}`
              : "loading…"}
        </span>
      </button>

      {supported === false && (
        <p className="mt-3 text-sm leading-relaxed text-[color:var(--ink-dim)]">
          Needs Chrome or Edge, on a desktop or an Android phone. An iPhone cannot do this — Safari
          and iOS do not give web pages access to USB.
        </p>
      )}

      {shippedError && (
        <p className="mt-3 text-sm leading-relaxed text-[color:var(--ink-dim)]">{SUPPLY_FAILED}</p>
      )}

      {/* Progress and outcome stay loud — this part was already working. */}
      {progress && busy && (
        <div className="mt-6">
          <div className="flex items-baseline justify-between">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--ink-dim)]">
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
          className={`mt-6 rounded-lg border p-5 ${
            phase === "error"
              ? "border-red-500/40 bg-red-500/5"
              : "border-[color:var(--line)] bg-[color:var(--surface)]"
          }`}
        >
          <p className="text-[15px] leading-relaxed text-[color:var(--ink)]">{message}</p>
        </div>
      )}

      {/* Everything else, out of the way until it is wanted. */}
      <div className="mt-10">
        <Aside title="Board not showing up?">
          <p>
            It has to be in Update Mode. In the app, open the terminal on the Home screen and run{" "}
            <code>dfu</code>.
          </p>
          <p>
            If the board is already dead and the app cannot see it, hold BOOT0 while plugging it in.
            Either way it appears as <code>0483:DF11</code> and stays there until it is flashed.
          </p>
        </Aside>

        <Aside title="On Windows">
          <p>
            You may need to bind the WinUSB driver to the board once, with Zadig. The ROM
            bootloader&rsquo;s descriptors are fixed and cannot advertise WinUSB for themselves.
          </p>
        </Aside>

        <Aside title="Flash a custom build">
          <p>
            A <code>.bin</code> you built from <code>stm/emwaver-firmware</code> — for firmware that
            has not shipped yet. Written to <code>0x08000000</code>, same as the button above.
          </p>
          <input ref={fileInput} type="file" accept=".bin" onChange={onPickFile} className="hidden" />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="rounded-full border border-[color:var(--line)] px-4 py-2 text-sm font-semibold text-[color:var(--ink)] transition hover:border-[color:var(--ink)]"
            >
              Choose file
            </button>
            {custom && (
              <button
                type="button"
                onClick={() => run(async () => custom.bytes)}
                disabled={supported === false || busy}
                className="rounded-full bg-[color:var(--ink)] px-4 py-2 text-sm font-semibold text-[color:var(--paper)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Flash {custom.name}
              </button>
            )}
          </div>
        </Aside>

        <Aside title="Verify the download">
          <p>
            The button above re-hashes the firmware after it downloads and refuses to write it if it
            does not match. You can check the same value yourself:
          </p>
          {shipped ? (
            <p className="break-all font-mono text-xs">SHA-256 {shipped.sha256}</p>
          ) : (
            <p>The manifest did not load, so there is no hash to show.</p>
          )}
          <p>
            {shipped?.committedIn ? (
              <>
                The image in this deploy was committed in <code>{shipped.committedIn}</code> — which
                is not the commit it was built from; that one necessarily precedes it.{" "}
              </>
            ) : null}
            <Link href="/docs/tutorials/flashing/" className="underline underline-offset-4">
              The flashing tutorial
            </Link>{" "}
            covers the rest.
          </p>
        </Aside>
      </div>
    </div>
  );
}
