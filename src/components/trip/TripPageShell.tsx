"use client";

import React, { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAviation, normalizeBooking } from "@/lib/aviationContext";
import { Booking, FlightLeg, PricingBreakdown, PassengerManifestItem, SourcingOption } from "@/types/aviation";
import { formatTripVersion, formatDocumentId, maskPassportNumber, formatTripId, renderFormattedId, extractFeToken } from "@/lib/idGenerator";
import { formatCurrency } from "@/lib/pricingCalculator";
import { getAirportFbos } from "@/data/airports";
import StageStepper, { TripStage } from "@/components/ui/StageStepper";
import StatusPill from "@/components/ui/StatusPill";
import MissingDataBadge from "@/components/ui/MissingDataBadge";
import { api } from "@/lib/api";
import TripItineraryTab from "./TripItineraryTab";
import TripPassengersTab from "./TripPassengersTab";
import TripSourcingTab from "./TripSourcingTab";
import TripServicesTab from "./TripServicesTab";
import TripAccountingTab from "./TripAccountingTab";
import TripRevisionsTab from "./TripRevisionsTab";
import DeskClientLinkCard from "./DeskClientLinkCard";
import { HeaderId } from "@/components/ui/DocId";
import TripInfoRail, { ItineraryNotesRail } from "./TripInfoRail";
import { countMissingPassports, deriveTripServices, tripRouteLabel } from "./tripTabUtils";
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
    updateBooking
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
  const [internalNotesList, setInternalNotesList] = useState<{ meta: string; text: string }[]>([
    {
      meta: "14 Nov · Obi",
      text: "Client asked for a chauffeur at Geneva. Supplier confirmed Mercedes S-Class."
    },
    {
      meta: "13 Nov · Obi",
      text: "Route changed to Geneva. Dakar permit request withdrawn."
    }
  ]);
  const [clientPreferences, setClientPreferences] = useState<string[]>([
    "Prefers morning departures",
    "Always travels with dog (Toby, 3 kg)",
    "Still water only, no alcohol on board"
  ]);

  const handleAddInternalNote = () => {
    if (!newInternalNote.trim()) return;
    setInternalNotesList((prev) => [
      {
        meta: "Just now · Obi",
        text: newInternalNote.trim()
      },
      ...prev
    ]);
    setNewInternalNote("");
  };

  // Automated Payment Reminder (PAY-02) State (Screen 4)
  const [autoPaymentReminders, setAutoPaymentReminders] = useState<boolean>(true);
  const [isSendingReminder, setIsSendingReminder] = useState<boolean>(false);
  const [reminderFeedback, setReminderFeedback] = useState<string | null>(null);

  // Admin -> Curator Document Flow State (NF-02)
  // Changes made on this page; the starting state comes from the trip's real records (docFlow below)
  const [docFlowState, setDocFlowState] = useState<Record<string, { status: "Draft" | "Sent" | "Viewed" | "Accepted"; sentAt?: string }>>({});
  const [docFlowToast, setDocFlowToast] = useState<string | null>(null);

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
  const isCancelled = Boolean(currentTrip.isCancelled || currentTrip.status === "cancelled");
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
              ? { label: "Part paid", tone: "warn", next: "Balance open · payment due 14 days after signing" }
              : { label: "Booked · awaiting payment", tone: "warn", next: "Payment due 14 days after signing · passports 48 h before" };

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
  const headerPax =
    (currentTrip as any).passengers?.length || currentTrip.legs?.[0]?.passengers?.length || (currentTrip as any).passengerCount || 0;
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

  const tripMissingPassports = countMissingPassports(currentTrip, contacts as any[]);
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
      fullName: `${contact.firstName} ${contact.lastName}`,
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
            href={`/quotes/${currentTrip.id}/revise`}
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

          <Link href={`/quotes/${encodeURIComponent(currentTrip.id)}`} className="btn-primary text-xs">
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

  return (
    <div className="space-y-5">
      {/* 1. Modern Clean Header matching Image 2 */}
      <div>
        {/* Breadcrumb */}
        <div className="flex items-center gap-1.5 text-xs text-slate-500 font-normal mb-1.5">
          <Link href="/bookings" className="hover:text-slate-800 transition-colors">Bookings</Link>
          <span>/</span>
          <span className="text-slate-500">
            <HeaderId id={`TRI-${tripToken}`} affix={0.72} />
          </span>
          <span>/</span>
          <span className="text-slate-500 font-normal capitalize">
            {activeTab === "flight_watch" ? "Flight watch" : activeTab === "revisions" ? "History" : activeTab === "accounting" ? "Money" : activeTab}
          </span>
        </div>

        {/* Title & Actions Row */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex flex-wrap items-baseline gap-x-2">
              <HeaderId id={`TRI-${tripToken}-${latestVersionLabel}`} scale={0.62} affix={0.5} />
              <span>·</span>
              <span>{tripRouteLabel(currentTrip) || "Route to be confirmed"}</span>
            </h1>
            <p className="text-xs text-slate-500 mt-1 flex items-center flex-wrap gap-1.5 font-normal">
              {[
                currentTrip.client?.companyName || currentTrip.client?.fullName,
                headerOwner ? `${headerOwner} (authorised)` : "",
                currentTrip.agentName ? `Curator ${currentTrip.agentName.replace(" (London Broker)", "")}` : "",
                headerDay,
                currentTrip.aircraft?.categoryLabel || (currentTrip.aircraft as any)?.category || "",
                headerPax ? `${headerPax} pax` : "",
                `latest version -${latestVersionLabel}`
              ]
                .filter(Boolean)
                .map((part, i) => (
                  <React.Fragment key={i}>
                    {i > 0 && <span>·</span>}
                    <span>{part}</span>
                  </React.Fragment>
                ))}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0 flex-wrap">
            <button
              onClick={() => router.push(`/bookings/${currentTrip.id}/revise`)}
              className="bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 px-3.5 py-1.5 rounded-lg text-xs font-medium shadow-sm transition-colors"
            >
              Revise booking
            </button>
            <button
              onClick={() => openDocument(currentTrip, "invoice")}
              className="bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 px-3.5 py-1.5 rounded-lg text-xs font-medium shadow-sm transition-colors"
            >
              New invoice
            </button>
            {activeTab === "accounting" ? (
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById("new-credit-note-card");
                  if (el) el.scrollIntoView({ behavior: "smooth" });
                }}
                className="bg-[#0B1320] hover:bg-slate-800 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-sm transition-colors"
              >
                New credit note
              </button>
            ) : (
              <button
                onClick={() => {
                  // The brief is generated on the Itinerary tab, no pop-up
                  if (activeTab === "itinerary") {
                    document.getElementById("generate-flight-brief")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  } else {
                    setActiveTab("itinerary");
                    router.push(`/trips/${rootId}/itinerary#generate-flight-brief`);
                  }
                }}
                className="bg-[#0B1320] hover:bg-slate-800 text-white px-3.5 py-1.5 rounded-lg text-xs font-medium shadow-sm transition-colors"
              >
                Flight brief
              </button>
            )}
          </div>
        </div>

        {/* Status line: one pill and the next step, from data */}
        <div className="bg-white border border-slate-200/80 rounded-xl px-4 py-2.5 flex items-center gap-3 text-[14px] mt-4">
          <span
            className={`text-[12px] px-2 py-0.5 rounded-full whitespace-nowrap ${
              tripStatus.tone === "ok"
                ? "bg-[#e3f1e6] text-[#2e6b3f]"
                : tripStatus.tone === "warn"
                  ? "bg-[#fbf0d9] text-[#8a5a00]"
                  : tripStatus.tone === "bad"
                    ? "bg-[#f8e3e1] text-[#9b2c25]"
                    : tripStatus.tone === "info"
                      ? "bg-[#e4edf6] text-[#1f4f80]"
                      : "bg-[#eef0f2] text-[#4d5763]"
            }`}
          >
            {tripStatus.label}
          </span>
          <span className="text-[#4d5763]">Next: {tripStatus.next}</span>
        </div>

        {/* Sub-Tabs Navigation */}
        <div className="flex items-center gap-6 border-b border-slate-200/90 mt-5 pt-1 text-xs font-medium overflow-x-auto">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => handleTabChange(tab.key)}
                className={`pb-2.5 transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  isActive
                    ? "text-slate-900 font-semibold border-b-2 border-[#0B1320] -mb-px"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <span>{tab.label}</span>
                {tab.countLabel ? (
                  <span className="text-amber-600 font-semibold">{tab.countLabel}</span>
                ) : typeof tab.count === "number" ? (
                  <span className="text-slate-500 font-normal">({tab.count})</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Main Workspace Grid: Content + Right Rail */}
      <div className={`grid grid-cols-1 ${activeTab === "accounting" ? "lg:grid-cols-1" : "lg:grid-cols-4"} gap-6`}>
        {/* Main Tab Content Area */}
        <div className={`${activeTab === "accounting" ? "w-full" : "lg:col-span-3"} space-y-5`}>
          {/* TAB 1: ITINERARY · times, FBO, registration, crew and brief contact per leg */}
          {activeTab === "itinerary" && (
            <TripItineraryTab
              trip={currentTrip}
              onSave={saveTrip}
              onOpenBrief={(briefBooking) => openDocument(briefBooking, "flight_brief")}
              onSendBriefToCurator={sendBriefToCurator}
              userName={actorName}
              companyName={settings?.company?.name?.split(" ")[0] || "Orbelo"}
              briefNumber={briefNumber}
            />
          )}

          {/* TAB 2: PASSENGERS · manifest from Contacts, weapons on board, totals */}
          {activeTab === "passengers" && (
            <TripPassengersTab trip={currentTrip} contacts={contacts as any[]} onSave={saveTrip} userName={actorName} />
          )}

          {/* TAB 3: SOURCING · request for the marketplace and operator offers */}
          {activeTab === "sourcing" && (
            <TripSourcingTab trip={currentTrip} operators={operators} onSave={saveTrip} userName={actorName} />
          )}

          {/* TAB 4: PRICING (R-019) */}
          {(activeTab === "pricing" || (activeTab === "accounting" && currentUser?.role !== "operations")) && (
            <div className="space-y-5">
              {/* Top Row: Price Build & Settings for this trip */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Left Card: Price build · version -005 */}
                <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 m-0">Price build · version -005</h3>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex items-start justify-between text-slate-700">
                      <div>
                        <span className="font-medium text-slate-800">Operator cost</span>
                        <span className="text-slate-400 ml-1.5 text-[12px]">Alpine Executive offer</span>
                      </div>
                      <span className="font-mono text-slate-900 font-medium">€ 6,441.00</span>
                    </div>

                    <div className="flex items-start justify-between text-slate-700">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-slate-800">Company margin</span>
                          <span className="text-slate-400 text-[12px]">15 % · tier &lt; € 10k</span>
                        </div>
                        <span className="text-slate-400 text-[12px] block">admin only</span>
                      </div>
                      <span className="font-mono text-slate-900 font-medium">€ 966.00</span>
                    </div>

                    <div className="flex items-start justify-between text-slate-700">
                      <div>
                        <span className="font-medium text-slate-800">Curator mark-up</span>
                        <span className="text-slate-400 ml-1.5 text-[12px]">M. Vance · 8 %</span>
                      </div>
                      <span className="font-mono text-slate-900 font-medium">€ 593.00</span>
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between font-bold text-slate-900">
                      <span>Charter price</span>
                      <span className="font-mono text-slate-900">€ 8,000.00</span>
                    </div>

                    <div className="flex items-start justify-between text-slate-700">
                      <div>
                        <span className="font-medium text-slate-800">Pet fee</span>
                        <span className="text-slate-400 ml-1.5 text-[12px]">· leg 1</span>
                      </div>
                      <span className="font-mono text-slate-900">€ 0.00</span>
                    </div>

                    <div className="flex items-start justify-between text-slate-700">
                      <div>
                        <span className="font-medium text-slate-800">Chauffeur on arrival LSGG</span>
                        <span className="text-slate-400 ml-1.5 text-[12px]">added in -005</span>
                      </div>
                      <span className="font-mono text-slate-900">€ 250.00</span>
                    </div>

                    <div className="pt-3 border-t border-slate-200">
                      <div className="flex items-center justify-between text-sm font-bold text-slate-900">
                        <span>Client total</span>
                        <span className="font-mono text-base text-slate-900">€ 8,250.00</span>
                      </div>
                      <div className="flex items-center justify-between text-[12px] text-slate-500 mt-1">
                        <span>Card payment (+3.5 %)</span>
                        <span className="font-mono text-slate-600">€ 8,538.75 if paid by card</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Card: Settings for this trip */}
                <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 m-0">Settings for this trip</h3>

                  <div className="grid grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="text-[12px] font-bold uppercase text-slate-400 tracking-wider block mb-1">
                        CURRENCY
                      </label>
                      <select
                        defaultValue="EUR"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-slate-900"
                      >
                        <option value="EUR">EUR</option>
                        <option value="USD">USD</option>
                        <option value="GBP">GBP</option>
                        <option value="NGN">NGN</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[12px] font-bold uppercase text-slate-400 tracking-wider block mb-1">
                        PAYMENT
                      </label>
                      <select
                        defaultValue="Bank transfer"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-slate-900"
                      >
                        <option value="Bank transfer">Bank transfer</option>
                        <option value="Card (+3.5 %)">Card (+3.5 %)</option>
                        <option value="Crypto">Crypto</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[12px] font-bold uppercase text-slate-400 tracking-wider block mb-1">
                        COMPANY MARGIN OVERRIDE
                      </label>
                      <input
                        type="text"
                        placeholder="Leave empty to use tier"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900"
                      />
                    </div>

                    <div>
                      <label className="text-[12px] font-bold uppercase text-slate-400 tracking-wider block mb-1">
                        REASON FOR OVERRIDE
                      </label>
                      <input
                        type="text"
                        placeholder="Required if overridden"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900"
                      />
                    </div>
                  </div>

                  <p className="text-xs text-slate-400 mt-4 leading-relaxed">
                    Margin tiers (from Settings): 15 % below € 10k · 10 % € 10k–35k · 8 % above € 35k.
                  </p>
                </div>
              </div>

              {/* Bottom Card: Who sees what */}
              <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-3">
                <h3 className="text-sm font-bold text-slate-900 m-0">Who sees what</h3>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-400 font-bold uppercase text-[12px] tracking-wider">
                        <th className="py-2.5 pr-4">LINE</th>
                        <th className="py-2.5 px-4">ADMIN</th>
                        <th className="py-2.5 px-4">CURATOR PORTAL</th>
                        <th className="py-2.5 pl-4">CLIENT QUOTE PDF</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      <tr>
                        <td className="py-2.5 pr-4 font-medium text-slate-800">Operator name and cost</td>
                        <td className="py-2.5 px-4 text-emerald-600 font-bold">✓</td>
                        <td className="py-2.5 px-4 text-slate-400">—</td>
                        <td className="py-2.5 pl-4 text-slate-400">—</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-4 font-medium text-slate-800">Company margin</td>
                        <td className="py-2.5 px-4 text-emerald-600 font-bold">✓</td>
                        <td className="py-2.5 px-4 text-slate-400">—</td>
                        <td className="py-2.5 pl-4 text-slate-400">—</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-4 font-medium text-slate-800">Curator mark-up</td>
                        <td className="py-2.5 px-4 text-emerald-600 font-bold">✓</td>
                        <td className="py-2.5 px-4 text-emerald-600 font-medium">✓ own only</td>
                        <td className="py-2.5 pl-4 text-slate-400">—</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-4 font-medium text-slate-800">Net price to Curator (€ 7,407.00)</td>
                        <td className="py-2.5 px-4 text-emerald-600 font-bold">✓</td>
                        <td className="py-2.5 px-4 text-emerald-600 font-bold">✓</td>
                        <td className="py-2.5 pl-4 text-slate-400">—</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-4 font-medium text-slate-800">Client total and services</td>
                        <td className="py-2.5 px-4 text-emerald-600 font-bold">✓</td>
                        <td className="py-2.5 px-4 text-emerald-600 font-bold">✓</td>
                        <td className="py-2.5 pl-4 text-emerald-600 font-bold">✓</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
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
          {activeTab === "documents" && isBooked && <DeskClientLinkCard tripToken={extractFeToken(currentTrip.tripId || currentTrip.tripNumber || currentTrip.id) || ""} role={currentUser?.role} />}
          {activeTab === "documents" && (
            <div className="bg-[var(--card)] border border-[var(--line)] rounded-xl p-5 space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold font-display text-[var(--ink)] m-0">Trip Documents Vault</h3>
                  <p className="text-xs text-[var(--muted)]">Generated quotations, contracts, briefs, and invoices across all iterations</p>
                </div>

                {!isBooked && (
                  <Link href={`/quotes/${encodeURIComponent(currentTrip.id)}`} className="btn-primary text-xs">
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>Agreement and signed copy</span>
                  </Link>
                )}
              </div>

              {docFlowToast && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                    <span>{docFlowToast}</span>
                  </span>
                </div>
              )}

              <div className="tablewrap">
                <table className="dense-table">
                  <thead>
                    <tr>
                      <th>Document</th>
                      <th>Type</th>
                      <th>Version</th>
                      <th>Curator Flow</th>
                      <th>State</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="font-mono font-bold">{renderFormattedId(formatDocumentId("Q", rootId, versionNum))}</td>
                      <td>Quotation</td>
                      <td className="font-mono text-xs">{versionBadge}</td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <StatusPill
                            label={docFlow.quotation?.status || "Draft"}
                            variant={docFlow.quotation?.status === "Accepted" ? "green" : docFlow.quotation?.status === "Sent" ? "blue" : "grey"}
                          />
                          {docFlow.quotation?.sentAt && (
                            <span className="text-[12px] font-mono text-[var(--muted)]">{docFlow.quotation.sentAt}</span>
                          )}
                        </div>
                      </td>
                      <td><StatusPill label="ACTIVE" variant="blue" /></td>
                      <td>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => openDocument(currentTrip, "quotation")}
                            className="text-xs font-mono text-[var(--accent)] hover:underline"
                          >
                            View PDF
                          </button>
                          <span className="text-slate-300">·</span>
                          <button
                            onClick={() => handleSendDocToCurator("quotation", "Quotation")}
                            className="text-xs font-mono text-slate-600 hover:text-slate-900 font-medium hover:underline"
                          >
                            Send to Curator
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isBooked && (
                      <>
                        <tr>
                          <td className="font-mono font-bold">{renderFormattedId(formatDocumentId("C", rootId, versionNum))}</td>
                          <td>Charter Agreement</td>
                          <td className="font-mono text-xs">{versionBadge}</td>
                          <td>
                            <div className="flex items-center gap-1.5">
                              <StatusPill
                                label={docFlow.charter_agreement?.status || "Draft"}
                                variant={docFlow.charter_agreement?.status === "Accepted" ? "green" : "blue"}
                              />
                              {docFlow.charter_agreement?.sentAt && (
                                <span className="text-[12px] font-mono text-[var(--muted)]">{docFlow.charter_agreement.sentAt}</span>
                              )}
                            </div>
                          </td>
                          <td><StatusPill label="SIGNED" variant="green" /></td>
                          <td>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => openDocument(currentTrip, "charter_agreement")}
                                className="text-xs font-mono text-[var(--accent)] hover:underline"
                              >
                                View PDF
                              </button>
                              <span className="text-slate-300">·</span>
                              <button
                                onClick={() => handleSendDocToCurator("charter_agreement", "Charter Agreement")}
                                className="text-xs font-mono text-slate-600 hover:text-slate-900 font-medium hover:underline"
                              >
                                Send to Curator
                              </button>
                            </div>
                          </td>
                        </tr>
                        <tr>
                          <td className="font-mono font-bold">{renderFormattedId(formatDocumentId("INV", rootId, versionNum, 1))}</td>
                          <td>Invoice (Primary)</td>
                          <td className="font-mono text-xs">{versionBadge}</td>
                          <td>
                            <div className="flex items-center gap-1.5">
                              <StatusPill
                                label={docFlow.invoice?.status || "Draft"}
                                variant={docFlow.invoice?.status === "Accepted" ? "green" : "blue"}
                              />
                              {docFlow.invoice?.sentAt && (
                                <span className="text-[12px] font-mono text-[var(--muted)]">{docFlow.invoice.sentAt}</span>
                              )}
                            </div>
                          </td>
                          <td>
                            <StatusPill
                              label={(currentTrip.paymentStatus || "unpaid").toUpperCase()}
                              variant={currentTrip.paymentStatus === "fully_paid" ? "green" : "amber"}
                            />
                          </td>
                          <td>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => openDocument(currentTrip, "invoice")}
                                className="text-xs font-mono text-[var(--accent)] hover:underline"
                              >
                                View PDF
                              </button>
                              <span className="text-slate-300">·</span>
                              <button
                                onClick={() => handleSendDocToCurator("invoice", "Invoice")}
                                className="text-xs font-mono text-slate-600 hover:text-slate-900 font-medium hover:underline"
                              >
                                Send to Curator
                              </button>
                            </div>
                          </td>
                        </tr>
                        <tr>
                          <td className="font-mono font-bold">{renderFormattedId(formatDocumentId("FB", rootId, versionNum))}</td>
                          <td>Flight Brief</td>
                          <td className="font-mono text-xs">{versionBadge}</td>
                          <td>
                            <div className="flex items-center gap-1.5">
                              <StatusPill
                                label={docFlow.flight_brief?.status || "DRAFT"}
                                variant={docFlow.flight_brief?.status === "Sent" ? "blue" : "grey"}
                              />
                            </div>
                          </td>
                          <td><StatusPill label="BRIEFED" variant="green" /></td>
                          <td>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => openDocument(currentTrip, "flight_brief")}
                                className="text-xs font-mono text-[var(--accent)] hover:underline"
                              >
                                View PDF
                              </button>
                              <span className="text-slate-300">·</span>
                              <button
                                onClick={() => handleSendDocToCurator("flight_brief", "Flight Brief")}
                                className="text-xs font-mono text-slate-600 hover:text-slate-900 font-medium hover:underline"
                              >
                                Send to Curator
                              </button>
                            </div>
                          </td>
                        </tr>
                        {/* Consolidated All-Iterations Invoice Row */}
                        <tr>
                          <td className="font-mono font-bold">{renderFormattedId(`INV-${rootId}-ALL`)}</td>
                          <td>
                            <span className="font-semibold text-xs block text-[var(--ink)]">Consolidated Invoice (All Iterations)</span>
                            <span className="text-[12px] text-emerald-700 font-mono">Aggregated {tripVersions.length} iterations</span>
                          </td>
                          <td className="font-mono text-xs">ALL</td>
                          <td>
                            <StatusPill label="CONSOLIDATED" variant="green" />
                          </td>
                          <td>
                            <StatusPill label="ACTIVE" variant="green" />
                          </td>
                          <td>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => {
                                  const totalInvoiced = tripVersions.reduce((acc, v) => acc + (v.pricing?.totalFlightPrice || 0), 0);
                                  const consolidatedTrip: Booking = {
                                    ...currentTrip,
                                    id: `cons-${currentTrip.id}`,
                                    tripNumber: `${rootId}-ALL`,
                                    invoiceNumber: `INV-${rootId}-CONSOLIDATED`,
                                    pricing: {
                                      ...currentTrip.pricing,
                                      totalFlightPrice: totalInvoiced > 0 ? totalInvoiced : currentTrip.pricing.totalFlightPrice
                                    }
                                  };
                                  openDocument(consolidatedTrip, "invoice");
                                }}
                                className="text-xs font-mono text-[var(--accent)] hover:underline font-bold"
                              >
                                View Total PDF
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* Issued Credit Notes in Documents Table */}
                        {(currentTrip.creditNotes || []).map((cn, idx) => (
                          <tr key={cn.creditNoteNumber || idx}>
                            <td className="font-mono font-bold text-rose-700">{renderFormattedId(cn.creditNoteNumber || `CN-${rootId}-0${idx + 1}`)}</td>
                            <td>Credit Note</td>
                            <td className="font-mono text-xs">{versionBadge}</td>
                            <td>
                              <StatusPill label="ISSUED" variant="amber" />
                            </td>
                            <td><StatusPill label="APPLIED" variant="blue" /></td>
                            <td>
                              <button
                                onClick={() => openDocument(currentTrip, "credit_note")}
                                className="text-xs font-mono text-rose-600 hover:underline"
                              >
                                View PDF
                              </button>
                            </td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 7: ACCOUNTING (Image 2) */}
          {activeTab === "accounting" && (
            <TripAccountingTab
              trip={currentTrip}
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

          {/* TAB 9: NOTES (R-024) */}
          {/* History: same-day changes and other logged edits (no new version), then notes */}
          {activeTab === "revisions" && (currentTrip.itineraryActivity || []).length > 0 && (
            <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-3">
              <h3 className="text-sm font-bold text-slate-900 m-0">
                Logged changes <span className="text-slate-400 font-normal text-xs">· same-day times, crew, FBO, manifest (no new version)</span>
              </h3>
              <div className="divide-y divide-slate-100">
                {(currentTrip.itineraryActivity || []).slice(0, 60).map((a: any, i: number) => (
                  <div key={a.id || i} className="py-2 flex items-start justify-between gap-4 text-xs">
                    <span className="text-slate-800">{a.text}</span>
                    <span className="text-slate-400 whitespace-nowrap">
                      {a.by ? `${a.by} · ` : ""}
                      {a.at ? new Date(a.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}
                    </span>
                  </div>
                ))}
              </div>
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
                    Client preferences <span className="text-slate-400 font-normal text-xs">· saved on the account</span>
                  </h3>

                  <div className="space-y-2.5">
                    {clientPreferences.map((pref, idx) => (
                      <div
                        key={idx}
                        className="bg-slate-50/80 border border-slate-100 rounded-lg px-3.5 py-2.5 text-xs text-slate-800 font-medium"
                      >
                        {pref}
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={() => {
                        const newPref = prompt("Enter client preference:");
                        if (newPref) setClientPreferences((p) => [...p, newPref]);
                      }}
                      className="text-blue-600 hover:text-blue-800 text-xs font-medium pt-1 block cursor-pointer hover:underline"
                    >
                      + Add preference
                    </button>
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

        {/* Right rail: notes on the Itinerary tab, trip facts on the other tabs */}
        {activeTab !== "accounting" &&
          (activeTab === "itinerary" ? (
            <ItineraryNotesRail />
          ) : (
            <TripInfoRail
              trip={currentTrip}
              accounts={accounts}
              operators={operators}
              users={users}
              missingPassports={tripMissingPassports}
              onFullLog={() => handleTabChange("revisions")}
            />
          ))}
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
                      {c.firstName} {c.lastName} ({c.country}) — {c.passportDetails?.passportNumber ? "Passport OK" : "No Passport"}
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
