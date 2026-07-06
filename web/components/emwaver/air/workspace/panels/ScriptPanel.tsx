"use client";

import React from "react";
import Link from "next/link";

import { EmwUiRenderer, type UiNodeLike } from "@/components/emwaver/EmwUiRenderer";
import { ScriptEditor } from "@/components/emwaver/air/ScriptEditor";
import { ScriptPicker } from "@/components/emwaver/air/ScriptPicker";
import { SignalPicker } from "@/components/emwaver/air/SignalPicker";
import { useWorkspace } from "@/components/emwaver/air/workspace/WorkspaceContext";

/** Script runtime/editor panel body — the hero. Reuses ScriptEditor / EmwUiRenderer. */
export function ScriptPanel() {
  const w = useWorkspace();

  // Save naming lives here now (the inline name field is gone — it just echoed
  // the picker). An owned file saves in place; a built-in or Save-as prompts for
  // a name, mirroring the saved-signal flow. `saveBuffer` takes the name so the
  // value isn't lost to async state.
  const onSave = React.useCallback(() => {
    if (w.isOwnedFile) {
      void w.saveBuffer(false);
    } else {
      const name = window.prompt("Save a copy as", w.selected)?.trim();
      if (name) void w.saveBuffer(true, name);
    }
  }, [w]);
  const onSaveAs = React.useCallback(() => {
    const name = window.prompt("Save as", w.draftName || w.selected)?.trim();
    if (name) void w.saveBuffer(true, name);
  }, [w]);

  const saveLabel = w.isOwnedFile ? "Save" : "Save a copy";

  return (
    <div className="air-pane">
      <div className="air-panel__head">
        <span className="air-led air-led--cyan" />
        <span className="air-panel__title">Script · {w.editing ? "editor" : "runtime"}</span>
        {/* Editor actions fill the head's free space (the tab carries the title). */}
        {w.editing ? (
          <div className="flex items-center gap-2">
            <button type="button" className="air-btn air-btn--sm air-btn--primary" onClick={w.runBuffer}>
              Run
            </button>
            <button
              type="button"
              className="air-btn air-btn--sm"
              onClick={onSave}
              disabled={w.saving || (!w.dirty && w.isOwnedFile)}
            >
              {w.saving ? "Saving…" : saveLabel}
            </button>
            <button
              type="button"
              className="air-btn air-btn--sm"
              onClick={onSaveAs}
              disabled={w.saving}
              title="Save the current buffer as a new file"
            >
              Save as…
            </button>
            {w.dirty && (
              <button
                type="button"
                className="air-btn air-btn--sm"
                onClick={() => w.setBuffer(w.savedBody)}
                title="Discard edits"
              >
                Revert
              </button>
            )}
          </div>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            className="air-btn air-btn--sm"
            data-active={w.editing}
            onClick={() => w.setEditing((e) => !e)}
            title={w.editing ? "Back to the rendered output" : "Edit and save this .emw"}
          >
            {w.editing ? "Output" : "Edit"}
          </button>
          <ScriptPicker
            groups={w.pickerGroups}
            selectedKey={w.selectedKey}
            selectedLabel={w.selectedLabel}
            onSelect={w.loadScript}
            onDelete={w.removeScript}
            onManage={w.openScripts}
          />
          <button
            type="button"
            className="air-btn air-btn--sm"
            onClick={w.openScripts}
            title="Manage scripts — create, browse examples, rename, delete"
          >
            ⚙ Scripts
          </button>
          {w.signalsEnabled && (
            <>
              <button
                type="button"
                className="air-btn air-btn--sm"
                disabled={w.savingSignal}
                onClick={w.saveSignal}
                title="Save the current capture buffer as a signal"
              >
                {w.savingSignal ? "Saving…" : "Save signal"}
              </button>
              <SignalPicker
                items={w.signalItems}
                activeKey={w.activeSignalId}
                onSelect={w.loadSignal}
                onDelete={w.removeSignal}
              />
            </>
          )}
          {w.addSessionPanel ? (
            <button
              type="button"
              className="air-btn air-btn--sm"
              onClick={w.addSessionPanel}
              title="Open another script panel — run a second script side by side"
            >
              ⧉ Split
            </button>
          ) : null}
        </div>
      </div>
      {w.editing && w.saveUpsell ? (
        <div className="air-callout air-callout--ok mx-3 mt-2 text-xs">{w.saveUpsell}</div>
      ) : null}
      {w.signalNotice ? (
        <div className="air-callout air-callout--err mx-3 mt-2 text-xs">{w.signalNotice}</div>
      ) : null}
      <div className="air-panel__body air-scroll">
        {w.error ? (
          <div className="air-callout air-callout--err mb-3">
            <span className="font-semibold text-[color:var(--air-red)]">Error:</span> {w.error}
          </div>
        ) : null}
        {w.editing ? (
          <ScriptEditor body={w.buffer} onBodyChange={w.setBuffer} />
        ) : w.root ? (
          <EmwUiRenderer<UiNodeLike>
            root={w.root as unknown as UiNodeLike}
            adapter={w.adapter as never}
          />
        ) : (
          <div className="grid h-full place-items-center text-center">
            <div className="max-w-sm">
              <div className="air-led air-led--wait mx-auto mb-3" />
              <p className="text-sm text-[color:var(--air-dim)]">
                Connect to the relay to run{" "}
                <span className="font-mono text-[color:var(--air-cyan)]">{w.selected}.emw</span>.
              </p>
              <p className="mt-2 text-xs leading-relaxed text-[color:var(--air-faint)]">
                <span className="font-mono text-[color:var(--air-cyan)]">.emw</span> scripts are
                JavaScript + JSX that run in your browser, render this panel, and plot the signal
                live. Pick one above, or{" "}
                <Link href="/docs/scripts" className="air-link">
                  learn the scripting model
                </Link>
                .
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
