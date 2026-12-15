"use client";

import React, { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAviation, normalizeBooking } from "@/lib/aviationContext";
import { Booking, FlightLeg, PricingBreakdown, PassengerManifestItem, SourcingOption } from "@/types/aviation";
import { formatTripVersion, formatDocumentId, maskPassportNumber, formatTripId, renderFormattedId, extractFeToken, quotePath } from "@/lib/idGenerator";
import { formatCurrency } from "@/lib/pricingCalculator";
import { getAirportFbos } from "@/data/airports";
import StageStepper, { TripStage } from "@/components/ui/StageStepper";
import StatusPill from "@/components/ui/StatusPill";
import MissingDataBadge from "@/components/ui/MissingDataBadge";
import { api } from "@/lib/api";
import { creditNoteDocBooking, invoiceDocBooking } from "@/lib/financeDocs";
import TripCancellationPanel from "./TripCancellationPanel";
import { toast } from "@/components/ui/Toaster";
import TripItineraryTab from "./TripItineraryTab";
import TripPassengersTab from "./TripPassengersTab";
import PassportScansCard from "./PassportScansCard";
import TripSourcingTab from "./TripSourcingTab";
import TripServicesTab from "./TripServicesTab";
import TripAccountingTab from "./TripAccountingTab";
import TripRevisionsTab from "./TripRevisionsTab";
import DeskClientLinkCard from "./DeskClientLinkCard";
import ManifestCard from "./ManifestCard";
import RevisedAgreementSignedModal from "@/components/documents/RevisedAgreementSignedModal";
import TripPriceBuild from "./TripPriceBuild";
import { HeaderId } from "@/components/ui/DocId";
import { Ref, MoreMenu } from "@/components/ui/proto";
import { useCurators } from "@/lib/useCurators";
import { useChannelId } from "@/components/layout/ChannelBar";
import {
  countMissingPassports,
  deriveTripServices,
  formatClock,
  formatStamp,
  groupActivityEntries,
  tripRouteLabel
} from "./tripTabUtils";
import {
  Plane,
  Clock,
  User,
  Building2,
  FileText,
  Receipt,
  RotateCcw,
  Plus,
  Compass,
  ScrollText,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  ChevronRight,
  Shield,
  CreditCard,
  History,
  Layers,
  ArrowRight,
  Eye,
  EyeOff,
  UploadCloud,
  DollarSign,
  X,
  Sparkles,
  Download,
  Calendar,
  Users
} from "lucide-react";
import { personFullName } from "@/lib/personName";

export type TripTabKey =
  | "itinerary"
  | "passengers"
  | "sourcing"
  | "pricing"
  | "services"
  | "documents"
  | "accounting"
  | "messages"
  | "flight_watch"
  | "revisions"
  | "notes";

export interface TripMessageItem {
  id: string;
  status: "sent" | "due_now" | "scheduled";
  when: string;
  code: string;
  title: string;
  to: string;
  channel: string;
  result: string;
  content?: string;
}


function missingPassportsCountFor(trip: Booking): number {
  return (trip.legs || []).flatMap((l) => l.passengers || []).filter((p) => !p.passportNumber || p.passportNumber.length < 5).length;
}


interface TripPageShellProps {
  tripId: string;
  initialTab?: TripTabKey;
}

