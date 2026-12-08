"use client";

import React, { useState, useMemo, useEffect } from "react";
import { Ref } from "@/components/ui/proto";
import TablePager, { usePagedRows } from "@/components/ui/TablePager";
import { useCurators, CuratorCell } from "@/lib/useCurators";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
import { Booking } from "@/types/aviation";
import { extractFeToken, quotePath, renderFormattedId } from "@/lib/idGenerator";
import { formatCurrency } from "@/lib/pricingCalculator";
import { serviceRows, servicesSummary } from "@/lib/documentData";


/** "2 suitcases · 1 dog (Toby, in cabin)" from the version's own luggage and pet records */
function luggagePetsOf(b: any): string {
  const parts: string[] = [];
  const legLug = (b.legs || []).map((l: any) => l?.luggage).find((x: any) => x && (x.pieceCount || x.standardSuitcases));
  const lug = b.luggage || legLug;
  const sz = lug?.sizes;
  if (sz && typeof sz === "object") {
    const bits = [
      sz.large ? `${sz.large} large` : "",
      sz.medium ? `${sz.medium} medium` : "",
      sz.cabin ? `${sz.cabin} cabin` : "",
      sz.soft ? `${sz.soft} soft` : "",
      lug.totalWeightKg ? `≈ ${lug.totalWeightKg} kg` : ""
    ].filter(Boolean);
    if (bits.length) parts.push(bits.join(", "));
  } else {
    const pieces = Number(lug?.pieceCount || lug?.standardSuitcases || b.luggageCount || 0);
    if (pieces > 0) parts.push(`${pieces} piece${pieces === 1 ? "" : "s"} of luggage`);
  }
  if (lug?.specialLuggageDescription || lug?.oversize) parts.push(String(lug.specialLuggageDescription || lug.oversize));
  const pets: any[] = Array.isArray(b.pets) && b.pets.length ? b.pets : b.petDetails?.hasPets ? [b.petDetails] : [];
  if (pets.length) {
    parts.push(
      pets
        .map((p: any) => [p.name, p.species || p.petType || p.breed || "pet", p.cabin === false || p.inHold ? "in hold" : ""].filter(Boolean).join(" · "))
        .join(", ")
    );
  }
  return parts.join(" · ") || "No luggage or pets entered";
}

type QuoteFilter =
  | "open"
  | "expiring_today"
  | "curator_confirmed"
  | "draft"
  | "expired"
  | "declined";

interface QuoteItemData {
  id: string;
  rootId: string;
  quoteCode: string;
  versionsCount: number;
  flightDate: string;
  flightTimeStr: string;
  originIcao: string;
  destIcao: string;
  routeTitle: string;
  tripTypeLabel: string;
  account: string;
  authorisedPerson: string;
  curator: string;
  curatorMarginPct: number;
  aircraftCategory: string;
  aircraftModel: string;
  aircraftYear?: string;
  aircraftFeatures?: string;
  pax: number;
  clientPrice: string;
  clientPriceNum: number;
  expiresIn: string;
  status: "open" | "expiring_today" | "curator_confirmed" | "draft" | "expired" | "declined";
  operatorCost: string;
  companyMargin: string;
  companyMarginLabel: string;
  curatorMarkup: string;
  servicesText?: string;
  luggagePetsText?: string;
  versions: Array<{
    verNum: string;
    summary: string;
    price: string;
  }>;
  bookingRef?: Booking;
}

// Baseline mock data removed per request - dynamic quotes only

