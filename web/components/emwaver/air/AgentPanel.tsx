"use client";

import React from "react";
import Link from "next/link";

import {
  streamAgent,
  type AgentMessage,
  type AgentToolCall,
  type AgentToolResult,
} from "@/lib/emwaver/clientAuth";

/**
 * In-app AI agent panel (Slice 7) — a slide-over chat thread on /air, backed by
 * a server-side Pi agent loop. The agent is grounded in real device context and
 * drives the Air via tools the server delegates back here for execution:
 *   - read_console        -> return recent console lines (read-only)
 *   - send_relay_command  -> the manual relay-send path
 *   - write_script        -> replace the edited buffer
 *   - run_script          -> run the buffer in the engine worker
 *
 * Each tool result is fed back into the loop so the agent can react. Transmit/run
 * actions are kept human-in-the-loop: the panel renders a pending tool call as a
 * confirm/decline card and the loop pauses until the user approves. The server
 * holds the MGPT secret and enforces the Plus/Max gate — a non-entitled user
 * sees a clear upsell here, not an error.
 */

export type AgentActions = {
  /** Send a text command over the relay (the manual-send path). */
  sendRelay: (command: string) => void;
  /** Replace the edited .emw buffer with new source (and optional name). */
  writeScript: (body: string, name?: string) => void;
  /** Run an .emw buffer in the live worker (replaces the buffer if body given). */
  runScript: (body?: string) => void;
};

export type AgentContextProvider = () => {
  deviceId?: string;
  firmwareVersion?: string | null;
  linkState?: string;
  scriptName?: string;
  scriptBody?: string;
  console?: string;
};

type ThreadEntry =
  | { kind: "user"; id: number; text: string }
  | { kind: "assistant"; id: number; text: string }
  | { kind: "tool"; id: number; callId: string; call: AgentToolCall; status: "pending" | "done" | "declined" }
  | { kind: "error"; id: number; text: string; upsell: boolean };

// Tool calls that touch hardware or run code stay behind explicit confirmation.
// read_console / write_script are read-only or editor-only, so they auto-run.
function needsConfirm(name: string): boolean {
  return name === "send_relay_command" || name === "run_script";
}

function describeCall(call: AgentToolCall): string {
  if (call.name === "send_relay_command") {
    return `Send relay command: ${String(call.input.command ?? "")}`;
  }
  if (call.name === "run_script") {
    return call.input.body ? "Replace the buffer and run the script" : "Run the current script buffer";
  }
  if (call.name === "write_script") {
    return `Write the script${call.input.name ? ` "${String(call.input.name)}"` : ""}`;
  }
  return call.name;
}

