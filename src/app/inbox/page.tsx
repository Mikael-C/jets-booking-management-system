"use client";

import React from "react";
import AppShell from "@/components/layout/AppShell";
import MessagesAutomationsView from "@/components/admin/MessagesAutomationsView";

/** Inbox (build pack §8): Curators and Team conversations. Replaces "Messages & Chat" in the menu. */
export default function InboxPage() {
  return (
    <AppShell navKey="inbox">
      <MessagesAutomationsView mode="inbox" />
    </AppShell>
  );
}
