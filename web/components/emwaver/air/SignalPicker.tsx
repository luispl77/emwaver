"use client";

import React from "react";

/**
 * Compact saved-signal selector for the runtime panel header (Slice 8), the
 * binary sibling of ScriptPicker. A `◈ Signals (n) ▾` button opens a scrollable
 * popover of the signed-in user's saved waveforms; selecting one loads its bytes
 * into the running worker and replots, and each can be deleted inline. The parent
 * owns the actual load/delete + a separate "Save" control for the live buffer.
 *
 * Items carry the saved signal's opaque id as `key`; `sub` is a human byte-size
 * label so a user can tell captures apart at a glance.
 */
export type SignalPickerItem = {
  /** Saved signal id. */
  key: string;
  label: string;
  /** Secondary line, e.g. "2.1 KB". */
  sub?: string;
};

export function SignalPicker({
  items,
  activeKey,
  onSelect,
  onDelete,
}: {
  items: SignalPickerItem[];
  activeKey: string | null;
  onSelect: (key: string) => void;
  onDelete?: (key: string) => void;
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
        title="Saved signals"
      >
        <span className="air-select__name">◈ Signals ({items.length})</span>
        <span className="air-select__caret" data-open={open}>
          ▾
        </span>
      </button>

      {open && (
        <div className="air-menu air-scroll" role="listbox">
          {items.length === 0 ? (
            <div className="air-menu__heading">No saved signals</div>
          ) : (
            items.map((item) => {
              const active = item.key === activeKey;
              return (
                <div key={item.key} className="air-menu__row" data-active={active}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-active={active}
                    className="air-menu__item air-menu__item--grow"
                    onClick={() => {
                      onSelect(item.key);
                      setOpen(false);
                    }}
                  >
                    <span>
                      {item.label}
                      {item.sub ? (
                        <span className="ml-2 text-[color:var(--air-faint)]">{item.sub}</span>
                      ) : null}
                    </span>
                    {active && <span className="air-menu__check">✓</span>}
                  </button>
                  {onDelete && (
                    <button
                      type="button"
                      className="air-menu__del"
                      title={`Delete ${item.label}`}
                      aria-label={`Delete ${item.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(item.key);
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

/** Human byte-size label for a saved signal (matches the firmware's compact feel). */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
