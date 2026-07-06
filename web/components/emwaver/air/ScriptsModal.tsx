"use client";

import React from "react";

import { AirModal } from "@/components/emwaver/air/AirModal";
import {
  readWorkspaceText,
  renameWorkspaceFile,
  writeWorkspaceFile,
  type WorkspaceFile,
  type WorkspaceQuota,
} from "@/lib/emwaver/clientFiles";
import { formatBytes } from "@/components/emwaver/air/SignalPicker";
import { EMW_MODULE_SOURCES } from "@/lib/emwaver/emwModuleSources";
import type { ScriptOption } from "@/components/emwaver/AirControlPanel";

/** Starter body for a brand-new script — a minimal, runnable .emw. */
const STARTER_BODY = `'use strict';

import { JSX, render } from "emw-jsx";
import { Column, Text } from "emw-ui";

function App() {
  return (
    <Column padding={16} spacing={12}>
      <Text font="title2" fontWeight="semibold">New script</Text>
      <Text>Edit this .emw and hit Run.</Text>
    </Column>
  );
}

render(<App />);
`;

function formatWhen(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const sec = Math.round((Date.now() - t) / 1000);
  if (sec < 60) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(t).toLocaleDateString();
}

/** scripts/<name>.emw for a user-typed name (extension optional). */
function scriptPath(name: string): string {
  return `scripts/${name.replace(/\.emw$/i, "")}.emw`;
}

/**
 * Script library / manager. One place to create a new .emw, browse the
 * read-only built-in examples vs the signed-in user's workspace files, and
 * manage those files (open, rename, duplicate, delete). Naming uses prompts to
 * match the rest of the /air save flows; all CRUD goes through /api/files —
 * any signed-in user can write within their quota, and a full free tier
 * surfaces as an inline upsell here, never a hard error.
 */
