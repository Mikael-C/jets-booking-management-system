"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import QuoteBuilderView from "@/components/quotes/QuoteBuilderView";
import RevisionChooser from "@/components/trip/RevisionChooser";

interface ReviseBookingPageProps {
  params: {
    id: string;
  };
}

const CHANGES = ["date", "aircraft", "services", "fees"] as const;

/** Revise booking: choose what changes first, then only that part of the builder opens (build pack §7 F9). */
function Revise({ id }: { id: string }) {
  const params = useSearchParams();
  const change = String(params?.get("change") || "");
  if (!(CHANGES as readonly string[]).includes(change)) return <RevisionChooser bookingId={id} />;
  return <QuoteBuilderView reviseTripId={id} mode="booking" revisionChange={change as (typeof CHANGES)[number]} />;
}

export default function ReviseBookingPage({ params }: ReviseBookingPageProps) {
  return (
    <AppShell navKey="bookings">
      <Suspense fallback={null}>
        <Revise id={params.id} />
      </Suspense>
    </AppShell>
  );
}
