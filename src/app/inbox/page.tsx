"use client";

import React from "react";
import AppShell from "@/components/layout/AppShell";
import DeskInboxView from "@/components/admin/desk/DeskInboxView";

/** Inbox (build pack §8): Curators and Team conversations. Replaces "Messages & Chat" in the menu. */
export default function InboxPage() {
  return (
    <AppShell navKey="inbox">
      <DeskInboxView />
    </AppShell>
  );
}
