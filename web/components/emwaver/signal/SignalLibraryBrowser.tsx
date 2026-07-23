"use client";

/*
 * SignalLibraryBrowser — the account-backed signal library for /air.
 *
 * Lists every saved signal in the user's workspace (signals/*.raw, *.txt, and
 * *.json remote descriptors), and lets you load one into the shared workspace
 * (handing the decoded buffer to the device context so it lands in the capture
 * plot and is ready to replay), rename, delete, or create a new signal from a
 * pasted signed-µs timing list. All I/O goes through clientFiles.ts; there is no
 * script engine involved.
 */

import React from "react";

import { useAir } from "@/lib/emwaver/device/AirDeviceProvider.tsx";
import { parseTimings, timingsToBytes } from "@/lib/emwaver/signal/timings.ts";
import {
  deleteWorkspaceFile,
  fetchWorkspace,
  readWorkspaceBytes,
  readWorkspaceText,
  renameWorkspaceFile,
  writeWorkspaceFile,
  type WorkspaceFile,
  type WorkspaceQuota,
} from "@/lib/emwaver/clientFiles.ts";

const LIBRARY_DIR = "signals";
const DEFAULT_TICK_US = 100;

/** base64 → bytes (for remote-JSON `raw` fields). */
function fromBase64(b64: string): Uint8Array | null {
  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Decode any signal file into a packed sample buffer.
 *   .raw  → raw packed bytes
 *   .txt  → signed-µs timings quantized at `tickUs`
 *   .json → { raw: base64 } | { timings: string|number[], tickUs? } remote shape
 */
async function decodeSignal(file: WorkspaceFile): Promise<Uint8Array | null> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".raw")) {
    return readWorkspaceBytes(file.path);
  }
  if (lower.endsWith(".txt")) {
    const text = await readWorkspaceText(file.path);
    return text === null ? null : timingsToBytes(parseTimings(text), DEFAULT_TICK_US, 1 << 20);
  }
  if (lower.endsWith(".json")) {
    const text = await readWorkspaceText(file.path);
    if (text === null) return null;
    try {
      const obj = JSON.parse(text) as {
        raw?: string;
        timings?: string | number[];
        tickUs?: number;
      };
      const tick = Number.isFinite(obj.tickUs) && (obj.tickUs as number) > 0 ? (obj.tickUs as number) : DEFAULT_TICK_US;
      if (typeof obj.raw === "string") return fromBase64(obj.raw);
      if (Array.isArray(obj.timings)) return timingsToBytes(obj.timings, tick, 1 << 20);
      if (typeof obj.timings === "string") return timingsToBytes(parseTimings(obj.timings), tick, 1 << 20);
    } catch {
      return null;
    }
  }
  return null;
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function SignalLibraryBrowser() {
  const air = useAir();
  const [files, setFiles] = React.useState<WorkspaceFile[] | null>(null);
  const [quota, setQuota] = React.useState<WorkspaceQuota | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [notice, setNotice] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [renameValue, setRenameValue] = React.useState("");
  const [busyPath, setBusyPath] = React.useState<string | null>(null);

  // New-signal composer.
  const [newName, setNewName] = React.useState("");
  const [newTimings, setNewTimings] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    const ws = await fetchWorkspace();
    if (!ws) {
      setFiles(null);
      setQuota(null);
      setLoading(false);
      return;
    }
    const prefix = `${LIBRARY_DIR}/`;
    const sigs = ws.files
      .filter((f) => {
        const l = f.name.toLowerCase();
        return f.path.startsWith(prefix) && (l.endsWith(".raw") || l.endsWith(".txt") || l.endsWith(".json"));
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    setFiles(sigs);
    setQuota(ws.quota);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const onLoad = React.useCallback(
    async (file: WorkspaceFile) => {
      setNotice(null);
      setBusyPath(file.path);
      try {
        const bytes = await decodeSignal(file);
        if (!bytes || bytes.length === 0) {
          setNotice({ kind: "err", text: `Could not decode ${file.name}.` });
          return;
        }
        air.loadSignal(file.path, bytes);
        setNotice({ kind: "ok", text: `Loaded ${file.name} into the workspace (${bytes.length} bytes).` });
      } finally {
        setBusyPath(null);
      }
    },
    [air],
  );

  const onDelete = React.useCallback(
    async (file: WorkspaceFile) => {
      setNotice(null);
      setBusyPath(file.path);
      try {
        const ok = await deleteWorkspaceFile(file.path);
        if (!ok) {
          setNotice({ kind: "err", text: `Could not delete ${file.name}.` });
          return;
        }
        setNotice({ kind: "ok", text: `Deleted ${file.name}.` });
        await refresh();
      } finally {
        setBusyPath(null);
      }
    },
    [refresh],
  );

  const startRename = React.useCallback((file: WorkspaceFile) => {
    setRenaming(file.path);
    setRenameValue(file.name);
  }, []);

  const commitRename = React.useCallback(
    async (file: WorkspaceFile) => {
      const nextName = renameValue.trim().replace(/[^a-zA-Z0-9._-]+/g, "_");
      if (!nextName || nextName === file.name) {
        setRenaming(null);
        return;
      }
      setBusyPath(file.path);
      try {
        const to = `${LIBRARY_DIR}/${nextName}`;
        const res = await renameWorkspaceFile(file.path, to);
        if (!res.ok) {
          setNotice({ kind: "err", text: res.error });
          return;
        }
        setNotice({ kind: "ok", text: `Renamed to ${nextName}.` });
        setRenaming(null);
        await refresh();
      } finally {
        setBusyPath(null);
      }
    },
    [renameValue, refresh],
  );

  const onCreate = React.useCallback(async () => {
    setNotice(null);
    const stem = newName.trim().replace(/[^a-zA-Z0-9._-]+/g, "_");
    if (!stem) {
      setNotice({ kind: "err", text: "Give the new signal a name." });
      return;
    }
    const pulses = parseTimings(newTimings);
    if (pulses.length === 0) {
      setNotice({ kind: "err", text: "Paste a signed-µs timing list (e.g. 500 -500 1000 -1000)." });
      return;
    }
    setCreating(true);
    try {
      const bytes = timingsToBytes(pulses, DEFAULT_TICK_US, 1 << 20);
      const raw = await writeWorkspaceFile(`${LIBRARY_DIR}/${stem}.raw`, bytes);
      if (!raw.ok) {
        setNotice({ kind: "err", text: raw.error });
        return;
      }
      const txt = await writeWorkspaceFile(`${LIBRARY_DIR}/${stem}.txt`, pulses.join(" "));
      if (!txt.ok) {
        setNotice({ kind: "err", text: txt.error });
        return;
      }
      setNotice({ kind: "ok", text: `Created ${stem}.raw + ${stem}.txt.` });
      setNewName("");
      setNewTimings("");
      await refresh();
    } finally {
      setCreating(false);
    }
  }, [newName, newTimings, refresh]);

  return (
    <div className="air-lib">
      <header className="air-lib__head">
        <div>
          <h1 className="air-lib__title">Signal Library</h1>
          <p className="air-lib__sub">
            Saved captures and remotes in your Continual workspace. Load one to drop it into the capture plot, ready to
            replay from either workspace.
          </p>
        </div>
        {quota && (
          <div className="air-lib__quota">
            {fmtBytes(quota.usedBytes)} / {fmtBytes(quota.maxBytes)} · {quota.fileCount}/{quota.maxFiles} files
          </div>
        )}
      </header>

      {air.loadedSignal && (
        <div className="air-callout air-callout--ok air-lib__loaded">
          Loaded in workspace: <b>{air.loadedSignal.name}</b> ({air.loadedSignal.bytes.length} bytes)
        </div>
      )}

      {notice && (
        <div className={`air-callout ${notice.kind === "ok" ? "air-callout--ok" : "air-callout--err"}`}>
          {notice.text}
        </div>
      )}

      <section className="air-lib__list-wrap">
        {loading ? (
          <div className="air-lib__empty">Loading your signals…</div>
        ) : files === null ? (
          <div className="air-lib__empty">Sign in to your Continual account to store and browse signals.</div>
        ) : files.length === 0 ? (
          <div className="air-lib__empty">
            No signals yet. Capture one in the Sub-GHz or Infrared workspace, or create one below.
          </div>
        ) : (
          <ul className="air-filelist">
            {files.map((file) => (
              <li key={file.path} className="air-filerow">
                {renaming === file.path ? (
                  <input
                    autoFocus
                    className="air-input air-filerow__main"
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void commitRename(file);
                      if (e.key === "Escape") setRenaming(null);
                    }}
                    onBlur={() => void commitRename(file)}
                  />
                ) : (
                  <button type="button" className="air-filerow__main" onClick={() => void onLoad(file)}>
                    <span className="air-filerow__name">{file.name}</span>
                    <span className="air-filerow__meta">{fmtBytes(file.size)}</span>
                  </button>
                )}
                <div className="air-filerow__actions">
                  <button
                    type="button"
                    className="air-btn air-btn--xs"
                    disabled={busyPath === file.path}
                    onClick={() => void onLoad(file)}
                  >
                    Load
                  </button>
                  <button
                    type="button"
                    className="air-btn air-btn--xs"
                    disabled={busyPath === file.path}
                    onClick={() => startRename(file)}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="air-btn air-btn--xs air-btn--danger"
                    disabled={busyPath === file.path}
                    onClick={() => void onDelete(file)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {files !== null && (
        <section className="air-lib__composer">
          <h2 className="air-lib__h2">New signal from timings</h2>
          <div className="air-capture__row">
            <label className="air-field-label air-capture__grow">
              Name
              <input
                className="air-input"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="doorbell"
              />
            </label>
          </div>
          <label className="air-field-label">
            Signed-µs timings
            <textarea
              className="air-input air-lib__timings"
              value={newTimings}
              onChange={(e) => setNewTimings(e.target.value)}
              placeholder="500 -500 1000 -1000 500 -1500"
              rows={3}
            />
          </label>
          <div className="air-capture__row">
            <button type="button" className="air-btn air-btn--primary" disabled={creating} onClick={onCreate}>
              {creating ? "Creating…" : "Create signal"}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
