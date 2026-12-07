"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { useAviation } from "@/lib/aviationContext";
import { extractFeToken } from "@/lib/idGenerator";

/**
 * Revise booking (build pack §7 F9): first say what is changing; only that part opens, and a box shows the
 * consequences before saving. Same-day times and passengers change in place (no new version, logged).
 */
const CARDS: { key: string; title: string; what: string; version: string; docs: string; money: string; client: string }[] = [
  { key: "time", title: "Time, same day", what: "Departure or arrival time on the same date", version: "No new version · logged in History", docs: "Flight brief updated", money: "None", client: "Client trip page updates" },
  { key: "date", title: "Date or route", what: "Another date, or another airport", version: "Next version", docs: "Revised agreement, new brief", money: "Price difference, if any", client: "One-click acknowledgement" },
  { key: "aircraft", title: "Aircraft or operator", what: "Replace the aircraft or the operating carrier", version: "Next version", docs: "Revised agreement, new brief", money: "Supplementary invoice or credit note", client: "Acknowledges" },
  { key: "passengers", title: "Passengers, pets or weapons per leg", what: "Seats per leg, names, passports, pets and weapons", version: "New version if passenger fees change · otherwise logged", docs: "Revised agreement and invoice or credit note when fees change · manifest and brief", money: "Fee difference (margins and taxes included), if any", client: "Signs the revised agreement when fees change" },
  { key: "services", title: "Add or remove services", what: "Ground transport, helicopter, catering…", version: "Next version", docs: "Revised agreement, INV-…-v-1 or CN-…-v-1", money: "Supplementary invoice or credit note", client: "Signs the revised agreement" },
  { key: "fees", title: "Passenger fees", what: "Airport passenger fees per leg", version: "Next version if the amount changes", docs: "Supplementary invoice or credit note", money: "Difference", client: "—" }
];

export default function RevisionChooser({ bookingId }: { bookingId: string }) {
  const { bookings } = useAviation();
  const trip = useMemo(() => bookings.find((b) => b.id === bookingId || b.tripId === bookingId || (b as any).tripNumber === bookingId), [bookings, bookingId]);
  const token = trip ? extractFeToken(trip.tripId || trip.tripNumber || trip.id) : "";
  const hrefFor = (k: string) => {
    if (k === "time") return token ? `/trips/${token}/itinerary` : "#";
    if (k === "passengers") return token ? `/trips/${token}/passengers` : "#";
    return `/bookings/${encodeURIComponent(bookingId)}/revise?change=${k}`;
  };
  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-12">
      <div>
        {token && (
          <Link href={`/trips/${token}/itinerary`} className="text-[13px] text-slate-500 hover:text-slate-800">
            ← TRI-{token}
          </Link>
        )}
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1 mb-0">Revise booking</h1>
        <p className="text-[13px] text-slate-500 mt-1 mb-0">What is changing? Only that part opens. You see what happens before you save.</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {CARDS.map((c) => (
          <Link key={c.key} href={hrefFor(c.key)} className="bg-white border border-slate-200 rounded-xl p-4 hover:border-slate-400 hover:shadow-sm transition-all block">
            <div className="text-[15px] font-bold text-slate-900">{c.title}</div>
            <div className="text-[13px] text-slate-600 mt-0.5 mb-3">{c.what}</div>
            <dl className="grid grid-cols-[80px_1fr] gap-y-1 text-[12px] m-0">
              <dt className="text-slate-400">Version</dt>
              <dd className="m-0 text-slate-700">{c.version}</dd>
              <dt className="text-slate-400">Documents</dt>
              <dd className="m-0 text-slate-700">{c.docs}</dd>
              <dt className="text-slate-400">Money</dt>
              <dd className="m-0 text-slate-700">{c.money}</dd>
              <dt className="text-slate-400">Client</dt>
              <dd className="m-0 text-slate-700">{c.client}</dd>
            </dl>
          </Link>
        ))}
      </div>
    </div>
  );
}
