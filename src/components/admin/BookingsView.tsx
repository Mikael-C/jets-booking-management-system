"use client";

import React, { useState, useMemo, useEffect } from "react";
import { Ref } from "@/components/ui/proto";
import TablePager, { usePagedRows } from "@/components/ui/TablePager";
import { useCurators, CuratorCell } from "@/lib/useCurators";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
import { Booking } from "@/types/aviation";
import { extractFeToken, renderFormattedId } from "@/lib/idGenerator";
import { formatCurrency } from "@/lib/pricingCalculator";

type BookingFilter =
  | "upcoming"
  | "flying_this_week"
  | "unpaid"
  | "missing_data"
  | "flown_to_close"
  | "cancelled";

interface BookingRowData {
  id: string;
  rootId: string;
  tripCode: string;
  versionsCount: number;
  departureDate: string;
  departureTimeStr: string;
  route: string;
  account: string;
  curator: string;
  aircraftCategory: string;
  aircraftModel: string;
  tailNumber: string;
  pax: number;
  price: string;
  paymentStatus: "paid" | "partially_paid" | "awaiting_wire" | "unpaid";
  paymentLabel: string;
  readiness: {
    paxStatus: "ok" | "alert" | "missing" | "fraction";
    paxLabel?: string;
    slotStatus: "ok" | "alert" | "none";
    slotLabel?: string;
    permitStatus: "ok" | "alert" | "none";
    permitLabel?: string;
  };
  section: "this_week" | "later";
  status: "confirmed" | "flown" | "cancelled" | "booked";
  createdAt: string;
  agentEmail?: string;
  agentName?: string;
  legDates?: string[];
  roundTrip?: boolean;
}

// Baseline mock data removed per request - purely dynamic from aviationContext


