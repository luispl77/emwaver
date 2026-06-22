"use client";

import React from "react";

/**
 * User-tunable interface preferences for /air. These are purely cosmetic local
 * settings (never device or account state), persisted per-browser and applied to
 * the document root (`<html>`) as a CSS variable + data-attributes that the theme
 * reads (see app/air/air-theme.css). The Settings modal is the only editor.
 *
 * The root (not `.air-app`) is the carrier so a pre-paint inline script in
 * app/air/layout.tsx can apply the saved values before React hydrates — without
 * it the default look would paint first and then snap, a visible flash. That
 * script mirrors `load()`/`clampOpacity` and `applyToRoot` below; keep them in
 * sync if the keys change.
 */
export interface AirSettings {
  /** Glass translucency multiplier for panels + chrome (0.5 = airy, 1 = solid). */
  opacity: number;
  /** Show the layered photo + grid + glow backdrop behind the panels. */
  backdrop: boolean;
  /** Primary accent hue used by buttons, LEDs, and highlights. */
  accent: "blue" | "cyan" | "green" | "violet";
  /** Disable entrance animations + LED pulse (independent of the OS setting). */
  reduceMotion: boolean;
  /** Tune the ambient radio in automatically on page load. */
  autoplayRadio: boolean;
}

export const DEFAULT_SETTINGS: AirSettings = {
  opacity: 0.5,
  backdrop: true,
  accent: "blue",
  reduceMotion: false,
  autoplayRadio: true,
};

export const OPACITY_MIN = 0.5;
export const OPACITY_MAX = 1;

const STORAGE_KEY = "emwaver-air-settings";

function load(): AirSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AirSettings>;
    // Merge over defaults so a missing/new key is filled and bad values clamp.
    return {
      opacity: clampOpacity(typeof parsed.opacity === "number" ? parsed.opacity : DEFAULT_SETTINGS.opacity),
      backdrop: typeof parsed.backdrop === "boolean" ? parsed.backdrop : DEFAULT_SETTINGS.backdrop,
      accent: isAccent(parsed.accent) ? parsed.accent : DEFAULT_SETTINGS.accent,
      reduceMotion:
        typeof parsed.reduceMotion === "boolean" ? parsed.reduceMotion : DEFAULT_SETTINGS.reduceMotion,
      autoplayRadio:
        typeof parsed.autoplayRadio === "boolean" ? parsed.autoplayRadio : DEFAULT_SETTINGS.autoplayRadio,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function clampOpacity(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_SETTINGS.opacity;
  return Math.min(OPACITY_MAX, Math.max(OPACITY_MIN, v));
}

function isAccent(v: unknown): v is AirSettings["accent"] {
  return v === "blue" || v === "cyan" || v === "green" || v === "violet";
}

/** Apply settings to `<html>` — the same surface the pre-paint script writes. */
function applyToRoot(s: AirSettings): void {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.style.setProperty("--air-ui-alpha", String(s.opacity));
  toggleAttr(el, "data-air-accent", s.accent !== "blue" ? s.accent : null);
  toggleAttr(el, "data-air-backdrop", s.backdrop ? null : "off");
  toggleAttr(el, "data-air-motion", s.reduceMotion ? "off" : null);
}

function toggleAttr(el: Element, name: string, value: string | null): void {
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

export interface UseAirSettings {
  settings: AirSettings;
  update: <K extends keyof AirSettings>(key: K, value: AirSettings[K]) => void;
  reset: () => void;
}

export function useAirSettings(): UseAirSettings {
  // Lazy-read storage so the first client render already holds the saved values.
  // Nothing in the SSR markup depends on `settings` (the modal is closed), so the
  // server's DEFAULT_SETTINGS vs. the client's stored values is not a hydration
  // mismatch — and the pre-paint script has already styled <html> regardless.
  const [settings, setSettings] = React.useState<AirSettings>(load);

  // Keep <html> in sync with state. On mount this re-asserts what the pre-paint
  // script already set (no visual change); on every change it applies live.
  React.useEffect(() => applyToRoot(settings), [settings]);

  const persist = React.useCallback((next: AirSettings) => {
    setSettings(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable — keep the in-memory value */
    }
  }, []);

  const update = React.useCallback(
    <K extends keyof AirSettings>(key: K, value: AirSettings[K]) => {
      setSettings((prev) => {
        const next = {
          ...prev,
          [key]: key === "opacity" ? clampOpacity(value as number) : value,
        } as AirSettings;
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    },
    [],
  );

  const reset = React.useCallback(() => persist(DEFAULT_SETTINGS), [persist]);

  return { settings, update, reset };
}
