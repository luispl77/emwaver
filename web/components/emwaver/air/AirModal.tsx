"use client";

import React from "react";

import { ModalPortal } from "@/components/emwaver/ModalPortal";

/**
 * Instrument-style modal used for the one-shot flows (flash / provision) that
 * don't need to stay on-screen alongside the live panels. Scoped styling lives
 * in app/air/air-theme.css under the `.air-scope` token scope, which we re-assert
 * on the portal root (it renders into document.body, outside /air).
 */
export function AirModal({
  open,
  onClose,
  title,
  step,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  step?: string;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <ModalPortal>
      <div className="air-scope air-modal-backdrop" onMouseDown={onClose}>
        <div className="air-modal" onMouseDown={(e) => e.stopPropagation()}>
          <div className="air-modal__head">
            {step && <span className="air-modal__step">{step}</span>}
            <span className="air-modal__title">{title}</span>
            <button type="button" className="air-modal__close" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
          <div className="air-modal__body air-scroll">{children}</div>
        </div>
      </div>
    </ModalPortal>
  );
}
