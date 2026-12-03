"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import { useAviation } from "@/lib/aviationContext";
import { Booking } from "@/types/aviation";
import { formatCurrency } from "@/lib/pricingCalculator";
import { renderFormattedId, formatDocumentId, extractFeToken } from "@/lib/idGenerator";
import StatusPill from "@/components/ui/StatusPill";
import { HeaderId } from "@/components/ui/DocId";
import { Ref, MoreMenu } from "@/components/ui/proto";
import { useCurators } from "@/lib/useCurators";
import { useChannelId } from "@/components/layout/ChannelBar";
import QuoteMessagesCard from "@/components/quotes/QuoteMessagesCard";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import CharterAgreementDoc from "@/components/documents/CharterAgreementDoc";
import AgreementSigningBar from "@/components/documents/AgreementSigningBar";
import { downloadDocumentAsPdf } from "@/lib/pdfExporter";
import { agreementNo, quoteNo } from "@/lib/documentData";
import SignedCopyReview from "@/components/documents/SignedCopyReview";
import {
  FileText,
  Plane,
  Clock,
  ArrowRight,
  User,
  Shield,
  RotateCcw,
  CheckCircle2,
  ExternalLink,
  ChevronLeft,
  Send,
  Download,
  AlertTriangle,
  Building2,
  Calendar,
  Layers,
  Phone,
  Mail,
  Receipt
} from "lucide-react";

