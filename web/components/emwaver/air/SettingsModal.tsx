"use client";

import React from "react";

import { AirModal } from "@/components/emwaver/air/AirModal";
import {
  type AirSettings,
  type UseAirSettings,
  DEFAULT_SETTINGS,
  OPACITY_MIN,
  OPACITY_MAX,
} from "@/components/emwaver/air/useAirSettings";

const ACCENTS: { id: AirSettings["accent"]; label: string; swatch: string }[] = [
  { id: "blue", label: "Blue", swatch: "#5b9dff" },
  { id: "cyan", label: "Cyan", swatch: "#3fc6f0" },
  { id: "green", label: "Green", swatch: "#36e6a2" },
  { id: "violet", label: "Violet", swatch: "#9d8cff" },
];

/**
 * Interface settings for /air: cosmetic, per-browser preferences (glass
 * translucency, backdrop, accent, motion) applied live to the `.air-app` root.
 * Owns no device/account state — see useAirSettings for persistence.
 */
export function SettingsModal({
  open,
  onClose,
  settings,
  update,
  reset,
}: {
  open: boolean;
  onClose: () => void;
} & Pick<UseAirSettings, "settings" | "update" | "reset">) {
  const isDefault =
    settings.opacity === DEFAULT_SETTINGS.opacity &&
    settings.backdrop === DEFAULT_SETTINGS.backdrop &&
    settings.accent === DEFAULT_SETTINGS.accent &&
    settings.reduceMotion === DEFAULT_SETTINGS.reduceMotion &&
    settings.autoplayRadio === DEFAULT_SETTINGS.autoplayRadio;

  const opacityPct = Math.round(settings.opacity * 100);

  return (
    <AirModal open={open} onClose={onClose} title="Settings">
      <div className="air-settings">
        {/* Glass translucency */}
        <div className="air-set-row">
          <div className="air-set-row__text">
            <span className="air-set-row__label">Interface opacity</span>
            <span className="air-set-row__hint">
              How solid the panels and chrome appear over the backdrop.
            </span>
          </div>
          <div className="air-set-row__control air-set-slider">
            <input
              type="range"
              min={OPACITY_MIN}
              max={OPACITY_MAX}
              step={0.05}
              value={settings.opacity}
              onChange={(e) => update("opacity", Number(e.target.value))}
              aria-label="Interface opacity"
            />
            <span className="air-set-slider__val">{opacityPct}%</span>
          </div>
        </div>

        {/* Accent color */}
        <div className="air-set-row">
          <div className="air-set-row__text">
            <span className="air-set-row__label">Accent color</span>
            <span className="air-set-row__hint">Buttons, LEDs, and highlights.</span>
          </div>
          <div className="air-set-row__control air-set-swatches" role="radiogroup" aria-label="Accent color">
            {ACCENTS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={settings.accent === a.id}
                data-active={settings.accent === a.id}
                className="air-set-swatch"
                style={{ "--swatch": a.swatch } as React.CSSProperties}
                onClick={() => update("accent", a.id)}
                title={a.label}
              >
                <span className="air-set-swatch__dot" />
              </button>
            ))}
          </div>
        </div>

        {/* Backdrop toggle */}
        <div className="air-set-row">
          <div className="air-set-row__text">
            <span className="air-set-row__label">Background visuals</span>
            <span className="air-set-row__hint">
              The layered photo, grid, and glow behind the workspace.
            </span>
          </div>
          <Toggle
            checked={settings.backdrop}
            onChange={(v) => update("backdrop", v)}
            label="Background visuals"
          />
        </div>

        {/* Reduce motion */}
        <div className="air-set-row">
          <div className="air-set-row__text">
            <span className="air-set-row__label">Reduce motion</span>
            <span className="air-set-row__hint">
              Turn off entrance animations and the link-status pulse.
            </span>
          </div>
          <Toggle
            checked={settings.reduceMotion}
            onChange={(v) => update("reduceMotion", v)}
            label="Reduce motion"
          />
        </div>

        {/* Auto-play radio */}
        <div className="air-set-row">
          <div className="air-set-row__text">
            <span className="air-set-row__label">Auto-play radio on load</span>
            <span className="air-set-row__hint">
              Tune the ambient radio in when /air opens. Your browser may hold the
              sound until you first interact with the page.
            </span>
          </div>
          <Toggle
            checked={settings.autoplayRadio}
            onChange={(v) => update("autoplayRadio", v)}
            label="Auto-play radio on load"
          />
        </div>

        <div className="air-set-foot">
          <span className="air-set-foot__note">Settings are saved in this browser only.</span>
          <button
            type="button"
            className="air-btn"
            onClick={reset}
            disabled={isDefault}
            title="Restore the default interface settings"
          >
            Reset to defaults
          </button>
        </div>
      </div>
    </AirModal>
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="air-set-toggle"
      data-on={checked}
      onClick={() => onChange(!checked)}
    >
      <span className="air-set-toggle__knob" />
    </button>
  );
}
