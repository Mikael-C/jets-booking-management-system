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
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import CharterAgreementDoc from "@/components/documents/CharterAgreementDoc";
import AgreementSigningBar from "@/components/documents/AgreementSigningBar";
import { downloadDocumentAsPdf } from "@/lib/pdfExporter";
import { agreementNo, quoteNo } from "@/lib/documentData";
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

  const [sendSuccess, setSendSuccess] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  // Charter agreement pop-up (Advance to Charter Agreement): read it, send it to the Curator, confirm the signed copy
  const [agreementOpen, setAgreementOpen] = useState(false);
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

  return (
    <AppShell navKey="quotes">
      <div className="max-w-6xl mx-auto py-6 px-4 space-y-6">
        {/* Navigation Breadcrumb & Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--line)] pb-4">
          <div className="flex items-center gap-3">
            <Link
              href="/quotes"
              className="p-2 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--wf)] text-[var(--muted)] hover:text-[var(--ink)] transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs uppercase font-mono font-bold tracking-wider text-[var(--muted)]">
                  CHARTER QUOTATION
                </span>
                <span className="text-[12px] px-2 py-0.5 rounded-full font-mono font-bold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                  VERSION {String(quote.quoteVersion || 1).padStart(3, "0")}
                </span>
              </div>
              <h1 className="text-2xl font-bold font-display text-[var(--ink)] m-0 flex items-baseline gap-2">
                <HeaderId id={quoteIdDisplay} affix={0.52} />
              </h1>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => openDocument(quote, "quotation")}
              className="btn-secondary text-xs flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>View Quotation PDF</span>
            </button>

            <button
              onClick={handleSendToCurator}
              disabled={isSending}
              className="btn-secondary text-xs flex items-center gap-1.5 text-cyan-600 border-cyan-200 hover:bg-cyan-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isSending ? "Sending..." : "Send to Curator"}</span>
            </button>

            <button
              onClick={handleReviseQuote}
              className="btn-secondary text-xs flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Revise Quote</span>
            </button>

            {isSuperAdminOrAdmin && !isBooked && (
              <button
                onClick={handleAdvanceToContract}
                disabled={agreementBlocked}
                title={agreementBlocked ? agreementBlockedWhy : undefined}
                className="btn-primary text-xs flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{signedCopyWaiting ? "Review signed agreement" : "Advance to Charter Agreement"}</span>
              </button>
            )}

            {isBooked && (
              <Link
                href={`/trips/${encodeURIComponent(quote.tripId || quote.tripNumber || quote.id)}/itinerary`}
                className="btn-primary text-xs flex items-center gap-1.5"
              >
                <span>Open Confirmed Trip</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </div>

        {/* Feedback Alert */}
        {sendSuccess && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{sendSuccess}</span>
          </div>
        )}

        {/* Recheck after the Curator's choice: two buttons (build pack §6 F7) */}
        {awaitingRecheck && isSuperAdminOrAdmin && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
            <div className="text-[13px] text-rose-900">
              <div className="font-bold">
                Recheck availability{q.chosenOption ? ` · option ${q.chosenOption} chosen` : hasCurator ? " · the Curator confirmed" : " · the client confirmed"}
              </div>
              <div>Check the aircraft with the operator, then send the agreement, or mark it not available and send a replacement.</div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={markNotAvailable} disabled={rechecking !== ""} className="btn-secondary text-xs">
                {rechecking === "not_available" ? "Saving…" : "Not available"}
              </button>
              <button type="button" onClick={markAvailable} disabled={rechecking !== ""} className="btn-primary text-xs">
                {rechecking === "available" ? "Sending…" : "Available · send agreement"}
              </button>
            </div>
          </div>
        )}
        {recheck === "not_available" && !isBooked && !quote.isCancelled && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-[13px] text-amber-900">
            <span>
              <b>Not available</b>
              {q.recheck?.note ? ` · ${q.recheck.note}` : ""}. Send a new version with a replacement aircraft; the Curator has been told.
            </span>
            <button type="button" onClick={handleReviseQuote} className="btn-primary text-xs">
              Revise · replacement
            </button>
          </div>
        )}

        {/* Options on this quote: cards A–D (build pack §8 Quote page) */}
        {options.length > 0 && (isOptions || q.chosenOption) && (
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-[var(--ink)] m-0">
              {isOptions ? "Options" : `Chosen option ${q.chosenOption}`}
              {isOptions && q.chosenOption ? ` · option ${q.chosenOption} chosen` : ""}
            </h3>
            <div className={`grid grid-cols-1 ${isOptions ? "md:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-2"} gap-3`}>
              {options.map((o: any) => (
                <div
                  key={o.letter}
                  className={`bg-[var(--card)] border rounded-xl p-4 space-y-2 ${
                    o.closed ? "opacity-50 border-[var(--line)]" : q.recommendedOption === o.letter ? "border-amber-400" : "border-[var(--line)]"
                  }`}
                >
                  <div className="flex items-baseline justify-between">
                    <span className="text-[14px] font-bold text-[var(--ink)]">Option {o.letter}</span>
                    <span className="text-[12px] text-[var(--muted)]">
                      {o.chosen ? "Chosen" : o.closed ? "Not chosen" : q.recommendedOption === o.letter && isOptions ? "Recommended" : ""}
                    </span>
                  </div>
                  <div className="text-[13px] text-[var(--ink)]">
                    {o.sameAircraft !== false ? o.aircraftName : (o.legs || []).map((l: any) => l.aircraftName).filter(Boolean).join(" / ")}
                  </div>
                  <div className="text-[12px] text-[var(--muted)]">
                    {o.sameAircraft !== false ? o.operatorName : (o.legs || []).map((l: any) => l.operatorName).filter(Boolean).join(" / ")}
                    {o.category ? ` · ${o.category}` : ""}
                  </div>
                  <div className="text-[12px] font-mono space-y-0.5 pt-1 border-t border-[var(--line)]">
                    <div className="flex justify-between"><span className="text-[var(--muted)] font-sans">Buying</span><span>{formatCurrency(Number(o.buying) || 0, o.currency || "EUR")}</span></div>
                    <div className="flex justify-between"><span className="text-[var(--muted)] font-sans">Company margin</span><span>{formatCurrency(Number(o.companyMargin) || 0, o.currency || "EUR")}</span></div>
                    {hasCurator && (
                      <div className="flex justify-between"><span className="text-[var(--muted)] font-sans">Curator mark-up</span><span>{formatCurrency(Number(o.curatorMarkup) || 0, o.currency || "EUR")}</span></div>
                    )}
                    <div className="flex justify-between font-bold"><span className="font-sans">Client total</span><span>{formatCurrency(Number(o.clientTotal) || 0, o.currency || "EUR")}</span></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Boundary Notice: MOD-02 Enforcement Banner */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-slate-400 flex-shrink-0" />
            <span>
              <strong>Quote Phase Boundary:</strong> This flight is in quotation stage. No invoices, flight briefs, operational reminders, or revenue recognition can exist before the Master Charter Agreement is officially executed.
            </span>
          </div>
          <span className="font-mono text-[12px] font-bold text-slate-500 uppercase tracking-wide">STAGE: QUOTED</span>
        </div>

        {/* Tab Navigation (Overview & Revisions) */}
        <div className="flex items-center gap-2 border-b border-[var(--line)]">
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === "overview"
                ? "border-[var(--accent)] text-[var(--accent)] font-bold"
                : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Overview</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("revisions")}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === "revisions"
                ? "border-[var(--accent)] text-[var(--accent)] font-bold"
                : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            <RotateCcw className="w-4 h-4" />
            <span>Revisions</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[12px] font-mono font-bold ${
                activeTab === "revisions" ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-600"
              }`}
            >
              {quoteRevisions.length}
            </span>
          </button>
        </div>

        {/* Tab Content: Revisions */}
        {activeTab === "revisions" && (
          <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold font-display text-[var(--ink)] m-0">Version Control Timeline</h3>
                <p className="text-xs text-[var(--muted)]">All historical quote iterations newest first. Older versions remain frozen and marked cancelled.</p>
              </div>
              <button
                type="button"
                onClick={handleReviseQuote}
                className="btn-secondary text-xs flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Create New Revision</span>
              </button>
            </div>

            <div className="tablewrap">
              <table className="dense-table">
                <thead>
                  <tr>
                    <th>Version</th>
                    <th>Type</th>
                    <th>Route &amp; Aircraft</th>
                    <th>Total Amount</th>
                    <th>State</th>
                    <th>Documents</th>
                  </tr>
                </thead>
                <tbody>
                  {quoteRevisions.map((rev) => {
                    const isLatest = (rev.quoteVersion || 1) === latestQuoteVersion;
                    const revDocId = rev.quoteId || formatDocumentId("Q", quote.tripId || "FE1001", rev.quoteVersion || 1);
                    const revLeg = rev.legs[0];

                    return (
                      <tr key={rev.id}>
                        <td className="font-mono font-bold whitespace-nowrap">
                          {renderFormattedId(revDocId)}
                          {rev.id === quote.id && (
                            <span className="ml-2 text-[12px] font-sans px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">Viewing</span>
                          )}
                        </td>
                        <td>
                          <span className="text-xs font-semibold">Charter Quotation</span>
                        </td>
                        <td>
                          <span className="font-display font-bold text-xs block whitespace-nowrap">
                            {revLeg?.origin?.icao || "—"} ⇄ {revLeg?.destination?.icao || "—"}
                          </span>
                          <span className="font-mono text-[12px] text-[var(--muted)]">
                            {rev.aircraft?.name || "Private Jet"}
                          </span>
                        </td>
                        <td className="font-mono font-bold whitespace-nowrap">
                          {formatCurrency(rev.pricing?.totalFlightPrice || 0, rev.pricing?.currency)}
                        </td>
                        <td>
                          {isLatest ? (
                            <span className="px-2 py-0.5 rounded text-[12px] font-mono font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              ACTIVE
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[12px] font-mono font-bold bg-red-100 text-red-800 border border-red-300">
                              CANCELLED
                            </span>
                          )}
                        </td>
                        <td>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openDocument(rev, "quotation")}
                              className="btn-secondary text-[12px] py-1 px-2.5 flex items-center gap-1 text-[var(--accent)] hover:underline"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>Generate PDF</span>
                            </button>
                            {rev.id !== quote.id && (
                              <Link
                                href={`/quotes/${encodeURIComponent(revDocId)}`}
                                className="text-[12px] font-mono text-[var(--muted)] hover:text-[var(--ink)] underline ml-1"
                              >
                                View Details
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab Content: Overview */}
        {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main 2 Cols: Flight Routing, Aircraft, Services */}
          <div className="lg:col-span-2 space-y-5">
            {/* Itinerary Card */}
            <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
                <h3 className="text-sm font-bold font-display text-[var(--ink)] m-0 flex items-center gap-2">
                  <Plane className="w-4 h-4 text-[var(--accent)]" />
                  <span>Flight Routing & Schedule</span>
                </h3>
                <span className="text-xs font-mono uppercase font-bold text-[var(--muted)]">
                  {quote.tripType.replace("_", " ")}
                </span>
              </div>

              <div className="space-y-3">
                {quote.legs.map((leg, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 bg-[var(--paper)] border border-[var(--line)] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-[var(--ink)] text-[var(--card)] flex items-center justify-center font-bold text-[12px]">
                          {leg.legNumber || idx + 1}
                        </span>
                        <span className="font-bold text-sm text-[var(--ink)] font-display">
                          {leg.origin?.icao || (leg as any).fromIcao || "ORIG"} → {leg.destination?.icao || (leg as any).toIcao || "DEST"}
                        </span>
                        <span className="text-[var(--muted)] font-mono">
                          ({leg.origin?.city || (leg as any).from || "Origin"} to {leg.destination?.city || (leg as any).to || "Destination"})
                        </span>
                      </div>
                      <div className="text-[12px] text-[var(--muted)] flex items-center gap-3 font-mono">
                        <span>Date: <strong>{leg.flightDate || "TBD"}</strong></span>
                        <span>•</span>
                        <span>Depart: <strong>{leg.departureTimeLocal || "11:00"} LT</strong></span>
                        <span>•</span>
                        <span>Arrive: <strong>{leg.arrivalTimeLocal || "12:30"} LT</strong></span>
                        <span>•</span>
                        <span>Est. Block: <strong>{leg.flightTimeFormatted || "01h 30m"}</strong></span>
                      </div>
                    </div>

                    <div className="text-right flex-shrink-0">
                      <span className="font-mono text-xs font-bold text-[var(--ink)] block">
                        {leg.paxCount || 2} Pax
                      </span>
                      {leg.aircraftType && (
                        <span className="text-[12px] font-mono text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                          ✈ {leg.aircraftType}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Aircraft Specifications Card (MOD-08 Photos Support) */}
            <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
                <h3 className="text-sm font-bold font-display text-[var(--ink)] m-0 flex items-center gap-2">
                  <Plane className="w-4 h-4 text-[var(--accent)]" />
                  <span>Sourced Aircraft & Cabin</span>
                </h3>
                <span className="text-xs font-mono font-bold text-[var(--accent)]">
                  {quote.aircraft?.categoryLabel || "Executive Jet"}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2 text-xs">
                  <div>
                    <span className="text-[12px] font-bold text-[var(--muted)] uppercase block">AIRCRAFT MODEL</span>
                    <span className="font-bold text-sm text-[var(--ink)] font-display">{quote.aircraft?.name || "Bombardier Challenger 350"}</span>
                  </div>
                  <div>
                    <span className="text-[12px] font-bold text-[var(--muted)] uppercase block">CABIN CAPACITY</span>
                    <span className="text-[var(--ink)]">{quote.aircraft?.passengers || 8} Executive Seats • Enclosed Lavatory</span>
                  </div>
                  <div>
                    <span className="text-[12px] font-bold text-[var(--muted)] uppercase block">CRUISE SPEED & RANGE</span>
                    <span className="text-[var(--ink)] font-mono">{quote.aircraft?.cruiseSpeed || (quote.aircraft as any)?.speedKts || 450} KTAS • {quote.aircraft?.range || (quote.aircraft as any)?.rangeNm || 3200} NM</span>
                  </div>
                </div>

                {/* Aircraft Photo Previews */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="h-24 bg-slate-100 rounded-lg border border-[var(--line)] overflow-hidden flex items-center justify-center text-[12px] text-[var(--muted)]">
                    {quote.aircraftCustomImages?.exterior || quote.aircraft?.imageExterior ? (
                      <img
                        src={quote.aircraftCustomImages?.exterior || quote.aircraft?.imageExterior}
                        alt="Exterior"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>Exterior Photo</span>
                    )}
                  </div>
                  <div className="h-24 bg-slate-100 rounded-lg border border-[var(--line)] overflow-hidden flex items-center justify-center text-[12px] text-[var(--muted)]">
                    {quote.aircraftCustomImages?.interior || quote.aircraft?.imageInterior ? (
                      <img
                        src={quote.aircraftCustomImages?.interior || quote.aircraft?.imageInterior}
                        alt="Cabin"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>Cabin Photo</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Additional Services & Write-ups Card (NF-07, NF-09, NF-10, NF-11) */}
            <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-bold font-display text-[var(--ink)] m-0">
                Concierge Services & Transfers
              </h3>
              <div className="space-y-2 text-xs">
                {quote.services?.vipCateringDetails && (
                  <div className="p-3 bg-[var(--paper)] rounded-lg border border-[var(--line)]">
                    <span className="font-bold text-[12px] uppercase text-[var(--muted)] block">VIP CATERING</span>
                    <p className="m-0 text-[var(--ink)]">{quote.services.vipCateringDetails}</p>
                  </div>
                )}
                {quote.services?.limousineService && (
                  <div className="p-3 bg-[var(--paper)] rounded-lg border border-[var(--line)]">
                    <span className="font-bold text-[12px] uppercase text-[var(--muted)] block">GROUND TRANSPORTATION</span>
                    <p className="m-0 text-[var(--ink)]">
                      {(quote.groundTransportation as any)?.writeUp || quote.groundTransportation?.additionalRequirements?.specialInstructions || "VIP tarmac meet & greet with executive chauffeur transfer."}
                    </p>
                  </div>
                )}
                {quote.services?.helicopterService && (
                  <div className="p-3 bg-[var(--paper)] rounded-lg border border-[var(--line)]">
                    <span className="font-bold text-[12px] uppercase text-[var(--muted)] block">HELICOPTER TRANSFER</span>
                    <p className="m-0 text-[var(--ink)]">
                      {(quote.helicopterTransfer as any)?.writeUp || (quote.helicopterTransfer as any)?.instructions || "Direct helipad connection via twin-engine VIP helicopter."}
                    </p>
                  </div>
                )}
                {quote.petDetails && (quote.petDetails as any).count > 0 && (
                  <div className="p-3 bg-[var(--paper)] rounded-lg border border-[var(--line)]">
                    <span className="font-bold text-[12px] uppercase text-[var(--muted)] block">PET ACCOMMODATION</span>
                    <p className="m-0 text-[var(--ink)]">
                      {(quote.petDetails as any).count} pet(s) • Breed: {(quote.petDetails as any).breed || "Domestic"} • Weight: {(quote.petDetails as any).weight || "8"} kg • Cabin accommodation
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Rail: Pricing Breakdown & Client Information */}
          <div className="space-y-5">
            {/* Pricing Summary Card (MOD-09 Margins Folded) */}
            <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-4 shadow-sm">
              <h3 className="text-sm font-bold font-display text-[var(--ink)] m-0">
                Quotation Financial Summary
              </h3>

              <div className="space-y-2 text-xs border-b border-[var(--line)] pb-4 font-mono">
                <div className="flex justify-between items-center text-slate-700">
                  <span>Base Charter Flight</span>
                  <span className="font-bold text-slate-900">
                    {formatCurrency(quote.pricing?.flightPrice || quote.pricing?.totalFlightPrice || 0, quote.pricing?.currency)}
                  </span>
                </div>
                {Boolean(quote.pricing?.passengerFees) && (
                  <div className="flex justify-between items-center text-slate-700">
                    <span>Passenger Fees (Itemized)</span>
                    <span className="font-bold text-slate-900">
                      {formatCurrency(quote.pricing.passengerFees, quote.pricing.currency)}
                    </span>
                  </div>
                )}
                {Boolean(quote.pricing?.additionalServicesTotal) && (
                  <div className="flex justify-between items-center text-slate-700">
                    <span>Transfers & Concierge</span>
                    <span className="font-bold text-slate-900">
                      {formatCurrency(quote.pricing?.additionalServicesTotal || 0, quote.pricing?.currency)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center text-slate-500 text-[12px]">
                  <span>VAT Exemption (Art. 44/196)</span>
                  <span>€ 0.00</span>
                </div>
              </div>

              {/* Grand Total */}
              <div className="flex justify-between items-center pt-1 font-mono">
                <span className="text-xs uppercase font-bold text-slate-600">Grand Total (Wire)</span>
                <span className="text-xl font-bold text-slate-900">
                  {formatCurrency(quote.pricing?.totalFlightPrice || 0, quote.pricing?.currency)}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs text-slate-500 font-mono">
                <span>Card (incl. 3.5% fee)</span>
                <span>
                  {formatCurrency((quote.pricing?.totalFlightPrice || 0) * 1.035, quote.pricing?.currency)}
                </span>
              </div>

              {/* Admin Internal Margin Indicator (Admin only) */}
              {isSuperAdminOrAdmin && (
                <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-lg text-xs space-y-1">
                  <span className="font-bold text-[12px] uppercase text-amber-900 block">INTERNAL MARGIN BREAKDOWN (ADMIN ONLY)</span>
                  {(() => {
                    // The builder saves margins as amounts (pricing.companyMargin / agentCommission) and as
                    // percentages of the buying cost (adminMarginValue / commissionPercentage). A margin typed in
                    // euros must never be shown as a percentage.
                    const p: any = quote.pricing || {};
                    const cur = p.currency || "EUR";
                    const cost = Number(p.operatorCost ?? p.flightPrice) || 0;
                    const coAmt = Number(p.companyMargin);
                    const agAmt = Number(p.agentCommission);
                    const coPct =
                      typeof (quote as any).adminMarginValue === "number"
                        ? (quote as any).adminMarginValue
                        : cost > 0 && Number.isFinite(coAmt)
                          ? Math.round((coAmt / cost) * 1000) / 10
                          : null;
                    const agPct =
                      typeof quote.commissionPercentage === "number"
                        ? quote.commissionPercentage
                        : cost + (coAmt || 0) > 0 && Number.isFinite(agAmt)
                          ? Math.round((agAmt / (cost + (coAmt || 0))) * 1000) / 10
                          : null;
                    const line = (amt: number, pct: number | null) =>
                      [Number.isFinite(amt) ? formatCurrency(amt, cur) : "", pct !== null ? `${pct} %` : ""].filter(Boolean).join(" · ") || "—";
                    return (
                      <>
                        <div className="flex justify-between text-amber-800 text-[12px] font-mono">
                          <span>Company Margin:</span>
                          <span>{line(coAmt, coPct)}</span>
                        </div>
                        <div className="flex justify-between text-amber-800 text-[12px] font-mono">
                          <span>Curator Mark-up:</span>
                          <span>{line(agAmt, agPct)}</span>
                        </div>
                      </>
                    );
                  })()}
                  <span className="text-[12px] text-amber-700/80 block italic">Folded into charter total on client documents.</span>
                </div>
              )}
            </div>

            {/* Client & Authorised Owner Card (MOD-05) */}
            <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-bold font-display text-[var(--ink)] m-0">
                Client & Account
              </h3>
              <div className="space-y-3 text-xs">
                <div>
                  <span className="text-[12px] font-bold text-[var(--muted)] uppercase block">ACCOUNT / ENTITY</span>
                  <span className="font-bold text-slate-900 block">{quote.client?.companyName || quote.client?.fullName || "Private Client"}</span>
                  <span className="font-mono text-cyan-600 text-[12px]">{quote.accountNumber || "ACC-DIRECT"}</span>
                </div>
                <div>
                  <span className="text-[12px] font-bold text-[var(--muted)] uppercase block">AUTHORISED OWNER</span>
                  <span className="text-slate-800">{quote.client?.fullName || "Lead Passenger"}</span>
                </div>
                {(quote.client?.isHandledByPa || quote.isHandledByPa) && (quote.client?.paName || quote.paName) && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs">
                    <span className="font-bold block text-[12px] uppercase">REPRESENTATIVE / PA</span>
                    <span className="font-semibold">{quote.client?.paName || quote.paName}</span>
                    <span className="block text-[12px] text-amber-700 font-mono mt-0.5">
                      {[quote.client?.paEmail || quote.paEmail, quote.client?.paPhone || quote.paPhone].filter(Boolean).join(" • ")}
                    </span>
                  </div>
                )}
                <div>
                  <span className="text-[12px] font-bold text-[var(--muted)] uppercase block">SEND DOCUMENTS TO</span>
                  <span className="text-slate-800 font-mono">{quote.client?.email || "Email pending"}</span>
                </div>
                <div>
                  <span className="text-[12px] font-bold text-[var(--muted)] uppercase block">ASSIGNED CURATOR</span>
                  <span className="text-slate-800">{quote.agentName || "Direct Desk"}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
        )}
      </div>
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
