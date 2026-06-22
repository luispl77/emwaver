"use client";

import React from "react";

/**
 * Compact script selector for the runtime panel header: a `name.emw ▾` button
 * that opens a scrollable popover list. Near-zero footprint until opened, so it
 * scales to any number of scripts without eating panel space.
 *
 * The list is grouped: read-only built-in entry scripts on top, then the signed
 * in user's saved files (Slice 6), each of which can be deleted inline. Items
 * carry an opaque `key` the parent maps back to a built-in name or a saved id.
 */
export type ScriptPickerItem = {
  /** Opaque selection key (built-in name, or `user:<id>`). */
  key: string;
  label: string;
  /** User files can be deleted; built-ins cannot. */
  deletable?: boolean;
};

export type ScriptPickerGroup = {
  heading: string;
  items: ScriptPickerItem[];
};

export function ScriptPicker({
  groups,
  selectedKey,
  selectedLabel,
  onSelect,
  onDelete,
  onManage,
}: {
  groups: ScriptPickerGroup[];
  selectedKey: string;
  selectedLabel: string;
  onSelect: (key: string) => void;
  onDelete?: (key: string) => void;
  /** Optional footer action that opens the full Scripts manager. */
  onManage?: () => void;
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
        <span className="air-select__name">{selectedLabel}.emw</span>
        <span className="air-select__caret" data-open={open}>
          ▾
        </span>
      </button>

      {open && (
        <div className="air-menu air-scroll" role="listbox">
          {groups
            .filter((g) => g.items.length > 0)
            .map((group) => (
              <div key={group.heading}>
                <div className="air-menu__heading">{group.heading}</div>
                {group.items.map((item) => {
                  const active = item.key === selectedKey;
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
                        <span>{item.label}.emw</span>
                        {active && <span className="air-menu__check">✓</span>}
                      </button>
                      {item.deletable && onDelete && (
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
                })}
              </div>
            ))}
          {onManage && (
            <div className="air-menu__row air-menu__row--footer">
              <button
                type="button"
                className="air-menu__item air-menu__item--grow"
                onClick={() => {
                  onManage();
                  setOpen(false);
                }}
              >
                <span>⚙ Manage scripts…</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
