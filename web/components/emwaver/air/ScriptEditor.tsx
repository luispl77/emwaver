"use client";

import React from "react";

/**
 * Lightweight .emw editor surface (Slice 6). A plain textarea — the engine
 * already compiles .emw JS+JSX, so no in-browser language tooling is needed yet.
 * It edits the live buffer; the parent runs that buffer in the worker and owns
 * save/save-as (the Plus/Max "file storage" gate). Tab inserts two spaces so the
 * textarea behaves like a code field rather than moving focus.
 */
export function ScriptEditor({
  name,
  body,
  dirty,
  canRename,
  saving,
  saveLabel,
  upsell,
  onNameChange,
  onBodyChange,
  onRun,
  onSave,
  onSaveAs,
  onRevert,
}: {
  name: string;
  body: string;
  dirty: boolean;
  /** False for built-ins (read-only name); true once it's a user file or new draft. */
  canRename: boolean;
  saving: boolean;
  /** "Save" for an owned file, "Save a copy" when editing a built-in. */
  saveLabel: string;
  /** Upsell message to show instead of an error when saving is plan-gated. */
  upsell: string | null;
  onNameChange: (name: string) => void;
  onBodyChange: (body: string) => void;
  onRun: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onRevert: () => void;
}) {
  const onKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const el = e.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const next = body.slice(0, start) + "  " + body.slice(end);
        onBodyChange(next);
        // Restore caret after the inserted spaces on the next tick.
        requestAnimationFrame(() => {
          el.selectionStart = el.selectionEnd = start + 2;
        });
      }
    },
    [body, onBodyChange],
  );

  return (
    <div className="air-editor">
      <div className="air-editor__bar">
        <input
          className="air-input air-editor__name"
          value={name}
          placeholder="script-name"
          spellCheck={false}
          disabled={!canRename}
          onChange={(e) => onNameChange(e.target.value)}
          aria-label="Script name"
        />
        <button type="button" className="air-btn air-btn--sm air-btn--primary" onClick={onRun}>
          Run
        </button>
        <button
          type="button"
          className="air-btn air-btn--sm"
          onClick={onSave}
          disabled={saving || (!dirty && canRename)}
        >
          {saving ? "Saving…" : saveLabel}
        </button>
        <button
          type="button"
          className="air-btn air-btn--sm"
          onClick={onSaveAs}
          disabled={saving}
          title="Save the current buffer as a new file"
        >
          Save as…
        </button>
        {dirty && (
          <button type="button" className="air-btn air-btn--sm" onClick={onRevert} title="Discard edits">
            Revert
          </button>
        )}
      </div>

      {upsell ? (
        <div className="air-callout air-callout--ok">
          <span className="font-semibold">Saving is a Plus/Max feature.</span> {upsell}
        </div>
      ) : null}

      <textarea
        className="air-editor__area"
        value={body}
        spellCheck={false}
        onChange={(e) => onBodyChange(e.target.value)}
        onKeyDown={onKeyDown}
        aria-label="Script source"
      />
      <div className="air-editor__hint">
        .emw is JavaScript + JSX. Run executes this buffer live; Save stores it to your account.
      </div>
    </div>
  );
}
