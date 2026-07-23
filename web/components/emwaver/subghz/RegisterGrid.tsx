"use client";

/*
 * RegisterGrid — the full CC1101 register map as an editable hex tile grid.
 *
 * CONFIG (0x00–0x2E) tiles are tap-to-edit (writeReg + read-back); STATUS
 * (0x30–0x3D) and PATABLE tiles are read-only. Init runs apply_defaults,
 * Read-all pulls the whole map (chunked, with a progress meter), and the VERSION
 * probe asserts 0x14. Register names + ordering come from cc1101.ts so this grid
 * and the pure library never drift.
 */

import React from "react";

import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { createCc1101Device } from "@/lib/emwaver/subghz/cc1101Device.ts";
import {
  CC1101_CONFIG_REGISTERS,
  CC1101_STATUS_REGISTERS,
  CC1101_PA_TABLE_SIZE,
  CC1101_PATABLE_ADDR,
  registerAddress,
  toHexByte,
} from "@/lib/emwaver/subghz/cc1101.ts";

interface EditState {
  name: string;
  addr: number;
  value: string;
}

export function RegisterGrid() {
  const air = useAir();
  const connected = air.status === "connected";
  const dev = React.useMemo(
    () => createCc1101Device({ command: air.command, sendText: air.sendText }),
    [air.command, air.sendText],
  );

  const [config, setConfig] = React.useState<Record<number, number>>({});
  const [status, setStatus] = React.useState<Record<number, number>>({});
  const [patable, setPatable] = React.useState<number[]>([]);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = React.useState<null | "init" | "read" | "probe" | "write">(null);
  const [edit, setEdit] = React.useState<EditState | null>(null);
  const [version, setVersion] = React.useState<{ value: number; ok: boolean } | null>(null);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const hasData = Object.keys(config).length > 0 || Object.keys(status).length > 0;

  const onReadAll = React.useCallback(async () => {
    setNotice(null);
    setBusy("read");
    setProgress({ done: 0, total: 1 });
    try {
      const dump = await dev.readAllRegisters((done, total) => setProgress({ done, total }));
      setConfig(dump.config);
      setStatus(dump.status);
      setPatable(dump.patable);
      setNotice({ kind: "ok", text: "Register map read." });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }, [dev]);

  const onInit = React.useCallback(async () => {
    setNotice(null);
    setBusy("init");
    try {
      await dev.applyDefaults();
      setNotice({ kind: "ok", text: "apply_defaults written. Read-all to refresh the grid." });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }, [dev]);

  const onProbe = React.useCallback(async () => {
    setNotice(null);
    setBusy("probe");
    try {
      const value = await dev.probeVersion();
      setVersion({ value, ok: value === 0x14 });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }, [dev]);

  const onApplyEdit = React.useCallback(async () => {
    if (!edit) return;
    const parsed = parseInt(edit.value, 16);
    if (!Number.isFinite(parsed) || !/^[0-9a-fA-F]{1,2}$/.test(edit.value.trim())) {
      setNotice({ kind: "err", text: "Enter a hex byte 00–FF." });
      return;
    }
    setBusy("write");
    try {
      await dev.writeReg(edit.addr, parsed & 0xff);
      const confirm = await dev.readReg(edit.addr);
      setConfig((c) => ({ ...c, [edit.addr]: confirm }));
      setEdit(null);
      setNotice({ kind: "ok", text: `${edit.name} = 0x${toHexByte(confirm)}` });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }, [dev, edit]);

  const cell = (addr: number, map: Record<number, number>): string =>
    addr in map ? toHexByte(map[addr]) : "--";

  return (
    <div className="air-reg">
      <div className="air-reg__toolbar">
        <button type="button" className="air-btn air-btn--sm" disabled={!connected || busy !== null} onClick={onInit}>
          {busy === "init" ? "Init…" : "Init (defaults)"}
        </button>
        <button
          type="button"
          className="air-btn air-btn--sm air-btn--primary"
          disabled={!connected || busy !== null}
          onClick={onReadAll}
        >
          {busy === "read" ? "Reading…" : "Read all"}
        </button>
        <button type="button" className="air-btn air-btn--sm" disabled={!connected || busy !== null} onClick={onProbe}>
          {busy === "probe" ? "Probing…" : "VERSION probe"}
        </button>
        {version && (
          <span className={`air-chip air-chip--sm ${version.ok ? "air-reg__ver--ok" : "air-reg__ver--warn"}`}>
            <span className={`air-led ${version.ok ? "air-led--on" : "air-led--wait"}`} />
            VERSION 0x{toHexByte(version.value)} {version.ok ? "· CC1101" : "· expected 0x14"}
          </span>
        )}
      </div>

      {progress && (
        <div className="air-reg__progress">
          <div className="air-meter">
            <div
              className="air-meter__fill"
              style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
            />
          </div>
          <span className="air-reg__progress-txt">
            {progress.done} / {progress.total}
          </span>
        </div>
      )}

      {/* CONFIG */}
      <div className="air-reg__section-title">CONFIG · 0x00–0x2E · tap to edit</div>
      <div className="air-reg__grid">
        {CC1101_CONFIG_REGISTERS.map((name) => {
          const addr = registerAddress(name);
          return (
            <button
              key={name}
              type="button"
              className="air-reg__tile"
              disabled={!connected || busy !== null}
              onClick={() => setEdit({ name, addr, value: addr in config ? toHexByte(config[addr]) : "" })}
            >
              <span className="air-reg__tile-k">{name}</span>
              <span className="air-reg__tile-v">{cell(addr, config)}</span>
              <span className="air-reg__tile-a">0x{toHexByte(addr)}</span>
            </button>
          );
        })}
      </div>

      {/* STATUS */}
      <div className="air-reg__section-title">STATUS · 0x30–0x3D · read-only</div>
      <div className="air-reg__grid">
        {CC1101_STATUS_REGISTERS.map((name) => {
          const addr = registerAddress(name);
          return (
            <div key={name} className="air-reg__tile air-reg__tile--ro">
              <span className="air-reg__tile-k">{name}</span>
              <span className="air-reg__tile-v">{cell(addr, status)}</span>
              <span className="air-reg__tile-a">0x{toHexByte(addr)}</span>
            </div>
          );
        })}
      </div>

      {/* PATABLE */}
      <div className="air-reg__section-title">PATABLE · 0x3E · read-only</div>
      <div className="air-reg__grid">
        {Array.from({ length: CC1101_PA_TABLE_SIZE }, (_, i) => (
          <div key={i} className="air-reg__tile air-reg__tile--ro">
            <span className="air-reg__tile-k">PA[{i}]</span>
            <span className="air-reg__tile-v">{i < patable.length ? toHexByte(patable[i]) : "--"}</span>
            <span className="air-reg__tile-a">0x{toHexByte(CC1101_PATABLE_ADDR)}</span>
          </div>
        ))}
      </div>

      {!hasData && !progress && (
        <div className="air-note">Read-all to populate the grid, or Init to write the default config block first.</div>
      )}

      {/* Inline editor */}
      {edit && (
        <div className="air-reg__editor">
          <span className="air-reg__editor-label">
            Edit {edit.name} <em>(0x{toHexByte(edit.addr)})</em>
          </span>
          <input
            className="air-input air-reg__editor-input"
            autoFocus
            value={edit.value}
            placeholder="00"
            maxLength={2}
            onChange={(e) => setEdit({ ...edit, value: e.target.value.replace(/[^0-9a-fA-F]/g, "") })}
            onKeyDown={(e) => {
              if (e.key === "Enter") void onApplyEdit();
              if (e.key === "Escape") setEdit(null);
            }}
          />
          <button type="button" className="air-btn air-btn--sm air-btn--primary" disabled={busy === "write"} onClick={onApplyEdit}>
            {busy === "write" ? "Writing…" : "Write"}
          </button>
          <button type="button" className="air-btn air-btn--sm" onClick={() => setEdit(null)}>
            Cancel
          </button>
        </div>
      )}

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
