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
  return (
    <div className="air-pane">
      <div className="air-panel__head">
        <span className="air-led air-led--cyan" />
        <span className="air-panel__title">Script · {w.editing ? "editor" : "runtime"}</span>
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
          />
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
        </div>
      </div>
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
          <ScriptEditor
            name={w.draftName}
            body={w.buffer}
            dirty={w.dirty}
            canRename={w.isOwnedFile}
            saving={w.saving}
            saveLabel={w.isOwnedFile ? "Save" : "Save a copy"}
            upsell={w.saveUpsell}
            onNameChange={w.setDraftName}
            onBodyChange={w.setBuffer}
            onRun={w.runBuffer}
            onSave={() => void w.saveBuffer(false)}
            onSaveAs={() => void w.saveBuffer(true)}
            onRevert={() => w.setBuffer(w.savedBody)}
          />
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
