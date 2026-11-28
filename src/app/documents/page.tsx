"use client";

import React, { useEffect, useState } from "react";
import AppShell from "@/components/layout/AppShell";
import InvoicesView from "@/components/admin/InvoicesView";
import FlightBriefsListView from "@/components/admin/FlightBriefsListView";
import ContractsListView from "@/components/admin/ContractsListView";
import { DeskTabs } from "@/components/admin/desk/deskUi";

type Tab = "money" | "agreements" | "briefs";

/**
 * Documents (build pack §8): one place for invoices and credit notes, charter agreements and flight briefs.
 * Replaces the three separate menu items; each tab is the same list as before.
 */
export default function DocumentsPage() {
  const [tab, setTab] = useState<Tab>("money");
  useEffect(() => {
    const h = window.location.hash.replace("#", "");
    if (h === "money" || h === "agreements" || h === "briefs") setTab(h);
  }, []);
  const go = (t: Tab) => {
    setTab(t);
    window.history.replaceState(null, "", `#${t}`);
  };
  return (
    <AppShell navKey="documents">
      <div className="max-w-6xl mx-auto space-y-4">
        <DeskTabs
          tabs={[
            { key: "money", label: "Invoices and credit notes" },
            { key: "agreements", label: "Charter agreements" },
            { key: "briefs", label: "Flight briefs" }
          ]}
          active={tab}
          onChange={go}
        />
        {tab === "money" && <InvoicesView />}
        {tab === "agreements" && <ContractsListView />}
        {tab === "briefs" && <FlightBriefsListView />}
      </div>
    </AppShell>
  );
}
