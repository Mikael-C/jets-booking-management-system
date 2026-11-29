"use client";

import React from "react";
import AppShell from "@/components/layout/AppShell";
import DirectRequestView from "@/components/admin/desk/DirectRequestView";

export default function DirectRequestPage({ params }: { params: { id: string } }) {
  return (
    <AppShell navKey="direct">
      <DirectRequestView id={decodeURIComponent(params.id)} />
    </AppShell>
  );
}
