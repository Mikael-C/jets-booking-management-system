"use client";
import React, { Suspense } from "react";
import AgentShell from "@/components/agent/AgentShell";
import AgentMessagesView from "@/components/agent/AgentMessagesView";

export default function AgentMessagesPage() {
  return (
    <AgentShell>
      <Suspense fallback={null}>
        <AgentMessagesView />
      </Suspense>
    </AgentShell>
  );
}
