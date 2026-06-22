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

/**
 * Mobile workspace (< lg): one full-bleed view at a time, with no card chrome.
 * Which view is shown is driven by the single header dropdown (AirMobileMenu);
 * this just renders the active panel. Every panel stays mounted (hidden when
 * off-screen), so the script keeps rendering, the agent keeps its thread, and
 * the console keeps its scroll while in the background. The device engine lives
 * in AirControlPanel and runs regardless of which view is up.
 */
export function AirMobileWorkspace({ active }: { active: PanelId }) {
  return (
    <div className="air-mobile">
      <div className="air-mobile__stage">
        {PANEL_DEFS.map((v) => {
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
