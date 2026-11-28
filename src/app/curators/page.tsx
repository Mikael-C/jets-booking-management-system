"use client";

import React from "react";
import AppShell from "@/components/layout/AppShell";
import CuratorsListView from "@/components/admin/desk/CuratorsListView";

export default function CuratorsPage() {
  return (
    <AppShell navKey="curators">
      <CuratorsListView />
    </AppShell>
  );
}