export default function QuotesView() {
  const router = useRouter();
  const { bookings, openDocument, refreshBookings, isBookingsLoading } = useAviation();

  useEffect(() => {
    refreshBookings();
  }, []);

  const [activeFilter, setActiveFilter] = useState<QuoteFilter>("open");
  const [searchQuery, setSearchQuery] = useState("");
  const [curatorFilter, setCuratorFilter] = useState("all");
  const [sortOption, setSortOption] = useState<"newest" | "price">("newest");

  const curatorDir = useCurators();

  // Group unbooked quotes by root trip ID and get latest iteration dynamically
  const allQuotes: QuoteItemData[] = useMemo(() => {
    const isBookedVersion = (b: Booking) =>
      Boolean(b.isBooked || b.isContractSigned || ["confirmed", "dispatched", "in_flight", "completed", "flown"].includes(b.status));

    const getQuoteGroupRoot = (b: Booking): string => {
      const feToken = extractFeToken(b.tripId || b.tripNumber || b.quoteReference || b.id);
      if (feToken) return `TRI-${feToken}`;
      if (b.tripNumber && !b.tripNumber.toUpperCase().startsWith("QTE-")) return b.tripNumber;
      if (b.tripId) return b.tripId;
      return b.id;
    };

    // Once any version of a trip is booked, the whole trip moves to Bookings (its older versions leave Quotes too)
    const bookedRoots = new Set(bookings.filter(isBookedVersion).map(getQuoteGroupRoot));
    const unbookedTrips = bookings.filter((b) => !isBookedVersion(b) && !bookedRoots.has(getQuoteGroupRoot(b)));

    const rootMap = new Map<string, Booking[]>();
    unbookedTrips.forEach((b) => {
      const root = getQuoteGroupRoot(b);
      const list = rootMap.get(root) || [];
      list.push(b);
      rootMap.set(root, list);
    });

    const list: QuoteItemData[] = [];
    rootMap.forEach((versions, rootId) => {
      const sorted = [...versions].sort((a, b) => (a.quoteVersion || 1) - (b.quoteVersion || 1));
      const latest = sorted[sorted.length - 1];
      const leg = latest.legs[0];
      const feToken = extractFeToken(latest.tripId || latest.tripNumber || latest.quoteReference || latest.id) || rootId.replace(/^TRI-/, "");
      const vNum = latest.quoteVersion || versions.length || 1;
      const vNumStr = `-${String(vNum).padStart(3, "0")}`;
      const quoteCode = latest.quoteId || `QUO-${feToken}${vNumStr}`;

      const clientPriceNum = latest.pricing?.totalFlightPrice || 0;
      const clientPrice = clientPriceNum > 0 ? formatCurrency(clientPriceNum, latest.pricing?.currency || "EUR") : "—";

      // Stored amounts only: nothing is estimated from the client price
      const operatorCostNum = Number(latest.pricing?.operatorCost) || 0;
      const companyMarginNum = Number(latest.pricing?.companyMargin) || 0;
      const curatorMarkupNum = Number(latest.pricing?.agentCommission) || 0;
      const marginPct = operatorCostNum > 0 ? Math.round((companyMarginNum / operatorCostNum) * 1000) / 10 : 0;

      const versionsList = sorted.slice().reverse().map((v) => {
        const verStr = `-${String(v.quoteVersion || 1).padStart(3, "0")}`;
        const pNum = v.pricing?.totalFlightPrice || 0;
        return {
          verNum: verStr,
          summary: (v.quoteVersion || 1) > 1 ? `Revision ${verStr}` : "Created from request",
          price: pNum > 0 ? formatCurrency(pNum, v.pricing?.currency || "EUR") : "—"
        };
      });

      const tripTypeLabel = latest.tripType === "round_trip"
        ? `Round trip · ${latest.legs.length} legs`
        : latest.tripType === "multi_leg"
        ? `Multi-leg · ${latest.legs.length} legs`
        : "One-way";

      list.push({
        id: latest.id,
        rootId,
        quoteCode,
        versionsCount: versions.length,
        flightDate: leg?.flightDate || "—",
        flightTimeStr: leg?.departureTimeLocal ? `${leg.departureTimeLocal} LT` : "—",
        originIcao: leg?.origin?.icao || "—",
        destIcao: leg?.destination?.icao || "—",
        routeTitle: `${leg?.origin?.city || leg?.origin?.icao || "Origin"} → ${leg?.destination?.city || leg?.destination?.icao || "Destination"}`,
        tripTypeLabel,
        account: latest.client?.companyName || latest.client?.fullName || "—",
        authorisedPerson: latest.client?.fullName ? `${latest.client.fullName} (authorised)` : "—",
        curator: latest.agentName || "Direct client",
        // From this version's own amounts (no invented figures)
        curatorMarginPct:
          operatorCostNum + companyMarginNum > 0 ? Math.round((curatorMarkupNum / (operatorCostNum + companyMarginNum)) * 1000) / 10 : 0,
        aircraftCategory: latest.aircraft?.categoryLabel || latest.aircraft?.category || "—",
        // Options quote: the options in short (build pack §8 Quotes list)
        aircraftModel: (() => {
          const l: any = latest;
          const opts: any[] = l.quoteKind === "options" && Array.isArray(l.options) ? l.options : [];
          if (opts.length > 1) return `Options ${opts.map((o) => o.letter).join(", ")}${l.chosenOption ? ` · ${l.chosenOption} chosen` : ""}`;
          return latest.aircraft?.name || (latest.aircraft as any)?.model || "—";
        })(),
        aircraftYear: String(
          (latest.legs?.[0] as any)?.aircraftSpec?.yearOfMake || (latest.aircraft as any)?.yearOfManufacture || ""
        ),
        aircraftFeatures: latest.aircraft?.categoryLabel || "",
        pax: leg?.paxCount || leg?.passengers?.length || 1,
        clientPrice,
        clientPriceNum,
        expiresIn: (() => {
          // The state after a choice says more than the validity (sent, option chosen · recheck, agreement sent)
          const l: any = latest;
          if (l.agreementSentAt) return "Agreement sent";
          if (l.recheck?.status === "not_available") return "Not available";
          if (l.clientConfirmedAt) return l.chosenOption ? `Option ${l.chosenOption} · recheck` : "Confirmed · recheck";
          return latest.quoteExpirationDate || "—";
        })(),
        status: (() => {
          // Curator confirmed, agreement sent or signed copy uploaded: waiting on the desk
          const l: any = latest;
          const qs = String(l.quoteStatus || "");
          if (l.clientConfirmedAt || l.agreementSentAt || (l.wetSignature && l.wetSignature.uploadedAt) || ["client_confirmed", "contract_sent", "curator_confirmed"].includes(qs))
            return "curator_confirmed";
          if (qs === "draft" || l.isDraft || latest.status === "draft") return "draft";
          if (qs === "expired" || qs === "declined") return qs;
          return "open";
        })() as QuoteItemData["status"],
        operatorCost: operatorCostNum > 0 ? formatCurrency(operatorCostNum, latest.pricing?.currency || "EUR") : "Awaiting sourcing",
        companyMargin: companyMarginNum > 0 ? formatCurrency(companyMarginNum, latest.pricing?.currency || "EUR") : "—",
        companyMarginLabel: marginPct > 0 ? `Company margin · ${marginPct} % of buying` : "Company margin",
        curatorMarkup: curatorMarkupNum > 0 ? formatCurrency(curatorMarkupNum, latest.pricing?.currency || "EUR") : "—",
        // Read from this version itself (the same rows the quote's services page prints)
        servicesText: servicesSummary(serviceRows(latest)) || "None",
        luggagePetsText: luggagePetsOf(latest),
        versions: versionsList,
        bookingRef: latest
      });
    });

    list.sort((a, b) => {
      const dateA = a.bookingRef?.createdAt ? new Date(a.bookingRef.createdAt).getTime() : 0;
      const dateB = b.bookingRef?.createdAt ? new Date(b.bookingRef.createdAt).getTime() : 0;
      return dateB - dateA;
    });

    return list;
  }, [bookings]);

  // Counts for pills
  const counts = useMemo(() => {
    return {
      open: allQuotes.filter((q) => q.status === "open").length,
      expiring_today: allQuotes.filter((q) => {
        if (q.status === "expiring_today") return true;
        if (q.status !== "open") return false;
        const raw = String((q.bookingRef as any)?.quoteExpirationDate || "").toLowerCase();
        return raw.includes("today") || /\b\d+\s*h\b/.test(raw);
      }).length,
      curator_confirmed: allQuotes.filter((q) => q.status === "curator_confirmed" || q.bookingRef?.agentConfirmedPendingSuperAdmin).length,
      draft: allQuotes.filter((q) => q.status === "draft").length,
      expired: allQuotes.filter((q) => q.status === "expired").length,
      declined: allQuotes.filter((q) => q.status === "declined").length
    };
  }, [allQuotes]);

  // Filtered quotes
  const filteredQuotes = useMemo(() => {
    const res = allQuotes.filter((q) => {
      if (activeFilter === "expiring_today" && q.status !== "expiring_today") {
        return false;
      } else if (activeFilter === "curator_confirmed" && q.status !== "curator_confirmed") {
        return false;
      } else if (activeFilter === "draft" && q.status !== "draft") {
        return false;
      } else if (activeFilter === "expired" && q.status !== "expired") {
        return false;
      } else if (activeFilter === "declined" && q.status !== "declined") {
        return false;
      }

      if (curatorFilter !== "all" && q.curator !== curatorFilter) return false;

      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const match =
          q.quoteCode.toLowerCase().includes(query) ||
          q.account.toLowerCase().includes(query) ||
          q.curator.toLowerCase().includes(query) ||
          q.originIcao.toLowerCase().includes(query) ||
          q.destIcao.toLowerCase().includes(query) ||
          q.aircraftModel.toLowerCase().includes(query);
        if (!match) return false;
      }

      return true;
    });

    if (sortOption === "price") {
      res.sort((a, b) => b.clientPriceNum - a.clientPriceNum);
    }

    return res;
  }, [allQuotes, activeFilter, curatorFilter, searchQuery, sortOption]);

  const curatorNames = useMemo(() => Array.from(new Set(allQuotes.map((q) => q.curator).filter((n) => n && n !== "Direct client"))).sort(), [allQuotes]);
  const paged = usePagedRows(filteredQuotes, 20, JSON.stringify([activeFilter, curatorFilter]));

  const shortDay = (v?: string) => {
    if (!v) return "";
    const d = new Date(String(v).length === 10 ? `${v}T12:00:00` : v);
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  };
  const routeAndDates = (q: QuoteItemData) => {
    const b: any = q.bookingRef || {};
    const legs: any[] = Array.isArray(b.legs) ? b.legs : [];
    const round = b.tripType === "round_trip";
    const first = shortDay(legs[0]?.flightDate);
    const last = legs.length > 1 ? shortDay(legs[legs.length - 1]?.flightDate) : "";
    const dates = last && last !== first ? `${first} – ${last}` : first;
    const opts: any[] = b.quoteKind === "options" && Array.isArray(b.options) ? b.options : [];
    const optText = opts.length > 1 ? (b.chosenOption ? `option ${b.chosenOption}` : `${opts.length} options`) : "";
    // The full route, every leg (P3)
    const live = legs.filter((l: any) => l && !l.isCancelled);
    const route =
      live.length > 1 && !round
        ? [live[0]?.origin?.icao || q.originIcao, ...live.map((l: any) => l?.destination?.icao || "")].filter(Boolean).join(" → ")
        : `${q.originIcao} ${round ? "⇄" : "→"} ${q.destIcao}`;
    return [route, dates, `${q.pax} pax`, optText].filter(Boolean).join(" · ");
  };
  const statusPill = (q: QuoteItemData) => {
    const l: any = q.bookingRef || {};
    const opts = l.quoteKind === "options" && Array.isArray(l.options) ? l.options.length : 0;
    if (l.agreementSentAt) return <span className="pill warn">Agreement sent</span>;
    if (l.changeRequestedAt && !l.isCancelled && !l.clientConfirmedAt) return <span className="pill bad">Change requested · revise</span>;
    if (l.recheck?.status === "not_available") return <span className="pill bad">Not available · revise</span>;
    if (l.clientConfirmedAt) return <span className="pill bad">{l.chosenOption ? `Option ${l.chosenOption} chosen · recheck` : "Confirmed · recheck"}</span>;
    if (q.status === "draft") return <span className="pill gr">Draft</span>;
    if (q.status === "expired") return <span className="pill gr">Expired</span>;
    if (q.status === "declined") return <span className="pill bad">Declined</span>;
    return (
      <>
        <span className="pill inf">{opts > 1 ? "Sent · awaiting choice" : "Sent"}</span>
        {q.expiresIn && q.expiresIn !== "—" ? <span className="mu"> · {q.expiresIn}</span> : null}
      </>
    );
  };

  return (
    <>
      <div className="ph">
        <h1>Quotes</h1>
        <div className="acts">
          <select className="in" style={{ width: "auto" }} value={activeFilter} onChange={(e) => setActiveFilter(e.target.value as QuoteFilter)}>
            <option value="open">Open ({counts.open})</option>
            <option value="expiring_today">Expiring today ({counts.expiring_today})</option>
            <option value="curator_confirmed">Waiting on the desk ({counts.curator_confirmed})</option>
            <option value="draft">Draft ({counts.draft})</option>
            <option value="expired">Expired</option>
            <option value="declined">Declined</option>
          </select>
          <select className="in" style={{ width: "auto" }} value={curatorFilter} onChange={(e) => setCuratorFilter(e.target.value)}>
            <option value="all">All Curators</option>
            {curatorNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <Link href="/quotes/new" className="btn p">
            New quote
          </Link>
        </div>
      </div>

      <div className="card" style={{ padding: "4px 8px" }} id="quotes-table">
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
            {paged.pageRows.map((q) => (
              <tr key={q.id} className="cl" onClick={() => router.push(quotePath(q.bookingRef || q))}>
                <td>
                  <Ref value={q.quoteCode} />
                </td>
                <td>{routeAndDates(q)}</td>
                <td>
                  <CuratorCell email={(q.bookingRef as any)?.agentEmail} name={(q.bookingRef as any)?.agentName} find={curatorDir.find} />
                </td>
                <td>{statusPill(q)}</td>
              </tr>
            ))}
            {filteredQuotes.length === 0 && (
              <tr>
                <td colSpan={4} className="s">
                  {isBookingsLoading && !bookings.length ? "Loading quotes…" : "No quotes in this view."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <TablePager {...paged} label="quotes" scrollToId="quotes-table" />
      </div>
    </>
  );
}