export function AgentPanel({
  open,
  onClose,
  authEnabled,
  signedIn,
  getContext,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  authEnabled: boolean;
  signedIn: boolean;
  getContext: AgentContextProvider;
  actions: AgentActions;
}) {
  const [entries, setEntries] = React.useState<ThreadEntry[]>([]);
  const [input, setInput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const idRef = React.useRef(0);
  const abortRef = React.useRef<(() => void) | null>(null);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  // The plain-text thread sent to the server each run; the server reconstructs
  // the Pi message list from it. Kept separate from `entries` (the rendered view).
  const historyRef = React.useRef<AgentMessage[]>([]);
  // Resolvers for tool calls awaiting user confirmation, keyed by tool call id.
  const pendingToolsRef = React.useRef<Map<string, (r: AgentToolResult) => void>>(new Map());

  const nextId = () => idRef.current++;

  React.useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries]);

  React.useEffect(() => () => abortRef.current?.(), []);

  // Resolve a pending (confirmed/declined) tool call and update its card.
  const resolveTool = React.useCallback((callId: string, result: AgentToolResult) => {
    const fn = pendingToolsRef.current.get(callId);
    if (!fn) return;
    pendingToolsRef.current.delete(callId);
    setEntries((prev) =>
      prev.map((e) =>
        e.kind === "tool" && e.callId === callId ? { ...e, status: result.isError ? "declined" : "done" } : e,
      ),
    );
    fn(result);
  }, []);

  // Run a tool the loop delegated. Read-only / editor tools run immediately;
  // transmit/run tools render a confirm card and resolve when the user acts.
  const runTool = React.useCallback(
    (call: AgentToolCall): Promise<AgentToolResult> => {
      const entryId = nextId();
      if (needsConfirm(call.name)) {
        return new Promise<AgentToolResult>((resolve) => {
          setEntries((prev) => [...prev, { kind: "tool", id: entryId, callId: call.id, call, status: "pending" }]);
          pendingToolsRef.current.set(call.id, resolve);
        });
      }
      let result: AgentToolResult;
      if (call.name === "read_console") {
        const all = (getContext().console ?? "").split("\n");
        const n = Number(call.input.lines);
        const slice = Number.isFinite(n) && n > 0 ? all.slice(-n) : all.slice(-50);
        const text = slice.join("\n").trim();
        result = { text: text || "(console is empty)" };
      } else if (call.name === "write_script") {
        actions.writeScript(String(call.input.body ?? ""), call.input.name ? String(call.input.name) : undefined);
        result = { text: "Wrote the script to the editor buffer." };
      } else {
        result = { text: `(unsupported tool: ${call.name})`, isError: true };
      }
      setEntries((prev) => [
        ...prev,
        { kind: "tool", id: entryId, callId: call.id, call, status: result.isError ? "declined" : "done" },
      ]);
      return Promise.resolve(result);
    },
    [getContext, actions],
  );

  const send = React.useCallback(() => {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");

    const userEntryId = nextId();
    setEntries((prev) => [...prev, { kind: "user", id: userEntryId, text }]);
    historyRef.current = [...historyRef.current, { role: "user", content: text }];

    const assistantId = nextId();
    let assistantText = "";
    // Reserve an assistant entry; fill it as text streams in.
    setEntries((prev) => [...prev, { kind: "assistant", id: assistantId, text: "" }]);
    setBusy(true);

    abortRef.current = streamAgent(historyRef.current, getContext(), {
      onText: (delta) => {
        assistantText += delta;
        setEntries((prev) =>
          prev.map((e) => (e.kind === "assistant" && e.id === assistantId ? { ...e, text: assistantText } : e)),
        );
      },
      runTool,
      onDone: () => {
        setBusy(false);
        abortRef.current = null;
        if (assistantText) {
          historyRef.current = [...historyRef.current, { role: "assistant", content: assistantText }];
        }
      },
      onError: (error, upsell) => {
        setBusy(false);
        abortRef.current = null;
        setEntries((prev) => [
          // Drop the empty reserved assistant bubble on error.
          ...prev.filter((e) => !(e.kind === "assistant" && e.id === assistantId && !assistantText)),
          { kind: "error", id: nextId(), text: error, upsell },
        ]);
      },
    });
  }, [input, busy, getContext, runTool]);

  if (!open) return null;

  const disabled = !authEnabled || !signedIn;

  return (
    <div className="air-agent" role="dialog" aria-label="AI agent">
      <div className="air-agent__head">
        <span className="air-led air-led--cyan" />
        <span className="air-panel__title">AI agent</span>
        <span className="air-panel__sub">Plus/Max</span>
        <button type="button" onClick={onClose} className="air-agent__close ml-auto" aria-label="Close AI agent">
          ✕
        </button>
      </div>

      <div ref={scrollRef} className="air-agent__thread air-scroll">
        {disabled ? (
          <div className="air-callout air-callout--ok">
            <span className="font-semibold">Sign in to use the AI agent.</span> The in-app AI agent is a
            Plus/Max feature that understands your device context and can drive the Air.
          </div>
        ) : entries.length === 0 ? (
          <div className="text-[color:var(--air-faint)] text-sm leading-relaxed">
            Ask the agent about device state, or have it write and run an{" "}
            <span className="font-mono text-[color:var(--air-cyan)]">.emw</span> script. It can read your
            console output and the open script. Transmit and run actions ask for your confirmation first.
          </div>
        ) : (
          entries.map((e) => {
            if (e.kind === "user") {
              return (
                <div key={e.id} className="air-agent__msg air-agent__msg--user">
                  {e.text}
                </div>
              );
            }
            if (e.kind === "assistant") {
              return (
                <div key={e.id} className="air-agent__msg air-agent__msg--bot">
                  {e.text || <span className="opacity-50">…</span>}
                </div>
              );
            }
            if (e.kind === "error") {
              return (
                <div key={e.id} className={`air-callout ${e.upsell ? "air-callout--ok" : "air-callout--err"}`}>
                  {e.upsell ? (
                    <>
                      <span className="font-semibold">The AI agent is a Plus/Max feature.</span> {e.text}{" "}
                      <Link href="/pricing" className="air-link">
                        See plans →
                      </Link>
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-[color:var(--air-red)]">Error:</span> {e.text}
                    </>
                  )}
                </div>
              );
            }
            // tool call card
            return (
              <div key={e.id} className="air-agent__tool" data-status={e.status}>
                <div className="air-agent__tool-desc">{describeCall(e.call)}</div>
                {e.status === "pending" ? (
                  <div className="air-agent__tool-actions">
                    <button
                      type="button"
                      className="air-btn air-btn--sm air-btn--primary"
                      onClick={() => {
                        if (e.call.name === "send_relay_command") {
                          actions.sendRelay(String(e.call.input.command ?? ""));
                          resolveTool(e.callId, { text: "Command sent over the relay." });
                        } else if (e.call.name === "run_script") {
                          actions.runScript(e.call.input.body ? String(e.call.input.body) : undefined);
                          resolveTool(e.callId, { text: "Script started in the engine worker." });
                        } else {
                          resolveTool(e.callId, { text: "Done." });
                        }
                      }}
                    >
                      Run
                    </button>
                    <button
                      type="button"
                      className="air-btn air-btn--sm"
                      onClick={() => resolveTool(e.callId, { text: "User declined this action.", isError: true })}
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <span className="air-agent__tool-status">
                    {e.status === "done" ? "✓ applied" : "✗ declined"}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="air-agent__compose">
        <textarea
          value={input}
          onChange={(ev) => setInput(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter" && !ev.shiftKey) {
              ev.preventDefault();
              send();
            }
          }}
          disabled={disabled || busy}
          rows={2}
          placeholder={disabled ? "Sign in to chat" : busy ? "Thinking…" : "Ask the agent…"}
          className="air-input air-agent__input"
          aria-label="Message the AI agent"
        />
        <button
          type="button"
          onClick={send}
          disabled={disabled || busy || !input.trim()}
          className="air-btn air-btn--sm air-btn--primary"
        >
          Send
        </button>
      </div>
    </div>
  );
}
