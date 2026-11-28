"use client";

import React from "react";
import AppShell from "@/components/layout/AppShell";
import CuratorChannelView from "@/components/admin/desk/CuratorChannelView";

export default function CuratorChannelPage({ params }: { params: { id: string } }) {
  return (
    <AppShell navKey="curators">
      <CuratorChannelView id={decodeURIComponent(params.id)} />
    </AppShell>
  );
}
