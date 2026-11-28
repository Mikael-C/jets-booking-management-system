"use client";

import React from "react";
import AppShell from "@/components/layout/AppShell";
import DirectClientsView from "@/components/admin/desk/DirectClientsView";

export default function DirectClientsPage() {
  return (
    <AppShell navKey="direct">
      <DirectClientsView />
    </AppShell>
  );
}
