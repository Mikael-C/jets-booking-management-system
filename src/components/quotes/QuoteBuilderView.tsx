"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { estimateLegMinutes, fmtDuration, legTiming, quoteNo as docQuoteNo, agreementNo as docAgreementNo, serviceRows as docServiceRows } from "@/lib/documentData";
import { fbosFor } from "@/components/trip/tripTabUtils";
import { HeaderId } from "@/components/ui/DocId";
import { toast } from "@/components/ui/Toaster";
import { api } from "@/lib/api";
import QuotationDoc from "@/components/documents/QuotationDoc";
import CharterAgreementDoc from "@/components/documents/CharterAgreementDoc";
import { downloadDocumentAsPdf } from "@/lib/pdfExporter";
import { computeTaxes, summarizeTaxes, countryOf, type TaxRule, type TaxableLine } from "@/lib/taxes";
import { priceTrip, parseOverride, pctOf, DEFAULT_EXEMPT_WORDINGS, charterPriceFromTransfer, type MarginOverride, type ServiceLineIn, type FeeLineIn } from "@/lib/priceEngine";
import { useRouter, useSearchParams } from "next/navigation";
import { useAviation } from "@/lib/aviationContext";
import { Booking, FlightLeg, TripType, Aircraft, OperatorRecord, TripServiceItem } from "@/types/aviation";
import { generateTripRootId, formatTripVersion, extractFeToken, pad3, getLinkedIds } from "@/lib/idGenerator";
import { formatCurrency } from "@/lib/pricingCalculator";
import { fleetData } from "@/data/fleet";
import { airportsData, findAirportByCode } from "@/data/airports";
import AirportSearchSelect from "@/components/common/AirportSearchSelect";
import AircraftSearchSelect from "@/components/common/AircraftSearchSelect";
import type { PricedOptionRow } from "@/components/quotes/QuoteOptionsPanel";
import { Ref } from "@/components/ui/proto";
import { priceOption, optionProblems, blankOption, OPTION_LETTERS, round2 as r2, type OptionLetter, type QuoteOption } from "@/lib/quoteOptions";
import AirportInput from "@/components/quotes/AirportInput";
import {
  Plane,
  Building2,
  Calendar,
  Clock,
  User,
  Shield,
  CreditCard,
  Plus,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Save,
  ArrowRight,
  Info,
  DollarSign,
  ChevronDown,
  Search,
  Upload,
  Image as ImageIcon,
  UserCheck,
  X
} from "lucide-react";
import { newAccountNumber, personFullName } from "@/lib/personName";
import { findRequestAccount } from "@/lib/accountMatch";
import { CURATOR_RATE_CAP } from "@/lib/curatorRate";
import NameFields from "@/components/ui/NameFields";

export interface MultiLegItem {
  id: string;
  origin: any;
  destination: any;
  flightDate: string;
  departureTime: string;
  arrivalTime?: string;
  arrivalEdited?: boolean;
  aircraft: Aircraft;
  operatorId?: string;
  buyingPrice?: number;
  exteriorPhoto?: string;
  cabinPhoto?: string;
  cabinPhoto2?: string;
  /** Extra photos for this leg's aircraft (different aircraft per leg) */
  extraPhotos?: string[];
  yearOfMake?: number | string;
  yearOfRefurbishment?: number | string;
  seats?: number;
  smokingCabin?: boolean;
  lavatoryOnBoard?: boolean;
  lavatoryType?: "Enclosed" | "Semi-private";
}

export interface PetItem {
  id: string;
  /** legs (0-based) the pet flies on; missing = every leg */
  legs?: number[];
  name: string;
  species: string;
  breed: string;
  weightKg: number;
  travels: string;
  documents: string;
  documentNumber?: string;
  notes: string;
}

/** One passenger fee line (prototype step 5): one leg, one side of it, per passenger or flat, printed at cost */
export interface FeeRow {
  id: string;
  leg: number;
  side: "Departure" | "Arrival";
  desc: string;
  amount: number;
  how: "pax" | "flat";
}
/** A weapon declared on board (prototype step 2), ticked per leg */
export interface WeaponItem {
  id: string;
  type: string;
  count: number;
  clearance: "Not yet declared" | "Pending" | "Cleared";
  permit: string;
  legs?: number[];
}
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const newPetRow = (): PetItem => ({
  id: `pet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: "",
  species: "Dog",
  breed: "",
  weightKg: 8,
  travels: "In cabin, in carrier",
  documents: "EU pet passport",
  documentNumber: "",
  notes: ""
});

const parseDateToIso = (dateStr?: string, fallback = "2026-11-24"): string => {
  if (!dateStr) return fallback;
  const trimmed = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/(\d{1,2})\s+([A-Za-z]{3})(?:\s+(\d{4}))?/);
  if (match) {
    const day = match[1].padStart(2, "0");
    const months: Record<string, string> = {
      jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
      jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12"
    };
    const mon = months[match[2].toLowerCase()] || "11";
    const year = match[3] || "2026";
    return `${year}-${mon}-${day}`;
  }
  const parsed = Date.parse(trimmed);
  if (!isNaN(parsed)) {
    return new Date(parsed).toISOString().split("T")[0];
  }
  return fallback;
};

const parseTimeToLocal = (timeStr?: string, fallback = "08:30"): string => {
  if (!timeStr) return fallback;
  const match = timeStr.match(/(\d{1,2}:\d{2})/);
  return match ? match[1] : fallback;
};

// ===== Shared bits for the step layout (designs: 01 Client, 04a Operator search, 06 Price) =====
const QB_STEP_LABELS: Record<string, string> = {
  "01": "01 Client",
  "02": "02 Itinerary",
  "03": "03 Passengers",
  "04": "04 Legs, operators and aircraft",
  "04a": "04a Operator search and new operator",
  "05": "05 Services",
  "06": "06 Price"
};

// The seven stages of the builder (design), and the steps each one holds
const QB_STAGES: { n: number; label: string }[] = [
  { n: 1, label: "Client" },
  { n: 2, label: "Legs and passengers" },
  { n: 3, label: "Aircraft and options" },
  { n: 4, label: "Services" },
  { n: 5, label: "Passenger fees" },
  { n: 6, label: "Price" },
  { n: 7, label: "Review and send" }
];

const NEW_OPERATOR_DRAFT_ID = "__new-operator-draft__";

const NEW_OPERATOR_DOCUMENTS = [
  "AOC",
  "Operations specs",
  "Aircraft on AOC",
  "Insurance ≥ €25m",
  "Airworthiness",
  "Crew licences",
  "Safety audit",
  "Sanctions check",
  "Framework agreement"
];

const AOC_AUTHORITIES: { label: string; code: string }[] = [
  { label: "UK CAA · United Kingdom", code: "GB" },
  { label: "NCAA · Nigeria", code: "NG" },
  { label: "Austro Control · Austria", code: "AT" },
  { label: "FOCA · Switzerland", code: "CH" },
  { label: "DGAC · France", code: "FR" },
  { label: "LBA · Germany", code: "DE" },
  { label: "ENAC · Italy", code: "IT" },
  { label: "AESA · Spain", code: "ES" },
  { label: "ANAC · Portugal", code: "PT" },
  { label: "TM-CAD · Malta", code: "MT" },
  { label: "IAA · Ireland", code: "IE" },
  { label: "ILT · Netherlands", code: "NL" },
  { label: "HCAA · Greece", code: "GR" },
  { label: "IoM CAA · Isle of Man", code: "IM" },
  { label: "GCAA · United Arab Emirates", code: "AE" },
  { label: "GACA · Saudi Arabia", code: "SA" },
  { label: "QCAA · Qatar", code: "QA" },
  { label: "GCAA · Ghana", code: "GH" },
  { label: "KCAA · Kenya", code: "KE" },
  { label: "SACAA · South Africa", code: "ZA" },
  { label: "FAA · United States", code: "US" },
  { label: "TCCA · Canada", code: "CA" },
  { label: "Other authority", code: "" }
];

// ICAO location prefix → ISO country code (for the country hint next to an operator)
const ICAO_PREFIX_COUNTRY: Record<string, string> = {
  DN: "NG", LO: "AT", EG: "GB", LS: "CH", LF: "FR", LM: "MT", LE: "ES", LI: "IT", ED: "DE", ET: "DE",
  OM: "AE", EH: "NL", EB: "BE", LP: "PT", LG: "GR", OE: "SA", OT: "QA", LN: "MC", FA: "ZA", HK: "KE",
  DG: "GH", OB: "BH", OK: "KW", EI: "IE", ES: "SE", EN: "NO", EK: "DK", EF: "FI", LK: "CZ", EP: "PL",
  LH: "HU", LT: "TR", LL: "IL", HE: "EG", GM: "MA", DA: "DZ", DT: "TN", EL: "LU", LJ: "SI", LD: "HR",
  LY: "RS", LR: "RO", LB: "BG", UU: "RU", WS: "SG", VH: "HK", RJ: "JP", CY: "CA", EY: "LT", EV: "LV", EE: "EE"
};

const AIRCRAFT_CATEGORY_SHORT: Record<string, string> = {
  turboprop: "Turboprop",
  piston: "Piston",
  "entry-level": "Very light",
  light: "Light jet",
  "super-light": "Super light jet",
  midsize: "Midsize jet",
  "super-midsize": "Super midsize",
  heavy: "Heavy jet",
  large: "Large jet",
  "ultra-long-range": "Ultra long range",
  "vip-airliner": "VIP airliner"
};

const getOperatorCountryCode = (op: OperatorRecord): string => {
  const authority = (op.aocAuthority || "").toLowerCase();
  const byAuthority = AOC_AUTHORITIES.find((a) => {
    if (!a.code) return false;
    const [abbr, country] = a.label.toLowerCase().split(" · ");
    return authority.includes(country) || (abbr.length > 2 && authority.includes(abbr));
  });
  if (byAuthority) return byAuthority.code;
  const icao = (op.baseIcao || "").toUpperCase();
  if (icao.startsWith("K")) return "US";
  return ICAO_PREFIX_COUNTRY[icao.slice(0, 2)] || "—";
};

// Ranks aircraft for a typed model: 0 exact, 1 starts-with, 2 contains, 3 similar name
const rankAircraftForQuery = (aircraft: Aircraft, rawQuery: string): number => {
  const q = rawQuery.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return -1;
  const name = aircraft.name.toLowerCase();
  const model = aircraft.manufacturer && name.startsWith(aircraft.manufacturer.toLowerCase())
    ? name.slice(aircraft.manufacturer.length).trim()
    : name.split(" ").slice(1).join(" ");
  if (name === q || model === q) return 0;
  if (name.startsWith(q) || model.startsWith(q)) return 1;
  if (name.includes(q)) return 2;
  const words = q.split(" ").filter((w) => w.length >= 3 && /[a-z]/.test(w));
  if (words.some((w) => name.includes(w))) return 3;
  return -1;
};

function IdMark({ id, large = false }: { id?: string; large?: boolean }) {
  // Same style as every heading: small prefix and version, bold trip code
  return <HeaderId id={id} affix={large ? 0.52 : 0.72} />;
}

interface QuoteBuilderProps {
  reviseTripId?: string;
  fromRequestId?: string;
  mode?: "quote" | "booking";
  /** Guided booking revision (build pack §7 F9): what is changing; only that part opens */
  revisionChange?: "date" | "aircraft" | "services" | "fees";
}

// What happens when a booking revision is saved, per kind of change (build pack §7 F9)
const REVISION_EFFECTS: Record<string, { title: string; stage: number; recheck: boolean; lines: string[] }> = {
  date: {
    title: "Date or route",
    stage: 2,
    recheck: true,
    lines: ["New version of the trip", "Revised charter agreement and a new flight brief", "Price difference invoiced or credited, if any", "The Curator is told in the thread with the new tag", "The client acknowledges online with one click", "The client trip page updates"]
  },
  aircraft: {
    title: "Aircraft or operator",
    stage: 3,
    recheck: true,
    lines: ["New version of the trip", "Revised charter agreement and a new flight brief", "Supplementary invoice or credit note for the difference", "The Curator is told in the thread with the new tag", "The client acknowledges online", "The client trip page updates"]
  },
  services: {
    title: "Add or remove services",
    stage: 4,
    recheck: false,
    lines: ["New version of the trip", "Revised charter agreement: the client signs it (the Curator gets the signing link)", "Supplementary invoice INV-…-v-1 or credit note CN-…-v-1 for the difference; issued invoices stay as they are", "The Curator is told in the thread with the new tag", "The client trip page updates"]
  },
  fees: {
    title: "Passenger fees",
    stage: 5,
    recheck: false,
    lines: ["New version when the amount changes", "Supplementary invoice or credit note for the difference", "The Curator is told in the thread with the new tag"]
  }
};

// The aircraft a Curator asked for: by model name first, then by category
const REQUEST_CATEGORY_TO_FLEET: Record<string, string> = {
  light: "light",
  midsize: "midsize",
  "super-midsize": "super-midsize",
  super_midsize: "super-midsize",
  large: "heavy",
  heavy: "heavy",
  "ultra-long-range": "ultra-long-range",
  ultra_long_range: "ultra-long-range"
};
function matchRequestAircraft(model?: string, category?: string, categoryLabel?: string): Aircraft | undefined {
  const m = String(model || "").toLowerCase().trim();
  if (m) {
    const byName = fleetData.find((a) => a.name.toLowerCase() === m) ||
      fleetData.find((a) => a.name.toLowerCase().includes(m) || m.includes(a.name.toLowerCase()));
    if (byName) return byName;
  }
  const c = String(category || "").toLowerCase().replace(/\s+/g, "-");
  const fleetCat = REQUEST_CATEGORY_TO_FLEET[c] || (categoryLabel ? REQUEST_CATEGORY_TO_FLEET[String(categoryLabel).toLowerCase().replace(/\s+/g, "-")] : undefined) || c;
  const byCat = fleetData.find((a) => String(a.category).toLowerCase() === fleetCat);
  if (byCat && m) return { ...byCat, name: model as string };
  return byCat;
}

/** An airport not chosen yet (a new quote starts with no route) */
const BLANK_AIRPORT: any = { icao: "", iata: "", name: "", city: "", country: "", lat: 0, lng: 0, lon: 0 };
/** No aircraft chosen yet (never a sample aircraft on a new quote or a request) */
const BLANK_AIRCRAFT: Aircraft = { ...fleetData[0], id: "", name: "", manufacturer: "", categoryLabel: "", registration: "", passengers: 0, imageExterior: "", imageInterior: "" } as Aircraft;

export default function QuoteBuilderView({ reviseTripId, fromRequestId, mode, revisionChange }: QuoteBuilderProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reqId = fromRequestId || searchParams.get("fromRequest") || searchParams.get("requestId");

  const effectiveReviseId =
    reviseTripId ||
    searchParams.get("reviseQuote") ||
    searchParams.get("reviseTrip") ||
    searchParams.get("reviseTripId") ||
    searchParams.get("revise") ||
    searchParams.get("tripId") ||
    undefined;

  // A new quote with no request and no trip behind it starts empty (D-2): no client, route, dates, aircraft,
  // operator or price from another trip
  const isFreshQuote = !effectiveReviseId && !reqId;
  const effectiveMode =
    mode ||
    (searchParams.get("mode") === "booking" || searchParams.get("reviseTrip") ? "booking" : undefined);

  const {
    bookings,
    accounts,
    contacts,
    operators,
    agentRequests,
    settings,
    addBooking,
    updateAgentRequestStatus,
    sendMessage,
    addOperator,
    addAccount,
    addAuditEntry,
    updateAccount,
    currentUser,
    isBookingsLoading
  } = useAviation();

  // Find source if revising or creating from request
  const sourceTrip = useMemo(() => {
    if (!effectiveReviseId) return undefined;
    const clean = effectiveReviseId.trim().toLowerCase();
    const token = extractFeToken(effectiveReviseId);
    // 1. The exact version asked for (its id or one of its numbers)
    const exact =
      bookings.find((b) => (b.id || "").toLowerCase() === clean) ||
      bookings.find((b) =>
        [b.tripNumber, b.quoteId, b.quoteReference, b.bookingRevisionId].some((x) => String(x || "").toLowerCase() === clean)
      ) ||
      bookings.find(
        (b) => (b.id || "").toLowerCase().replace(/^booking-/i, "").replace(/^trip-/i, "") === clean.replace(/^booking-/i, "").replace(/^trip-/i, "")
      );
    if (exact) return exact;
    // 2. Only the trip code is known: the latest live version of that trip
    if (!token) return undefined;
    const family = bookings.filter((b) => {
      const bToken = extractFeToken(b.tripId || b.tripNumber || b.quoteId || b.quoteReference || b.id);
      return Boolean(bToken) && bToken!.toUpperCase() === token.toUpperCase();
    });
    if (!family.length) return undefined;
    const vm = clean.match(/-(\d{3})(?:$|[^0-9])/);
    if (vm) {
      const byVer = family.find((b) => Number(b.quoteVersion || 1) === Number(vm[1]));
      if (byVer) return byVer;
    }
    const ranked = [...family].sort(
      (a, b) =>
        Number(Boolean(a.isCancelled)) - Number(Boolean(b.isCancelled)) ||
        Number(Boolean((a as any).isDraft)) - Number(Boolean((b as any).isDraft)) ||
        (b.quoteVersion || 1) - (a.quoteVersion || 1) ||
        new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    return ranked[0];
  }, [bookings, effectiveReviseId]);

  const familyHasSignedContract = useMemo(() => {
    const signedOf = (b: any) =>
      Boolean(
        b?.isContractSigned ||
        b?.contractSignature?.signedAt ||
        b?.wetSignature?.confirmedAt ||
        (Array.isArray(b?.signedDocuments) && b.signedDocuments.some((f: any) => f?.kind === "agreement"))
      );
    if (signedOf(sourceTrip)) return true;
    const tok = extractFeToken(sourceTrip?.tripId || sourceTrip?.tripNumber || sourceTrip?.quoteId || sourceTrip?.id || effectiveReviseId || "");
    if (!tok) return false;
    return bookings.some(
      (b) => extractFeToken(b.tripId || b.tripNumber || b.quoteId || b.quoteReference || b.id) === tok && signedOf(b)
    );
  }, [sourceTrip, bookings, effectiveReviseId]);

  const isBookingRevision = useMemo(() => {
    if (!sourceTrip) return effectiveMode === "booking";
    const bookedOrSigned = Boolean(
      sourceTrip.isBooked ||
      ["booked", "confirmed", "paid", "flown", "dispatched"].includes(sourceTrip.status) ||
      sourceTrip.id.toLowerCase().startsWith("booking-")
    );
    return (effectiveMode === "booking" || bookedOrSigned) && familyHasSignedContract;
  }, [effectiveMode, sourceTrip, familyHasSignedContract]);

  const sourceRequest = useMemo(() => {
    if (!reqId) return undefined;
    const cleanReqId = reqId.trim().toLowerCase();
    return agentRequests.find(
      (r) =>
        r.id.toLowerCase() === cleanReqId ||
        (r as any)._id?.toString().toLowerCase() === cleanReqId ||
        (r as any).requestId?.toLowerCase() === cleanReqId
    );
  }, [agentRequests, reqId]);

  // Root ID and next version. Worked out from the trip being revised (or the request) whenever they
  // are known: the bookings list can load after the page, and a revision must keep its trip number.
  // A quote built from scratch gets a new trip code (FE1234); the TRI-/QUO- prefixes are added where they print
  const [fallbackRootId] = useState<string>(() => extractFeToken(generateTripRootId()) || generateTripRootId().replace(/^TRI-/i, ""));
  const rootId = useMemo<string>(() => {
    if (sourceTrip) {
      const token = extractFeToken(sourceTrip.tripId || sourceTrip.tripNumber || sourceTrip.quoteId || sourceTrip.quoteReference || sourceTrip.id);
      if (token) return token;
      const raw = sourceTrip.tripId || sourceTrip.tripNumber || sourceTrip.id;
      return raw.replace(/^booking-/i, "").replace(/^trip-/i, "").replace(/^quo-/i, "").split("-")[0].toUpperCase();
    }
    if (effectiveReviseId) {
      const token = extractFeToken(effectiveReviseId);
      if (token) return token;
    }
    // A Curator request already carries its trip number (TRI-XX000): the quote uses the same code
    const reqTrip = String((sourceRequest as any)?.tripId || (sourceRequest as any)?.quoteGroupId || "");
    if (reqTrip) {
      const token = extractFeToken(reqTrip);
      if (token) return token;
    }
    if (sourceRequest?.createdTripId) {
      const token = extractFeToken(sourceRequest.createdTripId);
      if (token) return token;
      return sourceRequest.createdTripId.replace(/^booking-/i, "").replace(/^trip-/i, "").replace(/^quo-/i, "").split("-")[0].toUpperCase();
    }
    return fallbackRootId;
  }, [sourceTrip, effectiveReviseId, sourceRequest, fallbackRootId]);

  const nextVersionNum = useMemo(() => {
    const existing = bookings.filter((b) => {
      const bToken = extractFeToken(b.tripId || b.tripNumber || b.quoteId || b.quoteReference || b.id);
      if (bToken && bToken.toUpperCase() === rootId.toUpperCase()) return true;
      const bRoot = (b.tripId || b.tripNumber || b.id)
        .replace(/^booking-/i, "")
        .replace(/^trip-/i, "")
        .replace(/^quo-/i, "")
        .split("-")[0]
        .toUpperCase();
      return bRoot === rootId.toUpperCase();
    });
    // A new quote on a trip number that already has quotes (e.g. a second quote for the same request) takes the next version
    if (!sourceTrip && existing.length === 0) return 1;
    const maxVer = existing.reduce(
      (max, b) => Math.max(max, b.quoteVersion || 1),
      sourceTrip?.quoteVersion || 1
    );
    return maxVer + 1;
  }, [bookings, rootId, sourceTrip]);

  const versionLabel = isBookingRevision
    ? formatTripVersion(rootId, nextVersionNum)
    : `QUO-${rootId}-${pad3(nextVersionNum)}`;

  const formattedQuoteId = useMemo(() => {
    const qRef = ((sourceRequest as any)?.quoteReference || "").trim();
    if (qRef) {
      return qRef.toLowerCase().startsWith("quo-") ? `quo-${qRef.slice(4)}` : `quo-${qRef}`;
    }
    const clean = versionLabel.replace(/^QUO-/i, "quo-");
    return clean.toLowerCase().startsWith("quo-") ? `quo-${clean.slice(4)}` : clean;
  }, [versionLabel, sourceRequest]);

  // Form State
  // 1. Client
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => {
    if (sourceTrip?.accountNumber) return sourceTrip.accountNumber;
    // Revising: never start on another account; the version's own client is used until it is matched
    if (effectiveReviseId) return "";
    if (sourceRequest) {
      // The client as the Curator named it (name or email); an account number alone is not trusted, and with no
      // match the desk adds the client to Accounts on step 1
      const match: any = findRequestAccount(accounts as any[], sourceRequest);
      if (match) return match.accountNumber || match.id;
    }
    return "";
  });
  const [leadPaxName, setLeadPaxName] = useState<string>(() => {
    return sourceRequest?.clientName || sourceTrip?.client.fullName || "";
  });

  // Searchable account dropdown state
  const [isAccountDropdownOpen, setIsAccountDropdownOpen] = useState(false);
  const [accountSearchQuery, setAccountSearchQuery] = useState("");
  const accountDropdownRef = React.useRef<HTMLDivElement>(null);

  // PA / Representative handling state
  const [isHandledByPa, setIsHandledByPa] = useState<boolean>(() => {
    if (sourceTrip?.isHandledByPa || sourceTrip?.client?.isHandledByPa) return true;
    return false;
  });
  const [paName, setPaName] = useState<string>(() => {
    return sourceTrip?.paName || sourceTrip?.client?.paName || "";
  });
  const [paEmail, setPaEmail] = useState<string>(() => {
    return sourceTrip?.paEmail || sourceTrip?.client?.paEmail || "";
  });
  const [paPhone, setPaPhone] = useState<string>(() => {
    return sourceTrip?.paPhone || sourceTrip?.client?.paPhone || "";
  });

    // Click outside to close account dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (accountDropdownRef.current && !accountDropdownRef.current.contains(e.target as Node)) {
        setIsAccountDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const resolveOwnerNameForAccount = (acc: any) => {
    if (!acc) return "";
    const primaryPerson = acc.authorizedPersons?.find((p: any) => p.isPrimaryAccountName);
    if (primaryPerson?.fullName) return primaryPerson.fullName;
    if (acc.preferredContactName) return acc.preferredContactName;
    if (acc.authorizedPersons?.[0]?.fullName) return acc.authorizedPersons[0].fullName;
    if (acc.accountType === "individual") return acc.name;
    return acc.name || "";
  };

  const handleSelectAccount = (acc: any) => {
    setSelectedAccountId(acc.accountNumber);
    setIsAccountDropdownOpen(false);
    setAccountSearchQuery("");
    const owner = resolveOwnerNameForAccount(acc);
    if (owner) {
      setLeadPaxName(owner);
    }
    // New account: owner and assistant are picked again from that account's people
    setOwnerPersonId("");
    setPaContactId("");
    setPaName("");
    setPaEmail("");
    setPaPhone("");
    applyAccountDefaults(acc);
  };

  // Step 01 choices saved on the account last time are used as defaults
  const applyAccountDefaults = (acc: any) => {
    const d = acc?.quoteDefaults;
    if (!d) return;
    if (d.authorisedOwnerId) {
      const person = (acc.authorizedPersons || []).find((p: any) => p.id === d.authorisedOwnerId);
      if (person) {
        setOwnerPersonId(person.id);
        if (person.fullName) setLeadPaxName(person.fullName);
      }
    }
    setIsHandledByPa(Boolean(d.isHandledByPa));
    if (d.isHandledByPa && d.assistantContactId) setPaContactId(d.assistantContactId);
    if (d.sendDocsTo) setSendDocsTo(d.sendDocsTo);
    if (d.signsAgreement) setSignsAgreement(d.signsAgreement);
  };

  const filteredAccounts = useMemo(() => {
    const q = accountSearchQuery.toLowerCase().trim();
    if (!q) return accounts;
    return accounts.filter((a) => {
      const matchName = a.name?.toLowerCase().includes(q);
      const matchNum = a.accountNumber?.toLowerCase().includes(q);
      const matchContact = a.preferredContactName?.toLowerCase().includes(q) ||
        a.authorizedPersons?.some((p) => p.fullName.toLowerCase().includes(q));
      const matchPlace =
        a.billingAddress?.toLowerCase().includes(q) || a.country?.toLowerCase().includes(q);
      return matchName || matchNum || matchContact || matchPlace;
    });
  }, [accounts, accountSearchQuery]);

  // 2. Itinerary
  const [tripType, setTripType] = useState<TripType>(() => {
    if (sourceTrip?.tripType) return sourceTrip.tripType;
    if (sourceRequest?.tripType) return sourceRequest.tripType;
    if (sourceRequest?.route?.includes("⇄") || sourceRequest?.route?.toLowerCase().includes("round")) return "round_trip";
    return isFreshQuote ? "one_way" : "round_trip";
  });
  const [originAirport, setOriginAirport] = useState<any>(() => {
    if (isFreshQuote) return { ...BLANK_AIRPORT };
    return sourceTrip?.legs[0]?.origin || findAirportByCode(sourceRequest?.originIcao || "LSGG") || airportsData[0];
  });
  const [destAirport, setDestAirport] = useState<any>(() => {
    if (isFreshQuote) return { ...BLANK_AIRPORT };
    return sourceTrip?.legs[0]?.destination || findAirportByCode(sourceRequest?.destIcao || "LFMN") || airportsData[1];
  });
  const [flightDate, setFlightDate] = useState<string>(() => {
    if (sourceTrip?.legs[0]?.flightDate) return sourceTrip.legs[0].flightDate;
    if (sourceRequest?.flightDate) return parseDateToIso(sourceRequest.flightDate, "");
    return "";
  });
  const [departureTime, setDepartureTime] = useState<string>(() => {
    if (sourceTrip?.legs[0]?.departureTimeLocal) return sourceTrip.legs[0].departureTimeLocal;
    if (sourceRequest?.departureTime) return parseTimeToLocal(sourceRequest.departureTime, "08:30");
    return "08:30";
  });
  const [arrivalTime, setArrivalTime] = useState<string>(() => sourceTrip?.legs[0]?.arrivalEdited ? (sourceTrip.legs[0].arrivalTimeLocal || "") : "");
  const [arrivalEdited, setArrivalEdited] = useState<boolean>(() => Boolean(sourceTrip?.legs[0]?.arrivalEdited));
  const [returnFlightDate, setReturnFlightDate] = useState<string>(() => {
    if (sourceTrip?.legs[1]?.flightDate) return sourceTrip.legs[1].flightDate;
    if (sourceRequest?.returnFlightDate) return parseDateToIso(sourceRequest.returnFlightDate, "");
    return "";
  });
  const [returnDepartureTime, setReturnDepartureTime] = useState<string>(() => {
    if (sourceTrip?.legs[1]?.departureTimeLocal) return sourceTrip.legs[1].departureTimeLocal;
    if ((sourceRequest as any)?.returnDepartureTime) return parseTimeToLocal((sourceRequest as any).returnDepartureTime, "16:00");
    return "16:00";
  });
  const [returnArrivalTime, setReturnArrivalTime] = useState<string>(() => sourceTrip?.legs[1]?.arrivalEdited ? (sourceTrip.legs[1].arrivalTimeLocal || "") : "");
  const [returnArrivalEdited, setReturnArrivalEdited] = useState<boolean>(() => Boolean(sourceTrip?.legs[1]?.arrivalEdited));

  // Multi-Leg state with "Same aircraft on all legs"
  const [sameAircraftOnAllLegs, setSameAircraftOnAllLegs] = useState<boolean>(true);
  const [multiLegs, setMultiLegs] = useState<MultiLegItem[]>(() => {
    if (sourceTrip && sourceTrip.legs && sourceTrip.legs.length > 1) {
      return sourceTrip.legs.map((leg, idx) => ({
        id: `leg-${idx + 1}`,
        origin: leg.origin || airportsData[0],
        destination: leg.destination || airportsData[1],
        flightDate: leg.flightDate || "2026-11-20",
        departureTime: leg.departureTimeLocal || "10:00",
        aircraft: sourceTrip.aircraft || fleetData[0]
      }));
    }
    if (isFreshQuote) {
      return [
        { id: "leg-1", origin: { ...BLANK_AIRPORT }, destination: { ...BLANK_AIRPORT }, flightDate: "", departureTime: "", aircraft: BLANK_AIRCRAFT },
        { id: "leg-2", origin: { ...BLANK_AIRPORT }, destination: { ...BLANK_AIRPORT }, flightDate: "", departureTime: "", aircraft: BLANK_AIRCRAFT }
      ];
    }
    return [
      {
        id: "leg-1",
        origin: findAirportByCode(sourceRequest?.originIcao || "LSGG") || airportsData[0],
        destination: findAirportByCode(sourceRequest?.destIcao || "LFMN") || airportsData[1],
        flightDate: sourceRequest?.flightDate ? parseDateToIso(sourceRequest.flightDate, "") : "",
        departureTime: sourceRequest?.departureTime ? parseTimeToLocal(sourceRequest.departureTime, "08:30") : "08:30",
        aircraft: BLANK_AIRCRAFT
      },
      {
        id: "leg-2",
        origin: findAirportByCode(sourceRequest?.destIcao || "LFMN") || airportsData[1],
        destination: findAirportByCode(sourceRequest?.originIcao || "LSGG") || airportsData[0],
        flightDate: sourceRequest?.returnFlightDate ? parseDateToIso(sourceRequest.returnFlightDate, "") : "",
        departureTime: "16:00",
        aircraft: BLANK_AIRCRAFT
      }
    ];
  });

  // 1. Client, Authorised Owner & Assistant controls (Image 10)
  const [sendDocsTo, setSendDocsTo] = useState<"owner" | "assistant" | "both">(() => {
    const saved = (sourceTrip as any)?.sendDocsTo;
    return saved === "owner" || saved === "assistant" || saved === "both" ? saved : "both";
  });
  const [signsAgreement, setSignsAgreement] = useState<"owner" | "assistant">(() => {
    return (sourceTrip as any)?.signsAgreement === "assistant" ? "assistant" : "owner";
  });
  // Authorised Owner is always a person (Contact / authorised person) on the account, never the company
  const [ownerPersonId, setOwnerPersonId] = useState<string>(() => (sourceTrip as any)?.authorisedOwnerId || "");
  // Assistant / representative picked from the account's people ("__manual__" = typed in by hand)
  const [paContactId, setPaContactId] = useState<string>(() => (sourceTrip as any)?.assistantContactId || "");

  // 3. Passengers & Cargo
  const [paxCount, setPaxCount] = useState<number>(() => {
    return sourceTrip?.legs[0]?.paxCount || sourceRequest?.paxCount || (isFreshQuote ? 0 : 4);
  });
  const [luggageLarge, setLuggageLarge] = useState<number>(() => Math.max(0, Number((sourceRequest as any)?.luggage?.sizes?.large) || 0));
  const [luggageMedium, setLuggageMedium] = useState<number>(() => Math.max(0, Number((sourceRequest as any)?.luggage?.sizes?.medium) || 0));
  const [luggageSoft, setLuggageSoft] = useState<number>(() => Math.max(0, Number((sourceRequest as any)?.luggage?.sizes?.soft) || 0));
  const [luggageWeightKg, setLuggageWeightKg] = useState<number>(() => Math.max(0, Number((sourceRequest as any)?.luggage?.totalWeightKg) || 0));
  const [luggagePieces, setLuggagePieces] = useState<number>(() => {
    if (sourceRequest?.luggageCount) return sourceRequest.luggageCount;
    if (sourceRequest?.luggageDetailsText) {
      const m = sourceRequest.luggageDetailsText.match(/(\d+)/);
      if (m) return parseInt(m[1], 10);
    }
    return 0;
  });
  const [oversizeItems, setOversizeItems] = useState<string>(() => String((sourceRequest as any)?.oversizeItems || (sourceRequest as any)?.luggage?.specialLuggageDescription || ""));
  // Pets come from the trip being revised, then the Curator's request; a new quote starts with none
  const initialPets = useMemo<PetItem[]>(() => {
    const fromTrip: any[] = (sourceTrip as any)?.pets || [];
    if (fromTrip.length > 0) {
      return fromTrip.map((p: any, i: number) => ({
        id: String(p.id || `pet-${i + 1}`),
        name: String(p.name || p.petName || ""),
        species: String(p.species || p.petType || "Dog"),
        breed: String(p.breed || ""),
        weightKg: Number(p.weightKg) || 0,
        travels: String(p.travels || "In cabin, in carrier"),
        documents: String(p.documents || "EU pet passport"),
        documentNumber: String(p.documentNumber || p.passportCertificateNumber || ""),
        notes: String(p.notes || "")
      }));
    }
    const reqPets: any[] = Array.isArray((sourceRequest as any)?.petList) ? (sourceRequest as any).petList : [];
    if (reqPets.length > 0) {
      return reqPets.map((p: any, i: number) => ({
        ...newPetRow(),
        id: `pet-${i + 1}`,
        name: String(p.name || p.petName || ""),
        species: String(p.species || p.petType || "Dog"),
        breed: String(p.breed || ""),
        weightKg: Number(p.weightKg) || 0
      }));
    }
    const summary: any = sourceRequest?.petDetails || sourceRequest?.pets || sourceTrip?.petDetails;
    if (summary?.hasPets || (summary?.petCount || 0) > 0) {
      const count = Math.max(1, Math.min(6, Number(summary.petCount) || 1));
      const each = summary.totalWeightKg ? Math.round((summary.totalWeightKg / count) * 10) / 10 : summary.petWeight || 0;
      return Array.from({ length: count }, (_, i) => ({
        ...newPetRow(),
        id: `pet-${i + 1}`,
        species: String(summary.petType || "Dog"),
        breed: String(summary.breed || ""),
        weightKg: Number(each) || 0,
        notes: i === 0 ? String(summary.notes || "") : ""
      }));
    }
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [hasPets, setHasPets] = useState<boolean>(() => {
    if ((sourceTrip as any)?.pets?.length) return true;
    if (sourceTrip?.petDetails?.hasPets !== undefined) return Boolean(sourceTrip.petDetails.hasPets);
    if (sourceRequest?.hasPets !== undefined) return sourceRequest.hasPets;
    if (sourceRequest?.petDetailsText && !sourceRequest.petDetailsText.toLowerCase().includes("none")) return true;
    return false;
  });
  const [pets, setPets] = useState<PetItem[]>(() => initialPets);
  const updatePet = (petId: string, patch: Partial<PetItem>) =>
    setPets((prev) => prev.map((p) => (p.id === petId ? { ...p, ...patch } : p)));

  // Active Leg Photo Index for Multi-Leg Photo Picker
  const [activeLegForPhotoIndex, setActiveLegForPhotoIndex] = useState<number | null>(null);

  // 5. Services: Helicopter & Ground Transportation full state (Images 6 & 7)
  const [heliTransferType, setHeliTransferType] = useState<"arrival" | "departure" | "both">("arrival");
  const [heliPrefType, setHeliPrefType] = useState<string>("");
  const [heliDepLocation, setHeliDepLocation] = useState<string>("");
  const [heliArrLocation, setHeliArrLocation] = useState<string>("");
  const [heliLuggageNotes, setHeliLuggageNotes] = useState<string>("");

  // Dynamic Ground Transportation State (Image 7)
  const [hasGroundTransport, setHasGroundTransport] = useState<boolean>(false);
  const [groundLegsEnabled, setGroundLegsEnabled] = useState<Record<string, boolean>>({});
  const [groundCollapsed, setGroundCollapsed] = useState<Record<string, boolean>>({});
  const [groundTransfers, setGroundTransfers] = useState<Record<string, {
    arrivalRequired: boolean;
    arrivalDropoff: string;
    arrivalVehicle: "Sedan" | "SUV" | "Van" | "Luxury";
    arrivalPrice: number;
    departureRequired: boolean;
    departurePickup: string;
    departureVehicle: "Sedan" | "SUV" | "Van" | "Luxury";
    departurePrice: number;
    passengers: number;
    specialRequests: string;
  }>>({});

  // Dynamic Helicopter Transfer State (Image 6)
  const [hasHeliTransfer, setHasHeliTransfer] = useState<boolean>(false);
  const [heliLegsEnabled, setHeliLegsEnabled] = useState<Record<string, boolean>>({});
  const [heliTransfers, setHeliTransfers] = useState<Record<string, {
    transferType: "arrival" | "departure" | "both";
    passengers: number;
    prefType: string;
    depArrLocation: string;
    destination: string;
    clientPrice: number;
    departurePickup?: string;
    departureAirport?: string;
    departurePrice?: number;
    arrivalAirport?: string;
    arrivalDestination?: string;
    arrivalPrice?: number;
    luggageDetails: string;
    specialRequests: string;
  }>>({});

  // 4. Operator Offer
  // Never a pre-filled operator, aircraft or price (P2-2, D-2): the desk picks them
  const [selectedOperatorId, setSelectedOperatorId] = useState<string>(() => {
    return (sourceTrip as any)?.operatorId || (sourceTrip as any)?.operator?.id || "";
  });
  // The aircraft is chosen by the desk (P2-2, D-2): a new quote or a request starts with none; the request's
  // category stays as the wish
  const [selectedAircraft, setSelectedAircraft] = useState<Aircraft>(() => {
    if (sourceTrip?.aircraft) return sourceTrip.aircraft;
    return {
      ...fleetData[0],
      id: "",
      name: "",
      manufacturer: "",
      categoryLabel: String(sourceRequest?.categoryLabel || ""),
      registration: "",
      passengers: 0,
      imageExterior: "",
      imageInterior: ""
    } as Aircraft;
  });
  const [operatorFlightCost, setOperatorFlightCost] = useState<number>(() => {
    if (isBookingRevision) return 0;
    const stored = Number((sourceTrip as any)?.pricing?.operatorCost ?? (sourceTrip as any)?.pricing?.flightPrice);
    return sourceTrip && stored > 0 ? stored : 0;
  });

  // Add Operator Modal / Inline flow state (NF-08 / Auto-save to database)
  const [isAddOperatorOpen, setIsAddOperatorOpen] = useState(false);
  const [newOpLegalName, setNewOpLegalName] = useState("");
  const [newOpTradingName, setNewOpTradingName] = useState("");
  const [newOpAoc, setNewOpAoc] = useState("");
  const [newOpCountry, setNewOpCountry] = useState("");
  const [newOpBaseIcao, setNewOpBaseIcao] = useState("");
  const [newOpEmail, setNewOpEmail] = useState("");
  const [newOpPhone, setNewOpPhone] = useState("");
  const [operatorFeedback, setOperatorFeedback] = useState<string | null>(null);

  // Step 04a · operator search and new operator
  const [opSearchQuery, setOpSearchQuery] = useState("");
  const [acSearchQuery, setAcSearchQuery] = useState("");
  const [opTargetLeg, setOpTargetLeg] = useState<number | "all">("all");
  const [newOpEnabled, setNewOpEnabled] = useState(false);
  const [newOpAuthority, setNewOpAuthority] = useState("");
  const [newOpError, setNewOpError] = useState("");

  // Breadcrumb follows the step in view
  const [activeStep, setActiveStep] = useState<string>("01");

  // ===== Seven stages (design): the existing steps grouped, one stage on screen at a time =====
  const [stage, setStage] = useState<number>(1);
  const [stagesSeen, setStagesSeen] = useState<number>(1);
  const goToStage = (n: number) => {
    const next = Math.max(1, Math.min(7, n));
    setStage(next);
    setStagesSeen((prev) => Math.max(prev, next));
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };
  // Guided booking revision: open the part that is changing (build pack §7 F9)
  const changeKind = (revisionChange || searchParams.get("change") || "") as keyof typeof REVISION_EFFECTS | "";
  const revisionEffect = isBookingRevision && changeKind ? REVISION_EFFECTS[changeKind] : null;
  const [operatorRechecked, setOperatorRechecked] = useState(false);
  const focusedRef = React.useRef(false);
  useEffect(() => {
    if (!revisionEffect || focusedRef.current) return;
    focusedRef.current = true;
    setStage(revisionEffect.stage);
    setStagesSeen((prev) => Math.max(prev, 7));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revisionEffect]);
  const [saving, setSaving] = useState(false);
  // Booking revision: a new charter agreement only when the desk asks for one; otherwise the signed agreement
  // stays in force and the change is settled by the revision invoice or credit note
  const [newAgreement, setNewAgreement] = useState(false);

  // Step 7 · what the documents print (saved on the quote, read by the quote and the agreement)
  const savedDocOptions: any = (sourceTrip as any)?.docOptions || {};
  const [docPricePerLeg, setDocPricePerLeg] = useState<boolean | null>(() =>
    typeof savedDocOptions.showPricePerLeg === "boolean" ? savedDocOptions.showPricePerLeg : null
  );
  const [docServicesOneLine, setDocServicesOneLine] = useState<boolean>(() =>
    typeof savedDocOptions.servicesOneLine === "boolean" ? savedDocOptions.servicesOneLine : true
  );
  const [docServicePrices, setDocServicePrices] = useState<boolean>(() =>
    typeof savedDocOptions.showServicePrices === "boolean" ? savedDocOptions.showServicePrices : true
  );
  // Step 7 · where the quote goes
  const [sendToClient, setSendToClient] = useState<boolean>(() => !(reqId || (sourceTrip as any)?.agentEmail || searchParams.get("curator")));
  const [sendToCurator, setSendToCurator] = useState<boolean>(() => Boolean(reqId || (sourceTrip as any)?.agentEmail || searchParams.get("curator")));
  const [sendWhatsApp, setSendWhatsApp] = useState<boolean>(false);
  const [previewDoc, setPreviewDoc] = useState<"quote" | "agreement">("quote");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);

  // Taxes (R-091): the adviser's table from Settings, per-line changes made on the price step, and their log
  const [taxRules, setTaxRules] = useState<TaxRule[]>([]);
  const [taxRulesState, setTaxRulesState] = useState<"loading" | "ready" | "error">("loading");
  const [taxOverrides, setTaxOverrides] = useState<Record<string, string[]>>(() => (sourceTrip as any)?.taxOverrides || {});
  const [taxChangeLog, setTaxChangeLog] = useState<{ at: string; by: string; line: string; from: string; to: string }[]>(
    () => (sourceTrip as any)?.taxChangeLog || []
  );
  const [taxChangeKey, setTaxChangeKey] = useState<string | null>(null);
  const loadTaxRules = React.useCallback(() => {
    setTaxRulesState("loading");
    api.taxRules
      .list()
      .then((res: any) => {
        setTaxRules(Array.isArray(res?.data) ? res.data : []);
        setTaxRulesState("ready");
      })
      .catch(() => setTaxRulesState("error"));
  }, []);
  useEffect(() => {
    loadTaxRules();
  }, [loadTaxRules]);
  // C1, C2, C3, C5 versions in force today, frozen on the quote so the agreement and signature record them
  const [legalVersions, setLegalVersions] = useState<Record<string, string>>({});
  // Legal documents not yet final in Library (P2-12): the client must never sign against a draft
  const [legalNotFinal, setLegalNotFinal] = useState<string[]>([]);
  useEffect(() => {
    api.library
      .documents()
      .then((res: any) => {
        const out: Record<string, string> = {};
        (res?.data || []).forEach((d: any) => {
          const m = String(d.code || "").match(/^POL-(C\d)$/);
          if (m) out[m[1]] = String(d.version || "");
        });
        setLegalVersions(out);
        setLegalNotFinal(
          (res?.data || [])
            .filter((d: any) => /^POL-C[1235]$/.test(String(d.code || "")) && (String(d.status || "Approved") !== "Approved" || /draft/i.test(String(d.version || ""))))
            .map((d: any) => `${String(d.code).replace("POL-", "")} ${d.title || ""} ${d.version || ""}`.replace(/\s+/g, " ").trim())
        );
      })
      .catch(() => undefined);
  }, []);
  // Private key of the signing link of this quote version
  const [signToken] = useState<string>(() => {
    try {
      const a = new Uint8Array(12);
      crypto.getRandomValues(a);
      return Array.from(a, (x) => x.toString(16).padStart(2, "0")).join("");
    } catch {
      return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 14)}`;
    }
  });

  const handleSaveNewOperator = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newOpLegalName.trim()) return;

    const opName = newOpLegalName.trim();
    const tradeName = newOpTradingName.trim() || opName;
    const aoc = newOpAoc.trim() || `AOC-${Math.floor(1000 + Math.random() * 9000)}`;
    const country = newOpCountry.trim() || "Austria";
    const baseIcao = newOpBaseIcao.trim().toUpperCase() || "LSGG";
    const email = newOpEmail.trim() || `ops@${opName.toLowerCase().replace(/[^a-z0-9]/g, "") || "carrier"}.com`;
    const phone = newOpPhone.trim() || "+43 1 234 5678";

    const newOp: OperatorRecord = {
      id: `op-${Date.now()}`,
      legalName: opName,
      tradingName: tradeName,
      aocNumber: aoc,
      aocAuthority: country,
      aocExpiry: "2028-12-31",
      baseIcao: baseIcao,
      salesContact: "Charter Desk",
      salesEmail: email,
      opsPhone: phone,
      opsEmail: email,
      status: "approved",
      qualificationChecklist: [
        { id: "doc-1", docType: "Air Operator Certificate (AOC)", status: "pass", expiryDate: "2028-12-31" },
        { id: "doc-2", docType: "Operating License (OL)", status: "pass", expiryDate: "2028-12-31" },
        { id: "doc-3", docType: "Fleet Insurance Policy", status: "pass", expiryDate: "2028-12-31" },
        { id: "doc-4", docType: "Air Operator Security Program (AOSP)", status: "pass", expiryDate: "2028-12-31" }
      ],
      createdAt: new Date().toISOString()
    };

    addOperator(newOp).catch((err) => console.warn("Operator not saved:", err?.message));
    setSelectedOperatorId(newOp.id);
    setIsAddOperatorOpen(false);
    setNewOpLegalName("");
    setNewOpTradingName("");
    setNewOpAoc("");
    setNewOpCountry("");
    setNewOpBaseIcao("");
    setNewOpEmail("");
    setNewOpPhone("");
    setOperatorFeedback(`Operator "${tradeName}" successfully saved to database and selected.`);
    setTimeout(() => setOperatorFeedback(null), 5000);
  };

  // Aircraft photos picker state (Step 04 Photos)
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [isPhotoPickerOpen, setIsPhotoPickerOpen] = useState(false);
  // Which aircraft the photos page is for: option A–D, and one leg (different aircraft per leg) or all legs (null)
  const [photoScope, setPhotoScope] = useState<{ opt: string; leg: number | null }>({ opt: "A", leg: null });
  const [selectedPhotos, setSelectedPhotos] = useState<string[]>([
    "Exterior · actual aircraft",
    "Cabin · actual aircraft"
  ]);
  const [saveToOperatorAircraft, setSaveToOperatorAircraft] = useState(true);

  const [customExteriorPhoto, setCustomExteriorPhoto] = useState<string>(() => {
    return sourceTrip?.aircraftCustomImages?.exterior || sourceTrip?.aircraft?.imageExterior || selectedAircraft.imageExterior || "";
  });
  const [customCabinPhoto, setCustomCabinPhoto] = useState<string>(() => {
    return sourceTrip?.aircraftCustomImages?.interior || sourceTrip?.aircraft?.imageInterior || selectedAircraft.imageInterior || "";
  });

  interface UploadedPhotoItem {
    id: string;
    url: string;
    name: string;
    tag?: "exterior" | "cabin";
    isOperator?: boolean;
    timestamp: number;
  }
  const [uploadedPhotos, setUploadedPhotos] = useState<UploadedPhotoItem[]>([]);

  const handleProcessImageFiles = (files: FileList | File[]) => {
    const list = Array.from(files);
    list.forEach((file) => {
      if (!file.type.startsWith("image/")) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        const result = e.target?.result as string;
        if (!result) return;
        const newPhoto: UploadedPhotoItem = {
          id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url: result,
          name: file.name || "Uploaded photo",
          tag: !customExteriorPhoto ? "exterior" : "cabin",
          isOperator: true,
          timestamp: Date.now()
        };
        setUploadedPhotos((prev) => [newPhoto, ...prev]);

        setCustomExteriorPhoto((curr) => {
          if (!curr || curr === selectedAircraft.imageExterior) return result;
          return curr;
        });
        setCustomCabinPhoto((curr) => {
          if (!curr || curr === selectedAircraft.imageInterior) {
            return result;
          }
          return curr;
        });
      };
      reader.readAsDataURL(file);
    });
  };

  const handlePastePhoto = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const file = items[i].getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      handleProcessImageFiles(imageFiles);
    }
  };

  // 5. Services (Screen 2 design)
  const [serviceOptions, setServiceOptions] = useState(() => {
    if (sourceRequest) {
      const sText = (sourceRequest.servicesText || "").toLowerCase();
      const askText = (sourceRequest.askOperatorText || "").toLowerCase();
      return {
        limousine: Boolean(sourceRequest.limousineService || sText.includes("limousine")),
        helicopter: Boolean(sourceRequest.helicopterService || sText.includes("helicopter")),
        catering: Boolean((sourceRequest as any).cateringRequested || sText.includes("catering") || sText.includes("menu")),
        deicing: Boolean(
          sourceRequest.deicingInsurance === "at_reservation" ||
          sourceRequest.deicingInsurance === "within_48h" ||
          askText.includes("de-icing") ||
          askText.includes("deicing")
        ),
        carbonOffset: Boolean(sourceRequest.carbonOffset && sourceRequest.carbonOffset !== "none"),
      };
    }
    return {
      limousine: false,
      helicopter: false,
      catering: false,
      deicing: false,
      carbonOffset: false,
    };
  });

  interface CustomService {
    id: string;
    name: string;
    details: string;
    price: number;
    /** 1-based leg the service belongs to (older versions: leg 1) */
    leg?: number;
    /** Where it happens (P2-11): on board follows the leg; at an airport uses that country's tax */
    where?: "onboard" | "departure" | "arrival";
  }
  const whereOf = (c: { name?: string; where?: string }): "onboard" | "departure" | "arrival" =>
    c.where === "onboard" || c.where === "departure" || c.where === "arrival"
      ? c.where
      : /meet|assist|lounge|fast.?track|hotel|transfer|porter|chauffeur|limo|car\b/i.test(String(c.name || ""))
        ? "arrival"
        : "onboard";
  const [customServices, setCustomServices] = useState<CustomService[]>([]);
  const [isCustomDialogOpen, setIsCustomDialogOpen] = useState(false);
  const [customServiceName, setCustomServiceName] = useState("");
  const [customServiceDetails, setCustomServiceDetails] = useState("");
  const [customServicePrice, setCustomServicePrice] = useState<number>(150);

  // Standard prices per service
  const [limousinePrice, setLimousinePrice] = useState<number>(300);
  const [helicopterPrice, setHelicopterPrice] = useState<number>(850);
  const [cateringPrice, setCateringPrice] = useState<number>(0);
  const [deicingPrice, setDeicingPrice] = useState<number>(450);
  const [carbonOffsetPrice, setCarbonOffsetPrice] = useState<number>(65);

  // 6. Margins, Passenger Fees & Payment (Step 06 - Screen 1 design)
  const [, setPassengerFeesItemised] = useState<boolean>(true);
  // Passenger fee lines (prototype step 5); the older single-fee fields below are kept only to read older versions
  const [feeRows, setFeeRows] = useState<FeeRow[]>([]);
  const passengerFeesItemised = feeRows.length > 0;
  // Weapons on board, carry-on bags, the Curator and source of a quote built from scratch (prototype steps 1–2)
  const [hasWeapons, setHasWeapons] = useState<boolean>(false);
  const [weapons, setWeapons] = useState<WeaponItem[]>([]);
  // Cabin bags from a Curator request with luggage by size
  const [carryOnBags, setCarryOnBags] = useState<number>(() => Math.max(0, Number((sourceRequest as any)?.luggage?.sizes?.cabin) || 0));
  const [pickedCurator, setPickedCurator] = useState<{ email: string; name: string } | null>(null);
  const [quoteSource, setQuoteSource] = useState<string>("Phone");
  const [curatorChoices, setCuratorChoices] = useState<{ email: string; name: string }[]>([]);
  // Curators to pick from on a quote built from scratch (step 1)
  useEffect(() => {
    if (sourceRequest || (sourceTrip as any)?.agentEmail) return;
    let off = false;
    api.curators
      .list()
      .then((r) => {
        if (!off) setCuratorChoices((r.data || []).filter((x: any) => x && x.email && x.active !== false).map((x: any) => ({ email: String(x.email), name: String(x.name || x.email) })));
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [sourceRequest, sourceTrip]);
  // Zero-based indexes of the legs the passenger fee applies to. Follows the number of legs on the trip.
  const [passengerFeeLegs, setPassengerFeeLegs] = useState<number[]>([1]);
  const [passengerFeesDesc, setPassengerFeesDesc] = useState<string>("");
  const [passengerFeesAmount, setPassengerFeesAmount] = useState<number>(45);
  const [passengerFeesCharged, setPassengerFeesCharged] = useState<"pax" | "flat">("pax");
  const [passengerFeesPax, setPassengerFeesPax] = useState<number>(() => paxCount || 5);
  // Price engine (client changes 1–5, build pack §11): services buying/selling and the trip-margins switch,
  // margin overrides per fee and service line (stored in €), and "exempt this quote from all taxes"
  const [servicesApplyMargins, setServicesApplyMargins] = useState<boolean>(false);
  // Passengers per leg (client change 8): leg 1 is the passengers field; legs 2+ follow it ("same as leg 1")
  // until the desk types their own count
  const [legPaxOverride, setLegPaxOverride] = useState<Record<number, number>>({});
  // Floating fleet (§20): the documents print that the aircraft may differ in interior and year, same type and category
  const [floatingFleet, setFloatingFleet] = useState<boolean>(false);
  const [serviceBuying, setServiceBuying] = useState<Record<string, number>>({});
  const [lineOverrides, setLineOverrides] = useState<Record<string, MarginOverride>>({});
  const [taxExempt, setTaxExempt] = useState<boolean>(false);
  const [taxExemptWording, setTaxExemptWording] = useState<string>("");

  const [companyMarginTierPct, setCompanyMarginTierPct] = useState<number>(8);
  const [companyMarginOverride, setCompanyMarginOverride] = useState<boolean>(false);
  const [companyMarginOverrideAmount, setCompanyMarginOverrideAmount] = useState<number>(3500);

  const [agentMarginTierPct, setAgentMarginTierPct] = useState<number>(() => {
    if (sourceRequest) return Number(sourceRequest.agentMarginPct) || 0;
    return 10;
  });
  const [agentMarginOverride, setAgentMarginOverride] = useState<boolean>(false);
  // Curator mark-up above the 12 % cap: only a super admin, with a reason (logged; shows on the Money tab)
  const [curatorCapReason, setCuratorCapReason] = useState("");
  const [agentMarginOverrideAmount, setAgentMarginOverrideAmount] = useState<number>(5000);

  const [companyMarginText, setCompanyMarginText] = useState("");
  const [agentMarginText, setAgentMarginText] = useState(() => {
    if (sourceRequest) {
      return `${Number(sourceRequest.agentMarginPct) || 0} % · set by Curator`;
    }
    return "10 % · set by the Curator";
  });
  const [currency, setCurrency] = useState<"EUR" | "USD" | "GBP" | "CHF">("EUR");
  // Quotes are valid for 48 hours by default
  const [validUntil, setValidUntil] = useState(() => {
    const d = new Date(Date.now() + 48 * 3600 * 1000);
    return `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} 18:00 LT`;
  });

  // Options quote (build pack §6 F4): option A is the aircraft built in step 04; B–D are added there
  // The Curator asked for n options: the builder opens with that many, empty (P2-2); the desk fills each one
  const optionsAsked = sourceTrip ? 1 : Math.max(1, Math.min(4, Number((sourceRequest as any)?.optionsWanted) || 1));
  const [optionsOn, setOptionsOn] = useState(optionsAsked > 1);
  const [extraOptions, setExtraOptions] = useState<QuoteOption[]>(() =>
    (["B", "C", "D"] as const).slice(0, optionsAsked - 1).map((letter) => blankOption(letter as any, 1))
  );
  const [activeOptionLetter, setActiveOptionLetter] = useState<OptionLetter>("A");
  // The category the Curator asked for on each option (P2-2), shown as a hint; nothing is pre-filled
  const requestedOptionCats: string[] = sourceTrip
    ? []
    : (Array.isArray((sourceRequest as any)?.optionCategories) ? (sourceRequest as any).optionCategories : []).map((c: any) => String((c && (c.label || c.key)) || c || ""));
  const [recommendedOption, setRecommendedOption] = useState<OptionLetter | "">("A");
  const [overrideEdit, setOverrideEdit] = useState<{ letter: string; value: string } | null>(null);
  const appliedOptionsRef = React.useRef<string | null>(null);
  useEffect(() => {
    if (!sourceTrip || isBookingRevision) return;
    const key = String(sourceTrip.id || "");
    if (!key || appliedOptionsRef.current === key) return;
    appliedOptionsRef.current = key;
    const t: any = sourceTrip;
    // Revising an options quote keeps its options; a version made from a choice holds one option only
    if (t.quoteKind === "options" && Array.isArray(t.options) && t.options.length > 1) {
      setOptionsOn(true);
      setExtraOptions(t.options.filter((o: any) => o && o.letter !== "A").map((o: any) => ({ ...o, closed: false })));
      setRecommendedOption(t.recommendedOption === "" ? "" : (t.recommendedOption as OptionLetter) || "A");
    }
  }, [sourceTrip, isBookingRevision]);
  const toggleOptions = (on: boolean) => {
    setOptionsOn(on);
    if (on) {
      // Options quotes are valid 24 hours (build pack §19)
      const d = new Date(Date.now() + 24 * 3600 * 1000);
      setValidUntil(`${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} LT`);
      if (extraOptions.length === 0) setActiveOptionLetter("A");
    } else {
      const d = new Date(Date.now() + 48 * 3600 * 1000);
      setValidUntil(`${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} 18:00 LT`);
      setRecommendedOption("A");
    }
  };

  // Everything the Curator keyed into the request fills the builder once, as soon as the request is
  // available (it can load after the page). It is applied one time only, so the desk's own edits are
  // never overwritten by the background refresh of the requests list.
  const appliedRequestRef = React.useRef<string | null>(null);
  useEffect(() => {
    if (!sourceRequest || sourceTrip) return;
    const key = String(sourceRequest.id || (sourceRequest as any).requestNumber || "");
    if (!key || appliedRequestRef.current === key) return;
    appliedRequestRef.current = key;
    const r: any = sourceRequest;
    const pax = Number(r.paxCount) || 1;

    // Client: the account whose email or name matches the Curator's client
    const email = String(r.clientEmail || "").toLowerCase();
    const names = [r.companyName, r.clientName].filter(Boolean).map((x: string) => x.toLowerCase());
    const acc = accounts.find((a: any) => {
      const mails = [a.email, a.preferredContactEmail, ...(a.authorizedPersons || []).map((p: any) => p.email)]
        .filter(Boolean)
        .map((x: string) => x.toLowerCase());
      if (email && mails.includes(email)) return true;
      const n = String(a.name || "").toLowerCase();
      return Boolean(n) && names.some((x) => x === n);
    });
    if (acc) {
      setSelectedAccountId((acc as any).accountNumber || acc.id);
      applyAccountDefaults(acc);
    }
    if (r.clientName) setLeadPaxName(r.clientName);
    if (r.assistantName && r.documentsTo && r.documentsTo !== "owner") {
      setIsHandledByPa(true);
      setPaName(r.assistantName);
      setPaEmail(r.assistantEmail || "");
    }
    if (r.documentsTo === "owner" || r.documentsTo === "assistant" || r.documentsTo === "both") setSendDocsTo(r.documentsTo);

    // Legs, dates, times and the aircraft asked for on each leg
    const reqLegs: any[] = Array.isArray(r.multiLegs) && r.multiLegs.length
      ? r.multiLegs
      : [
          { originIcao: r.originIcao, destIcao: r.destIcao, flightDate: r.flightDate, departureTime: r.departureTime },
          ...(r.returnFlightDate ? [{ originIcao: r.destIcao, destIcao: r.originIcao, flightDate: r.returnFlightDate, departureTime: r.returnDepartureTime }] : [])
        ];
    const legAc: any[] = Array.isArray(r.legAircraft) ? r.legAircraft : [];
    const acFor = (i: number): Aircraft => {
      const a = legAc[i] || legAc[0] || {};
      // Only a model the Curator named is filled in; a category alone never picks an aircraft (P2-2)
      const model = String(a.model || r.preferredAircraft || "").trim();
      return (model ? matchRequestAircraft(model, a.category || r.aircraftCategory, a.categoryLabel || r.categoryLabel) : undefined) || BLANK_AIRCRAFT;
    };
    const tt: TripType = r.tripType === "one_way" || r.tripType === "round_trip" || r.tripType === "multi_leg"
      ? r.tripType
      : reqLegs.length > 2 ? "multi_leg" : reqLegs.length === 2 ? "round_trip" : "one_way";
    setTripType(tt);
    const first = reqLegs[0] || {};
    const o = findAirportByCode(first.originIcao || r.originIcao || "");
    const d = findAirportByCode(first.destIcao || r.destIcao || "");
    if (o) setOriginAirport(o);
    if (d) setDestAirport(d);
    if (first.flightDate) setFlightDate(parseDateToIso(first.flightDate, first.flightDate));
    if (first.departureTime) setDepartureTime(parseTimeToLocal(first.departureTime, "08:30"));
    const second = reqLegs[1];
    if (second?.flightDate) setReturnFlightDate(parseDateToIso(second.flightDate, second.flightDate));
    if (second?.departureTime) setReturnDepartureTime(parseTimeToLocal(second.departureTime, "16:00"));
    setMultiLegs(
      reqLegs.map((l, i) => ({
        id: `leg-${i + 1}`,
        origin: findAirportByCode(l.originIcao || "") || (i === 0 ? o : undefined) || airportsData[0],
        destination: findAirportByCode(l.destIcao || "") || airportsData[1],
        flightDate: l.flightDate ? parseDateToIso(l.flightDate, l.flightDate) : "",
        departureTime: l.departureTime ? parseTimeToLocal(l.departureTime, "10:00") : "10:00",
        aircraft: acFor(i)
      }))
    );
    const perLeg = r.aircraftMode === "per_leg" && legAc.some((a, i) => i > 0 && (a.model !== legAc[0]?.model || a.category !== legAc[0]?.category));
    setSameAircraftOnAllLegs(!perLeg);
    setSelectedAircraft(acFor(0));

    // Passengers, luggage and pets
    setPaxCount(pax);
    setPassengerFeesPax(pax);
    const reqSizes = (r as any).luggage?.sizes;
    if (reqSizes && typeof reqSizes === "object") {
      setLuggageLarge(Math.max(0, Number(reqSizes.large) || 0));
      setLuggageMedium(Math.max(0, Number(reqSizes.medium) || 0));
      setCarryOnBags(Math.max(0, Number(reqSizes.cabin) || 0));
      setLuggageSoft(Math.max(0, Number(reqSizes.soft) || 0));
    } else {
      setLuggageLarge(Number(r.luggageCount ?? r.luggage?.standardSuitcases) || 0);
      setLuggageMedium(0);
      setCarryOnBags(0);
      setLuggageSoft(0);
    }
    setLuggageWeightKg(Math.max(0, Number((r as any).luggage?.totalWeightKg) || 0));
    setLuggagePieces(Number(r.luggageCount ?? r.luggage?.pieceCount) || 0);
    setOversizeItems(String(r.oversizeItems || r.luggage?.specialLuggageDescription || ""));
    const reqPets: any[] = Array.isArray(r.petList) && r.petList.length ? r.petList : Array.isArray(r.pets) ? r.pets : [];
    const withPets = Boolean(r.hasPets) && reqPets.length > 0;
    setHasPets(withPets);
    setPets(
      withPets
        ? reqPets.map((p, i) => ({
            ...newPetRow(),
            id: `pet-${i + 1}`,
            name: String(p.name || p.petName || ""),
            species: String(p.species || p.petType || "Dog"),
            breed: String(p.breed || ""),
            weightKg: Number(p.weightKg) || 0,
            ...(p.travels ? { travels: String(p.travels) } : {}),
            // The legs the pet travels on (P2-1); all legs when not given
            ...(Array.isArray(p.legs) && p.legs.length && p.legs.length < reqLegs.length ? { legs: p.legs.map(Number) } : {})
          }))
        : []
    );
    // Weapons on board, per leg, as the Curator declared them (P2-1)
    {
      const reqWeapons: any[] = Array.isArray(r.weapons) ? r.weapons : [];
      const ws: WeaponItem[] = reqWeapons
        .filter((w) => w && String(w.type || "").trim())
        .map((w, i) => ({
          id: String(w.id || `wpn-${i + 1}`),
          type: String(w.type),
          count: Number(w.count) || 1,
          clearance: "Not yet declared",
          permit: String(w.permit || ""),
          ...(Array.isArray(w.legs) && w.legs.length && w.legs.length < reqLegs.length ? { legs: w.legs.map(Number) } : {})
        }));
      setWeapons(ws);
      setHasWeapons(Boolean(r.hasWeapons) && ws.length > 0);
    }

    // Ground transport per leg, as the Curator described it (prices are set by the desk)
    const vehicle = (v: any): "Sedan" | "SUV" | "Van" | "Luxury" => {
      const x = String(v || "").toLowerCase();
      if (x.includes("suv")) return "SUV";
      if (x.includes("van") || x.includes("minibus") || x.includes("sprinter")) return "Van";
      if (x.includes("lux") || x.includes("limo") || x.includes("s-class") || x.includes("rolls")) return "Luxury";
      return "Sedan";
    };
    const gLegs: any[] = (r.groundTransportation?.perLeg || []).filter((g: any) => g && g.selected !== false);
    if (r.groundTransportation?.enabled && gLegs.length) {
      const enabled: Record<string, boolean> = {};
      const transfers: Record<string, any> = {};
      gLegs.forEach((g) => {
        const k = `leg-${Number(g.leg) || 1}`;
        enabled[k] = Boolean(g.arrival?.enabled || g.departure?.enabled);
        transfers[k] = {
          arrivalRequired: Boolean(g.arrival?.enabled),
          arrivalDropoff: String(g.arrival?.location || ""),
          arrivalVehicle: vehicle(g.arrival?.vehicle),
          arrivalPrice: 0,
          departureRequired: Boolean(g.departure?.enabled),
          departurePickup: String(g.departure?.location || ""),
          departureVehicle: vehicle(g.departure?.vehicle),
          departurePrice: 0,
          passengers: Number(g.passengers) || pax,
          specialRequests: String(g.special || "")
        };
      });
      setHasGroundTransport(Object.values(enabled).some(Boolean));
      setGroundLegsEnabled(enabled);
      setGroundTransfers(transfers);
    } else {
      setHasGroundTransport(false);
      setGroundLegsEnabled({});
      setGroundTransfers({});
    }

    // Helicopter transfers per leg
    const hLegs: any[] = (r.helicopterTransfer?.perLeg || []).filter((h: any) => h && h.selected !== false);
    if (r.helicopterTransfer?.enabled && hLegs.length) {
      const enabled: Record<string, boolean> = {};
      const transfers: Record<string, any> = {};
      hLegs.forEach((h) => {
        const n = Number(h.leg) || 1;
        const k = `leg-${n}`;
        const legDest = reqLegs[n - 1]?.destIcao || "";
        enabled[k] = true;
        transfers[k] = {
          transferType: "arrival",
          passengers: Number(h.passengers) || pax,
          prefType: String(h.type || ""),
          depArrLocation: String(h.from || legDest),
          destination: String(h.to || ""),
          arrivalAirport: String(h.from || legDest),
          arrivalDestination: String(h.to || ""),
          arrivalPrice: 0,
          clientPrice: 0,
          luggageDetails: String(h.luggage || ""),
          specialRequests: ""
        };
      });
      setHasHeliTransfer(true);
      setHeliLegsEnabled(enabled);
      setHeliTransfers(transfers);
    } else {
      setHasHeliTransfer(false);
      setHeliLegsEnabled({});
      setHeliTransfers({});
    }

    // Other services
    setServiceOptions((prev) => ({
      ...prev,
      limousine: Boolean(r.groundTransportation?.enabled && gLegs.some((g) => g.arrival?.enabled || g.departure?.enabled)),
      helicopter: Boolean(r.helicopterTransfer?.enabled && hLegs.length),
      catering: Boolean(r.cateringRequested),
      deicing: r.deicingInsurance === "at_reservation" || r.deicingInsurance === "within_48h",
      carbonOffset: Boolean(r.carbonOffset && r.carbonOffset !== "none")
    }));
    if (r.meetAndAssist) {
      setCustomServices((prev) =>
        prev.some((c) => c.id === "svc-meet-assist")
          ? prev
          : [...prev, { id: "svc-meet-assist", name: "Meet & assist at terminal", details: "Requested by the Curator", price: 0, where: "arrival" as const }]
      );
    }

    // Passenger fee line starts on the second leg's departure (or the only leg)
    const feeLeg = reqLegs[1] || reqLegs[0];
    const feeApt: any = feeLeg ? findAirportByCode(feeLeg.originIcao || "") : null;
    if (feeApt) setPassengerFeesDesc(`${feeApt.city || feeApt.name} (${feeApt.icao}) departure passenger charge`);
    setPassengerFeeLegs([reqLegs.length > 1 ? 1 : 0]);

    // Passengers per leg from the request (legs 2+ only when they differ from leg 1)
    {
      const rl: any[] = Array.isArray(r.legs) ? r.legs : [];
      const first = Number(rl[0]?.paxCount ?? rl[0]?.pax) || pax;
      const o: Record<number, number> = {};
      rl.forEach((l: any, i: number) => {
        const n = Number(l?.paxCount ?? l?.pax) || 0;
        if (i > 0 && n > 0 && n !== first) o[i] = n;
      });
      setLegPaxOverride(o);
    }

    // The Curator's margin
    const m = Number(r.agentMarginPct) || 0;
    setAgentMarginTierPct(m);
    setAgentMarginText(`${m} % · set by Curator`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceRequest, sourceTrip, accounts]);

  // Revising: the builder opens with everything the version being revised already holds (client,
  // legs, aircraft, operators, buying prices, services and prices, fees, margins, currency, validity,
  // print and send choices, taxes). Nothing changes unless the desk changes it. Applied once per
  // version, also when the bookings list loads after the page.
  const appliedTripRef = React.useRef<string | null>(null);
  useEffect(() => {
    if (!sourceTrip) return;
    const key = String(sourceTrip.id || "");
    if (!key || appliedTripRef.current === key) return;
    appliedTripRef.current = key;
    const t: any = sourceTrip;
    const s: any = t.builderState && typeof t.builderState === "object" ? t.builderState : null;
    const savedLegs: any[] = Array.isArray(t.legs) ? t.legs.filter((l: any) => l && !l.isCancelled) : [];
    const legPricing: any[] = Array.isArray(t.legPricing) ? t.legPricing : [];
    const legOps: any[] = Array.isArray(t.legOperators) ? t.legOperators : [];
    const has = (k: string) => s && Object.prototype.hasOwnProperty.call(s, k);
    // Photos are stored once on the version; the saved builder state only marks where they go
    const legPhoto = (i: number, which: "exteriorPhoto" | "cabinPhoto", v: any) =>
      v === "__saved__" ? savedLegs[i]?.aircraftSpec?.[which] || "" : v;

    // Client and people: the version's own account (matched by number, else by the client's email or name)
    {
      const cl = t.client || {};
      const mail = String(cl.email || "").toLowerCase();
      const names = [cl.companyName, cl.fullName].filter(Boolean).map((x: string) => String(x).toLowerCase());
      const match =
        accounts.find((a: any) => t.accountNumber && (a.accountNumber === t.accountNumber || a.id === t.accountNumber)) ||
        accounts.find((a: any) => {
          const mails = [a.email, a.preferredContactEmail, ...(a.authorizedPersons || []).map((p: any) => p.email)]
            .filter(Boolean)
            .map((x: string) => String(x).toLowerCase());
          return Boolean(mail) && mails.includes(mail);
        }) ||
        accounts.find((a: any) => names.includes(String(a.name || "").toLowerCase()));
      setSelectedAccountId(match ? (match as any).accountNumber || match.id : t.accountNumber || "");
    }
    const owner = has("leadPaxName") ? s.leadPaxName : t.authorisedOwnerName || t.client?.fullName;
    if (owner) setLeadPaxName(owner);
    const pa = Boolean(t.isHandledByPa || t.client?.isHandledByPa);
    setIsHandledByPa(pa);
    setPaName(t.paName || t.client?.paName || "");
    setPaEmail(t.paEmail || t.client?.paEmail || "");
    setPaPhone(t.paPhone || t.client?.paPhone || "");
    if (t.authorisedOwnerId) setOwnerPersonId(t.authorisedOwnerId);
    setPaContactId(pa ? t.assistantContactId || (has("paContactId") ? s.paContactId : "") || "" : "");
    if (t.sendDocsTo === "owner" || t.sendDocsTo === "assistant" || t.sendDocsTo === "both") setSendDocsTo(t.sendDocsTo);
    if (t.signsAgreement === "owner" || t.signsAgreement === "assistant") setSignsAgreement(t.signsAgreement);

    // Itinerary
    const tt: TripType =
      t.tripType === "one_way" || t.tripType === "round_trip" || t.tripType === "multi_leg"
        ? t.tripType
        : savedLegs.length > 2
          ? "multi_leg"
          : savedLegs.length === 2
            ? "round_trip"
            : "one_way";
    setTripType(tt);
    const l0 = savedLegs[0];
    const l1 = savedLegs[1];
    if (l0?.origin) setOriginAirport(l0.origin);
    if (l0?.destination) setDestAirport(l0.destination);
    if (l0?.flightDate) setFlightDate(l0.flightDate);
    {
      const first = Number(l0?.paxCount) || 0;
      const o: Record<number, number> = {};
      savedLegs.forEach((l: any, i: number) => {
        const n = Number(l?.paxCount) || 0;
        if (i > 0 && n > 0 && n !== first) o[i] = n;
      });
      setLegPaxOverride(o);
    }
    if (l0?.departureTimeLocal) setDepartureTime(l0.departureTimeLocal);
    if (l0?.arrivalEdited && l0?.arrivalTimeLocal) {
      setArrivalTime(l0.arrivalTimeLocal);
      setArrivalEdited(true);
    }
    if (l1?.flightDate) setReturnFlightDate(l1.flightDate);
    if (l1?.departureTimeLocal) setReturnDepartureTime(l1.departureTimeLocal);
    if (l1?.arrivalEdited && l1?.arrivalTimeLocal) {
      setReturnArrivalTime(l1.arrivalTimeLocal);
      setReturnArrivalEdited(true);
    }

    // Aircraft, operator and buying price per leg
    const tripAircraft: Aircraft = (has("selectedAircraft") && s.selectedAircraft) || t.aircraft || selectedAircraft;
    const aircraftFor = (leg: any): Aircraft => {
      const name = String(leg?.aircraftSpec?.name || leg?.aircraftType || "").toLowerCase();
      if (!name || name === String(tripAircraft?.name || "").toLowerCase()) return tripAircraft;
      return fleetData.find((a) => a.name.toLowerCase() === name) || { ...tripAircraft, name: leg.aircraftSpec?.name || leg.aircraftType };
    };
    if (has("multiLegs") && Array.isArray(s.multiLegs) && s.multiLegs.length) {
      setMultiLegs(
        s.multiLegs.map((m: any, i: number) => ({
          ...m,
          exteriorPhoto: legPhoto(i, "exteriorPhoto", m.exteriorPhoto),
          cabinPhoto: legPhoto(i, "cabinPhoto", m.cabinPhoto)
        }))
      );
    } else if (savedLegs.length) {
      setMultiLegs(
        savedLegs.map((leg: any, i: number) => {
          const spec = leg.aircraftSpec || {};
          const buying = Number(leg.buyingPrice ?? legOps[i]?.buyingPrice ?? legPricing[i]?.buyingPrice) || undefined;
          return {
            id: `leg-${i + 1}`,
            origin: leg.origin || airportsData[0],
            destination: leg.destination || airportsData[1],
            flightDate: leg.flightDate || "",
            departureTime: leg.departureTimeLocal || "10:00",
            ...(leg.arrivalEdited && leg.arrivalTimeLocal ? { arrivalTime: leg.arrivalTimeLocal, arrivalEdited: true } : {}),
            aircraft: aircraftFor(leg),
            operatorId: legOps[i]?.operatorId || undefined,
            buyingPrice: buying,
            exteriorPhoto: spec.exteriorPhoto || undefined,
            cabinPhoto: spec.cabinPhoto || undefined,
            ...(spec.yearOfMake !== undefined ? { yearOfMake: spec.yearOfMake } : {}),
            ...(spec.yearOfRefurbishment !== undefined ? { yearOfRefurbishment: spec.yearOfRefurbishment } : {}),
            ...(spec.seats !== undefined ? { seats: spec.seats } : {}),
            ...(spec.smokingCabin !== undefined ? { smokingCabin: spec.smokingCabin } : {}),
            ...(spec.lavatoryOnBoard !== undefined ? { lavatoryOnBoard: spec.lavatoryOnBoard } : {}),
            ...(spec.lavatoryType ? { lavatoryType: spec.lavatoryType } : {})
          } as MultiLegItem;
        })
      );
    }
    if (has("sameAircraftOnAllLegs")) setSameAircraftOnAllLegs(Boolean(s.sameAircraftOnAllLegs));
    else {
      const names = savedLegs.map((l: any) => String(l.aircraftSpec?.name || l.aircraftType || "").toLowerCase()).filter(Boolean);
      setSameAircraftOnAllLegs(names.length < 2 || names.every((n: string) => n === names[0]));
    }
    setSelectedAircraft(tripAircraft);
    const opId = (has("selectedOperatorId") && s.selectedOperatorId) || legOps[0]?.operatorId;
    if (opId && operators.some((o) => o.id === opId)) setSelectedOperatorId(opId);
    const cost = has("operatorFlightCost")
      ? Number(s.operatorFlightCost) || 0
      : Number(t.pricing?.operatorCost ?? t.pricing?.flightPrice) || 0;
    setOperatorFlightCost(cost);
    const ext = t.aircraftCustomImages?.exterior || t.aircraft?.imageExterior;
    const cab = t.aircraftCustomImages?.interior || t.aircraft?.imageInterior;
    if (ext) setCustomExteriorPhoto(ext);
    if (cab) setCustomCabinPhoto(cab);
    const views: string[] = Array.isArray(t.aircraftCustomImages?.cabinViews) ? t.aircraftCustomImages.cabinViews.filter(Boolean) : [];
    if (views.length) {
      setUploadedPhotos(
        views.map((url, i) => ({ id: `photo-saved-${i + 1}`, url, name: `Photo ${i + 1}`, isOperator: true, timestamp: Date.now() - i }))
      );
    }

    // Passengers, luggage and pets
    const pax = Number(l0?.paxCount) || Number(t.passengerCount) || 0;
    if (pax) setPaxCount(pax);
    const savedLug: any = (t as any).luggage || {};
    const savedSizes = savedLug.sizes;
    if (has("luggageLarge")) setLuggageLarge(Number(s.luggageLarge) || 0);
    else if (savedSizes && typeof savedSizes.large === "number") setLuggageLarge(savedSizes.large);
    else if (has("luggagePieces")) setLuggageLarge(Number(s.luggagePieces) || 0);
    else if (typeof savedLug.suitcases === "number") setLuggageLarge(savedLug.suitcases);
    if (has("luggageMedium")) setLuggageMedium(Number(s.luggageMedium) || 0);
    else if (savedSizes && typeof savedSizes.medium === "number") setLuggageMedium(savedSizes.medium);
    if (has("luggageSoft")) setLuggageSoft(Number(s.luggageSoft) || 0);
    else if (savedSizes && typeof savedSizes.soft === "number") setLuggageSoft(savedSizes.soft);
    if (has("luggageWeightKg")) setLuggageWeightKg(Number(s.luggageWeightKg) || 0);
    else if (typeof savedLug.totalWeightKg === "number") setLuggageWeightKg(savedLug.totalWeightKg);
    if (has("luggagePieces")) setLuggagePieces(Number(s.luggagePieces) || 0);
    if (has("oversizeItems")) setOversizeItems(String(s.oversizeItems || ""));
    else if (savedLug.specialLuggageDescription || savedLug.oversize) setOversizeItems(String(savedLug.specialLuggageDescription || savedLug.oversize || ""));
    const savedPets: any[] = Array.isArray(t.pets) ? t.pets : [];
    setHasPets(savedPets.length > 0 || Boolean(t.petDetails?.hasPets));
    if (savedPets.length) {
      setPets(
        savedPets.map((p: any, i: number) => ({
          ...newPetRow(),
          id: String(p.id || `pet-${i + 1}`),
          name: String(p.name || ""),
          species: String(p.species || "Dog"),
          breed: String(p.breed || ""),
          weightKg: Number(p.weightKg) || 0,
          travels: String(p.travels || "In cabin, in carrier"),
          documents: String(p.documents || "EU pet passport"),
          documentNumber: String(p.documentNumber || ""),
          notes: String(p.notes || ""),
          legs: Array.isArray(p.legs) ? p.legs.map((x: any) => Number(x)).filter((x: number) => x >= 0) : undefined
        }))
      );
    }

    // Services and their prices
    if (s && has("serviceOptions")) {
      setServiceOptions({ ...s.serviceOptions });
      setHasGroundTransport(Boolean(s.hasGroundTransport));
      setGroundLegsEnabled({ ...(s.groundLegsEnabled || {}) });
      setGroundTransfers({ ...(s.groundTransfers || {}) });
      setHasHeliTransfer(Boolean(s.hasHeliTransfer));
      setHeliLegsEnabled({ ...(s.heliLegsEnabled || {}) });
      setHeliTransfers({ ...(s.heliTransfers || {}) });
      setCustomServices(Array.isArray(s.customServices) ? s.customServices : []);
      if (has("limousinePrice")) setLimousinePrice(Number(s.limousinePrice) || 0);
      if (has("helicopterPrice")) setHelicopterPrice(Number(s.helicopterPrice) || 0);
      if (has("cateringPrice")) setCateringPrice(Number(s.cateringPrice) || 0);
      if (has("deicingPrice")) setDeicingPrice(Number(s.deicingPrice) || 0);
      if (has("carbonOffsetPrice")) setCarbonOffsetPrice(Number(s.carbonOffsetPrice) || 0);
    } else {
      const quoted: any[] = (Array.isArray(t.tripServices) ? t.tripServices : []).filter((x: any) => x && x.source !== "added");
      const opts = { limousine: false, helicopter: false, catering: false, deicing: false, carbonOffset: false };
      const gEnabled: Record<string, boolean> = {};
      const gTransfers: Record<string, any> = {};
      const hEnabled: Record<string, boolean> = {};
      const hTransfers: Record<string, any> = {};
      const custom: CustomService[] = [];
      quoted.forEach((x: any) => {
        const id = String(x.id || "");
        const price = Number(x.clientPrice) || 0;
        const g = id.match(/^q-ground-(arr|dep)-(leg-\d+)$/);
        const h = id.match(/^q-heli-(leg-\d+)$/);
        if (g) {
          const k = g[2];
          gEnabled[k] = true;
          const cur = gTransfers[k] || {
            arrivalRequired: false,
            arrivalDropoff: "",
            arrivalVehicle: "Sedan",
            arrivalPrice: 0,
            departureRequired: false,
            departurePickup: "",
            departureVehicle: "Sedan",
            departurePrice: 0,
            passengers: Number(x.passengers) || pax || 1,
            specialRequests: String(x.instructions || "")
          };
          if (g[1] === "arr") Object.assign(cur, { arrivalRequired: true, arrivalDropoff: String(x.location || ""), arrivalVehicle: x.vehicle || "Sedan", arrivalPrice: price });
          else Object.assign(cur, { departureRequired: true, departurePickup: String(x.location || ""), departureVehicle: x.vehicle || "Sedan", departurePrice: price });
          gTransfers[k] = cur;
        } else if (h) {
          const k = h[1];
          const dep = x.timing === "departure";
          hEnabled[k] = true;
          hTransfers[k] = {
            transferType: x.timing === "departure" || x.timing === "both" ? x.timing : "arrival",
            passengers: Number(x.passengers) || pax || 1,
            prefType: String(x.helicopterType || ""),
            depArrLocation: dep ? "" : String(x.from || ""),
            destination: dep ? "" : String(x.to || ""),
            arrivalAirport: dep ? undefined : String(x.from || ""),
            arrivalDestination: dep ? undefined : String(x.to || ""),
            arrivalPrice: dep ? undefined : price,
            departurePickup: dep ? String(x.from || "") : undefined,
            departureAirport: dep ? String(x.to || "") : undefined,
            departurePrice: dep ? price : undefined,
            clientPrice: price,
            luggageDetails: String(x.luggage || ""),
            specialRequests: String(x.instructions || "")
          };
        } else if (id === "q-limo") {
          opts.limousine = true;
          setLimousinePrice(price);
        } else if (id === "q-heli") {
          opts.helicopter = true;
          setHelicopterPrice(price);
        } else if (id === "q-catering") {
          opts.catering = true;
          setCateringPrice(price);
        } else if (id === "q-deicing") {
          opts.deicing = true;
          setDeicingPrice(price);
        } else if (id === "q-carbon") {
          opts.carbonOffset = true;
          setCarbonOffsetPrice(price);
        } else if (id.startsWith("q-")) {
          custom.push({ id: id.slice(2), name: String(x.title || "Service"), details: String(x.instructions || ""), price, leg: Number(x.legNumber) || 1 });
        }
      });
      if (!quoted.length) {
        // Older versions without service cards: the switches saved on the version
        opts.limousine = Boolean(t.services?.limousineService);
        opts.helicopter = Boolean(t.services?.helicopterService);
        opts.catering = Boolean(t.services?.vipCateringDetails);
        opts.deicing = Boolean(t.services?.deicingInsurance && t.services.deicingInsurance !== "none");
        opts.carbonOffset = Boolean(t.services?.carbonOffset && t.services.carbonOffset !== "none");
        if (opts.deicing && t.services?.deicingCostPerLeg) setDeicingPrice(Number(t.services.deicingCostPerLeg) || 0);
        if (opts.carbonOffset && t.services?.carbonOffsetRatePerHour) setCarbonOffsetPrice(Number(t.services.carbonOffsetRatePerHour) || 0);
      }
      const anyGround = Object.keys(gEnabled).length > 0;
      const anyHeli = Object.keys(hEnabled).length > 0;
      setHasGroundTransport(anyGround);
      setGroundLegsEnabled(gEnabled);
      setGroundTransfers(gTransfers);
      setHasHeliTransfer(anyHeli);
      setHeliLegsEnabled(hEnabled);
      setHeliTransfers(hTransfers);
      setServiceOptions({ ...opts, limousine: opts.limousine || anyGround, helicopter: opts.helicopter || anyHeli });
      setCustomServices(custom);
    }

    // Passenger fees
    if (s && has("passengerFeesItemised")) {
      setPassengerFeesItemised(Boolean(s.passengerFeesItemised));
      setPassengerFeeLegs(Array.isArray(s.passengerFeeLegs) ? s.passengerFeeLegs : [0]);
      setPassengerFeesDesc(String(s.passengerFeesDesc || ""));
      setPassengerFeesAmount(Number(s.passengerFeesAmount) || 0);
      setPassengerFeesCharged(s.passengerFeesCharged === "flat" ? "flat" : "pax");
      setPassengerFeesPax(Number(s.passengerFeesPax) || pax || 1);
    } else {
      const fee: any = Array.isArray(t.passengerFeeItems) ? t.passengerFeeItems[0] : null;
      if (fee) {
        setPassengerFeesItemised(true);
        setPassengerFeesDesc(String(fee.description || ""));
        setPassengerFeesAmount(Number(fee.amount) || 0);
        setPassengerFeesCharged(fee.charged === "flat" ? "flat" : "pax");
        setPassengerFeesPax(Number(fee.pax) || pax || 1);
        const legsList = (Array.isArray(fee.legs) ? fee.legs : []).map((n: any) => Number(n) - 1).filter((n: number) => n >= 0);
        if (legsList.length) setPassengerFeeLegs(legsList);
      } else if (t.pricing && !Number(t.pricing.passengerFees)) {
        setPassengerFeesItemised(false);
      }
    }
    // Fee lines: saved as lines; older versions saved one fee for a set of legs, read as one line per leg
    {
      const fromLegacy = (): FeeRow[] => {
        if (s && has("passengerFeesItemised")) {
          if (!s.passengerFeesItemised || !(Number(s.passengerFeesAmount) > 0)) return [];
          const ls: number[] = Array.isArray(s.passengerFeeLegs) && s.passengerFeeLegs.length ? s.passengerFeeLegs : [0];
          return ls.map((i) => ({
            id: uid("fee"),
            leg: Number(i) + 1,
            side: "Departure" as const,
            desc: String(s.passengerFeesDesc || ""),
            amount: Number(s.passengerFeesAmount) || 0,
            how: s.passengerFeesCharged === "flat" ? ("flat" as const) : ("pax" as const)
          }));
        }
        const items: any[] = Array.isArray(t.passengerFeeItems) ? t.passengerFeeItems : [];
        return items.flatMap((f: any) =>
          (Array.isArray(f.legs) && f.legs.length ? f.legs : [1]).map((n: any) => ({
            id: uid("fee"),
            leg: Number(n) || 1,
            side: f.side === "Arrival" ? ("Arrival" as const) : ("Departure" as const),
            desc: String(f.description || ""),
            amount: Number(f.amount) || 0,
            how: f.charged === "flat" ? ("flat" as const) : ("pax" as const)
          }))
        );
      };
      setFeeRows(
        s && Array.isArray(s.feeRows)
          ? s.feeRows.map((r: any) => ({
              id: String(r.id || uid("fee")),
              leg: Number(r.leg) || 1,
              side: r.side === "Arrival" ? "Arrival" : "Departure",
              desc: String(r.desc || ""),
              amount: Number(r.amount) || 0,
              how: r.how === "flat" ? "flat" : "pax"
            }))
          : fromLegacy()
      );
    }
    // Weapons, carry-on bags, the source and the Curator picked for a quote built from scratch
    {
      const fromLegs: WeaponItem[] = [];
      (t.legs || []).forEach((l: any, li: number) => {
        const items: any[] = Array.isArray(l?.weapons?.items) ? l.weapons.items : [];
        items.forEach((w: any) => {
          const id = String(w.id || uid("wpn"));
          const found = fromLegs.find((x) => x.id === id);
          if (found) found.legs = Array.from(new Set([...(found.legs || []), li]));
          else fromLegs.push({ id, type: String(w.type || ""), count: Number(w.count) || 1, clearance: w.clearance === "Cleared" || w.clearance === "Pending" ? w.clearance : "Not yet declared", permit: String(w.permit || ""), legs: [li] });
        });
      });
      const ws: WeaponItem[] = s && Array.isArray(s.weapons) ? s.weapons : fromLegs;
      setWeapons(ws);
      setHasWeapons(s && has("hasWeapons") ? Boolean(s.hasWeapons) : ws.length > 0);
      if (s && has("carryOnBags")) setCarryOnBags(Number(s.carryOnBags) || 0);
      else if (typeof (t as any).luggage?.sizes?.cabin === "number") setCarryOnBags((t as any).luggage.sizes.cabin);
      else if (typeof (t as any).luggage?.carryOn === "number") setCarryOnBags((t as any).luggage.carryOn);
      if (s && has("quoteSource")) setQuoteSource(String(s.quoteSource || "Phone"));
      if (s && s.pickedCurator && s.pickedCurator.email) setPickedCurator({ email: String(s.pickedCurator.email), name: String(s.pickedCurator.name || "") });
    }

    // Services pricing, line overrides and the tax exemption (kept through the booking and its revisions)
    if (s && has("servicesApplyMargins")) setServicesApplyMargins(Boolean(s.servicesApplyMargins));
    setFloatingFleet(Boolean(t.floatingFleet || (s && s.floatingFleet)));
    if (s && has("legPaxOverride") && s.legPaxOverride && typeof s.legPaxOverride === "object") setLegPaxOverride(s.legPaxOverride);
    if (s && has("serviceBuying") && s.serviceBuying && typeof s.serviceBuying === "object") setServiceBuying(s.serviceBuying);
    if (s && has("lineOverrides") && s.lineOverrides && typeof s.lineOverrides === "object") setLineOverrides(s.lineOverrides);
    if ((s && has("taxExempt")) || t.pricing?.taxExempt) {
      setTaxExempt(Boolean(s && has("taxExempt") ? s.taxExempt : t.pricing?.taxExempt));
      setTaxExemptWording(String((s && s.taxExemptWording) || t.pricing?.taxExemptWording || ""));
    }

    // Margins: the same amounts as the version being revised
    if (s && has("companyMarginTierPct")) {
      setCompanyMarginTierPct(Number(s.companyMarginTierPct) || 0);
      setCompanyMarginOverride(Boolean(s.companyMarginOverride));
      setCompanyMarginOverrideAmount(Number(s.companyMarginOverrideAmount) || 0);
      setCompanyMarginText(String(s.companyMarginText ?? ""));
      // The Curator's mark-up is the quote's rate × (buying + company margin): a revision recomputes it from the
      // rate, so a changed buying price never leaves an old amount (and a different %) behind. A stored euro
      // amount is kept only when the quote had no rate.
      // A version booked from an options quote stores the chosen option's mark-up as a fixed amount next to the
      // quote's first rate, which can differ (option B at 4 % on a 5 % request). The rate the client accepted is
      // that amount over its base: recomputing at the first rate moved the price on every revision.
      let ratePct = Number(s.agentMarginTierPct) || 0;
      if (Boolean(s.agentMarginOverride) && ratePct > 0 && Boolean(s.companyMarginOverride)) {
        const legsBuy = Array.isArray(s.multiLegs) ? s.multiLegs.reduce((a: number, m: any) => a + (Number(m?.buyingPrice) || 0), 0) : 0;
        const buying = legsBuy > 0 ? legsBuy : Number(s.operatorFlightCost) || 0;
        const base = buying + (Number(s.companyMarginOverrideAmount) || 0);
        const amount = Number(s.agentMarginOverrideAmount) || 0;
        if (base > 0 && amount > 0) {
          const accepted = Math.round((amount / base) * 100 * 1e6) / 1e6;
          if (Math.abs(accepted - ratePct) > 0.0001) ratePct = accepted;
        }
      }
      setAgentMarginTierPct(ratePct);
      const keepAmount = Boolean(s.agentMarginOverride) && !(ratePct > 0);
      setAgentMarginOverride(keepAmount);
      setAgentMarginOverrideAmount(Number(s.agentMarginOverrideAmount) || 0);
      setAgentMarginText(keepAmount ? String(s.agentMarginText ?? "") : "");
      setCuratorCapReason(String(s.curatorCapReason || ""));
    } else if (t.pricing) {
      const cm = Number(t.pricing.companyMargin) || 0;
      const am = Number(t.pricing.agentCommission) || 0;
      const cPct = Number(t.adminMarginValue) || 0;
      const aPct = Number(t.commissionPercentage) || 0;
      setCompanyMarginTierPct(cPct);
      setCompanyMarginText(`${cPct} %`);
      setCompanyMarginOverride(true);
      setCompanyMarginOverrideAmount(cm);
      setAgentMarginTierPct(aPct);
      setAgentMarginText(`${aPct} %`);
      setAgentMarginOverride(true);
      setAgentMarginOverrideAmount(am);
    }

    // Currency, validity, print and send choices, taxes
    const cur = t.pricing?.currency;
    if (cur === "EUR" || cur === "USD" || cur === "GBP" || cur === "CHF") setCurrency(cur);
    // A revised quote starts a new validity when it is sent (P2-3): options 24 h, a single quote 48 h; a booking
    // revision keeps the trip's
    if (isBookingRevision) {
      if (t.quoteExpirationDate) setValidUntil(String(t.quoteExpirationDate));
    } else {
      const multi = t.quoteKind === "options" && Array.isArray(t.options) && t.options.length > 1;
      const vd = new Date(Date.now() + (multi ? 24 : 48) * 3600 * 1000);
      setValidUntil(
        multi
          ? `${vd.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${vd.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} LT`
          : `${vd.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} 18:00 LT`
      );
    }
    const d = t.docOptions || {};
    if (typeof d.showPricePerLeg === "boolean") setDocPricePerLeg(d.showPricePerLeg);
    if (typeof d.servicesOneLine === "boolean") setDocServicesOneLine(d.servicesOneLine);
    if (typeof d.showServicePrices === "boolean") setDocServicePrices(d.showServicePrices);
    if (t.sendTo && typeof t.sendTo === "object") {
      setSendToClient(t.sendTo.client !== false);
      setSendToCurator(Boolean(t.sendTo.curator) || Boolean(t.agentEmail));
      setSendWhatsApp(Boolean(t.sendTo.whatsapp));
    } else if (t.agentEmail) {
      setSendToCurator(true);
    }
    if (t.taxOverrides && typeof t.taxOverrides === "object") setTaxOverrides(t.taxOverrides);
    if (Array.isArray(t.taxChangeLog)) setTaxChangeLog(t.taxChangeLog);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceTrip]);

  // Revise booking → passenger counts from the trip's Passengers tab (?pax=5,4,5): a change that alters the
  // passenger fees is made as a new version (client change 8, build pack §7 F9)
  const paxParamApplied = React.useRef(false);
  useEffect(() => {
    const raw = searchParams.get("pax");
    if (!raw || !sourceTrip || paxParamApplied.current || appliedTripRef.current !== String(sourceTrip.id || "")) return;
    paxParamApplied.current = true;
    const ns = raw.split(",").map((n) => Math.max(1, Math.min(19, parseInt(n, 10) || 0)));
    if (!ns.length) return;
    setPaxCount(ns[0]);
    const o: Record<number, number> = {};
    ns.forEach((n, idx) => {
      if (idx > 0 && n !== ns[0]) o[idx] = n;
    });
    setLegPaxOverride(o);
    toast(`Passengers per leg set to ${ns.join(" / ")}. Check the fees in step 5, then save the revision.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceTrip, searchParams]);

  // Helper for per-leg photo picker
  const openPhotoPickerForLeg = (legIndex: number) => {
    setActiveLegForPhotoIndex(legIndex);
    setPhotoScope({ opt: "A", leg: sameAircraftOnAllLegs ? null : legIndex });
    setIsPhotoPickerOpen(true);
  };

  const updateLegField = (index: number, field: string, value: any) => {
    setMultiLegs((prev) => {
      const next = [...prev];
      while (next.length <= index) {
        next.push({
          id: `leg-${next.length + 1}`,
          origin: destAirport,
          destination: originAirport,
          flightDate: returnFlightDate,
          departureTime: returnDepartureTime,
          aircraft: selectedAircraft,
          operatorId: selectedOperatorId,
          buyingPrice: Math.round(operatorFlightCost / 2),
        });
      }
      const cur: any = next[index];
      next[index] = { ...cur, [field]: typeof value === "function" ? value(cur[field]) : value };
      return next;
    });
  };

  const displayLegs = useMemo(() => {
    if (tripType === "multi_leg") {
      return multiLegs;
    }
    // Every value comes from the quote itself: the leg's own entry, else the aircraft chosen for the quote.
    // Nothing is invented (no sample operator, year or buying price), so a revision keeps exactly what was saved.
    const legOf = (
      i: number,
      origin: any,
      destination: any,
      date: string,
      time: string,
      oneWay: boolean
    ): MultiLegItem => {
      const m: Partial<MultiLegItem> = multiLegs[i] || {};
      const first: Partial<MultiLegItem> = multiLegs[0] || {};
      const named = (a?: Aircraft) => (a && String(a.name || "").trim() ? a : undefined);
      const ac: Aircraft = named(m.aircraft) || named(first.aircraft) || selectedAircraft;
      const acAny = ac as any;
      const legCount = tripType === "round_trip" ? 2 : 1;
      const buying = oneWay
        ? operatorFlightCost || m.buyingPrice || 0
        : m.buyingPrice ?? (operatorFlightCost > 0 ? Math.round((operatorFlightCost / legCount) * 100) / 100 : 0);
      return {
        id: `leg-${i + 1}`,
        origin,
        destination,
        flightDate: date,
        departureTime: time,
        arrivalTime: i === 0 ? arrivalTime : i === 1 ? returnArrivalTime : m.arrivalTime,
        arrivalEdited: i === 0 ? arrivalEdited : i === 1 ? returnArrivalEdited : m.arrivalEdited,
        aircraft: ac,
        operatorId: oneWay ? selectedOperatorId || m.operatorId : m.operatorId || first.operatorId || selectedOperatorId,
        buyingPrice: buying,
        // The quote-wide photos apply only when every leg flies the same aircraft; otherwise each leg keeps its own
        exteriorPhoto: m.exteriorPhoto || (oneWay || sameAircraftOnAllLegs ? customExteriorPhoto : "") || undefined,
        cabinPhoto: m.cabinPhoto || (oneWay || sameAircraftOnAllLegs ? customCabinPhoto : "") || undefined,
        extraPhotos: m.extraPhotos,
        yearOfMake: m.yearOfMake ?? first.yearOfMake ?? acAny.yearOfManufacture ?? undefined,
        yearOfRefurbishment: m.yearOfRefurbishment ?? first.yearOfRefurbishment ?? acAny.yearOfRefurbishment ?? undefined,
        seats: m.seats ?? first.seats ?? ac.passengers,
        smokingCabin: m.smokingCabin ?? first.smokingCabin ?? false,
        lavatoryOnBoard: m.lavatoryOnBoard ?? first.lavatoryOnBoard ?? true,
        lavatoryType: m.lavatoryType || first.lavatoryType || "Enclosed"
      };
    };
    if (tripType === "round_trip") {
      return [
        legOf(0, originAirport, destAirport, flightDate, departureTime, false),
        legOf(1, destAirport, originAirport, returnFlightDate, returnDepartureTime, false)
      ];
    }
    return [legOf(0, originAirport, destAirport, flightDate, departureTime, true)];
  }, [tripType, multiLegs, originAirport, destAirport, flightDate, departureTime, arrivalTime, arrivalEdited, returnFlightDate, returnDepartureTime, returnArrivalTime, returnArrivalEdited, selectedAircraft, selectedOperatorId, operatorFlightCost, customExteriorPhoto, customCabinPhoto, sameAircraftOnAllLegs]);

  // Same aircraft on every leg → printed once, and one charter line by default
  const allLegsSameAircraft = useMemo(() => {
    const names = displayLegs.map((l: any) => String(l.aircraft?.name || "").toLowerCase());
    return names.length < 2 || names.every((n) => n === names[0]);
  }, [displayLegs]);
  const docOptionsValue = {
    showPricePerLeg: docPricePerLeg === null ? !allLegsSameAircraft : docPricePerLeg,
    servicesOneLine: docServicesOneLine,
    showServicePrices: docServicePrices
  };

  // Effective operator cost across legs (from Step 04 buying prices)
  const effectiveOperatorFlightCost = useMemo(() => {
    if (displayLegs.length > 0) {
      const sum = displayLegs.reduce((acc, leg) => acc + (leg.buyingPrice || 0), 0);
      return sum > 0 ? sum : operatorFlightCost;
    }
    return operatorFlightCost;
  }, [displayLegs, operatorFlightCost]);

  // Dynamic Ground Transportation Total (Image 7)
  const groundServicesTotal = useMemo(() => {
    if (!hasGroundTransport) return 0;
    let sum = 0;
    Object.entries(groundLegsEnabled).forEach(([legKey, enabled]) => {
      if (enabled && groundTransfers[legKey]) {
        const item = groundTransfers[legKey];
        if (item.arrivalRequired) sum += item.arrivalPrice || 0;
        if (item.departureRequired) sum += item.departurePrice || 0;
      }
    });
    return sum;
  }, [hasGroundTransport, groundLegsEnabled, groundTransfers]);

  // Dynamic Helicopter Transfer Total (Image 6)
  const heliServicesTotal = useMemo(() => {
    if (!hasHeliTransfer) return 0;
    let sum = 0;
    Object.entries(heliLegsEnabled).forEach(([legKey, enabled]) => {
      if (enabled && heliTransfers[legKey]) {
        sum += heliTransfers[legKey].clientPrice || 0;
      }
    });
    return sum;
  }, [hasHeliTransfer, heliLegsEnabled, heliTransfers]);

  // Financial Calculations
  const customServicesTotal = customServices.reduce((sum, item) => sum + item.price, 0);
  const servicesSellingTotal =
    (hasGroundTransport ? groundServicesTotal : (serviceOptions.limousine ? limousinePrice : 0)) +
    (hasHeliTransfer ? heliServicesTotal : (serviceOptions.helicopter ? helicopterPrice : 0)) +
    (serviceOptions.catering ? cateringPrice : 0) +
    (serviceOptions.deicing ? deicingPrice : 0) +
    (serviceOptions.carbonOffset ? carbonOffsetPrice : 0) +
    customServicesTotal;

  // Passenger fees line at cost (Step 06 - Screen 1 design)
  // Keep the selected fee legs valid when legs are added or removed (one-way, round trip, multi-leg)
  useEffect(() => {
    const legCount = displayLegs.length;
    setPassengerFeeLegs((prev) => {
      const kept = prev.filter((i) => i >= 0 && i < legCount);
      if (kept.length > 0 && kept.length === prev.length) return prev;
      if (kept.length > 0) return kept;
      return [Math.max(0, legCount - 1)];
    });
  }, [displayLegs.length]);

  const passengerFeePerLeg = useMemo(() => {
    if (!passengerFeesItemised) return 0;
    return passengerFeesCharged === "pax"
      ? passengerFeesAmount * (passengerFeesPax || paxCount || 1)
      : passengerFeesAmount;
  }, [passengerFeesItemised, passengerFeesCharged, passengerFeesAmount, passengerFeesPax, paxCount]);

  const passengerFeeLegsSorted = useMemo(
    () => Array.from(new Set(feeRows.map((r) => r.leg - 1))).filter((i) => i >= 0 && i < displayLegs.length).sort((a, b) => a - b),
    [feeRows, displayLegs.length]
  );

  const passengerFeeAppliesToAll = displayLegs.length > 1 && passengerFeeLegsSorted.length === displayLegs.length;

  const passengerFeeLegsLabel = useMemo(() => {
    const sel = passengerFeeLegsSorted;
    if (sel.length === 0) return "no leg";
    if (displayLegs.length > 1 && sel.length === displayLegs.length) {
      return displayLegs.length === 2 ? "both legs" : "all legs";
    }
    if (sel.length === 1) return `leg ${sel[0] + 1}`;
    return `legs ${sel.slice(0, -1).map((i) => i + 1).join(", ")} & ${sel[sel.length - 1] + 1}`;
  }, [passengerFeeLegsSorted, displayLegs.length]);

  const handleTogglePassengerFeeLeg = (legIndex: number | "all") => {
    const legCount = displayLegs.length;
    if (legIndex === "all") {
      setPassengerFeeLegs(Array.from({ length: legCount }, (_, i) => i));
      return;
    }
    // One or two legs: behaves like a single choice (Leg 1 / Leg 2 / Both)
    if (legCount <= 2) {
      setPassengerFeeLegs([legIndex]);
      return;
    }
    // Multi-leg: pick one or more legs. Clicking a leg while "All legs" is on selects just that leg.
    setPassengerFeeLegs((prev) => {
      const current = prev.filter((i) => i < legCount);
      if (current.length === legCount) return [legIndex];
      if (current.includes(legIndex)) {
        const next = current.filter((i) => i !== legIndex);
        return next.length > 0 ? next : current;
      }
      return [...current, legIndex];
    });
  };

  const legPaxOf = useCallback((i: number) => (i > 0 && Number(legPaxOverride[i]) > 0 ? Number(legPaxOverride[i]) : Math.max(1, Number(paxCount) || 1)), [legPaxOverride, paxCount]);
  // A per-passenger fee takes its quantity from that leg's passenger count (client change 8: never typed)
  const feeCostOfRow = useCallback(
    (r: FeeRow) => r2(r.how === "pax" ? (Number(r.amount) || 0) * legPaxOf(r.leg - 1) : Number(r.amount) || 0),
    [legPaxOf]
  );
  const liveFeeRows = useMemo(() => feeRows.filter((r) => r.leg >= 1 && r.leg <= displayLegs.length), [feeRows, displayLegs.length]);
  const feeCostOfLeg = useCallback(
    (i: number) => r2(liveFeeRows.filter((r) => r.leg === i + 1).reduce((a, r) => a + feeCostOfRow(r), 0)),
    [liveFeeRows, feeCostOfRow]
  );
  const passengerFeesLineAtCost = useMemo(() => r2(liveFeeRows.reduce((a, r) => a + feeCostOfRow(r), 0)), [liveFeeRows, feeCostOfRow]);
  const feeLabelOf = useCallback(
    (r: FeeRow) => {
      const l: any = displayLegs[r.leg - 1] || {};
      const at = r.side === "Arrival" ? l.destination?.icao : l.origin?.icao;
      return r.desc.trim() || `${r.side} charge${at ? ` ${at}` : ""}`;
    },
    [displayLegs]
  );
  const feeLines: FeeLineIn[] = useMemo(
    () =>
      liveFeeRows
        .map((r) => ({ key: `fee-${r.id}`, leg: r.leg, label: `${feeLabelOf(r)} · leg ${r.leg}`, cost: feeCostOfRow(r) }))
        .filter((f) => f.cost > 0),
    [liveFeeRows, feeCostOfRow, feeLabelOf]
  );

  // Total Cost Base: Direct Buying Prices + Passenger Fees at Cost
  const totalCostBase = effectiveOperatorFlightCost + passengerFeesLineAtCost;

  // Margin tier from Settings, decided by this quote's own buying value (build pack §11). The label and the
  // amount come from the same calculation, so they can never disagree.
  const marginTier = useMemo(() => {
    const tiers = (settings?.marginTiers || []).slice().sort((a: any, b: any) => (Number(a.minCost) || 0) - (Number(b.minCost) || 0));
    const v = Number(effectiveOperatorFlightCost) || 0;
    const hit =
      tiers.find((t: any) => v >= (Number(t.minCost) || 0) && (t.maxCost === null || t.maxCost === undefined || v < Number(t.maxCost))) ||
      tiers[tiers.length - 1];
    return hit ? { pct: Number(hit.marginPercent) || 0, label: String(hit.label || "").replace(/\s*\(Tier \d\)\s*$/i, "") } : { pct: companyMarginTierPct, label: "" };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.marginTiers, effectiveOperatorFlightCost]);
  useEffect(() => {
    if (marginTier.pct !== companyMarginTierPct) setCompanyMarginTierPct(marginTier.pct);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marginTier.pct]);

  // Company Margin calculation: Handles override cleanly as normal currency figure!
  const companyMarginAmount = useMemo(() => {
    if (companyMarginOverride) {
      return Number(companyMarginOverrideAmount) || 0;
    }
    const text = companyMarginText.trim();
    if (text && !text.includes("%") && (/[€$£]/.test(text) || parseFloat(text.replace(/[^0-9.]/g, "")) >= 100)) {
      const parsed = parseFloat(text.replace(/[^0-9.]/g, ""));
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    // Tier % × buying price (passenger fees are passed on at cost and carry no margin)
    return Math.round((effectiveOperatorFlightCost * marginTier.pct) / 100 * 100) / 100;
  }, [companyMarginOverride, companyMarginOverrideAmount, companyMarginText, effectiveOperatorFlightCost, marginTier.pct]);

  // Curator / Agent Mark-up calculation: Handles override cleanly as normal currency figure!
  const agentMarginAmount = useMemo(() => {
    if (agentMarginOverride) {
      return Number(agentMarginOverrideAmount) || 0;
    }
    const text = agentMarginText.trim();
    if (text && !text.includes("%") && (/[€$£]/.test(text) || parseFloat(text.replace(/[^0-9.]/g, "")) >= 100)) {
      const parsed = parseFloat(text.replace(/[^0-9.]/g, ""));
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    // Curator rate × (buying + company margin) (build pack §11); passenger fees stay at cost
    return Math.round(((effectiveOperatorFlightCost + companyMarginAmount) * agentMarginTierPct) / 100 * 100) / 100;
  }, [agentMarginOverride, agentMarginOverrideAmount, agentMarginText, effectiveOperatorFlightCost, companyMarginAmount, agentMarginTierPct]);

  // Every service on the quote at its selling price (one line per service, keyed like its tax line)
  const serviceTaxLines = useMemo<TaxableLine[]>(() => {
    const out: TaxableLine[] = [];
    const legOf = (i: number) => displayLegs[i] as any;
    const first = legOf(0) || {};
    if (hasGroundTransport) {
      displayLegs.forEach((leg: any, i) => {
        const k = `leg-${i + 1}`;
        const g = groundTransfers[k];
        if (!groundLegsEnabled[k] || !g) return;
        if (g.arrivalRequired)
          out.push({ key: `ground-arr-${k}`, label: `Ground transfer · arrival · leg ${i + 1}`, kind: "ground", legNumber: i + 1, country: countryOf(leg.destination), amount: g.arrivalPrice || 0, date: leg.flightDate });
        if (g.departureRequired)
          out.push({ key: `ground-dep-${k}`, label: `Ground transfer · departure · leg ${i + 1}`, kind: "ground", legNumber: i + 1, country: countryOf(leg.origin), amount: g.departurePrice || 0, date: leg.flightDate });
      });
    } else if (serviceOptions.limousine) {
      out.push({ key: "limo", label: "VIP limousine", kind: "ground", legNumber: 1, country: countryOf(destAirport), amount: limousinePrice, date: first.flightDate });
    }
    if (hasHeliTransfer) {
      displayLegs.forEach((leg: any, i) => {
        const k = `leg-${i + 1}`;
        const h = heliTransfers[k];
        if (!heliLegsEnabled[k] || !h) return;
        const c = countryOf(leg.destination);
        out.push({ key: `heli-${k}`, label: `Helicopter transfer · leg ${i + 1}`, kind: "helicopter", legNumber: i + 1, from: c, to: c, amount: h.clientPrice || 0, pax: Number(h.passengers) || paxCount, date: leg.flightDate });
      });
    } else if (serviceOptions.helicopter) {
      const c = countryOf(destAirport);
      out.push({ key: "heli", label: "Helicopter transfer", kind: "helicopter", legNumber: 1, from: c, to: c, amount: helicopterPrice, pax: paxCount, date: first.flightDate });
    }
    const svc = (key: string, label: string, amount: number) =>
      out.push({ key, label, kind: "service", legNumber: 1, from: countryOf(first.origin), to: countryOf(first.destination), country: countryOf(first.origin), amount, date: first.flightDate });
    if (serviceOptions.catering) svc("catering", "Catering", cateringPrice);
    if (serviceOptions.deicing) svc("deicing", "De-icing protection", deicingPrice);
    if (serviceOptions.carbonOffset) svc("carbon", "Carbon offset", carbonOffsetPrice);
    customServices.forEach((c) => {
      const li = Math.min(Math.max(1, Number(c.leg) || 1), Math.max(1, displayLegs.length));
      const lg: any = legOf(li - 1) || first;
      const w = whereOf(c);
      if (w === "onboard") out.push({ key: `custom-${c.id}`, label: c.name, kind: "service", legNumber: li, from: countryOf(lg.origin), to: countryOf(lg.destination), country: countryOf(lg.origin), amount: c.price, date: lg.flightDate });
      else out.push({ key: `custom-${c.id}`, label: c.name, kind: "service", legNumber: li, country: countryOf(w === "departure" ? lg.origin : lg.destination), amount: c.price, date: lg.flightDate });
    });
    return out;
  }, [
    displayLegs, paxCount, hasGroundTransport, groundTransfers, groundLegsEnabled, serviceOptions, destAirport, limousinePrice, hasHeliTransfer, heliTransfers,
    heliLegsEnabled, helicopterPrice, cateringPrice, deicingPrice, carbonOffsetPrice, customServices
  ]);
  // Buying price per service: typed by the desk; until then it equals the selling price (no company extra)
  const svcLines: ServiceLineIn[] = useMemo(
    () =>
      serviceTaxLines.map((l) => ({
        key: l.key,
        leg: Number(l.legNumber) || 1,
        label: l.label,
        selling: r2(l.amount),
        buying: serviceBuying[l.key] !== undefined && !isNaN(Number(serviceBuying[l.key])) ? r2(Number(serviceBuying[l.key])) : r2(l.amount)
      })),
    [serviceTaxLines, serviceBuying]
  );
  // One calculation for the quote (build pack §11): charter margins as above, both margins on every fee line,
  // services by buying/selling and the switch
  const engine = useMemo(
    () =>
      priceTrip({
        charterBuying: effectiveOperatorFlightCost,
        tierPct: marginTier.pct,
        curatorPct: agentMarginTierPct,
        fees: feeLines,
        services: svcLines,
        applyMarginsToServices: servicesApplyMargins,
        charterOverride: { cm: companyMarginAmount, mk: agentMarginAmount },
        lineOverrides
      }),
    [effectiveOperatorFlightCost, marginTier.pct, agentMarginTierPct, feeLines, svcLines, servicesApplyMargins, companyMarginAmount, agentMarginAmount, lineOverrides]
  );
  // Client price of all services (selling, plus the trip margins when the switch is on)
  const servicesTotal = engine.svcClient;

  // Effective percentages for display
  const effectiveCompanyMarginPct = useMemo(() => {
    if (totalCostBase > 0) {
      return Math.round((companyMarginAmount / totalCostBase) * 1000) / 10;
    }
    return companyMarginTierPct;
  }, [companyMarginAmount, totalCostBase, companyMarginTierPct]);

  const effectiveAgentMarginPct = useMemo(() => {
    const base = totalCostBase + companyMarginAmount;
    if (base > 0) {
      return Math.round((agentMarginAmount / base) * 1000) / 10;
    }
    return agentMarginTierPct;
  }, [agentMarginAmount, totalCostBase, companyMarginAmount, agentMarginTierPct]);

  // Backward-compatible percentage aliases
  const companyMarginPercent = effectiveCompanyMarginPct;
  const agentCommissionPercent = effectiveAgentMarginPct;

  // = buying + charter margins + fee margins + fees at cost + services (client price)
  const clientSubtotal = engine.total;
  const clientTotal = Math.round(clientSubtotal * 100) / 100;
  const cardAmount = Math.round(clientTotal * 1.035 * 100) / 100;

  // Leg pricing breakdown for "What the documents show"
  const legPricingBreakdown = useMemo(() => {
    // Charter per leg: its share of the charter margins (by buying price) plus the margins of its own fee lines
    const chMargin = r2(companyMarginAmount + agentMarginAmount);
    const n = displayLegs.length || 1;
    let allocatedTotal = 0;
    const legs = displayLegs.map((leg, idx) => {
      const legBuyingPrice = leg.buyingPrice || Math.round(effectiveOperatorFlightCost / n);
      const legPassengerFee = passengerFeesItemised && passengerFeeLegsSorted.includes(idx) ? feeCostOfLeg(idx) : 0;
      const share = effectiveOperatorFlightCost > 0 ? legBuyingPrice / effectiveOperatorFlightCost : 1 / n;
      const legMargin = r2(chMargin * share + (engine.feeMarginByLeg[idx + 1] || 0));
      const charterPrice = r2(legBuyingPrice + legMargin);
      allocatedTotal += charterPrice;
      return { legNumber: idx + 1, buyingPrice: legBuyingPrice, passengerFee: legPassengerFee, margin: legMargin, charterPrice };
    });
    // Balance any fractional cent so the charter lines add up to the charter price exactly
    const diff = r2(engine.docCharter - allocatedTotal);
    if (diff !== 0 && legs.length > 0) legs[legs.length - 1].charterPrice = r2(legs[legs.length - 1].charterPrice + diff);
    return legs;
  }, [displayLegs, effectiveOperatorFlightCost, passengerFeesItemised, passengerFeeLegsSorted, feeCostOfLeg, companyMarginAmount, agentMarginAmount, engine]);

  const documentLinesSum = useMemo(() => {
    const charterTotal = legPricingBreakdown.reduce((s, l) => s + l.charterPrice, 0);
    const feeCost = passengerFeesItemised ? passengerFeesLineAtCost : 0;
    return Math.round((charterTotal + feeCost + servicesTotal) * 100) / 100;
  }, [legPricingBreakdown, passengerFeesItemised, passengerFeesLineAtCost, servicesTotal]);

  const documentsAddUp = Math.abs(documentLinesSum - clientTotal) < 0.05;

  // ===== Taxes (R-091): every document line carries a tax code =====
  const clientOfService = useCallback((key: string, fallback: number) => engine.services.find((x) => x.key === key)?.client ?? fallback, [engine]);
  const taxableLines = useMemo<TaxableLine[]>(() => {
    const out: TaxableLine[] = [];
    displayLegs.forEach((leg: any, i) => {
      out.push({
        key: `charter-${i + 1}`,
        label: `Charter price · leg ${i + 1} · ${leg.origin?.icao || ""} → ${leg.destination?.icao || ""}`,
        kind: "charter",
        legNumber: i + 1,
        from: countryOf(leg.origin),
        to: countryOf(leg.destination),
        amount: legPricingBreakdown[i]?.charterPrice || 0,
        pax: Number(leg.paxCount) || paxCount,
        date: leg.flightDate
      });
    });
    // Fees are taxed by their leg, at cost
    feeLines.forEach((f) => {
      const leg: any = displayLegs[f.leg - 1];
      if (!leg) return;
      out.push({ key: f.key, label: f.label, kind: "passenger_fee", legNumber: f.leg, from: countryOf(leg.origin), to: countryOf(leg.destination), amount: f.cost, date: leg.flightDate });
    });
    // Services by where they are performed, at their client price
    serviceTaxLines.forEach((l) => out.push({ ...l, amount: clientOfService(l.key, l.amount) }));
    return out;
  }, [displayLegs, legPricingBreakdown, paxCount, feeLines, serviceTaxLines, clientOfService]);
  // "Exempt this quote from all taxes": every tax line € 0.00 and the documents print the chosen wording
  const exemptWordings: string[] = useMemo(() => {
    const list = ((settings as any)?.taxExemptWordings || []).map(String).filter(Boolean);
    return list.length ? list : DEFAULT_EXEMPT_WORDINGS;
  }, [settings]);
  const exemptWording = taxExemptWording || exemptWordings[0];
  const applyExemption = useCallback(
    (lines: ReturnType<typeof computeTaxes>) => (taxExempt ? lines.map((t) => ({ ...t, amount: 0, pending: [], codes: [], rule: "Exempt for this quote", short: "Exempt", wording: exemptWording })) : lines),
    [taxExempt, exemptWording]
  );
  const taxLinesComputed = useMemo(() => applyExemption(computeTaxes(taxableLines, taxRules, taxOverrides)), [taxableLines, taxRules, taxOverrides, applyExemption]);
  const taxSummaryComputed = useMemo(
    () => (taxExempt ? { lines: [], wordings: [exemptWording], total: 0 } : summarizeTaxes(taxLinesComputed, taxRules, taxableLines)),
    [taxExempt, exemptWording, taxLinesComputed, taxRules, taxableLines]
  );
  const cardSurchargeMode = Boolean((settings as any)?.pricing?.cardSurchargeMode);
  const taxTotal = taxSummaryComputed.total;
  const grandTotal = Math.round((clientTotal + taxTotal) * 100) / 100;
  const bankTransferTotal = grandTotal;
  const charterDocTotal = cardSurchargeMode ? grandTotal : charterPriceFromTransfer(bankTransferTotal);
  const paymentDiff = r2(Math.max(0, charterDocTotal - bankTransferTotal));
  // Lines that need a row "to confirm": nothing is charged for them and the quote cannot be sent yet
  const taxPending = taxLinesComputed.filter((t) => t.pending.length > 0 && t.base > 0);

  const currencySymbol = currency === "EUR" ? "€" : currency === "USD" ? "$" : currency === "GBP" ? "£" : "CHF";
  const money = (n: number) =>
    `${currencySymbol} ${(Number(n) || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // ===== Step 04a · operator search and new operator =====
  const draftOperator: OperatorRecord | null = useMemo(() => {
    if (!newOpEnabled) return null;
    const name = newOpLegalName.trim() || "New operator";
    return {
      id: NEW_OPERATOR_DRAFT_ID,
      legalName: name,
      tradingName: name,
      aocNumber: newOpAoc.trim(),
      aocAuthority: newOpAuthority,
      aocExpiry: "",
      baseIcao: newOpBaseIcao.trim().toUpperCase(),
      salesContact: "Operations",
      salesEmail: newOpEmail.trim(),
      opsPhone: newOpPhone.trim(),
      opsEmail: newOpEmail.trim(),
      status: "pending",
      qualificationChecklist: NEW_OPERATOR_DOCUMENTS.map((docType, i) => ({
        id: `doc-${i + 1}`,
        docType,
        status: "pending" as const
      })),
      createdAt: ""
    };
  }, [newOpEnabled, newOpLegalName, newOpAoc, newOpAuthority, newOpBaseIcao, newOpEmail, newOpPhone]);

  const allOperators: OperatorRecord[] = useMemo(
    () => (draftOperator ? [draftOperator, ...operators] : operators),
    [draftOperator, operators]
  );

  // ===== Options A–D: priced like the main quote, each with its own tier, taxes and client total =====
  const optionOperatorChoices = useMemo(
    () => operators.map((o) => ({ id: o.id, name: o.tradingName || o.legalName || "" })).filter((o) => o.name),
    [operators]
  );
  const opNameOf = (id?: string) => {
    const op = allOperators.find((o) => o.id === id);
    return op?.tradingName || op?.legalName || "";
  };
  // One Curator rate for the whole quote (every option): the Curator's % when there is one; a typed amount
  // only defines the rate when the quote has no %. Never a rounded percentage.
  const curatorRatePct = (() => {
    if (agentMarginTierPct > 0 && !agentMarginOverride) return agentMarginTierPct;
    const base = effectiveOperatorFlightCost + companyMarginAmount;
    return base > 0 ? (agentMarginAmount / base) * 100 : agentMarginTierPct;
  })();
  const optionExtras = r2(servicesTotal + (passengerFeesItemised ? passengerFeesLineAtCost : 0));
  const optionA: QuoteOption = useMemo(() => {
    const l0: any = displayLegs[0] || {};
    const ac: any = l0.aircraft || selectedAircraft || {};
    const photo = String(customExteriorPhoto || ac.imageExterior || "");
    return {
      letter: "A",
      sameAircraft: allLegsSameAircraft,
      operatorId: l0.operatorId || selectedOperatorId || "",
      operatorName: opNameOf(l0.operatorId || selectedOperatorId),
      aircraftName: ac.name || "",
      category: ac.categoryLabel || String(ac.category || ""),
      year: Number(l0.yearOfMake) || null,
      seats: Number(l0.seats || ac.passengers) || null,
      lavatory: l0.lavatoryOnBoard !== false,
      registration: "",
      image: photo.startsWith("data:") ? "" : photo,
      buyingTotal: r2(effectiveOperatorFlightCost),
      legs: displayLegs.map((l: any, i) => ({
        legNo: i + 1,
        operatorId: l.operatorId || "",
        operatorName: opNameOf(l.operatorId),
        aircraftName: l.aircraft?.name || "",
        category: l.aircraft?.categoryLabel || String(l.aircraft?.category || ""),
        year: Number(l.yearOfMake) || null,
        seats: Number(l.seats || l.aircraft?.passengers) || null,
        buying: r2(l.buyingPrice || 0)
      })),
      companyMarginOverride: r2(companyMarginAmount),
      curatorMarkupOverride: r2(agentMarginAmount),
      buying: r2(effectiveOperatorFlightCost),
      companyMargin: r2(companyMarginAmount),
      companyMarginPct: effectiveOperatorFlightCost > 0 ? Math.round((companyMarginAmount / effectiveOperatorFlightCost) * 1000) / 10 : 0,
      curatorMarkup: r2(agentMarginAmount),
      curatorMarkupPct: effectiveAgentMarginPct,
      charterPrice: engine.docCharter,
      floatingFleet,
      legCharter: legPricingBreakdown.map((l) => l.charterPrice),
      curatorTotal: engine.curator,
      companyTotal: engine.company,
      breakdown: engine.breakdown,
      extras: optionExtras,
      taxes: r2(taxTotal),
      clientTotal: grandTotal,
      charterPriceTotal: charterDocTotal,
      currency
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayLegs, selectedAircraft, customExteriorPhoto, allLegsSameAircraft, selectedOperatorId, allOperators, effectiveOperatorFlightCost, companyMarginAmount, agentMarginAmount, effectiveAgentMarginPct, legPricingBreakdown, optionExtras, taxTotal, grandTotal, currency, engine, floatingFleet]);
  /**
   * Each option's legs as quoted (Curator page and documents): the aircraft flying each leg with its category,
   * year, seats and photo, and the times worked out from that aircraft's own speed.
   */
  const optionLegPlan = (o: QuoteOption) =>
    displayLegs.map((l: any, j) => {
      const ol: any = o.sameAircraft === false ? o.legs?.[j] || {} : {};
      const name = String((o.sameAircraft === false ? ol.aircraftName : o.aircraftName) || "");
      const rec: any = fleetData.find((a) => a.name === name) || null;
      const t = legTiming({ origin: l.origin, destination: l.destination, departureTimeLocal: l.departureTime, flightDate: l.flightDate } as any, rec);
      const pic = String((o.sameAircraft === false ? ol.image : o.image) || rec?.imageExterior || "");
      return {
        legNo: j + 1,
        from: l.origin?.icao || "",
        to: l.destination?.icao || "",
        date: l.flightDate || "",
        departs: t.dep || l.departureTime || "",
        arrives: t.arr || "",
        dayOffset: t.dayOffset || 0,
        minutes: t.minutes || null,
        aircraftName: name,
        category: String((o.sameAircraft === false ? ol.category : o.category) || rec?.categoryLabel || ""),
        year: Number(o.sameAircraft === false ? ol.year : o.year) || Number(rec?.yearOfManufacture) || null,
        refurbished: Number(o.sameAircraft === false ? ol.refurbished : (o as any).refurbished) || null,
        seats: Number(o.sameAircraft === false ? ol.seats : o.seats) || Number(rec?.passengers) || null,
        lavatory: o.lavatory !== false,
        // Uploaded photos are kept only when small; otherwise the aircraft file's photo is shown
        image: pic.startsWith("data:") && pic.length > 350000 ? String(rec?.imageExterior || "") : pic
      };
    });
  const pricedExtraOptions = useMemo(
    () =>
      extraOptions.map((o) => {
        const p = priceOption({ ...o, curatorMarkupOverride: (o as any).curatorMarkupManual ? o.curatorMarkupOverride : null }, {
          tiers: settings?.marginTiers as any,
          curatorRatePct,
          legCount: displayLegs.length,
          legWeights: legPricingBreakdown.map((l) => l.charterPrice),
          fallbackTierPct: companyMarginTierPct
        });
        // Fees and services follow this option's own tier (its charter buying price), same lines and overrides
        const e = priceTrip({
          charterBuying: p.buying,
          tierPct: p.tierPct,
          curatorPct: agentMarginTierPct,
          fees: feeLines,
          services: svcLines,
          applyMarginsToServices: servicesApplyMargins,
          charterOverride: { cm: p.companyMargin, mk: p.curatorMarkup },
          lineOverrides
        });
        const legCharter = p.legCharter.map((x, i) => r2(x + (e.feeMarginByLeg[i + 1] || 0)));
        const drift = r2(e.docCharter - legCharter.reduce((a2, x) => a2 + x, 0));
        if (legCharter.length && drift) legCharter[legCharter.length - 1] = r2(legCharter[legCharter.length - 1] + drift);
        // Taxes on this option's own lines (same codes and rules as the main quote)
        const lines = taxableLines.map((l) =>
          l.kind === "charter"
            ? { ...l, amount: legCharter[(Number(l.legNumber) || 1) - 1] ?? 0 }
            : l.kind === "passenger_fee"
              ? l
              : { ...l, amount: e.services.find((x) => x.key === l.key)?.client ?? l.amount }
        );
        const tl = applyExemption(computeTaxes(lines, taxRules, taxOverrides));
        const ts = taxExempt ? { lines: [], wordings: [exemptWording], total: 0 } : summarizeTaxes(tl, taxRules, lines);
        const taxes = r2(ts.total);
        const extras = r2(e.feeCost + e.svcClient);
        return {
          ...o,
          ...p,
          charterPrice: e.docCharter,
          legCharter,
          extras,
          taxes,
          clientTotal: r2(e.total + taxes),
          charterPriceTotal: cardSurchargeMode ? r2(e.total + taxes) : charterPriceFromTransfer(r2(e.total + taxes)),
          curatorTotal: e.curator,
          companyTotal: e.company,
          breakdown: e.breakdown,
          engineResult: e,
          serviceClient: Object.fromEntries(e.services.map((x) => [x.key, x.client])),
          currency,
          taxLines: tl,
          taxSummary: ts,
          legPlan: optionLegPlan(o)
        } as QuoteOption & { taxLines: any; taxSummary: any };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [displayLegs, extraOptions, settings?.marginTiers, curatorRatePct, displayLegs.length, legPricingBreakdown, companyMarginTierPct, agentMarginTierPct, feeLines, svcLines, servicesApplyMargins, lineOverrides, taxableLines, taxRules, taxOverrides, applyExemption, taxExempt, exemptWording, currency]
  );
  const optionsActive = optionsOn && extraOptions.length > 0;
  // Seat check per leg per option (client change 8): a leg above an option's seats blocks sending that option
  const seatProblemsOf = (o: QuoteOption): string[] =>
    displayLegs
      .map((_, i) => {
        const seats = Number(o.sameAircraft === false ? (o.legs || [])[i]?.seats : o.seats) || 0;
        const n = legPaxOf(i);
        return seats && n > seats ? `Option ${o.letter}: leg ${i + 1} has ${n} passengers, the aircraft seats ${seats}` : "";
      })
      .filter(Boolean);
  const optionProblemsList = optionsActive ? extraOptions.flatMap((o) => [...optionProblems(o), ...seatProblemsOf(o)]) : [];
  const seatProblemsA = displayLegs
    .map((l: any, i) => {
      const seats = Number(l.seats || l.aircraft?.passengers || 0);
      return seats && legPaxOf(i) > seats ? `Leg ${i + 1} has ${legPaxOf(i)} passengers, the aircraft seats ${seats}` : "";
    })
    .filter(Boolean);
  const optionRows: PricedOptionRow[] = [optionA, ...pricedExtraOptions].map((o) => ({
    letter: o.letter,
    aircraft: o.sameAircraft ? o.aircraftName : (o.legs || []).map((l) => l.aircraftName).filter(Boolean).join(" / "),
    buying: Number(o.buying) || 0,
    companyMargin: Number(o.companyMargin) || 0,
    companyMarginPct: Number(o.companyMarginPct) || 0,
    curatorMarkup: Number(o.curatorMarkup) || 0,
    curatorMarkupPct: Number(o.curatorMarkupPct) || 0,
    charterPrice: Number(o.charterPrice) || 0,
    extras: Number(o.extras) || 0,
    taxes: Number(o.taxes) || 0,
    clientTotal: Number(o.clientTotal) || 0,
    problems: o.letter === "A" ? seatProblemsA : [...optionProblems(o), ...seatProblemsOf(o)]
  }));

  // Same aircraft on all legs (or a one-leg trip) means the search always fills every leg
  const effectiveOpTarget: number | "all" =
    sameAircraftOnAllLegs || displayLegs.length <= 1 || opTargetLeg === "all" || opTargetLeg >= displayLegs.length
      ? "all"
      : opTargetLeg;

  const targetLegIndexes = effectiveOpTarget === "all" ? displayLegs.map((_, i) => i) : [effectiveOpTarget];
  const targetLegOperatorIds = targetLegIndexes
    .map((i) => displayLegs[i]?.operatorId)
    .filter((x): x is string => Boolean(x));
  const targetLegAircraftIds = targetLegIndexes
    .map((i) => displayLegs[i]?.aircraft?.id)
    .filter((x): x is string => Boolean(x));

  const operatorSearchResults = useMemo(() => {
    const q = opSearchQuery.trim().toLowerCase();
    if (!q) return [] as OperatorRecord[];
    const scored = operators
      .map((op) => {
        const code = getOperatorCountryCode(op);
        const countryName = AOC_AUTHORITIES.find((a) => a.code === code)?.label.split(" · ")[1] || "";
        const fields = [op.tradingName, op.legalName, op.aocNumber, op.aocAuthority, op.baseIcao, code, countryName].map(
          (f) => (f || "").toLowerCase()
        );
        const starts = fields.slice(0, 3).some((f) => f.startsWith(q));
        const hit = fields.some((f) => f.includes(q));
        return { op, score: !hit ? -1 : starts ? 0 : 1 };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score || (a.op.tradingName || a.op.legalName).localeCompare(b.op.tradingName || b.op.legalName));
    return scored.slice(0, 6).map((x) => x.op);
  }, [opSearchQuery, operators]);

  const aircraftSearchResults = useMemo(() => {
    const q = acSearchQuery.trim();
    if (!q) return [] as { aircraft: Aircraft; rank: number }[];
    return fleetData
      .map((aircraft) => ({ aircraft, rank: rankAircraftForQuery(aircraft, q) }))
      .filter((r) => r.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.aircraft.name.length - b.aircraft.name.length || a.aircraft.name.localeCompare(b.aircraft.name))
      .slice(0, 6);
  }, [acSearchQuery]);

  const applyOperatorToTarget = (opId: string) => {
    if (effectiveOpTarget === "all") {
      setSelectedOperatorId(opId);
      displayLegs.forEach((_, i) => updateLegField(i, "operatorId", opId));
    } else {
      updateLegField(effectiveOpTarget, "operatorId", opId);
    }
  };

  const handleToggleNewOperator = (checked: boolean) => {
    setNewOpEnabled(checked);
    setNewOpError("");
    if (checked) {
      applyOperatorToTarget(NEW_OPERATOR_DRAFT_ID);
      return;
    }
    const fallback = operators[0]?.id || "";
    if (selectedOperatorId === NEW_OPERATOR_DRAFT_ID) setSelectedOperatorId(fallback);
    setMultiLegs((prev) =>
      prev.map((l) => (l.operatorId === NEW_OPERATOR_DRAFT_ID ? { ...l, operatorId: fallback } : l))
    );
  };

  const formatShortDate = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(`${iso}T00:00:00`);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  };

  // Track the step in view for the breadcrumb
  useEffect(() => {
    if (typeof window === "undefined") return;
    let frame = 0;
    const compute = () => {
      frame = 0;
      const nodes = Array.from(document.querySelectorAll<HTMLElement>("[data-qb-step]"));
      if (nodes.length === 0) return;
      const line = window.innerHeight * 0.3;
      let current = nodes[0].dataset.qbStep || "01";
      for (const node of nodes) {
        if (node.getBoundingClientRect().top <= line) current = node.dataset.qbStep || current;
      }
      setActiveStep((prev) => (prev === current ? prev : current));
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(compute);
    };
    compute();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [isPhotoPickerOpen]);

  // Selected Account details
  const activeAccount = useMemo(() => {
    const found = accounts.find((a) => a.accountNumber === selectedAccountId || a.id === selectedAccountId);
    if (found) return found;
    // Revising a version whose client is not a saved account: keep that version's client as it is
    if (sourceTrip) {
      const cl: any = sourceTrip.client || {};
      return {
        id: sourceTrip.accountNumber || "",
        name: cl.companyName || cl.fullName || (sourceTrip as any).authorisedOwnerName || "",
        accountNumber: sourceTrip.accountNumber || "",
        billingAddress: cl.streetAddress || "",
        country: cl.cityPostalCountry || "",
        email: cl.email || "",
        phone: cl.phone || "",
        vatNumber: cl.vatNumber || "",
        agentName: sourceTrip.agentName || "",
        isAgent: false
      } as any;
    }
    if (sourceRequest) {
      return {
        id: sourceRequest.accountId || (sourceRequest as any).clientId || "",
        name: sourceRequest.companyName || sourceRequest.clientName || "",
        accountNumber: sourceRequest.accountId || (sourceRequest as any).clientId || "",
        billingAddress: sourceRequest.clientAddress || "",
        country: sourceRequest.clientCityCountry || "",
        email: sourceRequest.clientEmail || "",
        phone: sourceRequest.clientPhone || "",
        vatNumber: sourceRequest.clientVatNumber || "",
        agentName: sourceRequest.agentName || "",
        isAgent: false
      };
    }
    // A brand-new quote with nothing picked yet starts on the first account; a revision never does
    return effectiveReviseId ? undefined : accounts[0];
  }, [accounts, selectedAccountId, sourceRequest, sourceTrip, effectiveReviseId]);

  // ===== The Curator's client is not in the desk's accounts yet: add it (from the request) and select it =====
  const [addingAccount, setAddingAccount] = useState(false);
  const addRequestClientToAccounts = () => {
    if (!sourceRequest || addingAccount) return;
    const r: any = sourceRequest;
    const company = String(r.companyName || "").trim();
    const owner = String(r.clientName || "").trim();
    const name = company || owner;
    if (!name) {
      toast("The request has no client name to save.", "error");
      return;
    }
    // Saved already under the same name (e.g. added in another tab): just select it
    const same = accounts.find((a: any) => String(a.name || "").trim().toLowerCase() === name.toLowerCase());
    if (same) {
      handleSelectAccount(same);
      toast(`${same.name} is already in Accounts · selected.`);
      return;
    }
    setAddingAccount(true);
    try {
      const number = newAccountNumber(accounts.map((a: any) => a.accountNumber || ""));
      const now = new Date().toISOString();
      const acc: any = {
        id: number,
        accountNumber: number,
        accountType: company ? "entity" : "individual",
        name,
        legalName: company || undefined,
        country: String(r.clientCityCountry || "").trim(),
        email: String(r.clientEmail || "").trim(),
        phone: String(r.clientPhone || "").trim(),
        billingAddress: [r.clientAddress, r.clientCityCountry].filter(Boolean).join(", "),
        vatTaxNumber: String(r.clientVatNumber || "").trim() || undefined,
        isAgent: false,
        agentName: r.agentName || undefined,
        preferredContactName: owner || name,
        preferredContactEmail: String(r.clientEmail || "").trim(),
        preferredContactPhone: String(r.clientPhone || "").trim(),
        authorizedPersons: owner
          ? [
              {
                id: `ap-${Date.now().toString(36)}`,
                fullName: owner,
                roleTitle: "Authorised owner",
                isPrimaryAccountName: true,
                email: String(r.clientEmail || "").trim(),
                phone: String(r.clientPhone || "").trim(),
                idDocumentType: "passport"
              }
            ]
          : [],
        notes: `Added from ${r.requestId || r.id}${r.agentName ? ` · client of Curator ${r.agentName}` : ""}`,
        createdAt: now
      };
      addAccount(acc);
      handleSelectAccount(acc);
      toast(`${name} added to Accounts (${number}) and selected.`);
    } catch (err: any) {
      toast(err?.message || "The account could not be added.", "error");
    } finally {
      setAddingAccount(false);
    }
  };

  // ===== Step 01 · people on the selected account =====
  const accountPeople = useMemo(() => {
    const persons: any[] = (activeAccount as any)?.authorizedPersons || [];
    return persons.map((p: any) => {
      const role = String(p.roleTitle || p.title || "").replace(/\s*·\s*default\s*$/i, "").trim();
      const hasPassport = Boolean(p.hasPassport || p.passportDetails?.passportNumber);
      return {
        id: String(p.id || p.contactId || p.fullName),
        fullName: String(p.fullName || ""),
        role,
        email: String(p.email || ""),
        phone: String(p.phone || ""),
        isPrimary: Boolean(p.isPrimaryAccountName),
        hasPassport,
        label: [p.fullName, role, hasPassport ? "passport on file" : "no passport on file"].filter(Boolean).join(" · ")
      };
    });
  }, [activeAccount]);

  const selectedOwnerPerson = useMemo(() => {
    return (
      accountPeople.find((p) => p.id === ownerPersonId) ||
      accountPeople.find((p) => p.fullName.toLowerCase() === (leadPaxName || "").toLowerCase()) ||
      undefined
    );
  }, [accountPeople, ownerPersonId, leadPaxName]);

  // Assistants: other authorised persons + contacts linked to the account (never the owner)
  const assistantCandidates = useMemo(() => {
    const ownerName = (selectedOwnerPerson?.fullName || leadPaxName || "").toLowerCase();
    const list: { id: string; name: string; role: string; phone: string; email: string }[] = [];
    const seen = new Set<string>();
    accountPeople.forEach((p) => {
      const key = p.fullName.toLowerCase();
      if (!key || key === ownerName || seen.has(key)) return;
      seen.add(key);
      list.push({ id: `auth:${p.id}`, name: p.fullName, role: p.role || "Authorised person", phone: p.phone, email: p.email });
    });
    const acc: any = activeAccount;
    (contacts || []).forEach((c: any) => {
      const linked =
        (acc?.id && c.associatedAccountId === acc.id) ||
        (acc?.accountNumber && c.associatedAccountId === acc.accountNumber) ||
        (acc?.name && c.associatedAccountName === acc.name);
      if (!linked) return;
      const name = personFullName(c).trim();
      const key = name.toLowerCase();
      if (!key || key === ownerName || seen.has(key)) return;
      seen.add(key);
      list.push({
        id: `contact:${c.id}`,
        name,
        role: String(c.title || c.roleTitle || "Contact").split("·")[0].trim(),
        phone: String(c.phone || ""),
        email: String(c.email || "")
      });
    });
    return list;
  }, [accountPeople, activeAccount, contacts, selectedOwnerPerson, leadPaxName]);

  // Default the Authorised Owner to the account's primary person when the account changes
  useEffect(() => {
    if (accountPeople.length === 0) return;
    const stillValid = accountPeople.some((p) => p.id === ownerPersonId);
    if (stillValid) return;
    const byName = accountPeople.find((p) => p.fullName.toLowerCase() === (leadPaxName || "").toLowerCase());
    const pick = byName || accountPeople.find((p) => p.isPrimary) || accountPeople[0];
    setOwnerPersonId(pick.id);
    if (!byName && pick.fullName) setLeadPaxName(pick.fullName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountPeople]);

  // Pick an assistant automatically when "Handled by an assistant" is switched on
  useEffect(() => {
    if (!isHandledByPa) return;
    if (paContactId === "__manual__") return;
    const current = paContactId ? assistantCandidates.find((a) => a.id === paContactId) : undefined;
    if (current) {
      if (!paName) {
        setPaName(current.name);
        setPaEmail(current.email);
        setPaPhone(current.phone);
      }
      return;
    }
    if (!paContactId && paName) {
      const match = assistantCandidates.find((a) => a.name.toLowerCase() === paName.toLowerCase());
      setPaContactId(match ? match.id : "__manual__");
      return;
    }
    const first = assistantCandidates[0];
    if (first) {
      setPaContactId(first.id);
      setPaName(first.name);
      setPaEmail(first.email);
      setPaPhone(first.phone);
    } else {
      setPaContactId("__manual__");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHandledByPa, assistantCandidates]);

  // Without an assistant, documents go to the owner and the owner signs
  useEffect(() => {
    if (isHandledByPa) return;
    setSendDocsTo("owner");
    setSignsAgreement("owner");
  }, [isHandledByPa]);

  // Defaults saved on the pre-selected account apply once for a new quote
  const appliedInitialDefaultsRef = React.useRef(false);
  useEffect(() => {
    if (appliedInitialDefaultsRef.current || sourceTrip) return;
    const acc = accounts.find((a) => a.id === activeAccount?.id);
    if (!acc) return;
    appliedInitialDefaultsRef.current = true;
    applyAccountDefaults(acc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAccount]);

  const handleSelectOwnerPerson = (personId: string) => {
    setOwnerPersonId(personId);
    const person = accountPeople.find((p) => p.id === personId);
    if (person?.fullName) setLeadPaxName(person.fullName);
  };

  const handleSelectAssistant = (candidateId: string) => {
    setPaContactId(candidateId);
    if (candidateId === "__manual__") return;
    const cand = assistantCandidates.find((a) => a.id === candidateId);
    if (cand) {
      setPaName(cand.name);
      setPaEmail(cand.email);
      setPaPhone(cand.phone);
    }
  };

  const getAccountCity = (acc: any): string => {
    if (!acc) return "";
    const parts = String(acc.billingAddress || "").split(",").map((x: string) => x.trim()).filter(Boolean);
    const country = String(acc.country || "").trim().toLowerCase();
    const withoutCountry = parts.filter((x: string) => x.toLowerCase() !== country);
    return withoutCountry[withoutCountry.length - 1] || acc.country || "";
  };

  const getAccountTripCount = (acc: any): number => {
    if (!acc) return 0;
    const fromBookings = bookings.filter((b) => b.accountNumber && b.accountNumber === acc.accountNumber).length;
    return Math.max(fromBookings, Number(acc.lifetimeTrips || acc.totalBookings || 0));
  };

  const formatCuratorShort = (name?: string) => {
    if (!name) return "";
    const clean = name.replace(/\s*\(.*\)\s*$/, "").trim();
    const parts = clean.split(/\s+/);
    if (parts.length < 2) return clean;
    return `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
  };

  const billingLine = useMemo(() => {
    const acc: any = activeAccount;
    if (!acc?.billingAddress) return "—";
    const country = String(acc.country || "").trim().toLowerCase();
    return String(acc.billingAddress)
      .split(",")
      .map((x: string) => x.trim())
      .filter((x: string) => x && x.toLowerCase() !== country)
      .join(", ");
  }, [activeAccount]);

  const curatorName =
    sourceRequest?.agentName || (sourceTrip as any)?.agentName || searchParams.get("curatorName") || pickedCurator?.name || (activeAccount as any)?.agentName || "";
  // A direct client (no Curator on the quote) never carries a Curator mark-up: not on the charter, fees or services
  const noCuratorOnQuote = !curatorName && !sourceRequest?.agentName && !(sourceTrip as any)?.agentEmail && !pickedCurator && !searchParams.get("curator");
  const lastCuratorPctRef = React.useRef<number>(10);
  useEffect(() => {
    if (noCuratorOnQuote) {
      if (agentMarginTierPct > 0) lastCuratorPctRef.current = agentMarginTierPct;
      setAgentMarginTierPct(0);
      setAgentMarginOverride(false);
      setAgentMarginOverrideAmount(0);
      setAgentMarginText("0 % · no Curator");
    } else if (agentMarginTierPct === 0 && !sourceRequest && !sourceTrip) {
      // A Curator was picked after all: back to their mark-up
      const pct = lastCuratorPctRef.current || 10;
      setAgentMarginTierPct(pct);
      setAgentMarginText(`${pct} % · set by the Curator`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noCuratorOnQuote]);

  // Submission handler
  // The quote exactly as it is saved (also used for the live document preview on step 7)
  const buildQuoteBooking = (savedNewOperator: OperatorRecord | null, mode: "send" | "draft" = "send"): Booking => {
    const resolveOperator = (op?: OperatorRecord) =>
      op && op.id === NEW_OPERATOR_DRAFT_ID && savedNewOperator ? savedNewOperator : op;
    const resolvedSelectedOperator = resolveOperator(selectedOperator);
    const legOperators = displayLegs.map((leg, i) => {
      const op = resolveOperator(allOperators.find((o) => o.id === leg.operatorId) || selectedOperator);
      return {
        legNumber: i + 1,
        operatorId: op?.id || "",
        operatorName: op?.tradingName || op?.legalName || "",
        operatorStatus: op?.status || "",
        aircraftName: leg.aircraft?.name || "",
        buyingPrice: leg.buyingPrice || 0
      };
    });

    // Build legs
    const legs: FlightLeg[] = [];

    if (tripType === "multi_leg") {
      multiLegs.forEach((mLeg, idx) => {
        legs.push({
          legNumber: idx + 1,
          flightDate: mLeg.flightDate,
          origin: mLeg.origin,
          destination: mLeg.destination,
          departureTimeLocal: mLeg.departureTime,
          arrivalTimeLocal: "12:30",
          flightTimeFormatted: "1h 30m",
          paxCount: legPaxOf(idx),
          flightNumber: `OB${Math.floor(100 + Math.random() * 900)}`,
          aircraftRegistration:
            (!sameAircraftOnAllLegs
              ? mLeg.aircraft?.registration
              : selectedAircraft.registration) || "",
          aircraftType: !sameAircraftOnAllLegs
            ? mLeg.aircraft?.name
            : selectedAircraft.name,
          crew: [],
          passengers: [
            {
              // The same person on every leg (P2-13): one id, not one per leg
              id: "pax-lead",
              fullName: leadPaxName,
              isLeadPassenger: true
            }
          ],
          departureHandling: {
            name: `${mLeg.origin?.name || "VIP"} FBO`,
            airportCode: mLeg.origin?.icao || "LSGG",
            phone: "",
            email: ""
          },
          arrivalHandling: {
            name: `${mLeg.destination?.name || "VIP"} FBO`,
            airportCode: mLeg.destination?.icao || "EGSS",
            phone: "",
            email: ""
          }
        });
      });
    } else {
      legs.push({
        legNumber: 1,
        flightDate,
        origin: originAirport,
        destination: destAirport,
        departureTimeLocal: departureTime,
        arrivalTimeLocal: "11:45",
        flightTimeFormatted: "1h 45m",
        paxCount,
        flightNumber: `OB${Math.floor(100 + Math.random() * 900)}`,
        aircraftRegistration: selectedAircraft.registration || "",
        aircraftType: selectedAircraft.name,
        crew: [],
        passengers: [
          {
            id: "pax-lead",
            fullName: leadPaxName,
            isLeadPassenger: true
          }
        ],
        departureHandling: {
          name: "",
          airportCode: originAirport.icao,
          phone: "",
          email: ""
        },
        arrivalHandling: {
          name: "",
          airportCode: destAirport.icao,
          phone: "",
          email: ""
        }
      });

      if (tripType === "round_trip") {
        legs.push({
          legNumber: 2,
          flightDate: returnFlightDate,
          origin: destAirport, // Leg 2 origin is locked to Leg 1 arrival!
          destination: originAirport,
          departureTimeLocal: returnDepartureTime,
          arrivalTimeLocal: "16:45",
          flightTimeFormatted: "1h 45m",
          paxCount: legPaxOf(1),
          flightNumber: `OB${Math.floor(100 + Math.random() * 900)}`,
          aircraftRegistration: selectedAircraft.registration || "",
          aircraftType: selectedAircraft.name,
          crew: [],
          passengers: [
            {
              id: "pax-lead",
              fullName: leadPaxName,
              isLeadPassenger: true
            }
          ],
          departureHandling: {
            name: "",
            airportCode: destAirport.icao,
            phone: "",
            email: ""
          },
          arrivalHandling: {
            name: "",
            airportCode: originAirport.icao,
            phone: "",
            email: ""
          }
        });
      }
    }

        // Build itemized active services list
    const activeServicesList: Array<{ id: string; name: string; details?: string; price: number; leg?: number; where?: string }> = [];

    if (hasGroundTransport) {
      displayLegs.forEach((leg, lIdx) => {
        const legKey = `leg-${lIdx + 1}`;
        if (groundLegsEnabled[legKey] && groundTransfers[legKey]) {
          const g = groundTransfers[legKey];
          const origCode = leg.origin?.icao || "LSGG";
          const destCode = leg.destination?.icao || "LFMN";
          if (g.arrivalRequired) {
            activeServicesList.push({
              id: `ground-arr-${legKey}`,
              name: `Ground Transport (Arrival) · Leg ${lIdx + 1}`,
              details: `${destCode} → ${g.arrivalDropoff} (${g.arrivalVehicle}, ${g.passengers} pax)`,
              price: g.arrivalPrice || 0
            });
          }
          if (g.departureRequired) {
            activeServicesList.push({
              id: `ground-dep-${legKey}`,
              name: `Ground Transport (Departure) · Leg ${lIdx + 1}`,
              details: `${g.departurePickup} → ${origCode} (${g.departureVehicle}, ${g.passengers} pax)`,
              price: g.departurePrice || 0
            });
          }
        }
      });
    } else if (serviceOptions.limousine) {
      activeServicesList.push({
        id: "limo",
        name: "VIP limousine",
        details: `arrival ${destAirport.city || destAirport.name || destAirport.icao || "destination"} (SUV, ${paxCount} pax)`,
        price: limousinePrice
      });
    }

    if (hasHeliTransfer) {
      displayLegs.forEach((leg, lIdx) => {
        const legKey = `leg-${lIdx + 1}`;
        if (heliLegsEnabled[legKey] && heliTransfers[legKey]) {
          const h = heliTransfers[legKey];
          const origCode = leg.origin?.icao || "LSGG";
          activeServicesList.push({
            id: `heli-${legKey}`,
            name: `Helicopter Transfer (${h.transferType}) · Leg ${lIdx + 1}`,
            details: `${origCode} → ${h.destination} (${h.prefType}, ${h.passengers} pax)`,
            price: h.clientPrice || 0
          });
        }
      });
    }
    if (serviceOptions.catering) {
      activeServicesList.push({
        id: "catering",
        name: "Catering",
        details: displayLegs.length > 1 ? "all legs" : "",
        price: cateringPrice
      });
    }
    if (serviceOptions.helicopter) {
      activeServicesList.push({
        id: "heli",
        name: "Helicopter transfer",
        details: `VIP charter connector (${paxCount} pax)`,
        price: helicopterPrice
      });
    }
    if (serviceOptions.deicing) {
      activeServicesList.push({
        id: "deicing",
        name: "De-icing protection",
        details: "Holdover protection package",
        price: deicingPrice
      });
    }
    if (serviceOptions.carbonOffset) {
      activeServicesList.push({
        id: "carbon",
        name: "Carbon offset",
        details: "Gold Standard certified climate credit",
        price: carbonOffsetPrice
      });
    }
    customServices.forEach((cs) => {
      activeServicesList.push({
        id: cs.id,
        name: cs.name,
        details: cs.details,
        price: cs.price,
        leg: Number(cs.leg) || 1,
        where: whereOf(cs)
      });
    });

    // Services as cards for the booking's Services tab (same lines and prices as the quote)
    const nowIso = new Date().toISOString();
    const svcBase = {
      supplierCost: 0,
      source: "quote" as const,
      billing: "in_quote" as const,
      addedAt: nowIso
    };
    const tripServices: TripServiceItem[] = [];
    if (hasGroundTransport) {
      displayLegs.forEach((leg, lIdx) => {
        const legKey = `leg-${lIdx + 1}`;
        const g = groundTransfers[legKey];
        if (!groundLegsEnabled[legKey] || !g) return;
        if (g.arrivalRequired) {
          tripServices.push({
            ...svcBase,
            id: `q-ground-arr-${legKey}`,
            type: "limousine",
            legNumber: lIdx + 1,
            timing: "arrival",
            airport: leg.destination?.icao,
            location: g.arrivalDropoff,
            vehicle: g.arrivalVehicle,
            passengers: g.passengers,
            instructions: g.specialRequests,
            clientPrice: g.arrivalPrice || 0,
            status: "requested"
          });
        }
        if (g.departureRequired) {
          tripServices.push({
            ...svcBase,
            id: `q-ground-dep-${legKey}`,
            type: "limousine",
            legNumber: lIdx + 1,
            timing: "departure",
            airport: leg.origin?.icao,
            location: g.departurePickup,
            vehicle: g.departureVehicle,
            passengers: g.passengers,
            instructions: g.specialRequests,
            clientPrice: g.departurePrice || 0,
            status: "requested"
          });
        }
      });
    } else if (serviceOptions.limousine) {
      tripServices.push({
        ...svcBase,
        id: "q-limo",
        type: "limousine",
        legNumber: 1,
        timing: "arrival",
        airport: destAirport?.icao,
        location: "",
        vehicle: "SUV",
        passengers: paxCount,
        clientPrice: limousinePrice,
        status: "requested"
      });
    }
    if (hasHeliTransfer) {
      displayLegs.forEach((leg, lIdx) => {
        const legKey = `leg-${lIdx + 1}`;
        const h = heliTransfers[legKey];
        if (!heliLegsEnabled[legKey] || !h) return;
        const isDeparture = h.transferType === "departure";
        tripServices.push({
          ...svcBase,
          id: `q-heli-${legKey}`,
          type: "helicopter",
          legNumber: lIdx + 1,
          timing: h.transferType,
          airport: isDeparture ? leg.origin?.icao : leg.destination?.icao,
          from: isDeparture ? h.departurePickup || "" : h.arrivalAirport || h.depArrLocation || leg.destination?.icao || "",
          to: isDeparture ? h.departureAirport || leg.origin?.icao || "" : h.arrivalDestination || h.destination || "",
          helicopterType: h.prefType,
          passengers: h.passengers,
          luggage: h.luggageDetails,
          instructions: h.specialRequests,
          clientPrice: h.clientPrice || 0,
          status: "requested"
        });
      });
    } else if (serviceOptions.helicopter) {
      tripServices.push({
        ...svcBase,
        id: "q-heli",
        type: "helicopter",
        legNumber: 1,
        timing: "arrival",
        airport: destAirport?.icao,
        from: destAirport?.icao || "",
        to: "",
        passengers: paxCount,
        clientPrice: helicopterPrice,
        status: "requested"
      });
    }
    if (serviceOptions.catering) {
      tripServices.push({
        ...svcBase,
        id: "q-catering",
        type: "catering",
        legNumber: displayLegs.length > 1 ? 0 : 1,
        menu: "",
        dietary: "",
        included: cateringPrice === 0,
        clientPrice: cateringPrice,
        status: "requested_operator"
      });
    }
    if (serviceOptions.deicing) {
      tripServices.push({ ...svcBase, id: "q-deicing", type: "custom", title: "De-icing protection", instructions: "Holdover protection package", clientPrice: deicingPrice, status: "requested" });
    }
    if (serviceOptions.carbonOffset) {
      tripServices.push({ ...svcBase, id: "q-carbon", type: "custom", title: "Carbon offset", instructions: "Gold Standard certified climate credit", clientPrice: carbonOffsetPrice, status: "requested" });
    }
    customServices.forEach((cs) => {
      tripServices.push({ ...svcBase, id: `q-${cs.id}`, type: "custom", legNumber: Number(cs.leg) || 1, title: cs.name, instructions: cs.details, clientPrice: cs.price, status: "requested" } as any);
    });

    // Each card carries the builder's service model (P2-7): name, leg, buying, selling, client price, tax
    tripServices.forEach((ts: any) => {
      const key = String(ts.id).replace(/^q-/, "");
      const line = engine.services.find((l) => l.key === key || l.key === `custom-${key}`);
      const tax = taxLinesComputed.find((t) => t.key === (line ? line.key : key));
      if (line) {
        ts.buying = line.cost;
        ts.selling = line.selling;
        ts.supplierCost = line.cost;
        ts.clientPrice = line.client;
        ts.label = line.label;
        ts.applyMargins = servicesApplyMargins;
      }
      if (tax) {
        ts.taxText = tax.short || "";
        ts.taxAmount = tax.amount;
        ts.taxWording = tax.wording || "";
      }
      const cs = key.startsWith("svc-") || customServices.some((x) => x.id === key) ? customServices.find((x) => x.id === key) : null;
      if (cs) ts.where = whereOf(cs);
    });

    // A revision keeps the services added on the booking page after the quote (already billed separately)
    (sourceTrip?.tripServices || [])
      .filter((ts) => ts.source === "added")
      .forEach((ts) => {
        if (!tripServices.some((x) => x.id === ts.id)) tripServices.push(ts);
      });

    // Each saved leg carries what the documents print: its own aircraft, its charter price,
    // a real FBO from the directory (or none), no made-up flight number, and an estimated block time
    legs.forEach((leg, i) => {
      const dl: any = displayLegs[i] || {};
      const ac: any = dl.aircraft || selectedAircraft;
      const prev: any = (sourceTrip?.legs || []).find(
        (p: any) => p && p.origin?.icao === leg.origin?.icao && p.destination?.icao === leg.destination?.icao && (p.legNumber || 0) === leg.legNumber
      );
      (leg as any).aircraftSpec = {
        name: ac?.name || leg.aircraftType || "",
        category: ac?.category,
        categoryLabel: ac?.categoryLabel,
        yearOfMake: dl.yearOfMake ?? ac?.yearOfManufacture,
        yearOfRefurbishment: dl.yearOfRefurbishment ?? ac?.yearOfRefurbishment,
        seats: dl.seats ?? ac?.passengers,
        lavatoryOnBoard: dl.lavatoryOnBoard ?? ac?.toilette,
        lavatoryType: dl.lavatoryType,
        smokingCabin: dl.smokingCabin ?? ac?.smokingCabin,
        exteriorPhoto: dl.exteriorPhoto || ac?.imageExterior || "",
        cabinPhoto: dl.cabinPhoto || ac?.imageInterior || "",
        ...(Array.isArray(dl.extraPhotos) && dl.extraPhotos.length ? { extraPhotos: dl.extraPhotos } : {})
      };
      leg.aircraftType = ac?.name || leg.aircraftType;
      // Pets and weapons per leg (prototype step 2 ticks): the brief, the manifest and the checks read these
      const petsHere = hasPets ? pets.filter((pt) => !pt.legs || pt.legs.includes(i)) : [];
      (leg as any).pets = petsHere.length
        ? {
            hasPets: true,
            petCount: petsHere.length,
            totalWeightKg: Math.round(petsHere.reduce((a, pt) => a + (Number(pt.weightKg) || 0), 0) * 10) / 10,
            petType: Array.from(new Set(petsHere.map((pt) => pt.species))).join(", "),
            breed: petsHere.map((pt) => pt.breed).filter(Boolean).join(", "),
            details: petsHere.map((pt) => [pt.name, pt.species, pt.breed, pt.weightKg ? `${pt.weightKg} kg` : "", pt.travels].filter(Boolean).join(" · ")).join("; ")
          }
        : { hasPets: false, petCount: 0, totalWeightKg: 0 };
      const weaponsHere = hasWeapons ? weapons.filter((w) => w.type.trim() && (!w.legs || w.legs.includes(i))) : [];
      if (weaponsHere.length) {
        (leg as any).weapons = {
          ...((prev && prev.weapons) || {}),
          onBoard: true,
          type: weaponsHere.map((w) => `${w.count > 1 ? `${w.count} × ` : ""}${w.type.trim()}`).join(", "),
          serialOrPermit: weaponsHere.map((w) => w.permit.trim()).filter(Boolean).join(", "),
          details: weaponsHere.map((w) => [`${w.count > 1 ? `${w.count} × ` : ""}${w.type.trim()}`, w.clearance, w.permit.trim() ? `permit ${w.permit.trim()}` : ""].filter(Boolean).join(" · ")).join("; "),
          clearances: ((prev && prev.weapons && prev.weapons.clearances) || []) as any[],
          items: weaponsHere
        };
      } else if (prev && prev.weapons && prev.weapons.onBoard && !hasWeapons && !weapons.length) {
        (leg as any).weapons = prev.weapons;
      } else {
        (leg as any).weapons = null;
      }
      (leg as any).charterPrice = legPricingBreakdown[i]?.charterPrice;
      (leg as any).buyingPrice = legPricingBreakdown[i]?.buyingPrice;
      if (prev) {
        // A revision keeps what the itinerary already holds for the same leg
        leg.departureHandling = prev.departureHandling || leg.departureHandling;
        leg.arrivalHandling = prev.arrivalHandling || leg.arrivalHandling;
        leg.departureFboChanged = prev.departureFboChanged;
        leg.arrivalFboChanged = prev.arrivalFboChanged;
        leg.crew = prev.crew || [];
        leg.aircraftRegistration = prev.aircraftRegistration || ac?.registration || "";
        leg.flightNumber = prev.flightNumber || "";
        leg.briefContact = prev.briefContact;
        if ((prev.passengers || []).length > (leg.passengers || []).length) leg.passengers = prev.passengers;
      } else {
        const fbo = (icao?: string) => {
          const f = fbosFor(icao)[0];
          return f
            ? { name: f.name, airportCode: icao || "", phone: f.phone || "", email: f.email || "", address: f.address || "" }
            : { name: "", airportCode: icao || "", phone: "", email: "" };
        };
        leg.departureHandling = fbo(leg.origin?.icao);
        leg.arrivalHandling = fbo(leg.destination?.icao);
        leg.aircraftRegistration = ac?.registration || "";
        leg.flightNumber = "";
      }
      const keepTimes = prev && prev.departureTimeLocal === leg.departureTimeLocal && (prev.arrivalEdited || prev.flightTimeMinutes);
      if (dl.arrivalEdited && dl.arrivalTime) {
        const minutes = estimateLegMinutes(leg.origin, leg.destination, ac);
        if (minutes) {
          leg.flightTimeMinutes = minutes;
          leg.flightTimeFormatted = fmtDuration(minutes);
        }
        leg.arrivalTimeLocal = dl.arrivalTime;
        leg.arrivalEdited = true;
      } else if (keepTimes) {
        leg.arrivalTimeLocal = prev.arrivalTimeLocal;
        leg.flightTimeFormatted = prev.flightTimeFormatted;
        leg.flightTimeMinutes = prev.flightTimeMinutes;
        leg.arrivalEdited = prev.arrivalEdited;
      } else {
        const minutes = estimateLegMinutes(leg.origin, leg.destination, ac);
        if (minutes) {
          leg.flightTimeMinutes = minutes;
          leg.flightTimeFormatted = fmtDuration(minutes);
          leg.arrivalTimeLocal = legTiming(leg, ac).arr;
        }
      }
    });

    const linked = getLinkedIds(rootId, nextVersionNum);
    const newBooking: Booking = {
      id: isBookingRevision
        ? `booking-${rootId.toLowerCase()}-v${nextVersionNum}`
        : `trip-${rootId.toLowerCase()}-v${nextVersionNum}`,
      tripId: `TRI-${rootId}`,
      tripNumber: formatTripVersion(rootId, nextVersionNum),
      quoteId: isBookingRevision ? (sourceTrip?.quoteId || linked.quoteId) : linked.quoteId,
      quoteReference: linked.quoteId,
      quoteGroupId: `quote-group-${rootId.toLowerCase()}`,
      invoiceNumber: sourceTrip?.invoiceNumber || linked.invoiceNumber,
      accountNumber: activeAccount?.accountNumber || "",
      contractDate: sourceTrip?.contractDate || new Date().toLocaleDateString("de-DE"),
      quoteExpirationDate: validUntil || "48 hours from issuance",
      paymentDueDate: sourceTrip?.paymentDueDate || "Upon contract execution",
      status: isBookingRevision ? (sourceTrip?.status || "confirmed") : "quoted",
      isBooked: isBookingRevision ? true : false,
      isContractSigned: false,
      quoteStatus: isBookingRevision ? "accepted" : "sent",
      paymentStatus: isBookingRevision
        ? sourceTrip?.paymentStatus || "fully_paid"
        : "unpaid",
      bookingRevisionId: isBookingRevision ? formatTripVersion(rootId, nextVersionNum) : undefined,
      tripType,
      aircraft: {
        ...selectedAircraft,
        imageExterior: customExteriorPhoto || selectedAircraft.imageExterior,
        imageInterior: customCabinPhoto || selectedAircraft.imageInterior,
      },
      aircraftCustomImages: {
        exterior: customExteriorPhoto || selectedAircraft.imageExterior,
        interior: customCabinPhoto || selectedAircraft.imageInterior,
        cabinViews: uploadedPhotos.map((p) => p.url)
      },
      isHandledByPa,
      paName: isHandledByPa ? paName : undefined,
      paEmail: isHandledByPa ? paEmail : undefined,
      paPhone: isHandledByPa ? paPhone : undefined,
      client: {
        fullName: leadPaxName,
        companyName: activeAccount?.name || sourceTrip?.client.companyName || "",
        streetAddress: activeAccount?.billingAddress || sourceTrip?.client.streetAddress || "",
        cityPostalCountry: `${activeAccount?.country || sourceTrip?.client.cityPostalCountry || ""}`,
        phone: activeAccount?.phone || sourceTrip?.client.phone || "",
        email: activeAccount?.email || sourceTrip?.client.email || "",
        accountNumber: activeAccount?.accountNumber || "",
        isHandledByPa,
        paName: isHandledByPa ? paName : undefined,
        paEmail: isHandledByPa ? paEmail : undefined,
        paPhone: isHandledByPa ? paPhone : undefined,
      },
      operator: {
        companyName: resolvedSelectedOperator?.tradingName || sourceTrip?.operator.companyName || "",
        legalEntity: sourceTrip?.operator.legalEntity || resolvedSelectedOperator?.legalName || "",
        representativeName: resolvedSelectedOperator?.salesContact || "",
        supportEmail: resolvedSelectedOperator?.opsEmail || sourceTrip?.operator.supportEmail || "",
        supportPhone: resolvedSelectedOperator?.opsPhone || sourceTrip?.operator.supportPhone || "",
        vatNumber: sourceTrip?.operator.vatNumber || "",
        additionalVatNumbers: [],
        iban: sourceTrip?.operator.iban || "",
        bic: sourceTrip?.operator.bic || "",
        bankName: sourceTrip?.operator.bankName || "",
        accountHolder: resolvedSelectedOperator?.tradingName || sourceTrip?.operator.accountHolder || "",
        commercialRegistry: resolvedSelectedOperator?.aocNumber ? `AOC ${resolvedSelectedOperator.aocNumber}` : "",
        courtOfJurisdiction: sourceTrip?.operator.courtOfJurisdiction || ""
      },
      legs,
      pricing: {
        flightPrice: effectiveOperatorFlightCost,
        airportFees: 0,
        passengerFees: passengerFeesItemised ? passengerFeesLineAtCost : 0,
        dayOfWeekDiscount: 0,
        inboundPassengerTax: 0,
        outboundPassengerTax: 0,
        additionalServicesTotal: servicesTotal,
        subtotal: clientSubtotal,
        vatRate: 0,
        vatAmount: taxTotal,
        totalFlightPrice: grandTotal,
        bankTransferPrice: bankTransferTotal,
        charterPriceTotal: charterDocTotal,
        cardSurchargeMode,
        currency: currency,
        companyMargin: companyMarginAmount,
        agentCommission: agentMarginAmount,
        operatorCost: effectiveOperatorFlightCost,
        // Price engine (§11): margins on fees and services, the totals per party and the Curator's breakdown
        feeCompanyMargin: engine.feeCm,
        feeCuratorMarkup: engine.feeMk,
        servicesBuying: engine.svcBuying,
        servicesSelling: engine.svcSelling,
        servicesExtra: engine.svcExtra,
        servicesCompanyMargin: engine.svcCm,
        servicesCuratorMarkup: engine.svcMk,
        servicesApplyMargins,
        companyTotal: engine.company,
        curatorTotal: engine.curator,
        curatorBreakdown: engine.breakdown,
        charterDocPrice: engine.docCharter,
        taxExempt,
        taxExemptWording: taxExempt ? exemptWording : ""
      } as any,
      services: {
        limousineService: serviceOptions.limousine,
        luxuryCarRental: false,
        helicopterService: serviceOptions.helicopter,
        vipCateringDetails: serviceOptions.catering ? (cateringPrice === 0 ? "Catering · included" : "Catering") : undefined,
        deicingInsurance: serviceOptions.deicing ? "at_reservation" : "none",
        deicingCostPerLeg: serviceOptions.deicing ? deicingPrice : 0,
        carbonOffset: serviceOptions.carbonOffset ? "neutral" : "none",
        carbonOffsetRatePerHour: serviceOptions.carbonOffset ? carbonOffsetPrice : 0
      },
      checklist: sourceTrip?.checklist || [],
      quoteVersion: nextVersionNum,
      // A revision stays with the Curator and the request it came from
      // "New quote" from a Curator channel carries the Curator in the address (?curator=email&curatorName=…)
      agentName: sourceRequest?.agentName || (sourceTrip as any)?.agentName || searchParams.get("curatorName") || pickedCurator?.name || undefined,
      agentEmail: sourceRequest?.agentEmail || (sourceTrip as any)?.agentEmail || searchParams.get("curator") || pickedCurator?.email || undefined,
      ...({
        quoteSource: sourceRequest ? "Curator request" : quoteSource,
        luggage: {
          sizes: { large: luggageLarge, medium: luggageMedium, cabin: carryOnBags, soft: luggageSoft },
          suitcases: luggageLarge + luggageMedium + luggageSoft,
          carryOn: carryOnBags,
          pieceCount: luggageLarge + luggageMedium + carryOnBags + luggageSoft,
          standardSuitcases: luggageLarge + luggageMedium,
          totalWeightKg: luggageWeightKg,
          specialLuggageDescription: oversizeItems,
          oversize: oversizeItems
        }
      } as any),
      commissionPercentage: effectiveAgentMarginPct,
      adminMarginValue: effectiveCompanyMarginPct,
      // Documents print each service at its client price (selling, plus the trip margins when the switch is on)
      manualServices: activeServicesList.map((x) => {
        const line = engine.services.find((l) => l.key === x.id || l.key === `custom-${x.id}`);
        return line ? { ...x, price: line.client, selling: line.selling, buying: line.cost } : x;
      }),
      sourceAgentRequestId: sourceRequest?.id || (sourceTrip as any)?.sourceAgentRequestId,
      // A booking deposit paid on the website form (D-4): printed as "Less booking deposit paid", counted on the
      // first invoice. Desk-started direct requests have none.
      ...((): any => {
        const rq: any = sourceRequest;
        const st: any = sourceTrip;
        const paid = rq && rq.deposit && rq.deposit.status !== "awaiting_payment" ? Number(rq.depositAmount || rq.deposit.amount) || 0 : 0;
        if (paid > 0) return { depositPaid: paid, depositPaidAt: rq.deposit.paidAt || null, depositReference: rq.deposit.reference || "" };
        if (st && Number(st.depositPaid) > 0) return { depositPaid: Number(st.depositPaid), depositPaidAt: st.depositPaidAt || null, depositReference: st.depositReference || "" };
        return {};
      })(),
      authorisedOwnerId: selectedOwnerPerson?.id,
      authorisedOwnerName: leadPaxName,
      assistantContactId: isHandledByPa ? paContactId || undefined : undefined,
      sendDocsTo,
      signsAgreement,
      legOperators,
      operatorPendingApproval: legOperators.some(
        (lo) => lo.operatorStatus && lo.operatorStatus !== "approved" && lo.operatorStatus !== "approved_with_conditions"
      ),
      // 05: services move to the booking's Services tab
      tripServices,
      // Charter price per leg as shown in step 06 (the documents print exactly these)
      ...({ legPricing: legPricingBreakdown } as any),
      // 03: pets travel with the trip and show on the booking's Passengers tab
      pets: hasPets
        ? pets.map((p) => ({
            id: p.id,
            name: p.name.trim(),
            species: p.species,
            breed: p.breed.trim(),
            weightKg: p.weightKg,
            travels: p.travels,
            documents: p.documents,
            documentNumber: (p.documentNumber || "").trim(),
            notes: p.notes.trim(),
            legs: p.legs
          }))
        : [],
      petDetails: hasPets && pets.length > 0
        ? {
            hasPets: true,
            petCount: pets.length,
            totalWeightKg: Math.round(pets.reduce((sum, p) => sum + (Number(p.weightKg) || 0), 0) * 10) / 10,
            petType: Array.from(new Set(pets.map((p) => p.species))).join(", "),
            breed: pets.map((p) => p.breed).filter(Boolean).join(", "),
            notes: pets.map((p) => [p.name, p.travels].filter(Boolean).join(" · ")).join("; ")
          }
        : { hasPets: false, petCount: 0, totalWeightKg: 0 },
      passengerFeeItems: liveFeeRows
        .map((r) => ({
          description: feeLabelOf(r),
          amount: Number(r.amount) || 0,
          charged: r.how,
          pax: legPaxOf(r.leg - 1),
          legs: [r.leg],
          side: r.side,
          lineAtCost: feeCostOfRow(r)
        }))
        .filter((f) => f.lineAtCost > 0),
      createdAt: sourceTrip?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    // Taxes as they were decided for this version (issued quotes keep their rates)
    (newBooking as any).taxLines = taxLinesComputed;
    (newBooking as any).taxSummary = taxSummaryComputed;
    (newBooking as any).taxOverrides = taxOverrides;
    (newBooking as any).taxChangeLog = taxChangeLog;
    // What the documents print, frozen with the version (wording, policy, bank, links, legal versions)
    const activeTerms = (settings.termsVersions || []).find((t: any) => t.isActive) || (settings.termsVersions || [])[0];
    (newBooking as any).documentSnapshot = {
      company: { ...settings.company },
      cancellationPolicy: settings.cancellationPolicy || [],
      termsVersions: activeTerms ? [activeTerms] : [],
      bankAccounts: settings.bankAccounts || [],
      documents: { ...((settings as any).documents || {}) },
      pricing: { ...(settings.pricing || {}) },
      links: {
        legalBase: (settings as any).documents?.legalBaseUrl || "orbaero.com",
        signHost: (settings as any).documents?.signHost || "sign.orbaero.com"
      },
      legalVersions: { ...legalVersions },
      at: new Date().toISOString()
    };
    (newBooking as any).signToken = signToken;
    (newBooking as any).isContractSigned = false;
    (newBooking as any).contractSignature = undefined;
    (newBooking as any).wetSignature = undefined;
    (newBooking as any).signedDocuments = undefined;
    // Step 7 print choices and where the quote goes
    (newBooking as any).docOptions = { ...docOptionsValue };
    (newBooking as any).sendTo = { client: sendToClient, curator: sendToCurator, whatsapp: sendWhatsApp };
    (newBooking as any).isDraft = mode === "draft" && !isBookingRevision;
    if (isBookingRevision) (newBooking as any).newAgreement = newAgreement;
    // Options quote: every option with its amounts frozen (build pack §3 QuoteOption)
    if (optionsActive && !isBookingRevision) {
      const { taxLines: _tlA, taxSummary: _tsA, ...a } = optionA as any;
      (newBooking as any).quoteKind = "options";
      (newBooking as any).options = [
        { ...a, taxLines: taxLinesComputed, taxSummary: taxSummaryComputed },
        ...pricedExtraOptions.map((o: any) => {
          const { engineResult, ...rest } = o;
          return rest;
        })
      ];
      (newBooking as any).recommendedOption = recommendedOption === "" ? "" : [optionA, ...extraOptions].some((o) => o.letter === recommendedOption) ? recommendedOption : "A";
    } else {
      (newBooking as any).quoteKind = "single";
      (newBooking as any).options = [];
      (newBooking as any).recommendedOption = "";
    }
    // Every builder input, so the next revision opens exactly as this version was made.
    // Uploaded photos are already stored on the version; they are only marked here.
    const slimPhoto = (v: any) => (typeof v === "string" && v.startsWith("data:") ? "__saved__" : v);
    (newBooking as any).floatingFleet = floatingFleet;
    (newBooking as any).builderState = {
      v: 1,
      leadPaxName,
      paContactId,
      sameAircraftOnAllLegs,
      multiLegs: multiLegs.map((m) => ({ ...m, exteriorPhoto: slimPhoto(m.exteriorPhoto), cabinPhoto: slimPhoto(m.cabinPhoto), cabinPhoto2: slimPhoto(m.cabinPhoto2) })),
      selectedAircraft: {
        ...selectedAircraft,
        imageExterior: slimPhoto(selectedAircraft.imageExterior),
        imageInterior: slimPhoto(selectedAircraft.imageInterior)
      },
      selectedOperatorId: savedNewOperator && selectedOperatorId === NEW_OPERATOR_DRAFT_ID ? savedNewOperator.id : selectedOperatorId,
      operatorFlightCost,
      luggageLarge,
      luggageMedium,
      luggageSoft,
      luggageWeightKg,
      luggagePieces: luggageLarge + luggageMedium + luggageSoft,
      oversizeItems,
      serviceOptions,
      hasGroundTransport,
      groundLegsEnabled,
      groundTransfers,
      hasHeliTransfer,
      heliLegsEnabled,
      heliTransfers,
      customServices,
      limousinePrice,
      helicopterPrice,
      cateringPrice,
      deicingPrice,
      carbonOffsetPrice,
      passengerFeesItemised,
      feeRows,
      hasWeapons,
      weapons,
      carryOnBags,
      quoteSource,
      pickedCurator,
      passengerFeeLegs,
      passengerFeesDesc,
      passengerFeesAmount,
      passengerFeesCharged,
      passengerFeesPax,
      companyMarginTierPct,
      companyMarginOverride,
      companyMarginOverrideAmount,
      companyMarginText,
      agentMarginTierPct,
      agentMarginOverride,
      agentMarginOverrideAmount,
      agentMarginText,
      curatorCapReason: curatorAboveCap ? curatorCapReason.trim() : "",
      servicesApplyMargins,
      legPaxOverride,
      floatingFleet,
      serviceBuying,
      lineOverrides,
      taxExempt,
      taxExemptWording: taxExempt ? exemptWording : ""
    };
    if (savedNewOperator) {
      (newBooking as any).builderState.multiLegs = (newBooking as any).builderState.multiLegs.map((m: any) =>
        m.operatorId === NEW_OPERATOR_DRAFT_ID ? { ...m, operatorId: savedNewOperator.id } : m
      );
    }
    if (mode === "draft") {
      newBooking.status = isBookingRevision ? newBooking.status : ("draft" as any);
      newBooking.quoteStatus = isBookingRevision ? newBooking.quoteStatus : ("draft" as any);
    }
    return newBooking;
  };

  const handleCompleteQuotation = async (mode: "send" | "draft" = "send") => {
    if (saving) return;
    // 04a: a new operator needs at least a name before the quote is saved
    if (newOpEnabled && !newOpLegalName.trim()) {
      setNewOpError("Type the operator name, or untick “Operator not in database”.");
      goToStage(3);
      toast("Type the new operator's name, or untick “Operator not in database”.", "error");
      return;
    }
    // 06: "Complete" is blocked when the document lines do not add up
    if (mode === "send" && taxRulesState !== "ready") {
      goToStage(6);
      toast("The tax table could not be loaded, so the taxes cannot be worked out. Try again.", "error");
      return;
    }
    if (mode === "send" && taxPending.length > 0) {
      goToStage(6);
      toast("A tax row this quote needs is still to confirm by the adviser. Save a draft, or change the line's tax code.", "error");
      return;
    }
    if (mode === "send" && revisionEffect?.recheck && !operatorRechecked) {
      toast("Confirm that the operator has rechecked this change before saving.", "error");
      return;
    }
    if (mode === "send" && optionsOn && extraOptions.length === 0) {
      goToStage(3);
      toast("Add at least one more option (B), or switch options off.", "error");
      return;
    }
    if (mode === "send" && seatProblemsA.length > 0) {
      goToStage(2);
      toast(`${seatProblemsA[0]}. Lower the count or choose a larger aircraft.`, "error");
      return;
    }
    if (mode === "send" && optionProblemsList.length > 0) {
      goToStage(3);
      toast(`${optionProblemsList[0]}${optionProblemsList.length > 1 ? ` (and ${optionProblemsList.length - 1} more)` : ""}.`, "error");
      return;
    }
    if (mode === "send" && !isBookingRevision && !(effectiveOperatorFlightCost > 0)) {
      goToStage(3);
      toast("Enter the buying price before sending the quote.", "error");
      return;
    }
    if (mode === "send" && pastLegDates.length > 0) {
      goToStage(2);
      toast(`Leg ${pastLegDates[0] + 1} is dated in the past. Change the date before sending.`, "error");
      return;
    }
    if (mode === "send" && !isBookingRevision && displayLegs.some((l: any) => !String(l.aircraft?.name || "").trim())) {
      goToStage(3);
      toast("Choose the aircraft before sending the quote.", "error");
      return;
    }
    if (mode === "send" && displayLegs.some((l: any) => !l.origin?.icao || !l.destination?.icao || !l.flightDate)) {
      goToStage(2);
      toast("Every leg needs both airports and a date.", "error");
      return;
    }
    if (mode === "send" && curatorAboveCap && !curatorCapOk) {
      goToStage(6);
      toast(
        isSuperAdminUser
          ? `The Curator mark-up is above ${CURATOR_RATE_CAP} %. Give the reason for the override (agreed with the Curator) in the price step.`
          : `The Curator mark-up is above ${CURATOR_RATE_CAP} %. Lower it, or ask a super admin to override it.`,
        "error"
      );
      return;
    }
    if (mode === "send" && !documentsAddUp) {
      goToStage(6);
      toast("The document lines do not add up to the total. Check the price step.", "error");
      return;
    }

    // 04a: the new operator is saved to Operators with status "Documents pending" together with the quote
    let savedNewOperator: OperatorRecord | null = null;
    if (newOpEnabled && draftOperator) {
      savedNewOperator = {
        ...draftOperator,
        id: `op-${Date.now()}`,
        createdAt: new Date().toISOString(),
        notes: `Added from quote ${versionLabel} · documents pending`
      };
      addOperator(savedNewOperator).catch((err) => console.warn("Operator not saved:", err?.message));
    }
    const newBooking = buildQuoteBooking(savedNewOperator, mode);
    // Curator mark-up above the cap: the super admin's override travels with the quote and its trip (Money tab)
    if (curatorAboveCap && curatorCapOk) {
      (newBooking as any).curatorRateOverride = {
        pct: Math.round(curatorRatePct * 100) / 100,
        cap: CURATOR_RATE_CAP,
        reason: curatorCapReason.trim(),
        by: currentUser?.name || currentUser?.email || "super admin",
        at: new Date().toISOString()
      };
      try {
        addAuditEntry({
          userEmail: currentUser?.email || "",
          userName: currentUser?.name || "",
          action: "Curator mark-up override",
          entityType: "quote",
          entityId: versionLabel,
          details: `Curator mark-up ${Math.round(curatorRatePct * 10) / 10} % (cap ${CURATOR_RATE_CAP} %) · ${curatorCapReason.trim()}`
        } as any);
      } catch {
        /* logged on the quote itself */
      }
    }

    // 01: the choices are saved on the account as defaults for next time
    const accountForDefaults = accounts.find((a) => a.id === activeAccount?.id);
    if (accountForDefaults) {
      updateAccount(accountForDefaults.id, {
        quoteDefaults: {
          authorisedOwnerId: selectedOwnerPerson?.id,
          isHandledByPa,
          assistantContactId: isHandledByPa ? paContactId || undefined : undefined,
          sendDocsTo,
          signsAgreement
        }
      });
    }

    setSaving(true);
    let persisted: any;
    try {
      persisted = await addBooking(newBooking);
    } catch (err: any) {
      setSaving(false);
      toast(err?.message || "The quote could not be saved. Nothing was sent.", "error");
      return;
    }
    // addBooking keeps a local copy when the server refuses it: nothing is sent in that case
    if (!persisted || persisted === newBooking) {
      setSaving(false);
      toast("The server did not save the quote, so nothing was sent. Check the connection and try again.", "error");
      return;
    }
    const savedId = String(persisted?.id || newBooking.id);
    const label = isBookingRevision ? versionLabel : formattedQuoteId.toUpperCase();

    if (typeof window !== "undefined") {
      sessionStorage.setItem("orbelo_selected_quote_id", savedId);
    }

    if (mode === "draft") {
      setSaving(false);
      toast(`Draft ${label} saved. Nothing was sent.`);
      router.push(isBookingRevision ? `/trips/${rootId}/revisions` : "/quotes");
      return;
    }

    const sent: string[] = [];
    const failed: string[] = [];

    // To the Curator: the request is marked quoted and the message lands on their request page.
    // A revision goes to the thread of the request the trip came from.
    const linkedRequest: any =
      sourceRequest ||
      (() => {
        const rid = String((sourceTrip as any)?.sourceAgentRequestId || "").toLowerCase();
        if (!rid) return undefined;
        return agentRequests.find(
          (r: any) => [r.id, r._id, r.requestNumber].some((x) => x && String(x).toLowerCase() === rid)
        );
      })() ||
      ((sourceTrip as any)?.sourceAgentRequestId ? { id: (sourceTrip as any).sourceAgentRequestId, agentName: (sourceTrip as any).agentName } : undefined);
    if (sourceRequest) {
      try {
        await Promise.resolve(updateAgentRequestStatus(sourceRequest.id, "completed", savedId, `Quoted → ${versionLabel}`));
      } catch {
        /* the status follows on the next refresh */
      }
    }
    if (linkedRequest) {
      if (sendToCurator) {
        try {
          await api.curatorInbox.reply(
            linkedRequest.requestNumber || linkedRequest.id,
            `${sourceTrip ? (isBookingRevision ? "Revised booking" : "Revised quote") : "Quote"} ${label} is ready for ${activeAccount?.name || leadPaxName}: ${displayLegs
              .map((l) => `${l.origin?.icao} → ${l.destination?.icao}`)
              .join(", ")} · ${
              optionsActive
                ? `options ${optionRows.map((o) => o.letter).join(", ")} from ${money(Math.min(...optionRows.map((o) => o.clientTotal)))}. Choose one on the quote page`
                : `total ${money(grandTotal)}`
            }.`
          );
          sent.push(linkedRequest.agentName || curatorName || "the Curator");
        } catch {
          failed.push("the Curator");
        }
      }
    } else if (sendToCurator && curatorName && sendMessage) {
      try {
        await Promise.resolve(
          sendMessage({
            channel: "broker_desk",
            recipientEmail: (sourceTrip as any)?.agentEmail,
            recipientName: curatorName,
            recipientRole: "agent",
            content: `Quote ${label} is ready · total ${money(grandTotal)}.`,
            tripNumber: versionLabel
          } as any)
        );
        sent.push(curatorName);
      } catch {
        failed.push("the Curator");
      }
    }

    // To the client by email (the quote PDF goes with it)
    if (sendToClient && !isBookingRevision) {
      try {
        await api.quotes.send(savedId, "client");
        sent.push(newBooking.client?.email || "the client");
      } catch (err: any) {
        failed.push(`the client by email (${err?.message || "email not sent"})`);
      }
    }

    // WhatsApp notice: opens WhatsApp with the message ready to send
    if (sendWhatsApp && typeof window !== "undefined") {
      const phone = String(newBooking.client?.phone || "").replace(/[^0-9]/g, "");
      if (phone) {
        const text = `Your charter quote ${label} is ready · total ${money(grandTotal)}. It has been sent to your email.`;
        window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
        sent.push("WhatsApp");
      } else {
        failed.push("WhatsApp (no phone number on the client)");
      }
    }

    setSaving(false);
    if (isBookingRevision) {
      toast(`Booking revision ${versionLabel} saved.${sent.length ? ` Sent to ${sent.join(", ")}.` : ""}`);
    } else if (sent.length) {
      toast(`Quote ${label} sent to ${sent.join(", ")}.`);
    } else {
      toast(`Quote ${label} saved.`);
    }
    if (failed.length) toast(`Not sent to ${failed.join("; ")}.`, "error");

    router.push(isBookingRevision ? `/trips/${rootId}/revisions` : "/quotes");
  };

  const selectedOperator = allOperators.find((op) => op.id === selectedOperatorId) || allOperators[0];
  const operatorName = selectedOperator?.tradingName || selectedOperator?.legalName || "";

  // ====================================================
  // STAGED LAYOUT · step list, right panel, review
  // ====================================================
  const accountPicked = accounts.some((a: any) => a.accountNumber === selectedAccountId || a.id === selectedAccountId);
  const groundCount = hasGroundTransport
    ? displayLegs.reduce((n, _l, i) => {
        const k = `leg-${i + 1}`;
        const g = groundTransfers[k];
        if (!groundLegsEnabled[k] || !g) return n;
        return n + (g.arrivalRequired ? 1 : 0) + (g.departureRequired ? 1 : 0);
      }, 0)
    : 0;
  const heliCount = hasHeliTransfer ? displayLegs.filter((_l, i) => heliLegsEnabled[`leg-${i + 1}`] && heliTransfers[`leg-${i + 1}`]).length : 0;
  const servicesWords = [
    groundCount ? `${groundCount} ground transfer${groundCount === 1 ? "" : "s"}` : !hasGroundTransport && serviceOptions.limousine ? "limousine" : "",
    heliCount ? `${heliCount} helicopter` : !hasHeliTransfer && serviceOptions.helicopter ? "helicopter" : "",
    serviceOptions.catering ? "catering" : "",
    serviceOptions.deicing ? "de-icing" : "",
    serviceOptions.carbonOffset ? "carbon offset" : "",
    ...customServices.map((c) => c.name.toLowerCase())
  ].filter(Boolean);

  const legOperatorOf = (leg: any) => allOperators.find((o) => o.id === leg.operatorId) || selectedOperator;
  const routeWord = (() => {
    if (!displayLegs.length) return "";
    if (tripType === "round_trip") return `${displayLegs[0].origin?.icao || ""} ⇄ ${displayLegs[0].destination?.icao || ""}`;
    return [displayLegs[0].origin?.icao, ...displayLegs.map((l) => l.destination?.icao)].filter(Boolean).join(" → ");
  })();
  const datesWord = (() => {
    const ds = displayLegs.map((l) => formatShortDate(l.flightDate)).filter(Boolean);
    if (!ds.length) return "";
    return ds.length === 1 ? ds[0] : `${ds[0]} – ${ds[ds.length - 1]}`;
  })();

  const stageSummary = (n: number): string => {
    switch (n) {
      case 1:
        return [activeAccount?.name, leadPaxName && leadPaxName !== activeAccount?.name ? leadPaxName : ""].filter(Boolean).join(" · ") || "Pick the client";
      case 2:
        return [routeWord, datesWord, `${displayLegs.map((_: any, i: number) => legPaxOf(i)).join(" / ")} pax`, hasPets && pets.length ? `${pets.length} pet${pets.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
      case 3: {
        const acs = Array.from(new Set(displayLegs.map((l: any) => l.aircraft?.name).filter(Boolean)));
        const ops = Array.from(new Set(displayLegs.map((l: any) => legOperatorOf(l)?.tradingName || legOperatorOf(l)?.legalName).filter(Boolean)));
        return [acs.join(", "), ops.join(", ")].filter(Boolean).join(" · ");
      }
      case 4:
        return servicesWords.length ? servicesWords.join(", ") : "No services";
      case 5:
        return feeLines.length ? `${feeLines.length} fee${feeLines.length === 1 ? "" : "s"} · ${money(feeLines.reduce((x: number, f: any) => x + (Number(f.cost) || 0), 0))} at cost` : "No passenger fees";
      case 6:
        return `Total ${money(grandTotal)}`;
      default: {
        const to = [sendToClient ? "client" : "", sendToCurator && (sourceRequest || curatorName) ? "Curator" : ""].filter(Boolean);
        return to.length ? `Send to ${to.join(" and ")}` : "Choose where it goes";
      }
    }
  };

  // Checks shown in the right panel; each points to the stage that fixes it
  // Dates in the past are refused (D-2); a booking revision keeps the legs already flown
  const todayIso = new Date().toISOString().slice(0, 10);
  const pastLegDates: number[] = isBookingRevision
    ? []
    : displayLegs.map((l: any, i: number) => (l.flightDate && String(l.flightDate).slice(0, 10) < todayIso ? i : -1)).filter((i: number) => i >= 0);
  const isSuperAdminUser = String(currentUser?.role || "") === "super_admin";
  const curatorAboveCap = Boolean(curatorName || sourceRequest?.agentName || (sourceTrip as any)?.agentEmail || pickedCurator) && curatorRatePct > CURATOR_RATE_CAP + 0.0001;
  const curatorCapOk = !curatorAboveCap || (isSuperAdminUser && curatorCapReason.trim().length >= 5);
  const quoteWarnings: { stage: number; text: string; addAccount?: boolean }[] = [];
  if (!accountPicked)
    quoteWarnings.push(
      sourceRequest
        ? { stage: 1, text: `${sourceRequest.companyName || sourceRequest.clientName || "The client"} is not in your accounts yet (added by the Curator). Add it, or pick an existing account.`, addAccount: true }
        : { stage: 1, text: "Pick the client account." }
    );
  if (!leadPaxName.trim()) quoteWarnings.push({ stage: 1, text: "The Authorised Owner is missing." });
  displayLegs.forEach((l: any, i) => {
    if (!l.origin?.icao || !l.destination?.icao) quoteWarnings.push({ stage: 2, text: `Leg ${i + 1} needs both airports.` });
    if (!l.flightDate) quoteWarnings.push({ stage: 2, text: `Leg ${i + 1} has no date.` });
    if (l.origin?.icao && l.origin?.icao === l.destination?.icao) quoteWarnings.push({ stage: 2, text: `Leg ${i + 1} departs and arrives at the same airport.` });
    const seats = Number(l.seats || l.aircraft?.passengers || 0);
    if (seats && legPaxOf(i) > seats) quoteWarnings.push({ stage: 3, text: `Leg ${i + 1}: ${legPaxOf(i)} pax, but the ${l.aircraft?.name || "aircraft"} has ${seats} seats.` });
    const op = legOperatorOf(l);
    if (op && op.status && op.status !== "approved" && op.status !== "approved_with_conditions")
      quoteWarnings.push({ stage: 3, text: `Leg ${i + 1}: ${op.tradingName || op.legalName} has documents pending.` });
  });
  if (!(effectiveOperatorFlightCost > 0)) quoteWarnings.push({ stage: 3, text: "No buying price entered yet." });
  pastLegDates.forEach((i) => quoteWarnings.push({ stage: 2, text: `Leg ${i + 1} is dated in the past.` }));
  if (!isBookingRevision && displayLegs.some((l: any) => !String(l.aircraft?.name || "").trim())) quoteWarnings.push({ stage: 3, text: "Choose the aircraft." });
  if (paxCount < 1) quoteWarnings.push({ stage: 2, text: "Add the number of passengers." });
  if (legalNotFinal.length) quoteWarnings.push({ stage: 7, text: `Not final in Library yet: ${legalNotFinal.join("; ")}. Publish the approved versions before the client signs.` });
  if (hasPets && pets.some((p) => !(Number(p.weightKg) > 0))) quoteWarnings.push({ stage: 2, text: "Pet weight missing" });
  if (hasWeapons && weapons.some((w) => !w.type.trim())) quoteWarnings.push({ stage: 2, text: "A weapon has no type" });
  if (feeRows.some((r) => r.leg > displayLegs.length)) quoteWarnings.push({ stage: 5, text: "A passenger fee points to a leg that was removed" });
  if (groundCount > 0 && groundServicesTotal === 0) quoteWarnings.push({ stage: 4, text: "Ground transfers have no price (they print as Included)." });
  if (hasGroundTransport) {
    const noLocation: string[] = [];
    displayLegs.forEach((_l: any, i) => {
      const k = `leg-${i + 1}`;
      const g: any = groundTransfers[k];
      if (!groundLegsEnabled[k] || !g) return;
      if (g.arrivalRequired && !String(g.arrivalDropoff || "").trim()) noLocation.push(`drop-off leg ${i + 1}`);
      if (g.departureRequired && !String(g.departurePickup || "").trim()) noLocation.push(`pick-up leg ${i + 1}`);
    });
    if (noLocation.length) quoteWarnings.push({ stage: 4, text: `Ground transfer without a location (${noLocation.join(", ")}). Check the Curator's note and fill it in.` });
  }
  if (!documentsAddUp) quoteWarnings.push({ stage: 6, text: "The document lines do not add up to the total." });
  if (taxRulesState === "error") quoteWarnings.push({ stage: 6, text: "The tax table could not be loaded." });
  Array.from(new Set(taxPending.flatMap((t) => t.pending))).forEach((code) =>
    quoteWarnings.push({ stage: 6, text: `Tax row ${code} is to confirm by the adviser; no tax is charged for it and the quote cannot be sent yet.` })
  );
  if (sendToClient && !isBookingRevision && !activeAccount?.email) quoteWarnings.push({ stage: 7, text: "The client has no email address." });
  if (curatorAboveCap && !curatorCapOk)
    quoteWarnings.push({
      stage: 6,
      text: `Curator mark-up ${Math.round(curatorRatePct * 10) / 10} % is above the ${CURATOR_RATE_CAP} % cap. Lower it, or a super admin overrides it with a reason.`
    });

  // Price step · Taxes card: each line with the rule found, the tax and a Change link (every change is logged)
  const changeTaxCode = (key: string, label: string, codes: string[] | null) => {
    const before = taxLinesComputed.find((t) => t.key === key);
    setTaxOverrides((prev) => {
      const next = { ...prev };
      if (codes && codes.length) next[key] = codes;
      else delete next[key];
      return next;
    });
    setTaxChangeLog((prev) => [
      ...prev,
      {
        at: new Date().toISOString(),
        by: currentUser?.name || currentUser?.email || "desk",
        line: label,
        from: before ? before.codes.join(" + ") || "none" : "none",
        to: codes && codes.length ? codes.join(" + ") : "automatic rule"
      }
    ]);
    setTaxChangeKey(null);
    toast(`Tax code changed on “${label}”.`);
  };
  const renderTaxesCard = () => (
    <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
      <div className="flex flex-wrap items-baseline justify-between gap-3 mb-3">
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono text-sm font-semibold text-slate-500">6</span>
          <h3 className="text-lg font-bold text-slate-900 m-0">Taxes</h3>
        </div>
        <span className="text-[12.5px] text-slate-500">Decided leg by leg from the departure and arrival countries · Settings → Taxes</span>
      </div>
      {taxRulesState === "loading" && <div className="text-[13px] text-slate-500">Loading the tax table…</div>}
      {taxRulesState === "error" && (
        <div className="text-[13px] text-amber-800">
          The tax table could not be loaded.{" "}
          <button type="button" className="underline" onClick={loadTaxRules}>
            Try again
          </button>
        </div>
      )}
      {taxRulesState === "ready" && (
        <>
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-[12px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <th className="text-left py-2 pr-3">Line</th>
                <th className="text-right py-2 pr-3">Amount</th>
                <th className="text-left py-2 pr-3">Rule found</th>
                <th className="text-right py-2 pr-3">Tax</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {taxLinesComputed.map((t) => (
                <React.Fragment key={t.key}>
                  <tr className="border-b border-slate-100 align-top">
                    <td className="py-2 pr-3">{t.label}</td>
                    <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">{money(t.base)}</td>
                    <td className={`py-2 pr-3 ${t.pending.length && t.base > 0 ? "text-amber-800" : "text-slate-600"}`}>
                      {t.rule}
                      {t.pending.length > 0 && t.base > 0 ? " · to confirm, not charged" : ""}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">{money(t.amount)}</td>
                    <td className="py-2 text-right">
                      <button type="button" className="text-blue-700 hover:underline text-[12.5px]" onClick={() => setTaxChangeKey(taxChangeKey === t.key ? null : t.key)}>
                        Change
                      </button>
                    </td>
                  </tr>
                  {taxChangeKey === t.key && (
                    <tr className="bg-slate-50/80">
                      <td colSpan={5} className="py-2.5 px-2">
                        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                          <span className="text-slate-600">Tax code for this line:</span>
                          <select
                            className="border border-slate-300 rounded-md px-2 py-1 bg-white"
                            defaultValue={taxOverrides[t.key]?.[0] || ""}
                            onChange={(e) => changeTaxCode(t.key, t.label, e.target.value ? [e.target.value] : null)}
                          >
                            <option value="">Automatic (rule from the countries)</option>
                            {taxRules.map((r) => (
                              <option key={r.code} value={r.code}>
                                {r.code} · {r.jurisdiction} · {r.type === "EXEMPT" ? "exempt" : r.type === "OUTSIDE_SCOPE" ? "outside scope" : r.rateType === "per_pax" ? `${r.rate} per pax` : `${r.rate} %`}
                                {r.status !== "confirmed" ? " (to confirm)" : ""}
                              </option>
                            ))}
                          </select>
                          <button type="button" className="text-slate-500" onClick={() => setTaxChangeKey(null)}>
                            Close
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          <div className="mt-3 text-[13px] space-y-1">
            {taxSummaryComputed.lines.map((l) => (
              <div key={`${l.label}-${l.rateLabel}`} className="flex justify-between gap-3">
                <span className="text-slate-600">
                  On the documents: {l.label} · {l.rateLabel}
                </span>
                <span className="font-mono">{money(l.amount)}</span>
              </div>
            ))}
            {taxSummaryComputed.wordings.length > 0 && <div className="text-[12px] text-slate-500">Wording printed: {taxSummaryComputed.wordings.join(" ")}</div>}
            <div className="flex justify-between gap-3 font-semibold text-slate-900 border-t border-slate-200 pt-1.5">
              <span>Taxes total</span>
              <span className="font-mono">{money(taxTotal)}</span>
            </div>
          </div>
          {taxChangeLog.length > 0 && (
            <details className="mt-3 text-[12px] text-slate-500">
              <summary className="cursor-pointer">Changes ({taxChangeLog.length})</summary>
              {taxChangeLog
                .slice()
                .reverse()
                .map((c, i) => (
                  <div key={i}>
                    {new Date(c.at).toLocaleString("en-GB")} · {c.by} · {c.line}: {c.from} → {c.to}
                  </div>
                ))}
            </details>
          )}
        </>
      )}
    </div>
  );

  const renderStageList = () => (
    <nav className="card steps" style={{ padding: 8, position: "sticky", top: 76 }}>
      {QB_STAGES.map(({ n, label }) => {
        const active = n === stage;
        const issues = quoteWarnings.filter((w) => w.stage === n).length;
        const done = !active && n <= stagesSeen && issues === 0;
        return (
          <a
            key={n}
            role="button"
            tabIndex={0}
            className={`${active ? "on" : ""} ${done ? "dn" : ""}`}
            onClick={() => goToStage(n)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && goToStage(n)}
            title={stageSummary(n)}
          >
            <i style={issues && n <= stagesSeen && !active ? { background: "#fbf0d9", color: "var(--amber)" } : undefined}>{done ? "✓" : issues && n <= stagesSeen && !active ? "!" : n}</i>
            {n === 3 && optionsOn ? "Aircraft and options" : label}
          </a>
        );
      })}
    </nav>
  );

  const charterSum = legPricingBreakdown.reduce((sum, l) => sum + l.charterPrice, 0);
  const renderRightPanel = () => (
    <aside className="card" style={{ position: "sticky", top: 76 }}>
      <h3 style={{ margin: 0 }}>
        <Ref value={String(isBookingRevision ? versionLabel : formattedQuoteId)} />
      </h3>
      <div className="mu">{isBookingRevision ? "Booking revision" : optionsActive ? `Valid ${Number((settings as any)?.quotes?.optionsValidityHours) || 24} h after sending` : `Valid until ${validUntil}`}</div>
      {optionsActive ? (
        optionRows.map((o) => (
          <div className="row" key={o.letter}>
            <span>
              Option {o.letter}
              {o.letter === recommendedOption ? <span className="mu"> · recommended</span> : null}
            </span>
            <b>{money(o.clientTotal)}</b>
          </div>
        ))
      ) : (
        <>
          <div className="row">
            <span className="s">Charter price</span>
            <span>{money(charterSum)}</span>
          </div>
          {passengerFeesItemised && passengerFeesLineAtCost > 0 && (
            <div className="row">
              <span className="s">Passenger fees</span>
              <span>{money(passengerFeesLineAtCost)}</span>
            </div>
          )}
          <div className="row">
            <span className="s">Services</span>
            <span>{money(servicesTotal)}</span>
          </div>
          <div className="row">
            <span className="s">Taxes</span>
            <span>{taxRulesState === "ready" ? money(taxTotal) : "—"}</span>
          </div>
          <div className="row">
            <span>Client total</span>
            <b>{money(grandTotal)}</b>
          </div>
        </>
      )}
      {String(currentUser?.role || "") !== "operations" && !optionsActive && (
        <div className="mu" style={{ marginTop: 6 }}>
          Buying {money(effectiveOperatorFlightCost)} · margin {money(companyMarginAmount)}
          {agentMarginAmount > 0 ? ` · Curator ${money(agentMarginAmount)}` : ""}
        </div>
      )}
      <div className="mu" style={{ marginTop: 8 }}>
        {quoteWarnings.length === 0 ? (
          "Warnings: none"
        ) : (
          <>
            Warnings:
            {quoteWarnings.map((w, i) => (
              <div key={`${w.stage}-${i}`}>
                <span className="link" style={{ color: "var(--amber)" }} onClick={() => goToStage(w.stage)}>
                  {w.text} ({w.stage})
                </span>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="mu" style={{ marginTop: 10, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
        {activeAccount?.name || "No client yet"}
        {leadPaxName && leadPaxName !== activeAccount?.name ? ` · ${leadPaxName}` : ""}
        {routeWord ? <div>{[routeWord, datesWord].filter(Boolean).join(" · ")}</div> : null}
        <div>
          {paxCount} pax{hasPets && pets.length ? ` · ${pets.length} pet${pets.length === 1 ? "" : "s"}` : ""}
        </div>
      </div>
    </aside>
  );

  const Toggle = ({ on, onChange, label, help }: { on: boolean; onChange: (v: boolean) => void; label: string; help: string }) => (
    <label className="flex items-start justify-between gap-4 py-3 border-b border-slate-100 last:border-b-0 cursor-pointer">
      <span className="min-w-0">
        <span className="block text-[14px] font-semibold text-slate-900">{label}</span>
        <span className="block text-[12.5px] text-slate-500 mt-0.5">{help}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onChange(!on)}
        className={`relative shrink-0 w-11 h-6 rounded-full transition-colors ${on ? "bg-[#0B1320]" : "bg-slate-300"}`}
      >
        <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </label>
  );

  const handleDownloadPdf = async (booking: Booking) => {
    if (downloading) return;
    setDownloading(true);
    try {
      await new Promise((r) => setTimeout(r, 60));
      const name = previewDoc === "quote" ? docQuoteNo(booking) : docAgreementNo(booking);
      const ok = await downloadDocumentAsPdf("qb-pdf-export", { fileName: `${name}.pdf` });
      if (ok) toast(`${name}.pdf downloaded.`);
      else toast("The PDF could not be made. Try again.", "error");
    } catch {
      toast("The PDF could not be made. Try again.", "error");
    } finally {
      setDownloading(false);
    }
  };

  // ===== Step 6 · Price (prototype: one table, a row per option) =====
  const canSeeMargins = String(currentUser?.role || "") !== "operations";
  // Overrides and the tax exemption: Super admin, Account manager and Finance (logged with name and time)
  const canOverride = ["super_admin", "admin", "finance"].includes(String(currentUser?.role || ""));
  const curSym = currency === "EUR" ? "€" : currency === "USD" ? "$" : currency === "GBP" ? "£" : "CHF";
  const tierLabelFor = (buying: number) => {
    const tiers = (settings?.marginTiers || []).slice().sort((a: any, b: any) => (Number(a.minCost) || 0) - (Number(b.minCost) || 0));
    const v = Number(buying) || 0;
    const hit: any =
      tiers.find((t: any) => v >= (Number(t.minCost) || 0) && (t.maxCost === null || t.maxCost === undefined || v < Number(t.maxCost))) || tiers[tiers.length - 1];
    if (!hit) return "";
    const k = (n: number) => `${curSym} ${n >= 1000 ? `${Math.round(n / 100) / 10}k`.replace(".0k", "k") : n}`;
    const min = Number(hit.minCost) || 0;
    const max = hit.maxCost === null || hit.maxCost === undefined ? null : Number(hit.maxCost);
    if (max === null) return `tier above ${k(min)}`;
    if (!min) return `tier under ${k(max)}`;
    return `tier ${k(min)} – ${k(max)}`;
  };
  type OvField = "cm" | "mk";
  // Charter overrides per option (A: the quote's own fields; B–D: on the option)
  const charterOverrideOf = (letter: string, field: OvField): number | null => {
    if (letter === "A") {
      if (field === "cm") return companyMarginOverride ? Number(companyMarginOverrideAmount) || 0 : null;
      return agentMarginOverride ? Number(agentMarginOverrideAmount) || 0 : null;
    }
    const o: any = extraOptions.find((x) => x.letter === letter);
    const v = o ? (field === "cm" ? o.companyMarginOverride : o.curatorMarkupOverride) : null;
    return v !== null && v !== undefined ? Number(v) : null;
  };
  const setCharterOverride = (letter: string, field: OvField, v: number | null) => {
    if (letter === "A") {
      if (field === "cm") {
        if (v === null) setCompanyMarginOverride(false);
        else {
          setCompanyMarginOverride(true);
          setCompanyMarginOverrideAmount(v);
        }
      } else if (v === null) {
        setAgentMarginOverride(false);
        setAgentMarginText("");
      } else {
        setAgentMarginOverride(true);
        setAgentMarginOverrideAmount(v);
      }
    } else {
      setExtraOptions((list) =>
        list.map((o) =>
          o.letter === letter
            ? field === "cm"
              ? { ...o, companyMarginOverride: v }
              : ({ ...o, curatorMarkupOverride: v, curatorMarkupManual: v !== null } as any)
            : o
        )
      );
    }
  };
  const setLineOverride = (key: string, field: OvField, v: number | null) =>
    setLineOverrides((m) => {
      const next = { ...(m[key] || {}), [field]: v };
      const out = { ...m, [key]: next };
      if ((next.cm === null || next.cm === undefined) && (next.mk === null || next.mk === undefined)) delete out[key];
      return out;
    });
  // overrideEdit.letter carries "<target>|<field>|<base>" so one input serves every cell
  const commitOverride = () => {
    if (!overrideEdit) return;
    const [target, field, baseText] = overrideEdit.letter.split("|");
    const v = parseOverride(overrideEdit.value, Number(baseText) || 0);
    if (target.startsWith("line:")) setLineOverride(target.slice(5), field as OvField, v);
    else setCharterOverride(target, field as OvField, v);
    if (v !== null) toast(`Override ${curSym} ${v.toLocaleString("en-GB", { minimumFractionDigits: 2 })} set · logged with your name and time when the quote is saved.`);
    setOverrideEdit(null);
  };
  // One cell: amount first, the % as a grey hint; "override" opens an input that takes % or an amount
  const marginCell = (target: string, field: OvField, amount: number, base: number, overridden: boolean, ruleText?: string) => {
    const id = `${target}|${field}|${base}`;
    if (overrideEdit?.letter === id)
      return (
        <input
          className="in"
          autoFocus
          style={{ width: 130, padding: "4px 8px" }}
          placeholder={`% or ${curSym}`}
          value={overrideEdit.value}
          onChange={(e) => setOverrideEdit({ letter: id, value: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitOverride();
            if (e.key === "Escape") setOverrideEdit(null);
          }}
          onBlur={commitOverride}
        />
      );
    return (
      <>
        {money(amount)} <span className="mu">{pctOf(amount, base)} %</span>
        {overridden ? (
          <span className="mu"> · override</span>
        ) : ruleText ? (
          <span className="mu"> · {ruleText}</span>
        ) : null}
        {canOverride && (
          <>
            {" "}
            <span className="link" style={{ fontSize: 12 }} onClick={() => setOverrideEdit({ letter: id, value: overridden ? String(amount) : "" })}>
              {overridden ? "change" : "override"}
            </span>
            {overridden && (
              <>
                {" · "}
                <span
                  className="link"
                  style={{ fontSize: 12 }}
                  onClick={() => (target.startsWith("line:") ? setLineOverride(target.slice(5), field, null) : setCharterOverride(target, field, null))}
                >
                  use rule
                </span>
              </>
            )}
          </>
        )}
      </>
    );
  };
  const hasCuratorOnQuote = Boolean(curatorName || sourceRequest?.agentName || (sourceTrip as any)?.agentEmail || pickedCurator);
  const renderPriceStage = () => {
    const rows = optionsActive ? optionRows : optionRows.slice(0, 1);
    const lines = [...engine.fees, ...engine.services];
    return (
      <>
        <div className="card">
          <h2>6 · {optionsActive ? "Price per option" : "Price"}</h2>
          <table>
            <thead>
              <tr>
                <th>{optionsActive ? "Option" : "Quote"}</th>
                <th>Aircraft</th>
                <th>Buying</th>
                {canSeeMargins && (
                  <>
                    <th>Company margin</th>
                    <th>Curator mark-up</th>
                  </>
                )}
                <th style={{ textAlign: "right" }}>Client total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.letter}>
                  <td>
                    <b>{optionsActive ? r.letter : "Trip"}</b>
                  </td>
                  <td>
                    {r.aircraft || "—"}
                    {r.problems.length > 0 && (
                      <div className="mu" style={{ color: "var(--amber)" }}>
                        {r.problems[0]}
                      </div>
                    )}
                  </td>
                  <td>{money(r.buying)}</td>
                  {canSeeMargins && (
                    <>
                      <td>{marginCell(r.letter, "cm", r.companyMargin, r.buying, charterOverrideOf(r.letter, "cm") !== null, tierLabelFor(r.buying))}</td>
                      <td>
                        {hasCuratorOnQuote || r.curatorMarkup > 0
                          ? marginCell(r.letter, "mk", r.curatorMarkup, r2(r.buying + r.companyMargin), charterOverrideOf(r.letter, "mk") !== null)
                          : "—"}
                      </td>
                    </>
                  )}
                  <td style={{ textAlign: "right" }}>{money(r.clientTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mu" style={{ marginTop: 8 }}>
            {optionsActive ? "Each option gets its own margin tier from its own charter buying price. " : "The margin tier comes from the charter buying price alone. "}
            Overrides take % or an amount; the amount is stored. Taxes per line from Settings → Taxes. {canSeeMargins ? "" : "Margins are hidden for your role."}
          </div>
        </div>

        {canSeeMargins && lines.length > 0 && (
          <div className="card">
            <h2>Passenger fees and services · margins{optionsActive ? " (option A)" : ""}</h2>
            <table>
              <thead>
                <tr>
                  <th>Line</th>
                  <th style={{ textAlign: "right" }}>Cost / selling</th>
                  <th>Company margin</th>
                  <th>Curator mark-up</th>
                  <th style={{ textAlign: "right" }}>Client</th>
                </tr>
              </thead>
              <tbody>
                {engine.fees.map((f) => (
                  <tr key={f.key}>
                    <td>{f.label}</td>
                    <td style={{ textAlign: "right" }}>{money(f.cost)}</td>
                    <td>{marginCell(`line:${f.key}`, "cm", f.cm, f.cost, f.cmOverridden)}</td>
                    <td>{hasCuratorOnQuote || f.mk > 0 ? marginCell(`line:${f.key}`, "mk", f.mk, r2(f.cost + f.cm), f.mkOverridden) : "—"}</td>
                    <td style={{ textAlign: "right" }}>
                      {money(f.cost)}
                      <div className="mu">at cost · margins in the leg {f.leg} charter</div>
                    </td>
                  </tr>
                ))}
                {engine.services.map((x) => (
                  <tr key={x.key}>
                    <td>
                      {x.label}
                      {x.extra !== 0 && <div className="mu">company extra {money(x.extra)}</div>}
                    </td>
                    <td style={{ textAlign: "right" }}>{money(x.selling)}</td>
                    <td>{servicesApplyMargins ? marginCell(`line:${x.key}`, "cm", x.cm, x.selling, x.cmOverridden) : <span className="mu">—</span>}</td>
                    <td>
                      {servicesApplyMargins && (hasCuratorOnQuote || x.mk > 0) ? (
                        marginCell(`line:${x.key}`, "mk", x.mk, r2(x.selling + x.cm), x.mkOverridden)
                      ) : (
                        <span className="mu">—</span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>{money(x.client)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mu" style={{ marginTop: 8 }}>
              Every fee line carries both margins, added into its leg’s charter price; the fee prints at cost. Services carry the trip margins only when “Apply trip
              margins to services” is on (step 4).
            </div>
          </div>
        )}

        <div className="card">
          <div
            role="switch"
            aria-checked={taxExempt}
            onClick={() => canOverride && setTaxExempt(!taxExempt)}
            style={{ display: "flex", gap: 12, alignItems: "center", padding: "12px 14px", background: "#f8f9fb", border: "1px solid var(--line)", borderRadius: 10, cursor: canOverride ? "pointer" : "default" }}
          >
            <span style={{ width: 38, height: 22, borderRadius: 999, background: taxExempt ? "var(--ink)" : "#cfd5dc", position: "relative", flex: "none" }}>
              <span style={{ position: "absolute", top: 3, left: taxExempt ? 19 : 3, width: 16, height: 16, borderRadius: "50%", background: "#fff", transition: ".15s" }} />
            </span>
            <div>
              <b>Exempt this quote from all taxes</b>
              <div className="mu">
                {taxExempt ? "On · every tax line € 0.00 · logged with your name when saved" : "Off · taxes from the tax table, line by line"}
                {canOverride ? "" : " · Super admin, Account manager or Finance can change this"}
              </div>
            </div>
          </div>
          {taxExempt && (
            <div style={{ marginTop: 10 }}>
              <label className="f">Wording printed on the agreement and invoice (Settings → Taxes)</label>
              <select className="in" style={{ maxWidth: 560 }} value={exemptWording} disabled={!canOverride} onChange={(e) => setTaxExemptWording(e.target.value)}>
                {exemptWordings.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </>
    );
  };

  // Step 5 · Services pricing: buying and selling per service, the company extra, and the trip-margins switch
  const renderServicesPricing = () => {
    if (!engine.services.length) return null;
    return (
      <div className="card">
        <h2>Services · buying and selling</h2>
        <div
          role="switch"
          aria-checked={servicesApplyMargins}
          onClick={() => setServicesApplyMargins(!servicesApplyMargins)}
          style={{ display: "flex", gap: 12, alignItems: "center", padding: "12px 14px", background: "#f8f9fb", border: "1px solid var(--line)", borderRadius: 10, cursor: "pointer" }}
        >
          <span style={{ width: 38, height: 22, borderRadius: 999, background: servicesApplyMargins ? "var(--ink)" : "#cfd5dc", position: "relative", flex: "none" }}>
            <span style={{ position: "absolute", top: 3, left: servicesApplyMargins ? 19 : 3, width: 16, height: 16, borderRadius: "50%", background: "#fff", transition: ".15s" }} />
          </span>
          <div>
            <b>Apply trip margins to services</b>
            <div className="mu">
              {servicesApplyMargins
                ? noCuratorOnQuote
                  ? `On · company ${marginTier.pct} % added on top of each selling price (direct client, no Curator mark-up)`
                  : `On · company ${marginTier.pct} % and Curator ${agentMarginTierPct} % are added on top of each selling price`
                : "Off · client pays the selling price; the company keeps the difference you keyed in"}
            </div>
          </div>
        </div>
        <table style={{ marginTop: 12 }}>
          <thead>
            <tr>
              <th>Leg</th>
              <th>Service</th>
              <th style={{ textAlign: "right" }}>Buying</th>
              <th style={{ textAlign: "right" }}>Selling</th>
              {canSeeMargins && <th style={{ textAlign: "right" }}>Company extra</th>}
              {canSeeMargins && servicesApplyMargins && <th style={{ textAlign: "right" }}>Company margin</th>}
              {canSeeMargins && servicesApplyMargins && <th style={{ textAlign: "right" }}>Curator mark-up</th>}
              <th style={{ textAlign: "right" }}>Client price</th>
            </tr>
          </thead>
          <tbody>
            {engine.services.map((x) => (
              <tr key={x.key}>
                <td>{x.leg}</td>
                <td>{x.label}</td>
                <td style={{ textAlign: "right" }}>
                  <input
                    className="in"
                    inputMode="decimal"
                    style={{ width: 110, textAlign: "right", padding: "4px 8px" }}
                    defaultValue={x.cost}
                    key={`${x.key}-${x.cost}`}
                    onBlur={(e) => {
                      const v = Number(e.target.value.replace(/[^0-9.]/g, ""));
                      setServiceBuying((m) => ({ ...m, [x.key]: isNaN(v) ? x.selling : r2(v) }));
                    }}
                    onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  />
                </td>
                <td style={{ textAlign: "right" }}>
                  {money(x.selling)}
                  {x.selling < x.cost && <div className="mu" style={{ color: "var(--red)" }}>below buying</div>}
                </td>
                {canSeeMargins && <td style={{ textAlign: "right" }}>{x.extra ? money(x.extra) : "—"}</td>}
                {canSeeMargins && servicesApplyMargins && <td style={{ textAlign: "right" }}>{money(x.cm)}</td>}
                {canSeeMargins && servicesApplyMargins && <td style={{ textAlign: "right" }}>{money(x.mk)}</td>}
                <td style={{ textAlign: "right" }}>
                  <b>{money(x.client)}</b>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td>
                <b>Services total</b>
              </td>
              <td style={{ textAlign: "right" }}>{money(engine.svcBuying)}</td>
              <td style={{ textAlign: "right" }}>{money(engine.svcSelling)}</td>
              {canSeeMargins && <td style={{ textAlign: "right" }}>{money(engine.svcExtra)}</td>}
              {canSeeMargins && servicesApplyMargins && <td style={{ textAlign: "right" }}>{money(engine.svcCm)}</td>}
              {canSeeMargins && servicesApplyMargins && <td style={{ textAlign: "right" }}>{money(engine.svcMk)}</td>}
              <td style={{ textAlign: "right" }}>
                <b>{money(engine.svcClient)}</b>
              </td>
            </tr>
          </tfoot>
        </table>
        <div className="mu" style={{ marginTop: 8 }}>
          The selling price is the price typed for each service above. Buying starts equal to selling; type the real buying price and the difference is the
          company extra (company only, never the Curator’s).
        </div>
      </div>
    );
  };

  // Step 7 · what the Curator sees: desk price and their mark-up per item (information only)
  const renderCuratorBreakdown = () => {
    if (!hasCuratorOnQuote) return null;
    return (
      <div className="card">
        <h2>What {curatorName ? curatorName.split(" ")[0] : "the Curator"} sees · mark-up breakdown</h2>
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th style={{ textAlign: "right" }}>Desk price</th>
              <th style={{ textAlign: "right" }}>Your mark-up</th>
            </tr>
          </thead>
          <tbody>
            {engine.breakdown.map((b) => (
              <tr key={b.item}>
                <td>{b.item}</td>
                <td style={{ textAlign: "right" }}>{money(b.desk)}</td>
                <td style={{ textAlign: "right" }}>
                  {b.markup === null ? (
                    <span className="mu">No mark-up · priced by the desk</span>
                  ) : (
                    <>
                      {money(b.markup)} <span className="mu">({pctOf(b.markup, b.desk)} %)</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
            <tr>
              <td>
                <b>Total</b>
              </td>
              <td />
              <td style={{ textAlign: "right" }}>
                <b>{money(engine.curator)}</b>
              </td>
            </tr>
          </tbody>
        </table>
        <div className="mu" style={{ marginTop: 6 }}>
          Desk price = client price before the Curator’s mark-up. Taxes are outside the breakdown.{optionsActive ? " Shown for option A." : ""}
        </div>
      </div>
    );
  };

  // ===== Step 7 · Review and send (prototype) =====
  const renderReviewStage = () => {
    const booking = buildQuoteBooking(null, "send");
    const doc = previewDoc === "quote" ? <QuotationDoc booking={booking} /> : <CharterAgreementDoc booking={booking} />;
    const curatorTarget = sourceRequest?.agentName || curatorName;
    const clientEmail = activeAccount?.email || "";
    const clientPhone = (activeAccount as any)?.phone || "";
    const q = ((settings as any)?.quotes || {}) as { singleValidityHours?: number; optionsValidityHours?: number };
    const hours = optionsActive ? Number(q.optionsValidityHours) || 24 : Number(q.singleValidityHours) || 48;
    const onOff = (on: boolean, set: (v: boolean) => void, onText: string, offText: string) => (
      <span className="link" role="switch" aria-checked={on} onClick={() => set(!on)}>
        {on ? onText : offText}
      </span>
    );
    const sendBits = [
      curatorTarget ? (sendToCurator ? "Curator" : "Curator off") : "",
      isBookingRevision ? "" : sendToClient ? "client email on" : "client email off",
      sendWhatsApp ? "WhatsApp on" : ""
    ].filter(Boolean);
    return (
      <div className="card">
        <h2>7 · Review and send</h2>
        <div className="grid2">
          <div>
            <div className="row">
              <span>Validity</span>
              <span>
                {isBookingRevision ? "Booking revision · no validity" : `${hours} hours (${optionsActive ? "options" : "single quote"} default, Settings → Quotes)`}
              </span>
            </div>
            {optionsActive && (
              <div className="row">
                <span>Recommended option</span>
                <span>
                  <select className="in" style={{ width: 120 }} value={recommendedOption} onChange={(e) => setRecommendedOption(e.target.value as OptionLetter | "")}>
                    {optionRows.map((o) => (
                      <option key={o.letter} value={o.letter}>
                        {o.letter}
                      </option>
                    ))}
                    <option value="">None</option>
                  </select>
                </span>
              </div>
            )}
            <div className="row">
              <span>Show price per leg</span>
              <span>{onOff(docOptionsValue.showPricePerLeg, (v) => setDocPricePerLeg(v), "On", "Off")}</span>
            </div>
            <div className="row">
              <span>Service prices on the services page</span>
              <span>{onOff(docServicePrices, setDocServicePrices, "Shown, small print", "Hidden")}</span>
            </div>
            <div className="row" style={{ alignItems: "flex-start" }}>
              <span>Send to</span>
              <span style={{ textAlign: "right" }}>
                {sendBits.join(" · ") || "Nobody · saved only"}
                <div className="mu" style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap", marginTop: 4 }}>
                  {curatorTarget && (
                    <label style={{ display: "inline-flex", gap: 4, alignItems: "center", cursor: "pointer" }}>
                      <input type="checkbox" checked={sendToCurator} onChange={(e) => setSendToCurator(e.target.checked)} />
                      {curatorTarget}
                    </label>
                  )}
                  {!isBookingRevision && (
                    <label style={{ display: "inline-flex", gap: 4, alignItems: "center", cursor: "pointer" }} title={clientEmail || "No email on the account"}>
                      <input type="checkbox" checked={sendToClient} onChange={(e) => setSendToClient(e.target.checked)} />
                      Client email
                    </label>
                  )}
                  <label style={{ display: "inline-flex", gap: 4, alignItems: "center", cursor: "pointer" }} title={clientPhone || "No phone on the account"}>
                    <input type="checkbox" checked={sendWhatsApp} onChange={(e) => setSendWhatsApp(e.target.checked)} />
                    WhatsApp
                  </label>
                </div>
              </span>
            </div>
          </div>
          <div style={{ textAlign: "center", alignSelf: "center" }}>
            <span className="link" onClick={() => setPreviewOpen(true)}>
              Open PDF preview ({optionsActive ? "summary, one page per option, services" : "quote and agreement, as they print"})
            </span>
          </div>
        </div>

        {/* Full-size copy used for the PDF (off screen) */}
        <div aria-hidden style={{ position: "fixed", left: -12000, top: 0, width: 820 }}>
          <div id="qb-pdf-export">{doc}</div>
        </div>

        {previewOpen && (
          <div style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,.6)", overflowY: "auto" }} onClick={() => setPreviewOpen(false)}>
            <div style={{ maxWidth: 860, margin: "32px auto", padding: "0 16px" }} onClick={(e) => e.stopPropagation()}>
              <div className="card" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10, padding: "10px 14px" }}>
                <div className="seg">
                  {(["quote", "agreement"] as const).map((d) => (
                    <button key={d} type="button" className={previewDoc === d ? "on" : ""} onClick={() => setPreviewDoc(d)}>
                      {d === "quote" ? "Quote" : "Charter agreement"}
                    </button>
                  ))}
                </div>
                <label className="mu" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={docServicesOneLine} onChange={(e) => setDocServicesOneLine(e.target.checked)} />
                  Services as one line on page 1
                </label>
                <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                  <button type="button" className="btn" onClick={() => setPreviewOpen(false)}>
                    Back
                  </button>
                  <button type="button" className="btn p" disabled={downloading} onClick={() => handleDownloadPdf(booking)}>
                    {downloading ? "Making the PDF…" : "Download"}
                  </button>
                </span>
              </div>
              {doc}
            </div>
          </div>
        )}
      </div>
    );
  };


  // ======================================================================================================
  // Prototype builder (build pack §6 F4): one card per step, the steps on the left, the quote on the right.
  // Every field below reads and writes the same state the quote is saved from.
  // ======================================================================================================
  const [ovUnit, setOvUnit] = useState<"€" | "%">("€");
  const [openSvc, setOpenSvc] = useState<string | null>(null);
  const [addSvcOpen, setAddSvcOpen] = useState(false);
  const [openLegCard, setOpenLegCard] = useState<number>(0);
  const [showTaxLines, setShowTaxLines] = useState(false);
  const [legacyOpen, setLegacyOpen] = useState<"" | "operator">("");
  const [dateDraft, setDateDraft] = useState<Record<number, string>>({});
  const extraPhotoRef = React.useRef<HTMLInputElement>(null);
  const photoTargetRef = React.useRef<"exterior" | "cabin" | "extra">("extra");

  const pct1 = (amount: number, base: number) => (base ? (amount / base) * 100 : 0).toFixed(1);
  const optionsHours = Number((settings as any)?.quotes?.optionsValidityHours) || 24;
  const singleHours = Number((settings as any)?.quotes?.singleValidityHours) || 48;
  const acNames = useMemo(() => fleetData.map((a) => a.name).sort((a, b) => a.localeCompare(b)), []);
  const acByName = (name: string) => fleetData.find((a) => a.name === name);
  const opChoices = useMemo(
    () => allOperators.filter((o) => o.id !== NEW_OPERATOR_DRAFT_ID).map((o) => ({ id: o.id, name: o.tradingName || o.legalName || "" })).filter((o) => o.name),
    [allOperators]
  );

  // ---- times and dates typed the quick way: 1800 → 18:00, "18 12" → 18 Dec (next time that date comes) ----
  const fmtTime = (v: string) => {
    let d = String(v || "").replace(/[^0-9]/g, "");
    if (!d) return "";
    if (d.length <= 2) d = d.padStart(2, "0") + "00";
    if (d.length === 3) d = "0" + d;
    d = d.slice(0, 4);
    const h = Math.min(23, Number(d.slice(0, 2)));
    const m = Math.min(59, Number(d.slice(2)));
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };
  const fmtLegDate = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(`${iso}T00:00:00`);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  };
  const parseLegDate = (text: string, prevIso?: string): string | null => {
    const t = text.trim();
    if (!t) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const nums = t.match(/\d+/g) || [];
    const word = (t.toLowerCase().match(/[a-z]{3,}/g) || []).map((w) => w.slice(0, 3)).find((w) => months.includes(w));
    let day = Number(nums[0]);
    let month = word ? months.indexOf(word) + 1 : Number(nums[1]);
    let year = word ? Number(nums[1]) : Number(nums[2]);
    if (nums.length === 1 && nums[0].length === 4 && !word) {
      day = Number(nums[0].slice(0, 2));
      month = Number(nums[0].slice(2));
    }
    if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12)) return null;
    if (year && year < 100) year += 2000;
    if (!year) {
      const base = prevIso ? new Date(`${prevIso}T00:00:00`) : new Date();
      const today = new Date();
      year = (isNaN(base.getTime()) ? today : base).getFullYear();
      const candidate = new Date(year, month - 1, day);
      if (candidate.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) year += 1;
    }
    const d = new Date(year, month - 1, day);
    if (d.getMonth() !== month - 1) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };

  // ---- legs: one-way and round trips keep their own fields; anything else becomes a multi-leg trip ----
  const legsAsMulti = (): MultiLegItem[] => displayLegs.map((l: any, i) => ({ ...l, id: l.id || `leg-${i + 1}` }));
  const setLegRoute = (i: number, field: "origin" | "destination" | "flightDate" | "departureTime" | "arrivalTime", value: any) => {
    if (tripType === "multi_leg") {
      setMultiLegs((prev) => {
        const next = prev.map((l) => ({ ...l }));
        if (!next[i]) return prev;
        const prevDestIcao = next[i].destination?.icao;
        if (field === "arrivalTime") {
          const clean = String(value || "").trim();
          next[i].arrivalTime = clean;
          next[i].arrivalEdited = Boolean(clean);
        } else {
          (next[i] as any)[field] = value;
          // The next leg starts where this one ends (while empty or still following it)
          if (field === "destination" && next[i + 1] && (!next[i + 1].origin?.icao || next[i + 1].origin.icao === prevDestIcao)) {
            next[i + 1].origin = value;
          }
        }
        return next;
      });
      return;
    }
    if (i === 0) {
      if (field === "origin") setOriginAirport(value);
      if (field === "destination") setDestAirport(value);
      if (field === "flightDate") setFlightDate(value);
      if (field === "departureTime") setDepartureTime(value);
      if (field === "arrivalTime") {
        const clean = String(value || "").trim();
        setArrivalTime(clean);
        setArrivalEdited(Boolean(clean));
      }
      return;
    }
    if (field === "flightDate") return setReturnFlightDate(value);
    if (field === "departureTime") return setReturnDepartureTime(value);
    if (field === "arrivalTime") {
      const clean = String(value || "").trim();
      setReturnArrivalTime(clean);
      setReturnArrivalEdited(Boolean(clean));
      return;
    }
    // Another airport on the return leg: the trip is no longer a plain round trip
    const list = legsAsMulti();
    (list[i] as any)[field] = value;
    setMultiLegs(list);
    setTripType("multi_leg");
  };
  const switchTripType = (t: TripType) => {
    if (t === tripType) return;
    const cur = legsAsMulti();
    if (t === "multi_leg") {
      const list = cur.length >= 2 ? cur : [...cur, { ...cur[0], id: `leg-${Date.now()}`, origin: cur[0]?.destination, destination: cur[0]?.origin, flightDate: returnFlightDate || cur[0]?.flightDate, departureTime: returnDepartureTime || "" } as MultiLegItem];
      setMultiLegs(list);
      setTripType("multi_leg");
      return;
    }
    if (tripType === "multi_leg" && cur[0]) {
      setOriginAirport(cur[0].origin);
      setDestAirport(cur[0].destination);
      setFlightDate(cur[0].flightDate);
      setDepartureTime(cur[0].departureTime);
      if (t === "round_trip" && cur[1]) {
        setReturnFlightDate(cur[1].flightDate);
        setReturnDepartureTime(cur[1].departureTime);
      }
    }
    setTripType(t);
  };
  const addLeg = () => {
    const list = legsAsMulti();
    const last: any = list[list.length - 1] || {};
    list.push({
      ...last,
      id: `leg-${Date.now()}`,
      origin: last.destination,
      destination: null,
      flightDate: last.flightDate || flightDate,
      departureTime: "",
      buyingPrice: 0
    } as MultiLegItem);
    setMultiLegs(list);
    setTripType("multi_leg");
  };
  const removeLeg = (i: number) => {
    if (displayLegs.length <= 1) return;
    const list = legsAsMulti().filter((_, j) => j !== i);
    setMultiLegs(list);
    setTripType(list.length === 1 ? "multi_leg" : "multi_leg");
    // Per-leg things that pointed past the end move or go
    setFeeRows((rows) => rows.filter((r) => r.leg !== i + 1).map((r) => (r.leg > i + 1 ? { ...r, leg: r.leg - 1 } : r)));
    setLegPaxOverride((m) => {
      const out: Record<number, number> = {};
      Object.entries(m).forEach(([k, v]) => {
        const n = Number(k);
        if (n < i) out[n] = v;
        else if (n > i) out[n - 1] = v;
      });
      return out;
    });
  };
  const legArrival = (l: any) => {
    if (!l?.departureTime || !l?.origin?.icao || !l?.destination?.icao) return "";
    try {
      const t = legTiming({ origin: l.origin, destination: l.destination, departureTimeLocal: l.departureTime, flightDate: l.flightDate } as any, l.aircraft);
      return t.arr ? `${t.arr}${t.dayOffset ? ` +${t.dayOffset}` : ""}` : "";
    } catch {
      return "";
    }
  };
  const setLegPax = (i: number, n: number) => {
    const v = Math.max(1, Math.min(99, Math.round(Number(n) || 1)));
    if (i === 0) setPaxCount(v);
    else setLegPaxOverride((m) => ({ ...m, [i]: v }));
  };
  const petsOnLeg = (i: number) => (hasPets ? pets.filter((p) => !p.legs || p.legs.includes(i)).length : 0);
  const weaponsOnLeg = (i: number) => (hasWeapons ? weapons.filter((w) => !w.legs || w.legs.includes(i)).reduce((a, w) => a + (Number(w.count) || 1), 0) : 0);
  const tickLeg = (legs: number[] | undefined, i: number) => {
    const all = displayLegs.map((_, j) => j);
    const cur = legs || all;
    const next = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b);
    return next.length === all.length ? undefined : next;
  };
  const minSeats = (() => {
    const seatsA = displayLegs.map((l: any) => Number(l.seats || l.aircraft?.passengers) || 0).filter(Boolean);
    const others = optionsActive ? extraOptions.map((o) => Number(o.seats) || 0).filter(Boolean) : [];
    const all = [...seatsA, ...others];
    return all.length ? Math.min(...all) : 0;
  })();

  // ---- the override editor in the design: amount, € or %, OK; stored in € ----
  const commitOv = (id: string) => {
    if (!overrideEdit || overrideEdit.letter !== id) return;
    const [target, field, baseText] = id.split("|");
    const n = Number(String(overrideEdit.value).replace(/[^0-9.]/g, ""));
    const base = Number(baseText) || 0;
    const v = isNaN(n) || String(overrideEdit.value).trim() === "" ? null : r2(ovUnit === "%" ? (base * n) / 100 : n);
    if (target.startsWith("line:")) setLineOverride(target.slice(5), field as OvField, v);
    else setCharterOverride(target, field as OvField, v);
    if (v !== null) toast(`Override ${curSym} ${v.toLocaleString("en-GB", { minimumFractionDigits: 2 })} set · logged with your name and time when the quote is saved.`);
    setOverrideEdit(null);
    setOvUnit("€");
  };
  const ovCell = (target: string, field: OvField, amount: number, base: number, overridden: boolean, inline = false) => {
    const id = `${target}|${field}|${base}`;
    if (overrideEdit?.letter === id)
      return (
        <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
          <input
            className="in"
            autoFocus
            style={{ width: 84, textAlign: "right", padding: "5px 8px" }}
            value={overrideEdit.value}
            onChange={(e) => setOverrideEdit({ letter: id, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitOv(id);
              if (e.key === "Escape") setOverrideEdit(null);
            }}
          />
          <select className="in" style={{ width: 56, padding: "5px 4px" }} value={ovUnit} onChange={(e) => setOvUnit(e.target.value as "€" | "%")}>
            <option value="€">{curSym}</option>
            <option value="%">%</option>
          </select>
          <button type="button" className="btn sm" onClick={() => commitOv(id)}>
            OK
          </button>
        </span>
      );
    const actions = canOverride ? (
      overridden ? (
        <span className="link" onClick={() => (target.startsWith("line:") ? setLineOverride(target.slice(5), field, null) : setCharterOverride(target, field, null))}>
          reset
        </span>
      ) : (
        <span
          className="link"
          onClick={() => {
            setOvUnit("€");
            setOverrideEdit({ letter: id, value: amount.toFixed(2) });
          }}
        >
          override
        </span>
      )
    ) : null;
    if (inline)
      return (
        <span>
          <b>{money(amount)}</b>
          {overridden && (
            <span className="pill warn" style={{ marginLeft: 6 }}>
              override
            </span>
          )}
          <div className="mu">
            {pct1(amount, base)} %{actions ? <> · {actions}</> : null}
          </div>
        </span>
      );
    return (
      <>
        <span style={{ whiteSpace: "nowrap" }}>
          <b>{money(amount)}</b>
          {overridden && (
            <span className="pill warn" style={{ marginLeft: 6 }}>
              override
            </span>
          )}
        </span>
        <div className="mu" style={{ whiteSpace: "nowrap" }}>
          {pct1(amount, base)} %{actions ? <> · {actions}</> : null}
        </div>
      </>
    );
  };

  // ---- options: A is the quote's own aircraft; B–D are option records ----
  const optLetters: string[] = ["A", ...extraOptions.map((o) => o.letter)];
  const curOpt = optLetters.includes(activeOptionLetter) ? activeOptionLetter : "A";
  const optB = (letter: string) => extraOptions.find((o) => o.letter === letter) || null;
  const priceOf = (letter: string) => {
    if (letter === "A") return { e: engine, taxes: taxTotal, total: grandTotal, same: sameAircraftOnAllLegs || displayLegs.length < 2 };
    const o: any = pricedExtraOptions.find((x) => x.letter === letter);
    return { e: (o?.engineResult || engine) as typeof engine, taxes: Number(o?.taxes) || 0, total: Number(o?.clientTotal) || 0, same: o ? o.sameAircraft !== false : true };
  };
  const patchOpt = (letter: string, patch: Partial<QuoteOption>) => setExtraOptions((list) => list.map((o) => (o.letter === letter ? { ...o, ...patch } : o)));
  const patchOptLeg = (letter: string, i: number, patch: Partial<QuoteOption["legs"][number]>) =>
    setExtraOptions((list) =>
      list.map((o) => {
        if (o.letter !== letter) return o;
        const legs = displayLegs.map((_, j) => o.legs?.[j] || { legNo: j + 1, operatorName: "", aircraftName: "", buying: 0 });
        legs[i] = { ...legs[i], ...patch };
        return { ...o, legs };
      })
    );
  const addOption = () => {
    const used = optLetters;
    const next = OPTION_LETTERS.find((l) => !used.includes(l));
    if (!next) return;
    if (!optionsOn) toggleOptions(true);
    setExtraOptions((list) => [...list, blankOption(next, displayLegs.length)]);
    setActiveOptionLetter(next);
  };
  const removeOption = (letter: string) => {
    const left = extraOptions.filter((o) => o.letter !== letter).map((o, i) => ({ ...o, letter: OPTION_LETTERS[i + 1] }));
    setExtraOptions(left);
    setActiveOptionLetter("A");
    if (!left.length) toggleOptions(false);
  };
  const setABuyingTotal = (v: number) => {
    const n = displayLegs.length || 1;
    const each = r2(v / n);
    displayLegs.forEach((_, i) => updateLegField(i, "buyingPrice", i === n - 1 ? r2(v - each * (n - 1)) : each));
    setOperatorFlightCost(v);
  };
  const setAOperator = (id: string, leg?: number) => {
    if (leg === undefined) {
      setSelectedOperatorId(id);
      displayLegs.forEach((_, i) => updateLegField(i, "operatorId", id));
    } else updateLegField(leg, "operatorId", id);
  };
  const setAAircraft = (name: string, leg?: number) => {
    const ac = acByName(name);
    if (!ac) return;
    // A different aircraft brings its own photos; custom photos of the old one are dropped
    const clearPhotos = (i: number) => {
      updateLegField(i, "exteriorPhoto", undefined);
      updateLegField(i, "cabinPhoto", undefined);
      updateLegField(i, "extraPhotos", undefined);
    };
    if (leg === undefined) {
      if (ac.name !== selectedAircraft?.name) {
        setCustomExteriorPhoto("");
        setCustomCabinPhoto("");
        setUploadedPhotos([]);
        displayLegs.forEach((_, i) => clearPhotos(i));
      }
      setSelectedAircraft(ac);
      displayLegs.forEach((_, i) => updateLegField(i, "aircraft", ac));
    } else {
      if ((displayLegs[leg] as any)?.aircraft?.name !== ac.name) clearPhotos(leg);
      updateLegField(leg, "aircraft", ac);
    }
  };
  const setADetail = (field: string, value: any, leg?: number) => {
    if (leg === undefined) displayLegs.forEach((_, i) => updateLegField(i, field, value));
    else updateLegField(leg, field, value);
  };
  const toggleSameA = () => {
    const on = !sameAircraftOnAllLegs;
    setSameAircraftOnAllLegs(on);
    if (on) {
      const l0: any = displayLegs[0] || {};
      const total = effectiveOperatorFlightCost;
      if (l0.operatorId) setAOperator(l0.operatorId);
      if (l0.aircraft?.name) setAAircraft(l0.aircraft.name);
      // One aircraft again: every leg follows the quote-wide photos, which start from leg 1's
      displayLegs.forEach((_, i) => {
        updateLegField(i, "exteriorPhoto", undefined);
        updateLegField(i, "cabinPhoto", undefined);
        updateLegField(i, "extraPhotos", undefined);
      });
      if (l0.exteriorPhoto) setCustomExteriorPhoto(l0.exteriorPhoto);
      if (l0.cabinPhoto) setCustomCabinPhoto(l0.cabinPhoto);
      if (Array.isArray(l0.extraPhotos) && l0.extraPhotos.length)
        setUploadedPhotos(l0.extraPhotos.map((url: string, k: number) => ({ id: uid("photo"), url, name: `Photo ${k + 1}`, isOperator: true, timestamp: Date.now() })));
      setABuyingTotal(total);
    } else {
      // Each leg starts with the photos chosen so far, then keeps its own
      const ext = customExteriorPhoto;
      const cab = customCabinPhoto;
      const extras = uploadedPhotos.map((p) => p.url);
      displayLegs.forEach((_, i) => {
        if (ext) updateLegField(i, "exteriorPhoto", ext);
        if (cab) updateLegField(i, "cabinPhoto", cab);
        if (extras.length) updateLegField(i, "extraPhotos", extras);
      });
    }
  };
  const toggleSameB = (o: QuoteOption) => {
    if (o.sameAircraft === false) {
      const total = r2((o.legs || []).reduce((a, l) => a + (Number(l.buying) || 0), 0));
      const l0 = o.legs?.[0];
      patchOpt(o.letter, { sameAircraft: true, buyingTotal: total || o.buyingTotal, operatorId: l0?.operatorId || o.operatorId, operatorName: l0?.operatorName || o.operatorName, aircraftName: l0?.aircraftName || o.aircraftName, image: l0?.image ?? o.image, cabinImage: l0?.cabinImage ?? o.cabinImage, extraPhotos: l0?.extraPhotos ?? o.extraPhotos });
    } else {
      const n = displayLegs.length || 1;
      const each = r2((Number(o.buyingTotal) || 0) / n);
      patchOpt(o.letter, {
        sameAircraft: false,
        legs: displayLegs.map((_, j) => ({
          legNo: j + 1,
          operatorId: o.operatorId,
          operatorName: o.operatorName,
          aircraftName: o.aircraftName,
          seats: o.seats,
          year: o.year,
          // Each leg starts with the option's photos, then keeps its own
          image: o.image,
          cabinImage: o.cabinImage,
          extraPhotos: o.extraPhotos ? [...o.extraPhotos] : undefined,
          buying: j === n - 1 ? r2((Number(o.buyingTotal) || 0) - each * (n - 1)) : each
        }))
      });
    }
  };

  // ---- aircraft photos: exterior and cabin are the standard two; extra photos print only when added ----
  const readPhoto = (file: File, done: (url: string) => void) => {
    if (!file.type.startsWith("image/")) {
      toast("Choose an image file.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const url = String(e.target?.result || "");
      if (url) done(url);
    };
    reader.readAsDataURL(file);
  };
  /**
   * The photos of one aircraft: option A–D, one leg (different aircraft per leg) or every leg (same aircraft).
   * Reading and changing photos always goes through this, so a change on one leg never touches another.
   */
  type PhotoScope = { opt: string; leg: number | null };
  interface PhotoView {
    title: string;
    aircraft: any;
    ext: string;
    cab: string;
    extCustom: boolean;
    cabCustom: boolean;
    extras: { id: string; url: string }[];
    setExt: (url: string) => void;
    setCab: (url: string) => void;
    resetExt: () => void;
    resetCab: () => void;
    addExtras: (urls: string[]) => void;
    removeExtra: (id: string) => void;
  }
  const photoView = (scope: PhotoScope): PhotoView => {
    const n = displayLegs.length;
    const legName = (i: number) => {
      const l: any = displayLegs[i];
      return `Leg ${i + 1} · ${l?.origin?.icao || "?"} → ${l?.destination?.icao || "?"}`;
    };
    const o = scope.opt === "A" ? null : optB(scope.opt);
    if (o) {
      const letter = o.letter;
      const perLeg = o.sameAircraft === false && scope.leg !== null && scope.leg < n;
      if (perLeg) {
        const i = scope.leg as number;
        const ol: any = o.legs?.[i] || {};
        const ac: any = acByName(ol.aircraftName);
        const patchLeg = (fn: (leg: any) => any) =>
          setExtraOptions((list) =>
            list.map((x) => {
              if (x.letter !== letter) return x;
              const legs = displayLegs.map((_, j) => x.legs?.[j] || { legNo: j + 1, operatorName: "", aircraftName: "", buying: 0 });
              legs[i] = { ...legs[i], ...fn(legs[i]) };
              return { ...x, legs };
            })
          );
        const extras: string[] = Array.isArray(ol.extraPhotos) ? ol.extraPhotos : [];
        return {
          title: `Option ${letter} · ${legName(i)}`,
          aircraft: ac || { name: ol.aircraftName },
          ext: ol.image || ac?.imageExterior || "",
          cab: ol.cabinImage || ac?.imageInterior || "",
          extCustom: Boolean(ol.image && ol.image !== ac?.imageExterior),
          cabCustom: Boolean(ol.cabinImage && ol.cabinImage !== ac?.imageInterior),
          extras: extras.map((url, k) => ({ id: `${letter}-${i}-${k}`, url })),
          setExt: (url) => patchLeg(() => ({ image: url })),
          setCab: (url) => patchLeg(() => ({ cabinImage: url })),
          resetExt: () => patchLeg(() => ({ image: ac?.imageExterior || "" })),
          resetCab: () => patchLeg(() => ({ cabinImage: ac?.imageInterior || "" })),
          addExtras: (urls) => patchLeg((leg) => ({ extraPhotos: [...(Array.isArray(leg.extraPhotos) ? leg.extraPhotos : []), ...urls] })),
          removeExtra: (id) => {
            const k = Number(id.split("-").pop());
            patchLeg((leg) => ({ extraPhotos: (Array.isArray(leg.extraPhotos) ? leg.extraPhotos : []).filter((_: string, j: number) => j !== k) }));
          }
        };
      }
      const ac: any = acByName(o.aircraftName);
      const patch = (fn: (opt: QuoteOption) => Partial<QuoteOption>) => setExtraOptions((list) => list.map((x) => (x.letter === letter ? { ...x, ...fn(x) } : x)));
      const extras: string[] = Array.isArray(o.extraPhotos) ? o.extraPhotos : [];
      return {
        title: `Option ${letter}${n > 1 ? ` · all ${n} legs` : ""}`,
        aircraft: ac || { name: o.aircraftName },
        ext: o.image || ac?.imageExterior || "",
        cab: o.cabinImage || ac?.imageInterior || "",
        extCustom: Boolean(o.image && o.image !== ac?.imageExterior),
        cabCustom: Boolean(o.cabinImage && o.cabinImage !== ac?.imageInterior),
        extras: extras.map((url, k) => ({ id: `${letter}-x-${k}`, url })),
        setExt: (url) => patch(() => ({ image: url })),
        setCab: (url) => patch(() => ({ cabinImage: url })),
        resetExt: () => patch(() => ({ image: ac?.imageExterior || "" })),
        resetCab: () => patch(() => ({ cabinImage: ac?.imageInterior || "" })),
        addExtras: (urls) => patch((x) => ({ extraPhotos: [...(Array.isArray(x.extraPhotos) ? x.extraPhotos : []), ...urls] })),
        removeExtra: (id) => {
          const k = Number(id.split("-").pop());
          patch((x) => ({ extraPhotos: (Array.isArray(x.extraPhotos) ? x.extraPhotos : []).filter((_, j) => j !== k) }));
        }
      };
    }
    // Option A
    const sameA = sameAircraftOnAllLegs || n < 2;
    if (!sameA && scope.leg !== null && scope.leg < n) {
      const i = scope.leg;
      const l: any = displayLegs[i] || {};
      const ac: any = l.aircraft || {};
      const extras: string[] = Array.isArray(l.extraPhotos) ? l.extraPhotos : [];
      return {
        title: `Option A · ${legName(i)}`,
        aircraft: ac,
        ext: l.exteriorPhoto || ac.imageExterior || "",
        cab: l.cabinPhoto || ac.imageInterior || "",
        extCustom: Boolean(l.exteriorPhoto && l.exteriorPhoto !== ac.imageExterior),
        cabCustom: Boolean(l.cabinPhoto && l.cabinPhoto !== ac.imageInterior),
        extras: extras.map((url, k) => ({ id: `A-${i}-${k}`, url })),
        setExt: (url) => updateLegField(i, "exteriorPhoto", url),
        setCab: (url) => updateLegField(i, "cabinPhoto", url),
        resetExt: () => updateLegField(i, "exteriorPhoto", undefined),
        resetCab: () => updateLegField(i, "cabinPhoto", undefined),
        addExtras: (urls) => updateLegField(i, "extraPhotos", (prev: any) => [...(Array.isArray(prev) ? prev : []), ...urls]),
        removeExtra: (id) => {
          const k = Number(id.split("-").pop());
          updateLegField(i, "extraPhotos", (prev: any) => (Array.isArray(prev) ? prev : []).filter((_: string, j: number) => j !== k));
        }
      };
    }
    const ac: any = (displayLegs[0] as any)?.aircraft || selectedAircraft || {};
    // Same aircraft on every leg: the quote-wide photos, copied to each leg so the documents agree
    const everyLeg = (field: string, value: any) => displayLegs.forEach((_, i) => updateLegField(i, field, value));
    return {
      title: n > 1 ? `Option A · all ${n} legs` : "Option A",
      aircraft: ac,
      ext: customExteriorPhoto || ac.imageExterior || "",
      cab: customCabinPhoto || ac.imageInterior || "",
      extCustom: Boolean(customExteriorPhoto && customExteriorPhoto !== ac.imageExterior),
      cabCustom: Boolean(customCabinPhoto && customCabinPhoto !== ac.imageInterior),
      extras: uploadedPhotos.map((p) => ({ id: p.id, url: p.url })),
      setExt: (url) => {
        setCustomExteriorPhoto(url);
        everyLeg("exteriorPhoto", url);
      },
      setCab: (url) => {
        setCustomCabinPhoto(url);
        everyLeg("cabinPhoto", url);
      },
      resetExt: () => {
        setCustomExteriorPhoto("");
        everyLeg("exteriorPhoto", undefined);
      },
      resetCab: () => {
        setCustomCabinPhoto("");
        everyLeg("cabinPhoto", undefined);
      },
      addExtras: (urls) => setUploadedPhotos((prev) => [...prev, ...urls.map((url) => ({ id: uid("photo"), url, name: "Photo", isOperator: true, timestamp: Date.now() }))]),
      removeExtra: (id) => setUploadedPhotos((prev) => prev.filter((x) => x.id !== id))
    };
  };
  const photoScopeRef = React.useRef<PhotoScope>({ opt: "A", leg: null });
  const openPhotos = (opt: string, leg: number | null) => {
    setPhotoScope({ opt, leg });
    setIsPhotoPickerOpen(true);
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  };
  /** Files dropped, pasted or chosen: an empty exterior or cabin is filled first, the rest become extra photos */
  const addPhotoFiles = (files: FileList | File[], scope: PhotoScope, target: "exterior" | "cabin" | "extra" = "extra") => {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (!list.length) {
      toast("Choose an image file.", "error");
      return;
    }
    const v = photoView(scope);
    let needExt = target === "exterior" || (target === "extra" && !v.ext);
    let needCab = target === "cabin" || (target === "extra" && !v.cab);
    list.forEach((f) =>
      readPhoto(f, (url) => {
        if (needExt) {
          needExt = false;
          v.setExt(url);
        } else if (needCab) {
          needCab = false;
          v.setCab(url);
        } else v.addExtras([url]);
      })
    );
  };
  const onPhotoPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length) addPhotoFiles(files, photoScopeRef.current, photoTargetRef.current);
    e.target.value = "";
  };
  const pickPhoto = (target: "exterior" | "cabin" | "extra", scope: PhotoScope = { opt: "A", leg: null }) => {
    photoTargetRef.current = target;
    photoScopeRef.current = scope;
    extraPhotoRef.current?.click();
  };
  /** Exterior, cabin and extra photos of one aircraft (one leg, or all legs), with "Aircraft details and photos →" */
  const photoStrip = (scope: PhotoScope) => {
    const v = photoView(scope);
    return (
      <div style={{ marginTop: 12 }}>
        <label className="f">
          Photos printed on the quote, agreement and flight brief{v.aircraft?.name ? ` · ${v.aircraft.name}` : ""} ·{" "}
          <span className="link" onClick={() => openPhotos(scope.opt, scope.leg)}>
            manage photos →
          </span>
        </label>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 6 }}>
          {photoTile(v.ext, "Exterior", () => pickPhoto("exterior", scope))}
          {photoTile(v.cab, "Cabin", () => pickPhoto("cabin", scope))}
          {v.extras.map((p, i) => photoTile(p.url, `Extra ${i + 1}`, () => openPhotos(scope.opt, scope.leg), () => v.removeExtra(p.id)))}
          <div
            role="button"
            tabIndex={0}
            className="link"
            onClick={() => pickPhoto("extra", scope)}
            onKeyDown={(e) => e.key === "Enter" && pickPhoto("extra", scope)}
            style={{ width: 120, height: 76, borderRadius: 6, border: "1px dashed #c8cdd3", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
          >
            + Add photo
          </div>
        </div>
      </div>
    );
  };
  const photoTile = (src: string, label: string, onPick: () => void, onRemove?: () => void) => (
    <div style={{ width: 120 }} key={label}>
      <div
        role="button"
        tabIndex={0}
        onClick={onPick}
        onKeyDown={(e) => e.key === "Enter" && onPick()}
        title={src ? "Replace this photo" : "Choose a photo"}
        style={{
          height: 76,
          borderRadius: 6,
          background: src ? `#dfe4ea url("${src}") center/cover no-repeat` : "#fff",
          border: `1px ${src ? "solid" : "dashed"} #c8cdd3`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 12,
          color: "#7a838d",
          cursor: "pointer"
        }}
      >
        {src ? "" : "empty"}
      </div>
      <div className="mu" style={{ display: "flex", justifyContent: "space-between", marginTop: 3 }}>
        <span>{label}</span>
        {onRemove && (
          <span className="link" onClick={onRemove}>
            remove
          </span>
        )}
      </div>
    </div>
  );

  // ---- services: one row per priced service; the selling price writes back to where the service lives ----
  const legKeyOf = (key: string) => (key.match(/leg-(\d+)/) || [])[1];
  const svcMeta = (key: string): { what: string; det: string; editable: boolean } => {
    const n = Number(legKeyOf(key) || 1);
    const leg: any = displayLegs[n - 1] || {};
    const city = (a: any) => a?.city || a?.name || a?.icao || "";
    if (key.startsWith("ground-arr-")) {
      const g = groundTransfers[`leg-${n}`];
      return {
        what: `Ground transfer · drop-off on arrival ${city(leg.destination)}`,
        det: [g?.arrivalVehicle, g?.passengers ? `${g.passengers} pax` : "", g?.arrivalDropoff ? `to ${g.arrivalDropoff}` : "drop-off location not given"].filter(Boolean).join(" · "),
        editable: true
      };
    }
    if (key.startsWith("ground-dep-")) {
      const g = groundTransfers[`leg-${n}`];
      return {
        what: `Ground transfer · pick-up for departure ${city(leg.origin)}`,
        det: [g?.departureVehicle, g?.passengers ? `${g.passengers} pax` : "", g?.departurePickup ? `from ${g.departurePickup}` : "pick-up location not given"].filter(Boolean).join(" · "),
        editable: true
      };
    }
    if (key.startsWith("heli-leg-")) {
      const h = heliTransfers[`leg-${n}`];
      return {
        what: `Helicopter transfer · ${[h?.depArrLocation || city(leg.destination), h?.destination].filter(Boolean).join(" → ")}`,
        det: [h?.passengers ? `${h.passengers} pax` : "", h?.luggageDetails].filter(Boolean).join(" · "),
        editable: true
      };
    }
    if (key === "limo") return { what: "VIP limousine", det: "", editable: false };
    if (key === "heli") return { what: "Helicopter transfer", det: "", editable: false };
    if (key === "catering") return { what: "Catering", det: "", editable: false };
    if (key === "deicing") return { what: "De-icing protection", det: "", editable: false };
    if (key === "carbon") return { what: "Carbon offset", det: "", editable: false };
    if (key.startsWith("custom-")) {
      const cs = customServices.find((x) => `custom-${x.id}` === key);
      return { what: cs?.name || "Service", det: cs?.details || "", editable: true };
    }
    return { what: key, det: "", editable: false };
  };
  const setSvcSelling = (key: string, v: number) => {
    const k = `leg-${legKeyOf(key)}`;
    if (key.startsWith("ground-arr-")) setGroundTransfers((m) => ({ ...m, [k]: { ...m[k], arrivalPrice: v } }));
    else if (key.startsWith("ground-dep-")) setGroundTransfers((m) => ({ ...m, [k]: { ...m[k], departurePrice: v } }));
    else if (key.startsWith("heli-leg-")) setHeliTransfers((m) => ({ ...m, [k]: { ...m[k], clientPrice: v } }));
    else if (key === "limo") setLimousinePrice(v);
    else if (key === "heli") setHelicopterPrice(v);
    else if (key === "catering") setCateringPrice(v);
    else if (key === "deicing") setDeicingPrice(v);
    else if (key === "carbon") setCarbonOffsetPrice(v);
    else if (key.startsWith("custom-")) setCustomServices((list) => list.map((x) => (`custom-${x.id}` === key ? { ...x, price: v } : x)));
  };
  const removeSvc = (key: string) => {
    const k = `leg-${legKeyOf(key)}`;
    if (key.startsWith("ground-")) {
      const g: any = { ...(groundTransfers[k] || {}) };
      if (key.startsWith("ground-arr-")) g.arrivalRequired = false;
      else g.departureRequired = false;
      const nextT = { ...groundTransfers, [k]: g };
      const nextE = { ...groundLegsEnabled, [k]: Boolean(g.arrivalRequired || g.departureRequired) };
      setGroundTransfers(nextT);
      setGroundLegsEnabled(nextE);
      if (!Object.values(nextE).some(Boolean)) {
        setHasGroundTransport(false);
        setServiceOptions((o: any) => ({ ...o, limousine: false }));
      }
    } else if (key.startsWith("heli-leg-")) {
      const nextE = { ...heliLegsEnabled, [k]: false };
      setHeliLegsEnabled(nextE);
      if (!Object.values(nextE).some(Boolean)) {
        setHasHeliTransfer(false);
        setServiceOptions((o: any) => ({ ...o, helicopter: false }));
      }
    } else if (key === "limo") setServiceOptions((o: any) => ({ ...o, limousine: false }));
    else if (key === "heli") setServiceOptions((o: any) => ({ ...o, helicopter: false }));
    else if (key === "catering") setServiceOptions((o: any) => ({ ...o, catering: false }));
    else if (key === "deicing") setServiceOptions((o: any) => ({ ...o, deicing: false }));
    else if (key === "carbon") setServiceOptions((o: any) => ({ ...o, carbonOffset: false }));
    else if (key.startsWith("custom-")) setCustomServices((list) => list.filter((x) => `custom-${x.id}` !== key));
    setServiceBuying((m) => {
      const out = { ...m };
      delete out[key];
      return out;
    });
    setLineOverrides((m) => {
      const out = { ...m };
      delete out[key];
      return out;
    });
    if (openSvc === key) setOpenSvc(null);
  };
  const addSvc = (kind: string, legNo: number) => {
    const k = `leg-${legNo}`;
    const leg: any = displayLegs[legNo - 1] || {};
    const paxHere = legPaxOf(legNo - 1);
    if (kind === "ground-arr" || kind === "ground-dep") {
      const g: any = groundTransfers[k] || {
        arrivalRequired: false,
        arrivalDropoff: "",
        arrivalVehicle: "Sedan",
        arrivalPrice: 0,
        departureRequired: false,
        departurePickup: "",
        departureVehicle: "Sedan",
        departurePrice: 0,
        passengers: paxHere,
        specialRequests: ""
      };
      setGroundTransfers((m) => ({ ...m, [k]: { ...g, ...(kind === "ground-arr" ? { arrivalRequired: true } : { departureRequired: true }) } }));
      setGroundLegsEnabled((m) => ({ ...m, [k]: true }));
      setHasGroundTransport(true);
      setServiceOptions((o: any) => ({ ...o, limousine: true }));
      setOpenSvc(`${kind}-${k}`);
    } else if (kind === "heli") {
      setHeliTransfers((m) => ({
        ...m,
        [k]: m[k] || {
          transferType: "arrival",
          passengers: paxHere,
          prefType: "",
          depArrLocation: leg.destination?.city || leg.destination?.name || "",
          destination: "",
          clientPrice: 0,
          luggageDetails: "",
          specialRequests: ""
        }
      }));
      setHeliLegsEnabled((m) => ({ ...m, [k]: true }));
      setHasHeliTransfer(true);
      setServiceOptions((o: any) => ({ ...o, helicopter: true }));
      setOpenSvc(`heli-${k}`);
    } else if (kind === "catering" || kind === "deicing" || kind === "carbonOffset") {
      setServiceOptions((o: any) => ({ ...o, [kind]: true }));
    } else {
      const id = uid("svc");
      setCustomServices((list) => [...list, { id, name: "", details: "", price: 0, leg: legNo }]);
      setOpenSvc(`custom-${id}`);
    }
    setAddSvcOpen(false);
  };
  // Move a ground transfer to the other side (drop-off on arrival ⇄ pick-up for departure) and/or to another
  // leg. Location, vehicle, prices, buying price and margin overrides travel with it.
  const moveGround = (key: string, toSide: "arr" | "dep", toLeg: number) => {
    const fromSide: "arr" | "dep" = key.startsWith("ground-arr-") ? "arr" : "dep";
    const fromLeg = Number(legKeyOf(key) || 1);
    if (fromSide === toSide && fromLeg === toLeg) return;
    const fk = `leg-${fromLeg}`;
    const tk = `leg-${toLeg}`;
    const src: any = groundTransfers[fk] || {};
    const sameLeg = fk === tk;
    const dstBase: any = sameLeg
      ? { ...src }
      : groundTransfers[tk] || {
          arrivalRequired: false,
          arrivalDropoff: "",
          arrivalVehicle: "Sedan",
          arrivalPrice: 0,
          departureRequired: false,
          departurePickup: "",
          departureVehicle: "Sedan",
          departurePrice: 0,
          passengers: Number(src.passengers) || legPaxOf(toLeg - 1),
          specialRequests: ""
        };
    if (toSide === "arr" ? dstBase.arrivalRequired : dstBase.departureRequired) {
      toast(`Leg ${toLeg} already has a ${toSide === "arr" ? "drop-off on arrival" : "pick-up for departure"}. Change or remove that one first.`, "error");
      return;
    }
    const loc = fromSide === "arr" ? src.arrivalDropoff : src.departurePickup;
    const veh = fromSide === "arr" ? src.arrivalVehicle : src.departureVehicle;
    const price = fromSide === "arr" ? src.arrivalPrice : src.departurePrice;
    const cleared: any = sameLeg ? dstBase : { ...src };
    if (fromSide === "arr") Object.assign(cleared, { arrivalRequired: false, arrivalDropoff: "", arrivalPrice: 0 });
    else Object.assign(cleared, { departureRequired: false, departurePickup: "", departurePrice: 0 });
    const target: any = sameLeg ? cleared : { ...dstBase };
    if (toSide === "arr") Object.assign(target, { arrivalRequired: true, arrivalDropoff: loc || "", arrivalVehicle: veh || "Sedan", arrivalPrice: Number(price) || 0 });
    else Object.assign(target, { departureRequired: true, departurePickup: loc || "", departureVehicle: veh || "Sedan", departurePrice: Number(price) || 0 });
    const nextT = sameLeg ? { ...groundTransfers, [tk]: target } : { ...groundTransfers, [fk]: cleared, [tk]: target };
    const nextE = {
      ...groundLegsEnabled,
      [fk]: Boolean(nextT[fk]?.arrivalRequired || nextT[fk]?.departureRequired),
      [tk]: true
    };
    setGroundTransfers(nextT);
    setGroundLegsEnabled(nextE);
    const newKey = `ground-${toSide}-${tk}`;
    setServiceBuying((m) => {
      if (m[key] === undefined) return m;
      const { [key]: v, ...rest } = m;
      return { ...rest, [newKey]: v };
    });
    setLineOverrides((m) => {
      if (!m[key]) return m;
      const { [key]: v, ...rest } = m;
      return { ...rest, [newKey]: v };
    });
    setOpenSvc(newKey);
  };

  const svcEditor = (key: string) => {
    const k = `leg-${legKeyOf(key)}`;
    const g: any = groundTransfers[k] || {};
    const h: any = heliTransfers[k] || {};
    const vehicles = ["Sedan", "SUV", "Van", "Luxury"];
    if (key.startsWith("ground-arr-") || key.startsWith("ground-dep-")) {
      const arr = key.startsWith("ground-arr-");
      const legNo = Number(legKeyOf(key) || 1);
      const legHere: any = displayLegs[legNo - 1] || {};
      return (
        <div className="grid3">
          <div>
            <label className="f">Transfer</label>
            <select className="in" value={arr ? "arr" : "dep"} onChange={(e) => moveGround(key, e.target.value as "arr" | "dep", legNo)}>
              <option value="arr">Drop-off on arrival · {legHere.destination?.icao || "?"}</option>
              <option value="dep">Pick-up for departure · {legHere.origin?.icao || "?"}</option>
            </select>
          </div>
          <div>
            <label className="f">Leg</label>
            <select className="in" value={legNo} onChange={(e) => moveGround(key, arr ? "arr" : "dep", Number(e.target.value) || 1)}>
              {displayLegs.map((l: any, j) => (
                <option key={j} value={j + 1}>
                  Leg {j + 1} · {l.origin?.icao || "?"} → {l.destination?.icao || "?"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="f">{arr ? "Drop-off location" : "Pick-up location"}</label>
            <input
              className="in"
              value={arr ? g.arrivalDropoff || "" : g.departurePickup || ""}
              placeholder={arr ? "Hotel or address" : "Hotel or address"}
              onChange={(e) => setGroundTransfers((m) => ({ ...m, [k]: { ...m[k], [arr ? "arrivalDropoff" : "departurePickup"]: e.target.value } }))}
            />
          </div>
          <div>
            <label className="f">Vehicle</label>
            <select
              className="in"
              value={arr ? g.arrivalVehicle || "Sedan" : g.departureVehicle || "Sedan"}
              onChange={(e) => setGroundTransfers((m) => ({ ...m, [k]: { ...m[k], [arr ? "arrivalVehicle" : "departureVehicle"]: e.target.value as any } }))}
            >
              {vehicles.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="f">Passengers</label>
            <input
              className="in"
              type="number"
              min={1}
              value={g.passengers || ""}
              onChange={(e) => setGroundTransfers((m) => ({ ...m, [k]: { ...m[k], passengers: Math.max(1, parseInt(e.target.value) || 1) } }))}
            />
          </div>
        </div>
      );
    }
    if (key.startsWith("heli-leg-"))
      return (
        <div className="grid4">
          <div>
            <label className="f">From</label>
            <input className="in" value={h.depArrLocation || ""} onChange={(e) => setHeliTransfers((m) => ({ ...m, [k]: { ...m[k], depArrLocation: e.target.value } }))} />
          </div>
          <div>
            <label className="f">To</label>
            <input className="in" value={h.destination || ""} placeholder="Heliport or place" onChange={(e) => setHeliTransfers((m) => ({ ...m, [k]: { ...m[k], destination: e.target.value } }))} />
          </div>
          <div>
            <label className="f">Passengers</label>
            <input
              className="in"
              type="number"
              min={1}
              value={h.passengers || ""}
              onChange={(e) => setHeliTransfers((m) => ({ ...m, [k]: { ...m[k], passengers: Math.max(1, parseInt(e.target.value) || 1) } }))}
            />
          </div>
          <div>
            <label className="f">Luggage</label>
            <input className="in" value={h.luggageDetails || ""} placeholder="e.g. luggage by road" onChange={(e) => setHeliTransfers((m) => ({ ...m, [k]: { ...m[k], luggageDetails: e.target.value } }))} />
          </div>
        </div>
      );
    if (key.startsWith("custom-")) {
      const cs = customServices.find((x) => `custom-${x.id}` === key);
      if (!cs) return null;
      const upd = (patch: any) => setCustomServices((list) => list.map((x) => (x.id === cs.id ? { ...x, ...patch } : x)));
      return (
        <div className="grid3">
          <div>
            <label className="f">Service</label>
            <input className="in" autoFocus={!cs.name} value={cs.name} placeholder="e.g. Catering · VIP menu" onChange={(e) => upd({ name: e.target.value })} />
          </div>
          <div>
            <label className="f">Details</label>
            <input className="in" value={cs.details} placeholder="e.g. 4 pax" onChange={(e) => upd({ details: e.target.value })} />
          </div>
          <div>
            <label className="f">Leg</label>
            <select className="in" data-search value={Number(cs.leg) || 1} onChange={(e) => upd({ leg: Number(e.target.value) })}>
              {displayLegs.map((l: any, j) => (
                <option key={j} value={j + 1}>
                  Leg {j + 1} · {l.origin?.icao || "?"} → {l.destination?.icao || "?"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="f">Where (sets the tax)</label>
            <select className="in" value={whereOf(cs)} onChange={(e) => upd({ where: e.target.value })}>
              <option value="onboard">On board · follows the leg</option>
              <option value="departure">At departure · {(displayLegs[(Number(cs.leg) || 1) - 1] as any)?.origin?.icao || "?"}</option>
              <option value="arrival">At arrival · {(displayLegs[(Number(cs.leg) || 1) - 1] as any)?.destination?.icao || "?"}</option>
            </select>
          </div>
        </div>
      );
    }
    return null;
  };

  // ---- step 1 · client ----
  const fromCurator = Boolean(sourceRequest || (sourceTrip as any)?.agentEmail || searchParams.get("curator"));
  const needsAssistant = sendDocsTo !== "owner" || signsAgreement === "assistant";
  const renderP1 = () => (
    <div className="card">
      <h2>1 · Client</h2>
      <div className="qbp-g2">
        <div>
          <label className="f">Account (who pays)</label>
          <select
            className="in"
            data-search
            value={activeAccount && accounts.some((a) => a.accountNumber === selectedAccountId || a.id === selectedAccountId) ? activeAccount.accountNumber || activeAccount.id : ""}
            onChange={(e) => {
              const acc = accounts.find((a) => (a.accountNumber || a.id) === e.target.value);
              if (acc) handleSelectAccount(acc);
            }}
          >
            <option value="" disabled>
              {activeAccount?.name ? `${activeAccount.name} (not a saved account)` : "Choose the account"}
            </option>
            {accounts.map((a) => (
              <option key={a.accountNumber || a.id} value={a.accountNumber || a.id}>
                {a.name}
                {a.accountNumber ? ` · ${a.accountNumber}` : ""}
              </option>
            ))}
          </select>
          {!accountPicked && sourceRequest && (
            <div style={{ marginTop: 6, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="mu">
                {(sourceRequest as any)?.companyName || (sourceRequest as any)?.clientName || "This client"} is not in your accounts yet · entered by the Curator.
              </span>
              <button type="button" className="btn sm" onClick={addRequestClientToAccounts} disabled={addingAccount}>
                {addingAccount ? "Adding…" : "+ Add to accounts"}
              </button>
            </div>
          )}
        </div>
        <div>
          <label className="f">Authorised owner</label>
          {accountPeople.length ? (
            <select className="in" data-search value={selectedOwnerPerson?.id || ""} onChange={(e) => handleSelectOwnerPerson(e.target.value)}>
              {!selectedOwnerPerson && <option value="">Choose the owner</option>}
              {accountPeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName}
                </option>
              ))}
            </select>
          ) : (
            <NameFields value={leadPaxName} onChange={(full) => setLeadPaxName(full)} required={false} labelClassName="mu" labels={["First", "Middle", "Last"]} />
          )}
        </div>
        <div>
          <label className="f">Send documents to</label>
          <select
            className="in"
            value={sendDocsTo}
            onChange={(e) => {
              const v = e.target.value as "owner" | "assistant" | "both";
              setSendDocsTo(v);
              setIsHandledByPa(v !== "owner" || signsAgreement === "assistant");
            }}
          >
            <option value="owner">Owner</option>
            <option value="assistant">Assistant</option>
            <option value="both">Owner and assistant</option>
          </select>
        </div>
        <div>
          <label className="f">Signs the agreement</label>
          <select
            className="in"
            value={signsAgreement}
            onChange={(e) => {
              const v = e.target.value as "owner" | "assistant";
              setSignsAgreement(v);
              setIsHandledByPa(sendDocsTo !== "owner" || v === "assistant");
            }}
          >
            <option value="owner">Owner</option>
            <option value="assistant">Assistant</option>
          </select>
        </div>
        {needsAssistant && (
          <div>
            <label className="f">Assistant</label>
            {assistantCandidates.length ? (
              <select className="in" data-search value={paContactId || ""} onChange={(e) => handleSelectAssistant(e.target.value)}>
                <option value="">Choose the assistant</option>
                {assistantCandidates.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.role ? ` · ${a.role}` : ""}
                  </option>
                ))}
                <option value="__manual__">Someone else…</option>
              </select>
            ) : null}
            {(!assistantCandidates.length || paContactId === "__manual__") && (
              <div style={{ marginTop: assistantCandidates.length ? 8 : 0, display: "grid", gap: 8 }}>
                <NameFields value={paName} onChange={(full) => setPaName(full)} required={false} labelClassName="mu" labels={["Assistant · first name", "Middle", "Last name"]} />
                <input className="in" value={paEmail} placeholder="Assistant email" onChange={(e) => setPaEmail(e.target.value)} />
              </div>
            )}
          </div>
        )}
      </div>
      {fromCurator ? (
        <div className="mu" style={{ marginTop: 10 }}>
          {curatorName ? `Curator ${curatorName}` : "Curator"}
          {sourceRequest ? (
            <>
              {" "}
              · from <Ref value={String(sourceRequest.requestNumber || sourceRequest.id)} />
            </>
          ) : null}
        </div>
      ) : (
        <div className="qbp-g2" style={{ marginTop: 12 }}>
          <div>
            <label className="f">Curator</label>
            <select
              className="in"
              data-search
              value={pickedCurator?.email || ""}
              onChange={(e) => {
                const c = curatorChoices.find((x) => x.email === e.target.value) || null;
                setPickedCurator(c);
                setSendToCurator(Boolean(c));
                if (c) setSendToClient(false);
              }}
            >
              <option value="">None · direct client</option>
              {pickedCurator && !curatorChoices.some((c) => c.email === pickedCurator.email) && <option value={pickedCurator.email}>{pickedCurator.name}</option>}
              {curatorChoices.map((c) => (
                <option key={c.email} value={c.email}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="f">Source</label>
            <select className="in" value={quoteSource} onChange={(e) => setQuoteSource(e.target.value)}>
              {["Phone", "Email", "Website", "WhatsApp", "Referral", "Walk-in"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );

  // ---- step 2 · legs and passengers ----
  const renderP2 = () => {
    const reqNotes = sourceRequest ? String((sourceRequest as any).notes || sourceRequest.specialRequests || "").trim() : "";
    const species = ["Dog", "Cat", "Bird", "Falcon", "Other"];
    const travels = ["In cabin, in carrier", "In cabin, on leash", "In hold"];
    return (
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <h2 style={{ margin: 0 }}>2 · Legs and passengers</h2>
          <div className="seg qbp-seg">
            {(
              [
                ["one_way", "One way"],
                ["round_trip", "Round trip"],
                ["multi_leg", "Multi-leg"]
              ] as [TripType, string][]
            ).map(([t, label]) => (
              <button key={t} type="button" className={tripType === t ? "on" : ""} onClick={() => switchTripType(t)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="mu" style={{ marginTop: 6 }}>
          {sourceRequest ? (
            <>
              Filled in from <Ref value={String(sourceRequest.requestNumber || sourceRequest.id)} />. Every field stays editable.
              {reqNotes ? <div>Curator notes: {reqNotes}</div> : null}
            </>
          ) : (
            "New quote without a request: start typing; arrival fills itself from the flight time."
          )}
        </div>
        <table className="qbp-legs" style={{ marginTop: 10, tableLayout: "fixed" }}>
          <thead>
            <tr>
              <th style={{ width: 34 }}>Leg</th>
              <th>From</th>
              <th>To</th>
              <th style={{ width: 150 }}>Date</th>
              <th style={{ width: "10.5%" }}>Departs</th>
              <th style={{ width: "10.5%" }}>Arrives</th>
              <th style={{ width: "8.5%" }}>Pax</th>
              <th className="c" style={{ width: 44 }}>
                Pets
              </th>
              <th className="c" style={{ width: 66 }}>
                Weapons
              </th>
              {displayLegs.length > 1 && tripType === "multi_leg" ? <th style={{ width: 28 }} /> : null}
            </tr>
          </thead>
          <tbody>
            {displayLegs.map((l: any, i) => {
              const pax = legPaxOf(i);
              const over = minSeats > 0 && pax > minSeats;
              const pe = petsOnLeg(i);
              const we = weaponsOnLeg(i);
              return (
                <tr key={l.id || i}>
                  <td>{i + 1}</td>
                  <td>
                    <AirportInput value={l.origin} onPick={(a) => setLegRoute(i, "origin", a)} />
                  </td>
                  <td>
                    <AirportInput value={l.destination} onPick={(a) => setLegRoute(i, "destination", a)} invalid={Boolean(l.origin?.icao && l.origin?.icao === l.destination?.icao)} />
                  </td>
                  <td>
                    <input
                      className="in"
                      type="date"
                      style={{ paddingRight: 6 }}
                      title={l.flightDate ? fmtLegDate(l.flightDate) : "Flight date (dd/mm/yyyy)"}
                      min={i > 0 && displayLegs[i - 1]?.flightDate ? displayLegs[i - 1].flightDate : undefined}
                      value={l.flightDate && /^\d{4}-\d{2}-\d{2}$/.test(l.flightDate) ? l.flightDate : ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        // Only whole dates (the picker sends "" while a part is still being typed)
                        if (/^\d{4}-\d{2}-\d{2}$/.test(v) && Number(v.slice(0, 4)) >= 2000) setLegRoute(i, "flightDate", v);
                      }}
                    />
                  </td>
                  <td>
                    <input
                      className="in"
                      placeholder="hhmm"
                      defaultValue={l.departureTime || ""}
                      key={`dep-${i}-${l.departureTime || ""}`}
                      onBlur={(e) => {
                        const v = fmtTime(e.target.value);
                        e.target.value = v;
                        if (v !== (l.departureTime || "")) setLegRoute(i, "departureTime", v);
                      }}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                    />
                  </td>
                  <td>
                    {(() => {
                      const autoArr = legArrival(l);
                      const shown = l.arrivalEdited && l.arrivalTime ? l.arrivalTime : autoArr;
                      return (
                        <input
                          className="in"
                          placeholder={autoArr || "hhmm"}
                          defaultValue={shown}
                          key={`arr-${i}-${shown}`}
                          title="Arrival time (local). Clear to compute from departure and flight time."
                          onBlur={(e) => {
                            const raw = e.target.value.trim();
                            if (!raw) {
                              if (l.arrivalEdited) setLegRoute(i, "arrivalTime", "");
                              return;
                            }
                            const v = fmtTime(raw);
                            e.target.value = v;
                            if (v && v !== shown) setLegRoute(i, "arrivalTime", v);
                          }}
                          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                        />
                      );
                    })()}
                  </td>
                  <td>
                    <input
                      className="in"
                      type="number"
                      min={1}
                      value={pax}
                      style={over ? { borderColor: "#c9473e" } : undefined}
                      onChange={(e) => setLegPax(i, parseInt(e.target.value) || 1)}
                    />
                  </td>
                  <td className="c">{pe || <span className="mu">0</span>}</td>
                  <td className="c">{we || <span className="mu">0</span>}</td>
                  {displayLegs.length > 1 && tripType === "multi_leg" ? (
                    <td>
                      <span className="link" title="Remove this leg" onClick={() => removeLeg(i)}>
                        ✕
                      </span>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
        {minSeats > 0 && displayLegs.some((_, i) => legPaxOf(i) > minSeats) && (
          <div className="mu" style={{ color: "var(--red)", marginTop: 4 }}>
            A leg has more passengers than the smallest option’s seats ({minSeats}). That option cannot be sent.
          </div>
        )}
        <div className="mu" style={{ marginTop: 4 }}>
          Passengers are set per leg. Passenger fees “per pax” take the number of their leg. Pets and weapons count from the leg ticks below.
        </div>
        <div style={{ marginTop: 6 }}>
          <span className="link" onClick={addLeg}>
            + Add leg
          </span>{" "}
          <span className="mu">· times: type 1800 or 930, they become 18:00 and 09:30</span>
        </div>

        <h3 style={{ marginTop: 18 }}>Luggage</h3>
        <div className="qbp-g4" style={{ marginTop: 8 }}>
          <div>
            <label className="f">Large suitcases</label>
            <input className="in" type="number" min={0} value={luggageLarge} onChange={(e) => setLuggageLarge(Math.max(0, parseInt(e.target.value) || 0))} />
          </div>
          <div>
            <label className="f">Medium suitcases</label>
            <input className="in" type="number" min={0} value={luggageMedium} onChange={(e) => setLuggageMedium(Math.max(0, parseInt(e.target.value) || 0))} />
          </div>
          <div>
            <label className="f">Cabin bags</label>
            <input className="in" type="number" min={0} value={carryOnBags} onChange={(e) => setCarryOnBags(Math.max(0, parseInt(e.target.value) || 0))} />
          </div>
          <div>
            <label className="f">Soft bags / duffels</label>
            <input className="in" type="number" min={0} value={luggageSoft} onChange={(e) => setLuggageSoft(Math.max(0, parseInt(e.target.value) || 0))} />
          </div>
        </div>
        <div className="qbp-g3" style={{ marginTop: 8 }}>
          <div>
            <label className="f">Total weight, approx. (kg)</label>
            <input className="in" type="number" min={0} value={luggageWeightKg || ""} placeholder="0" onChange={(e) => setLuggageWeightKg(Math.max(0, parseInt(e.target.value) || 0))} />
          </div>
          <div style={{ gridColumn: "span 2" }}>
            <label className="f">Oversize items</label>
            <input className="in" value={oversizeItems} placeholder="Golf bag ×1, skis ×2" onChange={(e) => setOversizeItems(e.target.value)} />
          </div>
        </div>

        <div
          className="qbp-tg"
          style={{ marginTop: 16 }}
          role="switch"
          aria-checked={hasPets}
          onClick={() => {
            const on = !hasPets;
            setHasPets(on);
            if (on && pets.length === 0) setPets([{ ...newPetRow(), weightKg: 0 }]);
          }}
        >
          <span className={`qbp-sw ${hasPets ? "on" : ""}`} />
          <b>Pets on board</b>
          <span className="mu">{hasPets ? `${pets.length} pet(s)` : "None"}</span>
        </div>
        {hasPets && (
          <>
            <div className="qbp-tw"><table style={{ marginTop: 6 }}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Species</th>
                  <th>Breed</th>
                  <th>Weight kg</th>
                  <th>Travels</th>
                  {displayLegs.map((_, k) => (
                    <th key={k} className="c">
                      L{k + 1}
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {pets.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <input className="in" value={p.name} placeholder="Name" onChange={(e) => setPets(pets.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)))} />
                    </td>
                    <td>
                      <select className="in" value={p.species} onChange={(e) => setPets(pets.map((x) => (x.id === p.id ? { ...x, species: e.target.value } : x)))}>
                        {Array.from(new Set([...species, p.species])).map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input className="in" value={p.breed} placeholder="Breed" onChange={(e) => setPets(pets.map((x) => (x.id === p.id ? { ...x, breed: e.target.value } : x)))} />
                    </td>
                    <td>
                      <input
                        className="in"
                        inputMode="decimal"
                        value={p.weightKg ? String(p.weightKg) : ""}
                        placeholder="kg"
                        style={p.weightKg ? undefined : { borderColor: "#e0a73a" }}
                        onChange={(e) => setPets(pets.map((x) => (x.id === p.id ? { ...x, weightKg: Math.max(0, Number(e.target.value.replace(/[^0-9.]/g, "")) || 0) } : x)))}
                      />
                    </td>
                    <td>
                      <select className="in" value={p.travels} onChange={(e) => setPets(pets.map((x) => (x.id === p.id ? { ...x, travels: e.target.value } : x)))}>
                        {Array.from(new Set([...travels, p.travels])).map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </td>
                    {displayLegs.map((_, k) => (
                      <td key={k} className="c">
                        <input type="checkbox" checked={!p.legs || p.legs.includes(k)} onChange={() => setPets(pets.map((x) => (x.id === p.id ? { ...x, legs: tickLeg(x.legs, k) } : x)))} />
                      </td>
                    ))}
                    <td>
                      <span
                        className="link"
                        onClick={() => {
                          const left = pets.filter((x) => x.id !== p.id);
                          setPets(left);
                          if (!left.length) setHasPets(false);
                        }}
                      >
                        Remove
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <span className="link" onClick={() => setPets([...pets, { ...newPetRow(), weightKg: 0 }])}>
              + Add pet
            </span>
          </>
        )}

        <div
          className="qbp-tg"
          style={{ marginTop: 12 }}
          role="switch"
          aria-checked={hasWeapons}
          onClick={() => {
            const on = !hasWeapons;
            setHasWeapons(on);
            if (on && weapons.length === 0) setWeapons([{ id: uid("wpn"), type: "", count: 1, clearance: "Not yet declared", permit: "" }]);
          }}
        >
          <span className={`qbp-sw ${hasWeapons ? "on" : ""}`} />
          <b>Weapons on board</b>
          <span className="mu">{hasWeapons ? `${weapons.length} declared` : "None"}</span>
        </div>
        {hasWeapons && (
          <>
            <div className="qbp-tw"><table style={{ marginTop: 6 }}>
              <thead>
                <tr>
                  <th>Type</th>
                  <th style={{ width: 80 }}>Count</th>
                  <th>Clearance</th>
                  <th>Permit</th>
                  {displayLegs.map((_, k) => (
                    <th key={k} className="c">
                      L{k + 1}
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {weapons.map((w) => {
                  const upd = (patch: Partial<WeaponItem>) => setWeapons(weapons.map((x) => (x.id === w.id ? { ...x, ...patch } : x)));
                  return (
                    <tr key={w.id}>
                      <td>
                        <input className="in" value={w.type} placeholder="Type" onChange={(e) => upd({ type: e.target.value })} />
                      </td>
                      <td>
                        <input className="in" type="number" min={1} value={w.count} onChange={(e) => upd({ count: Math.max(1, parseInt(e.target.value) || 1) })} />
                      </td>
                      <td>
                        <select className="in" value={w.clearance} onChange={(e) => upd({ clearance: e.target.value as WeaponItem["clearance"] })}>
                          <option>Not yet declared</option>
                          <option>Pending</option>
                          <option>Cleared</option>
                        </select>
                      </td>
                      <td>
                        <input className="in" value={w.permit} placeholder="Permit no." onChange={(e) => upd({ permit: e.target.value })} />
                      </td>
                      {displayLegs.map((_, k) => (
                        <td key={k} className="c">
                          <input type="checkbox" checked={!w.legs || w.legs.includes(k)} onChange={() => upd({ legs: tickLeg(w.legs, k) })} />
                        </td>
                      ))}
                      <td>
                        <span
                          className="link"
                          onClick={() => {
                            const left = weapons.filter((x) => x.id !== w.id);
                            setWeapons(left);
                            if (!left.length) setHasWeapons(false);
                          }}
                        >
                          Remove
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            <span className="link" onClick={() => setWeapons([...weapons, { id: uid("wpn"), type: "", count: 1, clearance: "Not yet declared", permit: "" }])}>
              + Add weapon
            </span>
          </>
        )}
      </div>
    );
  };

  // ---- step 3 · aircraft and options ----
  const opSelect = (value: string | undefined, onChange: (id: string, name: string) => void) => (
    <select
      className="in"
      data-search
      value={value && opChoices.some((o) => o.id === value) ? value : ""}
      onChange={(e) => {
        const o = opChoices.find((x) => x.id === e.target.value);
        if (o) onChange(o.id, o.name);
      }}
    >
      <option value="" disabled>
        Choose the operator
      </option>
      {opChoices.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
  const acSelect = (value: string | undefined, onChange: (name: string) => void) => (
    <select className="in" data-search value={value && acNames.includes(value) ? value : ""} onChange={(e) => e.target.value && onChange(e.target.value)}>
      <option value="" disabled>
        {value && !acNames.includes(value) ? value : "Choose the aircraft"}
      </option>
      {acNames.map((n) => (
        <option key={n}>{n}</option>
      ))}
    </select>
  );
  const moneyInput = (value: number, onCommit: (v: number) => void, key: string) => (
    <input
      className="in"
      inputMode="decimal"
      defaultValue={value ? String(value) : ""}
      key={`${key}-${value}`}
      placeholder="0"
      onBlur={(e) => {
        const v = r2(Number(e.target.value.replace(/[^0-9.]/g, "")) || 0);
        if (v !== r2(value)) onCommit(v);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
  const lavOf = (l: any) => (l?.lavatoryOnBoard === false ? "None" : l?.lavatoryType || "Enclosed");
  const setLav = (v: string, leg?: number) => {
    setADetail("lavatoryOnBoard", v !== "None", leg);
    if (v !== "None") setADetail("lavatoryType", v, leg);
  };
  const renderOptionABody = () => {
    const same = sameAircraftOnAllLegs || displayLegs.length < 2;
    const l0: any = displayLegs[0] || {};
    if (same)
      return (
        <div className="card" style={{ background: "#fafbfc" }}>
          <h3>All legs · one aircraft, one operator</h3>
          <div className="qbp-g3" style={{ marginTop: 10 }}>
            <div>
              <label className="f">Operator (internal only)</label>
              {opSelect(l0.operatorId || selectedOperatorId, (id) => setAOperator(id))}
            </div>
            <div>
              <label className="f">Aircraft</label>
              {acSelect(l0.aircraft?.name || selectedAircraft?.name, (n) => setAAircraft(n))}
            </div>
            <div>
              <label className="f">Buying price · whole trip, all-inclusive</label>
              {moneyInput(effectiveOperatorFlightCost, setABuyingTotal, "buyA")}
            </div>
          </div>
          <div className="mu" style={{ marginTop: 6 }}>
            Operator not in the list?{" "}
            <span
              className="link"
              onClick={() => {
                const opening = legacyOpen !== "operator";
                setLegacyOpen(opening ? "operator" : "");
                if (opening && !newOpEnabled) handleToggleNewOperator(true);
              }}
            >
              {legacyOpen === "operator" ? "Close" : "Add a new operator"}
            </span>
          </div>
          <details style={{ marginTop: 12 }} open>
            <summary className="link">Aircraft details, photos and floating fleet</summary>
            <div className="qbp-g4" style={{ marginTop: 10 }}>
              <div>
                <label className="f">Built</label>
                <input className="in" value={l0.yearOfMake ?? ""} onChange={(e) => setADetail("yearOfMake", e.target.value.replace(/[^0-9]/g, "").slice(0, 4))} />
              </div>
              <div>
                <label className="f">Refurbished</label>
                <input className="in" value={l0.yearOfRefurbishment ?? ""} onChange={(e) => setADetail("yearOfRefurbishment", e.target.value.replace(/[^0-9]/g, "").slice(0, 4))} />
              </div>
              <div>
                <label className="f">Seats</label>
                <input
                  className="in"
                  value={l0.seats ?? l0.aircraft?.passengers ?? ""}
                  onChange={(e) => setADetail("seats", Number(e.target.value.replace(/[^0-9]/g, "")) || undefined)}
                />
              </div>
              <div>
                <label className="f">Lavatory</label>
                <select className="in" value={lavOf(l0)} onChange={(e) => setLav(e.target.value)}>
                  <option>Enclosed</option>
                  <option>Semi-private</option>
                  <option>None</option>
                </select>
              </div>
            </div>
            {photoStrip({ opt: "A", leg: null })}
            <div className="mu" style={{ marginTop: 6 }}>
              Exterior and cabin are the standard two. Extra photos print only when added. Chosen from the operator’s file or uploaded.
            </div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, cursor: "pointer" }}>
              <input type="checkbox" checked={floatingFleet} onChange={(e) => setFloatingFleet(e.target.checked)} /> <b>Floating fleet</b>{" "}
              <span className="mu">· documents add: the aircraft may differ in interior and year of manufacture, at the operator’s choice</span>
            </label>
          </details>
        </div>
      );
    return (
      <>
        {displayLegs.map((l: any, i) => (
          <div className="qbp-leg" key={l.id || i}>
            <div className="hd" onClick={() => setOpenLegCard(openLegCard === i ? -1 : i)}>
              <b>Leg {i + 1}</b>
              <span className="s">
                {l.origin?.icao || "?"} → {l.destination?.icao || "?"}
                {l.flightDate ? ` · ${fmtLegDate(l.flightDate)}` : ""}
              </span>
              <span>{l.aircraft?.name || "No aircraft"}</span>
              <span className="mu">{opNameOf(l.operatorId) || "No operator"}</span>
              <b style={{ marginLeft: "auto" }}>{money(l.buyingPrice || 0)}</b>
              <span className="chev">{openLegCard === i ? "▴" : "▾"}</span>
            </div>
            {openLegCard === i && (
              <div className="bd">
                <div className="qbp-g3" style={{ marginTop: 10 }}>
                  <div>
                    <label className="f">Operator (internal only)</label>
                    {opSelect(l.operatorId, (id) => setAOperator(id, i))}
                  </div>
                  <div>
                    <label className="f">Aircraft</label>
                    {acSelect(l.aircraft?.name, (n) => setAAircraft(n, i))}
                  </div>
                  <div>
                    <label className="f">Buying price · this leg</label>
                    {moneyInput(l.buyingPrice || 0, (v) => updateLegField(i, "buyingPrice", v), `buyA${i}`)}
                  </div>
                </div>
                <div style={{ marginTop: 10 }}>
                  <span className="link" onClick={() => openPhotos("A", i)}>
                    Aircraft details and photos →
                  </span>
                  <div className="qbp-g4" style={{ marginTop: 10 }}>
                    <div>
                      <label className="f">Built</label>
                      <input className="in" value={l.yearOfMake ?? ""} onChange={(e) => setADetail("yearOfMake", e.target.value.replace(/[^0-9]/g, "").slice(0, 4), i)} />
                    </div>
                    <div>
                      <label className="f">Refurbished</label>
                      <input className="in" value={l.yearOfRefurbishment ?? ""} onChange={(e) => setADetail("yearOfRefurbishment", e.target.value.replace(/[^0-9]/g, "").slice(0, 4), i)} />
                    </div>
                    <div>
                      <label className="f">Seats</label>
                      <input className="in" value={l.seats ?? l.aircraft?.passengers ?? ""} onChange={(e) => setADetail("seats", Number(e.target.value.replace(/[^0-9]/g, "")) || undefined, i)} />
                    </div>
                    <div>
                      <label className="f">Lavatory</label>
                      <select className="in" value={lavOf(l)} onChange={(e) => setLav(e.target.value, i)}>
                        <option>Enclosed</option>
                        <option>Semi-private</option>
                        <option>None</option>
                      </select>
                    </div>
                  </div>
                  {photoStrip({ opt: "A", leg: i })}
                  {i === 0 && (
                    <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, cursor: "pointer" }}>
                      <input type="checkbox" checked={floatingFleet} onChange={(e) => setFloatingFleet(e.target.checked)} /> <b>Floating fleet</b>
                    </label>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
        <div className="mu" style={{ marginTop: 8 }}>
          Operator not in the list?{" "}
          <span
            className="link"
            onClick={() => {
              const opening = legacyOpen !== "operator";
              setLegacyOpen(opening ? "operator" : "");
              if (opening && !newOpEnabled) handleToggleNewOperator(true);
            }}
          >
            {legacyOpen === "operator" ? "Close" : "Add a new operator"}
          </span>
        </div>
      </>
    );
  };
  const renderOptionBBody = (o: QuoteOption) => {
    if (o.sameAircraft !== false)
      return (
        <div className="card" style={{ background: "#fafbfc" }}>
          <h3>All legs · one aircraft, one operator</h3>
          <div className="qbp-g3" style={{ marginTop: 10 }}>
            <div>
              <label className="f">Operator (internal only)</label>
              {opSelect(o.operatorId, (id, name) => patchOpt(o.letter, { operatorId: id, operatorName: name }))}
            </div>
            <div>
              <label className="f">Aircraft</label>
              {acSelect(o.aircraftName, (n) => {
                const ac = acByName(n);
                patchOpt(
                  o.letter,
                  n === o.aircraftName
                    ? { aircraftName: n }
                    : { aircraftName: n, category: ac?.categoryLabel || o.category, seats: ac?.passengers ?? o.seats, image: (ac as any)?.imageExterior || "", cabinImage: (ac as any)?.imageInterior || "", extraPhotos: undefined }
                );
              })}
            </div>
            <div>
              <label className="f">Buying price · whole trip, all-inclusive</label>
              {moneyInput(Number(o.buyingTotal) || 0, (v) => patchOpt(o.letter, { buyingTotal: v }), `buy${o.letter}`)}
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <span className="link" onClick={() => openPhotos(o.letter, null)}>
              Aircraft details and photos →
            </span>
            <div className="qbp-g4" style={{ marginTop: 10 }}>
              <div>
                <label className="f">Built</label>
                <input className="in" value={o.year ?? ""} onChange={(e) => patchOpt(o.letter, { year: Number(e.target.value.replace(/[^0-9]/g, "").slice(0, 4)) || null })} />
              </div>
              <div>
                <label className="f">Refurbished</label>
                <input
                  className="in"
                  placeholder="year"
                  value={(o as any).refurbished ?? ""}
                  onChange={(e) => patchOpt(o.letter, { refurbished: Number(e.target.value.replace(/[^0-9]/g, "").slice(0, 4)) || null } as any)}
                />
              </div>
              <div>
                <label className="f">Seats</label>
                <input className="in" value={o.seats ?? ""} onChange={(e) => patchOpt(o.letter, { seats: Number(e.target.value.replace(/[^0-9]/g, "")) || null })} />
              </div>
              <div>
                <label className="f">Lavatory</label>
                <select className="in" value={o.lavatory === false ? "None" : "Enclosed"} onChange={(e) => patchOpt(o.letter, { lavatory: e.target.value !== "None" })}>
                  <option>Enclosed</option>
                  <option>None</option>
                </select>
              </div>
              <div>
                <label className="f">Registration</label>
                <input className="in" value={o.registration || ""} onChange={(e) => patchOpt(o.letter, { registration: e.target.value.toUpperCase() })} />
              </div>
            </div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, cursor: "pointer" }}>
              <input type="checkbox" checked={Boolean(o.floatingFleet)} onChange={(e) => patchOpt(o.letter, { floatingFleet: e.target.checked })} /> <b>Floating fleet</b>{" "}
              <span className="mu">· documents add: the aircraft may differ in interior and year of manufacture, at the operator’s choice</span>
            </label>
            {photoStrip({ opt: o.letter, leg: null })}
          </div>
        </div>
      );
    return (
      <>
        {displayLegs.map((l: any, i) => {
          const ol = o.legs?.[i] || { legNo: i + 1, operatorName: "", aircraftName: "", buying: 0 };
          return (
            <div className="qbp-leg" key={i}>
              <div className="hd" onClick={() => setOpenLegCard(openLegCard === i ? -1 : i)}>
                <b>Leg {i + 1}</b>
                <span className="s">
                  {l.origin?.icao || "?"} → {l.destination?.icao || "?"}
                  {l.flightDate ? ` · ${fmtLegDate(l.flightDate)}` : ""}
                </span>
                <span>{ol.aircraftName || "No aircraft"}</span>
                <span className="mu">{ol.operatorName || "No operator"}</span>
                <b style={{ marginLeft: "auto" }}>{money(Number(ol.buying) || 0)}</b>
                <span className="chev">{openLegCard === i ? "▴" : "▾"}</span>
              </div>
              {openLegCard === i && (
                <div className="bd">
                  <div className="qbp-g3" style={{ marginTop: 10 }}>
                    <div>
                      <label className="f">Operator (internal only)</label>
                      {opSelect(ol.operatorId, (id, name) => patchOptLeg(o.letter, i, { operatorId: id, operatorName: name }))}
                    </div>
                    <div>
                      <label className="f">Aircraft</label>
                      {acSelect(ol.aircraftName, (n) => {
                        const ac = acByName(n);
                        patchOptLeg(
                          o.letter,
                          i,
                          n === ol.aircraftName
                            ? { aircraftName: n }
                            : { aircraftName: n, category: ac?.categoryLabel, seats: ac?.passengers ?? ol.seats, image: (ac as any)?.imageExterior || "", cabinImage: (ac as any)?.imageInterior || "", extraPhotos: undefined }
                        );
                      })}
                    </div>
                    <div>
                      <label className="f">Buying price · this leg</label>
                      {moneyInput(Number(ol.buying) || 0, (v) => patchOptLeg(o.letter, i, { buying: v }), `buy${o.letter}${i}`)}
                    </div>
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <span className="link" onClick={() => openPhotos(o.letter, i)}>
                      Aircraft details and photos →
                    </span>
                    <div className="qbp-g3" style={{ marginTop: 10 }}>
                      <div>
                        <label className="f">Built</label>
                        <input className="in" value={ol.year ?? ""} onChange={(e) => patchOptLeg(o.letter, i, { year: Number(e.target.value.replace(/[^0-9]/g, "").slice(0, 4)) || null })} />
                      </div>
                      <div>
                        <label className="f">Refurbished</label>
                        <input
                          className="in"
                          placeholder="year"
                          value={ol.refurbished ?? ""}
                          onChange={(e) => patchOptLeg(o.letter, i, { refurbished: Number(e.target.value.replace(/[^0-9]/g, "").slice(0, 4)) || null })}
                        />
                      </div>
                      <div>
                        <label className="f">Seats</label>
                        <input className="in" value={ol.seats ?? ""} onChange={(e) => patchOptLeg(o.letter, i, { seats: Number(e.target.value.replace(/[^0-9]/g, "")) || null })} />
                      </div>
                    </div>
                    {photoStrip({ opt: o.letter, leg: i })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </>
    );
  };
  const renderP3 = () => {
    const o = curOpt === "A" ? null : optB(curOpt);
    const same = o ? o.sameAircraft !== false : sameAircraftOnAllLegs || displayLegs.length < 2;
    return (
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <h2 style={{ margin: 0 }}>3 · Aircraft and options</h2>
          <span className="mu">Up to 4 options · each covers every leg</span>
        </div>
        <div className="tabs" style={{ marginTop: 8 }}>
          {optLetters.map((k) => (
            <a key={k} className={k === curOpt ? "on" : ""} onClick={() => setActiveOptionLetter(k as OptionLetter)}>
              Option {k} · {money(priceOf(k).total)}
            </a>
          ))}
          {!isBookingRevision && optLetters.length < 4 && <a onClick={addOption}>+ Add option</a>}
        </div>
        {requestedOptionCats["ABCD".indexOf(curOpt)] && (
          <div className="mu" style={{ marginTop: 6 }}>
            The Curator asked for a <b>{requestedOptionCats["ABCD".indexOf(curOpt)]}</b> aircraft on option {curOpt}.
          </div>
        )}
        <div
          className="qbp-tg"
          role="switch"
          aria-checked={same}
          onClick={() => (o ? toggleSameB(o) : displayLegs.length > 1 && toggleSameA())}
          style={displayLegs.length < 2 ? { cursor: "default" } : undefined}
        >
          <span className={`qbp-sw ${same ? "on" : ""}`} />
          <div>
            <b>Same aircraft and operator on all legs</b>
            <div className="mu">{same ? "One buying price for the whole trip" : "Each leg has its own operator, aircraft and price"}</div>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>{o ? renderOptionBBody(o) : renderOptionABody()}</div>
        {!o && legacyOpen === "operator" && (
          <div className="card" style={{ marginTop: 12, background: "#fffcf5", borderColor: "#f1e3c4" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <b>New operator · saved to Operators when the quote is saved</b>
              <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={newOpEnabled}
                  onChange={(e) => handleToggleNewOperator(e.target.checked)}
                />
                Use on this quote
              </label>
            </div>
            <div className="qbp-g3" style={{ marginTop: 10 }}>
              <div>
                <label className="f">Operator name</label>
                <input
                  className="in"
                  value={newOpLegalName}
                  onChange={(e) => {
                    setNewOpLegalName(e.target.value);
                    if (newOpError) setNewOpError("");
                  }}
                  placeholder="e.g. Skyline Executive Aviation"
                />
              </div>
              <div>
                <label className="f">AOC number</label>
                <input
                  className="in"
                  value={newOpAoc}
                  onChange={(e) => setNewOpAoc(e.target.value.toUpperCase())}
                  placeholder="e.g. GB-2291"
                />
              </div>
              <div>
                <label className="f">Issuing authority / country</label>
                <select className="in" data-search value={newOpAuthority} onChange={(e) => setNewOpAuthority(e.target.value)}>
                  <option value="">Choose authority</option>
                  {AOC_AUTHORITIES.map((a) => (
                    <option key={a.label} value={a.label}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="f">Base (ICAO)</label>
                <input
                  className="in"
                  maxLength={4}
                  value={newOpBaseIcao}
                  onChange={(e) => setNewOpBaseIcao(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                  placeholder="EGGW"
                />
              </div>
              <div>
                <label className="f">Ops contact email</label>
                <input
                  className="in"
                  type="email"
                  value={newOpEmail}
                  onChange={(e) => setNewOpEmail(e.target.value)}
                  placeholder="ops@operator.example"
                />
              </div>
              <div>
                <label className="f">24h phone</label>
                <input
                  className="in"
                  type="tel"
                  value={newOpPhone}
                  onChange={(e) => setNewOpPhone(e.target.value)}
                  placeholder="+44 20 ..."
                />
              </div>
            </div>
            {newOpError && <div style={{ color: "var(--red)", marginTop: 8, fontSize: 13 }}>{newOpError}</div>}
            <div className="mu" style={{ marginTop: 8 }}>
              Saved with status &ldquo;Documents pending&rdquo; (9-point check).
            </div>
          </div>
        )}
        {o && (
          <div style={{ marginTop: 10, textAlign: "right" }}>
            <span className="link" style={{ color: "var(--red)" }} onClick={() => removeOption(o.letter)}>
              Remove option {o.letter}
            </span>
          </div>
        )}
        <input ref={extraPhotoRef} type="file" accept="image/*" multiple hidden onChange={onPhotoPicked} />
      </div>
    );
  };

  // ---- step 4 · services ----
  // The Curator's note to the desk sits beside the services (pick-up and drop-off details are often in it)
  const curatorNote = String((sourceRequest as any)?.deskNote || (sourceRequest as any)?.notes || "")
    .split(/\r?\n/)
    .filter((line) => !/^\s*Option [A-D]: /.test(line) && !/^\s*Leg \d+ flexibility: /.test(line))
    .join("\n")
    .trim();
  const groundAskedNoDetails = Boolean(
    (sourceRequest as any)?.groundTransportation?.enabled &&
      !((sourceRequest as any)?.groundTransportation?.perLeg || []).some((g: any) => g && g.selected !== false && (g.arrival?.enabled || g.departure?.enabled))
  );
  const renderP4 = () => {
    const showMargins = servicesApplyMargins && canSeeMargins;
    const addKinds: [string, string][] = [
      ["ground-arr", "Ground transfer · drop-off on arrival"],
      ["ground-dep", "Ground transfer · pick-up for departure"],
      ["heli", "Helicopter transfer"],
      ["catering", "Catering"],
      ["deicing", "De-icing protection"],
      ["carbonOffset", "Carbon offset"],
      ["custom", "Other service"]
    ];
    return (
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", position: "relative" }}>
          <h2 style={{ margin: 0 }}>4 · Services</h2>
          <button type="button" className="btn sm" onClick={() => setAddSvcOpen(!addSvcOpen)}>
            + Add service
          </button>
          {addSvcOpen && (
            <div className="qbp-menu">
              {displayLegs.map((l: any, j) => (
                <div key={j}>
                  <div className="mu" style={{ padding: "6px 10px 2px" }}>
                    Leg {j + 1} · {l.origin?.icao || "?"} → {l.destination?.icao || "?"}
                  </div>
                  {addKinds
                    .filter(([k]) => j === 0 || !["catering", "deicing", "carbonOffset"].includes(k))
                    .map(([k, label]) => (
                      <a key={k} onClick={() => addSvc(k, j + 1)}>
                        {label}
                      </a>
                    ))}
                </div>
              ))}
            </div>
          )}
        </div>
        {curatorNote || groundAskedNoDetails ? (
          <div style={{ marginTop: 12, padding: "10px 12px", border: "1px solid #e6d9b4", background: "#fbf7ec", borderRadius: 8 }}>
            {groundAskedNoDetails && (
              <div style={{ marginBottom: curatorNote ? 8 : 0 }}>
                <b>Ground transport requested without leg details.</b> Add the pick-up or drop-off with + Add service.
              </div>
            )}
            {curatorNote ? (
              <>
                <div className="mu" style={{ marginBottom: 2 }}>Note from the Curator</div>
                <div style={{ whiteSpace: "pre-wrap" }}>{curatorNote}</div>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="qbp-tg" style={{ marginTop: 12 }} role="switch" aria-checked={servicesApplyMargins} onClick={() => setServicesApplyMargins(!servicesApplyMargins)}>
          <span className={`qbp-sw ${servicesApplyMargins ? "on" : ""}`} />
          <div>
            <b>Apply trip margins to services</b>
            <div className="mu">
              {servicesApplyMargins
                ? noCuratorOnQuote
                  ? `On · company ${marginTier.pct} % added on top of each selling price (direct client, no Curator mark-up)`
                  : `On · company ${marginTier.pct} % and Curator ${agentMarginTierPct} % added on top of each selling price`
                : "Off · client pays the selling price; the company keeps the difference"}
            </div>
          </div>
        </div>
        {engine.services.length === 0 ? (
          <div className="mu" style={{ marginTop: 12 }}>
            No services yet. Use + Add service for ground transfers, a helicopter, catering or anything else.
          </div>
        ) : (
          <div className="qbp-tw" style={{ marginTop: 10 }}><table className="qbp-tight" style={{ minWidth: showMargins ? 820 : canSeeMargins ? 600 : 520 }}>
            <thead>
              <tr>
                <th>Leg</th>
                <th>Service</th>
                <th style={{ textAlign: "right" }}>Buying</th>
                <th style={{ textAlign: "right" }}>Selling</th>
                {canSeeMargins && (
                  <th style={{ textAlign: "right" }}>
                    Company
                    <br />
                    extra
                  </th>
                )}
                {showMargins && (
                  <>
                    <th>
                      Company
                      <br />
                      margin
                    </th>
                    {!noCuratorOnQuote && (
                      <th>
                        Curator
                        <br />
                        mark-up
                      </th>
                    )}
                  </>
                )}
                <th style={{ textAlign: "right" }}>
                  Client
                  <br />
                  price
                </th>
                <th />
              </tr>
            </thead>
            <tbody>
              {engine.services.map((x) => {
                const meta = svcMeta(x.key);
                const open = openSvc === x.key;
                return (
                  <React.Fragment key={x.key}>
                    <tr>
                      <td>{x.leg}</td>
                      <td style={{ minWidth: 130 }}>
                        {meta.editable ? (
                          <span className="qbp-svcname" onClick={() => setOpenSvc(open ? null : x.key)} title="Edit the details">
                            {meta.what || "New service"}
                          </span>
                        ) : (
                          meta.what
                        )}
                        {meta.det ? <div className="mu">{meta.det}</div> : null}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <input
                          className="in qbp-num"
                          inputMode="decimal"
                          defaultValue={x.cost}
                          key={`b-${x.key}-${x.cost}`}
                          onBlur={(e) => {
                            const v = r2(Number(e.target.value.replace(/[^0-9.]/g, "")) || 0);
                            setServiceBuying((m) => ({ ...m, [x.key]: v }));
                          }}
                          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                        />
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <input
                          className="in qbp-num"
                          inputMode="decimal"
                          defaultValue={x.selling}
                          key={`s-${x.key}-${x.selling}`}
                          style={x.selling < x.cost ? { borderColor: "#e0675e" } : undefined}
                          onBlur={(e) => {
                            const v = r2(Number(e.target.value.replace(/[^0-9.]/g, "")) || 0);
                            if (v !== x.selling) {
                              // Selling starts at the buying price: keep the buying price where the desk typed it
                              if (serviceBuying[x.key] === undefined) setServiceBuying((m) => ({ ...m, [x.key]: x.cost }));
                              setSvcSelling(x.key, v);
                            }
                          }}
                          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                        />
                      </td>
                      {canSeeMargins && <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{x.extra ? money(x.extra) : "—"}</td>}
                      {showMargins && (
                        <>
                          <td style={{ whiteSpace: "nowrap" }}>{ovCell(`line:${x.key}`, "cm", x.cm, x.selling, x.cmOverridden)}</td>
                          {!noCuratorOnQuote && (
                            <td style={{ whiteSpace: "nowrap" }}>{hasCuratorOnQuote || x.mk > 0 ? ovCell(`line:${x.key}`, "mk", x.mk, r2(x.selling + x.cm), x.mkOverridden) : "—"}</td>
                          )}
                        </>
                      )}
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <b>{money(x.client)}</b>
                      </td>
                      <td>
                        <span className="link" title="Remove" onClick={() => removeSvc(x.key)}>
                          ✕
                        </span>
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td />
                        <td colSpan={canSeeMargins ? (showMargins ? 8 : 6) : 5} style={{ background: "#fafbfc" }}>
                          {svcEditor(x.key)}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table></div>
        )}
        <div className="mu" style={{ marginTop: 8 }}>
          Selling starts at the buying price; type a higher selling price to add company profit. The difference is always the company’s; the Curator earns on services only when the switch is on.
        </div>
      </div>
    );
  };

  // ---- step 5 · passenger fees ----
  const updFee = (id: string, patch: Partial<FeeRow>) => setFeeRows((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const renderP5 = () => {
    const pFees = new Map(engine.fees.map((f) => [f.key, f]));
    return (
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0 }}>5 · Passenger fees and taxes</h2>
          <button type="button" className="btn sm" onClick={() => setFeeRows((rows) => [...rows, { id: uid("fee"), leg: 1, side: "Arrival", desc: "", amount: 0, how: "pax" }])}>
            + Add fee
          </button>
        </div>
        <p className="s" style={{ margin: "6px 0 10px" }}>
          Each fee belongs to one leg and one side of it. “Both” makes two lines with their own values. Fees print at cost; their company margin and Curator mark-up are added into that leg’s charter price.
        </p>
        <div className="qbp-tw"><table style={{ tableLayout: "fixed", minWidth: 640 }}>
          <thead>
            <tr>
              <th style={{ width: "14%" }}>Leg</th>
              <th style={{ width: "18%" }}>Applies at</th>
              <th>Description</th>
              <th style={{ width: "12%" }}>Amount {curSym}</th>
              <th style={{ width: "14%" }}>Charged</th>
              <th style={{ width: "13%", textAlign: "right" }}>At cost</th>
              <th style={{ width: "10%" }} />
            </tr>
          </thead>
          <tbody>
            {feeRows.length === 0 && (
              <tr>
                <td colSpan={7} className="mu">
                  No passenger fees on this quote. Add one per leg and side.
                </td>
              </tr>
            )}
            {feeRows.map((r, idx) => {
              const l: any = displayLegs[r.leg - 1];
              const ap = l ? (r.side === "Departure" ? l.origin?.icao : l.destination?.icao) || "" : "";
              const cost = l ? feeCostOfRow(r) : 0;
              const pf = pFees.get(`fee-${r.id}`);
              return (
                <React.Fragment key={r.id}>
                  <tr>
                    <td>
                      <select className="in" data-search value={r.leg} onChange={(e) => updFee(r.id, { leg: Number(e.target.value) })}>
                        {displayLegs.map((_, j) => (
                          <option key={j} value={j + 1}>
                            Leg {j + 1}
                          </option>
                        ))}
                        {!l && <option value={r.leg}>Leg {r.leg} (removed)</option>}
                      </select>
                      <div className="mu">{l ? `${l.origin?.icao || "?"}→${l.destination?.icao || "?"}` : "leg removed"}</div>
                    </td>
                    <td>
                      <select
                        className="in"
                        value={r.side}
                        onChange={(e) => {
                          if (e.target.value === "Both") {
                            setFeeRows((rows) => {
                              const out = rows.map((x) => (x.id === r.id ? { ...x, side: "Departure" as const } : x));
                              out.splice(idx + 1, 0, { id: uid("fee"), leg: r.leg, side: "Arrival", desc: "", amount: 0, how: r.how });
                              return out;
                            });
                          } else updFee(r.id, { side: e.target.value as FeeRow["side"] });
                        }}
                      >
                        <option>Departure</option>
                        <option>Arrival</option>
                        <option value="Both">Both (adds a second line)</option>
                      </select>
                      <div className="mu">{ap ? `at ${ap}` : ""}</div>
                    </td>
                    <td>
                      <input className="in" value={r.desc} placeholder={`${r.side} charge${ap ? ` ${ap}` : ""}`} onChange={(e) => updFee(r.id, { desc: e.target.value })} />
                    </td>
                    <td>
                      <input
                        className="in"
                        inputMode="decimal"
                        defaultValue={r.amount ? String(r.amount) : ""}
                        key={`fa-${r.id}-${r.amount}`}
                        placeholder="0"
                        onBlur={(e) => {
                          const v = r2(Number(e.target.value.replace(/[^0-9.]/g, "")) || 0);
                          if (v !== r.amount) updFee(r.id, { amount: v });
                        }}
                        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                      />
                    </td>
                    <td>
                      <select className="in" value={r.how} onChange={(e) => updFee(r.id, { how: e.target.value as FeeRow["how"] })}>
                        <option value="pax">Per pax</option>
                        <option value="flat">Flat</option>
                      </select>
                      <div className="mu">{r.how === "pax" ? `${l ? legPaxOf(r.leg - 1) : 0} pax` : "once"}</div>
                    </td>
                    <td style={{ textAlign: "right" }}>{money(cost)}</td>
                    <td>
                      <span
                        className="link"
                        onClick={() => {
                          setFeeRows((rows) => rows.filter((x) => x.id !== r.id));
                          setLineOverrides((m) => {
                            const out = { ...m };
                            delete out[`fee-${r.id}`];
                            return out;
                          });
                        }}
                      >
                        Remove
                      </span>
                    </td>
                  </tr>
                  {canSeeMargins && (
                    <tr>
                      <td colSpan={7} className="qbp-sub">
                        <span style={{ display: "inline-flex", gap: 18, alignItems: "flex-start", flexWrap: "wrap" }}>
                          <span>Into leg {r.leg} charter</span>
                          {pf ? (
                            <>
                              <span>Company margin {ovCell(`line:${pf.key}`, "cm", pf.cm, pf.cost, pf.cmOverridden, true)}</span>
                              <span>
                                Curator mark-up{" "}
                                {hasCuratorOnQuote || pf.mk > 0 ? ovCell(`line:${pf.key}`, "mk", pf.mk, r2(pf.cost + pf.cm), pf.mkOverridden, true) : <b>{money(0)}</b>}
                              </span>
                            </>
                          ) : (
                            <span className="mu">Margins appear once the fee has an amount.</span>
                          )}
                        </span>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            <tr>
              <td colSpan={5} style={{ textAlign: "right" }} className="s">
                Passenger fees · at cost on documents
              </td>
              <td style={{ textAlign: "right" }}>
                <b>{money(passengerFeesLineAtCost)}</b>
              </td>
              <td />
            </tr>
          </tbody>
        </table></div>
      </div>
    );
  };

  // ---- step 6 · price ----
  const renderP6 = () => {
    const letter = curOpt;
    const { e, taxes, total, same } = priceOf(letter);
    const b = e.charter.buying;
    const cmO = charterOverrideOf(letter, "cm") !== null;
    const mkO = charterOverrideOf(letter, "mk") !== null;
    const tierTxt = `tier ${Math.round(e.tierPct * 10) / 10} % from buying`;
    return (
      <>
        <div className="card">
          <h2>6 · Price</h2>
          <div className="tabs">
            {optLetters.map((k) => (
              <a key={k} className={k === letter ? "on" : ""} onClick={() => setActiveOptionLetter(k as OptionLetter)}>
                {optLetters.length > 1 ? `Option ${k}` : "Quote"} · {money(priceOf(k).total)}
              </a>
            ))}
          </div>
          <div className="qbp-tw"><table>
            <thead>
              <tr>
                <th />
                <th style={{ textAlign: "right" }}>Cost</th>
                {canSeeMargins && (
                  <>
                    <th>Company</th>
                    <th>Curator</th>
                  </>
                )}
                <th style={{ textAlign: "right" }}>Client</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <b>Charter</b>
                  <div className="mu">
                    {same ? "one price, all legs" : "priced per leg"} · {tierTxt}
                  </div>
                </td>
                <td style={{ textAlign: "right" }}>{money(b)}</td>
                {canSeeMargins && (
                  <>
                    <td>{ovCell(letter, "cm", e.charter.cm, b, cmO)}</td>
                    <td>{hasCuratorOnQuote || e.charter.mk > 0 ? ovCell(letter, "mk", e.charter.mk, r2(b + e.charter.cm), mkO) : <span className="mu">No Curator</span>}</td>
                  </>
                )}
                <td style={{ textAlign: "right" }}>{money(r2(b + e.charter.cm + e.charter.mk))}</td>
              </tr>
              <tr>
                <td>
                  <b>Passenger fees</b>
                  <div className="mu">margins go into the charter price</div>
                </td>
                <td style={{ textAlign: "right" }}>{money(e.feeCost)}</td>
                {canSeeMargins && (
                  <>
                    <td>
                      {money(e.feeCm)}
                      {e.fees.length > 0 && (
                        <div className="mu">
                          <span className="link" onClick={() => goToStage(5)}>
                            override per line
                          </span>
                        </div>
                      )}
                    </td>
                    <td>{money(e.feeMk)}</td>
                  </>
                )}
                <td style={{ textAlign: "right" }}>{money(r2(e.feeCost + e.feeCm + e.feeMk))}</td>
              </tr>
              <tr>
                <td>
                  <b>Services</b>
                  <div className="mu">{servicesApplyMargins ? "trip margins on" : "at your selling price"}</div>
                </td>
                <td style={{ textAlign: "right" }}>{money(e.svcBuying)}</td>
                {canSeeMargins && (
                  <>
                    <td>
                      {money(r2(e.svcExtra + e.svcCm))}
                      {e.services.length > 0 && (
                        <div className="mu">
                          extra {money(e.svcExtra)}
                          {servicesApplyMargins ? ` + margin ${money(e.svcCm)}` : ""}
                        </div>
                      )}
                    </td>
                    <td>{money(e.svcMk)}</td>
                  </>
                )}
                <td style={{ textAlign: "right" }}>{money(e.svcClient)}</td>
              </tr>
              <tr>
                <td>
                  <b>Taxes</b>
                  <div className="mu">
                    {taxExempt ? (
                      `exempt · ${exemptWording}`
                    ) : (
                      <>
                        per leg, Settings → Taxes ·{" "}
                        <span className="link" onClick={() => setShowTaxLines(!showTaxLines)}>
                          {showTaxLines ? "hide tax lines" : "tax lines"}
                        </span>
                      </>
                    )}
                  </div>
                </td>
                <td />
                {canSeeMargins && (
                  <>
                    <td />
                    <td />
                  </>
                )}
                <td style={{ textAlign: "right" }}>{taxRulesState === "ready" || taxExempt ? money(taxes) : "—"}</td>
              </tr>
              <tr>
                <td>
                  <b>Total</b>
                </td>
                <td style={{ textAlign: "right" }}>
                  <b>{money(r2(b + e.feeCost + e.svcBuying))}</b>
                </td>
                {canSeeMargins && (
                  <>
                    <td>
                      <b>{money(e.company)}</b>
                    </td>
                    <td>
                      <b>{money(e.curator)}</b>
                    </td>
                  </>
                )}
                <td style={{ textAlign: "right" }}>
                  <b>{money(total)}</b>
                </td>
              </tr>
            </tbody>
          </table></div>
          <div className="mu" style={{ marginTop: 8 }}>
            Overrides accept {curSym} or %. The app stores the {curSym} amount and shows it first; the % is a hint. Every override is logged with name and time.
            {canSeeMargins ? "" : " Margins are hidden for your role."}
          </div>
          {curatorAboveCap && (
            <div
              style={{
                marginTop: 12,
                padding: "10px 12px",
                borderRadius: 8,
                border: `1px solid ${curatorCapOk ? "#fde68a" : "#fca5a5"}`,
                background: curatorCapOk ? "#fffbeb" : "#fef2f2"
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 13, color: curatorCapOk ? "#92400e" : "#991b1b" }}>
                Curator mark-up ({Math.round(curatorRatePct * 10) / 10} %) is above the {CURATOR_RATE_CAP} % maximum
              </div>
              {isSuperAdminUser ? (
                <div style={{ marginTop: 6 }}>
                  <label className="f">Reason for override (after discussion with the Curator · logged)</label>
                  <input
                    className="in"
                    value={curatorCapReason}
                    onChange={(ev) => setCuratorCapReason(ev.target.value)}
                    placeholder="e.g. Agreed with Curator for complex multi-leg positioning"
                  />
                </div>
              ) : (
                <div className="mu" style={{ marginTop: 4, color: "#991b1b" }}>
                  Lower the Curator mark-up to {CURATOR_RATE_CAP} % or less, or ask a super admin to override it with a reason.
                </div>
              )}
            </div>
          )}
          <div
            className="qbp-tg"
            style={{ marginTop: 14, cursor: canOverride ? "pointer" : "default" }}
            role="switch"
            aria-checked={taxExempt}
            onClick={() => canOverride && setTaxExempt(!taxExempt)}
          >
            <span className={`qbp-sw ${taxExempt ? "on" : ""}`} />
            <div>
              <b>Exempt this quote from all taxes</b>
              <div className="mu">
                {taxExempt ? "On · all tax lines € 0.00 · logged" : "Off · taxes from the tax table, leg by leg"}
                {canOverride ? "" : " · Super admin, Account manager or Finance can change this"}
              </div>
            </div>
          </div>
          {taxExempt && (
            <div style={{ marginTop: 8 }}>
              <label className="f">Wording on the agreement and invoice (from Settings)</label>
              <select className="in" style={{ maxWidth: 520 }} value={exemptWording} disabled={!canOverride} onChange={(ev) => setTaxExemptWording(ev.target.value)}>
                {exemptWordings.map((w) => (
                  <option key={w}>{w}</option>
                ))}
              </select>
            </div>
          )}
          <div className="qbp-g3" style={{ marginTop: 12 }}>
            <div>
              <label className="f">Currency</label>
              <select className="in" value={currency} onChange={(ev) => setCurrency(ev.target.value as typeof currency)}>
                {["EUR", "USD", "GBP", "CHF"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="f">{optionsActive ? "Valid for" : "Valid until"}</label>
              {optionsActive ? (
                <input className="in" readOnly value={`${optionsHours} hours (Settings)`} />
              ) : (
                <input className="in" value={validUntil} placeholder={`${singleHours} hours (Settings)`} onChange={(ev) => setValidUntil(ev.target.value)} />
              )}
            </div>
            <div>
              <label className="f">{cardSurchargeMode ? "Charter on documents" : "Charter price (documents / card)"}</label>
              <input
                className="in"
                readOnly
                value={
                  cardSurchargeMode
                    ? `${money(e.docCharter)} (incl. fee margins)`
                    : `${money(charterPriceFromTransfer(total))} · bank transfer (48 h) ${money(total)}`
                }
              />
            </div>
          </div>
        </div>
        {showTaxLines && !taxExempt && <div className="card">{renderTaxesCard()}</div>}
        {hasCuratorOnQuote && canSeeMargins && (
          <div className="card">
            <h3>What the Curator sees{optLetters.length > 1 ? ` for option ${letter}` : ""}</h3>
            <div className="qbp-tw"><table className="qbp-tight">
              <thead>
                <tr>
                  <th>Item</th>
                  <th style={{ textAlign: "right" }}>Desk price</th>
                  <th style={{ textAlign: "right" }}>Your mark-up</th>
                </tr>
              </thead>
              <tbody>
                {e.breakdown
                  .filter((row) => row.item === "Charter" || row.desk > 0)
                  .map((row) => (
                    <tr key={row.item}>
                      <td>{row.item === "Passenger fees" ? "Pax fees" : row.item}</td>
                      <td style={{ textAlign: "right" }}>{money(row.desk)}</td>
                      <td style={{ textAlign: "right" }}>{row.markup === null ? <span className="mu">None · desk price</span> : money(row.markup)}</td>
                    </tr>
                  ))}
                <tr>
                  <td>
                    <b>Total</b>
                  </td>
                  <td />
                  <td style={{ textAlign: "right" }}>
                    <b>{money(e.curator)}</b>
                  </td>
                </tr>
              </tbody>
            </table></div>
            <div className="row">
              <span>Client price</span>
              <b>{money(total)}</b>
            </div>
            <div className="mu">Desk price = client price before the Curator’s mark-up. No company margin, buying price or company extra.</div>
          </div>
        )}
      </>
    );
  };

  // ---- step 7 · review and send ----
  const renderP7 = () => {
    const booking = buildQuoteBooking(null, "send");
    const doc = previewDoc === "quote" ? <QuotationDoc booking={booking} /> : <CharterAgreementDoc booking={booking} />;
    const curatorTarget = sourceRequest?.agentName || curatorName;
    const allSame = (sameAircraftOnAllLegs || displayLegs.length < 2) && extraOptions.every((o) => o.sameAircraft !== false);
    const pages = optionsActive ? optionRows.length + 2 : 2;
    const tick = (on: boolean) => (on ? "✓" : "×");
    return (
      <div className="card">
        <h2>7 · Review and send</h2>
        <div className="qbp-g2r">
          <div>
            {optionsActive && (
              <div className="row">
                <span>Recommended option</span>
                <select className="in" style={{ width: 140 }} value={recommendedOption} onChange={(ev) => setRecommendedOption(ev.target.value as OptionLetter | "")}>
                  {optionRows.map((o) => (
                    <option key={o.letter} value={o.letter}>
                      {o.letter}
                    </option>
                  ))}
                  <option value="">None</option>
                </select>
              </div>
            )}
            <div className="row">
              <span>Charter price per leg on documents</span>
              {allSame && docPricePerLeg === null ? (
                <span className="pill gr" style={{ cursor: "pointer" }} title="Click to print it anyway" onClick={() => setDocPricePerLeg(true)}>
                  Not needed · same aircraft
                </span>
              ) : (
                <span className={`pill ${docOptionsValue.showPricePerLeg ? "inf" : "gr"}`} style={{ cursor: "pointer" }} onClick={() => setDocPricePerLeg(!docOptionsValue.showPricePerLeg)}>
                  {docOptionsValue.showPricePerLeg ? (allSame ? "Shown" : "Only for options priced per leg") : "Hidden"}
                </span>
              )}
            </div>
            <div className="row">
              <span>One-line price (services)</span>
              <span className="qbp-toggle" onClick={() => setDocServicesOneLine(!docServicesOneLine)}>
                {docServicesOneLine ? "On · inside charter price, listed without prices" : "Off · services priced separately"}
              </span>
            </div>
            {!docServicesOneLine && (
              <div className="row">
                <span>Service prices on that page</span>
                <span className="qbp-toggle" onClick={() => setDocServicePrices(!docServicePrices)}>
                  {docServicePrices ? "Shown, small print" : "Hidden"}
                </span>
              </div>
            )}
            <div className="row">
              <span>Send to</span>
              <span>
                {curatorTarget ? (
                  <span className="qbp-toggle" title={curatorTarget} onClick={() => setSendToCurator(!sendToCurator)}>
                    Curator {tick(sendToCurator)}
                  </span>
                ) : null}
                {curatorTarget && !isBookingRevision ? " · " : ""}
                {!isBookingRevision && (
                  <span className="qbp-toggle" title={activeAccount?.email || "No email on the account"} onClick={() => setSendToClient(!sendToClient)}>
                    client {tick(sendToClient)}
                  </span>
                )}
                {" · "}
                <span className="qbp-toggle" title={(activeAccount as any)?.phone || "No phone on the account"} onClick={() => setSendWhatsApp(!sendWhatsApp)}>
                  WhatsApp {tick(sendWhatsApp)}
                </span>
              </span>
            </div>
          </div>
          <div>
            <div className="qbp-pdf" role="button" tabIndex={0} onClick={() => setPreviewOpen(true)} onKeyDown={(ev) => ev.key === "Enter" && setPreviewOpen(true)}>
              <b>PDF · {pages} pages</b>
              <div className="mu">
                {optionsActive
                  ? ["1 summary and comparison", ...optionRows.map((o) => `page for option ${o.letter}`), "services and terms"].join(" · ")
                  : "1 aircraft, route and price · services and terms"}
              </div>
              <div className="mu" style={{ marginTop: 4 }}>
                <span className="link">Open the preview</span>
              </div>
            </div>
          </div>
        </div>
        {!documentsAddUp && (
          <div className="note" style={{ marginTop: 12 }}>
            The document lines do not add up to the total. Check the price step before sending.
          </div>
        )}
        {isBookingRevision && (
          <div className="card" style={{ marginTop: 12, padding: "12px 14px" }}>
            <div className="mu" style={{ marginBottom: 6 }}>CHARTER AGREEMENT</div>
            <label style={{ display: "flex", gap: 8, alignItems: "flex-start", cursor: "pointer", marginBottom: 6 }}>
              <input type="radio" name="qb-new-agreement" checked={!newAgreement} onChange={() => setNewAgreement(false)} style={{ marginTop: 3 }} />
              <span>
                <b>No new agreement</b> · the signed agreement stays in force; the change goes out as{" "}
                {grandTotal > Number((sourceTrip as any)?.pricing?.totalFlightPrice || 0) + 0.005
                  ? "a revision invoice"
                  : grandTotal < Number((sourceTrip as any)?.pricing?.totalFlightPrice || 0) - 0.005
                    ? "a credit note"
                    : "a revision with no price change"}
                .
              </span>
            </label>
            <label style={{ display: "flex", gap: 8, alignItems: "flex-start", cursor: "pointer" }}>
              <input type="radio" name="qb-new-agreement" checked={newAgreement} onChange={() => setNewAgreement(true)} style={{ marginTop: 3 }} />
              <span>
                <b>Create a new charter agreement</b> · the Curator receives the signing link for the client.
              </span>
            </label>
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
          <button
            type="button"
            className="btn p"
            disabled={saving || !documentsAddUp}
            title={documentsAddUp ? undefined : "The document lines do not add up to the total"}
            onClick={() => handleCompleteQuotation("send")}
          >
            {saving ? "Saving…" : isBookingRevision ? (newAgreement ? "Save and create new agreement" : "Save booking revision") : "Send quote"}
          </button>
        </div>

        {/* Full-size copy used for the PDF (off screen) */}
        <div aria-hidden style={{ position: "fixed", left: -12000, top: 0, width: 820 }}>
          <div id="qb-pdf-export">{doc}</div>
        </div>
        {previewOpen && (
          <div style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,.6)", overflowY: "auto" }} onClick={() => setPreviewOpen(false)}>
            <div style={{ maxWidth: 860, margin: "32px auto", padding: "0 16px" }} onClick={(ev) => ev.stopPropagation()}>
              <div className="card" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10, padding: "10px 14px" }}>
                <div className="seg">
                  {(["quote", "agreement"] as const).map((d) => (
                    <button key={d} type="button" className={previewDoc === d ? "on" : ""} onClick={() => setPreviewDoc(d)}>
                      {d === "quote" ? "Quote" : "Charter agreement"}
                    </button>
                  ))}
                </div>
                <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                  <button type="button" className="btn" onClick={() => setPreviewOpen(false)}>
                    Back
                  </button>
                  <button type="button" className="btn p" disabled={downloading} onClick={() => handleDownloadPdf(booking)}>
                    {downloading ? "Making the PDF…" : "Download"}
                  </button>
                </span>
              </div>
              {doc}
            </div>
          </div>
        )}
      </div>
    );
  };

  // ---- the steps on the left, the quote and the checks on the right ----
  const railSub = (n: number): string => {
    switch (n) {
      case 1:
        return activeAccount?.name || "choose";
      case 2: {
        const started = displayLegs.some((l: any) => l.origin?.icao && l.destination?.icao);
        if (!started) return "not started";
        const stops = Array.from(new Set(displayLegs.flatMap((l: any) => [l.origin?.icao, l.destination?.icao]).filter(Boolean))).join(" · ");
        return `${stops} · ${displayLegs.map((_, i) => legPaxOf(i)).join(" / ")} pax`;
      }
      case 3:
        return `${optLetters.length} option(s)`;
      case 4:
        return engine.services.length ? `${engine.services.length} service(s)` : "none yet";
      case 5:
        return `${liveFeeRows.length} fees · ${money(passengerFeesLineAtCost)}`;
      case 6:
        return `from ${money(Math.min(...optLetters.map((k) => priceOf(k).total)))}`;
      default:
        return "";
    }
  };
  const renderRail = () => (
    <nav className="card qbp-rail">
      {QB_STAGES.map(({ n, label }) => {
        const active = n === stage;
        const issues = quoteWarnings.filter((w) => w.stage === n).length;
        const done = !active && n < stage;
        const sub = railSub(n);
        return (
          <a key={n} role="button" tabIndex={0} className={`${active ? "on" : ""} ${done ? "dn" : ""}`} onClick={() => goToStage(n)} onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && goToStage(n)}>
            <i className={issues && !active && n <= stagesSeen && !done ? "warn" : ""}>{done ? "✓" : n}</i>
            <span>
              {label}
              {sub ? <small>{sub}</small> : null}
            </span>
          </a>
        );
      })}
    </nav>
  );
  const renderQuotePanel = () => (
    <aside>
      <div className="card">
        <div className="mu">{isBookingRevision ? "BOOKING REVISION" : "QUOTE"}</div>
        <div style={{ fontSize: 18, margin: "2px 0" }}>
          <Ref value={String(isBookingRevision ? versionLabel : formattedQuoteId)} />
        </div>
        <div className="mu">
          {isBookingRevision ? "Revision of the booked trip" : optionsActive ? `Options quote · valid ${optionsHours} h after sending` : `Single quote · valid until ${validUntil || `${singleHours} h after sending`}`}
        </div>
        {optLetters.map((k) => (
          <div className="row" key={k}>
            <span>{optLetters.length > 1 ? `Option ${k}` : "Client total"}</span>
            <b>{money(priceOf(k).total)}</b>
          </div>
        ))}
        {canSeeMargins && (
          <details style={{ marginTop: 8 }}>
            <summary className="link" style={{ fontSize: 12 }}>
              Internal figures
            </summary>
            {optLetters.map((k) => {
              const { e } = priceOf(k);
              return (
                <div className="mu" style={{ marginTop: 6 }} key={k}>
                  {optLetters.length > 1 ? <b>{k} · </b> : null}cost {money(r2(e.charter.buying + e.feeCost + e.svcBuying))} · company {money(e.company)} · Curator {money(e.curator)}
                </div>
              );
            })}
          </details>
        )}
      </div>
      <div className="card">
        <h3>Checks</h3>
        {quoteWarnings.length === 0 ? (
          <div className="mu" style={{ marginTop: 6 }}>
            Nothing to fix
          </div>
        ) : (
          quoteWarnings.map((w, i) => (
            <div className="row" key={`${w.stage}-${i}`}>
              <span className="s">{w.text}</span>
              {w.addAccount ? (
                <span className="link" onClick={addRequestClientToAccounts} title="Save this client in Accounts and select it">
                  {addingAccount ? "Adding…" : "Add to accounts"}
                </span>
              ) : (
                <span className="link" onClick={() => goToStage(w.stage)}>
                  Fix
                </span>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
  const nextLabel = QB_STAGES[stage] ? QB_STAGES[stage].label : "";

  // Revising: wait for the version being revised instead of showing a blank builder
  if (effectiveReviseId && !sourceTrip) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
        {isBookingsLoading || bookings.length === 0 ? (
          "Loading the quote to revise…"
        ) : (
          <>
            The quote <span className="font-mono">{effectiveReviseId}</span> could not be found.{" "}
            <Link href="/quotes" className="text-blue-600 hover:underline">
              Back to quotes
            </Link>
          </>
        )}
      </div>
    );
  }

  // ====================================================
  // VIEW: AIRCRAFT PHOTOS PICKER (SCREEN 3)
  // ====================================================
  if (isPhotoPickerOpen) {
    // Aircraft photos page: one aircraft at a time (an option's legs, or one leg when legs differ)
    const scopeOpt = photoScope.opt === "A" || optB(photoScope.opt) ? photoScope.opt : "A";
    const scopeO = scopeOpt === "A" ? null : optB(scopeOpt);
    const perLegHere = scopeO ? scopeO.sameAircraft === false : !(sameAircraftOnAllLegs || displayLegs.length < 2);
    const scope: PhotoScope = { opt: scopeOpt, leg: perLegHere ? Math.min(Math.max(0, photoScope.leg ?? 0), Math.max(0, displayLegs.length - 1)) : null };
    const v = photoView(scope);
    const tabs: { scope: PhotoScope; label: string }[] = perLegHere
      ? displayLegs.map((l: any, i) => {
          const name = scopeO ? scopeO.legs?.[i]?.aircraftName : l.aircraft?.name;
          return { scope: { opt: scopeOpt, leg: i }, label: `Leg ${i + 1}${name ? ` · ${name}` : ""}` };
        })
      : [];
    const ac: any = v.aircraft || {};
    const fileShots = [
      ac.imageExterior ? { src: String(ac.imageExterior), label: `${ac.name || "Aircraft"} · exterior` } : null,
      ac.imageInterior ? { src: String(ac.imageInterior), label: `${ac.name || "Aircraft"} · cabin` } : null,
      ...(Array.isArray(ac.gallery) ? ac.gallery.filter(Boolean).map((g: any, k: number) => ({ src: String(g.url || g), label: `${ac.name || "Aircraft"} · photo ${k + 1}` })) : [])
    ].filter((x): x is { src: string; label: string } => Boolean(x && x.src && !x.src.startsWith("__")));
    const tile = (src: string, label: string, actions: React.ReactNode, big = false) => (
      <div style={{ width: big ? 260 : 180 }} key={label + src}>
        <div
          style={{
            height: big ? 160 : 112,
            borderRadius: 8,
            background: src && !src.startsWith("__") ? `#dfe4ea url("${src}") center/cover no-repeat` : "#fff",
            border: `1px ${src ? "solid" : "dashed"} #c8cdd3`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#7a838d",
            fontSize: 12
          }}
        >
          {src ? "" : "No photo"}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 6, alignItems: "baseline" }}>
          <b style={{ fontSize: 13 }}>{label}</b>
          <span className="mu" style={{ display: "flex", gap: 8 }}>
            {actions}
          </span>
        </div>
      </div>
    );
    const isUsed = (src: string) => src === v.ext || src === v.cab || v.extras.some((x) => x.url === src);
    return (
      <div
        tabIndex={0}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData?.items || [])
            .filter((it) => it.type.startsWith("image/"))
            .map((it) => it.getAsFile())
            .filter((f): f is File => Boolean(f));
          if (files.length) addPhotoFiles(files, scope);
        }}
        style={{ outline: "none" }}
      >
        <input
          type="file"
          ref={fileInputRef}
          accept="image/*"
          multiple
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) addPhotoFiles(e.target.files, scope);
            e.target.value = "";
          }}
          className="hidden"
        />
        <div className="ph qbp-ph">
          <div>
            <div className="mu">Quotes / {effectiveReviseId ? "Revise" : "New quote"} / Aircraft photos</div>
            <h1>Aircraft photos</h1>
            <div className="s">
              {v.title}
              {ac.name ? ` · ${ac.name}` : " · no aircraft chosen yet"} · printed on the quote, agreement and flight brief
            </div>
          </div>
          <div className="acts">
            <button type="button" className="btn" onClick={() => fileInputRef.current?.click()}>
              Upload photos
            </button>
            <button type="button" className="btn p" onClick={() => setIsPhotoPickerOpen(false)}>
              Done · back to the quote
            </button>
          </div>
        </div>

        <div className="qbp-main" style={{ maxWidth: 1100 }}>
          {tabs.length > 1 && (
            <div className="tabs" style={{ marginBottom: 12 }}>
              {tabs.map((t) => (
                <a key={t.label} className={t.scope.leg === scope.leg ? "on" : ""} onClick={() => setPhotoScope(t.scope)}>
                  {t.label}
                </a>
              ))}
            </div>
          )}
          <div className="card">
            <h2>Printed on the documents{perLegHere && scope.leg !== null ? ` · leg ${scope.leg + 1} only` : ""}</h2>
            <div className="mu" style={{ marginBottom: 10 }}>
              {perLegHere
                ? "Each leg has its own aircraft, so these photos are for this leg only. The other legs keep theirs."
                : "Exterior and cabin are the standard two. Extra photos print only when added."}{" "}
              Click replace to choose a new photo.
            </div>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {tile(
                v.ext,
                "Exterior",
                <>
                  <span className="link" onClick={() => pickPhoto("exterior", scope)}>
                    replace
                  </span>
                  {v.extCustom && (
                    <span className="link" onClick={v.resetExt}>
                      reset
                    </span>
                  )}
                </>,
                true
              )}
              {tile(
                v.cab,
                "Cabin",
                <>
                  <span className="link" onClick={() => pickPhoto("cabin", scope)}>
                    replace
                  </span>
                  {v.cabCustom && (
                    <span className="link" onClick={v.resetCab}>
                      reset
                    </span>
                  )}
                </>,
                true
              )}
            </div>
            <h3 style={{ marginTop: 18 }}>Extra photos · {v.extras.length}</h3>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
              {v.extras.map((ph, i) =>
                tile(
                  ph.url,
                  `Photo ${i + 1}`,
                  <>
                    <span className="link" title="Use as the exterior photo" onClick={() => v.setExt(ph.url)}>
                      exterior
                    </span>
                    <span className="link" title="Use as the cabin photo" onClick={() => v.setCab(ph.url)}>
                      cabin
                    </span>
                    <span className="link" style={{ color: "var(--red)" }} onClick={() => v.removeExtra(ph.id)}>
                      remove
                    </span>
                  </>
                )
              )}
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => e.key === "Enter" && fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files?.length) addPhotoFiles(e.dataTransfer.files, scope);
                }}
                style={{ width: 180, height: 112, borderRadius: 8, border: "1px dashed #c8cdd3", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", cursor: "pointer", padding: 10 }}
                className="mu"
              >
                + Add photos
                <br />
                drop files here or paste
              </div>
            </div>
          </div>

          <div className="card">
            <h2>From the aircraft file{ac.name ? ` · ${ac.name}` : ""}</h2>
            {fileShots.length === 0 ? (
              <div className="mu">{ac.name ? "This aircraft has no photos on file. Upload the operator’s photos above." : "Choose the aircraft first."}</div>
            ) : (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                {fileShots.map((f) =>
                  tile(
                    f.src,
                    f.label,
                    <>
                      <span className="link" onClick={() => v.setExt(f.src)}>
                        exterior
                      </span>
                      <span className="link" onClick={() => v.setCab(f.src)}>
                        cabin
                      </span>
                      {!isUsed(f.src) && (
                        <span className="link" onClick={() => v.addExtras([f.src])}>
                          extra
                        </span>
                      )}
                    </>
                  )
                )}
              </div>
            )}
          </div>
          <input ref={extraPhotoRef} type="file" accept="image/*" hidden onChange={onPhotoPicked} />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Page header (prototype builder): breadcrumb, title with the quote number, where it was built from, Cancel and Save draft */}
      <div className="ph qbp-ph">
        <div>
          <div className="mu">{isBookingRevision ? "Bookings" : "Quotes"} / {effectiveReviseId ? (isBookingRevision ? "Revise booking" : "Revise quote") : "New quote"}</div>
          <h1>
            {effectiveReviseId ? (isBookingRevision ? "Revise booking" : "Revise quote") : "New quote"}{" "}
            <Ref value={String(isBookingRevision ? versionLabel : formattedQuoteId)} style={{ fontSize: 26 }} />
          </h1>
          <div className="s">
            {sourceRequest ? (
              <>
                Built from <Ref value={String(sourceRequest.requestNumber || sourceRequest.id)} />
                {[curatorName || sourceRequest.agentName || "", activeAccount?.name || sourceRequest.companyName || sourceRequest.clientName || ""]
                  .filter(Boolean)
                  .map((x) => ` · ${x}`)
                  .join("")}
              </>
            ) : effectiveReviseId ? (
              ["From the current version", curatorName, activeAccount?.name].filter(Boolean).join(" · ")
            ) : (
              "New quote · no request · choose the client and Curator (or none) in step 1"
            )}
          </div>
        </div>
        <div className="acts">
          <Link href={isBookingRevision ? `/trips/${rootId}/revisions` : "/quotes"} className="btn">
            Cancel
          </Link>
          {!isBookingRevision && (
            <button type="button" className="btn" disabled={saving} onClick={() => handleCompleteQuotation("draft")}>
              Save draft
            </button>
          )}
        </div>
      </div>

      {/* Guided booking revision: what happens when you save (build pack §7 F9) */}
      {revisionEffect && (
        <div className="mb-5 bg-amber-50 border border-amber-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4">
          <div>
            <div className="text-[13px] font-bold text-amber-900">
              Changing: {revisionEffect.title} ·{" "}
              <Link href={`/bookings/${encodeURIComponent(String(reviseTripId || ""))}/revise`} className="font-semibold underline">
                choose another change
              </Link>
            </div>
            <div className="text-[13px] text-amber-900 mt-1">What happens when you save:</div>
            <ul className="m-0 mt-1 pl-5 text-[13px] text-amber-900 space-y-0.5">
              {revisionEffect.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            {searchParams.get("cancel") && (
              <div className="text-[13px] text-amber-900 mt-2 font-semibold">
                To cancel “{searchParams.get("cancel")}”: remove it under Services, then save the revision.
              </div>
            )}
          </div>
          {revisionEffect.recheck && (
            <label className="flex items-start gap-2 text-[13px] text-amber-900 font-semibold max-w-[260px] cursor-pointer">
              <input type="checkbox" checked={operatorRechecked} onChange={(e) => setOperatorRechecked(e.target.checked)} className="mt-0.5" />
              The operator has rechecked and confirmed this change
            </label>
          )}
        </div>
      )}

      {/* Staged layout: steps on the left, the current stage, the running total on the right */}
      <div className="qbp-lay">
        {renderRail()}
        <div className="min-w-0 qbp-main">
          {stage === 1 && renderP1()}
          {stage === 2 && renderP2()}
          {stage === 3 && renderP3()}
          {stage === 4 && renderP4()}
          {stage === 5 && renderP5()}
          {stage === 6 && renderP6()}
          {stage === 7 && renderP7()}
          <div className="qbp-nav">
            <button type="button" className="btn" onClick={() => goToStage(stage - 1)} disabled={stage === 1}>
              Back
            </button>
            {stage < 7 && (
              <button type="button" className="btn p" onClick={() => goToStage(stage + 1)}>
                Continue · {nextLabel}
              </button>
            )}
          </div>
        </div>
        {renderQuotePanel()}
      </div>
    </div>
  );
}
