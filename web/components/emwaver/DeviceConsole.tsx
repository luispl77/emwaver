"use client";

import React from "react";

/**
 * Unified device console: one pane that shows command/response/log traffic
 * tagged by transport (relay vs USB) and colored accordingly, with a send box.
 * The text protocol is what makes this possible — the browser, the relay, and a
 * USB serial terminal all speak the same CLI, so a single console can render and
 * drive either pipe. The send box carries a target selector so a typed command
 * goes to whichever pipe the user picks (defaulting to whatever is connected).
 */
export interface ConsoleLine {
  id: number;
  transport: "relay" | "usb";
  kind: "sent" | "response" | "log" | "error";
  text: string;
}

export type SendTarget = ConsoleLine["transport"];

export interface ConsoleSuggestion {
  label: string;
  onSelect: () => void;
}

const TRANSPORT_COLOR: Record<ConsoleLine["transport"], string> = {
  relay: "var(--aqua)",
  usb: "color-mix(in srgb, var(--sky) 84%, white)",
};

function glyph(kind: ConsoleLine["kind"]): string {
  if (kind === "sent") return "›";
  if (kind === "response") return "‹";
  if (kind === "error") return "✗";
  return "·";
}

export function DeviceConsole({
  lines,
  sendTargets,
  target,
  onTargetChange,
  onSend,
  emptyHint,
  suggestions,
  onDismissSuggestions,
}: {
  lines: ConsoleLine[];
  /** Pipes currently available to send on. Empty → the input is disabled. */
  sendTargets: SendTarget[];
  /** Currently selected send target (controlled by the panel). */
  target: SendTarget;
  onTargetChange: (t: SendTarget) => void;
  onSend?: (text: string, target: SendTarget) => void;
  emptyHint?: React.ReactNode;
  suggestions?: ConsoleSuggestion[];
  onDismissSuggestions?: () => void;
}) {
  const [input, setInput] = React.useState("");
  const [autoScroll, setAutoScroll] = React.useState(true);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  const canSend = sendTargets.length > 0;

  // Auto-scroll doubles as a "follow the bottom" indicator: scrolling up turns it
  // off, scrolling back to the bottom turns it on, and the checkbox lets the user
  // pin it either way. < 4px tolerance so sub-pixel rounding still counts as "at
  // the bottom" (a looser threshold left the box unchecked after a clean scroll).
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
    setAutoScroll((prev) => (prev === atBottom ? prev : atBottom));
  };

  // Pin to the bottom on new lines. useLayoutEffect (not useEffect) so the scroll
  // happens after the new rows are in the DOM but before paint — the post-paint
  // timing of useEffect, plus a stale height read, is what left it short of the
  // bottom. Scroll the console's own container, never the page.
  React.useLayoutEffect(() => {
    if (!autoScroll) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, autoScroll]);

  const submit = () => {
    const t = input.trim();
    if (!t || !onSend || !canSend) return;
    onSend(t, target);
    setInput("");
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="air-scroll min-h-0 flex-1"
      >
        {lines.length === 0 ? (
          <div className="text-[color:var(--air-faint)]">
            {emptyHint ??
              "No traffic yet. Connect over the relay or USB to see the text-protocol commands and responses exchanged with the Air."}
          </div>
        ) : (
          lines.map((l) => (
            <div
              key={l.id}
              style={{ color: TRANSPORT_COLOR[l.transport] }}
              className={l.kind === "log" ? "italic opacity-60" : ""}
            >
              <span className="opacity-50">[{l.transport}]</span> {glyph(l.kind)} {l.text}
            </div>
          ))
        )}
      </div>

      {suggestions?.length ? (
        <div className="air-console-suggestions">
          <div className="air-console-suggestions__chips">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion.label}
                type="button"
                onClick={suggestion.onSelect}
                className="air-chip air-chip--sm"
              >
                {suggestion.label}
              </button>
            ))}
          </div>
          {onDismissSuggestions ? (
            <button
              type="button"
              onClick={onDismissSuggestions}
              className="air-console-suggestions__close"
              aria-label="Hide suggestions"
              title="Hide suggestions"
            >
              ×
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex gap-2">
        {/* Target selector — only meaningful when more than one pipe is live. With
            a single connected pipe the target is forced, so the picker would just
            duplicate the connection state; hide it and let the command flow to the
            one live pipe. */}
        {sendTargets.length > 1 ? (
          <select
            value={target}
            onChange={(e) => onTargetChange(e.target.value as SendTarget)}
            title="Send target"
            className="air-input w-[84px] shrink-0"
          >
            {sendTargets.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        ) : null}
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          disabled={!canSend}
          placeholder={canSend ? "type a command, e.g. cc1101 read 0x30" : "connect to send"}
          className="air-input min-w-0 flex-1"
        />
        <label
          className="flex shrink-0 cursor-pointer select-none items-center gap-1.5 text-[11px] text-[color:var(--air-faint)]"
          title="Keep the console pinned to the newest line"
        >
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="accent-[color:var(--air-blue)]"
          />
          Auto-scroll
        </label>
        <button type="button" onClick={submit} disabled={!canSend} className="air-btn air-btn--sm">
          Send
        </button>
      </div>
    </div>
  );
}