export default function BookingsView() {
  const router = useRouter();
  const { bookings, refreshBookings, isBookingsLoading } = useAviation();

  useEffect(() => {
    refreshBookings();
  }, []);

  const [activeFilter, setActiveFilter] = useState<BookingFilter>("upcoming");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOption, setSortOption] = useState<"newest" | "departure">("newest");

  // Dynamically derive booked rows from aviation context (R-013: signed contract / booked only)
  const combinedRows = useMemo(() => {
    const bookedTrips = bookings.filter((b) => {
      const isSignedOrBooked = Boolean(
        b.isBooked ||
        b.isContractSigned ||
        ["confirmed", "dispatched", "in_flight", "completed", "flown"].includes(b.status)
      );
      return isSignedOrBooked;
    });

    const rootMap = new Map<string, Booking[]>();
    bookedTrips.forEach((b) => {
      const feToken = extractFeToken(b.tripId || b.tripNumber || b.id);
      const rootId = feToken ? `TRI-${feToken}` : (b.tripId || b.tripNumber || b.id);
      const list = rootMap.get(rootId) || [];
      list.push(b);
      rootMap.set(rootId, list);
    });

    const list: BookingRowData[] = [];
    rootMap.forEach((versions, rootId) => {
      const sorted = [...versions].sort((a, b) => (a.quoteVersion || 1) - (b.quoteVersion || 1));
      const latest = sorted[sorted.length - 1];
      const leg = latest.legs[0];
      const isPaid = latest.paymentStatus === "fully_paid";
      const isPartiallyPaid = (latest.paymentStatus as string) === "deposit_paid" || (latest.paymentStatus as string) === "partially_paid";
      const totalPax = leg?.paxCount || leg?.passengers?.length || 4;
      const isCancelled = Boolean(latest.isCancelled || latest.status === "cancelled" || (latest as any).tripCancellation);
      const missingPax = isCancelled ? 0 : (leg?.passengers?.filter((p) => !p.passportNumber || p.passportNumber.length < 5).length || 0);

      const feToken = extractFeToken(latest.tripId || latest.tripNumber || latest.id) || rootId.replace(/^TRI-/, "");
      const vNum = latest.quoteVersion || versions.length || 1;
      const tripCode = `TRI-${feToken}-${String(vNum).padStart(3, "0")}`;

      let paymentStatus: "paid" | "partially_paid" | "awaiting_wire" | "unpaid" = "unpaid";
      let paymentLabel = "Unpaid";
      if (isPaid) {
        paymentStatus = "paid";
        paymentLabel = "Paid";
      } else if (isPartiallyPaid) {
        paymentStatus = "partially_paid";
        paymentLabel = "Partially paid";
      } else if ((latest.paymentStatus as string) === "awaiting_wire" || (latest.paymentStatus as string) === "invoice_sent") {
        paymentStatus = "awaiting_wire";
        paymentLabel = "Awaiting wire";
      }

      // Check if departure date falls within 7 days
      let isThisWeek = true;
      if (leg?.flightDate) {
        const d = new Date(leg.flightDate);
        if (!isNaN(d.getTime())) {
          const diffDays = (d.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
          isThisWeek = diffDays >= -1 && diffDays <= 7;
        }
      }

      list.push({
        id: latest.id,
        rootId,
        tripCode,
        versionsCount: versions.length,
        departureDate: leg?.flightDate || "Upcoming",
        departureTimeStr: leg?.departureTimeLocal ? `${leg.departureTimeLocal} LT` : "—",
        route: leg?.origin?.icao && leg?.destination?.icao ? `${leg.origin.icao} → ${leg.destination.icao}` : "—",
        account: latest.client?.companyName || latest.client?.fullName || "—",
        curator: latest.agentName || "M. Vance",
        aircraftCategory: latest.aircraft?.categoryLabel || latest.aircraft?.category || "Light",
        aircraftModel: latest.aircraft?.name || (latest.aircraft as any)?.model || "—",
        tailNumber: leg?.aircraftRegistration || latest.aircraft?.registration || "tail TBA",
        pax: totalPax,
        price: formatCurrency(latest.pricing?.totalFlightPrice || 0, latest.pricing?.currency || "EUR"),
        paymentStatus,
        paymentLabel,
        readiness: {
          paxStatus: missingPax > 0 ? "fraction" : "ok",
          paxLabel: missingPax > 0 ? `Pax ${totalPax - missingPax}/${totalPax}` : "Pax ✓",
          slotStatus: "none",
          permitStatus: "none"
        },
        section: isThisWeek ? "this_week" : "later",
        status: (latest.status as any) || "confirmed",
        createdAt: latest.createdAt || new Date().toISOString(),
        agentEmail: (latest as any).agentEmail || "",
        agentName: latest.agentName || "",
        legDates: (latest.legs || []).map((l: any) => l?.flightDate).filter(Boolean),
        roundTrip: latest.tripType === "round_trip"
      });
    });

    return list;
  }, [bookings]);

  // Counts for pills
  const counts = useMemo(() => {
    return {
      upcoming: combinedRows.filter((r) => r.status !== "cancelled" && r.status !== "flown").length,
      flying_this_week: combinedRows.filter((r) => r.section === "this_week" && r.status !== "cancelled" && r.status !== "flown").length,
      unpaid: combinedRows.filter((r) => r.paymentStatus !== "paid").length,
      missing_data: combinedRows.filter((r) => r.readiness.paxStatus !== "ok" || r.readiness.slotStatus === "alert").length,
      flown_to_close: combinedRows.filter((r) => r.status === "flown").length,
      cancelled: combinedRows.filter((r) => r.status === "cancelled").length
    };
  }, [combinedRows]);

  // Filtered rows
  const filteredRows = useMemo(() => {
    return combinedRows.filter((r) => {
      if (activeFilter === "upcoming") {
        if (r.status === "cancelled" || r.status === "flown") return false;
      } else if (activeFilter === "flying_this_week") {
        if (r.section !== "this_week") return false;
      } else if (activeFilter === "unpaid") {
        if (r.paymentStatus === "paid") return false;
      } else if (activeFilter === "missing_data") {
        if (r.readiness.paxStatus === "ok" && r.readiness.slotStatus !== "alert") return false;
      } else if (activeFilter === "flown_to_close") {
        if (r.status !== "flown") return false;
      } else if (activeFilter === "cancelled") {
        if (r.status !== "cancelled") return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          r.tripCode.toLowerCase().includes(q) ||
          r.account.toLowerCase().includes(q) ||
          r.curator.toLowerCase().includes(q) ||
          r.route.toLowerCase().includes(q) ||
          r.tailNumber.toLowerCase().includes(q);
        if (!match) return false;
      }

      return true;
    });
  }, [combinedRows, activeFilter, searchQuery]);

  // Group by this week and later
  const thisWeekItems = filteredRows.filter((r) => r.section === "this_week");
  const laterItems = filteredRows.filter((r) => r.section === "later");

  const handleRowClick = (rootId: string) => {
    router.push(`/trips/${rootId}/itinerary`);
  };

  const curatorDir = useCurators();
  const paged = usePagedRows(filteredRows, 20, activeFilter);
  const shortDay = (v?: string) => {
    if (!v) return "";
    const d = new Date(String(v).length === 10 ? `${v}T12:00:00` : v);
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  };
  const datesOf = (r: BookingRowData) => {
    const ds = r.legDates || [];
    if (!ds.length) return r.departureDate;
    const first = shortDay(ds[0]);
    const last = ds.length > 1 ? shortDay(ds[ds.length - 1]) : "";
    return last && last !== first ? `${first} – ${last}` : first;
  };
  const statusPill = (r: BookingRowData) => {
    if (r.status === "cancelled") return <span className="pill bad">Cancelled</span>;
    if (r.status === "flown") return <span className="pill gr">Flown · to close</span>;
    const pax = r.readiness.paxStatus !== "ok" && r.readiness.paxLabel ? <span className="mu"> · {r.readiness.paxLabel}</span> : null;
    if (r.paymentStatus === "paid") return <><span className="pill ok">Paid</span>{pax}</>;
    if (r.paymentStatus === "partially_paid") return <><span className="pill warn">{r.paymentLabel || "Part paid"}</span>{pax}</>;
    return <><span className="pill warn">Awaiting payment</span>{pax}</>;
  };

  return (
    <>
      <div className="ph">
        <h1>Bookings</h1>
        <div className="acts">
          <select className="in" style={{ width: "auto" }} value={activeFilter} onChange={(e) => setActiveFilter(e.target.value as BookingFilter)}>
            <option value="upcoming">Upcoming ({counts.upcoming})</option>
            <option value="flying_this_week">Flying this week ({counts.flying_this_week})</option>
            <option value="unpaid">Unpaid ({counts.unpaid})</option>
            <option value="missing_data">Missing data ({counts.missing_data})</option>
            <option value="flown_to_close">Flown, to close ({counts.flown_to_close})</option>
            <option value="cancelled">Cancelled ({counts.cancelled})</option>
          </select>
          <select className="in" style={{ width: "auto" }} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}>
            <option value="">All Curators</option>
            {Array.from(new Set(combinedRows.map((r) => r.curator).filter((n) => n && n !== "Direct client")))
              .sort()
              .map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
          </select>
        </div>
      </div>

      <div className="card" style={{ padding: "4px 8px" }} id="bookings-table">
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Route and dates</th>
              <th>Curator</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {paged.pageRows.map((r) => (
              <tr key={r.id} className="cl" onClick={() => handleRowClick(r.rootId)}>
                <td>
                  <Ref value={r.tripCode} />
                </td>
                <td>{[r.roundTrip ? r.route.replace(" → ", " ⇄ ") : r.route, datesOf(r), r.pax ? `${r.pax} pax` : ""].filter(Boolean).join(" · ")}</td>
                <td>
                  <CuratorCell email={r.agentEmail} name={r.agentName} find={curatorDir.find} />
                </td>
                <td>{statusPill(r)}</td>
              </tr>
            ))}
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={4} className="s">
                  {isBookingsLoading && !bookings.length ? "Loading bookings…" : "No bookings in this view."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <TablePager {...paged} label="bookings" scrollToId="bookings-table" />
      </div>
    </>
  );
}
