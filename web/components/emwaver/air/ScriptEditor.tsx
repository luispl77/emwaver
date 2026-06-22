"use client";

import React from "react";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";

// .emw is JavaScript + JSX, so the JS grammar covers it. Register once at module
// scope (idempotent if another surface already registered the same language).
hljs.registerLanguage("javascript", javascript);

/**
 * Lightweight .emw editor surface (Slice 6). The engine already compiles .emw
 * JS+JSX, so we don't need a full language server — just readable syntax colors.
 * Highlighting is the classic overlay trick: a transparent-text <textarea> sits
 * on top of a highlighted <pre>, both sharing identical font metrics so tokens
 * line up under the live text. The textarea remains the source of truth and
 * keeps native caret/selection/IME behavior. Tab inserts two spaces so it
 * behaves like a code field rather than moving focus. The file name, run/save
 * actions, and picker all live in the panel head (see ScriptPanel) — this
 * component is purely the scrolling code region.
 */
export function ScriptEditor({
  body,
  onBodyChange,
}: {
  body: string;
  onBodyChange: (body: string) => void;
}) {
  const preRef = React.useRef<HTMLPreElement>(null);

  // Tokenize the buffer to hljs markup. A trailing newline is collapsed by the
  // browser in a <pre>, so pad it with a space to keep the highlight layer the
  // same height as the textarea (otherwise the last blank line loses its color
  // and the two layers drift by one row when scrolled to the bottom).
  const highlighted = React.useMemo(() => {
    const html = hljs.highlight(body, { language: "javascript" }).value;
    return body.endsWith("\n") ? html + " " : html;
  }, [body]);

  // Keep the highlight layer aligned with the textarea as it scrolls.
  const onScroll = React.useCallback((e: React.UIEvent<HTMLTextAreaElement>) => {
    const pre = preRef.current;
    if (!pre) return;
    pre.scrollTop = e.currentTarget.scrollTop;
    pre.scrollLeft = e.currentTarget.scrollLeft;
  }, []);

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
      <div className="air-editor__stack">
        <pre className="air-editor__hl hljs" aria-hidden="true" ref={preRef}>
          <code dangerouslySetInnerHTML={{ __html: highlighted }} />
        </pre>
        <textarea
          className="air-editor__area"
          value={body}
          spellCheck={false}
          onChange={(e) => onBodyChange(e.target.value)}
          onKeyDown={onKeyDown}
          onScroll={onScroll}
          aria-label="Script source"
        />
      </div>
    </div>
  );
}
