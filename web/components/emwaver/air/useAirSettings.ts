"use client";

import React from "react";

/**
 * User-tunable interface preferences for /air. These are purely cosmetic local
 * settings (never device or account state), persisted per-browser and applied to
 * the `.air-app` root as CSS variables / data-attributes that the theme reads
 * (see app/air/air-theme.css). The Settings modal is the only editor.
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
}

export const DEFAULT_SETTINGS: AirSettings = {
  opacity: 1,
  backdrop: true,
  accent: "blue",
  reduceMotion: false,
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

export interface UseAirSettings {
  settings: AirSettings;
  update: <K extends keyof AirSettings>(key: K, value: AirSettings[K]) => void;
  reset: () => void;
  /** Spread onto the `.air-app` root so the theme can read the live values. */
  rootProps: {
    style: React.CSSProperties;
    "data-backdrop"?: "off";
    "data-accent": AirSettings["accent"];
    "data-motion"?: "off";
  };
}

export function useAirSettings(): UseAirSettings {
  // Start from defaults for a stable SSR/first paint, then hydrate from storage
  // on mount (mirrors the other localStorage reads in AirControlPanel).
  const [settings, setSettings] = React.useState<AirSettings>(DEFAULT_SETTINGS);
  React.useEffect(() => setSettings(load()), []);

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

  const rootProps = React.useMemo(
    () => ({
      style: { "--air-ui-alpha": settings.opacity } as React.CSSProperties,
      ...(settings.backdrop ? {} : { "data-backdrop": "off" as const }),
      "data-accent": settings.accent,
      ...(settings.reduceMotion ? { "data-motion": "off" as const } : {}),
    }),
    [settings],
  );

  return { settings, update, reset, rootProps };
}