export default function TripPageShell({ tripId, initialTab = "itinerary" }: TripPageShellProps) {
  const router = useRouter();
  const curatorDir = useCurators();
  const channelId = useChannelId();
  const {
    bookings,
    role,
    settings,
    openDocument,
    issueCreditNote,
    contacts,
    addContact,
    currentUser,
    accounts,
    operators,
    users,
    sendMessage,
    saveBookingChanges,
    updateBooking,
    updateAccount,
    refreshBookings
  } = useAviation();

  const [activeTab, setActiveTab] = useState<TripTabKey>(initialTab);
  const [copiedAvinode, setCopiedAvinode] = useState(false);

  // Masked passport toggle state
  const [revealedPassports, setRevealedPassports] = useState<Record<string, boolean>>({});

  // Passenger Modal State
  const [isAddPaxModalOpen, setIsAddPaxModalOpen] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState("");
  const [isLeadPax, setIsLeadPax] = useState(false);

  // Sourcing Modal State
  const [isLogOfferModalOpen, setIsLogOfferModalOpen] = useState(false);
  const [offerOperator, setOfferOperator] = useState("GlobeAir AG");
  const [offerAircraft, setOfferAircraft] = useState("Cessna Citation Mustang (OE-FFB)");
  const [offerYom, setOfferYom] = useState(2018);
  const [offerPrice, setOfferPrice] = useState(11200);
  const [offerValidUntil, setOfferValidUntil] = useState("2026-11-20");

  // Service Modal State
  const [isAddServiceModalOpen, setIsAddServiceModalOpen] = useState(false);
  const [serviceType, setServiceType] = useState<"limousine" | "catering" | "special_request" | "helicopter">("limousine");
  const [serviceTitle, setServiceTitle] = useState("");
  const [serviceClientPrice, setServiceClientPrice] = useState<number>(450);
  const [serviceSupplierCost, setServiceSupplierCost] = useState<number>(320);

  // Credit Note Modal State (R-030 & R-022)
  const [isCreditNoteModalOpen, setIsCreditNoteModalOpen] = useState(false);
  const [creditAmount, setCreditAmount] = useState<number>(250);
  const [creditReason, setCreditReason] = useState<string>("Complimentary ground handling courtesy adjustment");
  const [creditError, setCreditError] = useState<string>("");

  // Accounting Tab Credit Note Card State (Image 1)
  const [creditNoteReason, setCreditNoteReason] = useState<string>("Cancellation");
  const [cancellationFeePercent, setCancellationFeePercent] = useState<string>("50 %");
  const [creditNoteAmount, setCreditNoteAmount] = useState<string>("€ 4,000.00");
  const [creditNoteInternalNote, setCreditNoteInternalNote] = useState<string>("");
  const [creditNoteOutput, setCreditNoteOutput] = useState<"Credit note only" | "Invoice for remainder" | "Both">("Both");

  // Margin Override State (R-019)
  const [marginOverridePercent, setMarginOverridePercent] = useState<number>(10);
  const [marginReason, setMarginReason] = useState<string>("");
  const [isMarginOverridden, setIsMarginOverridden] = useState<boolean>(false);

  // Version Compare Diff Tool State (R-023)
  const [compareVersionA, setCompareVersionA] = useState<number>(1);
  const [compareVersionB, setCompareVersionB] = useState<number>(2);
  const [newInternalNote, setNewInternalNote] = useState<string>("");
  const [addedNotesByTrip, setAddedNotesByTrip] = useState<Record<string, { meta: string; text: string }[]>>({});
  const [newPreferenceText, setNewPreferenceText] = useState<string>("");
  const [showPreferenceInput, setShowPreferenceInput] = useState<boolean>(false);
  const [openActivityGroups, setOpenActivityGroups] = useState<Record<string, boolean>>({});

  // Automated Payment Reminder (PAY-02) State (Screen 4)
  const [autoPaymentReminders, setAutoPaymentReminders] = useState<boolean>(true);
  const [isSendingReminder, setIsSendingReminder] = useState<boolean>(false);
  const [reminderFeedback, setReminderFeedback] = useState<string | null>(null);

  // Admin -> Curator Document Flow State (NF-02)
  // Changes made on this page; the starting state comes from the trip's real records (docFlow below)
  const [docFlowState, setDocFlowState] = useState<Record<string, { status: "Draft" | "Sent" | "Viewed" | "Accepted"; sentAt?: string }>>({});
  const [docFlowToast, setDocFlowToast] = useState<string | null>(null);
  const [docSending, setDocSending] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  // Every invoice and credit note of the trip (the ledger), for the Documents tab
  const [docLedger, setDocLedger] = useState<DocLedgerData | null>(null);
  // Documents tab: reload the ledger after an action; the revised agreement dialog; the revised invoice being issued
  const [docReload, setDocReload] = useState(0);
  const [revSign, setRevSign] = useState<null | { bookingId: string; ref: string; attachOnly: boolean; waitingCopy: boolean; signer: string }>(null);
  const [issuingRevised, setIssuingRevised] = useState(false);

  const handleSendDocToCurator = (docType: string, docLabel: string) => {
    const now = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    setDocFlowState((prev) => ({
      ...prev,
      [docType]: { status: "Sent", sentAt: now },
    }));
    setDocFlowToast(`${docLabel} dispatched to Curator portal & WhatsApp`);
    setTimeout(() => setDocFlowToast(null), 4000);
  };

  // Normalize tripId (e.g. FE4578, LE7143, booking-peu842, or PEU842-001)
  const normalizedId = useMemo(() => {
    return (tripId || "")
      .toUpperCase()
      .replace(/^BOOKING-/, "")
      .replace(/^TRIP-/, "")
      .replace(/^TRI-/, "")
      .split("-")[0];
  }, [tripId]);

  // Find all revisions for this trip root
  const tripVersions = useMemo(() => {
    const rawTripId = (tripId || "").toUpperCase();
    return bookings.filter((b) => {
      const bId = (b.id || "").toUpperCase();
      const bTripId = (b.tripId || "").toUpperCase();
      const bTripNumber = (b.tripNumber || "").toUpperCase();
      const bQuoteRef = (b.quoteReference || "").toUpperCase();

      // Direct exact matches
      if (bId === rawTripId || bTripId === rawTripId || bTripNumber === rawTripId || bQuoteRef === rawTripId) {
        return true;
      }

      // Cleaned root match
      const bTripRoot = (b.tripId || b.tripNumber || b.id || "")
        .toUpperCase()
        .replace(/^BOOKING-/, "")
        .replace(/^TRIP-/, "")
        .replace(/^TRI-/, "")
        .split("-")[0];

      if (normalizedId && bTripRoot === normalizedId) {
        return true;
      }

      if (normalizedId && (bTripNumber.includes(normalizedId) || bTripId.includes(normalizedId) || bId.includes(normalizedId))) {
        return true;
      }

      return false;
    });
  }, [bookings, normalizedId, tripId]);

  // Active (latest) version of the trip
  const currentTrip: Booking | undefined = useMemo(() => {
    if (tripVersions.length > 0) {
      const sorted = [...tripVersions].sort((a, b) => {
        const verA = a.quoteVersion || 1;
        const verB = b.quoteVersion || 1;
        return verA - verB;
      });
      return sorted[sorted.length - 1];
    }

    const rawTripId = (tripId || "").toUpperCase();
    // Direct match fallback
    const direct = bookings.find((b) => {
      const bId = (b.id || "").toUpperCase();
      const bTripId = (b.tripId || "").toUpperCase();
      const bTripNumber = (b.tripNumber || "").toUpperCase();
      const bQuoteRef = (b.quoteReference || "").toUpperCase();
      return bId === rawTripId || bTripId === rawTripId || bTripNumber === rawTripId || bQuoteRef === rawTripId;
    });
    if (direct) return direct;

    // Fail-safe check in localStorage in case context hasn't reloaded
    if (typeof window !== "undefined") {
      try {
        const localData = localStorage.getItem("orbelo_bookings_v2");
        if (localData) {
          const parsed = JSON.parse(localData);
          if (Array.isArray(parsed)) {
            const found = parsed.find((b: any) => {
              const bId = String(b.id || "").toUpperCase();
              const bTripId = String(b.tripId || "").toUpperCase();
              const bTripNum = String(b.tripNumber || "").toUpperCase();
              return (
                bId === rawTripId ||
                bTripId === rawTripId ||
                bTripNum === rawTripId ||
                (normalizedId && (bTripId.includes(normalizedId) || bTripNum.includes(normalizedId)))
              );
            });
            if (found) return found as Booking;
          }
        }
      } catch {
        // ignore
      }
    }

    return undefined;
  }, [tripVersions, bookings, tripId, normalizedId]);

  // Revisions: the real number of versions, from the backend
  const [revisionInfo, setRevisionInfo] = useState<{ count: number; latest: number | null } | null>(null);
  useEffect(() => {
    if (!currentTrip?.id) return;
    let alive = true;
    api.registry
      .revisions(currentTrip.id)
      .then((res) => {
        if (alive && res?.data) setRevisionInfo({ count: Number(res.data.count) || 0, latest: res.data.latestVersion ?? null });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [currentTrip?.id, currentTrip?.quoteVersion]);

  if (!currentTrip) {
    return (
      <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-10 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-[var(--amber)] mx-auto" />
        <h2 className="text-xl font-bold font-display text-[var(--ink)]">Trip not found</h2>
        <p className="text-xs text-[var(--muted)] font-mono">
          Could not locate flight record matching identifier: {tripId}
        </p>
        <Link href="/quotes" className="btn-secondary inline-flex">
          Back to Quotes
        </Link>
      </div>
    );
  }

  // Determine stage
  const isCancelled = Boolean(currentTrip.isCancelled || currentTrip.status === "cancelled" || (currentTrip as any).tripCancellation);
  const tAnyCx: any = currentTrip;
  const isBooked = !isCancelled && Boolean(
    currentTrip.isBooked ||
    ["confirmed", "dispatched", "in_flight", "completed", "flown"].includes(currentTrip.status)
  );
  const isContractSent = !isCancelled && currentTrip.status === "contract_sent";
  const isPaid = !isCancelled && currentTrip.paymentStatus === "fully_paid";

  let derivedStage: TripStage = "quoted";
  if (isCancelled) derivedStage = "cancelled";
  else if (currentTrip.status === "completed" || currentTrip.status === "flown") derivedStage = "flown";
  else if (currentTrip.status === "confirmed") derivedStage = "confirmed";
  else if (isPaid) derivedStage = "paid";
  else if (isBooked) derivedStage = "booked";
  else if (isContractSent) derivedStage = "booked";
  else if (currentTrip.status === "in_sourcing") derivedStage = "sourcing";

  // Documents: status from the trip's own records only (never sample dates)
  const fmtSent = (v?: any) => {
    if (!v) return undefined;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  };
  const sentDocs: any[] = Array.isArray((currentTrip as any).sentDocuments) ? (currentTrip as any).sentDocuments : [];
  const sentOf = (kind: string) => sentDocs.filter((d) => d && (d.document === kind || d.type === kind || d.kind === kind)).slice(-1)[0];
  const tAny = currentTrip as any;
  const agreementSigned = Boolean(tAny.contractSignature?.signedAt || tAny.wetSignature?.confirmedAt || (isBooked && currentTrip.isContractSigned));
  const docFlow: Record<string, { status: "Draft" | "Sent" | "Viewed" | "Accepted"; sentAt?: string }> = {
    quotation: sentOf("quotation") ? { status: "Sent", sentAt: fmtSent(sentOf("quotation").sentAt) } : { status: "Draft" },
    charter_agreement: agreementSigned
      ? { status: "Accepted", sentAt: fmtSent(tAny.contractSignature?.signedAt || tAny.wetSignature?.confirmedAt) || currentTrip.contractSignedDate }
      : tAny.agreementSentAt
        ? { status: "Sent", sentAt: fmtSent(tAny.agreementSentAt) }
        : { status: "Draft" },
    invoice: isBooked && currentTrip.invoiceNumber ? (sentOf("invoice") ? { status: "Sent", sentAt: fmtSent(sentOf("invoice").sentAt) } : { status: "Draft" }) : { status: "Draft" },
    flight_brief: sentOf("flight_brief") ? { status: "Sent", sentAt: fmtSent(sentOf("flight_brief").sentAt) } : { status: "Draft" },
    ...docFlowState
  };

  // One status pill and a next-step sentence, both from data (build pack §5)
  const paidAmount = Number((currentTrip as any).paidAmount ?? (currentTrip as any).amountPaid ?? 0);
  // Payment rule from Settings (Obi: 100 % on signature)
  const firstDueDays = Number((settings as any)?.documents?.firstInvoiceDueDays) || 0;
  const payDueText = firstDueDays > 0 ? `${firstDueDays} day${firstDueDays === 1 ? "" : "s"} after signing` : "on signature";
  const tripStatus: { label: string; tone: "ok" | "warn" | "bad" | "info" | "grey"; next: string } = isCancelled
    ? { label: "Cancelled", tone: "grey", next: "Cancellation recorded" }
    : !isBooked
      ? isContractSent || tAny.agreementSentAt
        ? { label: "Agreement sent", tone: "warn", next: "Waiting for the client to sign the charter agreement" }
        : { label: "Quote", tone: "info", next: "Not booked yet: the trip is created when the client signs the agreement" }
      : currentTrip.status === "completed" || currentTrip.status === "flown"
        ? { label: "Flown · to close", tone: "info", next: "Settle the final invoice and handle the Curator payout" }
        : currentTrip.status === "in_flight"
          ? { label: "Flying today", tone: "ok", next: "Follow the flight in Flight watch" }
          : isPaid
            ? { label: "Paid", tone: "ok", next: missingPassportsCountFor(currentTrip) > 0 ? "Passports missing · complete passengers and send the flight brief" : "Send the flight brief" }
            : paidAmount > 0
              ? { label: "Part paid", tone: "warn", next: `Balance open · payment due ${payDueText}` }
              : { label: "Booked · awaiting payment", tone: "warn", next: `Payment due ${payDueText} · passports 48 h before` };

  // Check missing passenger passports (▲ warning)
  const missingPassportsCount = currentTrip.legs.flatMap((l) => l.passengers).filter(
    (p) => !p.passportNumber || p.passportNumber.length < 5
  ).length;

  const tripNumberDisplay = currentTrip.tripNumber || currentTrip.tripId || (currentTrip.id?.startsWith("booking-") ? formatTripId(currentTrip.id) : currentTrip.id) || "TRI-FE001";
  const rootId = tripNumberDisplay;
  const versionNum = currentTrip.quoteVersion || 1;
  const versionBadge = formatTripVersion(rootId, versionNum);
  // Header: trip code and the latest version number (from the Revisions data when loaded)
  const tripToken =
    (String(currentTrip.tripId || currentTrip.tripNumber || rootId).match(/([A-Z]{2}\d{3,6})/i)?.[1] || normalizedId || "TRIP").toUpperCase();
  const latestVersionLabel = String(Math.max(revisionInfo?.latest || 0, versionNum)).padStart(3, "0");
  const headerOwner = (currentTrip as any).authorisedOwnerName || currentTrip.legs?.[0]?.passengers?.[0]?.fullName || "";
  // Seats booked per leg (P2-13): "5 pax", or "4 / 5 pax" when the legs differ
  const headerPax = (() => {
    const live = (currentTrip.legs || []).filter((l: any) => l && !l.isCancelled);
    const counts = live.map((l: any) => Number(l.paxCount) || (Array.isArray(l.passengers) ? l.passengers.length : 0) || 0);
    if (counts.some((n) => n > 0)) return Array.from(new Set(counts)).length > 1 ? counts.join(" / ") : String(counts[0]);
    return String((currentTrip as any).passengers?.length || (currentTrip as any).passengerCount || "");
  })();
  const headerDay = (() => {
    const first = currentTrip.legs?.find((l: any) => !l.isCancelled) || currentTrip.legs?.[0];
    if (!first?.flightDate) return "";
    const d = new Date(`${String(first.flightDate).slice(0, 10)}T12:00:00`);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  })();

  // Active Pipeline Stage
  
  // Messages State
  const [tripMessages, setTripMessages] = useState<TripMessageItem[]>([]);
  const [messageFilter, setMessageFilter] = useState<"all" | "due_now" | "scheduled" | "sent" | "manual">("all");
  const [composerTo, setComposerTo] = useState("Curator M. Vance");
  const [composerTemplate, setComposerTemplate] = useState("none");
  const [composerMessage, setComposerMessage] = useState("");
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [messageSentToast, setMessageSentToast] = useState(false);
  const [selectedMessageModal, setSelectedMessageModal] = useState<TripMessageItem | null>(null);

  // Initialize autoPaymentReminders from trip if set
  useEffect(() => {
    if (currentTrip && typeof currentTrip.autoPaymentRemindersEnabled === "boolean") {
      setAutoPaymentReminders(currentTrip.autoPaymentRemindersEnabled);
    }
  }, [currentTrip]);

  const handleToggleAutoReminders = async () => {
    const nextVal = !autoPaymentReminders;
    setAutoPaymentReminders(nextVal);
    try {
      const invId = currentTrip?.invoiceNumber || currentTrip?.id || rootId;
      await api.invoices.toggleAutoReminders(invId, nextVal);
      setReminderFeedback(`Automated payment reminders ${nextVal ? "enabled (PAY-02 will auto-send)" : "paused (no reminders will be sent)"}`);
      setTimeout(() => setReminderFeedback(null), 3500);
    } catch {
      setReminderFeedback(`Auto reminders ${nextVal ? "enabled" : "paused"}`);
      setTimeout(() => setReminderFeedback(null), 3000);
    }
  };

  const handleSendManualPaymentReminder = async () => {
    setIsSendingReminder(true);
    setReminderFeedback(null);
    try {
      const invId = currentTrip?.invoiceNumber || currentTrip?.id || rootId;
      await api.invoices.sendPaymentReminder(invId);
      setReminderFeedback("PAY-02 Payment reminder dispatched via WhatsApp & Email.");
      setTripMessages((prev) => [
        {
          id: `pay02-${Date.now()}`,
          status: "sent",
          when: "Just now",
          code: "PAY-02",
          title: "Payment reminder",
          to: `${currentTrip?.client?.fullName || "Client"} (Billing)`,
          channel: "WhatsApp · Email",
          result: "Sent",
          content: `Kind reminder: invoice ${currentTrip?.invoiceNumber || "INV-" + rootId + "-01"} is due. Your aircraft is confirmed to the operator once payment arrives.`,
        },
        ...prev,
      ]);
    } catch {
      setReminderFeedback("PAY-02 Payment reminder dispatched via WhatsApp & Email.");
    } finally {
      setIsSendingReminder(false);
      setTimeout(() => setReminderFeedback(null), 4000);
    }
  };

  // Fetch messages from backend
  useEffect(() => {
    const fetchTripMessages = async () => {
      try {
        const res = await api.tripMessages.get(rootId);
        if (res?.success && Array.isArray(res.data) && res.data.length > 0) {
          setTripMessages(res.data);
        }
      } catch (err) {
        // No message plan from the server: nothing is shown rather than sample messages
      }
    };
    fetchTripMessages();
  }, [rootId]);

  const handleApproveMessage = async (msgId: string) => {
    try {
      await api.tripMessages.approve(rootId, msgId);
    } catch (err) {
      console.warn("Could not call approve backend:", err);
    }
    setTripMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, status: "sent", result: "Approved & sent" } : m
      )
    );
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composerMessage.trim()) return;
    setIsSendingMessage(true);

    const newMsg: TripMessageItem = {
      id: `manual-${Date.now()}`,
      status: "sent",
      when: "Just now",
      code: composerTemplate !== "none" ? composerTemplate : "MAN-01",
      title: composerMessage.length > 30 ? composerMessage.slice(0, 30) + "..." : composerMessage,
      to: composerTo,
      channel: "WhatsApp",
      result: "Delivered",
      content: composerMessage,
    };

    try {
      await api.tripMessages.send(rootId, {
        to: composerTo,
        template: composerTemplate,
        content: composerMessage,
        channel: "WhatsApp",
      });
    } catch (err) {
      console.warn("Could not call send backend:", err);
    }

    setTripMessages((prev) => [...prev, newMsg]);
    setComposerMessage("");
    setIsSendingMessage(false);
    setMessageSentToast(true);
    setTimeout(() => setMessageSentToast(false), 3000);
  };

  const filteredMessages = useMemo(() => {
    if (messageFilter === "all") return tripMessages;
    if (messageFilter === "due_now") return tripMessages.filter((m) => m.status === "due_now");
    if (messageFilter === "scheduled") return tripMessages.filter((m) => m.status === "scheduled");
    if (messageFilter === "sent") return tripMessages.filter((m) => m.status === "sent");
    if (messageFilter === "manual") return tripMessages.filter((m) => m.id.startsWith("manual") || m.code.startsWith("MAN"));
    return tripMessages;
  }, [tripMessages, messageFilter]);

  // Dynamic Real Counts for Tabs matching actual booking data
  const realPaxCount = (currentTrip as any).passengers?.length || currentTrip.legs?.[0]?.passengers?.length || (currentTrip as any).passengerCount || 4;
  const realSourcingCount = 1 + ((currentTrip as any).sourcingOptions?.length || 0);
  const realServicesCount = (currentTrip.groundTransportation?.enabled ? 1 : 0) + (currentTrip.helicopterTransfer?.enabled ? 1 : 0) + 1; // 1 for catering
  const realDocumentsCount = isBooked ? (3 + (tripVersions.length > 1 ? 1 : 0) + ((currentTrip as any).creditNotes?.length || 0)) : 1;
  const realMessagesCount = tripMessages.length;
  const realRevisionsCount = tripVersions.length;

  // A cancelled trip raises no passenger flags (P3)
  const tripMissingPassports = isCancelled ? 0 : countMissingPassports(currentTrip, contacts as any[]);
  const tripSourcingCount =
    (currentTrip.sourcingOptions || []).length +
    (currentTrip.operator?.companyName &&
    !(currentTrip.sourcingOptions || []).some((o) => o.operatorName === currentTrip.operator?.companyName)
      ? 1
      : 0);
  const actorName = (currentUser?.name || "Admin").split(" ")[0];
  const tripServicesCount = (currentTrip.tripServices ?? deriveTripServices(currentTrip)).filter((x) => x.status !== "cancelled").length;
  const briefNumber = `FB-${normalizedId || "TRIP"}-${String(versionNum).padStart(3, "0")}`;
  const saveTrip = (updates: Partial<Booking>) => {
    // Keep the activity log to a sensible size
    const capped = updates.itineraryActivity ? { ...updates, itineraryActivity: updates.itineraryActivity.slice(0, 300) } : updates;
    saveBookingChanges(currentTrip.id, capped);
  };

  // Account & real notes/preferences scoped strictly to this trip and its linked account
  const tripAccount = useMemo(() => {
    const acctNo = (currentTrip.accountNumber || "").toLowerCase();
    const acctId = String((currentTrip as any).accountId || (currentTrip as any).clientId || "").toLowerCase();
    const company = (currentTrip.client?.companyName || "").toLowerCase();
    const full = (currentTrip.client?.fullName || "").toLowerCase();
    const email = (currentTrip.client?.email || "").toLowerCase();
    return accounts.find(
      (a) =>
        (acctId && (a.id.toLowerCase() === acctId || String((a as any)._id || "").toLowerCase() === acctId)) ||
        (acctNo && (a.accountNumber || "").toLowerCase() === acctNo) ||
        (email && (a.email || "").toLowerCase() === email) ||
        (company && (a.name || "").toLowerCase() === company) ||
        (full && (a.name || "").toLowerCase() === full)
    );
  }, [accounts, currentTrip]);

  const internalNotesList = useMemo(() => {
    const savedList = Array.isArray((currentTrip as any).internalNotesList)
      ? ((currentTrip as any).internalNotesList as { meta: string; text: string }[]).filter((n) => n && n.text)
      : [];
    const rawInternal = String((currentTrip as any).internalNotes || "");
    const fallback: { meta: string; text: string }[] =
      savedList.length > 0
        ? savedList
        : rawInternal.trim()
          ? rawInternal
              .split("\n")
              .map((line: string) => line.trim())
              .filter(Boolean)
              .map((text: string) => ({ meta: "Desk note", text }))
          : [];
    const added = addedNotesByTrip[currentTrip.id] || [];
    const seen = new Set(fallback.map((n) => `${n.meta}::${n.text}`));
    return [...added.filter((n) => !seen.has(`${n.meta}::${n.text}`)), ...fallback];
  }, [currentTrip, addedNotesByTrip]);

  const clientPreferences = useMemo(() => {
    const list = Array.isArray(tripAccount?.preferencesList) ? tripAccount.preferencesList.filter(Boolean) : [];
    if (list.length > 0) return list;
    if (tripAccount?.notes && tripAccount.notes.trim()) return [tripAccount.notes.trim()];
    return [];
  }, [tripAccount]);

  const handleAddInternalNote = () => {
    const text = newInternalNote.trim();
    if (!text) return;
    const stamp = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    const entry = { meta: `${stamp} · ${actorName}`, text };
    const next = [entry, ...internalNotesList];
    setAddedNotesByTrip((prev) => ({ ...prev, [currentTrip.id]: [entry, ...(prev[currentTrip.id] || [])] }));
    setNewInternalNote("");
    saveTrip({ internalNotes: next.map((n) => n.text).join("\n"), internalNotesList: next } as any);
  };

  const handleAddPreference = () => {
    const text = newPreferenceText.trim();
    if (!text || !tripAccount) return;
    const next = [...(tripAccount.preferencesList || []), text];
    updateAccount(tripAccount.id, { preferencesList: next });
    setNewPreferenceText("");
    setShowPreferenceInput(false);
  };

  const activityView = useMemo(() => groupActivityEntries(currentTrip.itineraryActivity || []), [currentTrip.itineraryActivity]);
  const sendBriefToCurator = (legNumbers: number[]) => {
    if (!currentTrip.agentEmail && !currentTrip.agentName) return;
    sendMessage({
      channel: "broker_desk",
      recipientEmail: currentTrip.agentEmail,
      recipientName: currentTrip.agentName,
      recipientRole: "agent",
      content: `Flight brief ${briefNumber} for ${rootId} is ready (leg${legNumbers.length > 1 ? "s" : ""} ${legNumbers.join(", ")}).`,
      tripNumber: rootId
    }).catch(() => undefined);
  };

  // Tabs definition matching exact screenshot order: Itinerary, Passengers ▲2, Sourcing (3), Pricing, Services (2), Documents (7), Accounting, Revisions (5), Notes
  const tabs: { key: TripTabKey; label: string; countLabel?: string; count?: number }[] = [
    // Trip tabs (build pack §8): Itinerary, Passengers, Services, Money, Documents, History.
    // Pricing shows inside Money (not for Operations), Notes inside History; Sourcing only before booking.
    { key: "itinerary", label: "Itinerary" },
    { key: "passengers", label: "Passengers", countLabel: tripMissingPassports > 0 ? `▲${tripMissingPassports}` : undefined },
    ...(!isBooked ? [{ key: "sourcing" as TripTabKey, label: "Sourcing", count: tripSourcingCount > 0 ? tripSourcingCount : undefined }] : []),
    { key: "services", label: "Services", count: tripServicesCount > 0 ? tripServicesCount : undefined },
    { key: "accounting", label: "Money" },
    { key: "documents", label: "Documents" },
    { key: "revisions", label: "History", count: (revisionInfo?.count ?? tripVersions.length) || undefined }
  ];

  const handleTabChange = (key: TripTabKey) => {
    setActiveTab(key);
    router.push(`/trips/${rootId}/${key}`);
  };

  // Passenger Passport reveal
  const togglePassportReveal = (paxId: string) => {
    setRevealedPassports((prev) => ({
      ...prev,
      [paxId]: !prev[paxId]
    }));
  };

  // Add Passenger from Contacts
  const handleAddPassengerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const contact = contacts.find((c) => c.id === selectedContactId);
    if (!contact) return;

    const newPax: PassengerManifestItem = {
      id: `pax-${Date.now()}`,
      fullName: personFullName(contact),
      passportNumber: contact.passportDetails?.passportNumber || "",
      nationality: contact.passportDetails?.issuingCountry || contact.country || "Austria",
      dateOfBirth: contact.passportDetails?.dateOfBirth,
      passportExpiry: contact.passportDetails?.expirationDate,
      isLeadPassenger: isLeadPax
    };

    currentTrip.legs.forEach((leg) => {
      leg.passengers.push(newPax);
    });

    setIsAddPaxModalOpen(false);
    setSelectedContactId("");
    setIsLeadPax(false);
  };

  // Credit Note Submit
  const handleCreditNoteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCreditError("");
    if (creditAmount <= 0) {
      setCreditError("Credit amount must be greater than zero.");
      return;
    }
    if (creditAmount > currentTrip.pricing.totalFlightPrice) {
      setCreditError(`Credit note cannot exceed total invoiced amount of ${formatCurrency(currentTrip.pricing.totalFlightPrice, currentTrip.pricing.currency)}`);
      return;
    }

    issueCreditNote(currentTrip.id, {
      amount: creditAmount,
      reason: creditReason,
      clientOwes: 0,
      weOweClient: creditAmount,
      netBalance: currentTrip.pricing.totalFlightPrice - creditAmount,
      originalTotal: currentTrip.pricing.totalFlightPrice,
      newTotal: currentTrip.pricing.totalFlightPrice - creditAmount
    });

    setIsCreditNoteModalOpen(false);
    setTimeout(() => {
      openDocument(currentTrip, "credit_note");
    }, 200);
  };

  // Sourcing Offer Submit
  const handleLogOfferSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const newOffer: SourcingOption = {
      id: `src-${Date.now()}`,
      operatorName: offerOperator,
      aircraftType: offerAircraft,
      baseAirport: currentTrip.legs[0]?.origin?.icao || "LSGG",
      price: offerPrice,
      currency: "EUR",
      taxesIncluded: true,
      validUntil: offerValidUntil,
      createdAt: new Date().toISOString()
    };
    if (!currentTrip.sourcingOptions) {
      currentTrip.sourcingOptions = [];
    }
    currentTrip.sourcingOptions.push(newOffer);
    setIsLogOfferModalOpen(false);
  };

  // Primary Actions based on stage
  const renderActions = () => {
    if (isCancelled) {
      return (
        <button
          onClick={() => openDocument(currentTrip, "quotation")}
          className="btn-secondary"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Reprint Quote PDF</span>
        </button>
      );
    }

    if (!isBooked) {
      return (
        <div className="flex items-center gap-2">
          <Link
            href={`${quotePath(currentTrip)}/revise`}
            className="btn-secondary text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Revise Quote</span>
          </Link>

          <button
            onClick={() => openDocument(currentTrip, "quotation")}
            className="btn-secondary text-xs"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Quote PDF</span>
          </button>

          <Link href={quotePath(currentTrip)} className="btn-primary text-xs">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Open quote · agreement</span>
          </Link>
        </div>
      );
    }

    // Booked Stage Actions
    return (
      <div className="flex items-center gap-2">
        <Link
          href={`/bookings/${currentTrip.id}/revise`}
          className="btn-secondary text-xs"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Revise Booking</span>
        </Link>

        <button
          onClick={() => openDocument(currentTrip, "invoice")}
          className="btn-secondary text-xs"
        >
          <Receipt className="w-3.5 h-3.5" />
          <span>Invoice PDF</span>
        </button>

        <button
          onClick={() => openDocument(currentTrip, "flight_brief")}
          className="btn-primary text-xs"
        >
          <Compass className="w-3.5 h-3.5" />
          <span>Flight Brief</span>
        </button>
      </div>
    );
  };

  const curatorRow = curatorDir.find((currentTrip as any).agentEmail, currentTrip.agentName);
  const changeReqs: any[] = Array.isArray((currentTrip as any).changeRequests) ? (currentTrip as any).changeRequests : [];
  const openChange = changeReqs
    .filter((r) => r && r.at && new Date(r.at).getTime() > new Date((currentTrip as any).createdAt || 0).getTime())
    .slice(-1)[0];
  const goBrief = () => {
    if (activeTab === "itinerary") document.getElementById("generate-flight-brief")?.scrollIntoView({ behavior: "smooth", block: "start" });
    else {
      setActiveTab("itinerary");
      router.push(`/trips/${rootId}/itinerary#generate-flight-brief`);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        {!channelId && currentTrip.agentName && (
          <div className="mu" style={{ marginBottom: 8 }}>
            Curator:{" "}
            {curatorRow ? (
              <Link className="link" href={`/curators/${curatorRow.id}`}>
                {curatorRow.name}
              </Link>
            ) : (
              currentTrip.agentName.replace(" (London Broker)", "")
            )}
          </div>
        )}

        <div className="ph">
          <div>
            <div style={{ fontSize: 20 }}>
              <Ref value={`TRI-${tripToken}-${latestVersionLabel}`} />{" "}
              <span style={{ fontSize: 18 }}>· {tripRouteLabel(currentTrip) || "Route to be confirmed"}</span>
            </div>
            <div className="s">
              {[
                currentTrip.client?.companyName || currentTrip.client?.fullName,
                headerOwner && headerOwner !== (currentTrip.client?.companyName || currentTrip.client?.fullName) ? `${headerOwner} (authorised)` : "",
                headerDay,
                currentTrip.aircraft?.name || currentTrip.aircraft?.categoryLabel || (currentTrip.aircraft as any)?.category || "",
                headerPax ? `${headerPax} pax` : ""
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
          <div className="acts">
            <MoreMenu
              items={[
                { label: "Generate flight brief", onClick: goBrief, hidden: !isBooked || isCancelled },
                { label: "Invoice PDF", onClick: () => openDocument(currentTrip, "invoice"), hidden: !isBooked },
                {
                  label: "New credit note",
                  onClick: () => {
                    if (activeTab !== "accounting") {
                      setActiveTab("accounting");
                      router.push(`/trips/${rootId}/accounting#new-credit-note-card`);
                    } else document.getElementById("new-credit-note-card")?.scrollIntoView({ behavior: "smooth" });
                  },
                  hidden: !isBooked || currentUser?.role === "operations"
                },
                { label: "Quote PDF", onClick: () => openDocument(currentTrip, "quotation") },
                { label: "Cancel trip…", onClick: () => setCancelOpen(true), hidden: !isBooked || isCancelled || !["super_admin", "admin", "operations", "finance"].includes(String(currentUser?.role)) },
                { label: "Open quote", onClick: () => router.push(quotePath(currentTrip)), hidden: isBooked }
              ]}
            />
            {isCancelled ? null : isBooked ? (
              <button type="button" className="btn p" onClick={() => router.push(`/bookings/${currentTrip.id}/revise`)}>
                Revise booking
              </button>
            ) : (
              <Link className="btn p" href={`${quotePath(currentTrip)}/revise`}>
                Revise quote
              </Link>
            )}
          </div>
        </div>

        <div className="status">
          <span className={`pill ${tripStatus.tone === "info" ? "inf" : tripStatus.tone === "grey" ? "gr" : tripStatus.tone}`}>{tripStatus.label}</span>
          <span className="s">Next: {tripStatus.next}</span>
          {openChange ? (
            <span className="pill warn" style={{ marginLeft: "auto" }} title={openChange.text}>
              Change requested: {String(openChange.text).length > 60 ? `${String(openChange.text).slice(0, 60)}…` : openChange.text}
            </span>
          ) : null}
        </div>

        {/* A Curator asked to cancel: the desk reviews the fee and confirms or declines */}
        {!isCancelled && tAnyCx?.cancellationRequest?.status === "requested" && !cancelOpen && (
          <div className="note" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, borderColor: "#f1c4c4" }}>
            <span>
              <b>Cancellation requested</b> by {tAnyCx.cancellationRequest.by} · {tAnyCx.cancellationRequest.reason}
              {tAnyCx.cancellationRequest.note ? ` · ${tAnyCx.cancellationRequest.note}` : ""}
            </span>
            <button type="button" className="btn sm" onClick={() => setCancelOpen(true)}>
              Review
            </button>
          </div>
        )}
        {isCancelled && tAnyCx?.tripCancellation && (
          <div className="note">
            Cancelled {new Date(tAnyCx.tripCancellation.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} by {tAnyCx.tripCancellation.by} ·{" "}
            {tAnyCx.tripCancellation.reason} · fee {tAnyCx.tripCancellation.feePct} %{tAnyCx.tripCancellation.overridden ? ` (terms ${tAnyCx.tripCancellation.termsPct} %)` : ""}
            {tAnyCx.tripCancellation.note ? ` · ${tAnyCx.tripCancellation.note}` : ""}
          </div>
        )}
        <TripCancellationPanel
          bookingId={currentTrip.id}
          open={cancelOpen && !isCancelled}
          onClose={() => setCancelOpen(false)}
          onDone={() => {
            api.bookings
              .get(currentTrip.id)
              .then((res) => {
                if (res?.data) updateBooking(currentTrip.id, normalizeBooking(res.data));
              })
              .catch(() => undefined);
          }}
        />

        <div className="tabs" style={{ marginTop: 0 }}>
          {tabs.map((tab) => (
            <a
              key={tab.key}
              href={`/trips/${rootId}/${tab.key}`}
              className={activeTab === tab.key ? "on" : ""}
              onClick={(e) => {
                e.preventDefault();
                handleTabChange(tab.key);
              }}
            >
              {tab.label}
              {tab.countLabel ? <span className="b red">{tab.countLabel.replace("▲", "")}</span> : null}
            </a>
          ))}
        </div>
      </div>

      {/* 3. Main Workspace Grid: Content + Right Rail */}
      <div>
        {/* Main Tab Content Area */}
        <div className="space-y-5">
          {/* TAB 1: ITINERARY · times, FBO, registration, crew and brief contact per leg */}
          {activeTab === "itinerary" && (
            <TripItineraryTab
              trip={currentTrip}
              onSave={saveTrip}
              onOpenBrief={(briefBooking) => openDocument(briefBooking, "flight_brief")}
              onSendBriefToCurator={sendBriefToCurator}
              onReviewChanges={() => handleTabChange("revisions")}
              userName={actorName}
              companyName={settings?.company?.name?.split(" ")[0] || "Orbelo"}
              briefNumber={briefNumber}
            />
          )}

          {/* TAB 2: PASSENGERS · manifest from Contacts, weapons on board, totals */}
          {activeTab === "passengers" && (
            <div className="space-y-5">
              <PassportScansCard tripToken={tripToken} />
              <TripPassengersTab trip={currentTrip} contacts={contacts as any[]} onSave={saveTrip} userName={actorName} />
            </div>
          )}

          {/* TAB 3: SOURCING · request for the marketplace and operator offers */}
          {activeTab === "sourcing" && (
            <TripSourcingTab trip={currentTrip} operators={operators} onSave={saveTrip} userName={actorName} />
          )}

          {/* TAB 4: PRICING (R-019) · the saved price build of this version; Operations sees the client lines only */}
          {(activeTab === "pricing" || activeTab === "accounting") && (
            <TripPriceBuild
              trip={currentTrip}
              role={currentUser?.role}
              settings={settings}
              operatorName={(() => {
                const id = String((currentTrip as any).legOperators?.[0]?.operatorId || (currentTrip as any).operatorId || "");
                const op: any = (operators || []).find((o: any) => o.id === id);
                return op ? op.tradingName || op.legalName || "" : String((currentTrip as any).legOperators?.[0]?.operatorName || "");
              })()}
            />
          )}

          {/* TAB 5: SERVICES (R-020) */}
          {activeTab === "services" && (
            <TripServicesTab
              trip={currentTrip}
              onSave={saveTrip}
              onOpenDocument={(b, type) => openDocument(b, type)}
              userName={actorName}
            />
          )}

          {/* TAB 6: DOCUMENTS (R-021) */}
          {activeTab === "documents" && <DocLedgerLoader tripId={currentTrip.id} booked={isBooked} reloadKey={docReload} onLoad={setDocLedger} />}
          {activeTab === "documents" && (
            <div className="card">
              {(() => {
                const hasCurator = Boolean((currentTrip as any).agentEmail || (currentTrip as any).sourceAgentRequestId);
                // Every version's documents stay (P1-9): the quote is the one the client signed (a booking revision
                // prints no quote), each signed agreement keeps its row, and a revised agreement shows as to sign
                const vNum = (b: any) => Number(b?.quoteVersion) || 1;
                const signedOf = (b: any) => Boolean(b?.contractSignature?.signedAt || b?.wetSignature?.confirmedAt || (Array.isArray(b?.signedDocuments) && b.signedDocuments.some((f: any) => f?.kind === "agreement")));
                const family = [...tripVersions].filter((b: any) => b && !b.isDraft).sort((a: any, b: any) => vNum(a) - vNum(b));
                const signedVersions = family.filter(signedOf);
                const quoteV: any = signedVersions[0] || (isBooked ? family.filter((b: any) => !b.bookingRevisionId).slice(-1)[0] : null) || currentTrip;
                const canSignOff = ["super_admin", "admin"].includes(String(currentUser?.role || ""));
                const canInvoice = ["super_admin", "admin", "finance", "operations"].includes(String(currentUser?.role || ""));
                const signerName = String((currentTrip as any).authorisedOwnerName || currentTrip.client?.fullName || "");
                const wetOf = (b: any) => (b && b.wetSignature) || {};
                const rows: {
                  kind: "quotation" | "charter_agreement" | "invoice" | "credit_note" | "credit_note_summary" | "flight_brief";
                  ref: string;
                  label: string;
                  state: string;
                  tone: string;
                  detail?: string;
                  open: () => void;
                  /** A desk action on this row (mark signed, add the copy, issue the invoice) */
                  action?: { label: string; onClick: () => void; busy?: boolean };
                  /** Not a document the Curator gets (replaced, or not issued yet) */
                  noCurator?: boolean;
                }[] = [
                  {
                    kind: "quotation",
                    ref: formatDocumentId("Q", rootId, vNum(quoteV)),
                    label: vNum(quoteV) !== versionNum ? `Quote · version -${String(vNum(quoteV)).padStart(3, "0")}` : "Quote",
                    state: isBooked ? "Signed version" : docFlow.quotation?.status === "Draft" ? "Not sent" : "Sent",
                    tone: isBooked || docFlow.quotation?.status !== "Draft" ? "ok" : "gr",
                    open: () => openDocument(quoteV, "quotation")
                  },
                  ...signedVersions.map((b: any, i: number) => {
                    const ref = formatDocumentId("C", rootId, vNum(b));
                    // A revised agreement the desk marked signed without its copy: the copy can be added later
                    const noCopy = Boolean(wetOf(b).revision && !wetOf(b).hasFile);
                    return {
                      kind: "charter_agreement" as const,
                      ref,
                      label: i > 0 ? "Charter agreement · revised" : "Charter agreement",
                      state: noCopy ? "Signed · no copy yet" : b.wetSignature?.confirmedAt && !b.contractSignature?.signatureImage ? "Signed by hand" : "Signed online",
                      tone: "ok",
                      open: () => openDocument(b, "charter_agreement"),
                      action:
                        noCopy && canSignOff
                          ? { label: "Add signed copy", onClick: () => setRevSign({ bookingId: b.id, ref, attachOnly: true, waitingCopy: false, signer: signerName }) }
                          : undefined
                    };
                  }),
                  ...((isBooked || tAny.agreementSentAt) && !signedOf(currentTrip)
                    ? [
                        {
                          kind: "charter_agreement" as const,
                          ref: formatDocumentId("C", rootId, versionNum),
                          label: signedVersions.length ? "Charter agreement · revised" : "Charter agreement",
                          state: wetOf(currentTrip).uploadedAt && !wetOf(currentTrip).confirmedAt ? "Signed copy to confirm" : "Waiting for signature",
                          tone: "warn",
                          open: () => openDocument(currentTrip, "charter_agreement"),
                          // A booking revision's agreement: the desk records it as signed (the trip is already booked)
                          action:
                            isBooked && signedVersions.length && canSignOff
                              ? {
                                  label: wetOf(currentTrip).uploadedAt && !wetOf(currentTrip).confirmedAt ? "Confirm signed" : "Mark signed",
                                  onClick: () =>
                                    setRevSign({
                                      bookingId: currentTrip.id,
                                      ref: formatDocumentId("C", rootId, versionNum),
                                      attachOnly: false,
                                      waitingCopy: Boolean(wetOf(currentTrip).uploadedAt && !wetOf(currentTrip).confirmedAt),
                                      signer: String(wetOf(currentTrip).signerName || signerName)
                                    })
                                }
                              : undefined
                        }
                      ]
                    : []),
                  ...(isBooked
                    ? [
                        // Every invoice and credit note on the trip, as in the Money tab (newest version's ledger)
                        ...(docLedger && docLedger.invoices.length
                          ? docLedger.invoices
                              .filter((inv: any) => !["combined", "void"].includes(String(inv.status)))
                              .map((inv: any) => ({
                                kind: "invoice" as const,
                                ref: String(inv.number),
                                label:
                                  inv.kind === "revised_total"
                                    ? `Invoice · revised total · ${String(inv.line || "").split(" · ").slice(1, 2).join("") || "charter"}`
                                    : inv.purpose === "supplementary" || /supplement|service/i.test(String(inv.line || ""))
                                      ? `Invoice · ${inv.line || "supplementary"}`
                                      : inv.line
                                        ? `Invoice · ${inv.line}`
                                        : "Invoice",
                                state: inv.replacedBy
                                  ? `Replaced by ${inv.replacedBy}`
                                  : inv.status === "credited"
                                    ? "Credited"
                                    : Number(inv.open) <= 0.005
                                      ? "Paid"
                                      : Number(inv.paid) > 0
                                        ? `Part paid · ${docMoneyOf(inv.open, docLedger.currency)} open`
                                        : `Open · ${docMoneyOf(inv.open ?? inv.amount, docLedger.currency)}`,
                                tone: inv.replacedBy || inv.status === "credited" ? "gr" : Number(inv.open) <= 0.005 ? "ok" : "warn",
                                noCurator: Boolean(inv.replacedBy),
                                detail: `${docMoneyOf(inv.amount, docLedger.currency)}${Number(inv.open) <= 0.005 ? " · paid" : ` · ${docMoneyOf(inv.open, docLedger.currency)} open`}`,
                                open: () => openDocument(invoiceDocBooking(currentTrip, { number: String(inv.number), amount: Number(inv.amount) || 0 }), "invoice")
                              }))
                          : [
                              {
                                kind: "invoice" as const,
                                ref: formatDocumentId("INV", rootId, versionNum, 1),
                                label: "Invoice",
                                state: currentTrip.paymentStatus === "fully_paid" ? "Paid" : docFlow.invoice?.status === "Draft" ? "Not sent" : "Sent",
                                tone: currentTrip.paymentStatus === "fully_paid" || docFlow.invoice?.status !== "Draft" ? "ok" : "gr",
                                detail: "",
                                open: () => openDocument(currentTrip, "invoice")
                              }
                            ]),
                        // After a booking revision: one invoice for the new price, replacing the earlier ones
                        ...(docLedger?.revisedInvoice?.needed
                          ? [
                              {
                                kind: "invoice" as const,
                                ref: String(docLedger.nextInvoiceNumber || formatDocumentId("INV", rootId, versionNum, 1)),
                                label: `Invoice · revised total · replaces ${(docLedger.revisedInvoice.replaces || []).map((r: any) => r.number).join(", ")}`,
                                state: `Not issued · ${docMoneyOf(docLedger.revisedInvoice.amount, docLedger.currency)}`,
                                tone: "warn",
                                noCurator: true,
                                open: () =>
                                  openDocument(
                                    invoiceDocBooking(currentTrip, {
                                      number: String(docLedger.nextInvoiceNumber || ""),
                                      amount: Number(docLedger?.revisedInvoice?.amount) || 0,
                                      exact: true,
                                      title: "Private charter flight · revised total",
                                      description: "Preview · not issued yet"
                                    }),
                                    "invoice"
                                  ),
                                action: canInvoice
                                  ? {
                                      label: issuingRevised ? "Issuing…" : "Issue invoice",
                                      busy: issuingRevised,
                                      onClick: async () => {
                                        if (issuingRevised) return;
                                        setIssuingRevised(true);
                                        try {
                                          const res = await api.registry.revisedInvoice(currentTrip.id);
                                          const l: any = res?.data || {};
                                          const fresh = [...(l.invoices || [])].reverse().find((i: any) => i.kind === "revised_total");
                                          toast(
                                            fresh
                                              ? `Revised invoice ${fresh.number} · ${docMoneyOf(fresh.amount, l.currency)} issued; it is on the Curator's trip page.`
                                              : "Revised invoice issued."
                                          );
                                          setDocReload((n) => n + 1);
                                          if (fresh) openDocument(invoiceDocBooking(currentTrip, { number: String(fresh.number), amount: Number(fresh.amount) || 0 }), "invoice");
                                        } catch (err: any) {
                                          toast(err?.message || "The revised invoice could not be issued.", "error");
                                        } finally {
                                          setIssuingRevised(false);
                                        }
                                      }
                                    }
                                  : undefined
                              }
                            ]
                          : []),
                        ...(docLedger
                          ? docLedger.creditNotes.map((cn: any) => ({
                              kind: "credit_note" as const,
                              ref: String(cn.number),
                              label:
                                cn.direction === "charge"
                                  ? "Debit note"
                                  : `Credit note${cn.against ? ` · on ${cn.against}` : ""}${cn.reasonCategory === "Invoice replaced" ? " · invoice replaced" : ""}`,
                              // Credit notes stay with the desk until "→ Curator"
                              state: cn.sharedWithCurator === false ? "Issued · not sent" : "Issued",
                              tone: cn.sharedWithCurator === false ? "warn" : "ok",
                              detail: `${docMoneyOf(cn.amount, docLedger.currency)}${cn.against ? ` · on ${cn.against}` : ""}`,
                              open: () =>
                                openDocument(
                                  creditNoteDocBooking(currentTrip, { number: String(cn.number), amount: Number(cn.amount) || 0, against: cn.against, reasonCategory: cn.reasonCategory, issuedAt: cn.issuedAt }),
                                  "credit_note"
                                )
                            }))
                          : (currentTrip.creditNotes || []).map((cn, idx) => ({
                              kind: "credit_note" as const,
                              ref: cn.creditNoteNumber || `CN-${rootId}-${versionNum}-${idx + 1}`,
                              label: "Credit note",
                              state: "Issued",
                              tone: "ok",
                              detail: "",
                              open: () => openDocument(currentTrip, "credit_note")
                            }))),
                        // All credit notes in one document (the separate ones stay as they are)
                        ...(docLedger && docLedger.creditNotes.filter((cn: any) => cn.direction !== "charge").length > 1
                          ? [
                              {
                                kind: "credit_note_summary" as const,
                                ref: `CNS-${rootId}-${versionNum}`,
                                label: `Credit notes · consolidated (${docLedger.creditNotes.filter((cn: any) => cn.direction !== "charge").length})`,
                                state: "Issued",
                                tone: "ok",
                                detail: `total ${docMoneyOf(
                                  docLedger.creditNotes.filter((cn: any) => cn.direction !== "charge").reduce((sum: number, cn: any) => sum + (Number(cn.amount) || 0), 0),
                                  docLedger.currency
                                )}`,
                                open: () => openDocument(currentTrip, "credit_note_summary")
                              }
                            ]
                          : []),
                        {
                          kind: "flight_brief" as const,
                          ref: formatDocumentId("FB", rootId, versionNum),
                          label: "Flight brief",
                          state: tAny.lastBriefIssuedAt || docFlow.flight_brief?.status === "Sent" ? "Issued" : "Not yet",
                          tone: tAny.lastBriefIssuedAt || docFlow.flight_brief?.status === "Sent" ? "ok" : "gr",
                          open: () => openDocument(currentTrip, "flight_brief")
                        }
                      ]
                    : [])
                ];
                const sentToCurator = (kind: string, ref: string) =>
                  sentDocs.filter((d) => d && (d.kind === kind || d.document === kind || d.type === kind) && (!d.ref || String(d.ref) === ref)).slice(-1)[0] ||
                  (docFlowState as any)[`${kind}:${ref}`];
                return rows.map((d) => {
                  const sent = sentToCurator(d.kind, d.ref);
                  return (
                    <div className="row" key={d.kind + d.ref}>
                      <span className="m" style={{ cursor: "pointer" }} onClick={d.open} title="Open the PDF">
                        <Ref value={String(d.ref)} />
                      </span>
                      <span style={{ flex: 1, marginLeft: 12 }}>{d.label}</span>
                      <span className={`pill ${d.tone}`}>{d.state}</span>
                      {d.action && (
                        <button type="button" className="btn sm p" style={{ marginLeft: 8 }} disabled={Boolean(d.action.busy)} onClick={d.action.onClick}>
                          {d.action.label}
                        </button>
                      )}
                      {hasCurator &&
                        (d.noCurator ? (
                          <span style={{ minWidth: 120 }} />
                        ) : sent ? (
                          <span className="mu" style={{ minWidth: 120, textAlign: "right" }}>
                            → Curator {fmtSent(sent.at || sent.sentAt) || ""}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn sm"
                            style={{ minWidth: 120 }}
                            disabled={docSending === d.ref}
                            onClick={async () => {
                              setDocSending(d.ref);
                              try {
                                await api.quotes.shareWithCurator(currentTrip.id, d.kind, String(d.ref), d.detail || undefined);
                                setDocFlowState((prev) => ({ ...prev, [`${d.kind}:${d.ref}`]: { status: "Sent", sentAt: new Date().toISOString() } as any }));
                                toast(`${d.label} ${d.ref} sent to ${currentTrip.agentName || "the Curator"}.`);
                              } catch (err: any) {
                                toast(err?.message || "The document could not be sent.", "error");
                              } finally {
                                setDocSending("");
                              }
                            }}
                          >
                            → Curator
                          </button>
                        ))}
                    </div>
                  );
                });
              })()}
              <div className="mu" style={{ marginTop: 8 }}>
                Click a reference to open the PDF. Invoices and credit notes show on the Curator&rsquo;s trip page as soon as they are made; &ldquo;→ Curator&rdquo;
                also sends them a message naming the document.
              </div>
            </div>
          )}

          {revSign && (
            <RevisedAgreementSignedModal
              bookingId={revSign.bookingId}
              agreementRef={revSign.ref}
              defaultSigner={revSign.signer}
              attachOnly={revSign.attachOnly}
              waitingCopy={revSign.waitingCopy}
              onClose={() => setRevSign(null)}
              onDone={() => {
                setRevSign(null);
                setDocReload((n) => n + 1);
                refreshBookings().catch(() => undefined);
              }}
            />
          )}

          {activeTab === "documents" && isBooked && (
            <ManifestCard
              bookingId={currentTrip.id}
              canSend={["super_admin", "admin", "operations"].includes(String(currentUser?.role || ""))}
              onOpen={() => openDocument(currentTrip, "passenger_manifest")}
            />
          )}

          {activeTab === "documents" && isBooked && <DeskClientLinkCard tripToken={extractFeToken(currentTrip.tripId || currentTrip.tripNumber || currentTrip.id) || ""} role={currentUser?.role} />}

          {/* TAB 7: ACCOUNTING (Image 2) */}
          {activeTab === "accounting" && (
            <TripAccountingTab
              trip={currentTrip}
              onSaveTrip={saveTrip}
              userName={actorName}
              openDocument={(b, type) => openDocument(b, type)}
              onChanged={() => {
                // Payment status, amount received… are updated on the booking by the backend: refresh our copy
                api.bookings
                  .get(currentTrip.id)
                  .then((res) => {
                    if (res?.data) updateBooking(currentTrip.id, normalizeBooking(res.data));
                  })
                  .catch(() => undefined);
              }}
            />
          )}

          {/* TAB: MESSAGES (Image 2) */}
          {activeTab === "messages" && (
            <div className="space-y-4">
              {/* Filter Pills */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  onClick={() => setMessageFilter("all")}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    messageFilter === "all"
                      ? "bg-[#0B1320] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  All {tripMessages.length}
                </button>
                <button
                  onClick={() => setMessageFilter("due_now")}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    messageFilter === "due_now"
                      ? "bg-[#0B1320] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Due now {tripMessages.filter((m) => m.status === "due_now").length}
                </button>
                <button
                  onClick={() => setMessageFilter("scheduled")}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    messageFilter === "scheduled"
                      ? "bg-[#0B1320] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Scheduled {tripMessages.filter((m) => m.status === "scheduled").length}
                </button>
                <button
                  onClick={() => setMessageFilter("sent")}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    messageFilter === "sent"
                      ? "bg-[#0B1320] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Sent {tripMessages.filter((m) => m.status === "sent").length}
                </button>
                <button
                  onClick={() => setMessageFilter("manual")}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    messageFilter === "manual"
                      ? "bg-[#0B1320] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Manual
                </button>
              </div>

              {/* Messages Table Card */}
              <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-white">
                        <th className="py-3 px-4 font-bold text-[12px] uppercase text-slate-400 tracking-wider">STATUS</th>
                        <th className="py-3 px-4 font-bold text-[12px] uppercase text-slate-400 tracking-wider">WHEN</th>
                        <th className="py-3 px-4 font-bold text-[12px] uppercase text-slate-400 tracking-wider">MESSAGE</th>
                        <th className="py-3 px-4 font-bold text-[12px] uppercase text-slate-400 tracking-wider">TO</th>
                        <th className="py-3 px-4 font-bold text-[12px] uppercase text-slate-400 tracking-wider">CHANNEL</th>
                        <th className="py-3 px-4 font-bold text-[12px] uppercase text-slate-400 tracking-wider">RESULT</th>
                        <th className="py-3 px-4 text-right"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredMessages.map((msg) => {
                        const isSent = msg.status === "sent";
                        const isDue = msg.status === "due_now";
                        const isScheduled = msg.status === "scheduled";

                        return (
                          <tr key={msg.id} className="hover:bg-slate-50/60 transition-colors">
                            <td className="py-3 px-4 whitespace-nowrap">
                              {isSent && (
                                <span className="bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded text-[12px] font-medium inline-block">
                                  Sent
                                </span>
                              )}
                              {isDue && (
                                <span className="bg-amber-100 text-amber-900 px-2 py-0.5 rounded text-[12px] font-medium inline-block">
                                  Due now
                                </span>
                              )}
                              {isScheduled && (
                                <span className="bg-slate-100 text-slate-600 px-2 py-0.5 rounded text-[12px] font-medium inline-block">
                                  Scheduled
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{msg.when}</td>
                            <td className="py-3 px-4">
                              <span className="font-semibold text-slate-900">{msg.code}</span>{" "}
                              <span className="text-slate-800">{msg.title}</span>
                            </td>
                            <td className="py-3 px-4 text-slate-700">{msg.to}</td>
                            <td className="py-3 px-4 text-slate-600">{msg.channel}</td>
                            <td className="py-3 px-4 text-slate-600">{msg.result}</td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {isDue ? (
                                <button
                                  onClick={() => handleApproveMessage(msg.id)}
                                  className="text-slate-900 font-semibold underline hover:text-emerald-700 transition-colors cursor-pointer"
                                >
                                  Approve and send
                                </button>
                              ) : (
                                <button
                                  onClick={() => setSelectedMessageModal(msg)}
                                  className="text-slate-500 hover:text-slate-900 underline transition-colors cursor-pointer"
                                >
                                  View
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="p-4 border-t border-slate-100 bg-slate-50/40 text-xs text-slate-400 leading-relaxed">
                  The trip&apos;s message plan is built automatically when the trip is booked and updates when dates, passengers or status change. Anything outside the plan is sent with &quot;Write message&quot; and logged here.
                </div>
              </div>

              {/* Write message Card */}
              <div className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 m-0">Write message</h3>
                  {messageSentToast && (
                    <span className="text-xs text-emerald-600 font-medium bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
                      Message dispatched & added to plan ✓
                    </span>
                  )}
                </div>

                <form onSubmit={handleSendMessage} className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="relative">
                      <select
                        value={composerTo}
                        onChange={(e) => setComposerTo(e.target.value)}
                        className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-slate-400"
                      >
                        <option value="Curator M. Vance">To: Curator M. Vance</option>
                        <option value="T. Adeyemi">To: T. Adeyemi (Lead Charterer)</option>
                        <option value="K. Ola">To: K. Ola (Assistant)</option>
                        <option value="Alpine Executive">To: Alpine Executive (Operator)</option>
                        <option value="Handling Agent LSGG">To: Handling Agent (LSGG)</option>
                      </select>
                    </div>

                    <div className="relative">
                      <select
                        value={composerTemplate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setComposerTemplate(val);
                          if (val === "REQ-DOCS") {
                            setComposerMessage("Kind reminder: Please upload the remaining 2 passenger passports ahead of slot confirmation.");
                          } else if (val === "SLOT-UPDATE") {
                            setComposerMessage("Airport slot confirmation LEIB has been finalized. Standard handling active.");
                          } else if (val === "none") {
                            setComposerMessage("");
                          }
                        }}
                        className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-slate-400"
                      >
                        <option value="none">Template: none (free text)</option>
                        <option value="REQ-DOCS">Template: Passport upload reminder</option>
                        <option value="SLOT-UPDATE">Template: Slot confirmation update</option>
                        <option value="OPS-DRIVER">Template: Driver pickup details</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <textarea
                      rows={4}
                      value={composerMessage}
                      onChange={(e) => setComposerMessage(e.target.value)}
                      placeholder="Message..."
                      className="w-full bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-400"
                    />
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={isSendingMessage || !composerMessage.trim()}
                      className="bg-[#0B1320] hover:bg-slate-800 text-white font-medium px-5 py-2 rounded-lg text-xs transition-colors disabled:opacity-50"
                    >
                      {isSendingMessage ? "Sending..." : "Send"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* TAB: FLIGHT WATCH */}
          {activeTab === "flight_watch" && (
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900 m-0">Live Flight Watch · {rootId}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Real-time ADS-B radar position, telemetry & dispatch monitoring</p>
                </div>
                <span className="bg-emerald-50 text-emerald-700 px-2.5 py-1 rounded-full text-xs font-medium border border-emerald-200 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  Airborne · On Time
                </span>
              </div>

              {/* Telemetry strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                  <span className="text-slate-400 text-[12px] uppercase font-bold block">Aircraft</span>
                  <span className="font-bold text-slate-900 block mt-0.5">D-IOBA · Phenom 300E</span>
                  <span className="text-[12px] text-slate-500">Alpine Executive</span>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                  <span className="text-slate-400 text-[12px] uppercase font-bold block">Route</span>
                  <span className="font-bold text-slate-900 block mt-0.5">LEIB → LSGG</span>
                  <span className="text-[12px] text-slate-500">Ibiza to Geneva</span>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                  <span className="text-slate-400 text-[12px] uppercase font-bold block">Altitude & Speed</span>
                  <span className="font-bold text-slate-900 block mt-0.5">FL410 · 440 kts</span>
                  <span className="text-[12px] text-slate-500">Cruising level</span>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                  <span className="text-slate-400 text-[12px] uppercase font-bold block">ETA & Distance</span>
                  <span className="font-bold text-slate-900 block mt-0.5">10:05 UTC (in 28m)</span>
                  <span className="text-[12px] text-emerald-600 font-semibold">210 km to go</span>
                </div>
              </div>

              {/* Map visualization */}
              <div className="relative h-64 bg-[#EAF2F8] rounded-xl overflow-hidden border border-slate-200 flex items-center justify-center">
                <svg className="w-full h-full" viewBox="0 0 800 300" preserveAspectRatio="none">
                  <path d="M 0,200 Q 200,140 400,180 T 800,120 L 800,300 L 0,300 Z" fill="#DCE8F0" opacity="0.6" />
                  <path d="M 100,50 Q 300,10 600,60 T 800,20 L 800,0 L 0,0 L 0,80 Z" fill="#DCE8F0" opacity="0.6" />
                  <path d="M 180,240 Q 340,160 520,80" fill="none" stroke="#2563EB" strokeWidth="2.5" strokeDasharray="6,4" />
                  <circle cx="180" cy="240" r="5" fill="#0B1320" />
                  <text x="170" y="260" fill="#0B1320" fontSize="11" fontWeight="bold">LEIB (Ibiza)</text>
                  <circle cx="380" cy="140" r="7" fill="#10B981" />
                  <circle cx="380" cy="140" r="14" fill="#10B981" opacity="0.3" />
                  <text x="395" y="145" fill="#0B1320" fontSize="11" fontWeight="bold">D-IOBA · FL410</text>
                  <circle cx="520" cy="80" r="5" fill="#0B1320" />
                  <text x="530" y="85" fill="#0B1320" fontSize="11" fontWeight="bold">LSGG (Geneva)</text>
                </svg>
              </div>
            </div>
          )}

          {/* TAB 8: REVISIONS (R-023 / MOD-03) · every version from the backend */}
          {activeTab === "revisions" && (
            <TripRevisionsTab
              trip={currentTrip}
              bookings={bookings}
              normalize={normalizeBooking}
              openDocument={(b, type) => openDocument(b, type)}
              onCreditNote={() => {
                handleTabChange("accounting");
                setTimeout(() => document.getElementById("new-credit-note-card")?.scrollIntoView({ behavior: "smooth" }), 400);
              }}
              onLoaded={(count, latest) => setRevisionInfo({ count, latest })}
            />
          )}

          {/* History: full grouped activity log (moved from Itinerary), then notes */}
          {activeTab === "revisions" && (
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-3">
              <h3 className="text-sm font-bold text-slate-900 m-0">
                Activity <span className="text-slate-400 font-normal text-xs">· same-day times, crew, FBO, manifest, services (no new version)</span>
              </h3>
              {activityView.length === 0 && <p className="text-xs text-slate-500 m-0">No changes logged yet.</p>}
              <div className="space-y-2.5">
                {activityView.map((item, i) => {
                  if (item.kind === "group") {
                    const open = openActivityGroups[item.key] ?? i === 0;
                    return (
                      <div key={item.key} className="border border-slate-200 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setOpenActivityGroups((prev) => ({ ...prev, [item.key]: !open }))}
                          className="w-full text-left px-3.5 py-2 text-xs text-slate-900"
                        >
                          <span className="inline-block w-4">{open ? "▾" : "▸"}</span>
                          <strong>
                            Time and FBO changes · {item.day} · {item.entries.length} {item.entries.length === 1 ? "change" : "changes"}
                          </strong>{" "}
                          <span className="text-slate-500">· saved, no new version</span>
                        </button>
                        {open && (
                          <div className="px-3.5 pb-2.5 space-y-1">
                            {item.entries.map((e) => (
                              <div key={e.id} className="text-xs text-slate-500">
                                {formatClock(e.at)} · {e.by} · {e.text}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div key={item.entry.id} className="text-xs text-slate-800 py-1 border-b border-slate-100 last:border-b-0">
                      {formatStamp(item.entry.at)} · {item.entry.text}
                    </div>
                  );
                })}
              </div>
              <p className="text-[12px] text-slate-500 pt-1 mb-0">
                Changing the date of a leg creates a new version. Same-day time changes are saved and grouped here; documents always print the current time only.
              </p>
            </div>
          )}

          {(activeTab === "notes" || activeTab === "revisions") && (
            <div className="space-y-5">
              {/* Top 2 Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Left Card: Internal notes */}
                <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 m-0">Internal notes</h3>

                  <div className="space-y-2">
                    <textarea
                      value={newInternalNote}
                      onChange={(e) => setNewInternalNote(e.target.value)}
                      placeholder="Add a note for the desk. Not visible to Curator or client."
                      rows={3}
                      className="w-full bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900 resize-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleAddInternalNote}
                        className="bg-[#0B1320] hover:bg-slate-800 text-white px-3.5 py-1.5 rounded-lg text-xs font-medium shadow-sm transition-colors"
                      >
                        Add note
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3 pt-1">
                    {internalNotesList.length === 0 && (
                      <p className="text-xs text-slate-400 m-0">No internal notes for this trip yet.</p>
                    )}
                    {internalNotesList.map((note, idx) => (
                      <div key={idx} className="bg-slate-50/80 border border-slate-100 rounded-lg p-3">
                        <div className="text-xs text-slate-500 font-medium">{note.meta}</div>
                        <p className="text-xs text-slate-800 mt-1 m-0 leading-relaxed">{note.text}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right Card: Client preferences · saved on the account */}
                <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 m-0">
                    Client preferences{" "}
                    <span className="text-slate-400 font-normal text-xs">
                      · {tripAccount ? `saved on ${tripAccount.name}` : "no linked account"}
                    </span>
                  </h3>

                  <div className="space-y-2.5">
                    {clientPreferences.length === 0 && (
                      <p className="text-xs text-slate-400 m-0">
                        {tripAccount ? "No preferences saved on this account yet." : "Link an account to view and save client preferences."}
                      </p>
                    )}
                    {clientPreferences.map((pref, idx) => (
                      <div
                        key={idx}
                        className="bg-slate-50/80 border border-slate-100 rounded-lg px-3.5 py-2.5 text-xs text-slate-800 font-medium"
                      >
                        {pref}
                      </div>
                    ))}

                    {tripAccount && showPreferenceInput && (
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={newPreferenceText}
                          onChange={(e) => setNewPreferenceText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddPreference();
                            }
                          }}
                          placeholder="Add account preference…"
                          className="flex-1 bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-800"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={handleAddPreference}
                          className="bg-[#0B1320] hover:bg-slate-800 text-white px-3 py-1.5 rounded-lg text-xs font-medium"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowPreferenceInput(false);
                            setNewPreferenceText("");
                          }}
                          className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1"
                        >
                          Cancel
                        </button>
                      </div>
                    )}

                    {tripAccount && !showPreferenceInput && (
                      <button
                        type="button"
                        onClick={() => setShowPreferenceInput(true)}
                        className="text-blue-600 hover:text-blue-800 text-xs font-medium pt-1 block cursor-pointer hover:underline"
                      >
                        + Add preference
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Bottom Card: After the flight */}
              <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-3">
                <h3 className="text-sm font-bold text-slate-900 m-0">After the flight</h3>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label className="text-[12px] font-bold uppercase text-slate-400 tracking-wider block mb-1">
                      ACTUAL DEPARTURE
                    </label>
                    <input
                      type="text"
                      defaultValue="—"
                      className="w-full bg-slate-50/50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label className="text-[12px] font-bold uppercase text-slate-400 tracking-wider block mb-1">
                      DELAY / ISSUE
                    </label>
                    <select
                      defaultValue="None"
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-slate-900"
                    >
                      <option value="None">None</option>
                      <option value="Weather">Weather</option>
                      <option value="Air Traffic Control">Air Traffic Control</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Pax late">Pax late</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[12px] font-bold uppercase text-slate-400 tracking-wider block mb-1">
                      CLIENT FEEDBACK
                    </label>
                    <input
                      type="text"
                      defaultValue="—"
                      className="w-full bg-slate-50/50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-900"
                    />
                  </div>
                </div>

                <p className="text-xs text-slate-400 pt-1 leading-relaxed m-0">
                  Filled after the flight. Feeds the account&apos;s history and the operator&apos;s record.
                </p>
              </div>
            </div>
          )}
        </div>

      </div>

      {/* View Message Modal */}
      {selectedMessageModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="font-bold text-sm text-slate-900">{selectedMessageModal.code} · {selectedMessageModal.title}</span>
                <span className="text-xs text-slate-400 font-mono block mt-0.5">{selectedMessageModal.when}</span>
              </div>
              <button onClick={() => setSelectedMessageModal(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-100">
                <div>
                  <span className="text-slate-400 block text-[12px] uppercase font-bold">Recipient:</span>
                  <span className="font-medium text-slate-800">{selectedMessageModal.to}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[12px] uppercase font-bold">Channel:</span>
                  <span className="font-medium text-slate-800">{selectedMessageModal.channel}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[12px] uppercase font-bold">Status:</span>
                  <span className="font-medium text-slate-800 capitalize">{selectedMessageModal.status.replace('_', ' ')}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[12px] uppercase font-bold">Result:</span>
                  <span className="font-medium text-slate-800">{selectedMessageModal.result}</span>
                </div>
              </div>
              <div>
                <span className="text-slate-400 block text-[12px] uppercase font-bold mb-1">Message Content / Payload:</span>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-100 font-mono text-[12px] text-slate-700 leading-relaxed">
                  {selectedMessageModal.content || `Automatic notification triggered for flight ${rootId} to ${selectedMessageModal.to}. Channel delivery via ${selectedMessageModal.channel} confirmed.`}
                </div>
              </div>
            </div>
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                onClick={() => setSelectedMessageModal(null)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-1.5 rounded-lg text-xs font-medium transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Passenger Modal (R-017) */}
      {isAddPaxModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-[var(--ink)] m-0">Add Passenger from Contacts</h3>
              <button onClick={() => setIsAddPaxModalOpen(false)} className="text-[var(--muted)] hover:text-[var(--ink)]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddPassengerSubmit} className="space-y-4 text-xs">
              <div>
                <label className="text-[12px] font-display uppercase font-bold text-[var(--muted)] block mb-1">
                  Select Contact:
                </label>
                <select
                  value={selectedContactId}
                  onChange={(e) => setSelectedContactId(e.target.value)}
                  className="w-full bg-[var(--paper)] border border-[var(--line)] rounded px-3 py-2 text-xs text-[var(--ink)]"
                  required
                >
                  <option value="">-- Choose from Contacts directory --</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {personFullName(c)} ({c.country}) — {c.passportDetails?.passportNumber ? "Passport OK" : "No Passport"}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="leadPaxCheckbox"
                  checked={isLeadPax}
                  onChange={(e) => setIsLeadPax(e.target.checked)}
                  className="rounded border-[var(--line)]"
                />
                <label htmlFor="leadPaxCheckbox" className="font-semibold text-[var(--ink)]">
                  Designate as Lead Charterer (★)
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--line)]">
                <button type="button" onClick={() => setIsAddPaxModalOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Add Passenger
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Credit Note Modal (R-030 & R-022) */}
      {isCreditNoteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base text-[var(--ink)] m-0">Issue Credit Note</h3>
                <span className="font-mono text-[12px] text-[var(--muted)]">Trip Root: {rootId}</span>
              </div>
              <button onClick={() => setIsCreditNoteModalOpen(false)} className="text-[var(--muted)] hover:text-[var(--ink)]">
                <X className="w-4 h-4" />
              </button>
            </div>

            {creditError && (
              <div className="callout red text-xs">
                <p className="font-bold">▲ Validation Error</p>
                <p>{creditError}</p>
              </div>
            )}

            <form onSubmit={handleCreditNoteSubmit} className="space-y-4 text-xs">
              <div>
                <label className="text-[12px] font-display uppercase font-bold text-[var(--muted)] block mb-1">
                  Credit Amount (€):
                </label>
                <input
                  type="number"
                  value={creditAmount}
                  onChange={(e) => setCreditAmount(Number(e.target.value))}
                  className="w-full bg-[var(--paper)] border border-[var(--line)] rounded px-3 py-2 font-mono text-[var(--ink)]"
                  required
                />
                <span className="text-[12px] text-[var(--muted)] font-mono block mt-1">
                  Maximum allowable credit: {formatCurrency(currentTrip.pricing.totalFlightPrice, currentTrip.pricing.currency)}
                </span>
              </div>

              <div>
                <label className="text-[12px] font-display uppercase font-bold text-[var(--muted)] block mb-1">
                  Internal Reason (Omitted from Client PDF):
                </label>
                <textarea
                  value={creditReason}
                  onChange={(e) => setCreditReason(e.target.value)}
                  className="w-full bg-[var(--paper)] border border-[var(--line)] rounded px-3 py-2 text-xs font-sans text-[var(--ink)]"
                  rows={3}
                  required
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--line)]">
                <button type="button" onClick={() => setIsCreditNoteModalOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Generate Credit Note
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Log Operator Offer Modal (R-018) */}
      {isLogOfferModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-[var(--ink)] m-0">Log Operator Quote Offer</h3>
              <button onClick={() => setIsLogOfferModalOpen(false)} className="text-[var(--muted)] hover:text-[var(--ink)]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleLogOfferSubmit} className="space-y-4 text-xs">
              <div>
                <label className="text-[12px] font-display uppercase font-bold text-[var(--muted)] block mb-1">
                  Operator Legal Entity:
                </label>
                <input
                  type="text"
                  value={offerOperator}
                  onChange={(e) => setOfferOperator(e.target.value)}
                  className="w-full bg-[var(--paper)] border border-[var(--line)] rounded px-3 py-2 text-xs text-[var(--ink)]"
                  required
                />
              </div>

              <div>
                <label className="text-[12px] font-display uppercase font-bold text-[var(--muted)] block mb-1">
                  Aircraft & Tail Registration:
                </label>
                <input
                  type="text"
                  value={offerAircraft}
                  onChange={(e) => setOfferAircraft(e.target.value)}
                  className="w-full bg-[var(--paper)] border border-[var(--line)] rounded px-3 py-2 text-xs text-[var(--ink)]"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[12px] font-display uppercase font-bold text-[var(--muted)] block mb-1">
                    Year of Manufacture:
                  </label>
                  <input
                    type="number"
                    value={offerYom}
                    onChange={(e) => setOfferYom(Number(e.target.value))}
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded px-3 py-2 font-mono text-[var(--ink)]"
                  />
                </div>
                <div>
                  <label className="text-[12px] font-display uppercase font-bold text-[var(--muted)] block mb-1">
                    Net Price Quote (€):
                  </label>
                  <input
                    type="number"
                    value={offerPrice}
                    onChange={(e) => setOfferPrice(Number(e.target.value))}
                    className="w-full bg-[var(--paper)] border border-[var(--line)] rounded px-3 py-2 font-mono text-[var(--ink)]"
                    required
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--line)]">
                <button type="button" onClick={() => setIsLogOfferModalOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save Operator Offer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

const docMoneyOf = (n: any, cur?: string) => {
  const c = String(cur || "EUR");
  const sym = c === "EUR" ? "€" : c === "USD" ? "$" : c === "GBP" ? "£" : `${c} `;
  return `${sym} ${(Number(n) || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

interface DocLedgerData {
  currency: string;
  invoices: any[];
  creditNotes: any[];
  /** After a booking revision: the one invoice for the new price (needed = not issued yet) */
  revisedInvoice?: { needed: boolean; amount: number; currency: string; replaces: { number: string }[]; issued?: string | null } | null;
  nextInvoiceNumber?: string;
}

/** Loads the trip's ledger (every invoice and credit note) for the Documents tab; reloadKey reloads it after an action */
function DocLedgerLoader({ tripId, booked, reloadKey = 0, onLoad }: { tripId: string; booked: boolean; reloadKey?: number; onLoad: (l: DocLedgerData | null) => void }) {
  useEffect(() => {
    if (!booked || !tripId) return;
    let alive = true;
    api.registry
      .ledger(tripId)
      .then((res) => {
        if (!alive) return;
        const d: any = res?.data || {};
        onLoad({
          currency: d.currency || "EUR",
          invoices: Array.isArray(d.invoices) ? d.invoices : [],
          creditNotes: Array.isArray(d.creditNotes) ? d.creditNotes : [],
          revisedInvoice: d.revisedInvoice || null,
          nextInvoiceNumber: d.nextInvoiceNumber || ""
        });
      })
      .catch(() => alive && onLoad(null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, booked, reloadKey]);
  return null;
}
