"use client";

import React from "react";

/**
 * "View ▾" dropdown for the /air top bar: toggle which workspace panels are shown
 * (checkmark = open) and reset the layout to the default arrangement. Mirrors the
 * `air-menu` popover pattern (click-outside + Escape to close) used by SetupMenu
 * and ScriptPicker.
 *
 * Generic over the panel-id type so callers keep their narrow id union end-to-end.
 */
export function ViewMenu<T extends string>({
  panels,
  openIds,
  disabled,
  onToggle,
  onReset,
}: {
  panels: { id: T; title: string }[];
  openIds: T[];
  /** Disabled on the stacked (mobile) fallback, where there's no dock to drive. */
  disabled?: boolean;
  onToggle: (id: T) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const openSet = React.useMemo(() => new Set(openIds), [openIds]);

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
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          disabled
            ? "Panel layout is available on the desktop workspace"
            : "Show or hide workspace panels, and reset the layout"
        }
      >
        View <span className="air-select__caret" data-open={open}>▾</span>
      </button>

      {open && (
        <div className="air-menu" role="menu">
          <div className="air-menu__heading">Panels</div>
          {panels.map((p) => {
            const shown = openSet.has(p.id);
            return (
              <button
                key={p.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={shown}
                data-active={shown}
                className="air-menu__item"
                onClick={() => onToggle(p.id)}
              >
                <span>{p.title}</span>
                {shown ? <span className="air-menu__check">✓</span> : null}
              </button>
            );
          })}
          <div className="air-menu__sep" />
          <button
            type="button"
            role="menuitem"
            className="air-menu__item"
            onClick={() => {
              onReset();
              setOpen(false);
            }}
          >
            Reset layout
          </button>
        </div>
      )}
    </div>
  );
}
