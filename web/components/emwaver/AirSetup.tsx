"use client";

import React from "react";

import { SerialTerminal, type SerialTerminalHandle } from "@/components/emwaver/SerialTerminal";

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
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const supported = mounted && typeof navigator !== "undefined" && "serial" in navigator;

  const terminalRef = React.useRef<SerialTerminalHandle>(null);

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
  const idCaptureRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const host = window.location.hostname;
    if (host && host !== "localhost" && host !== "127.0.0.1") {
      setRelayUrl(`ws://${host}:3922`);
    }
  }, []);

  const onTerminalLine = React.useCallback((line: string) => {
    const m = line.match(/^OK\s+air-[0-9a-f]{6}$/i);
    if (m) {
      idCaptureRef.current = m[0].slice(3);
      setDeviceId(m[0].slice(3));
    }
  }, []);

  const provision = React.useCallback(async () => {
    const handle = terminalRef.current;
    if (!handle || !handle.isConnected()) {
      setProvError("Connect the serial terminal first.");
      setProvState("error");
      return;
    }
    setProvState("working");
    setProvError(null);
    setDeviceId(null);
    idCaptureRef.current = null;
    try {
      await handle.send("id");
      await new Promise((r) => setTimeout(r, 300));
      const id = idCaptureRef.current;
      if (!id) {
        setProvError("Could not read device id — check the serial output.");
        setProvState("error");
        return;
      }

      const relay = relayUrl.trim();
      const cmd = relay
        ? `wifi provision --ssid=${ssid} --password=${password} --relay=${relay}`
        : `wifi provision --ssid=${ssid} --password=${password}`;
      await handle.send(cmd);
      await new Promise((r) => setTimeout(r, 500));

      await handle.send("reset");
      setProvState("done");
    } catch (e) {
      setProvError(e instanceof Error ? e.message : String(e));
      setProvState("error");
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
          Connect the Air over the CH340K USB port. The auto-reset circuit handles download mode
          automatically — no BOOT/RESET button dance. Click Flash, pick the serial port, and the
          EMWaver Air image is written over Web Serial.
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

      {/* Stage 2: Provision + serial terminal */}
      <section className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--surface-3)] p-5">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--ink)] text-xs font-bold text-[color:var(--paper)]">
            2
          </span>
          <h2 className="text-sm font-semibold text-[color:var(--ink)]">Provision Wi-Fi &amp; relay</h2>
        </div>
        <p className="mt-2 text-[13px] leading-6 text-[color:var(--ink-dim)]">
          After flashing, the device boots into the firmware and the CH340K serial port carries
          ESP_LOG output and text commands. Connect the serial terminal below, enter your Wi-Fi
          credentials and relay URL, then click Provision. The commands run as text over the same
          USB cable — you can see the full exchange in the terminal.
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
            {provState === "working" ? "Provisioning…" : "Provision over serial"}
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

        <div className="mt-5">
          <h3 className="mb-2 text-xs font-semibold text-[color:var(--ink-dim)]">
            Serial terminal — device logs &amp; commands
          </h3>
          <SerialTerminal ref={terminalRef} onLine={onTerminalLine} />
        </div>
      </section>
    </div>
  );
}
