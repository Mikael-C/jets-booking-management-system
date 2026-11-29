"use client";
import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import PaymentsView from "@/components/admin/PaymentsView";
import CuratorPayoutsView from "@/components/admin/desk/CuratorPayoutsView";
import { Seg } from "@/components/ui/proto";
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
    <>
      <div className="ph">
        <h1>{tab === "payouts" && canPayouts ? "Curator payouts" : "Payments"}</h1>
        {canPayouts && (
          <div className="acts">
            <Seg
              value={tab}
              onChange={setTab}
              options={[
                { key: "client", label: "Client payments" },
                { key: "payouts", label: "Curator payouts" }
              ]}
            />
          </div>
        )}
      </div>
      {tab === "payouts" && canPayouts ? <CuratorPayoutsView /> : <PaymentsView />}
    </>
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
