"use client";

import React from "react";

// A long synthwave/lofi mix — tuning in mid-stream (not from 0:00) is the whole
// point, so on each start we seek to a random spot in the track.
const VIDEO_ID = "hssdZht5j9I";
// Avoid the last sliver of the video so a random seek never lands on the outro.
const SEEK_CEILING = 0.92;
const DEFAULT_VOLUME = 55;

// YT player states we care about (https://developers.google.com/youtube/iframe_api_reference#Events).
const PLAYING = 1;
const PAUSED = 2;
const ENDED = 0;

// Minimal YT IFrame API surface we touch (the API is loaded at runtime, untyped).
interface YTPlayer {
  getDuration(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  setVolume(volume: number): void;
}
interface YTNamespace {
  Player: new (el: HTMLElement, opts: unknown) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

// Load the IFrame Player API once, resolving when window.YT is usable. The API
// signals readiness through a single global callback, so we chain any existing
// one rather than clobbering it.
let apiPromise: Promise<YTNamespace> | null = null;
function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<YTNamespace>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      if (window.YT) resolve(window.YT);
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
  });
  return apiPromise;
}

/**
 * A discrete "tune in" toggle for the top bar. The hidden audio-only player is
 * built on mount so the API is ready by the time the user clicks — that keeps
 * playVideo() synchronous inside the click gesture, which the browser autoplay
 * policy requires for sound. Flipping it on drops you into a random point in
 * the mix; off pauses. The iframe stays in the DOM, in-viewport but invisible
 * at a real size — off-screen or zero-size frames get playback-blocked/throttled.
 */
export function RadioToggle() {
  const [on, setOn] = React.useState(false);
  const [ready, setReady] = React.useState(false);
  // React owns this wrapper; the player iframe is created imperatively inside a
  // child node the API replaces, so React never reconciles against it.
  const hostRef = React.useRef<HTMLDivElement>(null);
  const playerRef = React.useRef<YTPlayer | null>(null);
  // If the user clicks before the player is ready, honor the intent on ready.
  const wantPlayRef = React.useRef(false);

  const seekRandom = React.useCallback((p: YTPlayer) => {
    const dur = p.getDuration();
    if (dur > 0) p.seekTo(Math.random() * dur * SEEK_CEILING, true);
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    void loadYouTubeApi().then((YT) => {
      if (cancelled || !hostRef.current || playerRef.current) return;
      const mount = document.createElement("div");
      hostRef.current.appendChild(mount);
      playerRef.current = new YT.Player(mount, {
        videoId: VIDEO_ID,
        playerVars: {
          controls: 0,
          disablekb: 1,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: (e: { target: YTPlayer }) => {
            setReady(true);
            e.target.setVolume(DEFAULT_VOLUME);
            if (wantPlayRef.current) {
              seekRandom(e.target);
              e.target.playVideo();
            }
          },
          // Mirror the player's actual state into the toggle so the glyph never
          // lies (e.g. if the browser blocks playback or the track ends).
          onStateChange: (e: { data: number }) => {
            if (e.data === PLAYING) setOn(true);
            else if (e.data === PAUSED || e.data === ENDED) setOn(false);
          },
        },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [seekRandom]);

  const toggle = React.useCallback(() => {
    const p = playerRef.current;
    if (on) {
      wantPlayRef.current = false;
      if (ready) p?.pauseVideo();
      setOn(false);
      return;
    }
    // Turn on. Play synchronously inside this click gesture when possible.
    wantPlayRef.current = true;
    setOn(true);
    if (ready && p) {
      seekRandom(p);
      p.playVideo();
    }
  }, [on, ready, seekRandom]);

  return (
    <>
      <button
        type="button"
        className={`air-btn air-btn--icon air-radio-btn${on ? " is-on" : ""}`}
        onClick={toggle}
        aria-pressed={on}
        aria-label={on ? "Stop radio" : "Play radio"}
        title={on ? "Radio — tap to stop" : "Radio — tune into the mix"}
      >
        {/* Broadcast / signal-waves glyph */}
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="2" />
          <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M5.7 5.7a9 9 0 0 0 0 12.6M18.3 5.7a9 9 0 0 1 0 12.6" />
        </svg>
      </button>
      {/* Hidden audio-only player host. Off-screen with a real size so the
          browser does not throttle playback. */}
      <div ref={hostRef} className="air-radio-host" aria-hidden="true" />
    </>
  );
}
