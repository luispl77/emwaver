"use client";

import React from "react";
import { createPortal } from "react-dom";

/**
 * A `.air-menu` popover that escapes overflow-clipping ancestors. The picker
 * dropdowns live in the panel head, which on mobile scrolls horizontally
 * (`overflow-x: auto`) — and since `overflow-x: auto` forces `overflow-y` to
 * clip too, a plain absolutely-positioned menu gets cropped to the slim
 * toolbar. Rendering the menu in a body portal with fixed coordinates anchored
 * to the trigger sidesteps the clip entirely while keeping the same visuals.
 *
 * The menu is right-aligned to the trigger (matching the old `right: 0`) and
 * closes on outside click, Escape, scroll, or resize — repositioning on the fly
 * is overkill since any scroll/resize dismisses it.
 */
export function AnchoredMenu({
  open,
  onClose,
  anchorRef,
  className,
  children,
  role,
}: {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  className?: string;
  children: React.ReactNode;
  role?: string;
}) {
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [pos, setPos] = React.useState<{ top: number; right: number } | null>(null);

  React.useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    setPos({
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  }, [open, anchorRef]);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchorRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    // A page/toolbar scroll moves the anchor, so dismiss — but ignore scrolls
    // inside the menu's own list, which would otherwise close it as you browse.
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [open, onClose, anchorRef]);

  if (!open || !pos || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      role={role}
      className={className}
      style={{ position: "fixed", top: pos.top, right: pos.right }}
    >
      {children}
    </div>,
    document.body,
  );
}
