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

/** Short labels for the segmented switcher — full titles are too wide on phones. */
const TAB_LABELS: Record<PanelId, string> = {
  welcome: "Start",
  script: "Script",
  console: "Console",
  agent: "Agent",
};

/**
 * Mobile workspace: one view at a time, picked from a segmented switcher. Below
 * `lg` there's no room (or pointer) for dockview, so instead of stacking every
 * panel into a tall scroll of cards we show a single full-height view and let the
 * others sit hidden — they stay mounted, so the script keeps rendering, the agent
 * keeps its thread, and the console keeps its scroll while off-screen. The actual
 * device engine lives in AirControlPanel and runs regardless of which view is up.
 *
 * Get-started is just another view here (when not yet dismissed), mirroring the
 * desktop Welcome tab; dismissing it drops the tab and falls back to Script.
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

  // If the active view disappears (welcome dismissed while it's showing), fall
  // back to the Script view so the stage never points at a missing panel.
  React.useEffect(() => {
    if (!views.some((v) => v.id === active)) setActive("script");
  }, [views, active]);

  return (
    <div className="air-mobile">
      <div className="air-mobile__tabs" role="tablist" aria-label="Workspace view">
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={active === v.id}
            data-active={active === v.id}
            className="air-mobile__tab"
            onClick={() => setActive(v.id)}
          >
            {TAB_LABELS[v.id]}
          </button>
        ))}
        {showWelcome && active === "welcome" ? (
          <button
            type="button"
            className="air-mobile__dismiss"
            onClick={() => {
              onDismissWelcome();
              setActive("script");
            }}
            aria-label="Dismiss get started"
            title="Dismiss get started"
          >
            ✕
          </button>
        ) : null}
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
