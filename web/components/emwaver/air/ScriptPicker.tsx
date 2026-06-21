"use client";

import React from "react";

import type { ScriptOption } from "@/components/emwaver/AirControlPanel";

/**
 * Compact script selector for the runtime panel header: a `name.emw ▾` button
 * that opens a scrollable popover list. Near-zero footprint until opened, so it
 * scales to any number of scripts without eating panel space.
 */
export function ScriptPicker({
  scripts,
  selected,
  onSelect,
}: {
  scripts: ScriptOption[];
  selected: string;
  onSelect: (name: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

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
        className="air-select"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="air-select__name">{selected}.emw</span>
        <span className="air-select__caret" data-open={open}>
          ▾
        </span>
      </button>

      {open && (
        <div className="air-menu air-scroll" role="listbox">
          {scripts.map((s) => {
            const active = s.name === selected;
            return (
              <button
                key={s.name}
                type="button"
                role="option"
                aria-selected={active}
                data-active={active}
                className="air-menu__item"
                onClick={() => {
                  onSelect(s.name);
                  setOpen(false);
                }}
              >
                <span>{s.label}</span>
                {active && <span className="air-menu__check">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
