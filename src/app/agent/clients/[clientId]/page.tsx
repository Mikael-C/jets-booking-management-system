"use client";
import React from "react";
import AgentShell from "@/components/agent/AgentShell";
import AgentClientDetailView from "@/components/agent/AgentClientDetailView";

export default function AgentClientDetailPage({ params }: { params: { clientId: string } }) {
  return (
    <AgentShell>
      <AgentClientDetailView clientId={params.clientId} />
    </AgentShell>
  );
}
