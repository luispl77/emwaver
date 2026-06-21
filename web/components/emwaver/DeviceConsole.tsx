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
    <div className="rounded-2xl border border-[color:var(--line)] bg-[color:var(--image-well)] p-3">
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[color:var(--ink-dim)]">
        Device console
        <span className="ml-auto inline-flex items-center gap-3 font-normal">
          <span style={{ color: TRANSPORT_COLOR.relay }}>● relay</span>
          <span style={{ color: TRANSPORT_COLOR.usb }}>● usb</span>
        </span>
      </div>

      <div ref={scrollRef} onScroll={onScroll} className="h-56 overflow-auto font-mono text-xs leading-5">
        {lines.length === 0 ? (
          <div className="text-[color:var(--ink-dim)]">No traffic yet.</div>
        ) : (
          lines.map((l) => (
            <div
              key={l.id}
              style={{ color: TRANSPORT_COLOR[l.transport] }}
              className={l.kind === "log" ? "italic opacity-60" : ""}
            >
              <span className="opacity-60">[{l.transport}]</span> {glyph(l.kind)} {l.text}
            </div>
          ))
        )}
      </div>

      <div className="mt-2 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          disabled={!canSend}
          placeholder={canSend ? "type a command, e.g. gpio high 4" : "connect to send"}
          className="min-w-0 flex-1 rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-2)] p-2 font-mono text-xs text-[color:var(--ink)] disabled:opacity-50"
        />
        <button
          type="button"
          onClick={submit}
          disabled={!canSend}
          className="rounded-lg border border-[color:var(--line)] px-3 py-2 text-xs font-semibold text-[color:var(--ink)] disabled:opacity-40"
        >
          Send
        </button>
      </div>
    </div>
  );
}
