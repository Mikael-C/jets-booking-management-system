"use client";

import React, { Suspense } from "react";
import AppShell from "@/components/layout/AppShell";
import QuoteBuilderView from "@/components/quotes/QuoteBuilderView";

export default function NewQuotePage() {
  return (
    <AppShell navKey="quotes">
      <Suspense fallback={null}>
        <QuoteBuilderView />
      </Suspense>
    </AppShell>
  );
}
