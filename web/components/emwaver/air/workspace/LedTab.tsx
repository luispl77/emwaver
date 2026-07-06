"use client";

import React from "react";
import type { IDockviewPanelHeaderProps } from "dockview";

import { relayLedClass, serialLedClass, useWorkspace } from "@/components/emwaver/air/workspace/WorkspaceContext";

/**
 * Custom dockview tab: the panel title with a live status LED, so the instrument
 * lights (serial state, relay paired) stay visible on the tab even when a panel
 * is in the background. Reads live state from the workspace context, keyed off the
 * panel id, and keeps a close affordance (dockview's default tab provides one too).
 */
export function LedTab(props: IDockviewPanelHeaderProps) {
  const w = useWorkspace();
  const id = props.api.id;
  // The Console tab carries both lights — relay link + USB serial — so the
  // merged panel still shows each pipe's state at a glance from the tab.
  // Session tabs light up only while their script is actually running.
  const session = id.startsWith("session:")
    ? w.sessions.find((s) => `session:${s.id}` === id)
    : undefined;
  const leds =
    id === "console"
      ? [relayLedClass(w.connected), serialLedClass(w.serialState)]
      : id.startsWith("session:")
        ? [session?.running ? "air-led--cyan" : ""]
        : ["air-led--cyan"];

  return (
    <div className="air-tab" data-panel={id}>
      {leds.map((led, i) => (
        <span key={i} className={`air-led ${led}`} />
      ))}
      <span className="air-tab__title">{props.api.title ?? id}</span>
      <button
        type="button"
        className="air-tab__close"
        title="Close panel"
        aria-label={`Close ${props.api.title ?? id}`}
        onClick={(e) => {
          e.stopPropagation();
          props.api.close();
        }}
      >
        ✕
      </button>
    </div>
  );
}