export function ScriptsModal({
  open,
  onClose,
  examples,
  userScripts,
  quota,
  activeKey,
  signedIn,
  onOpen,
  onDelete,
  onRenamed,
  onRefresh,
}: {
  open: boolean;
  onClose: () => void;
  examples: ScriptOption[];
  /** Workspace scripts/*.emw files; null = storage unavailable (signed out / auth off). */
  userScripts: WorkspaceFile[] | null;
  /** Workspace usage for the storage line; null when unavailable. */
  quota: WorkspaceQuota | null;
  /** Currently-open script key ("file:<path>" or a built-in name) for highlighting. */
  activeKey: string;
  signedIn: boolean;
  /** Load a script into the editor/runtime. `edit` opens the editor surface. */
  onOpen: (key: string, edit?: boolean) => void;
  /** Delete a workspace file by picker key ("file:<path>") — reuses the parent's
   *  active-file fallback logic. */
  onDelete: (key: string) => void;
  /** A rename landed: lets the parent remap its active-file path. */
  onRenamed: (from: string, to: string) => void;
  /** Re-fetch the workspace after a create/rename/duplicate. */
  onRefresh: () => Promise<unknown>;
}) {
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Run a workspace write, mapping the shared SaveFileResult to an inline
  // notice. Returns the written file's path on success, or null.
  const runSave = React.useCallback(
    async (op: () => Promise<Awaited<ReturnType<typeof writeWorkspaceFile>>>): Promise<string | null> => {
      setBusy(true);
      setNotice(null);
      try {
        const result = await op();
        if (!result.ok) {
          setNotice(result.error);
          return null;
        }
        await onRefresh();
        return result.file.path;
      } finally {
        setBusy(false);
      }
    },
    [onRefresh],
  );

  const newScript = React.useCallback(async () => {
    const name = window.prompt("Name your new script")?.trim();
    if (!name) return;
    const path = scriptPath(name);
    if ((userScripts ?? []).some((f) => f.path === path)) {
      setNotice("A script with that name already exists.");
      return;
    }
    const saved = await runSave(() => writeWorkspaceFile(path, STARTER_BODY));
    if (saved) {
      onOpen(`file:${saved}`, true);
      onClose();
    }
  }, [runSave, onOpen, onClose, userScripts]);

  const duplicate = React.useCallback(
    async (sourceName: string, body: string) => {
      const name = window.prompt("Save a copy as", `${sourceName} copy`)?.trim();
      if (!name) return;
      await runSave(() => writeWorkspaceFile(scriptPath(name), body));
    },
    [runSave],
  );

  // A workspace listing carries no bodies — pull the file before copying it.
  const duplicateFile = React.useCallback(
    async (file: WorkspaceFile) => {
      const body = await readWorkspaceText(file.path);
      if (body === null) {
        setNotice(`Could not read ${file.name}.`);
        return;
      }
      await duplicate(file.name.replace(/\.emw$/i, ""), body);
    },
    [duplicate],
  );

  const rename = React.useCallback(
    async (file: WorkspaceFile) => {
      const current = file.name.replace(/\.emw$/i, "");
      const name = window.prompt("Rename script", current)?.trim();
      if (!name || name === current) return;
      const to = scriptPath(name);
      const path = await runSave(() => renameWorkspaceFile(file.path, to));
      if (path) onRenamed(file.path, path);
    },
    [runSave, onRenamed],
  );

  const remove = React.useCallback(
    (file: WorkspaceFile) => {
      if (!window.confirm(`Delete "${file.name}"? This can't be undone.`)) return;
      onDelete(`file:${file.path}`);
    },
    [onDelete],
  );

  return (
    <AirModal open={open} onClose={onClose} title="Scripts">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-[color:var(--air-dim)]">
          <span className="font-mono text-[color:var(--air-cyan)]">.emw</span> files are JavaScript +
          JSX. Open one to run and edit it; your saved files live in your workspace.
        </p>
        <button type="button" className="air-btn air-btn--sm air-btn--primary" onClick={newScript} disabled={busy}>
          + New script
        </button>
      </div>

      {notice ? (
        <div className="air-callout air-callout--ok mt-3 text-xs">{notice}</div>
      ) : null}

      {/* ── My scripts ── */}
      <div className="air-modal__section-title mt-4">My scripts</div>
      {!signedIn ? (
        <p className="text-xs text-[color:var(--air-faint)]">
          Sign in to create and store your own scripts.
        </p>
      ) : userScripts && userScripts.length > 0 ? (
        <ul className="air-filelist">
          {userScripts.map((file) => {
            const active = activeKey === `file:${file.path}`;
            return (
              <li key={file.path} className="air-filerow" data-active={active}>
                <button
                  type="button"
                  className="air-filerow__main"
                  onClick={() => {
                    onOpen(`file:${file.path}`, true);
                    onClose();
                  }}
                  title="Open in the editor"
                >
                  <span className="air-filerow__name">
                    {file.name} {active && <span className="air-menu__check">✓</span>}
                  </span>
                  <span className="air-filerow__meta">{formatWhen(file.mtime)}</span>
                </button>
                <div className="air-filerow__actions">
                  <button type="button" className="air-btn air-btn--xs" disabled={busy} onClick={() => rename(file)}>
                    Rename
                  </button>
                  <button
                    type="button"
                    className="air-btn air-btn--xs"
                    disabled={busy}
                    onClick={() => void duplicateFile(file)}
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    className="air-btn air-btn--xs air-btn--danger"
                    disabled={busy}
                    onClick={() => remove(file)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-[color:var(--air-faint)]">
          No saved scripts yet — create one above, or save a copy of an example below.
        </p>
      )}
      {signedIn && quota ? (
        <p className="mt-2 text-xs text-[color:var(--air-faint)]">
          {formatBytes(quota.usedBytes)} of {formatBytes(quota.maxBytes)} workspace storage used
        </p>
      ) : null}

      {/* ── Examples (read-only built-ins) ── */}
      <div className="air-modal__section-title mt-4">Examples</div>
      <ul className="air-filelist">
        {examples.map((ex) => {
          const active = activeKey === ex.name;
          return (
            <li key={ex.name} className="air-filerow" data-active={active}>
              <button
                type="button"
                className="air-filerow__main"
                onClick={() => {
                  onOpen(ex.name);
                  onClose();
                }}
                title="Open this example"
              >
                <span className="air-filerow__name">
                  {ex.label}.emw {active && <span className="air-menu__check">✓</span>}
                </span>
                <span className="air-filerow__meta">built-in</span>
              </button>
              <div className="air-filerow__actions">
                <button
                  type="button"
                  className="air-btn air-btn--xs"
                  disabled={busy}
                  onClick={() => duplicate(ex.name, EMW_MODULE_SOURCES[ex.name] ?? "")}
                >
                  Save a copy
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </AirModal>
  );
}
