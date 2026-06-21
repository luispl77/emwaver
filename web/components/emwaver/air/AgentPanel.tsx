"use client";

import React from "react";
import Link from "next/link";

import {
  streamAgent,
  type AgentMessage,
  type AgentToolCall,
} from "@/lib/emwaver/clientAuth";

/**
 * In-app AI agent panel (Slice 7) — a slide-over chat thread on /air. The agent
 * is grounded in real device context (recent console lines, the current .emw
 * script, connected device + firmware info) and can propose or run actions via
 * tool calls routed back through the host:
 *   - send_relay_command  -> the manual relay-send path
 *   - write_script        -> replace the edited buffer
 *   - run_script          -> run the buffer in the engine worker
 *
 * Destructive/transmit actions are kept human-in-the-loop: the panel renders a
 * pending tool call as a confirm/decline card; nothing runs until the user
 * approves. The server proxy holds the provider key and enforces the Plus/Max
 * gate — a non-entitled user sees a clear upsell here, not an error.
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
  | { kind: "tool"; id: number; call: AgentToolCall; status: "pending" | "done" | "declined" }
  | { kind: "error"; id: number; text: string; upsell: boolean };

// Tool calls that touch hardware or run code stay behind explicit confirmation.
// write_script only edits the editor buffer, so it auto-applies (non-destructive).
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
  // Full Anthropic-shaped history sent to the server each turn (string + block
  // forms). Kept separate from `entries`, which is the rendered view.
  const historyRef = React.useRef<AgentMessage[]>([]);

  const nextId = () => idRef.current++;

  React.useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries]);

  React.useEffect(() => () => abortRef.current?.(), []);

  const applyCall = React.useCallback(
    (call: AgentToolCall) => {
      if (call.name === "send_relay_command") {
        actions.sendRelay(String(call.input.command ?? ""));
      } else if (call.name === "write_script") {
        actions.writeScript(String(call.input.body ?? ""), call.input.name ? String(call.input.name) : undefined);
      } else if (call.name === "run_script") {
        actions.runScript(call.input.body ? String(call.input.body) : undefined);
      }
    },
    [actions],
  );

  const setToolStatus = React.useCallback((id: number, status: "done" | "declined") => {
    setEntries((prev) => prev.map((e) => (e.kind === "tool" && e.id === id ? { ...e, status } : e)));
  }, []);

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

    abortRef.current = streamAgent(
      historyRef.current,
      getContext(),
      {
        onText: (delta) => {
          assistantText += delta;
          setEntries((prev) =>
            prev.map((e) => (e.kind === "assistant" && e.id === assistantId ? { ...e, text: assistantText } : e)),
          );
        },
        onToolCall: (call) => {
          const toolId = nextId();
          if (needsConfirm(call.name)) {
            setEntries((prev) => [...prev, { kind: "tool", id: toolId, call, status: "pending" }]);
          } else {
            // Non-destructive (editor buffer edit) — apply immediately, show as done.
            applyCall(call);
            setEntries((prev) => [...prev, { kind: "tool", id: toolId, call, status: "done" }]);
          }
        },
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
      },
    );
  }, [input, busy, getContext, applyCall]);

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
                        applyCall(e.call);
                        setToolStatus(e.id, "done");
                      }}
                    >
                      Run
                    </button>
                    <button
                      type="button"
                      className="air-btn air-btn--sm"
                      onClick={() => setToolStatus(e.id, "declined")}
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
