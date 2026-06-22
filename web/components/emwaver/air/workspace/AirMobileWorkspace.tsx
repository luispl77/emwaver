"use client";

import React from "react";

import { ScriptPanel } from "@/components/emwaver/air/workspace/panels/ScriptPanel";
import { ConsolePanel } from "@/components/emwaver/air/workspace/panels/ConsolePanel";
import { AgentPanel } from "@/components/emwaver/air/workspace/panels/AgentPanel";
import { WelcomePanel } from "@/components/emwaver/air/workspace/panels/WelcomePanel";
import { PANEL_DEFS, type PanelId } from "@/components/emwaver/air/workspace/AirWorkspace";

const PANELS: Record<PanelId, React.FunctionComponent> = {
  welcome: WelcomePanel,
  script: ScriptPanel,
  console: ConsolePanel,
  agent: AgentPanel,
};

const LABELS: Record<PanelId, string> = {
  welcome: "Get started",
  script: "Script",
  console: "Console",
  agent: "AI agent",
};

/**
 * Mobile workspace (< lg): one view at a time, picked from a single dropdown at
 * the top. There's no room (or pointer) for dockview on a phone, so instead of
 * stacking every panel into a tall scroll of cards we show one full-bleed view
 * and let the others sit hidden — they stay mounted, so the script keeps
 * rendering, the agent keeps its thread, and the console keeps its scroll while
 * off-screen. The device engine lives in AirControlPanel and runs regardless of
 * which view is up.
 *
 * Get-started is just another view here (when not yet dismissed), mirroring the
 * desktop Welcome tab; dismissing it drops it from the menu and falls back to
 * Script.
 */
export function AirMobileWorkspace({
  showWelcome,
  onDismissWelcome,
}: {
  showWelcome: boolean;
  onDismissWelcome: () => void;
}) {
  const views = React.useMemo(
    () => PANEL_DEFS.filter((d) => d.id !== "welcome" || showWelcome),
    [showWelcome],
  );
  const [active, setActive] = React.useState<PanelId>(showWelcome ? "welcome" : "script");
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

  // If the active view disappears (welcome dismissed while showing), fall back to
  // the Script view so the stage never points at a missing panel.
  React.useEffect(() => {
    if (!views.some((v) => v.id === active)) setActive("script");
  }, [views, active]);

  // Close the dropdown on outside-click / Escape (mirrors the air-menu pattern).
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
    <div className="air-mobile">
      <div className="air-mobile__bar">
        <div className="air-select-wrap" ref={ref}>
          <button
            type="button"
            className="air-btn air-mobile__viewbtn"
            onClick={() => setOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={open}
            title="Switch view"
          >
            <span className="air-mobile__viewlabel">{LABELS[active]}</span>
            <span className="air-select__caret" data-open={open}>▾</span>
          </button>

          {open ? (
            <div className="air-menu air-mobile__menu" role="menu">
              <div className="air-menu__heading">View</div>
              {views.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active === v.id}
                  data-active={active === v.id}
                  className="air-menu__item"
                  onClick={() => {
                    setActive(v.id);
                    setOpen(false);
                  }}
                >
                  <span>{LABELS[v.id]}</span>
                  {active === v.id ? <span className="air-menu__check">✓</span> : null}
                </button>
              ))}
              {showWelcome ? (
                <>
                  <div className="air-menu__sep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="air-menu__item"
                    onClick={() => {
                      onDismissWelcome();
                      if (active === "welcome") setActive("script");
                      setOpen(false);
                    }}
                  >
                    Dismiss get started
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="air-mobile__stage">
        {views.map((v) => {
          const Panel = PANELS[v.id];
          return (
            <div key={v.id} className="air-mobile__view" hidden={active !== v.id} role="tabpanel">
              <Panel />
            </div>
          );
        })}
      </div>
    </div>
  );
}
