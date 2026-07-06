"use client";

import React from "react";
import type { IDockviewPanelProps } from "dockview";

import { EmwUiRenderer, type UiNodeLike } from "@/components/emwaver/EmwUiRenderer";
import { ScriptPicker } from "@/components/emwaver/air/ScriptPicker";
import { useWorkspace, type SNode } from "@/components/emwaver/air/workspace/WorkspaceContext";

/**
 * A side-by-side script session: an extra runtime-only panel with its own engine
 * worker, running concurrently with the main Script panel over the same device
 * link. Any number can be open at once — run sampler in one and cc1101 in
 * another. Editing/saving stays in the main Script panel; this one just picks a
 * script and runs it.
 *
 * The panel is the session's lifecycle: mounting registers the session (so a
 * restored dockview layout recreates it), closing the tab unregisters it and
 * stops its engine. The chosen script persists in the panel's dockview params.
 */
export function SessionPanel(props: IDockviewPanelProps<{ sessionId?: string; scriptKey?: string | null }>) {
  const w = useWorkspace();
  const sessionId = String(props.params?.sessionId ?? props.api.id.replace(/^session:/, ""));
  // Ref, not state: only the very first mount should seed from params —
  // afterwards the session state is the source of truth.
  const initialKeyRef = React.useRef(typeof props.params?.scriptKey === "string" ? props.params.scriptKey : null);

  const { registerSession, unregisterSession } = w;
  React.useEffect(() => {
    registerSession(sessionId, initialKeyRef.current);
    return () => unregisterSession(sessionId);
  }, [sessionId, registerSession, unregisterSession]);

  const view = w.sessions.find((s) => s.id === sessionId);

  // Persist the script choice into the panel params (dockview serializes them
  // with the layout) and mirror it onto the tab title.
  const scriptKey = view?.scriptKey ?? null;
  const label = view?.label ?? "";
  React.useEffect(() => {
    props.api.updateParameters({ sessionId, scriptKey });
    props.api.setTitle(scriptKey ? `${label}.emw` : "Script session");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, scriptKey, label]);

  const { runSession, stopSession, postSessionEvent } = w;
  const adapter = React.useMemo(
    () => ({
      getKey: (n: SNode, i: number) =>
        n.props && n.props.id != null ? String(n.props.id) : `${n.type}-${n.__id}-${i}`,
      getType: (n: SNode) => n.type,
      getProps: (n: SNode) => n.props ?? {},
      getChildren: (n: SNode) => n.children ?? [],
      isEnabled: (n: SNode, ev: string) => (n.__events ?? []).includes(ev),
      onEvent: (n: SNode, ev: string, payload: { value?: unknown } | undefined) => {
        if (!(n.__events ?? []).includes(ev)) return;
        postSessionEvent(sessionId, n.__id, ev, payload);
      },
    }),
    [sessionId, postSessionEvent],
  );

  const running = view?.running ?? false;

  return (
    <div className="air-pane">
      <div className="air-panel__head">
        <span className={`air-led ${running ? "air-led--cyan" : ""}`} />
        <span className="air-panel__title">Script · session</span>
        <div className="ml-auto flex items-center gap-2">
          <ScriptPicker
            groups={w.pickerGroups}
            selectedKey={scriptKey ?? ""}
            selectedLabel={scriptKey ? label : "pick a script"}
            onSelect={(key) => runSession(sessionId, key)}
            onManage={w.openScripts}
          />
          {running ? (
            <button
              type="button"
              className="air-btn air-btn--sm"
              onClick={() => stopSession(sessionId)}
              title="Stop this script (the panel stays open)"
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="air-btn air-btn--sm air-btn--primary"
              disabled={!w.connected || !scriptKey}
              onClick={() => scriptKey && runSession(sessionId, scriptKey)}
              title={w.connected ? "Run the selected script in this panel" : "Connect to the relay first"}
            >
              Run
            </button>
          )}
          {w.addSessionPanel ? (
            <button
              type="button"
              className="air-btn air-btn--sm"
              onClick={w.addSessionPanel}
              title="Open another script panel — run one more script side by side"
            >
              ⧉ Split
            </button>
          ) : null}
        </div>
      </div>
      <div className="air-panel__body air-scroll">
        {view?.error ? (
          <div className="air-callout air-callout--err mb-3">
            <span className="font-semibold text-[color:var(--air-red)]">Error:</span> {view.error}
          </div>
        ) : null}
        {view?.root ? (
          <EmwUiRenderer<UiNodeLike> root={view.root as unknown as UiNodeLike} adapter={adapter as never} />
        ) : (
          <div className="grid h-full place-items-center text-center">
            <div className="max-w-sm">
              <div className={`air-led ${running ? "air-led--wait" : ""} mx-auto mb-3`} />
              <p className="text-sm text-[color:var(--air-dim)]">
                {!w.connected
                  ? "Connect to the relay to run a second script here."
                  : !scriptKey
                    ? "Pick a script to run side by side with the main panel."
                    : running
                      ? "Starting…"
                      : (
                          <>
                            Press Run to start{" "}
                            <span className="font-mono text-[color:var(--air-cyan)]">{label}.emw</span>.
                          </>
                        )}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-[color:var(--air-faint)]">
                Scripts in side-by-side panels share the same device link. Commands interleave
                freely; the sampler capture stream follows whichever script started it last.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
