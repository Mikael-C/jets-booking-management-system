"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { Ref, KV, MoreMenu, Thread, type ThreadMsg } from "@/components/ui/proto";
import { useCurators, CuratorCell } from "@/lib/useCurators";
import TablePager, { usePagedRows } from "@/components/ui/TablePager";
import { useRouter } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
import { AgentRequest } from "@/types/aviation";
import { toast } from "@/components/ui/Toaster";
import { api } from "@/lib/api";
import { extractFeToken, quotePathFromRef } from "@/lib/idGenerator";
import { accountMatchesRequest, findRequestAccount } from "@/lib/accountMatch";
import { splitFullName } from "@/lib/personName";
import NewAccountModal from "./NewAccountModal";

interface AgentRequestsQueueViewProps {
  selectedRequestId?: string;
}

export default function AgentRequestsQueueView({ selectedRequestId }: AgentRequestsQueueViewProps = {}) {
  const router = useRouter();
  const {
    agentRequests,
    accounts,
    clients,
    updateAgentRequestStatus,
    settings,
    refreshAgentRequests,
    agentRequestsLoaded,
    bookings
  } = useAviation();
  // The request's status follows its trip (P2-16): Quoted → Booked → Cancelled
  const rootStage = (r: AgentRequest): "" | "booked" | "cancelled" => {
    const token = extractFeToken(String(r.requestNumber || r.id || ""));
    if (!token) return "";
    const fam = bookings.filter((b) => extractFeToken(b.tripId || b.tripNumber || b.quoteReference || b.id) === token);
    if (fam.some((b) => String(b.status) === "cancelled" || (b as any).tripCancellation)) return "cancelled";
    if (fam.some((b) => b.isBooked)) return "booked";
    return "";
  };

  // Ticks every 30 s so "received" times and the overdue flag stay current
  const [now, setNow] = useState(() => Date.now());
  const [loadError, setLoadError] = useState<string | null>(null);
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  React.useEffect(() => {
    refreshAgentRequests()
      .then(() => setLoadError(null))
      .catch(() => setLoadError("The requests could not be loaded from the server."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const overdueMinutes = Number(settings?.requestOverdueMinutes) || 30;
  const minutesSince = (req: AgentRequest) => {
    const t = new Date(req.createdAt).getTime();
    return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 60000));
  };
  const agoText = (mins: number) =>
    mins < 60 ? `${mins} m` : mins < 60 * 24 ? `${Math.floor(mins / 60)} h` : `${Math.floor(mins / (60 * 24))} d`;
  const isOverdue = (req: AgentRequest) => {
    const m = minutesSince(req);
    return req.status === "pending" && m !== null && m >= overdueMinutes;
  };
  const receivedAt = (req: AgentRequest) => {
    const d = new Date(req.createdAt);
    if (Number.isNaN(d.getTime())) return "";
    return `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  };

  const [activeReqId, setActiveReqId] = useState<string | null>(selectedRequestId || null);
  // "Add account": the Curator's client is not in Accounts yet
  const [addingAccount, setAddingAccount] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterPill, setFilterPill] = useState<"new" | "sourcing" | "quoted" | "declined" | "all">("new");
  const [agentFilter, setAgentFilter] = useState("all");
  const curatorDir = useCurators();

  // Sync selectedRequestId prop if passed
  React.useEffect(() => {
    if (selectedRequestId) {
      setActiveReqId(selectedRequestId);
    }
  }, [selectedRequestId]);

  const activeRequest = useMemo(() => {
    if (!activeReqId) return null;
    return agentRequests.find((r) => r.id === activeReqId) || null;
  }, [activeReqId, agentRequests]);

  // Opening a request clears it from the Requests badge
  const seenRef = React.useRef<Set<string>>(new Set());
  React.useEffect(() => {
    const id = activeRequest?.id;
    if (!id || seenRef.current.has(id)) return;
    seenRef.current.add(id);
    api.agentRequests
      .markSeen(id)
      .then((r) => r?.data?.marked && window.dispatchEvent(new Event("orbelo-badges-changed")))
      .catch(() => undefined);
  }, [activeRequest?.id]);

  const linkedAccount = useMemo(() => {
    if (!activeRequest) return null;
    const r: any = activeRequest;
    const accNo = String(r.clientAccountNumber || r.accountId || "");
    const cId = String(r.clientId || "");
    const mail = String(r.clientEmail || "").toLowerCase();
    const lower = (v: any) => String(v || "").toLowerCase().trim();
    // The client as the Curator named it decides (name or email); an account number alone is not trusted
    const fromAccounts: any = findRequestAccount(accounts as any[], r);
    if (fromAccounts) return fromAccounts;
    const clientMatch: any =
      clients.find((c: any) => mail && lower(c.email) === mail) ||
      clients.find((c: any) => (r.companyName && lower(c.companyName) === lower(r.companyName)) || (r.clientName && lower(c.fullName) === lower(r.clientName))) ||
      clients.find((c: any) => cId && String(c.id || c._id) === cId && accountMatchesRequest(c, r)) ||
      clients.find((c: any) => accNo && c.accountNumber === accNo && accountMatchesRequest(c, r));
    if (!clientMatch) return null;
    return {
      id: clientMatch.id || clientMatch._id || clientMatch.accountNumber,
      accountNumber: clientMatch.accountNumber || clientMatch.id || clientMatch._id,
      name: clientMatch.companyName || clientMatch.fullName || clientMatch.email,
      totalBookings: clientMatch.totalBookings || 0
    };
  }, [activeRequest, accounts, clients]);

  // Counts for filter pills
  const counts = useMemo(() => {
    const newCount = agentRequests.filter((r) => r.status === "pending").length;
    const sourcingCount = agentRequests.filter((r) => r.status === "in_sourcing").length;
    const quotedCount = agentRequests.filter((r) => r.status === "completed").length;
    const declinedCount = agentRequests.filter((r) => r.status === "declined").length;
    return {
      new: newCount,
      sourcing: sourcingCount,
      quoted: quotedCount,
      declined: declinedCount,
      all: agentRequests.length
    };
  }, [agentRequests]);

  // Available unique agents for the dropdown
  const uniqueAgents = useMemo(() => {
    const set = new Set<string>();
    agentRequests.forEach((r) => {
      if (r.agentName) set.add(r.agentName);
    });
    return Array.from(set);
  }, [agentRequests]);

  // Filtered requests list
  const filteredRequests = useMemo(() => {
    // Newest request first on every tab (the number breaks ties when two arrive at the same time)
    const byTime = (r: AgentRequest) =>
      new Date((r as any).createdAt || (r as any).receivedAt || (r as any).updatedAt || 0).getTime() || 0;
    const byNumber = (r: AgentRequest) => String(r.requestNumber || r.id || "");
    return [...agentRequests]
      .sort((a, b) => byTime(b) - byTime(a) || byNumber(b).localeCompare(byNumber(a), undefined, { numeric: true }))
      .filter((req) => {
      // Filter pill
      if (filterPill === "new" && req.status !== "pending") return false;
      if (filterPill === "sourcing" && req.status !== "in_sourcing") return false;
      if (filterPill === "quoted" && req.status !== "completed") return false;
      if (filterPill === "declined" && req.status !== "declined") return false;

      // Agent dropdown filter
      if (agentFilter !== "all" && req.agentName !== agentFilter) return false;

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchId = (req.requestNumber || req.id).toLowerCase().includes(q);
        const matchAgent = req.agentName?.toLowerCase().includes(q);
        const matchRoute = req.route?.toLowerCase().includes(q) || req.originIcao?.toLowerCase().includes(q) || req.destIcao?.toLowerCase().includes(q);
        const matchClient = req.clientName?.toLowerCase().includes(q) || req.companyName?.toLowerCase().includes(q);
        const matchCat = req.categoryLabel?.toLowerCase().includes(q) || req.aircraftPreference?.toLowerCase().includes(q);
        if (!matchId && !matchAgent && !matchRoute && !matchClient && !matchCat) return false;
      }

      return true;
    });
  }, [agentRequests, filterPill, agentFilter, searchQuery]);

  // Pagination: 15 per page, back to page 1 when the tab, agent or search changes
  const paged = usePagedRows(filteredRequests, 15, JSON.stringify([filterPill, agentFilter, searchQuery]));

  const handleOpenRequest = (req: AgentRequest) => {
    setActiveReqId(req.id);
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", `/requests/${req.id}`);
    }
  };

  const handleBackToList = () => {
    setActiveReqId(null);
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", `/requests`);
    }
  };

  const handleDecline = async () => {
    if (!activeRequest) return;
    if (!window.confirm(`Decline ${activeRequest.requestNumber || activeRequest.id}? The Curator's tokens for it are returned.`)) return;
    try {
      await updateAgentRequestStatus(activeRequest.id, "declined");
      toast(`${activeRequest.requestNumber || activeRequest.id} declined. ${activeRequest.agentName || "The Curator"} has been told.`);
    } catch (err: any) {
      toast(err?.message || "The request could not be declined.", "error");
    }
  };

  const handleCreateQuote = () => {
    if (!activeRequest) return;
    router.push(`/quotes/new?fromRequest=${encodeURIComponent(activeRequest.id)}`);
  };

  const offersCount = (req: AgentRequest) => (Array.isArray(req.sourcingOptions) ? req.sourcingOptions.length : 0);
  const quotedRef = (req: AgentRequest) => {
    const raw = req.quoteGroupId || req.tripId || "";
    return raw ? raw.replace(/^(QUO|TRI)-/, "") : "";
  };

  // ==========================================
  // VIEW: DETAILS SCREEN (SCREEN 3)
  // ==========================================
  const ra: any = activeRequest || {};
  const personParts = splitFullName(String(ra.clientName || ""));
  const accountModal = (
    <NewAccountModal
      open={addingAccount}
      onClose={() => setAddingAccount(false)}
      onCreated={() => {
        setAddingAccount(false);
        toast("Account added. The request now shows it, and the quote is made for it.");
      }}
      initial={{
        type: ra.companyName ? "entity" : "individual",
        company: String(ra.companyName || ""),
        first: personParts.first,
        middle: personParts.middle,
        last: personParts.last,
        email: String(ra.clientEmail || ""),
        phone: String(ra.clientPhone || ""),
        agentName: String(ra.agentName || "")
      }}
    />
  );

  if (activeRequest) {
    // Every leg of the request, the first one included (multiLegs is normalised to the full list)
    const allLegs: { originIcao?: string; destIcao?: string; flightDate?: string; departureTime?: string; paxCount?: number }[] =
      activeRequest.multiLegs && activeRequest.multiLegs.length
        ? activeRequest.multiLegs
        : [
            { originIcao: activeRequest.originIcao, destIcao: activeRequest.destIcao, flightDate: activeRequest.flightDate, departureTime: activeRequest.departureTime },
            ...((activeRequest.tripType === "round_trip" || (activeRequest.route || "").includes("⇄")) && activeRequest.returnFlightDate
              ? [{ originIcao: activeRequest.destIcao, destIcao: activeRequest.originIcao, flightDate: activeRequest.returnFlightDate, departureTime: (activeRequest as any).returnDepartureTime }]
              : [])
          ];
    const isMultiLeg = allLegs.length > 2 || activeRequest.tripType === "multi_leg";
    const isRoundTrip =
      !isMultiLeg &&
      (activeRequest.tripType === "round_trip" ||
        (activeRequest.route || "").includes("⇄") ||
        (allLegs.length === 2 && allLegs[1].originIcao === allLegs[0].destIcao && allLegs[1].destIcao === allLegs[0].originIcao));
    const day = (v?: string) => {
      if (!v) return "";
      const d = new Date(v.length === 10 ? `${v}T12:00:00` : v);
      return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
    };
    // Each leg's own flexibility as the Curator chose it (± 1 hour, same day…); "flexible" for older requests
    const flexText = (flex?: string) => {
      const f = String(flex || "").trim();
      if (f && !/^fixed$/i.test(f)) return `flexible ${f}`;
      return !f && activeRequest.isFlexibleTime ? "flexible" : "";
    };
    const legText = (from?: string, to?: string, date?: string, time?: string, pax?: number, flex?: string) =>
      [
        `${from || "—"} → ${to || "—"}`,
        [day(date), time ? `${time} LT` : "", flexText(flex)].filter(Boolean).join(" "),
        `${pax || activeRequest.paxCount} pax`
      ]
        .filter(Boolean)
        .join(" · ");
    const reqLegsRaw: any[] = Array.isArray((activeRequest as any).multiLegs) ? (activeRequest as any).multiLegs : [];
    const legStrs = allLegs.map((l, i) =>
      [legText(l.originIcao, l.destIcao, l.flightDate, l.departureTime, l.paxCount, reqLegsRaw[i]?.flexibility ?? (l as any).flexibility), reqLegsRaw[i]?.pets ? "pets" : "", reqLegsRaw[i]?.weapons ? "weapons" : ""].filter(Boolean).join(" · ")
    );
    const leg1Str = legStrs[0];
    const laterLegs = legStrs.slice(1);
    // One line per pet, as the Curator entered it (no summary repeated after it)
    const rawPets: any = (activeRequest as any).petList;
    const pet: any = Array.isArray(rawPets) && rawPets.length ? rawPets : Array.isArray(activeRequest.pets) && (activeRequest.pets as any[]).length ? activeRequest.pets : activeRequest.petDetails;
    const petList: any[] = Array.isArray(pet) ? pet : pet && Object.keys(pet).length ? [pet] : [];
    const legsOf = (x: any) => (Array.isArray(x?.legs) && x.legs.length && x.legs.length < allLegs.length ? ` · leg ${x.legs.map((n: number) => n + 1).join(", ")}` : "");
    const petsText = petList.length
      ? petList
          .map((p) =>
            Array.isArray(pet)
              ? [p.name || "", p.species || p.petType || "", p.breed ? `(${p.breed})` : "", p.weightKg ? `${p.weightKg} kg` : "", p.travels ? `· ${p.travels}` : ""].filter(Boolean).join(" ") + legsOf(p)
              : [
                  p.petCount ? `${p.petCount}×` : "",
                  p.breed || p.petType || p.type || "Pet",
                  p.totalWeightKg || p.petWeight || p.weightKg ? `(${p.totalWeightKg || p.petWeight || p.weightKg} kg)` : "",
                  !p.breed && p.notes ? `· ${p.notes}` : ""
                ]
                  .filter(Boolean)
                  .join(" ")
          )
          .join("; ")
      : activeRequest.hasPets
        ? "Pets on board (details to follow)"
        : "None";
    const lug: any = activeRequest.luggage;
    const luggageText =
      activeRequest.luggageDetailsText ||
      (lug && (lug.pieceCount || lug.totalWeightKg)
        ? [lug.pieceCount ? `${lug.pieceCount} pieces` : "", lug.totalWeightKg ? `≈ ${lug.totalWeightKg} kg` : "", lug.specialLuggageDescription || ""].filter(Boolean).join(" · ")
        : activeRequest.luggageCount
          ? `${activeRequest.luggageCount} bags`
          : "—");
    const askOperator =
      activeRequest.askOperatorText ||
      [
        activeRequest.deicingInsurance && activeRequest.deicingInsurance !== "none" ? "De-icing protection" : "",
        activeRequest.carbonOffset && activeRequest.carbonOffset !== "none" ? "Carbon offset" : "",
        activeRequest.cancellationInsurance ? "Cancellation insurance" : ""
      ]
        .filter(Boolean)
        .join(", ") ||
      "—";
    const agentReqs = agentRequests.filter((r) => r.agentName === activeRequest.agentName);
    const agentConversion = agentReqs.length
      ? Math.round((agentReqs.filter((r) => r.status === "completed").length / agentReqs.length) * 100)
      : 0;
    const offers = offersCount(activeRequest);

    const ref = activeRequest.requestNumber || activeRequest.id;
    const mins = minutesSince(activeRequest);
    const received = mins === null ? "" : mins < 1 ? "received just now" : `received ${agoText(mins).replace(" m", " min")} ago`;
    const statusText =
      rootStage(activeRequest) === "booked"
        ? "Booked"
        : rootStage(activeRequest) === "cancelled"
          ? "Trip cancelled"
          : ({ pending: "New", in_sourcing: "Sourcing", processing: "Processing", completed: "Quoted", declined: "Declined" } as Record<string, string>)[activeRequest.status as string] || activeRequest.status;
    const client = [activeRequest.companyName, activeRequest.clientName].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(" · ") || (linkedAccount ? linkedAccount.name : "Direct client");
    const optionsWanted = Number((activeRequest as any).optionsWanted) || 1;
    const ar: any = activeRequest;
    const weaponsText = Array.isArray(ar.weapons) && ar.weapons.length
      ? ar.weapons.map((w: any) => [`${Number(w.count) > 1 ? `${w.count} × ` : ""}${w.type}`, w.permit ? `permit ${w.permit}` : ""].filter(Boolean).join(" · ") + legsOf(w)).join("; ")
      : "";
    // Each option as the Curator asked: category, "or larger" / "only", preferred model
    const optionCats: string[] = Array.isArray(ar.optionCategories)
      ? ar.optionCategories
          .map((x: any) => {
            const label = String((x && (x.label || x.key)) || x || "");
            if (!label || typeof x !== "object") return label;
            const rule = x.categoryRule === "exact" ? " only" : x.categoryRule === "minimum" ? " or larger" : "";
            return `${label}${rule}${x.model ? ` · ${x.model}` : ""}`;
          })
          .filter(Boolean)
      : [];
    // Ground transfers with where they go, as the Curator entered them
    const groundPerLeg: any[] = Array.isArray(ar.groundTransportation?.perLeg) ? ar.groundTransportation.perLeg : [];
    const groundText = groundPerLeg.length
      ? groundPerLeg
          .map((g: any) =>
            [
              `Leg ${g.leg || "?"}`,
              g.arrival?.enabled ? `on arrival${g.arrival.location ? ` to ${g.arrival.location}` : ""}${g.arrival.vehicle ? ` (${g.arrival.vehicle})` : ""}` : "",
              g.departure?.enabled ? `on departure${g.departure.location ? ` from ${g.departure.location}` : ""}${g.departure.vehicle ? ` (${g.departure.vehicle})` : ""}` : ""
            ]
              .filter(Boolean)
              .join(" ")
          )
          .join("; ")
      : ar.groundTransportation?.enabled
        ? [ar.groundTransportation.onArrival?.dropOffLocation ? `to ${ar.groundTransportation.onArrival.dropOffLocation}` : "", ar.groundTransportation.onDeparture?.pickUpLocation ? `from ${ar.groundTransportation.onDeparture.pickUpLocation}` : ""].filter(Boolean).join(", ") || "requested"
        : "";
    const heliPerLeg: any[] = Array.isArray(ar.helicopterTransfer?.perLeg) ? ar.helicopterTransfer.perLeg : [];
    const heliText = heliPerLeg.length
      ? heliPerLeg.map((h: any) => `Leg ${h.leg || "?"}${h.from || h.to ? ` ${h.from || ""} → ${h.to || ""}` : ""}${h.type ? ` (${h.type})` : ""}`).join("; ")
      : ar.helicopterTransfer?.enabled
        ? "requested"
        : "";
    // The note to the desk is its own field (older requests kept it inside specialRequests)
    // Only what the Curator wrote: older app versions also copied the option rules and leg flexibility into the
    // note, which now show in Options wanted and on each leg
    const deskNote = String(ar.deskNote || ar.notes || ar.note || "")
      .split(/\r?\n/)
      .filter((line) => !/^\s*Option [A-D]: /.test(line) && !/^\s*Leg \d+ flexibility: /.test(line))
      .join("\n")
      .trim();
    const servicesText = [
      groundText ? `Ground transfer: ${groundText}` : "",
      heliText ? `Helicopter: ${heliText}` : "",
      ar.cateringRequested ? "Catering" : "",
      ar.meetAndAssist ? "Meet & assist" : "",
      !("deskNote" in ar) && !ar.cateringRequested && !ar.meetAndAssist && activeRequest.specialRequests ? activeRequest.specialRequests : ""
    ]
      .filter(Boolean)
      .join(" · ") || activeRequest.servicesText || (activeRequest.limousineService ? "Limousine requested" : "None");
    const curator = curatorDir.find(activeRequest.agentEmail, activeRequest.agentName);
    const messages: ThreadMsg[] = (activeRequest.messages || []).map((m) => ({
      id: m.id,
      mine: Boolean(m.isFromAdmin),
      tag: ref,
      text: m.content,
      who: m.isFromAdmin ? "Desk" : m.senderName || activeRequest.agentName || "Curator",
      at: m.timestamp
    }));
    const sendReply = async (text: string) => {
      try {
        await api.curatorInbox.reply(ref, text);
        toast(`Message sent to ${activeRequest.agentName || "the Curator"} on ${ref}.`);
        refreshAgentRequests().catch(() => undefined);
      } catch (err: any) {
        toast(err?.message || "The message could not be sent.", "error");
        throw err;
      }
    };
    const inChan = typeof window !== "undefined" && /[?&]via=/.test(window.location.search);

    return (
      <>
        {accountModal}
        {!inChan && activeRequest.agentName && (
          <div className="s" style={{ marginBottom: 6 }}>
            Curator:{" "}
            {curator ? (
              <Link className="link" href={`/curators/${curator.id}`}>
                {curator.name}
              </Link>
            ) : (
              activeRequest.agentName
            )}
          </div>
        )}
        <div className="ph">
          <div>
            <h1>
              <Ref value={ref} style={{ fontSize: 20 }} />
            </h1>
            <div className="s">
              {[activeRequest.routeDisplay || activeRequest.route, activeRequest.flightDateFormatted || day(activeRequest.flightDate), `${activeRequest.paxCount} pax`, received].filter(Boolean).join(" · ")}
              {" · "}
              <span className={`pill ${activeRequest.status === "pending" ? (isOverdue(activeRequest) ? "bad" : "inf") : activeRequest.status === "declined" ? "bad" : activeRequest.status === "completed" ? "ok" : "gr"}`}>
                {isOverdue(activeRequest) ? `${statusText} · overdue` : statusText}
              </span>
            </div>
          </div>
          <div className="acts">
            <MoreMenu
              items={[
                { label: "Back to Requests", onClick: handleBackToList },
                { label: `Message ${activeRequest.agentName || "Curator"}`, onClick: () => document.querySelector<HTMLInputElement>("#request-thread input")?.focus() },
                { label: "Decline request", onClick: handleDecline, danger: true, hidden: activeRequest.status === "declined" || activeRequest.status === "completed" }
              ]}
            />
            {activeRequest.status === "completed" && (activeRequest.quoteGroupId || activeRequest.tripId) ? (
              <button type="button" className="btn p" onClick={() => router.push(quotePathFromRef(String(activeRequest.quoteGroupId || activeRequest.tripId), bookings))}>
                Open quote
              </button>
            ) : (
              <button type="button" className="btn p" onClick={handleCreateQuote} disabled={activeRequest.status === "declined"}>
                Start quote
              </button>
            )}
          </div>
        </div>

        <div className="grid2">
          <div className="card">
            <h2>Request</h2>
            <KV k="Client">{client}</KV>
            {activeRequest.passengerNames ? <KV k="Passengers named">{activeRequest.passengerNames}</KV> : null}
            <KV k="Trip type">{isMultiLeg ? `Multi-leg · ${allLegs.length} legs` : isRoundTrip ? "Round trip" : "One way"}</KV>
            {legStrs.map((t, i) => (
              <KV key={i} k={legStrs.length === 1 ? "Route" : isRoundTrip && i === 1 ? "Return" : `Leg ${i + 1}`}>
                {t}
              </KV>
            ))}
            <KV k="Passengers">
              {allLegs.length > 1 && allLegs.some((l) => l.paxCount && l.paxCount !== allLegs[0].paxCount)
                ? allLegs.map((l, i) => `leg ${i + 1}: ${l.paxCount || activeRequest.paxCount}`).join(" · ")
                : activeRequest.paxCount}
            </KV>
            <KV k="Category">{activeRequest.categoryLabel || activeRequest.aircraftPreference || "Any"}</KV>
            <KV k="Options wanted">
              {optionsWanted > 1 ? `${optionsWanted} (compare)${optionCats.length ? ` · ${optionCats.map((c, i) => `${"ABCD"[i]} ${c}`).join(" · ")}` : ""}` : "1"}
            </KV>
            {activeRequest.lavatoryPreference ? <KV k="Lavatory">{activeRequest.lavatoryPreference}</KV> : null}
            <KV k="Luggage">{luggageText}</KV>
            <KV k="Pets">{petsText}</KV>
            {weaponsText ? <KV k="Weapons">{weaponsText}</KV> : null}
            <KV k="Services">{servicesText}</KV>
            <KV k="Ask the operator">{askOperator}</KV>
            <KV k="Curator mark-up">{activeRequest.agentMarginPct != null ? `${activeRequest.agentMarginPct} %` : "—"}</KV>
            <KV k="Payment">{activeRequest.paymentMethodText || "—"}</KV>
            <KV k="Tokens used">{activeRequest.tokensUsed ?? 1}</KV>
            <KV k="Account">
              {linkedAccount ? (
                <Link className="link" href={`/accounts/${linkedAccount.accountNumber || linkedAccount.id}`}>
                  {linkedAccount.name}
                </Link>
              ) : (
                <>
                  <span>Not in Accounts yet</span>{" "}
                  <button type="button" className="link" onClick={() => setAddingAccount(true)}>
                    Add account
                  </button>
                </>
              )}
              <span className="mu"> · {activeRequest.accountEarlierTrips ?? linkedAccount?.totalBookings ?? 0} earlier trips</span>
            </KV>
            <KV k="Operator offers">{offers ? `${offers} logged` : "None logged yet"}</KV>
            {deskNote ? <KV k="Note to the desk">{deskNote}</KV> : null}
            {activeRequest.agentName ? (
              <div className="mu" style={{ marginTop: 10 }}>
                {activeRequest.agentName}: conversion {agentConversion} % over {agentReqs.length} request{agentReqs.length === 1 ? "" : "s"}.
              </div>
            ) : null}
          </div>

          <div className="card" id="request-thread">
            <h2>
              Messages · <Ref value={ref} />
            </h2>
            <Thread
              messages={messages}
              tag={ref}
              onSend={sendReply}
              note={<>Same conversation as the Curator&rsquo;s channel and Inbox, filtered to {ref}.</>}
            />
          </div>
        </div>
      </>
    );
  }

  // ==========================================
  // VIEW: LIST SCREEN (SCREEN 2)
  // ==========================================
  const statusPill = (req: AgentRequest) => {
    if (req.status === "pending") return <span className={`pill ${isOverdue(req) ? "bad" : "inf"}`}>{isOverdue(req) ? "New · overdue" : "New"}</span>;
    if (req.status === "in_sourcing") return <span className="pill warn">Sourcing{offersCount(req) ? ` · ${offersCount(req)} offer${offersCount(req) === 1 ? "" : "s"}` : ""}</span>;
    if (rootStage(req) === "booked") return <span className="pill ok">Booked</span>;
    if (rootStage(req) === "cancelled") return <span className="pill gr">Trip cancelled</span>;
    if (req.status === "completed") return <span className="pill gr">Quoted</span>;
    if (req.status === "declined") return <span className="pill bad">Declined</span>;
    return <span className="pill gr">{req.status}</span>;
  };

  return (
    <>
      {accountModal}
      <div className="ph">
        <h1>Requests</h1>
        <div className="acts">
          <select className="in" style={{ width: "auto" }} value={filterPill} onChange={(e) => setFilterPill(e.target.value as typeof filterPill)}>
            <option value="new">New ({counts.new})</option>
            <option value="sourcing">Sourcing ({counts.sourcing})</option>
            <option value="quoted">Quoted</option>
            <option value="declined">Declined</option>
            <option value="all">All ({counts.all})</option>
          </select>
          <select className="in" style={{ width: "auto" }} value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)}>
            <option value="all">All Curators</option>
            {uniqueAgents.map((agent) => (
              <option key={agent} value={agent}>
                {agent}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="card" style={{ padding: "4px 8px" }} id="requests-table">
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Route and dates</th>
              <th>Curator</th>
              <th>Received</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {paged.pageRows.map((req) => {
              const mins = minutesSince(req);
              return (
                <tr key={req.id} className="cl" onClick={() => handleOpenRequest(req)}>
                  <td>
                    <Ref value={req.requestNumber || req.id} />
                  </td>
                  <td>
                    {[req.routeDisplay || req.route, req.flightDateFormatted || req.flightDate, req.paxCount ? `${req.paxCount} pax` : ""].filter(Boolean).join(" · ")}
                  </td>
                  <td>
                    <CuratorCell email={req.agentEmail} name={req.agentName} find={curatorDir.find} />
                  </td>
                  <td className="mu">{mins === null ? "—" : `${agoText(mins).replace(" m", " min")} ago`}</td>
                  <td>{statusPill(req)}</td>
                </tr>
              );
            })}
            {filteredRequests.length === 0 && (
              <tr>
                <td colSpan={5} className="s">
                  {loadError ? loadError : !agentRequestsLoaded && agentRequests.length === 0 ? "Loading requests…" : "No requests in this view."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <TablePager {...paged} label="requests" scrollToId="requests-table" />
      </div>
      <p className="mu">
        Newest first. A new request is overdue after {overdueMinutes} minutes without action (Settings · Quotes and validity).
      </p>
    </>
  );
}
