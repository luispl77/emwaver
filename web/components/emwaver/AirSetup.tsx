"use client";

import React from "react";

import { SerialClient } from "@/runtime/src/serial-client.ts";
import { provisionWifi, readDeviceId, rebootDevice } from "@/runtime/src/provision.ts";

type FlashState = "idle" | "flashing" | "done" | "error";
type ProvState = "idle" | "working" | "done" | "error";

interface ManifestPart {
  path: string;
  offset: number;
}
interface AirManifest {
  parts: ManifestPart[];
}

const FIRMWARE_BASE = "/firmware/air";

export function AirSetup() {
  // Web Serial support can only be read in the browser; defer until mounted so
  // the static prerender and first client render agree (no hydration mismatch).
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const supported = mounted && SerialClient.isSupported();

  // ---- Flash stage ----
  const [flashState, setFlashState] = React.useState<FlashState>("idle");
  const [flashLog, setFlashLog] = React.useState<string[]>([]);
  const [flashPct, setFlashPct] = React.useState(0);
  const [flashError, setFlashError] = React.useState<string | null>(null);

  const appendFlashLog = React.useCallback((line: string) => {
    setFlashLog((prev) => [...prev.slice(-200), line]);
  }, []);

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
          // Approximate overall progress by the current file's fraction.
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

  // ---- Provision stage ----
  const [ssid, setSsid] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [relayUrl, setRelayUrl] = React.useState("ws://127.0.0.1:3922");
  const [deviceId, setDeviceId] = React.useState<string | null>(null);
  const [provState, setProvState] = React.useState<ProvState>("idle");
  const [provError, setProvError] = React.useState<string | null>(null);

  React.useEffect(() => {
    // Prefill the relay host with the page host when it isn't localhost — the
    // device needs the dev machine's LAN IP, which is often where this is served.
    if (typeof window === "undefined") return;
    const host = window.location.hostname;
    if (host && host !== "localhost" && host !== "127.0.0.1") {
      setRelayUrl(`ws://${host}:3922`);
    }
  }, []);

  const provision = React.useCallback(async () => {
    setProvState("working");
    setProvError(null);
    setDeviceId(null);
    const client = new SerialClient();
    try {
      await client.open();
      const id = await readDeviceId(client);
      setDeviceId(id);
      await provisionWifi(client, { ssid, password, relayUrl: relayUrl.trim() || undefined });
      await rebootDevice(client);
      await client.close();
      setProvState("done");
    } catch (e) {
      setProvError(e instanceof Error ? e.message : String(e));
      setProvState("error");
      await client.close();
    }
  }, [ssid, password, relayUrl]);

  if (!mounted) {
    return (
      <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5 text-sm text-[color:var(--ink-dim)]">
        Loading setup tool…
      </div>
    );
  }

  if (!supported) {
    return (
      <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5 text-sm text-[color:var(--ink-dim)]">
        This setup tool needs the <span className="font-mono">Web Serial</span> API, available in
        Chromium-based browsers (Chrome, Edge) over <span className="font-mono">https</span> or{" "}
        <span className="font-mono">localhost</span>. Open this page in Chrome to flash and provision
        an EMWaver Air over USB.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Stage 1: Flash */}
      <section className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--ink)] text-xs font-bold text-[color:var(--paper)]">
            1
          </span>
          <h2 className="text-sm font-semibold text-[color:var(--ink)]">Flash firmware over USB</h2>
        </div>
        <p className="mt-2 text-[13px] leading-6 text-[color:var(--ink-dim)]">
          Connect the Air over USB and put it in download mode if needed (hold BOOT, tap RESET).
          Click Flash, pick the serial port, and the EMWaver Air image is written over Web Serial.
        </p>
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={flash}
            disabled={flashState === "flashing"}
            className="rounded-xl bg-[color:var(--ink)] px-4 py-2 text-sm font-semibold text-[color:var(--paper)] disabled:opacity-40"
          >
            {flashState === "flashing" ? `Flashing… ${flashPct}%` : flashState === "done" ? "Re-flash" : "Flash"}
          </button>
          {flashState === "done" && (
            <span className="text-xs font-semibold text-[color:var(--aqua)]">Firmware written ✓</span>
          )}
        </div>
        {flashError && (
          <div className="mt-3 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] p-3 text-xs text-[color:var(--ink)]">
            <span className="font-semibold">Flash error:</span> {flashError}
          </div>
        )}
        {flashLog.length > 0 && (
          <pre className="mt-3 max-h-40 overflow-auto rounded-xl border border-[color:var(--line)] bg-[color:var(--image-well)] p-3 font-mono text-[11px] leading-5 text-[color:var(--ink)]">
            {flashLog.join("\n")}
          </pre>
        )}
      </section>

      {/* Stage 2: Provision */}
      <section className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--ink)] text-xs font-bold text-[color:var(--paper)]">
            2
          </span>
          <h2 className="text-sm font-semibold text-[color:var(--ink)]">Provision Wi-Fi &amp; relay</h2>
        </div>
        <p className="mt-2 text-[13px] leading-6 text-[color:var(--ink-dim)]">
          After flashing, the device runs the firmware and exposes a USB-CDC serial port. Enter the
          Wi-Fi credentials and the relay URL; they&apos;re burned into NVS and the device reboots to
          dial the relay.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-semibold text-[color:var(--ink-dim)]">
            Wi-Fi SSID
            <input
              value={ssid}
              onChange={(e) => setSsid(e.target.value)}
              className="rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-2)] p-2 text-sm text-[color:var(--ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-[color:var(--ink-dim)]">
            Wi-Fi password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-2)] p-2 text-sm text-[color:var(--ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-[color:var(--ink-dim)] sm:col-span-2">
            Relay URL
            <input
              value={relayUrl}
              onChange={(e) => setRelayUrl(e.target.value)}
              className="rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-2)] p-2 font-mono text-xs text-[color:var(--ink)]"
            />
            <span className="text-[11px] font-normal text-[color:var(--ink-dim)]">
              Use your computer&apos;s LAN IP, not 127.0.0.1, so the device can reach the relay —
              e.g. <span className="font-mono">ws://192.168.1.42:3922</span>.
            </span>
          </label>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={provision}
            disabled={provState === "working" || !ssid}
            className="rounded-xl bg-[color:var(--ink)] px-4 py-2 text-sm font-semibold text-[color:var(--paper)] disabled:opacity-40"
          >
            {provState === "working" ? "Provisioning…" : "Connect over USB & provision"}
          </button>
          {deviceId && (
            <span className="text-xs font-semibold text-[color:var(--ink)]">
              Device id: <span className="font-mono text-[color:var(--aqua)]">{deviceId}</span>
            </span>
          )}
        </div>

        {provState === "done" && (
          <div className="mt-3 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] p-3 text-xs text-[color:var(--ink)]">
            Provisioned ✓ — the device is rebooting to join Wi-Fi and dial the relay. Open the{" "}
            <a href="/air" className="font-semibold underline">
              Air console
            </a>{" "}
            with device id <span className="font-mono">{deviceId}</span> to run blink.emw.
          </div>
        )}
        {provError && (
          <div className="mt-3 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] p-3 text-xs text-[color:var(--ink)]">
            <span className="font-semibold">Provision error:</span> {provError}
          </div>
        )}
      </section>
    </div>
  );
}
