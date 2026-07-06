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
import { WelcomePanel } from "@/components/emwaver/air/workspace/panels/WelcomePanel";
import { SessionPanel } from "@/components/emwaver/air/workspace/panels/SessionPanel";
import { LedTab } from "@/components/emwaver/air/workspace/LedTab";
import { clearLayout, loadLayout, saveLayout } from "@/components/emwaver/air/workspace/layout-storage";

export type PanelId = "welcome" | "script" | "console" | "agent";

interface PanelDef {
  id: PanelId;
  title: string;
}

/** Canonical panel set. `component` id === panel id; all use the LED tab. */
export const PANEL_DEFS: PanelDef[] = [
  { id: "welcome", title: "Get started" },
  { id: "script", title: "Script" },
  { id: "console", title: "Console" },
  { id: "agent", title: "AI agent" },
];

const TITLES: Record<PanelId, string> = Object.fromEntries(
  PANEL_DEFS.map((d) => [d.id, d.title]),
) as Record<PanelId, string>;

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  welcome: WelcomePanel,
  script: ScriptPanel,
  console: ConsolePanel,
  agent: AgentPanel,
  // Side-by-side script sessions: dynamic panels (id `session:<sid>`), any
  // number of them. Restored layouts recreate them — SessionPanel registers its
  // session state on mount and keeps its script choice in the panel params.
  session: SessionPanel,
};

const tabComponents = { led: LedTab };

/**
 * Build the default arrangement: Get-started and Script side by side. Console and
 * Agent stay closed by default (the header's View menu opens them on demand). When
 * the Get-started tab has been dismissed (`showWelcome` false) the Script panel
 * fills the workspace alone.
 */
function buildDefault(api: DockviewApi, showWelcome: boolean) {
  if (showWelcome) {
    api.addPanel({ id: "welcome", component: "welcome", tabComponent: "led", title: TITLES.welcome });
    api.addPanel({
      id: "script",
      component: "script",
      tabComponent: "led",
      title: TITLES.script,
      position: { referencePanel: "welcome", direction: "right" },
    });
    api.getPanel("welcome")?.api.setActive();
  } else {
    api.addPanel({ id: "script", component: "script", tabComponent: "led", title: TITLES.script });
  }
}

/** Imperative handle the header's View menu drives. */
export interface WorkspaceHandle {
  isOpen: (id: PanelId) => boolean;
  toggle: (id: PanelId) => void;
  reset: () => void;
  /** Open a new side-by-side script session panel (next to the Script panel). */
  addSession: () => void;
}

export function AirWorkspace({
  handleRef,
  onOpenChange,
  shouldShowWelcome,
  onWelcomeClosed,
}: {
  handleRef: React.MutableRefObject<WorkspaceHandle | null>;
  /** Reports which panels are currently open, for the View-menu checkmarks. */
  onOpenChange?: (openIds: PanelId[]) => void;
  /** Read synchronously at build time: include the Get-started tab on first run. */
  shouldShowWelcome?: () => boolean;
  /** Fired when the Get-started tab transitions from open → closed, so the
   *  dismissal persists (and the mobile banner stays in sync). */
  onWelcomeClosed?: () => void;
}) {
  const apiRef = React.useRef<DockviewApi | null>(null);
  const saveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const hadWelcome = React.useRef(false);

  const emitOpen = React.useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const open = PANEL_DEFS.map((d) => d.id).filter((id) => api.getPanel(id) !== undefined);
    const hasWelcome = open.includes("welcome");
    if (hadWelcome.current && !hasWelcome) onWelcomeClosed?.();
    hadWelcome.current = hasWelcome;
    onOpenChange?.(open);
  }, [onOpenChange, onWelcomeClosed]);

  const addPanel = React.useCallback((id: PanelId) => {
    apiRef.current?.addPanel({ id, component: id, tabComponent: "led", title: TITLES[id] });
  }, []);

  // Session ids only need to be unique within the live layout; the counter
  // restarts every mount, so skip ids that a restored layout already uses.
  const sessionSeq = React.useRef(0);
  const addSession = React.useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    let sid: string;
    do {
      sid = `s${++sessionSeq.current}`;
    } while (api.getPanel(`session:${sid}`));
    api.addPanel({
      id: `session:${sid}`,
      component: "session",
      tabComponent: "led",
      title: "Script session",
      params: { sessionId: sid },
      ...(api.getPanel("script")
        ? { position: { referencePanel: "script", direction: "right" as const } }
        : {}),
    });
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
        buildDefault(api, shouldShowWelcome ? shouldShowWelcome() : true);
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
          buildDefault(api, true);
          emitOpen();
        },
        addSession,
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
    [handleRef, addPanel, addSession, emitOpen, shouldShowWelcome],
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
