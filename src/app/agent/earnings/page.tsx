"use client";
import React from "react";
import AgentShell from "@/components/agent/AgentShell";
import AgentEarningsView from "@/components/agent/AgentEarningsView";

export default function AgentEarningsPage() {
  return (
    <AgentShell>
      <AgentEarningsView />
    </AgentShell>
  );
}
