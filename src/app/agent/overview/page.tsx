"use client";

import AgentShell from "@/components/agent/AgentShell";
import CuratorHomeView from "@/components/agent/CuratorHomeView";

/** Curator portal · Home (prototype): next steps and upcoming trips. */
export default function AgentOverviewPage() {
  return (
    <AgentShell>
      <CuratorHomeView />
    </AgentShell>
  );
}
