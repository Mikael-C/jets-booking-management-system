"use client";
import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import PaymentsView from "@/components/admin/PaymentsView";
import CuratorPayoutsView from "@/components/admin/desk/CuratorPayoutsView";
import { DeskTabs } from "@/components/admin/desk/deskUi";
import { useAviation } from "@/lib/aviationContext";

type Tab = "client" | "payouts";

/** Payments (build pack §7 F8, §8): Client payments and Curator payouts. */
function PaymentsTabs() {
  const params = useSearchParams();
  const { role } = useAviation();
  const canPayouts = role === "super_admin" || role === "admin" || role === "finance";
  const [tab, setTab] = useState<Tab>("client");
  useEffect(() => {
    if (params?.get("tab") === "payouts" && canPayouts) setTab("payouts");
  }, [params, canPayouts]);
  return (
    <div className="space-y-4">
      {canPayouts && (
        <div className="max-w-6xl mx-auto">
          <DeskTabs
            tabs={[
              { key: "client", label: "Client payments" },
              { key: "payouts", label: "Curator payouts" }
            ]}
            active={tab}
            onChange={setTab}
          />
        </div>
      )}
      {tab === "payouts" && canPayouts ? (
        <div className="max-w-6xl mx-auto">
          <CuratorPayoutsView />
        </div>
      ) : (
        <PaymentsView />
      )}
    </div>
  );
}

export default function PaymentsPage() {
  return (
    <AppShell navKey="payments">
      <Suspense fallback={null}>
        <PaymentsTabs />
      </Suspense>
    </AppShell>
  );
}
