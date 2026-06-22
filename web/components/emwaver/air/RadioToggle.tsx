"use client";

import React from "react";

const VIDEO_ID = "hssdZht5j9I";
const START_SECONDS = 657;
const RADIO_SRC =
  `https://www.youtube-nocookie.com/embed/${VIDEO_ID}` +
  `?autoplay=1&start=${START_SECONDS}&playsinline=1&rel=0&modestbranding=1&controls=0`;

export interface RadioControls {
  on: boolean;
  toggle: () => void;
}

/**
 * Headless "tune in" state. The actual YouTube iframe is mounted directly from
 * that state instead of through the YouTube IFrame API: /air runs with
 * COEP: require-corp, and the cross-origin API script can be blocked before it
 * gets a chance to create a player. A credentialless iframe is embeddable from
 * a cross-origin-isolated page, and unmounting it stops playback cleanly.
 *
 * Split from its button so a single player instance can drive both the desktop
 * top-bar toggle and the mobile overflow-menu item: AirControlPanel holds this
 * hook and renders <RadioHost> once (persistently), so the iframe survives the
 * mobile menu opening and closing — the host stays mounted regardless.
 */
export function useRadio(): RadioControls {
  const [on, setOn] = React.useState(false);
  const toggle = React.useCallback(() => setOn((value) => !value), []);
  return { on, toggle };
}

/** Invisible, real-sized player host. */
export function RadioHost({ on }: { on: boolean }) {
  const iframeRef = React.useCallback((node: HTMLIFrameElement | null) => {
    // `credentialless` lets a third-party iframe load inside /air's
    // cross-origin-isolated document without relaxing COEP for the app.
    node?.setAttribute("credentialless", "");
  }, []);

  if (!on) return null;
  return (
    <iframe
      ref={iframeRef}
      className="air-radio-host"
      src={RADIO_SRC}
      title="EMWaver radio"
      allow="autoplay; encrypted-media; picture-in-picture"
      referrerPolicy="strict-origin-when-cross-origin"
      aria-hidden="true"
    />
  );
}

/** Broadcast / signal-waves glyph, shared by the desktop button + mobile item. */
export function RadioGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="2" />
      <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M5.7 5.7a9 9 0 0 0 0 12.6M18.3 5.7a9 9 0 0 1 0 12.6" />
    </svg>
  );
}

/** Desktop top-bar radio button. Presentational — the player lives in useRadio. */
export function RadioButton({ on, toggle }: { on: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      className={`air-btn air-btn--icon air-radio-btn${on ? " is-on" : ""}`}
      onClick={toggle}
      aria-pressed={on}
      aria-label={on ? "Stop radio" : "Play radio"}
      title={on ? "Radio — tap to stop" : "Radio — tune into the mix"}
    >
      <RadioGlyph />
    </button>
  );
}
