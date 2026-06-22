"use client";

import React from "react";

const VIDEO_ID = "hssdZht5j9I";
// Length of the mix (seconds). Tuning in mid-stream is the whole point, so each
// time the radio is switched on we drop into a random spot rather than 0:00.
const TRACK_SECONDS = 2095;
// Stay clear of the final stretch so a random start never lands on the outro.
const SEEK_CEILING = 0.92;
const randomStart = () => Math.floor(Math.random() * TRACK_SECONDS * SEEK_CEILING);
const radioSrc = (start: number) =>
  `https://www.youtube-nocookie.com/embed/${VIDEO_ID}` +
  `?autoplay=1&start=${start}&playsinline=1&rel=0&modestbranding=1&controls=1` +
  // loop needs playlist=<id> for a single video; restarts from 0:00 at the end
  // (the random start still applies to the first play).
  `&loop=1&playlist=${VIDEO_ID}`;

export interface RadioControls {
  on: boolean;
  /** Random second to tune into; refreshed each time the radio is switched on. */
  startAt: number;
  toggle: () => void;
}

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface IframeHTMLAttributes<T> {
    credentialless?: boolean | "";
  }
}

/**
 * Headless "tune in" state. The actual YouTube iframe is mounted directly from
 * that state instead of through the YouTube IFrame API: /air runs with
 * COEP: require-corp, and the cross-origin API script can be blocked before it
 * gets a chance to create a player. A visible credentialless iframe is
 * embeddable from a cross-origin-isolated page, gives YouTube a real media
 * surface, and unmounting it stops playback cleanly.
 *
 * Split from its button so a single player instance can drive both the desktop
 * top-bar toggle and the mobile overflow-menu item: AirControlPanel holds this
 * hook and renders <RadioHost> once (persistently), so the iframe survives the
 * mobile menu opening and closing — the host stays mounted regardless.
 */
export function useRadio(autoStart = false): RadioControls {
  const [state, setState] = React.useState({ on: false, startAt: 0 });
  const toggle = React.useCallback(() => {
    // Switching on tunes into a fresh random point; off just stops.
    setState((s) => (s.on ? { ...s, on: false } : { on: true, startAt: randomStart() }));
  }, []);

  // Auto-tune on load when the setting is enabled. Done in an effect (not initial
  // state) so it stays client-only — no SSR/hydration mismatch from the iframe.
  // Fires once: re-enabling later won't yank a track the user just stopped.
  // NB: the browser autoplay policy may still hold sound until the first click on
  // a cold load; on engaged/return visits it starts on its own.
  const autoTuned = React.useRef(false);
  React.useEffect(() => {
    if (autoStart && !autoTuned.current) {
      autoTuned.current = true;
      setState({ on: true, startAt: randomStart() });
    }
  }, [autoStart]);

  return { on: state.on, startAt: state.startAt, toggle };
}

/** Visible YouTube player host. */
export function RadioHost({ on, startAt, onClose }: { on: boolean; startAt: number; onClose: () => void }) {
  if (!on) return null;
  return (
    <section className="air-radio-host" aria-label="Radio player">
      <div className="air-radio-host__bar">
        <span className="air-led air-led--cyan" />
        <span className="air-radio-host__title">Radio</span>
        <a
          href={`https://www.youtube.com/watch?v=${VIDEO_ID}&t=${startAt}s`}
          target="_blank"
          rel="noreferrer"
          className="air-radio-host__link"
        >
          YouTube
        </a>
        <button type="button" className="air-radio-host__close" onClick={onClose} aria-label="Close radio">
          ×
        </button>
      </div>
      <iframe
        className="air-radio-host__iframe"
        src={radioSrc(startAt)}
        title="EMWaver radio"
        // Must be present before iframe navigation starts; setting it from a ref
        // is too late and Chrome shows a broken document under COEP.
        credentialless=""
        allow="autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </section>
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

/** Desktop top-bar radio button. Presentational — the player lives in useRadio.
 *  Labelled (glyph + "Radio") so it reads as the play control, not just an icon. */
export function RadioButton({ on, toggle }: { on: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      className={`air-btn air-radio-btn${on ? " is-on" : ""}`}
      onClick={toggle}
      aria-pressed={on}
      aria-label={on ? "Stop radio" : "Play radio"}
      title={on ? "Radio — tap to stop" : "Radio — tune into the mix"}
    >
      <RadioGlyph />
      <span className="air-radio-btn__label">{on ? "Radio · On" : "Radio"}</span>
    </button>
  );
}
