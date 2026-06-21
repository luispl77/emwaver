"use client";

import React from "react";

import { AirModal } from "@/components/emwaver/air/AirModal";
import type { AppClient } from "@/runtime/src/app-client.ts";
import {
  OTA_PHASE_DONE,
  OTA_PHASE_ERROR,
  parseTextResponse,
} from "@/runtime/src/protocol.ts";

type OtaState = "idle" | "checking" | "ready" | "uptodate" | "updating" | "rebooting" | "done" | "error";

interface FwVersion {
  major: number;
  minor: number;
  patch: number;
}
interface OtaDescriptor {
  path: string;
  size: number;
  sha256: string;
}
interface AirManifest {
  version?: FwVersion;
  ota?: OtaDescriptor;
}

const FIRMWARE_BASE = "/firmware/air";
// Stream the image in bounded 1 KiB chunks, credit-paced by the device's
// ota-progress acks — never buffer the whole image on the wire. Mirrors the
// transmit ring window; OTA_WINDOW bytes may be in flight at once.
const OTA_CHUNK = 1024;
const OTA_WINDOW = 8 * 1024;

function fmtVersion(v: FwVersion | null): string {
  return v ? `${v.major}.${v.minor}.${v.patch}` : "—";
}

/** Compare two versions; >0 if a is newer than b. */
function cmpVersion(a: FwVersion, b: FwVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

/**
 * OTA firmware update over the live relay link — the primary update path (USB
 * Flash is recovery). Reads the device's running fwver, compares it to the
 * bundled manifest, and on confirm streams the app image in bounded chunks
 * (ota-data 0x06), paced by the device's ota-progress acks. The device verifies
 * the SHA and flips the A/B boot slot; a failed self-test rolls back.
 */
export function OtaModal({
  open,
  onClose,
  getClient,
  paired,
}: {
  open: boolean;
  onClose: () => void;
  getClient: () => AppClient | null;
  paired: boolean;
}) {
  const [state, setState] = React.useState<OtaState>("idle");
  const [deviceVersion, setDeviceVersion] = React.useState<FwVersion | null>(null);
  const [latest, setLatest] = React.useState<FwVersion | null>(null);
  const [pct, setPct] = React.useState(0);
  const [log, setLog] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const logRef = React.useRef<HTMLPreElement | null>(null);
  const manifestRef = React.useRef<AirManifest | null>(null);

  const append = React.useCallback((line: string) => {
    setLog((prev) => [...prev.slice(-200), line]);
  }, []);

  React.useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  // Read the device's running version (3 bytes via `fwver`) and the bundled
  // manifest, then decide whether an update is available.
  const check = React.useCallback(async () => {
    const client = getClient();
    if (!client) {
      setError("Connect to the device over the relay first.");
      setState("error");
      return;
    }
    setState("checking");
    setError(null);
    setLog([]);
    setPct(0);
    try {
      const reply = await client.sendText("fwver", 5000);
      const r = parseTextResponse(reply);
      if (!r.ok || r.payload.length < 3) {
        throw new Error("device did not report a version (old firmware?)");
      }
      const dev: FwVersion = { major: r.payload[0], minor: r.payload[1], patch: r.payload[2] };
      setDeviceVersion(dev);
      append(`device firmware: ${fmtVersion(dev)}`);

      const manifest = (await (await fetch(`${FIRMWARE_BASE}/manifest.json`, { cache: "no-store" })).json()) as AirManifest;
      manifestRef.current = manifest;
      const ver = manifest.version ?? null;
      setLatest(ver);
      if (!ver || !manifest.ota) {
        throw new Error("no OTA payload in the firmware manifest (run gen-air-firmware.mjs)");
      }
      append(`bundled firmware: ${fmtVersion(ver)} (${manifest.ota.size} bytes)`);
      if (cmpVersion(ver, dev) > 0) {
        setState("ready");
      } else {
        setState("uptodate");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  }, [append, getClient]);

  // Auto-check when opened with a live link.
  React.useEffect(() => {
    if (open && paired && state === "idle") void check();
  }, [open, paired, state, check]);

  const update = React.useCallback(async () => {
    const client = getClient();
    const manifest = manifestRef.current;
    if (!client || !manifest?.ota) return;
    const ota = manifest.ota;
    setState("updating");
    setError(null);
    setPct(0);
    try {
      append(`fetching image (${ota.size} bytes)…`);
      const res = await fetch(`${FIRMWARE_BASE}/${ota.path}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`missing OTA image: ${ota.path} (run gen-air-firmware.mjs)`);
      const image = new Uint8Array(await res.arrayBuffer());
      if (image.length !== ota.size) {
        throw new Error(`image size mismatch: got ${image.length}, manifest ${ota.size}`);
      }

      append("opening OTA session on the device…");
      const begin = parseTextResponse(
        await client.sendText(`ota begin --size=${ota.size} --sha256=${ota.sha256}`, 10000),
      );
      if (!begin.ok) throw new Error("device rejected ota begin (busy or no OTA slot)");

      // Credit-paced streaming: keep up to OTA_WINDOW bytes in flight, advanced
      // by the device's ota-progress acks. Never buffer the whole image on the
      // wire. A promise resolves on the final ack (received === size) or rejects
      // on an error phase.
      let sent = 0;
      await new Promise<void>((resolve, reject) => {
        const pump = () => {
          while (sent < image.length) {
            const inFlight = sent - received;
            if (inFlight >= OTA_WINDOW) break;
            const len = Math.min(OTA_CHUNK, image.length - sent, OTA_WINDOW - inFlight);
            client.sendOtaData(image.subarray(sent, sent + len));
            sent += len;
          }
        };
        let received = 0;
        client.onOtaProgress = (rcv, phase) => {
          received = rcv;
          if (phase === OTA_PHASE_ERROR) {
            reject(new Error(`device reported an OTA write error at ${rcv} bytes`));
            return;
          }
          setPct(Math.round((rcv / Math.max(image.length, 1)) * 100));
          if (rcv >= image.length || phase === OTA_PHASE_DONE) {
            resolve();
          } else {
            pump();
          }
        };
        pump();
      });
      client.onOtaProgress = undefined;
      setPct(100);
      append("image written; verifying + flipping boot slot…");

      // `ota end` verifies the SHA, sets the boot partition, and reboots into the
      // new slot. The device reboots before/while replying, so don't hard-require
      // an OK here.
      try {
        await client.sendText("ota end", 8000);
      } catch {
        /* device reboots into the new image; the reply may not arrive */
      }
      setState("rebooting");
      append("device rebooting into the new firmware…");
      append("self-test: it must re-reach the relay to confirm the image (else it rolls back).");
      setState("done");
    } catch (e) {
      getClient()?.sendText("ota abort", 4000).catch(() => {});
      const c = getClient();
      if (c) c.onOtaProgress = undefined;
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  }, [append, getClient]);

  // Reset to a fresh check each time the modal is reopened.
  React.useEffect(() => {
    if (!open) {
      setState("idle");
      setDeviceVersion(null);
      setLatest(null);
      setPct(0);
      setLog([]);
      setError(null);
    }
  }, [open]);

  const busy = state === "checking" || state === "updating" || state === "rebooting";

  return (
    <AirModal open={open} onClose={onClose} title="Update firmware" step="OTA">
      <p className="text-[13px] leading-6 text-[color:var(--air-dim)]">
        Over-the-air update over the relay link — the primary update path. The image streams to the
        Air&apos;s inactive A/B slot, the device verifies it and reboots; if the new firmware fails its
        self-test (re-reaching the relay) it rolls back automatically. USB Flash is the recovery path.
      </p>

      {!paired ? (
        <div className="air-callout mt-4">
          Connect to the device over the relay first — OTA runs over the live link.
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-[10px] border border-[color:var(--air-edge-soft)] bg-[color:var(--image-well)] p-3">
          <div className="air-eyebrow">Device</div>
          <div className="font-mono text-sm text-[color:var(--air-ink)]">{fmtVersion(deviceVersion)}</div>
        </div>
        <div className="rounded-[10px] border border-[color:var(--air-edge-soft)] bg-[color:var(--image-well)] p-3">
          <div className="air-eyebrow">Latest</div>
          <div className="font-mono text-sm text-[color:var(--air-ink)]">{fmtVersion(latest)}</div>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={check}
          disabled={!paired || busy}
          className="air-btn"
        >
          {state === "checking" ? "Checking…" : "Check for update"}
        </button>
        {state === "ready" ? (
          <button type="button" onClick={update} disabled={busy} className="air-btn air-btn--primary">
            Update to {fmtVersion(latest)}
          </button>
        ) : null}
        {state === "updating" ? (
          <span className="text-xs font-semibold text-[color:var(--air-cyan)]">Streaming… {pct}%</span>
        ) : null}
        {state === "uptodate" ? (
          <span className="flex items-center gap-2 text-xs font-semibold text-[color:var(--air-green)]">
            <span className="air-led air-led--on" /> up to date
          </span>
        ) : null}
        {state === "done" ? (
          <span className="flex items-center gap-2 text-xs font-semibold text-[color:var(--air-green)]">
            <span className="air-led air-led--on" /> update sent — device rebooting
          </span>
        ) : null}
      </div>

      {(state === "updating" || state === "rebooting") && (
        <div className="air-meter mt-4">
          <div className="air-meter__fill" style={{ width: `${pct}%` }} />
        </div>
      )}

      {error && (
        <div className="air-callout air-callout--err mt-4">
          <span className="font-semibold text-[color:var(--air-red)]">OTA error:</span> {error}
        </div>
      )}

      {log.length > 0 && (
        <pre
          ref={logRef}
          className="air-scroll mt-4 max-h-48 rounded-[10px] border border-[color:var(--air-edge-soft)] bg-[color:var(--image-well)] p-3 text-[11px] leading-5 text-[color:var(--air-dim)]"
        >
          {log.join("\n")}
        </pre>
      )}
    </AirModal>
  );
}
