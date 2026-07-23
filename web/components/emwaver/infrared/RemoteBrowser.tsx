"use client";

/*
 * RemoteBrowser — browse the crowd-sourced IRDB remote database through the Node
 * IR API and pull codes into the active remote. The drill-down is:
 *
 *   brand (639, searchable)  → /api/ir/brands
 *   device type              → /api/ir/devices?brand=
 *   code file (device,sub)   → /api/ir/codes?brand=&type=
 *   codes (buttons)          → /api/ir/codes?brand=&type=&device=&sub=
 *
 * Each code row becomes an IRDB RemoteButton (protocol + device/subdevice/
 * function). Add one key, or import a whole code file as a fresh remote.
 */

import React from "react";

import type { RemoteButton } from "@/lib/emwaver/infrared/remotes.ts";

interface CodeFile {
  device: string;
  subdevice: string;
  file: string;
}

interface CodeRow {
  functionName: string;
  protocol: string;
  device: string;
  subdevice: string;
  function: string;
}

export interface RemoteBrowserProps {
  /** Append one IRDB code to the active remote. */
  onAddCode: (button: RemoteButton) => void;
  /** Replace the active remote with an imported code file's buttons. */
  onImport: (name: string, buttons: RemoteButton[]) => void;
}

function codeToButton(row: CodeRow): RemoteButton {
  return {
    label: row.functionName || row.function,
    kind: "irdb",
    protocol: row.protocol,
    device: row.device,
    subdevice: row.subdevice,
    function: row.function,
  };
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`request failed (${res.status})`);
  return (await res.json()) as T;
}

