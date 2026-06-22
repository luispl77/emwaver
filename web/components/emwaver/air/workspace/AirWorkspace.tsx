"use client";

import React from "react";
import {
  DockviewReact,
  themeAbyss,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
} from "dockview";
import "dockview/dist/styles/dockview.css";

import { ScriptPanel } from "@/components/emwaver/air/workspace/panels/ScriptPanel";
import { ConsolePanel } from "@/components/emwaver/air/workspace/panels/ConsolePanel";
import { AgentPanel } from "@/components/emwaver/air/workspace/panels/AgentPanel";
import { LedTab } from "@/components/emwaver/air/workspace/LedTab";
import { clearLayout, loadLayout, saveLayout } from "@/components/emwaver/air/workspace/layout-storage";

export type PanelId = "script" | "console" | "agent";

interface PanelDef {
  id: PanelId;
  title: string;
}

/** Canonical panel set. `component` id === panel id; all use the LED tab. */
export const PANEL_DEFS: PanelDef[] = [
  { id: "script", title: "Script" },
  { id: "console", title: "Console" },
  { id: "agent", title: "AI agent" },
];

const TITLES: Record<PanelId, string> = Object.fromEntries(
  PANEL_DEFS.map((d) => [d.id, d.title]),
) as Record<PanelId, string>;

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  script: ScriptPanel,
  console: ConsolePanel,
  agent: AgentPanel,
};

const tabComponents = { led: LedTab };

/** Build the default arrangement: Script hero, Console right, Agent bottom. */
function buildDefault(api: DockviewApi) {
  api.addPanel({ id: "script", component: "script", tabComponent: "led", title: TITLES.script });
  api.addPanel({
    id: "agent",
    component: "agent",
    tabComponent: "led",
    title: TITLES.agent,
    initialHeight: 240,
    position: { referencePanel: "script", direction: "below" },
  });
  api.addPanel({
    id: "console",
    component: "console",
    tabComponent: "led",
    title: TITLES.console,
    initialWidth: 460,
    position: { referencePanel: "script", direction: "right" },
  });
}

/** Imperative handle the header's View menu drives. */
export interface WorkspaceHandle {
  isOpen: (id: PanelId) => boolean;
  toggle: (id: PanelId) => void;
  reset: () => void;
}

export function AirWorkspace({
  handleRef,
  onOpenChange,
}: {
  handleRef: React.MutableRefObject<WorkspaceHandle | null>;
  /** Reports which panels are currently open, for the View-menu checkmarks. */
  onOpenChange?: (openIds: PanelId[]) => void;
}) {
  const apiRef = React.useRef<DockviewApi | null>(null);
  const saveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const emitOpen = React.useCallback(() => {
    const api = apiRef.current;
    if (!api || !onOpenChange) return;
    onOpenChange(PANEL_DEFS.map((d) => d.id).filter((id) => api.getPanel(id) !== undefined));
  }, [onOpenChange]);

  const addPanel = React.useCallback((id: PanelId) => {
    apiRef.current?.addPanel({ id, component: id, tabComponent: "led", title: TITLES[id] });
  }, []);

  const onReady = React.useCallback(
    (event: DockviewReadyEvent) => {
      const api = event.api;
      apiRef.current = api;

      const saved = loadLayout();
      let restored = false;
      if (saved) {
        try {
          api.fromJSON(saved);
          restored = api.panels.length > 0;
        } catch {
          restored = false;
        }
      }
      if (!restored) {
        api.clear();
        buildDefault(api);
      }

      handleRef.current = {
        isOpen: (id) => api.getPanel(id) !== undefined,
        toggle: (id) => {
          const panel = api.getPanel(id);
          if (panel) api.removePanel(panel);
          else addPanel(id);
        },
        reset: () => {
          clearLayout();
          api.clear();
          buildDefault(api);
          emitOpen();
        },
      };

      emitOpen();
      api.onDidLayoutChange(() => {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          // The api can be disposed (StrictMode remount / unmount) before this
          // deferred save fires; toJSON on a disposed dockview throws.
          if (apiRef.current !== api) return;
          try {
            saveLayout(api.toJSON());
          } catch {
            /* api disposed mid-flight — drop this save */
          }
        }, 250);
        emitOpen();
      });
    },
    [handleRef, addPanel, emitOpen],
  );

  React.useEffect(() => {
    // DockviewReact owns the api's lifecycle and disposes it on unmount; calling
    // dispose() here too double-disposes (→ "resource already disposed"). Only
    // cancel our pending timer and release the ref.
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      apiRef.current = null;
    };
  }, []);

  return (
    <DockviewReact
      className="air-dock"
      theme={themeAbyss}
      components={components}
      tabComponents={tabComponents}
      onReady={onReady}
    />
  );
}
