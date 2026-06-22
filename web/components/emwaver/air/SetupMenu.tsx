"use client";

import React from "react";

/**
 * Compact "Setup ▾" dropdown for the /air top bar.
 *
 * Update / Flash / Provision are occasional maintenance actions, not primary
 * controls, so they collapse behind one trigger to keep the bar on a single row.
 * Connect and the AI agent stay first-class outside this menu.
 *
 * Mirrors ScriptPicker's popover behaviour (click-outside + Escape to close).
 */
export type SetupItem = {
  key: string;
  label: string;
  title?: string;
  /** Renders an attention dot on the item and the trigger (e.g. update available). */
  attn?: boolean;
  onSelect: () => void;
};

export function SetupMenu({ items }: { items: SetupItem[] }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const attn = items.some((i) => i.attn);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="air-select-wrap" ref={ref}>
      <button
        type="button"
        className="air-btn"
        onClick={() => setOpen((o) => !o)}
        data-attn={attn || undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Device setup — firmware update, USB flash, Wi-Fi provisioning"
      >
        {attn ? "Setup ●" : "Setup"} <span className="air-select__caret" data-open={open}>▾</span>
      </button>

      {open && (
        <div className="air-menu" role="menu">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className="air-menu__item"
              title={item.title}
              onClick={() => {
                item.onSelect();
                setOpen(false);
              }}
            >
              <span>{item.label}</span>
              {item.attn ? <span className="air-menu__check">●</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