export function RemoteBrowser({ onAddCode, onImport }: RemoteBrowserProps) {
  const [brands, setBrands] = React.useState<string[] | null>(null);
  const [brandsError, setBrandsError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");

  const [brand, setBrand] = React.useState<string | null>(null);
  const [types, setTypes] = React.useState<string[] | null>(null);
  const [type, setType] = React.useState<string | null>(null);
  const [files, setFiles] = React.useState<CodeFile[] | null>(null);
  const [file, setFile] = React.useState<CodeFile | null>(null);
  const [codes, setCodes] = React.useState<CodeRow[] | null>(null);

  const [loading, setLoading] = React.useState<null | "types" | "files" | "codes">(null);
  const [error, setError] = React.useState<string | null>(null);

  // Brands (once).
  React.useEffect(() => {
    let live = true;
    getJson<{ brands: string[] }>("/api/ir/brands")
      .then((j) => live && setBrands(Array.isArray(j.brands) ? j.brands : []))
      .catch(() => live && setBrandsError("Couldn't reach the IRDB library."));
    return () => {
      live = false;
    };
  }, []);

  const filteredBrands = React.useMemo(() => {
    if (!brands) return [];
    const q = query.trim().toLowerCase();
    const list = q ? brands.filter((b) => b.toLowerCase().includes(q)) : brands;
    return list.slice(0, 120);
  }, [brands, query]);

  const selectBrand = React.useCallback(async (b: string) => {
    setBrand(b);
    setType(null);
    setFiles(null);
    setFile(null);
    setCodes(null);
    setTypes(null);
    setError(null);
    setLoading("types");
    try {
      const j = await getJson<{ deviceTypes: string[] }>(`/api/ir/devices?brand=${encodeURIComponent(b)}`);
      setTypes(Array.isArray(j.deviceTypes) ? j.deviceTypes : []);
    } catch {
      setError("Couldn't load device types for that brand.");
    } finally {
      setLoading(null);
    }
  }, []);

  const selectType = React.useCallback(
    async (t: string) => {
      if (!brand) return;
      setType(t);
      setFile(null);
      setCodes(null);
      setFiles(null);
      setError(null);
      setLoading("files");
      try {
        const j = await getJson<{ files: CodeFile[] }>(
          `/api/ir/codes?brand=${encodeURIComponent(brand)}&type=${encodeURIComponent(t)}`,
        );
        setFiles(Array.isArray(j.files) ? j.files : []);
      } catch {
        setError("Couldn't load code files for that device type.");
      } finally {
        setLoading(null);
      }
    },
    [brand],
  );

  const selectFile = React.useCallback(
    async (f: CodeFile) => {
      if (!brand || !type) return;
      setFile(f);
      setCodes(null);
      setError(null);
      setLoading("codes");
      try {
        const url =
          `/api/ir/codes?brand=${encodeURIComponent(brand)}&type=${encodeURIComponent(type)}` +
          `&device=${encodeURIComponent(f.device)}&sub=${encodeURIComponent(f.subdevice)}`;
        const j = await getJson<{ codes: CodeRow[] }>(url);
        setCodes(Array.isArray(j.codes) ? j.codes : []);
      } catch {
        setError("Couldn't load codes for that remote.");
      } finally {
        setLoading(null);
      }
    },
    [brand, type],
  );

  const importAll = React.useCallback(() => {
    if (!codes || codes.length === 0 || !brand || !type) return;
    const subLabel = file && file.subdevice !== "-1" ? `/${file.subdevice}` : "";
    const name = `${brand} ${type} ${file?.device ?? ""}${subLabel}`.trim();
    onImport(name, codes.map(codeToButton));
  }, [codes, brand, type, file, onImport]);

  return (
    <div className="air-ir-browser">
      {/* Column 1 — brands */}
      <div className="air-ir-browser__col">
        <div className="air-ir-browser__col-head">Brand</div>
        <input
          className="air-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={brands ? `Search ${brands.length} brands…` : "Loading…"}
          disabled={!brands}
        />
        <div className="air-ir-browser__list">
          {brandsError ? (
            <div className="air-ir-browser__msg">{brandsError}</div>
          ) : !brands ? (
            <div className="air-ir-browser__msg">Loading brands…</div>
          ) : filteredBrands.length === 0 ? (
            <div className="air-ir-browser__msg">No brands match “{query}”.</div>
          ) : (
            filteredBrands.map((b) => (
              <button
                key={b}
                type="button"
                className="air-ir-browser__item"
                data-active={brand === b}
                onClick={() => void selectBrand(b)}
              >
                {b}
              </button>
            ))
          )}
        </div>
      </div>

      {/* Column 2 — device types */}
      <div className="air-ir-browser__col">
        <div className="air-ir-browser__col-head">Device type</div>
        <div className="air-ir-browser__list">
          {!brand ? (
            <div className="air-ir-browser__msg">Pick a brand.</div>
          ) : loading === "types" ? (
            <div className="air-ir-browser__msg">Loading…</div>
          ) : !types || types.length === 0 ? (
            <div className="air-ir-browser__msg">No device types.</div>
          ) : (
            types.map((t) => (
              <button
                key={t}
                type="button"
                className="air-ir-browser__item"
                data-active={type === t}
                onClick={() => void selectType(t)}
              >
                {t}
              </button>
            ))
          )}
        </div>
      </div>

      {/* Column 3 — code files */}
      <div className="air-ir-browser__col">
        <div className="air-ir-browser__col-head">Remote</div>
        <div className="air-ir-browser__list">
          {!type ? (
            <div className="air-ir-browser__msg">Pick a device type.</div>
          ) : loading === "files" ? (
            <div className="air-ir-browser__msg">Loading…</div>
          ) : !files || files.length === 0 ? (
            <div className="air-ir-browser__msg">No code files.</div>
          ) : (
            files.map((f) => (
              <button
                key={f.file}
                type="button"
                className="air-ir-browser__item"
                data-active={file?.file === f.file}
                onClick={() => void selectFile(f)}
              >
                dev {f.device}
                {f.subdevice !== "-1" ? ` · sub ${f.subdevice}` : ""}
              </button>
            ))
          )}
        </div>
      </div>

      {/* Column 4 — codes / buttons */}
      <div className="air-ir-browser__col air-ir-browser__col--wide">
        <div className="air-ir-browser__col-head">
          Buttons
          {codes && codes.length > 0 && (
            <button type="button" className="air-btn air-btn--xs" onClick={importAll}>
              Import all as remote
            </button>
          )}
        </div>
        <div className="air-ir-browser__list">
          {error ? (
            <div className="air-ir-browser__msg">{error}</div>
          ) : !file ? (
            <div className="air-ir-browser__msg">Pick a remote to list its buttons.</div>
          ) : loading === "codes" ? (
            <div className="air-ir-browser__msg">Loading codes…</div>
          ) : !codes || codes.length === 0 ? (
            <div className="air-ir-browser__msg">No codes in that file.</div>
          ) : (
            codes.map((row, i) => (
              <div key={`${row.functionName}-${i}`} className="air-ir-browser__code">
                <div className="air-ir-browser__code-main">
                  <span className="air-ir-browser__code-name">{row.functionName || row.function}</span>
                  <span className="air-ir-browser__code-meta">
                    {row.protocol} · D{row.device}
                    {row.subdevice !== "-1" ? `/S${row.subdevice}` : ""}/F{row.function}
                  </span>
                </div>
                <button
                  type="button"
                  className="air-btn air-btn--xs"
                  onClick={() => onAddCode(codeToButton(row))}
                >
                  Add
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