export default function QuoteDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawId = (params?.id as string) || "";
  const decodedId = decodeURIComponent(rawId);

  const [activeTab, setActiveTab] = useState<"overview" | "revisions">(() => {
    return searchParams.get("tab") === "revisions" ? "revisions" : "overview";
  });

  const {
    bookings,
    openDocument,
    advanceQuoteToContract,
    convertQuoteToBooked,
    role,
    currentUser,
    refreshBookings
  } = useAviation();

  const curatorDir = useCurators();
  const channelId = useChannelId();
  const [sendSuccess, setSendSuccess] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  // Charter agreement pop-up (Advance to Charter Agreement): read it, send it to the Curator, confirm the signed copy
  const [agreementOpen, setAgreementOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [sendingAgreement, setSendingAgreement] = useState(false);
  const [downloadingAgreement, setDownloadingAgreement] = useState(false);

  // Find quote matching decodedId
  const quote = useMemo(() => {
    return bookings.find((b) => {
      const qId = (b.quoteId || "").toLowerCase();
      const qRef = (b.quoteReference || "").toLowerCase();
      const bId = (b.id || "").toLowerCase();
      const tNum = (b.tripNumber || "").toLowerCase();
      const tId = (b.tripId || "").toLowerCase();
      const target = decodedId.toLowerCase();
      return qId === target || qRef === target || bId === target || tNum === target || tId === target;
    });
  }, [bookings, decodedId]);

  const quoteRevisions = useMemo(() => {
    if (!quote) return [];
    const feToken = extractFeToken(quote.tripId || quote.tripNumber || quote.quoteReference || quote.quoteId || quote.id);
    return bookings
      .filter((b) => {
        if (b.isBooked) return false;
        const bToken = extractFeToken(b.tripId || b.tripNumber || b.quoteReference || b.quoteId || b.id);
        if (feToken && bToken && feToken.toUpperCase() === bToken.toUpperCase()) return true;
        if (b.tripId && quote.tripId && b.tripId.toUpperCase() === quote.tripId.toUpperCase()) return true;
        return b.id === quote.id;
      })
      .sort((a, b) => (b.quoteVersion || 1) - (a.quoteVersion || 1));
  }, [bookings, quote]);

  const latestQuoteVersion = useMemo(() => {
    if (quoteRevisions.length === 0) return quote?.quoteVersion || 1;
    return Math.max(...quoteRevisions.map((r) => r.quoteVersion || 1));
  }, [quoteRevisions, quote]);

  if (!quote) {
    return (
      <AppShell navKey="quotes">
        <div className="max-w-4xl mx-auto py-12 px-4 text-center space-y-4">
          <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="text-2xl font-bold font-display text-[var(--ink)]">Quote Not Found</h1>
          <p className="text-sm text-[var(--muted)] font-mono">
            Could not find an active quote matching reference: {decodedId}
          </p>
          <div className="pt-2">
            <Link href="/quotes" className="btn-secondary inline-flex items-center gap-2">
              <ChevronLeft className="w-4 h-4" />
              <span>Back to Quotes</span>
            </Link>
          </div>
        </div>
      </AppShell>
    );
  }

  const quoteIdDisplay = quote.quoteId || quote.quoteReference || `QUO-${quote.tripId?.replace(/^TRI-/, "") || "FE1001"}-001`;
  const isBooked = Boolean(
    quote.isBooked ||
    quote.isContractSigned ||
    ["confirmed", "dispatched", "in_flight", "completed", "flown"].includes(quote.status)
  );
  const isSuperAdminOrAdmin = role === "super_admin" || role === "admin" || role === "operations";

  const hasCurator = Boolean(quote.agentEmail || (quote as any).sourceAgentRequestId || quote.agentName);
  const wet: any = (quote as any).wetSignature || null;
  const signedCopyWaiting = Boolean(wet?.uploadedAt && !wet?.confirmedAt);
  // Options and the recheck after a choice (build pack §5, §6 F6–F7)
  const q: any = quote;
  const options: any[] = Array.isArray(q.options) ? q.options : [];
  const isOptions = q.quoteKind === "options" && options.length > 1;
  const recheck: string = q.recheck?.status || (q.clientConfirmedAt && !q.agreementSentAt ? "pending" : "");
  const awaitingRecheck = !isBooked && Boolean(q.clientConfirmedAt) && !q.agreementSentAt && recheck !== "not_available" && !quote.isCancelled;
  // For a Curator's quote the agreement follows their confirmation (or choice) and the recheck
  const agreementBlocked = hasCurator && !isBooked && !signedCopyWaiting && (isOptions || !q.clientConfirmedAt || recheck === "not_available");
  const agreementBlockedWhy = isOptions
    ? "The Curator chooses an option first."
    : recheck === "not_available"
      ? "Marked not available: send a new version with a replacement."
      : "Waiting for the Curator to confirm.";

  // Actions
  const handleSendToCurator = async () => {
    if (isSending) return;
    setIsSending(true);
    try {
      const res = await api.quotes.sendToCurator(quote.id, "quotation");
      const who = res.data?.curator || "the Curator";
      setSendSuccess(`Quote ${res.data?.ref || ""} sent to ${who}. It shows on their request page.`);
      toast(`Quote ${res.data?.ref || ""} sent to ${who}.`);
      setTimeout(() => setSendSuccess(null), 5000);
      refreshBookings().catch(() => undefined);
    } catch (err: any) {
      toast(err?.message || "The quote could not be sent to the Curator.", "error");
    } finally {
      setIsSending(false);
    }
  };

  // Opens the charter agreement in a pop-up; the quote moves to the contract stage (no page change)
  const handleAdvanceToContract = async () => {
    setAgreementOpen(true);
    if (["contract_sent"].includes(String(quote.status))) return;
    try {
      await advanceQuoteToContract(quote.id, {});
    } catch (err: any) {
      toast(err?.message || "The quote could not be moved to the contract stage.", "error");
    }
  };

  const handleSendAgreementToCurator = async () => {
    if (sendingAgreement) return;
    setSendingAgreement(true);
    try {
      const res = await api.quotes.sendToCurator(quote.id, "charter_agreement");
      const who = res.data?.curator || "the Curator";
      toast(`Charter agreement ${res.data?.ref || ""} sent to ${who}. They download it, have the client sign and upload the signed copy.`);
      refreshBookings().catch(() => undefined);
    } catch (err: any) {
      toast(err?.message || "The agreement could not be sent to the Curator.", "error");
    } finally {
      setSendingAgreement(false);
    }
  };

  const handleDownloadAgreement = async () => {
    setDownloadingAgreement(true);
    try {
      const ok = await downloadDocumentAsPdf("quote-agreement-modal-doc", { fileName: `${agreementNo(quote)}.pdf` });
      if (!ok) toast("The PDF could not be made. Try again.", "error");
    } finally {
      setDownloadingAgreement(false);
    }
  };

  const [rechecking, setRechecking] = useState<"" | "available" | "not_available">("");
  const markNotAvailable = async () => {
    const note = window.prompt("Not available: a short reason for the Curator (optional). You then send a new version with a replacement.", "") ;
    if (note === null) return;
    setRechecking("not_available");
    try {
      await api.quotes.recheck(quote.id, "not_available", note);
      toast("Marked not available. The Curator is told; send a new version with a replacement aircraft.");
      await refreshBookings().catch(() => undefined);
      router.push(`/quotes/new?reviseQuote=${encodeURIComponent(quoteIdDisplay)}`);
    } catch (err: any) {
      toast(err?.message || "The recheck could not be saved.", "error");
    } finally {
      setRechecking("");
    }
  };
  const markAvailable = async () => {
    setRechecking("available");
    try {
      if (hasCurator) {
        const res = await api.quotes.sendToCurator(quote.id, "charter_agreement");
        toast(`Available. Charter agreement ${res.data?.ref || ""} sent to ${res.data?.curator || "the Curator"} for the client's signature.`);
      } else {
        // Direct client: record the recheck, then email the quote with the online signing link
        await api.quotes.recheck(quote.id, "available");
        await api.quotes.send(quote.id, "client");
        toast("Available. The agreement and signing link went to the client by email.");
      }
      await refreshBookings().catch(() => undefined);
    } catch (err: any) {
      toast(err?.message || "The agreement could not be sent.", "error");
    } finally {
      setRechecking("");
    }
  };

  const handleReviseQuote = () => {
    router.push(`/quotes/new?reviseQuote=${encodeURIComponent(quoteIdDisplay)}`);
  };

  const canMargin = role === "super_admin" || role === "admin" || role === "finance";
  const curatorRow = curatorDir.find(quote.agentEmail, quote.agentName);
  const sentOfQuote = Array.isArray((quote as any).sentDocuments) && (quote as any).sentDocuments.some((d: any) => d && d.kind === "quotation");
  const cur = quote.pricing?.currency || "EUR";
  const legs = (quote.legs || []).filter((l: any) => !l.isCancelled);
  const day = (v?: string) => {
    if (!v) return "";
    const d = new Date(String(v).length === 10 ? `${v}T12:00:00` : v);
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  };
  const first = legs[0];
  const last = legs[legs.length - 1];
  const round = quote.tripType === "round_trip";
  const routeText = first ? `${first.origin?.icao || ""} ${round ? "⇄" : "→"} ${(round ? first.destination?.icao : last?.destination?.icao) || ""}` : "";
  const datesText = first ? (legs.length > 1 ? `${day(first.flightDate)} – ${day(last?.flightDate)}` : day(first.flightDate)) : "";
  const paxText = first?.paxCount ? `${first.paxCount} pax` : "";
  const pets: any = (quote as any).petDetails;
  const petText = pets && (pets.count || pets.petCount) ? [pets.name, pets.petType || pets.type || "pet", pets.inCabin === false ? "in hold" : "in cabin"].filter(Boolean).join(" · ") : "";
  const validUntil = (quote as any).quoteExpirationDate || (quote as any).validUntil;
  const validText = (() => {
    if (!validUntil) return "";
    const d = new Date(validUntil);
    return Number.isNaN(d.getTime()) ? String(validUntil) : d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  })();
  const agreementSent = Boolean(q.agreementSentAt) && !isBooked;
  const tripToken = extractFeToken(quote.tripId || quote.tripNumber || quote.id) || "";

  const statusPill = quote.isCancelled ? (
    <span className="pill gr">Closed</span>
  ) : isBooked ? (
    <span className="pill ok">Booked</span>
  ) : agreementSent ? (
    <span className="pill warn">Agreement sent</span>
  ) : recheck === "not_available" ? (
    <span className="pill bad">Not available · revise</span>
  ) : awaitingRecheck ? (
    <span className="pill bad">{q.chosenOption ? `Option ${q.chosenOption} chosen · recheck` : "Confirmed · recheck"}</span>
  ) : (
    <span className="pill inf">{isOptions ? "Sent · awaiting choice" : q.quoteSentAt || sentOfQuote ? "Sent" : "Draft"}</span>
  );
  const statusText = isBooked ? (
    <>
      Signed · <Link className="link" href={`/trips/${encodeURIComponent(tripToken)}/itinerary`}>open trip TRI-{tripToken}</Link>
    </>
  ) : agreementSent ? (
    `Agreement ${agreementNo(quote)} sent${signedCopyWaiting ? " · signed copy uploaded, review it" : " for signature"}`
  ) : recheck === "not_available" ? (
    `Marked not available${q.recheck?.note ? ` · ${q.recheck.note}` : ""}. Send a new version with a replacement aircraft.`
  ) : awaitingRecheck ? (
    `${q.chosenOption ? `Client chose option ${q.chosenOption}. ` : ""}Recheck availability with the operator before the agreement goes out.`
  ) : validText ? (
    `Valid until ${validText}${isOptions ? " (options)" : ""}`
  ) : (
    ""
  );

  const optLine = (o: any) => (
    <>
      <div style={{ marginTop: 6 }}>{o.sameAircraft !== false ? o.aircraftName : (o.legs || []).map((l: any) => l.aircraftName).filter(Boolean).join(" / ")}</div>
      <div className="mu">
        {[o.category, o.yearOfMake || o.year, o.seats ? `${o.seats} seats` : "", o.lavatory ? `lav ${o.lavatory}` : "", o.sameAircraft !== false ? o.operatorName : ""].filter(Boolean).join(" · ")}
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <span className="s">Client total</span>
        <b>{formatCurrency(Number(o.clientTotal) || 0, o.currency || cur)}</b>
      </div>
      {canMargin && (
        <div className="mu">
          Buying {formatCurrency(Number(o.buying) || 0, o.currency || cur)} · margin {formatCurrency(Number(o.companyMargin) || 0, o.currency || cur)}
          {hasCurator ? ` · Curator ${formatCurrency(Number(o.curatorMarkup) || 0, o.currency || cur)}` : ""}
          {!isBooked && (
            <>
              {" · "}
              <span className="link" onClick={handleReviseQuote}>
                override
              </span>
            </>
          )}
        </div>
      )}
    </>
  );
  const p: any = quote.pricing || {};

  return (
    <AppShell navKey="quotes">
      {!channelId && hasCurator && (
        <div className="mu" style={{ marginBottom: 8 }}>
          Curator:{" "}
          {curatorRow ? (
            <Link className="link" href={`/curators/${curatorRow.id}`}>
              {curatorRow.name}
            </Link>
          ) : (
            quote.agentName || quote.agentEmail
          )}
        </div>
      )}

      <div className="ph">
        <div>
          <div style={{ fontSize: 20 }}>
            <Ref value={quoteIdDisplay} />
          </div>
          <div className="s">{[quote.client?.companyName || quote.client?.fullName, routeText, datesText, paxText, petText].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="acts">
          <button type="button" className="btn" onClick={() => openDocument(quote, "quotation")}>
            PDF
          </button>
          <MoreMenu
            items={[
              { label: isSending ? "Sending…" : "Send quote to Curator", onClick: handleSendToCurator, hidden: !hasCurator || isBooked },
              { label: "Revise", onClick: handleReviseQuote, hidden: isBooked || (!awaitingRecheck && !agreementSent && recheck !== "not_available") },
              { label: "Charter agreement", onClick: handleAdvanceToContract, hidden: !isSuperAdminOrAdmin || isBooked || agreementBlocked },
              { label: "Versions", onClick: () => document.getElementById("quote-versions")?.scrollIntoView({ behavior: "smooth" }) }
            ]}
          />
          {isBooked ? (
            <Link className="btn p" href={`/trips/${encodeURIComponent(tripToken)}/itinerary`}>
              Open trip
            </Link>
          ) : awaitingRecheck && isSuperAdminOrAdmin ? (
            <>
              <button type="button" className="btn" onClick={markNotAvailable} disabled={rechecking !== ""}>
                {rechecking === "not_available" ? "Saving…" : "Not available"}
              </button>
              <button type="button" className="btn p" onClick={markAvailable} disabled={rechecking !== ""}>
                {rechecking === "available" ? "Sending…" : "Available · send agreement"}
              </button>
            </>
          ) : signedCopyWaiting && isSuperAdminOrAdmin ? (
            <button type="button" className="btn p" onClick={() => setReviewOpen(true)}>
              Review signed agreement
            </button>
          ) : agreementSent ? (
            <span className="pill warn">Waiting for client signature</span>
          ) : (
            <button type="button" className="btn p" onClick={handleReviseQuote}>
              {recheck === "not_available" ? "Revise · replacement" : "Revise"}
            </button>
          )}
        </div>
      </div>

      <div className="status">
        {statusPill}
        <span className="s">{statusText}</span>
      </div>
      {sendSuccess && <div className="note">{sendSuccess}</div>}

      <div className="grid2">
        <div>
          {options.length > 1 && !q.chosenOption ? (
            <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14 }}>
              {options.map((o: any) => (
                <div key={o.letter} className={`opt ${q.recommendedOption === o.letter ? "rec" : ""}`} style={{ marginBottom: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <b>Option {o.letter}</b>
                    {q.recommendedOption === o.letter ? <span className="pill gold">Recommended</span> : null}
                  </div>
                  {optLine(o)}
                </div>
              ))}
            </div>
          ) : options.length > 0 && q.chosenOption ? (
            (() => {
              const ch = options.find((o: any) => o.letter === q.chosenOption) || options[0];
              return (
                <div className="opt ch" style={{ marginBottom: 14 }}>
                  <b>Option {ch.letter} · chosen</b>
                  {optLine(ch)}
                  {options.length > 1 && (
                    <div className="mu">
                      Options {options.filter((o: any) => o.letter !== ch.letter).map((o: any) => o.letter).join(", ")} closed · not chosen
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="card">
              <h2>Aircraft and price</h2>
              <div>{quote.aircraft?.name || "Aircraft to be confirmed"}</div>
              <div className="mu">
                {[quote.aircraft?.categoryLabel || (quote.aircraft as any)?.category, quote.aircraft?.passengers ? `${quote.aircraft.passengers} seats` : "", (quote as any).operatorName].filter(Boolean).join(" · ")}
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <span className="s">Client total</span>
                <b>{formatCurrency(quote.pricing?.totalFlightPrice || 0, cur)}</b>
              </div>
              {canMargin && (
                <div className="mu">
                  Buying {formatCurrency(Number(p.operatorCost ?? p.flightPrice) || 0, cur)} · margin {formatCurrency(Number(p.companyMargin) || 0, cur)}
                  {hasCurator ? ` · Curator ${formatCurrency(Number(p.agentCommission) || 0, cur)}` : ""}
                  {!isBooked && (
                    <>
                      {" · "}
                      <span className="link" onClick={handleReviseQuote}>
                        override
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="card">
            <h2>Legs</h2>
            {legs.map((l: any, i: number) => (
              <div className="row" key={i}>
                <span>
                  Leg {i + 1} · {l.origin?.icao || "—"} → {l.destination?.icao || "—"}
                </span>
                <span>
                  {day(l.flightDate)}
                  {l.departureTimeLocal ? ` · ${l.departureTimeLocal}${l.arrivalTimeLocal ? ` → ${l.arrivalTimeLocal}` : ""} LT` : ""}
                </span>
              </div>
            ))}
          </div>

          <div className="card" id="quote-versions">
            <h2>Versions</h2>
            {quoteRevisions.map((v) => (
              <div className="row" key={v.id}>
                <Link className="m" href={`/quotes/${encodeURIComponent(v.id)}`} style={{ color: "inherit", textDecoration: "none" }}>
                  -{String(v.quoteVersion || 1).padStart(3, "0")}
                </Link>
                <span style={{ flex: 1, marginLeft: 12 }}>
                  {v.id === quote.id ? "This version" : (v.quoteVersion || 1) === latestQuoteVersion ? "Latest" : "Superseded"}
                  {(v as any).chosenOption ? ` · option ${(v as any).chosenOption}` : (v as any).quoteKind === "options" && Array.isArray((v as any).options) && (v as any).options.length > 1 ? ` · ${(v as any).options.length} options` : ""}
                </span>
                <span className="mu">{v.createdAt ? new Date(v.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""}</span>
              </div>
            ))}
          </div>
        </div>

        {hasCurator ? (
          <QuoteMessagesCard refLabel={quoteIdDisplay} requestId={(quote as any).sourceAgentRequestId} tripId={quote.tripId} curatorName={quote.agentName} />
        ) : (
          <div className="card">
            <h2>Client</h2>
            <div className="row">
              <span className="s">Account</span>
              <span>{quote.client?.companyName || quote.client?.fullName || "—"}</span>
            </div>
            <div className="row">
              <span className="s">Send documents to</span>
              <span>{quote.client?.email || "—"}</span>
            </div>
            <div className="mu" style={{ marginTop: 8 }}>
              Direct client: the quote goes to the client by email with the client link.
            </div>
          </div>
        )}
      </div>
      {reviewOpen && wet?.uploadedAt && (
        <SignedCopyReview
          bookingId={quote.id}
          agreementRef={agreementNo(quote)}
          wet={wet}
          canConfirm={role === "super_admin" || role === "admin"}
          onClose={() => setReviewOpen(false)}
          onDone={() => {
            setReviewOpen(false);
            refreshBookings().catch(() => undefined);
          }}
        />
      )}

      {agreementOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-900/70 backdrop-blur-sm overflow-y-auto" onMouseDown={() => setAgreementOpen(false)}>
          <div className="max-w-[880px] mx-auto my-8 px-4" onMouseDown={(e) => e.stopPropagation()}>
            <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 bg-[#0B1320] text-white rounded-xl px-4 py-3 mb-4 shadow-xl">
              <div className="text-sm">
                <div className="font-bold">Charter agreement · {agreementNo(quote)}</div>
                <div className="text-slate-300 text-xs">
                  Based on {quoteNo(quote)}
                  {(quote as any).agreementSentAt
                    ? ` · sent to the Curator ${new Date((quote as any).agreementSentAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
                    : ""}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadAgreement}
                  disabled={downloadingAgreement}
                  className="px-3 py-1.5 rounded-md text-xs font-semibold border border-white/20 hover:bg-white/10 disabled:opacity-50"
                >
                  {downloadingAgreement ? "Making PDF…" : "Download PDF"}
                </button>
                {hasCurator && !isBooked && (
                  <button
                    type="button"
                    onClick={handleSendAgreementToCurator}
                    disabled={sendingAgreement}
                    className="px-3 py-1.5 rounded-md text-xs font-bold bg-[#C9A24A] text-[#0B121C] hover:bg-[#D7B05A] disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingAgreement ? "Sending…" : (quote as any).agreementSentAt ? "Send again to Curator" : "Send to Curator"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAgreementOpen(false)}
                  className="px-3 py-1.5 rounded-md text-xs font-semibold border border-white/20 hover:bg-white/10"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="bg-[#0B1320] rounded-xl p-4">
              <AgreementSigningBar booking={quote} />
              <div id="quote-agreement-modal-doc">
                <CharterAgreementDoc booking={quote} />
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
