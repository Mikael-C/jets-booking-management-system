"use client";

import React from "react";
import AppShell from "@/components/layout/AppShell";
import DeskOverviewView from "@/components/admin/desk/DeskOverviewView";

export default function OverviewPage() {
  return (
    <AppShell navKey="overview">
      <DeskOverviewView />
    </AppShell>
  );
}
