"use client";

import React from "react";

import { AirModal } from "@/components/emwaver/air/AirModal";
import {
  createScript as apiCreateScript,
  updateScript as apiUpdateScript,
  type ScriptInfo,
} from "@/lib/emwaver/clientAuth";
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

/**
 * Script library / manager (Slice 6 follow-up). One place to create a new .emw,
 * browse the read-only built-in examples vs the signed-in user's own saved files,
 * and manage those files (open, rename, duplicate, delete). Naming uses prompts to
 * match the rest of the /air save flows; all CRUD goes through the same
 * /api/scripts endpoints (so the Plus/Max storage gate applies — a 402 surfaces as
 * an inline upsell here, never a hard error).
 */
export function ScriptsModal({
  open,
  onClose,
  examples,
  userScripts,
  activeKey,
  signedIn,
  onOpen,
  onDelete,
  onRefresh,
}: {
  open: boolean;
  onClose: () => void;
  examples: ScriptOption[];
  /** null = storage unavailable (signed out / auth off). */
  userScripts: ScriptInfo[] | null;
  /** Currently-open script key ("user:<id>" or a built-in name) for highlighting. */
  activeKey: string;
  signedIn: boolean;
  /** Load a script into the editor/runtime. `edit` opens the editor surface. */
  onOpen: (key: string, edit?: boolean) => void;
  /** Delete a saved file by picker key ("user:<id>") — reuses the parent's
   *  active-file fallback logic. */
  onDelete: (key: string) => void;
  /** Re-fetch the saved-scripts list after a create/rename/duplicate. */
  onRefresh: () => Promise<unknown>;
}) {
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Run a create/update call, mapping the shared SaveScriptResult to an inline
  // notice. Returns the new/updated id on success, or null.
  const runSave = React.useCallback(
    async (op: () => Promise<Awaited<ReturnType<typeof apiCreateScript>>>): Promise<string | null> => {
      setBusy(true);
      setNotice(null);
      try {
        const result = await op();
        if (!result.ok) {
          setNotice(
            result.upsell
              ? "Saving your own scripts is a Plus/Max feature. Running and copying examples stays free."
              : result.error,
          );
          return null;
        }
        await onRefresh();
        return result.script.id;
      } finally {
        setBusy(false);
      }
    },
    [onRefresh],
  );

  const newScript = React.useCallback(async () => {
    const name = window.prompt("Name your new script")?.trim();
    if (!name) return;
    const id = await runSave(() => apiCreateScript(name, STARTER_BODY));
    if (id) {
      onOpen(`user:${id}`, true);
      onClose();
    }
  }, [runSave, onOpen, onClose]);

  const duplicate = React.useCallback(
    async (sourceName: string, body: string) => {
      const name = window.prompt("Save a copy as", `${sourceName} copy`)?.trim();
      if (!name) return;
      await runSave(() => apiCreateScript(name, body));
    },
    [runSave],
  );

  const rename = React.useCallback(
    async (file: ScriptInfo) => {
      const name = window.prompt("Rename script", file.name)?.trim();
      if (!name || name === file.name) return;
      await runSave(() => apiUpdateScript(file.id, { name }));
    },
    [runSave],
  );

  const remove = React.useCallback(
    (file: ScriptInfo) => {
      if (!window.confirm(`Delete "${file.name}"? This can't be undone.`)) return;
      onDelete(`user:${file.id}`);
    },
    [onDelete],
  );

  return (
    <AirModal open={open} onClose={onClose} title="Scripts">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-[color:var(--air-dim)]">
          <span className="font-mono text-[color:var(--air-cyan)]">.emw</span> files are JavaScript +
          JSX. Open one to run and edit it; save your own to keep them in the cloud.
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
          Sign in (Plus/Max) to create and store your own scripts.
        </p>
      ) : userScripts && userScripts.length > 0 ? (
        <ul className="air-filelist">
          {userScripts.map((file) => {
            const active = activeKey === `user:${file.id}`;
            return (
              <li key={file.id} className="air-filerow" data-active={active}>
                <button
                  type="button"
                  className="air-filerow__main"
                  onClick={() => {
                    onOpen(`user:${file.id}`, true);
                    onClose();
                  }}
                  title="Open in the editor"
                >
                  <span className="air-filerow__name">
                    {file.name}.emw {active && <span className="air-menu__check">✓</span>}
                  </span>
                  <span className="air-filerow__meta">{formatWhen(file.updatedAt)}</span>
                </button>
                <div className="air-filerow__actions">
                  <button type="button" className="air-btn air-btn--xs" disabled={busy} onClick={() => rename(file)}>
                    Rename
                  </button>
                  <button
                    type="button"
                    className="air-btn air-btn--xs"
                    disabled={busy}
                    onClick={() => duplicate(file.name, file.body)}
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
