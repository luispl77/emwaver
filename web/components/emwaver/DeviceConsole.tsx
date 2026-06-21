"use client";

import React from "react";

/**
 * Unified device console: one pane that shows command/response/log traffic
 * tagged by transport (relay vs USB) and colored accordingly, with a send box.
 * The text protocol is what makes this possible — the browser, the relay, and a
 * USB serial terminal all speak the same CLI, so a single console can render and
 * drive either pipe.
 */
export interface ConsoleLine {
  id: number;
  transport: "relay" | "usb";
  kind: "sent" | "response" | "log" | "error";
  text: string;
}

const TRANSPORT_COLOR: Record<ConsoleLine["transport"], string> = {
  relay: "var(--aqua)",
  usb: "var(--sky)",
};

function glyph(kind: ConsoleLine["kind"]): string {
  if (kind === "sent") return "›";
  if (kind === "response") return "‹";
  if (kind === "error") return "✗";
  return "·";
}

export function DeviceConsole({
  lines,
  canSend,
  onSend,
}: {
  lines: ConsoleLine[];
  canSend: boolean;
  onSend?: (text: string) => void;
}) {
  const [input, setInput] = React.useState("");
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  // Stick to the bottom only while the user is already there, and scroll the
  // console's own container — never the page (scrollIntoView would yank both).
  const stickRef = React.useRef(true);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  React.useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const submit = () => {
    const t = input.trim();
    if (!t || !onSend) return;
    onSend(t);
    setInput("");
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="air-scroll min-h-0 flex-1 rounded-[10px] border border-[color:var(--air-edge-soft)] bg-[color:var(--image-well)] p-3"
      >
        {lines.length === 0 ? (
          <div className="text-[color:var(--air-faint)]">
            No relay traffic yet. Once paired, this shows the text-protocol commands and responses
            exchanged with the Air over the relay.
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

      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          disabled={!canSend}
          placeholder={canSend ? "type a command, e.g. gpio high 4" : "connect to send"}
          className="air-input min-w-0 flex-1"
        />
        <button type="button" onClick={submit} disabled={!canSend} className="air-btn air-btn--sm">
          Send
        </button>
      </div>
    </div>
  );
}
