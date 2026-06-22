"use client";

import React from "react";

import { AgentPanel as AgentChat } from "@/components/emwaver/air/AgentPanel";
import { useWorkspace } from "@/components/emwaver/air/workspace/WorkspaceContext";

/** AI agent panel body — the chat thread, grounded in live device context. */
export function AgentPanel() {
  const w = useWorkspace();
  return (
    <div className="air-pane">
      <div className="air-panel__head">
        <span className="air-led air-led--cyan" />
        <span className="air-panel__title">AI agent</span>
        <span className="air-panel__sub ml-auto">Plus/Max</span>
      </div>
      <div className="air-panel__body air-panel__body--tight">
        <AgentChat
          authEnabled={w.authEnabled}
          signedIn={w.signedIn}
          getContext={w.getAgentContext}
          actions={w.agentActions}
        />
      </div>
    </div>
  );
}
