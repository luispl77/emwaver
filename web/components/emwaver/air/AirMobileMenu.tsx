"use client";

import React from "react";
import Link from "next/link";

import { DevicePicker } from "@/components/emwaver/air/DevicePicker";
import { RadioGlyph } from "@/components/emwaver/air/RadioToggle";
import { PANEL_DEFS, type PanelId } from "@/components/emwaver/air/workspace/AirWorkspace";
import { useEmwaverSession } from "@/components/emwaver/useEmwaverSession";
import type { DeviceInfo } from "@/lib/emwaver/clientAuth";

const LABELS: Record<PanelId, string> = {
  welcome: "Get started",
  script: "Script",
  console: "Console",
  agent: "AI agent",
};

/**
 * The entire /air top-bar control cluster, collapsed into one dropdown for
 * phones (< lg). On a narrow screen the row of device picker + Connect + link
 * status + Home + Setup + View + Radio + Settings + Account overflows and
 * overlaps, so below lg the header shows just the wordmark and this single menu
 * button; everything lives behind it.
 *
 * Items call the same handlers the desktop bar does — this is pure chrome, no
 * new behaviour. The radio player and the rich Account menu stay mounted in the
 * header (this only renders their controls), so toggling the menu never tears
 * down a playing track or an open session.
 */
export function AirMobileMenu({
  // View switcher
  activeView,
  onSelectView,
  showWelcome,
  onDismissWelcome,
  // Device + connection
  devices,
  deviceId,
  onSelectDevice,
  devicesLoading,
  connected,
  connecting,
  onConnect,
  onDisconnect,
  linkLabel,
  linkLed,
  // Setup
  updateAvailable,
  onOta,
  onFlash,
  onProvision,
  // Misc
  onSettings,
  radioOn,
  onToggleRadio,
}: {
  activeView: PanelId;
  onSelectView: (id: PanelId) => void;
  showWelcome: boolean;
  onDismissWelcome: () => void;
  devices: DeviceInfo[] | null;
  deviceId: string;
  onSelectDevice: (id: string) => void;
  devicesLoading: boolean;
  connected: boolean;
  connecting: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  linkLabel: string;
  linkLed: string;
  updateAvailable: boolean;
  onOta: () => void;
  onFlash: () => void;
  onProvision: () => void;
  onSettings: () => void;
  radioOn: boolean;
  onToggleRadio: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const { user, authEnabled, signingIn, login, logout } = useEmwaverSession();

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

  const views = PANEL_DEFS.filter((d) => d.id !== "welcome" || showWelcome);
  const attn = updateAvailable;

  const close = () => setOpen(false);

  return (
    <div className="air-select-wrap" ref={ref}>
      <button
        type="button"
        className="air-btn air-mobile-menu__btn"
        onClick={() => setOpen((o) => !o)}
        data-attn={attn || undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Menu"
        title="Menu"
      >
        {/* Hamburger; the link LED rides alongside it so status is glanceable. */}
        <span className={`air-led ${linkLed}`} />
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M3 6h18M3 12h18M3 18h18" />
        </svg>
      </button>

      {open ? (
        <div className="air-menu air-mobile-menu" role="menu">
          {/* View */}
          <div className="air-menu__heading">View</div>
          {views.map((v) => (
            <button
              key={v.id}
              type="button"
              role="menuitemradio"
              aria-checked={activeView === v.id}
              data-active={activeView === v.id}
              className="air-menu__item"
              onClick={() => {
                onSelectView(v.id);
                close();
              }}
            >
              <span>{LABELS[v.id]}</span>
              {activeView === v.id ? <span className="air-menu__check">✓</span> : null}
            </button>
          ))}
          {showWelcome ? (
            <button
              type="button"
              role="menuitem"
              className="air-menu__item air-menu__item--quiet"
              onClick={() => {
                onDismissWelcome();
                if (activeView === "welcome") onSelectView("script");
                close();
              }}
            >
              Dismiss get started
            </button>
          ) : null}

          <div className="air-menu__sep" />

          {/* Device + connection */}
          <div className="air-menu__heading">
            Device · <span className="text-[color:var(--air-dim)]">{linkLabel}</span>
          </div>
          <div className="air-mobile-menu__field">
            <DevicePicker
              devices={devices}
              deviceId={deviceId}
              onSelect={onSelectDevice}
              disabled={connected || connecting}
              loading={devicesLoading}
            />
          </div>
          {connected ? (
            <button
              type="button"
              role="menuitem"
              className="air-menu__item air-menu__item--danger"
              onClick={() => {
                onDisconnect();
                close();
              }}
            >
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="air-menu__item air-menu__item--accent"
              disabled={connecting}
              onClick={() => {
                onConnect();
                close();
              }}
            >
              {connecting ? "Connecting…" : "Connect"}
            </button>
          )}

          <div className="air-menu__sep" />

          {/* Setup */}
          <div className="air-menu__heading">Setup</div>
          <button
            type="button"
            role="menuitem"
            className="air-menu__item"
            onClick={() => {
              onOta();
              close();
            }}
          >
            <span>Update firmware (OTA)</span>
            {updateAvailable ? <span className="air-menu__check">●</span> : null}
          </button>
          <button
            type="button"
            role="menuitem"
            className="air-menu__item"
            onClick={() => {
              onFlash();
              close();
            }}
          >
            Flash over USB
          </button>
          <button
            type="button"
            role="menuitem"
            className="air-menu__item"
            onClick={() => {
              onProvision();
              close();
            }}
          >
            Provision Wi-Fi
          </button>

          <div className="air-menu__sep" />

          {/* Misc */}
          <button
            type="button"
            role="menuitem"
            data-active={radioOn}
            className="air-menu__item"
            onClick={onToggleRadio}
          >
            <RadioGlyph />
            <span>{radioOn ? "Radio — tap to stop" : "Radio — tune in"}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="air-menu__item"
            onClick={() => {
              onSettings();
              close();
            }}
          >
            Interface settings
          </button>
          <Link href="/" role="menuitem" className="air-menu__item" onClick={close}>
            ← Home
          </Link>

          {authEnabled ? (
            <>
              <div className="air-menu__sep" />
              {user ? (
                <button
                  type="button"
                  role="menuitem"
                  className="air-menu__item"
                  onClick={() => {
                    void logout();
                    close();
                  }}
                >
                  Sign out{user.email ? ` · ${user.email}` : ""}
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  className="air-menu__item air-menu__item--accent"
                  disabled={signingIn}
                  onClick={() => {
                    void login();
                  }}
                >
                  {signingIn ? "Signing in…" : "Sign in"}
                </button>
              )}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
