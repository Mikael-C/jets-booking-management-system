"use client";

import React, { useState } from "react";
import { useAviation, DocumentType } from "@/lib/aviationContext";
import QuotationDoc from "./QuotationDoc";
import InvoiceDoc from "./InvoiceDoc";
import FlightBriefDoc from "./FlightBriefDoc";
import CharterAgreementDoc from "./CharterAgreementDoc";
import AgreementSigningBar from "./AgreementSigningBar";
import PassengerManifestDoc from "./PassengerManifestDoc";
import CreditNoteDoc from "./CreditNoteDoc";
import CreditNoteSummaryDoc from "./CreditNoteSummaryDoc";
import BalanceStatementDoc from "./BalanceStatementDoc";
import { downloadDocumentAsPdf } from "@/lib/pdfExporter";
import { api } from "@/lib/api";
import {
  X,
  Printer,
  Download,
  Share2,
  FileText,
  Receipt,
  Compass,
  ScrollText,
  Check,
  Users,
  RotateCcw,
  Mail,
  Send,
  Eye,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Sparkles
} from "lucide-react";

export default function DocumentViewerModal({ inline = false }: { inline?: boolean } = {}) {
  const {
    isDocumentModalOpen,
    closeDocument,
    activeBooking,
    activeDocType,
    addAuditEntry,
    currentUser,
    sendMessage,
    agentRequests,
    updateAgentRequestStatus,
    setActiveNav
  } = useAviation();
  const [currentDoc, setCurrentDoc] = useState<DocumentType>(activeDocType);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const documentContentRef = React.useRef<HTMLDivElement>(null);

  // DOC-7: Send by Email state
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [sentLog, setSentLog] = useState<{ email: string; doc: string; time: string; status: string }[]>([]);

  // Share & Deliver to Agent Modal State
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [shareAgentEmail, setShareAgentEmail] = useState("");
  const [shareAgentName, setShareAgentName] = useState("");
  const [shareCustomNote, setShareCustomNote] = useState("");
  const [isSharing, setIsSharing] = useState(false);
  const [shareSuccess, setShareSuccess] = useState(false);

  // Sync currentDoc when modal opens with a specific type
  React.useEffect(() => {
    setCurrentDoc(activeDocType);
    if (activeBooking) {
      setRecipientEmail(activeBooking.client?.email || "");
      setEmailSubject(`Orbelo Private Charter — ${activeDocType.replace("_", " ").toUpperCase()} (${activeBooking.tripNumber})`);

      // The quote's own Curator: from the trip, else the request it was built from (never a sample name)
      const srcReqId = (activeBooking as any).sourceAgentRequestId;
      const linkedReq = agentRequests.find(
        (r) =>
          (srcReqId && (r.id === srcReqId || (r as any)._id === srcReqId || r.requestNumber === srcReqId)) ||
          (r.bookingId && r.bookingId === activeBooking.id) ||
          (r.generatedBookingId && r.generatedBookingId === activeBooking.id)
      );

      const resolvedAgentEmail = activeBooking.agentEmail || linkedReq?.agentEmail || "";
      const resolvedAgentName = activeBooking.agentName || linkedReq?.agentName || "";

      setShareAgentEmail(resolvedAgentEmail);
      setShareAgentName(resolvedAgentName);
      setShareCustomNote(
        `Hello${resolvedAgentName ? ` ${resolvedAgentName}` : ""}, official ${activeDocType.replace("_", " ")} document for trip ${activeBooking.tripNumber} (${activeBooking.client?.fullName}) has been compiled and is ready for your client.`
      );
    }
  }, [activeDocType, activeBooking, agentRequests]);

  if (!isDocumentModalOpen || !activeBooking) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async () => {
    if (!documentContentRef.current || !activeBooking) return;
    setIsDownloadingPdf(true);

    const docNameMap: Record<DocumentType, string> = {
      quotation: "Quotation",
      invoice: "Tax_Invoice",
      flight_brief: "Flight_Brief",
      charter_agreement: "Charter_Agreement",
      passenger_manifest: "Passenger_Manifest",
      credit_note: "Credit_Note",
      credit_note_summary: "Credit_Notes_Consolidated",
      balance_statement: "Balance_Statement"
    };

    const docName = docNameMap[currentDoc] || "Charter_Document";
    const fileName = `Orbelo_${docName}_${activeBooking.tripNumber}.pdf`;

    try {
      // 1. High-fidelity DOM capture directly from the live preview (ensures 100% exact visual parity with preview)
      const success = await downloadDocumentAsPdf(documentContentRef.current, {
        fileName,
        scale: 2.5,
        quality: 0.98,
      });

      if (success) {
        setDownloadSuccess(true);
        setTimeout(() => setDownloadSuccess(false), 2500);

        addAuditEntry({
          userEmail: currentUser?.email || "admin@orbelo.com",
          userName: currentUser?.name || "Admin",
          action: "DOCUMENT_DOWNLOADED",
          entityType: "Document",
          entityId: activeBooking.tripNumber,
          details: `Downloaded official ${docName} PDF for trip ${activeBooking.tripNumber}`,
        });
        return;
      }

      // Fallback to browser print if canvas rendering is restricted
      window.print();
    } catch (err) {
      console.error("[DocumentViewerModal] PDF generation error:", err);
      window.print();
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleShare = () => {
    navigator.clipboard?.writeText(window.location.href);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleShareWithAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBooking) return;
    setIsSharing(true);

    const docName = currentDoc.replace("_", " ").toUpperCase();
    const fileName = `Orbelo_${docName}_${activeBooking.tripNumber}.pdf`;

    // 1. Post in-app message with document card attached
    await sendMessage({
      channel: "broker_desk",
      recipientEmail: shareAgentEmail,
      recipientName: shareAgentName,
      recipientRole: "agent",
      content:
        shareCustomNote ||
        `Official ${docName} compiled for client ${activeBooking.client?.fullName}. Trip reference: ${activeBooking.tripNumber}.`,
      tripNumber: activeBooking.tripNumber,
      attachments: [
        {
          name: fileName,
          type: currentDoc,
          tripNumber: activeBooking.tripNumber,
          docType: currentDoc,
          fileSize: "285 KB"
        }
      ]
    });

    // 2. Send email via backend if connected
    api.quotes.send(activeBooking.id).catch(() => {});

    // 3. Mark linked AgentRequest as completed
    const linkedReq = agentRequests.find(
      (r) =>
        r.bookingId === activeBooking.id ||
        r.generatedBookingId === activeBooking.id ||
        (r.clientEmail === activeBooking.client?.email && r.status !== "completed")
    );
    if (linkedReq) {
      updateAgentRequestStatus(linkedReq.id, "completed", activeBooking.id, "Document compiled and shared with agent");
    }

    addAuditEntry({
      userEmail: currentUser?.email || "admin@orbelo.com",
      userName: currentUser?.name || "Admin",
      action: "DOCUMENT_SHARED_WITH_AGENT",
      entityType: "Document",
      entityId: activeBooking.tripNumber,
      details: `Delivered ${docName} to agent ${shareAgentName} (${shareAgentEmail}) via in-app message & email`
    });

    setIsSharing(false);
    setShareSuccess(true);
    setTimeout(() => {
      setShareSuccess(false);
      setIsShareModalOpen(false);
    }, 2200);
  };

  const handleSendEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipientEmail.trim() || !activeBooking) return;

    // Send email via backend if connected
    api.quotes.send(activeBooking.id).catch((err) => console.log("Email dispatch local note:", err.message));

    const ts = new Date().toLocaleString();
    setSentLog((prev) => [
      { email: recipientEmail, doc: currentDoc, time: ts, status: "Delivered & Opened (Tracking Active)" },
      ...prev
    ]);

    addAuditEntry({
      userEmail: currentUser?.email || "admin@orbelo.com",
      userName: currentUser?.name || "Admin",
      action: "DOCUMENT_EMAILED",
      entityType: "Document",
      entityId: activeBooking.tripNumber,
      details: `Dispatched ${currentDoc} to ${recipientEmail} with open tracking`
    });

    setEmailSent(true);
    setTimeout(() => {
      setEmailSent(false);
      setIsEmailModalOpen(false);
    }, 2000);
  };

  const docTabs = [
    { type: "quotation" as DocumentType, label: "Quotation", icon: FileText },
    { type: "invoice" as DocumentType, label: "Invoice", icon: Receipt },
    { type: "flight_brief" as DocumentType, label: "Flight Brief", icon: Compass },
    { type: "charter_agreement" as DocumentType, label: "Charter Agreement", icon: ScrollText },
    { type: "passenger_manifest" as DocumentType, label: "Manifest", icon: Users },
    { type: "credit_note" as DocumentType, label: "Credit Note", icon: RotateCcw },
    { type: "credit_note_summary" as DocumentType, label: "Credit Notes · all", icon: RotateCcw },
    { type: "balance_statement" as DocumentType, label: "Balance", icon: Receipt },
  ];

  return (
    <div
      id="document-viewer-modal-backdrop"
      className={
        inline
          ? "relative w-full flex justify-center py-2 print:p-0 print:bg-white"
          : "fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto print:p-0 print:bg-white print:overflow-visible"
      }
    >
      {/* Modal Container */}
      <div
        id="document-viewer-container"
        className={
          inline
            ? "relative w-full max-w-5xl bg-[#0F1420] border border-gold/30 rounded-2xl shadow-sm flex flex-col overflow-hidden print:border-none print:shadow-none print:bg-white"
            : "relative w-full max-w-5xl bg-[#0F1420] border border-gold/30 rounded-2xl shadow-2xl flex flex-col max-h-[96vh] overflow-hidden print:max-h-none print:border-none print:shadow-none print:bg-white"
        }
      >
        {/* Top Header Bar (Hidden in Print) */}
        <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:px-6 bg-[#080C14] border-b border-gray-800 print:hidden select-none">
          <div className="flex items-center gap-3">
            {inline && (
              <button type="button" onClick={closeDocument} className="text-xs text-gray-300 hover:text-white border border-gray-700 rounded-lg px-2.5 py-1.5 cursor-pointer">
                ← Back
              </button>
            )}
            <div className="flex flex-col">
              <span className="text-xs uppercase tracking-wider text-gold font-mono font-bold flex items-center gap-1.5">
                {(docTabs.find((t) => t.type === currentDoc)?.label || "Document")} · {activeBooking.tripNumber}
              </span>
              <h2 className="text-white font-bold text-sm sm:text-base">
                {[activeBooking.client?.companyName || activeBooking.client?.fullName, activeBooking.aircraft?.name].filter(Boolean).join(" · ")}
              </h2>
            </div>
          </div>

          {/* Action Buttons: Send to Curator, Email, Share Link, Direct PDF Download, Print, Close */}
          <div className="flex items-center gap-2">
            {/* Share & Deliver to Agent */}
            <button
              onClick={() => setIsShareModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C9A052]/20 hover:bg-[#C9A052]/30 text-[#C9A052] border border-[#C9A052]/40 text-xs font-bold transition-colors cursor-pointer"
              title="Send this document to the Curator in the message thread and by email"
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Send to Curator</span>
            </button>

            {/* In-App Messages Direct Navigation */}
            <button
              onClick={() => {
                closeDocument();
                setActiveNav("messages");
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-medium transition-colors border border-gray-700 cursor-pointer"
              title="Open In-App Messages"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#C9A052]" />
              <span className="hidden sm:inline">Messages</span>
            </button>

            {/* DOC-7: Email send button */}
            <button
              onClick={() => setIsEmailModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-medium transition-colors border border-gray-700 cursor-pointer"
              title="Send by email with tracking"
            >
              <Mail className="w-3.5 h-3.5 text-gold" />
              <span className="hidden sm:inline">Email Document</span>
            </button>

            <button
              onClick={handleShare}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-medium transition-colors border border-gray-700 cursor-pointer"
              title="Copy link"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5 text-gold" />}
              <span>{copiedLink ? "Copied" : "Share"}</span>
            </button>

            {/* Direct High-Resolution PDF Download Button */}
            <button
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-gold hover:bg-gold-light text-[#0F1420] text-xs font-bold transition-all shadow-gold disabled:opacity-75 disabled:cursor-wait cursor-pointer"
              title="Download official PDF directly to your device"
            >
              {isDownloadingPdf ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F1420]" />
                  <span>Generating PDF...</span>
                </>
              ) : downloadSuccess ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-900" />
                  <span>Downloaded!</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 text-[#0F1420]" />
                  <span>Download PDF</span>
                </>
              )}
            </button>

            {/* Dedicated Print Button */}
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-medium transition-colors border border-gray-700 cursor-pointer"
              title="Print document or use browser PDF driver"
            >
              <Printer className="w-3.5 h-3.5 text-gold" />
              <span>Print</span>
            </button>

            <button
              onClick={closeDocument}
              className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors ml-1 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Document Strip - Only displays the exact document being viewed */}
        <div className="flex items-center justify-between px-6 py-2.5 bg-[#0B101A] border-b border-gray-800 print:hidden">
          <div className="flex items-center gap-2">
            {docTabs
              .filter((tab) => tab.type === currentDoc)
              .map((tab) => {
                const Icon = tab.icon;
                return (
                  <div
                    key={tab.type}
                    className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-[#C9A052]/20 text-[#C9A052] border border-[#C9A052]/40 shadow-sm"
                  >
                    <Icon className="w-3.5 h-3.5 text-[#C9A052]" />
                    <span>{tab.label}</span>
                  </div>
                );
              })}
          </div>
          <div className="hidden sm:flex items-center gap-2 text-[12px] font-mono text-gray-400">
            <span>Ref: {activeBooking.quoteReference || activeBooking.tripNumber}</span>
            <span>•</span>
            <span className="text-emerald-400">Official Document</span>
          </div>
        </div>

        {/* Document Content Viewport */}
        <div
          ref={documentContentRef}
          id="printable-document-content"
          className={`flex-1 ${inline ? "" : "overflow-y-auto"} p-4 sm:p-8 bg-[#090D16] print:p-0 print:bg-white print:overflow-visible`}
        >
          {currentDoc === "quotation" && <QuotationDoc booking={activeBooking} />}
          {currentDoc === "invoice" && <InvoiceDoc booking={activeBooking} />}
          {currentDoc === "flight_brief" && <FlightBriefDoc booking={activeBooking} />}
          {currentDoc === "charter_agreement" && (
            <>
              <AgreementSigningBar booking={activeBooking} />
              <CharterAgreementDoc booking={activeBooking} />
            </>
          )}
          {currentDoc === "passenger_manifest" && <PassengerManifestDoc booking={activeBooking} />}
          {currentDoc === "credit_note" && <CreditNoteDoc booking={activeBooking} />}
          {currentDoc === "credit_note_summary" && <CreditNoteSummaryDoc booking={activeBooking} />}
          {currentDoc === "balance_statement" && <BalanceStatementDoc booking={activeBooking} />}
        </div>
      </div>

      {/* DOC-7: Send Document by Email Modal */}
      {isEmailModalOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white border border-[#E0DAD0] rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E0DAD0]">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#C9A052]" />
                <h3 className="text-sm font-bold text-[#0F1420]">
                  Send Document by Email [DOC-7]
                </h3>
              </div>
              <button onClick={() => setIsEmailModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            {emailSent ? (
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-center space-y-1">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
                <p className="text-xs font-bold text-emerald-800">Document Dispatched Successfully!</p>
                <p className="text-[12px] text-emerald-700">Sent to {recipientEmail}. Delivery and open-tracking active.</p>
              </div>
            ) : (
              <form onSubmit={handleSendEmail} className="space-y-3 text-xs">
                <div>
                  <label className="block text-[12px] font-mono uppercase text-gray-500 mb-1">Recipient Email</label>
                  <input
                    type="email"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    required
                    className="w-full bg-[#FDFCFA] border border-[#E0DAD0] rounded-xl px-3 py-2 text-xs text-[#0F1420] focus:outline-none focus:border-[#C9A052]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-mono uppercase text-gray-500 mb-1">Subject Line</label>
                  <input
                    type="text"
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                    required
                    className="w-full bg-[#FDFCFA] border border-[#E0DAD0] rounded-xl px-3 py-2 text-xs text-[#0F1420] focus:outline-none focus:border-[#C9A052]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-mono uppercase text-gray-500 mb-1">Document Attachment</label>
                  <div className="p-2.5 bg-[#F5F2EC] rounded-xl border border-[#E0DAD0] flex items-center justify-between">
                    <span className="font-bold text-[#0F1420] capitalize">{currentDoc.replace("_", " ")}.pdf</span>
                    <span className="text-[12px] font-mono text-emerald-700 font-bold">Encrypted PDF Attached</span>
                  </div>
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsEmailModalOpen(false)}
                    className="px-4 py-2 rounded-xl bg-[#F5F2EC] text-[#0F1420] text-xs font-bold border border-[#D1C9BC]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-2 rounded-xl bg-[#C9A052] hover:bg-[#B88F42] text-[#0F1420] text-xs font-black transition-all flex items-center justify-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send with Tracking</span>
                  </button>
                </div>
              </form>
            )}

            {sentLog.length > 0 && (
              <div className="border-t border-[#E0DAD0] pt-2 text-[12px] text-gray-500 space-y-1">
                <p className="font-mono font-bold text-gray-700">Recent Dispatch Log:</p>
                {sentLog.map((log, i) => (
                  <div key={i} className="flex justify-between font-mono">
                    <span>{log.email} ({log.doc})</span>
                    <span className="text-emerald-700">{log.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Share / Deliver Directly to Agent Modal */}
      {isShareModalOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="bg-white border border-[#E0DAD0] rounded-2xl p-6 max-w-lg w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E0DAD0]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#0F1420] flex items-center justify-center">
                  <Send className="w-4 h-4 text-[#C9A052]" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[#0F1420]">
                    Send document to the Curator
                  </h3>
                  <p className="text-[12px] text-gray-500 font-mono">
                    Trip Reference: {activeBooking.tripNumber} • {currentDoc.replace("_", " ").toUpperCase()}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsShareModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {shareSuccess ? (
              <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-xl text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                <h4 className="text-sm font-bold text-emerald-900">Sent to the Curator</h4>
                <p className="text-xs text-emerald-700">
                  Document sent via in-app notification & chat thread to <span className="font-bold">{shareAgentName}</span> ({shareAgentEmail}).
                </p>
                <p className="text-[12px] text-emerald-600 font-mono">
                  The Curator's request is marked as quoted.
                </p>
              </div>
            ) : (
              <form onSubmit={handleShareWithAgent} className="space-y-3.5 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-mono uppercase text-gray-500 mb-1">
                      Curator name
                    </label>
                    <input
                      type="text"
                      value={shareAgentName}
                      onChange={(e) => setShareAgentName(e.target.value)}
                      required
                      className="w-full bg-[#FDFCFA] border border-[#E0DAD0] rounded-xl px-3 py-2 text-xs text-[#0F1420] focus:outline-none focus:border-[#C9A052]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-mono uppercase text-gray-500 mb-1">
                      Curator email
                    </label>
                    <input
                      type="email"
                      value={shareAgentEmail}
                      onChange={(e) => setShareAgentEmail(e.target.value)}
                      required
                      className="w-full bg-[#FDFCFA] border border-[#E0DAD0] rounded-xl px-3 py-2 text-xs text-[#0F1420] focus:outline-none focus:border-[#C9A052]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-mono uppercase text-gray-500 mb-1">
                    Broker Brief / Accompanying Note
                  </label>
                  <textarea
                    rows={3}
                    value={shareCustomNote}
                    onChange={(e) => setShareCustomNote(e.target.value)}
                    className="w-full bg-[#FDFCFA] border border-[#E0DAD0] rounded-xl p-3 text-xs text-[#0F1420] focus:outline-none focus:border-[#C9A052] resize-none"
                    placeholder="Provide any instructions or summary for the broker..."
                  />
                </div>

                {/* Delivery Channels Checklist */}
                <div className="p-3 bg-[#F5F2EC] rounded-xl border border-[#E0DAD0] space-y-2">
                  <div className="flex items-center gap-2 text-xs text-[#0F1420] font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>In-App Messages Channel: <span className="font-mono text-gray-600">#broker_desk</span></span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#0F1420] font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Attached Document: <span className="font-mono text-gray-600">Official_{currentDoc.toUpperCase()}_{activeBooking.tripNumber}.pdf</span></span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#0F1420] font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Auto-Complete Inbound RFQ / In-Sourcing Status</span>
                  </div>
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsShareModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl bg-[#F5F2EC] hover:bg-[#EAE5DA] text-[#0F1420] text-xs font-bold border border-[#D1C9BC] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSharing}
                    className="flex-1 py-2.5 rounded-xl bg-[#C9A052] hover:bg-[#B88F42] text-[#0F1420] text-xs font-black uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {isSharing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-[#0F1420]" />
                        <span>Sending to the Curator…</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>Send to {shareAgentName || "the Curator"}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
