"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import {
  Booking,
  BookingStatus,
  UserRole,
  UserRecord,
  AgentRequest,
  ClientRecord,
  RequestStatus,
  FlightLeg,
  OperatorRecord,
  AuditLogEntry,
  Notification,
  SourcingOption,
  RequestMessage,
  TripType,
  Aircraft,
  Airport,
  OperatorDetails,
  ClientDetails,
  PricingBreakdown,
  AdditionalServices,
  DispatchChecklistStep,
  TokenTransaction,
  AppMessage,
  MessageAttachment,
  AccountRecord,
  ContactRecord,
  AppSettings,
  RequestLegItem
} from "@/types/aviation";
import { initialSettings } from "@/data/initialSettings";
import { initialBookings, defaultOperator } from "@/data/initialBookings";
import { initialClients } from "@/data/clients";
import { initialAccounts } from "@/data/accounts";
import { setDocAccounts } from "@/lib/documentData";
import { initialContacts } from "@/data/contacts";
import { initialAgentRequests } from "@/data/initialRequests";
import { initialMessages } from "@/data/initialMessages";
import { fleetData } from "@/data/fleet";
import { findAirportByCode } from "@/data/airports";
import { calculatePricing, calculateDistanceNm, estimateFlightTimeMinutes, formatFlightTime } from "@/lib/pricingCalculator";
import { toast } from "@/components/ui/Toaster";
import { api } from "@/lib/api";
import { getQuoteIterationGroupKey } from "@/lib/quoteIterations";
import { extractFeToken } from "@/lib/idGenerator";
import { personFullName } from "@/lib/personName";

export type DocumentType = "quotation" | "invoice" | "flight_brief" | "charter_agreement" | "passenger_manifest" | "credit_note" | "credit_note_summary" | "balance_statement";

export interface UserProfile {
  id?: string;
  /** The password was set by someone else: the user must choose their own before using the app */
  mustChangePassword?: boolean;
  /** Email copies of bell notifications (build pack §10) */
  notifyEmail?: boolean;
  name: string;
  email: string;
  role: UserRole;
  title: string;
  phone?: string;
  company?: string;
  location?: string;
  bio?: string;
  tokens?: number;
  tokenTier?: "free" | "standard" | "pro" | "enterprise";
  subscriptionStatus?: "none" | "active" | "expired";
  subscriptionExpiresAt?: string;
  notificationPreferences?: {
    emailAlerts?: boolean;
    flightUpdates?: boolean;
    tokenAlerts?: boolean;
    marketing?: boolean;
  };
  tokenTransactions?: TokenTransaction[];
}

export const initialUsers: UserRecord[] = [
  {
    id: "usr-superadmin",
    name: "Maximilian von Bern",
    email: "superadmin@orbelo.com",
    role: "super_admin",
    isActive: true,
    title: "Chief Executive Officer & Super Admin",
    lastLogin: "Just now",
    createdAt: "2026-01-01T00:00:00Z"
  },
  {
    id: "usr-admin",
    name: "Capt. Alexander Vance",
    email: "admin@orbelo.com",
    role: "admin",
    isActive: true,
    title: "Flight Operations Director",
    lastLogin: "2 hours ago",
    createdAt: "2026-01-05T00:00:00Z"
  },
  {
    id: "usr-finance",
    name: "Elena Rostova",
    email: "finance@orbelo.com",
    role: "finance",
    isActive: true,
    title: "Chief Financial Officer",
    lastLogin: "Yesterday",
    createdAt: "2026-01-10T00:00:00Z"
  },
  {
    id: "usr-ops",
    name: "David Schneider",
    email: "ops@orbelo.com",
    role: "operations",
    isActive: true,
    title: "Flight Dispatch & OCC",
    lastLogin: "3 hours ago",
    createdAt: "2026-01-12T00:00:00Z"
  },
  {
    id: "usr-agent",
    name: "Marcus Vance",
    email: "agent@orbelo.com",
    role: "agent",
    isActive: true,
    title: "Executive Charter Broker",
    phone: "+44 20 7946 0912",
    company: "Vance Luxury Charters Ltd",
    location: "London, Mayfair, United Kingdom",
    bio: "Senior Charter Broker with 12+ years experience in VIP executive aviation, heavy jets, and transatlantic routing.",
    tokens: 11,
    tokenTier: "standard",
    subscriptionStatus: "active",
    subscriptionExpiresAt: "2026-12-31T23:59:59Z",
    lastLogin: "1 hour ago",
    createdAt: "2026-02-01T00:00:00Z"
  },
  {
    id: "usr-agent2",
    name: "Sophia Laurent",
    email: "sophia@orbelo.com",
    role: "agent",
    isActive: true,
    title: "Senior Charter Broker",
    phone: "+33 4 93 39 00 00",
    company: "Laurent Aviation Advisory",
    location: "Geneva / Monaco",
    bio: "Specializing in seasonal Mediterranean & Alpine ski charter logistics for family offices and HNWI clientele.",
    tokens: 2000,
    tokenTier: "standard",
    subscriptionStatus: "active",
    subscriptionExpiresAt: "2026-12-31T23:59:59Z",
    lastLogin: "4 days ago",
    createdAt: "2026-02-15T00:00:00Z"
  }
];

export const initialOperators: OperatorRecord[] = [
  {
    id: "op-1",
    legalName: "VistaJet Aviation Malta Ltd",
    tradingName: "VistaJet",
    aocNumber: "MT-03",
    aocAuthority: "TM-CAD (Transport Malta)",
    aocExpiry: "2027-11-30",
    baseIcao: "LMML",
    salesContact: "Hélène de Courcy",
    salesEmail: "charter@vistajet.com",
    opsPhone: "+356 2125 6000",
    opsEmail: "ops@vistajet.com",
    status: "approved",
    insuranceExpiry: "2027-05-15",
    safetyRating: "ARGUS Platinum",
    safetyRatingProvider: "ARGUS International",
    notes: "Preferred heavy and ultra-long range fleet operator. Global coverage guaranteed.",
    qualificationChecklist: [
      { id: "doc-1", docType: "Air Operator Certificate (AOC)", status: "pass", expiryDate: "2027-11-30" },
      { id: "doc-2", docType: "Aircraft registered on AOC", status: "pass" },
      { id: "doc-3", docType: "Certificate of Airworthiness (ARC)", status: "pass", expiryDate: "2027-04-10" },
      { id: "doc-4", docType: "Third Party & Passenger Liability Insurance", status: "pass", expiryDate: "2027-05-15" },
      { id: "doc-5", docType: "Independent Safety Audit Rating", status: "pass", notes: "ARGUS Platinum certified" },
      { id: "doc-6", docType: "Crew Licensing, Medicals & Recurrent Training", status: "pass" },
      { id: "doc-7", docType: "24/7 Operations Control Center (OCC)", status: "pass" },
      { id: "doc-8", docType: "No Sub-Charter without Prior Consent Clause", status: "pass" },
      { id: "doc-9", docType: "Master Charter Broker Agreement Signed", status: "pass" }
    ],
    createdAt: "2026-01-15T09:00:00Z"
  },
  {
    id: "op-2",
    legalName: "Zenith Executive Aviation Ltd",
    tradingName: "Zenith Aviation",
    aocNumber: "UK-AOC-7482",
    aocAuthority: "Civil Aviation Authority (UK CAA)",
    aocExpiry: "2027-11-20",
    baseIcao: "EGKB",
    salesContact: "Jonathan Sterling",
    salesEmail: "charter@zenithaviation.co.uk",
    opsPhone: "+44 1959 578 400",
    opsEmail: "dispatch@zenithaviation.co.uk",
    status: "approved_with_conditions",
    insuranceExpiry: "2027-04-15",
    safetyRating: "IS-BAO Stage 3",
    safetyRatingProvider: "IBAC",
    notes: "Approved for light and midsize jet operations. Continuous airworthiness verified.",
    qualificationChecklist: [
      { id: "doc-1", docType: "Air Operator Certificate (AOC)", status: "pass", expiryDate: "2026-11-20" },
      { id: "doc-2", docType: "Aircraft registered on AOC", status: "pass" },
      { id: "doc-3", docType: "Certificate of Airworthiness (ARC)", status: "pass", expiryDate: "2027-02-18" },
      { id: "doc-4", docType: "Third Party & Passenger Liability Insurance", status: "pending", expiryDate: "2026-11-28", notes: "Renewal policy pending receipt" },
      { id: "doc-5", docType: "Independent Safety Audit Rating", status: "pass", notes: "IS-BAO Stage 3 verified" },
      { id: "doc-6", docType: "Crew Licensing, Medicals & Recurrent Training", status: "pass" },
      { id: "doc-7", docType: "24/7 Operations Control Center (OCC)", status: "pass" },
      { id: "doc-8", docType: "No Sub-Charter without Prior Consent Clause", status: "pass" },
      { id: "doc-9", docType: "Master Charter Broker Agreement Signed", status: "pass" }
    ],
    createdAt: "2026-02-10T11:30:00Z"
  },
  {
    id: "op-3",
    legalName: "Alpine Jet Services SAS",
    tradingName: "Alpine Jet Services",
    aocNumber: "FR.AOC.0842",
    aocAuthority: "DGAC (France)",
    aocExpiry: "2026-10-30",
    baseIcao: "LFLB",
    salesContact: "Jean-Philippe Moreau",
    salesEmail: "charter@alpinejet.fr",
    opsPhone: "+33 479 544 200",
    opsEmail: "dispatch@alpinejet.fr",
    status: "pending",
    insuranceExpiry: "2026-10-31",
    safetyRating: "Wyvern Registered",
    safetyRatingProvider: "Wyvern Wingman",
    notes: "Awaiting updated AOC renewal paperwork and signed broker agreement.",
    qualificationChecklist: [
      { id: "doc-1", docType: "Air Operator Certificate (AOC)", status: "pending", expiryDate: "2026-10-30" },
      { id: "doc-2", docType: "Aircraft registered on AOC", status: "pass" },
      { id: "doc-3", docType: "Certificate of Airworthiness (ARC)", status: "pass", expiryDate: "2027-01-15" },
      { id: "doc-4", docType: "Third Party & Passenger Liability Insurance", status: "pending", expiryDate: "2026-10-31" },
      { id: "doc-5", docType: "Independent Safety Audit Rating", status: "pass" },
      { id: "doc-6", docType: "Crew Licensing, Medicals & Recurrent Training", status: "pass" },
      { id: "doc-7", docType: "24/7 Operations Control Center (OCC)", status: "pass" },
      { id: "doc-8", docType: "No Sub-Charter without Prior Consent Clause", status: "pending" },
      { id: "doc-9", docType: "Master Charter Broker Agreement Signed", status: "pending" }
    ],
    createdAt: "2026-09-01T14:15:00Z"
  }
];

export const initialNotifications: Notification[] = [];

export const initialAuditLog: AuditLogEntry[] = [];

export const formatAuditDetails = (details: any): string => {
  if (details === null || details === undefined) return "Activity recorded";
  if (typeof details === "string") return details;
  if (typeof details === "object") {
    try {
      if (details.tripNumber || details.status || details.clientName) {
        return [
          details.tripNumber ? `Trip: ${details.tripNumber}` : null,
          details.status ? `Status: ${details.status}` : null,
          details.clientName ? `Client: ${details.clientName}` : null,
        ].filter(Boolean).join(" • ");
      }
      if (details.oldStatus && details.newStatus) {
        return `Status updated from '${details.oldStatus}' to '${details.newStatus}'`;
      }
      if (details.email) {
        return `Authentication event for ${details.email}`;
      }
      return JSON.stringify(details);
    } catch {
      return String(details);
    }
  }
  return String(details);
};

export const normalizeAuditLogEntry = (a: any): AuditLogEntry => {
  let ts = String(a?.timestamp || "");
  if (ts.includes("T")) {
    ts = ts.replace("T", " ").substring(0, 19);
  }

  return {
    id: String(a?.id || a?._id || `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`),
    timestamp: ts || new Date().toISOString().replace("T", " ").substring(0, 19),
    userEmail: String(a?.userEmail || "system@orbelo.com"),
    userName: String(a?.userName || "System"),
    action: String(a?.action || "ACTIVITY"),
    entityType: String(a?.entityType || "General"),
    entityId: String(a?.entityId || "—"),
    details: formatAuditDetails(a?.details),
  };
};

export const getRoleDefaultNav = (targetRole: UserRole): string => {
  switch (targetRole) {
    case "super_admin":
      return "overview";
    case "admin":
      return "bookings";
    case "finance":
      return "payments";
    case "operations":
      return "overview";
    case "agent":
      return "my_requests";
    default:
      return "bookings";
  }
};

export const resolveAircraft = (rawAircraft: any): Aircraft => {
  const defaultJet = fleetData[0];
  if (!rawAircraft || typeof rawAircraft !== "object") return defaultJet;
  const match = fleetData.find(
    (f) =>
      f.id === rawAircraft.id ||
      f.name?.toLowerCase() === rawAircraft.name?.toLowerCase()
  );
  return {
    ...(match || defaultJet),
    ...rawAircraft,
    registration: rawAircraft.registration || match?.registration || "OE-FFB",
    categoryLabel: rawAircraft.categoryLabel || match?.categoryLabel || (rawAircraft.category ? String(rawAircraft.category).toUpperCase() : "Entry Level"),
    passengers: Number(rawAircraft.passengers || match?.passengers || 4),
    range: Number(rawAircraft.range || match?.range || 1200),
    pricePerHour: Number(rawAircraft.pricePerHour || match?.pricePerHour || 2450),
    toilette: rawAircraft.toilette !== undefined ? Boolean(rawAircraft.toilette) : (match?.toilette ?? true),
    smokingCabin: rawAircraft.smokingCabin !== undefined ? Boolean(rawAircraft.smokingCabin) : (match?.smokingCabin ?? false),
    imageExterior: rawAircraft.imageExterior || match?.imageExterior || defaultJet.imageExterior,
    imageInterior: rawAircraft.imageInterior || match?.imageInterior || defaultJet.imageInterior,
    images: Array.isArray(rawAircraft.images) && rawAircraft.images.length > 0 ? rawAircraft.images : (match?.images || defaultJet.images || []),
  };
};

export const normalizeBooking = (b: any): Booking => {
  const id = String(b?.id || b?._id || "");
  const tripNumber = String(b?.tripNumber || "");
  const tripId = String(b?.tripId || "");
  const isBooked = Boolean(
    b?.isBooked || ["confirmed", "dispatched", "in_flight", "completed"].includes(b?.status)
  );
  const quoteVersion = Number(b?.quoteVersion || 1);
  const quoteId = String(b?.quoteId || b?.quoteReference || "");
  const quoteGroupId = b?.quoteGroupId ? String(b.quoteGroupId) : undefined;
  const bookingRevisionId = String(b?.bookingRevisionId || "");
  
  // Resolve aircraft
  const aircraft = resolveAircraft(b?.aircraft);

  // Resolve client
  const client: ClientDetails = {
    fullName: String(b?.client?.fullName || "Private Client"),
    companyName: b?.client?.companyName ? String(b.client.companyName) : undefined,
    streetAddress: String(b?.client?.streetAddress || b?.client?.address || "3606 Enterprise Ave"),
    cityPostalCountry: String(b?.client?.cityPostalCountry || "FL-34104 Naples, United States"),
    phone: String(b?.client?.phone || "+1 239 555 0192"),
    email: String(b?.client?.email || "client@orbelo.com"),
    vatNumber: b?.client?.vatNumber ? String(b.client.vatNumber) : undefined,
    accountNumber: String(b?.client?.accountNumber || b?.accountNumber || "ACC-21737"),
    isHandledByPa: b?.client?.isHandledByPa ?? b?.isHandledByPa,
    paName: b?.client?.paName || b?.paName,
    paEmail: b?.client?.paEmail || b?.paEmail,
    paPhone: b?.client?.paPhone || b?.paPhone,
  };

  // Resolve operator
  const operator: OperatorDetails = {
    ...defaultOperator,
    ...(b?.operator || {}),
  };

  // Resolve legs
  let legs: FlightLeg[] = [];
  if (Array.isArray(b?.legs) && b.legs.length > 0) {
    legs = b.legs.map((leg: any, idx: number): FlightLeg => {
      const fromCode = leg?.origin?.icao || leg?.fromIcao || leg?.from || "LSGG";
      const toCode = leg?.destination?.icao || leg?.toIcao || leg?.to || "LIMJ";
      
      const originAirport: Airport = (leg?.origin && leg.origin.icao && leg.origin.id)
        ? leg.origin
        : (findAirportByCode(fromCode) || {
            id: `apt-${fromCode.toLowerCase()}`,
            icao: String(leg?.origin?.icao || fromCode).toUpperCase(),
            iata: leg?.origin?.iata || fromCode.slice(-3).toUpperCase(),
            name: leg?.origin?.name || leg?.from || `${fromCode} Airport`,
            city: leg?.origin?.city || leg?.from || fromCode,
            country: leg?.origin?.country || "Europe",
            coordinates: { lat: 46.2381, lng: 6.1089 }
          });

      const destAirport: Airport = (leg?.destination && leg.destination.icao && leg.destination.id)
        ? leg.destination
        : (findAirportByCode(toCode) || {
            id: `apt-${toCode.toLowerCase()}`,
            icao: String(leg?.destination?.icao || toCode).toUpperCase(),
            iata: leg?.destination?.iata || toCode.slice(-3).toUpperCase(),
            name: leg?.destination?.name || leg?.to || `${toCode} Airport`,
            city: leg?.destination?.city || leg?.to || toCode,
            country: leg?.destination?.country || "Europe",
            coordinates: { lat: 44.4133, lng: 8.8375 }
          });

      return {
        // Keep every saved leg field (crew, brief contact, weapons, opening-hours override, edit marks…)
        ...(leg || {}),
        legNumber: Number(leg?.legNumber || idx + 1),
        flightDate: String(leg?.flightDate || leg?.departureDate || "2026-10-22"),
        origin: originAirport,
        destination: destAirport,
        departureTimeLocal: String(leg?.departureTimeLocal || leg?.departureTime || "10:00"),
        arrivalTimeLocal: String(leg?.arrivalTimeLocal || "11:15"),
        flightTimeFormatted: String(
          leg?.flightTimeFormatted ||
          (leg?.flightTimeMinutes ? `${Math.floor(leg.flightTimeMinutes / 60)}h ${leg.flightTimeMinutes % 60}m` : "1h 15m")
        ),
        paxCount: Number(leg?.paxCount || 2),
        // Registration and flight number come from the operator; empty until entered (never sample values)
        flightNumber: /^PEA501$/i.test(String(leg?.flightNumber || "")) ? "" : String(leg?.flightNumber || ""),
        aircraftRegistration: /^OE-FFB$/i.test(String(leg?.aircraftRegistration || "")) ? "" : String(leg?.aircraftRegistration || ""),
        aircraftType: leg?.aircraftType ? String(leg.aircraftType) : undefined,
        crew: Array.isArray(leg?.crew) ? leg.crew : [],
        passengers: Array.isArray(leg?.passengers) ? leg.passengers : [],
        departureHandling: leg?.departureHandling || {
          name: "Jet Aviation Handling",
          airportCode: originAirport.icao,
          phone: "+41 22 929 7272",
          email: "dispatch@jetaviation.com"
        },
        arrivalHandling: leg?.arrivalHandling || {
          name: "Signature Flight Support",
          airportCode: destAirport.icao,
          phone: "+39 010 601 5401",
          email: "dispatch@signatureflight.com"
        },
        distanceNm: leg?.distanceNm,
        pets: leg?.pets,
        luggage: leg?.luggage,
      };
    });
  } else {
    // Default fallback leg
    const origin = findAirportByCode("LSGG") || {
      icao: "LSGG",
      iata: "GVA",
      name: "Geneva Airport",
      city: "Geneva",
      country: "Switzerland",
      coordinates: [46.2381, 6.1089]
    };
    const destination = findAirportByCode("LIMJ") || {
      icao: "LIMJ",
      iata: "GOA",
      name: "Genoa Cristoforo Colombo",
      city: "Genoa",
      country: "Italy",
      coordinates: [44.4133, 8.8375]
    };
    legs = [
      {
        legNumber: 1,
        flightDate: "2026-10-22",
        origin,
        destination,
        departureTimeLocal: "10:00",
        arrivalTimeLocal: "11:15",
        flightTimeFormatted: "1h 15m",
        paxCount: 2,
        flightNumber: "",
        aircraftRegistration: "",
        crew: [],
        passengers: [],
        departureHandling: {
          name: "Jet Aviation Handling",
          airportCode: "LSGG",
          phone: "+41 22 929 7272",
          email: "dispatch@jetaviation.com"
        },
        arrivalHandling: {
          name: "Signature Flight Support",
          airportCode: "LIMJ",
          phone: "+39 010 601 5401",
          email: "dispatch@signatureflight.com"
        }
      }
    ];
  }

  // Resolve pricing
  const pricing: PricingBreakdown = {
    // operatorCost, companyMargin, agentCommission… are kept as saved
    ...(b?.pricing || {}),
    flightPrice: Number(b?.pricing?.flightPrice ?? b?.pricing?.baseCharterCost ?? 12500),
    airportFees: Number(b?.pricing?.airportFees ?? b?.pricing?.landingFees ?? 850),
    passengerFees: Number(b?.pricing?.passengerFees ?? 220),
    dayOfWeekDiscount: Number(b?.pricing?.dayOfWeekDiscount ?? 0),
    inboundPassengerTax: Number(b?.pricing?.inboundPassengerTax ?? 0),
    outboundPassengerTax: Number(b?.pricing?.outboundPassengerTax ?? 0),
    additionalServicesTotal: Number(b?.pricing?.additionalServicesTotal ?? b?.pricing?.additionalServicesCost ?? 0),
    subtotal: Number(b?.pricing?.subtotal ?? b?.pricing?.totalBeforeTax ?? 13570),
    vatRate: Number(b?.pricing?.vatRate ?? 0),
    vatAmount: Number(b?.pricing?.vatAmount ?? 0),
    totalFlightPrice: Number(b?.pricing?.totalFlightPrice ?? b?.pricing?.totalAmount ?? b?.pricing?.grandTotal ?? 13570),
    currency: (b?.pricing?.currency || "EUR") as any,
  };

  // Resolve services
  const services: AdditionalServices = {
    ...(b?.services || {}),
    limousineService: Boolean(b?.services?.limousineService),
    luxuryCarRental: Boolean(b?.services?.luxuryCarRental),
    helicopterService: Boolean(b?.services?.helicopterService),
    vipCateringDetails: b?.services?.vipCateringDetails || b?.services?.cateringDetails || "",
    deicingInsurance: b?.services?.deicingInsurance || "none",
    deicingCostPerLeg: Number(b?.services?.deicingCostPerLeg || 0),
    carbonOffset: b?.services?.carbonOffset || "neutral",
    carbonOffsetRatePerHour: Number(b?.services?.carbonOffsetRatePerHour || 33),
    cancellationInsurance: Boolean(b?.services?.cancellationInsurance),
    customRequests: b?.services?.customRequests || ""
  };

  // Resolve checklist
  let checklist: DispatchChecklistStep[] = [];
  if (Array.isArray(b?.checklist) && b.checklist.length > 0) {
    checklist = b.checklist.map((c: any, idx: number): DispatchChecklistStep => ({
      id: String(c.id || `cl-${idx + 1}`),
      label: String(c.label || "Checklist step"),
      category: c.category || "pre_flight",
      isCompleted: c.isCompleted !== undefined ? Boolean(c.isCompleted) : Boolean(c.completed),
      completedAt: c.completedAt ? String(c.completedAt) : undefined,
      completedBy: c.completedBy ? String(c.completedBy) : undefined,
      notes: c.notes || "",
      requiredForDispatch: c.requiredForDispatch !== undefined ? Boolean(c.requiredForDispatch) : true
    }));
  } else {
    checklist = [
      { id: "cl-1", label: "Client passport / ID verified", category: "passengers", isCompleted: true, requiredForDispatch: true },
      { id: "cl-2", label: "Passenger manifest submitted", category: "passengers", isCompleted: true, requiredForDispatch: true },
      { id: "cl-3", label: "Flight plan filed with ATC", category: "aircraft", isCompleted: true, requiredForDispatch: true },
      { id: "cl-4", label: "Handling agents confirmed at origin", category: "ground", isCompleted: true, requiredForDispatch: true },
      { id: "cl-5", label: "Handling agents confirmed at destination", category: "ground", isCompleted: true, requiredForDispatch: true },
      { id: "cl-6", label: "Charter agreement signed", category: "permits", isCompleted: true, requiredForDispatch: true },
      { id: "cl-7", label: "Payment verified by Finance", category: "finance", isCompleted: true, requiredForDispatch: true },
      { id: "cl-8", label: "Crew briefing completed", category: "crew", isCompleted: true, requiredForDispatch: true },
      { id: "cl-9", label: "Operator AOC checked & valid", category: "safety", isCompleted: true, requiredForDispatch: true }
    ];
  }

  return {
    // Keep every saved field the app knows about (pets, trip services, client roles, operators per leg,
    // passenger fees, itinerary activity, briefs, manifest settings…); the fields below are normalised on top.
    ...(b || {}),
    id,
    tripId,
    quoteId,
    quoteGroupId,
    bookingRevisionId,
    revisionAdjustments: Array.isArray(b?.revisionAdjustments)
      ? b.revisionAdjustments.map((adjustment: any, index: number) => ({
          id: String(adjustment?.id || `adjustment-${index + 1}`),
          label: String(adjustment?.label || "Additional booking items"),
          amount: Number(adjustment?.amount || 0)
        }))
      : [],
    isSupplementalRevision: Boolean(b?.isSupplementalRevision),
    isCancelled: Boolean(b?.isCancelled || false),
    cancellationReason: b?.cancellationReason ? String(b.cancellationReason) : undefined,
    isBooked,
    supersededBy: b?.supersededBy ? String(b.supersededBy) : undefined,
    creditNotes: Array.isArray(b?.creditNotes) ? b.creditNotes : [],
    tripNumber,
    invoiceNumber: String(b?.invoiceNumber || ""),
    accountNumber: String(b?.accountNumber || client.accountNumber || "ACC-21737"),
    contractDate: String(b?.contractDate || "01.10.2026"),
    quoteExpirationDate: String(b?.quoteExpirationDate || "02.10.2026, 19:53z"),
    paymentDueDate: String(b?.paymentDueDate || "03.10.2026"),
    status: (b?.status || "confirmed") as BookingStatus,
    tripType: (b?.tripType || "round_trip") as TripType,
    aircraft,
    client,
    operator,
    legs,
    pricing,
    services,
    checklist,
    agentName: b?.agentName,
    agentEmail: b?.agentEmail,
    sourceAgentRequestId: b?.sourceAgentRequestId,
    commissionPercentage: b?.commissionPercentage,
    quoteVersion: b?.quoteVersion,
    quoteStatus: b?.quoteStatus,
    quoteReference: b?.quoteReference,
    paymentStatus: b?.paymentStatus,
    paymentReason: b?.paymentReason,
    paymentMethodChoice: b?.paymentMethodChoice,
    cardFeePercentage: b?.cardFeePercentage,
    cardFeeAmount: b?.cardFeeAmount,
    totalWithCardFee: b?.totalWithCardFee,
    adminMarginType: b?.adminMarginType,
    adminMarginValue: b?.adminMarginValue,
    agentMarginType: b?.agentMarginType,
    agentMarginValue: b?.agentMarginValue,
    manualServices: b?.manualServices,
    aircraftCustomImages: b?.aircraftCustomImages || (aircraft.imageExterior || aircraft.imageInterior ? {
      exterior: aircraft.imageExterior,
      interior: aircraft.imageInterior,
      cabinViews: []
    } : undefined),
    isHandledByPa: b?.isHandledByPa ?? b?.client?.isHandledByPa,
    paName: b?.paName || b?.client?.paName,
    paEmail: b?.paEmail || b?.client?.paEmail,
    paPhone: b?.paPhone || b?.client?.paPhone,
    avInodeTripId: b?.avInodeTripId,
    sourcingOptions: b?.sourcingOptions,
    createdAt: String(b?.createdAt || new Date().toISOString()),
    updatedAt: String(b?.updatedAt || new Date().toISOString()),
  };
};

const REQUEST_CATEGORY_LABELS: Record<string, string> = {
  light: "Light",
  midsize: "Midsize",
  "super-midsize": "Super Mid",
  large: "Heavy",
  "ultra-long-range": "Ultra long range",
  any: "Any"
};

/** Demo requests that used to ship with the app; never shown, the list comes from the backend. */
const SEEDED_REQUEST_IDS = new Set(initialAgentRequests.map((r) => r.id));

const formatRequestDay = (value: any): string | undefined => {
  if (!value) return undefined;
  const d = new Date(String(value).length === 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
};

const normalizeRequestMessage = (m: any, i: number): RequestMessage => {
  const role = m?.senderRole || "agent";
  const ts = m?.timestamp;
  const d = ts ? new Date(ts) : null;
  return {
    id: String(m?.id || m?._id || `msg-${i}`),
    senderName: m?.senderName || m?.sender || "—",
    senderRole: role,
    content: m?.content ?? m?.message ?? "",
    timestamp: d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : String(ts || ""),
    isFromAdmin: typeof m?.isFromAdmin === "boolean" ? m.isFromAdmin : role !== "agent"
  };
};

const normalizeAgentRequest = (request: any): AgentRequest => ({
  ...request,
  id: String(request?.id || request?.requestNumber || request?._id || ""),
  // Display helpers are derived from the saved request, never typed in
  receivedAgo: undefined,
  isOverdue: undefined,
  statusLabel: undefined,
  flightDateFormatted: formatRequestDay(request?.flightDate),
  categoryLabel:
    request?.categoryLabel ||
    (request?.aircraftCategory && request.aircraftCategory !== "any" ? REQUEST_CATEGORY_LABELS[request.aircraftCategory] : undefined) ||
    request?.preferredAircraft ||
    undefined,
  tokensUsed: typeof request?.tokensUsed === "number" ? request.tokensUsed : 1,
  messages: Array.isArray(request?.messages) ? request.messages.map(normalizeRequestMessage) : [],
  returnFlightDate: request?.returnFlightDate || request?.returnDate || undefined,
  aircraftPreference: request?.aircraftPreference || request?.preferredAircraft || undefined,
  specialRequests: request?.specialRequests || request?.notes || undefined,
  budgetNotes: request?.budgetNotes || undefined,
  multiLegs: requestLegs(request),
});

/**
 * Every leg of a request, the first one included. Requests store either the whole list (multiLegs) or only
 * the legs after the first (additionalLegs); a list that doesn't start with the request's own first leg is
 * treated as the legs after it.
 */
function requestLegs(request: any): RequestLegItem[] | undefined {
  const pick = (l: any): RequestLegItem => ({
    originIcao: String(l?.originIcao || l?.origin?.icao || l?.origin || "").toUpperCase(),
    destIcao: String(l?.destIcao || l?.destination?.icao || l?.destination || "").toUpperCase(),
    flightDate: String(l?.flightDate || l?.date || "").slice(0, 10),
    departureTime: l?.departureTime || l?.time || undefined,
    ...(l?.paxCount ? { paxCount: Number(l.paxCount) } : {})
  });
  const first: RequestLegItem | null = request?.originIcao
    ? pick({ originIcao: request.originIcao, destIcao: request.destIcao, flightDate: request.flightDate, departureTime: request.departureTime })
    : null;
  const sameAsFirst = (l: RequestLegItem) =>
    !!first && l.originIcao === first.originIcao && l.destIcao === first.destIcao && (!l.flightDate || !first.flightDate || l.flightDate === first.flightDate);

  const full = Array.isArray(request?.multiLegs) ? request.multiLegs.filter(Boolean).map(pick) : [];
  if (full.length) return !first || sameAsFirst(full[0]) ? full : [first, ...full];
  const extra = Array.isArray(request?.additionalLegs) ? request.additionalLegs.filter(Boolean).map(pick) : [];
  if (extra.length) return first ? [first, ...extra.filter((l: RequestLegItem, i: number) => !(i === 0 && sameAsFirst(l)))] : extra;
  return undefined;
}

interface AviationContextType {
  // Auth state
  isAuthenticated: boolean;
  /** True once a saved sign-in has been checked on page load */
  sessionChecked: boolean;
  completePasswordChange: (tokens?: { accessToken?: string; refreshToken?: string }) => void;
  currentUser: UserProfile | null;
  role: UserRole;
  login: (roleOrEmail: UserRole | string, emailOrPassword?: string, name?: string, password?: string) => Promise<{ success: boolean; role: UserRole; error?: string }> | void;
  logout: () => void;
  setRole: (role: UserRole) => void;

  // Users Management
  users: UserRecord[];
  addUser: (userData: { name: string; email: string; password?: string; role: UserRole; phone?: string; title?: string }) => Promise<UserRecord>;
  updateUser: (id: string, updates: Partial<UserRecord> & { password?: string }) => Promise<UserRecord>;
  deleteUser: (id: string) => Promise<void>;
  refreshUsers: () => Promise<void>;
  refreshAuditLog: () => Promise<void>;

  // Settings & Configuration (R-039)
  settings: AppSettings;
  updateSettings: (newSettings: Partial<AppSettings>) => void;

  // Navigation
  activeNav: string;
  setActiveNav: (nav: string) => void;

  // Bookings
  bookings: Booking[];
  activeBooking: Booking | null;
  activeDocType: DocumentType;
  isDocumentModalOpen: boolean;
  isChecklistDrawerOpen: boolean;
  isNewQuoteModalOpen: boolean;
  selectedBookingForDetail: Booking | null;
  setSelectedBookingForDetail: (b: Booking | null) => void;
  refreshBookings: () => Promise<Booking[]>;
  isBookingsLoading: boolean;
  bookingsSource: "backend" | "local";

  // Search & Filter
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  statusFilter: string;
  setStatusFilter: (filter: string) => void;

  // Document & Drawer Actions
  openDocument: (booking: Booking, docType: DocumentType) => void;
  closeDocument: () => void;
  openChecklist: (booking: Booking) => void;
  closeChecklist: () => void;
  openNewQuoteModal: () => void;
  closeNewQuoteModal: () => void;
  addBooking: (booking: Booking) => Promise<Booking>;
  updateBooking: (bookingId: string, updates: Partial<Booking>) => void;
  /** Updates a booking here and saves the same changes to the backend. */
  saveBookingChanges: (bookingId: string, updates: Partial<Booking>) => Promise<void>;
  updateBookingStatus: (bookingId: string, status: BookingStatus) => void;
  updateBookingPaymentStatus: (bookingId: string, paymentStatus: Booking["paymentStatus"], paymentReason?: string) => void;
  toggleChecklistItem: (bookingId: string, stepId: string) => void;
  convertQuoteToBooked: (bookingId: string, booking?: Booking) => Promise<Booking>;
  sendQuoteToAgent: (bookingId: string) => void;

  // Agent Requests
  agentRequests: AgentRequest[];
  refreshAgentRequests: () => Promise<AgentRequest[]>;
  /** True once the request list has been loaded from the backend. */
  agentRequestsLoaded: boolean;
  addAgentRequest: (reqData: Omit<AgentRequest, "id" | "createdAt" | "status">) => Promise<AgentRequest>;
  updateAgentRequestStatus: (reqId: string, status: RequestStatus, bookingId?: string, adminNotes?: string) => void;
  updateAgentRequestAvinodeId: (reqId: string, avInodeId: string) => void;
  addSourcingOption: (reqId: string, option: Omit<SourcingOption, "id" | "createdAt">) => void;
  addMessage: (reqId: string, message: Omit<RequestMessage, "id" | "timestamp">) => void;
  fulfillRequest: (req: AgentRequest) => Promise<void>;

  // Clients
  clients: ClientRecord[];
  addClient: (client: ClientRecord) => void;
  prefillClientForQuote: ClientRecord | null;
  setPrefillClientForQuote: (c: ClientRecord | null) => void;

  // Accounts Directory
  accounts: AccountRecord[];
  addAccount: (acc: AccountRecord) => void;
  updateAccount: (id: string, updates: Partial<AccountRecord>) => void;
  deleteAccount: (id: string) => void;

  // Contacts Directory
  contacts: ContactRecord[];
  addContact: (cnt: ContactRecord) => void;
  updateContact: (id: string, updates: Partial<ContactRecord>) => void;
  deleteContact: (id: string) => void;

  // Trip revisions & Route alterations
  reviseBookingRoute: (
    bookingId: string,
    newLegs: FlightLeg[],
    reason: string,
    pricingOverrides?: Partial<PricingBreakdown>
  ) => Promise<void>;

  // Credit Notes
  issueCreditNote: (
    bookingId: string,
    note: {
      amount?: number;
      reason: string;
      clientOwes: number;
      weOweClient: number;
      netBalance: number;
      originalTotal?: number;
      newTotal?: number;
      cancellationFee?: number;
      complementaryDeductions?: number;
      complementaryDeduction?: number;
    },
    /** Other trip changes saved together with the credit note (e.g. trip services, pricing). */
    extraUpdates?: Partial<Booking>
  ) => { creditNoteNumber: string; booking: Booking | null };

  // Agent Quote confirmation & Super Admin Approval
  agentConfirmQuote: (bookingId: string) => void;
  superAdminConfirmQuote: (bookingId: string) => Promise<void>;
  signCharterContract: (bookingId: string, signatoryName?: string) => void;
  bookingToRevise: Booking | null;
  setBookingToRevise: (b: Booking | null) => void;
  reviseQuote: (quoteIdOrTripId: string, overrides?: Partial<Booking>) => Promise<Booking>;
  advanceQuoteToContract: (quoteId: string, overrides: Partial<Booking>) => Promise<Booking>;
  reviseBookingWithCreditNote: (
    bookingId: string,
    overrides: Partial<Booking>,
    reason: string
  ) => Promise<Booking | null>;
  syncPassengerToContact: (
    passenger: any,
    associatedAccountId?: string,
    associatedAccountName?: string,
    tripId?: string
  ) => void;
  getTripHistoryForContact: (contactId: string) => Booking[];
  getTripRevisions: (tripId: string) => Booking[];

  // Invoices, Flight Briefs, and Contracts Backend Services
  createInvoice: (invoiceData: Partial<Booking> | any) => Promise<Booking>;
  getInvoices: () => Booking[];
  createFlightBrief: (briefData: Partial<Booking> | any) => Promise<Booking>;
  getFlightBriefs: () => Booking[];
  createContract: (contractData: Partial<Booking> | any) => Promise<Booking>;
  getContracts: () => Booking[];

  // Operators
  operators: OperatorRecord[];
  /** Adds an operator (saved on the backend); resolves with the saved record */
  addOperator: (op: OperatorRecord) => Promise<OperatorRecord>;
  updateOperatorStatus: (opId: string, status: OperatorRecord["status"]) => void;
  updateOperatorChecklist: (opId: string, docId: string, status: "pass" | "fail" | "pending", notes?: string) => void;

  // Audit Log
  auditLog: AuditLogEntry[];
  addAuditEntry: (entry: Omit<AuditLogEntry, "id" | "timestamp">) => void;

  // Notifications
  notifications: Notification[];
  markNotificationRead: (id: string) => void;

  // In-App Messaging
  messages: AppMessage[];
  refreshMessages: () => Promise<void>;
  sendMessage: (msg: {
    channel?: string;
    recipientEmail?: string;
    recipientName?: string;
    recipientRole?: string;
    content: string;
    tripNumber?: string;
    requestId?: string;
    attachments?: MessageAttachment[];
  }) => Promise<void>;
  markMessageRead: (msgId: string) => void;
  unreadMessageCount: number;

  // Tokenomics (Agent role)
  tokenBalance: number;
  tokenTier: "free" | "standard" | "pro" | "enterprise";
  subscriptionStatus: "none" | "active" | "expired";
  subscriptionExpiresAt?: string;
  tokenTransactions: TokenTransaction[];
  isTokenModalOpen: boolean;
  tokenModalPrompt: string;
  openTokenModal: (prompt?: string) => void;
  closeTokenModal: () => void;
  subscribeOrRefillTokens: (currency?: "GBP" | "USD", paymentMethod?: string) => Promise<{ success: boolean; tokens: number }>;
  deductTokens: (amount?: number, action?: string, description?: string) => Promise<{ success: boolean; remaining: number }>;
  checkAndSpendTokens: (actionName: string, cost?: number, description?: string) => Promise<boolean>;

  // User Profile & Settings
  updateUserProfile: (updates: Partial<UserProfile>) => Promise<boolean>;
  changeUserPassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; message: string }>;

  // Reset
  resetToDefaultData: () => void;
}

const AviationContext = createContext<AviationContextType | undefined>(undefined);

export function AviationProvider({ children }: { children: React.ReactNode }) {
  // Auth state - starts unauthenticated so landing page is always the login page on load
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  // False until a saved sign-in has been checked with the server on page load (so a reload never shows the login)
  const [sessionChecked, setSessionChecked] = useState<boolean>(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [role, setRoleState] = useState<UserRole>("admin");

  // Navigation
  const [activeNav, setActiveNav] = useState<string>("bookings");

  // Core Data
  const [users, setUsers] = useState<UserRecord[]>(initialUsers);
  const [bookings, setBookings] = useState<Booking[]>(initialBookings);
  const [isBookingsLoading, setIsBookingsLoading] = useState<boolean>(false);
  const [bookingsSource, setBookingsSource] = useState<"backend" | "local">("local");
  const [clients, setClients] = useState<ClientRecord[]>(initialClients);
  const [accounts, setAccounts] = useState<AccountRecord[]>(initialAccounts);
  // Documents print the ACC number of an account stored by its id (P2-10)
  useEffect(() => {
    setDocAccounts(accounts);
  }, [accounts]);
  const [contacts, setContacts] = useState<ContactRecord[]>(initialContacts);
  const [bookingToRevise, setBookingToRevise] = useState<Booking | null>(null);
  // Requests come from the backend only (the cached copy below is just shown until the backend answers)
  const [agentRequests, setAgentRequests] = useState<AgentRequest[]>([]);
  const [agentRequestsLoaded, setAgentRequestsLoaded] = useState(false);
  const [operators, setOperators] = useState<OperatorRecord[]>(initialOperators);
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>(initialAuditLog);
  const [notifications, setNotifications] = useState<Notification[]>(initialNotifications);
  const [settings, setSettings] = useState<AppSettings>(initialSettings);

  const mergeSettings = (prev: AppSettings, next: Partial<AppSettings>): AppSettings => ({
    ...prev,
    ...next,
    company: next.company ? { ...prev.company, ...next.company } : prev.company,
    tokens: next.tokens ? { ...prev.tokens, ...next.tokens } : prev.tokens,
    notifications: next.notifications ? { ...prev.notifications, ...next.notifications } : prev.notifications,
    documents: next.documents ? { ...(prev.documents || {}), ...next.documents } : prev.documents
  });

  /** Saves Settings on the server (Super admin) so every user and every document uses the same values. */
  const updateSettings = (newSettings: Partial<AppSettings>) => {
    let merged: AppSettings | null = null;
    setSettings((prev) => {
      merged = mergeSettings(prev, newSettings);
      return merged;
    });
    setTimeout(() => {
      if (!merged) return;
      api.settings
        .save(merged)
        .then(() => toast("Settings saved", "success"))
        .catch((err: any) => toast(err?.message || "Settings could not be saved", "error"));
    }, 0);
  };
  const [messages, setMessages] = useState<AppMessage[]>(initialMessages);

  // Tokenomics State (Agent role)
  const [tokenBalance, setTokenBalance] = useState<number>(0);
  const [tokenTier, setTokenTier] = useState<"free" | "standard" | "pro" | "enterprise">("standard");
  const [subscriptionStatus, setSubscriptionStatus] = useState<"none" | "active" | "expired">("active");
  const [subscriptionExpiresAt, setSubscriptionExpiresAt] = useState<string | undefined>("2026-12-31T23:59:59Z");
  const [tokenTransactions, setTokenTransactions] = useState<TokenTransaction[]>([]);
  const [isTokenModalOpen, setIsTokenModalOpen] = useState<boolean>(false);
  const [tokenModalPrompt, setTokenModalPrompt] = useState<string>("");

  // Modals & Active Selections
  const [activeBooking, setActiveBooking] = useState<Booking | null>(null);
  const [selectedBookingForDetail, setSelectedBookingForDetail] = useState<Booking | null>(null);
  const [activeDocType, setActiveDocType] = useState<DocumentType>("quotation");
  const [isDocumentModalOpen, setIsDocumentModalOpen] = useState(false);
  const [isChecklistDrawerOpen, setIsChecklistDrawerOpen] = useState(false);
  const [isNewQuoteModalOpen, setIsNewQuoteModalOpen] = useState(false);
  const [prefillClientForQuote, setPrefillClientForQuote] = useState<ClientRecord | null>(null);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  // Load from localStorage on mount
  useEffect(() => {
    try {
      localStorage.removeItem("orbelo_is_authenticated");
      localStorage.removeItem("orbelo_current_user");

      const savedUsers = localStorage.getItem("orbelo_users_v2");
      if (savedUsers) {
        setUsers(JSON.parse(savedUsers));
      }
      const savedBookings = localStorage.getItem("orbelo_bookings_v2");
      if (savedBookings) {
        try {
          const parsed = JSON.parse(savedBookings);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const clean = parsed.filter((b: any) => {
              const id = String(b.id || "").toLowerCase();
              const quoteRef = String(b.quoteReference || "").toLowerCase();
              const tripNum = String(b.tripNumber || "").toLowerCase();
              const tripId = String(b.tripId || "").toLowerCase();
              const clientName = String(b.client?.fullName || "").toLowerCase();

              // Purge all legacy seeded/hardcoded mock quotes and bookings (e.g. Elena Rostova QTE-2026-309, Dr. Aris Thorne QTE-2026-582, PEU842, etc.)
              const isSeededMock =
                id.startsWith("booking-") ||
                id.includes("peu") ||
                id.includes("orb") ||
                id.includes("zfl") ||
                id.includes("mock") ||
                id.includes("rb3310") ||
                quoteRef.startsWith("qte-") ||
                quoteRef.startsWith("quo-fe00") ||
                quoteRef.startsWith("q-") ||
                tripNum.startsWith("peu") ||
                tripNum.startsWith("orb-") ||
                tripNum.startsWith("zfl") ||
                tripNum.startsWith("rb3310") ||
                tripId.startsWith("tri-fe00") ||
                clientName.includes("elena rostova") ||
                clientName.includes("aris thorne");

              return !isSeededMock;
            });
            setBookings(clean.map(normalizeBooking));
            localStorage.setItem("orbelo_bookings_v2", JSON.stringify(clean));
          }
        } catch {
          // ignore
        }
      }
      const savedRequests = localStorage.getItem("orbelo_requests_v2");
      if (savedRequests) {
        try {
          const parsed = JSON.parse(savedRequests);
          if (Array.isArray(parsed) && parsed.length > 0) {
            // Only requests that came from the backend; the old built-in demo requests are dropped
            setAgentRequests(
              parsed
                .filter((r: any) => r && r.id && !SEEDED_REQUEST_IDS.has(r.id) && (r._id || r.createdAt))
                .map(normalizeAgentRequest)
            );
          }
        } catch {}
      }
      const savedClients = localStorage.getItem("orbelo_clients_v2");
      if (savedClients) {
        setClients(JSON.parse(savedClients));
      }
      const savedAccounts = localStorage.getItem("orbelo_accounts_v2");
      if (savedAccounts) {
        try {
          const parsed = JSON.parse(savedAccounts);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const hasNew = parsed.some((a: any) => a.accountNumber === "ACC-30412");
            if (hasNew) {
              setAccounts(parsed);
            } else {
              setAccounts([...initialAccounts, ...parsed.filter((p: any) => !initialAccounts.some((i) => i.id === p.id || i.accountNumber === p.accountNumber))]);
            }
          }
        } catch {}
      }
      const savedContacts = localStorage.getItem("orbelo_contacts_v2");
      if (savedContacts) {
        try {
          const parsed = JSON.parse(savedContacts);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const hasNew = parsed.some((c: any) => c.id === "cnt-ngozi-eze");
            if (hasNew) {
              setContacts(parsed);
            } else {
              setContacts([...initialContacts, ...parsed.filter((p: any) => !initialContacts.some((i) => i.id === p.id))]);
            }
          }
        } catch {}
      }
      const savedOperators = localStorage.getItem("orbelo_operators_v2");
      if (savedOperators) {
        setOperators(JSON.parse(savedOperators));
      }
      const savedAudit = localStorage.getItem("orbelo_audit_v2");
      if (savedAudit) {
        try {
          const parsed = JSON.parse(savedAudit);
          if (Array.isArray(parsed)) {
            setAuditLog(parsed.map(normalizeAuditLogEntry));
          }
        } catch {
          // ignore
        }
      }
      const savedNotifs = localStorage.getItem("orbelo_notifications_v2");
      if (savedNotifs) {
        setNotifications(JSON.parse(savedNotifs));
      }
      const savedMessages = localStorage.getItem("orbelo_messages_v2");
      if (savedMessages) {
        try {
          const parsed = JSON.parse(savedMessages);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setMessages(parsed);
          }
        } catch {
          // ignore
        }
      }

      // Live backend API synchronization (syncs when backend server is running)
      api.users.list()
        .then((res) => {
          if (res?.data && res.data.length > 0) {
            setUsers(res.data.map((u: any) => ({ ...u, id: u.id || u._id })));
          }
        })
        .catch(() => {});

      setIsBookingsLoading(true);
      Promise.allSettled([
        api.bookings.list({ limit: 100 }),
        api.quotes.list({ limit: 100 })
      ])
        .then(([bookingsRes, quotesRes]) => {
          const itemsMap = new Map<string, any>();
          if (bookingsRes.status === "fulfilled" && Array.isArray(bookingsRes.value?.data)) {
            bookingsRes.value.data.forEach((b: any) => {
              const id = b.id || b._id;
              if (id) itemsMap.set(String(id), b);
            });
          }
          if (quotesRes.status === "fulfilled") {
            const qList = (quotesRes.value as any)?.quotes || (quotesRes.value as any)?.data;
            if (Array.isArray(qList)) {
              qList.forEach((q: any) => {
                const id = q.id || q._id;
                if (id && !itemsMap.has(String(id))) {
                  itemsMap.set(String(id), q);
                }
              });
            }
          }
          // When the backend answered, it is the source of truth even if empty,
          // so trips cached in this browser don't linger after data is cleared.
          const backendAnswered = bookingsRes.status === "fulfilled" && Array.isArray(bookingsRes.value?.data);
          if (backendAnswered || itemsMap.size > 0) {
            const normalized = Array.from(itemsMap.values()).map(normalizeBooking);
            setBookings(normalized);
            setBookingsSource("backend");
          }
        })
        .catch((err) => {
          console.warn("Backend bookings & quotes sync notice:", err?.message);
        })
        .finally(() => {
          setIsBookingsLoading(false);
        });

      api.clients.list({ limit: 100 })
        .then((res) => {
          if (res?.clients && res.clients.length > 0) {
            const list = res.clients.map((c: any) => ({ ...c, id: c.id || c._id }));
            setClients(list);
            // Also ensure Curator/backend Client records exist in accounts so Request detail and Builder resolve linked accounts
            setAccounts((prev) => {
              const lower = (v: any) => String(v || "").toLowerCase().trim();
              const next = [...prev];
              list.forEach((c: any) => {
                const cId = String(c.id || c._id || "");
                const cNo = String(c.accountNumber || "");
                const cMail = lower(c.email);
                const cName = lower(c.companyName || c.fullName);
                const exists = next.some(
                  (a: any) =>
                    (cId && (String(a.id) === cId || String(a._id || "") === cId)) ||
                    (cNo && String(a.accountNumber || "") === cNo) ||
                    (cMail && lower(a.email) === cMail) ||
                    (cName && lower(a.name) === cName)
                );
                if (!exists) {
                  next.push({
                    id: cId || cNo || `client-${cMail}`,
                    accountNumber: cNo || (cId ? `ACC-${cId.slice(-6).toUpperCase()}` : ""),
                    name: c.companyName || c.fullName || c.email || "Client",
                    accountType: c.clientType === "person" ? "individual" : "entity",
                    country: c.cityPostalCountry || "",
                    email: c.email || "",
                    phone: c.whatsapp || c.phone || "",
                    billingAddress: c.streetAddress || "",
                    authorizedPersons: Array.isArray(c.authorisedPersons) && c.authorisedPersons.length
                      ? c.authorisedPersons.map((p: any, i: number) => ({
                          id: p.id || `auth-${i}`,
                          fullName: p.name || p.fullName || "",
                          email: p.email || "",
                          phone: p.phone || "",
                          role: p.role || "owner"
                        }))
                      : c.authorisedPersonName || c.fullName
                        ? [{ id: "auth-0", fullName: c.authorisedPersonName || c.fullName, email: c.email || "", phone: c.phone || "", role: "owner" }]
                        : [],
                    isAgent: false,
                    totalBookings: c.totalBookings || 0,
                    createdAt: c.createdAt || new Date().toISOString()
                  } as any);
                }
              });
              return next;
            });
          }
        })
        .catch(() => {});

      api.contacts.list({ limit: 100 })
        .then((res) => {
          if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
            setContacts(res.data.map((contact: any) => ({ ...contact, id: contact.id || contact._id })));
          }
        })
        .catch((err) => console.warn("Backend contacts sync notice:", err?.message));

      // Quote builder defaults saved per account on the backend
      api.accountPreferences
        .list()
        .then((res) => {
          const prefs = Array.isArray(res?.data) ? res.data : [];
          if (prefs.length === 0) return;
          setAccounts((prev) => {
            const merged = prev.map((a) => {
              const p = prefs.find((x: any) => x.accountNumber === a.accountNumber || (x.accountId && x.accountId === a.id));
              if (!p) return a;
              const rec = p.record && typeof p.record === "object" ? p.record : null;
              return {
                ...a,
                ...(rec ? { ...rec, id: a.id, accountNumber: a.accountNumber } : {}),
                ...(p.quoteDefaults ? { quoteDefaults: { ...p.quoteDefaults } } : {})
              };
            });
            // Accounts created on another device (saved on the backend, not yet in this browser)
            const extra = prefs
              .filter((p: any) => p.record && p.record.name && !merged.some((a) => a.accountNumber === p.accountNumber || (p.accountId && a.id === p.accountId)))
              .map((p: any) => ({
                authorizedPersons: [],
                isAgent: false,
                country: "",
                email: "",
                phone: "",
                billingAddress: "",
                accountType: "entity",
                createdAt: p.createdAt || new Date().toISOString(),
                ...p.record,
                id: p.record.id || p.accountId || p.accountNumber,
                accountNumber: p.accountNumber,
                ...(p.quoteDefaults ? { quoteDefaults: { ...p.quoteDefaults } } : {})
              })) as AccountRecord[];
            const next = extra.length ? [...extra, ...merged] : merged;
            try { localStorage.setItem("orbelo_accounts_v2", JSON.stringify(next)); } catch {}
            return next;
          });
        })
        .catch(() => {});

      api.operators.list({ limit: 100 })
        .then((res) => {
          if (res?.operators && res.operators.length > 0) {
            setOperators(res.operators.map((o: any) => ({ ...o, id: o.id || o._id })));
          }
        })
        .catch(() => {});

      api.agentRequests.list({ limit: 100 })
        .then((res) => {
          if (Array.isArray(res?.data)) {
            setAgentRequests(res.data.map(normalizeAgentRequest));
            setAgentRequestsLoaded(true);
          }
        })
        .catch(() => {});

      api.messages.list({ limit: 100 })
        .then((res) => {
          if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
            setMessages(res.data);
          }
        })
        .catch(() => {});

      api.auditLog.list({ limit: 100 })
        .then((res) => {
          const list = res?.data || res?.entries;
          if (list && Array.isArray(list) && list.length > 0) {
            setAuditLog(list.map(normalizeAuditLogEntry));
          }
        })
        .catch(() => {});
    } catch {
      // Use defaults if parse fails
    }
  }, []);

  // Sync business records state to localStorage
  useEffect(() => {
    try {
      localStorage.setItem("orbelo_users_v2", JSON.stringify(users));
      localStorage.setItem("orbelo_bookings_v2", JSON.stringify(bookings));
      localStorage.setItem("orbelo_requests_v2", JSON.stringify(agentRequests));
      localStorage.setItem("orbelo_clients_v2", JSON.stringify(clients));
      localStorage.setItem("orbelo_operators_v2", JSON.stringify(operators));
      localStorage.setItem("orbelo_audit_v2", JSON.stringify(auditLog));
      localStorage.setItem("orbelo_notifications_v2", JSON.stringify(notifications));
      localStorage.setItem("orbelo_messages_v2", JSON.stringify(messages));
    } catch {
      // Ignore
    }
  }, [users, bookings, agentRequests, clients, operators, auditLog, notifications, messages]);

  // Background check for new in-app messages. Every 60 s in general, every 10 s while a Messages page is
  // open (so a conversation feels live), paused while the browser tab is hidden, and once straight away
  // when the person comes back to the tab.
  useEffect(() => {
    if (!isAuthenticated) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const delay = () => (/\/messages/i.test(window.location.pathname) ? 10000 : 60000);
    const schedule = () => {
      if (stopped) return;
      if (timer) clearTimeout(timer);
      if (document.visibilityState === "hidden") return; // resumes on visibilitychange
      timer = setTimeout(tick, delay());
    };
    const tick = () => {
      refreshMessages()
        .catch(() => {})
        .finally(schedule);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        if (timer) clearTimeout(timer);
        tick();
      } else if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, currentUser?.email]);

  const addAuditEntry = (entry: Omit<AuditLogEntry, "id" | "timestamp">) => {
    const formattedDetails = formatAuditDetails(entry.details);
    const newEntry: AuditLogEntry = {
      ...entry,
      details: formattedDetails,
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString().replace("T", " ").substring(0, 19)
    };
    setAuditLog((prev) => [newEntry, ...prev]);

    // Forward to backend audit trail in background
    api.auditLog.create({
      userEmail: entry.userEmail,
      userName: entry.userName,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      details: formattedDetails
    }).catch(() => {});
  };

  const refreshAuditLog = async () => {
    try {
      const res = await api.auditLog.list({ limit: 100 });
      const list = res?.data || res?.entries;
      if (list && Array.isArray(list) && list.length > 0) {
        setAuditLog(list.map(normalizeAuditLogEntry));
      }
    } catch (err: any) {
      console.warn("Audit refresh notice:", err?.message);
    }
  };

  const getRoleDetails = (targetRole: UserRole, email?: string, name?: string) => {
    switch (targetRole) {
      case "super_admin":
        return {
          name: name || "Maximilian von Bern",
          email: email || "superadmin@orbelo.com",
          title: "Chief Executive Officer & Super Admin"
        };
      case "finance":
        return {
          name: name || "Elena Rostova",
          email: email || "finance@orbelo.com",
          title: "Chief Financial Officer & Finance Desk"
        };
      case "operations":
        return {
          name: name || "David Schneider",
          email: email || "ops@orbelo.com",
          title: "Flight Dispatch & Ground Operations"
        };
      case "agent":
        return {
          name: name || "Marcus Vance",
          email: email || "agent@orbelo.com",
          title: "Executive Charter Broker"
        };
      case "admin":
      default:
        return {
          name: name || "Capt. Alexander Vance",
          email: email || "admin@orbelo.com",
          title: "Flight Operations Director"
        };
    }
  };

  const login = async (
    roleOrEmail: UserRole | string,
    emailOrPassword?: string,
    name?: string,
    password?: string
  ): Promise<{ success: boolean; role: UserRole; error?: string }> => {
    const knownRoles: UserRole[] = ["super_admin", "admin", "finance", "operations", "agent"];
    let targetRole: UserRole = "admin";
    let targetEmail = "";
    let targetName = "";
    let targetPassword = "";

    if (knownRoles.includes(roleOrEmail as UserRole)) {
      // Legacy call signature: login(role, email, name, password)
      targetRole = roleOrEmail as UserRole;
      targetEmail = emailOrPassword || "";
      targetName = name || "";
      targetPassword = password || "";
    } else {
      // Modern unified credentials call: login(email, password)
      targetEmail = (roleOrEmail || "").trim().toLowerCase();
      targetPassword = emailOrPassword || "";

      // Match against registered users
      const matched = users.find((u) => u.email.toLowerCase() === targetEmail);
      if (matched) {
        if (!matched.isActive) {
          throw new Error("This account is currently deactivated. Please contact your system administrator.");
        }
        targetRole = matched.role;
        targetName = matched.name;
        if (matched.tokens !== undefined) {
          setTokenBalance(matched.tokens);
        }
        if (matched.tokenTier) {
          setTokenTier(matched.tokenTier as any);
        }
        if (matched.subscriptionStatus) {
          setSubscriptionStatus(matched.subscriptionStatus as any);
        }
        if (matched.subscriptionExpiresAt) {
          setSubscriptionExpiresAt(matched.subscriptionExpiresAt);
        }
      } else {
        // Fallback role inference from corporate address
        if (targetEmail.includes("superadmin") || targetEmail.includes("ceo") || targetEmail.includes("maximilian")) {
          targetRole = "super_admin";
        } else if (targetEmail.includes("finance") || targetEmail.includes("elena") || targetEmail.includes("cfo") || targetEmail.includes("billing")) {
          targetRole = "finance";
        } else if (targetEmail.includes("ops") || targetEmail.includes("schneider") || targetEmail.includes("dispatch")) {
          targetRole = "operations";
        } else if (targetEmail.includes("agent") || targetEmail.includes("marcus") || targetEmail.includes("sophia") || targetEmail.includes("broker")) {
          targetRole = "agent";
        } else {
          targetRole = "admin";
        }
      }
    }

    // The server checks the password first: nobody is signed in on a guess of the email alone
    if (!targetEmail || !targetPassword) throw new Error("Please enter your email and password.");
    let backendLogin: any;
    try {
      backendLogin = await api.auth.login(targetEmail, targetPassword);
    } catch (err: any) {
      throw new Error(err?.message || "Invalid email or password.");
    }
    if (!backendLogin?.data?.user) throw new Error("Invalid email or password.");
    if (backendLogin.data.user.role) targetRole = backendLogin.data.user.role;
    if (backendLogin.data.user.name) targetName = backendLogin.data.user.name;

    const details = getRoleDetails(targetRole, targetEmail, targetName);
    const finalEmail = targetEmail || details.email;
    const finalName = targetName || details.name;

    const user: UserProfile = {
      role: targetRole,
      name: finalName,
      email: finalEmail,
      title: details.title,
      tokens: targetRole === "agent" ? tokenBalance : 999999,
      tokenTier: targetRole === "agent" ? tokenTier : "enterprise",
      subscriptionStatus: "active"
    };

    setCurrentUser(user);
    setRoleState(targetRole);
    setIsAuthenticated(true);

    // Respective dashboard routing based on role
    const targetNav = getRoleDefaultNav(targetRole);
    setActiveNav(targetNav);

    // Authenticate with backend API in background & persist JWT
    try {
      const res = backendLogin;
      const token = res?.data?.accessToken || res?.data?.token;
      if (token) {
        localStorage.setItem("orbelo_access_token", token);
        if (res.data.refreshToken) {
          localStorage.setItem("orbelo_refresh_token", res.data.refreshToken);
        }
      }
      if (res?.data?.user) {
        const bUser = res.data.user;
        const bRole: UserRole = bUser.role || targetRole;
        setCurrentUser({
          id: bUser.id || bUser._id,
          role: bRole,
          name: bUser.name || finalName,
          email: bUser.email || finalEmail,
          title: bUser.title || details.title,
          phone: bUser.phone,
          company: bUser.company,
          location: bUser.location,
          bio: bUser.bio,
          tokens: bUser.tokens,
          tokenTier: bUser.tokenTier,
          subscriptionStatus: bUser.subscriptionStatus,
          subscriptionExpiresAt: bUser.subscriptionExpiresAt,
          notificationPreferences: bUser.notificationPreferences,
          tokenTransactions: bUser.tokenTransactions,
          mustChangePassword: Boolean(bUser.mustChangePassword),
          notifyEmail: bUser.notifyEmail !== false
        });

        if (typeof bUser.tokens === "number") {
          setTokenBalance(bUser.tokens);
          localStorage.setItem("orbelo_agent_tokens", String(bUser.tokens));
        }
        if (bUser.tokenTier) {
          setTokenTier(bUser.tokenTier);
        }
        if (bUser.subscriptionStatus) {
          setSubscriptionStatus(bUser.subscriptionStatus);
        }
        if (bUser.subscriptionExpiresAt) {
          setSubscriptionExpiresAt(bUser.subscriptionExpiresAt);
        }
        if (Array.isArray(bUser.tokenTransactions) && bUser.tokenTransactions.length > 0) {
          setTokenTransactions(bUser.tokenTransactions.slice().reverse());
        }

        if (bRole !== targetRole) {
          setRoleState(bRole);
          setActiveNav(getRoleDefaultNav(bRole));
        }
      }

      // Sync backend token balance for agent role
      if (targetRole === "agent") {
        api.tokens.getBalance().then((tb) => {
          if (tb?.data && typeof tb.data.tokens === "number") {
            setTokenBalance(tb.data.tokens);
            if (tb.data.tokenTier) setTokenTier(tb.data.tokenTier as any);
            if (tb.data.subscriptionStatus) setSubscriptionStatus(tb.data.subscriptionStatus as any);
            if (tb.data.subscriptionExpiresAt) setSubscriptionExpiresAt(tb.data.subscriptionExpiresAt);
            if (Array.isArray(tb.data.recentTransactions) && tb.data.recentTransactions.length > 0) {
              setTokenTransactions(tb.data.recentTransactions);
            }
          }
        }).catch(() => {});
      }
    } catch (err: any) {
      console.warn("Backend auth offline (operating in local resilience mode):", err?.message);
    }

    addAuditEntry({
      userEmail: finalEmail,
      userName: finalName,
      action: "USER_LOGIN",
      entityType: "Security",
      entityId: `AUTH-${Date.now().toString().slice(-4)}`,
      details: `User logged in with role: ${targetRole} to dashboard: ${targetNav}`
    });

    // Live synchronization of messages and directory for logged-in user
    refreshMessages().catch(() => {});
    refreshUsers().catch(() => {});

    return { success: true, role: targetRole };
  };

  const refreshUsers = async () => {
    try {
      const res = await api.users.list();
      if (res?.data && res.data.length > 0) {
        setUsers(res.data.map((u: any) => ({ ...u, id: u.id || u._id })));
      }
    } catch {
      // Fallback to local state
    }
  };

  const refreshMessages = async (): Promise<void> => {
    try {
      const res = await api.messages.list({ limit: 200 });
      if (res?.data && Array.isArray(res.data)) {
        const currentEmail = (currentUser?.email || "").trim().toLowerCase();
        const backendIds = new Set(res.data.map((m: any) => m.id || m._id));
        const backendList: AppMessage[] = res.data.map((m: any) => {
          const isRead = m.read !== undefined
            ? m.read
            : (Array.isArray(m.readBy) && m.readBy.some((r: any) => (r.userEmail || "").toLowerCase() === currentEmail));
          return {
            id: m.id || m._id,
            channel: m.channel,
            senderId: m.senderId,
            senderName: m.senderName,
            senderEmail: (m.senderEmail || "").toLowerCase(),
            senderRole: m.senderRole,
            recipientEmail: m.recipientEmail ? m.recipientEmail.toLowerCase() : undefined,
            recipientName: m.recipientName,
            recipientRole: m.recipientRole,
            content: m.content,
            tripNumber: m.tripNumber,
            requestId: m.requestId,
            attachments: m.attachments,
            timestamp: m.timestamp || (m.createdAt ? m.createdAt.replace("T", " ").substring(0, 16) : ""),
            read: isRead,
          };
        });

        setMessages((prev) => {
          // Keep recent optimistic local messages not yet returned by backend
          const retainedLocal = prev.filter((p) => !backendIds.has(p.id) && p.id.startsWith("msg-"));
          const merged = [...backendList, ...retainedLocal];
          try {
            localStorage.setItem("orbelo_messages_v2", JSON.stringify(merged));
          } catch {}
          return merged;
        });
      }
    } catch (err: any) {
      console.warn("Messages sync notice:", err?.message);
    }
  };

  const addUser = async (userData: { name: string; email: string; password?: string; role: UserRole; phone?: string; title?: string }): Promise<UserRecord> => {
    const defaultPwd = userData.password || "orbelo2026!";
    const newRecord: UserRecord = {
      id: `usr-${Date.now()}`,
      name: userData.name,
      email: userData.email.toLowerCase(),
      role: userData.role,
      isActive: true,
      phone: userData.phone || "",
      title: userData.title || "",
      createdAt: new Date().toISOString(),
      lastLogin: "Never"
    };

    try {
      const res = await api.users.create({
        name: userData.name,
        email: userData.email,
        password: defaultPwd,
        role: userData.role,
        phone: userData.phone,
        title: userData.title
      });
      if (res?.data) {
        newRecord.id = res.data.id || res.data._id || newRecord.id;
      }
    } catch (err: any) {
      console.warn("Backend user creation offline (saved locally):", err.message);
    }

    setUsers((prev) => [newRecord, ...prev]);

    addAuditEntry({
      userEmail: currentUser?.email || "admin@orbelo.com",
      userName: currentUser?.name || "Administrator",
      action: "USER_CREATED",
      entityType: "User",
      entityId: newRecord.id,
      details: `Created new user account for ${newRecord.name} (${newRecord.email}) with role '${newRecord.role}'`
    });

    return newRecord;
  };

  const updateUser = async (id: string, updates: Partial<UserRecord> & { password?: string }): Promise<UserRecord> => {
    try {
      await api.users.update(id, updates);
    } catch (err: any) {
      console.warn("Backend user update offline (saved locally):", err.message);
    }

    let updatedRecord: UserRecord | null = null;
    setUsers((prev) =>
      prev.map((u) => {
        if (u.id === id || (u as any)._id === id) {
          updatedRecord = { ...u, ...updates };
          return updatedRecord;
        }
        return u;
      })
    );

    addAuditEntry({
      userEmail: currentUser?.email || "admin@orbelo.com",
      userName: currentUser?.name || "Administrator",
      action: updates.isActive !== undefined ? "USER_STATUS_CHANGE" : "USER_UPDATED",
      entityType: "User",
      entityId: id,
      details: `Updated user account: ${Object.keys(updates).filter(k => k !== 'password').join(', ') || 'Password reset'}`
    });

    return updatedRecord || (updates as UserRecord);
  };

  const deleteUser = async (id: string): Promise<void> => {
    const target = users.find((u) => u.id === id || (u as any)._id === id);
    try {
      await api.users.delete(id);
    } catch (err: any) {
      console.warn("Backend user deletion offline (deleted locally):", err.message);
    }

    setUsers((prev) => prev.filter((u) => u.id !== id && (u as any)._id !== id));

    if (target) {
      addAuditEntry({
        userEmail: currentUser?.email || "superadmin@orbelo.com",
        userName: currentUser?.name || "Super Admin",
        action: "USER_DELETED",
        entityType: "User",
        entityId: id,
        details: `Deleted user account: ${target.name} (${target.email}, role: ${target.role})`
      });
    }
  };

  /** The user chose their own password: store the fresh tokens and lift the first-sign-in block. */
  const completePasswordChange = (tokens?: { accessToken?: string; refreshToken?: string }) => {
    try {
      if (tokens?.accessToken) localStorage.setItem("orbelo_access_token", tokens.accessToken);
      if (tokens?.refreshToken) localStorage.setItem("orbelo_refresh_token", tokens.refreshToken);
    } catch {
      /* ignore */
    }
    setCurrentUser((u) => (u ? { ...u, mustChangePassword: false } : u));
  };

  const logout = () => {
    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "USER_LOGOUT",
        entityType: "Security",
        entityId: `AUTH-${Date.now().toString().slice(-4)}`,
        details: "User logged out successfully"
      });
    }
    setIsAuthenticated(false);
    setCurrentUser(null);
    try {
      localStorage.removeItem("orbelo_is_authenticated");
      localStorage.removeItem("orbelo_current_user");
      localStorage.removeItem("orbelo_access_token");
      localStorage.removeItem("orbelo_refresh_token");
    } catch {
      // Ignore
    }
  };

  // The login could not be renewed (e.g. signed out elsewhere, or away for more than 30 days): back to sign-in
  const logoutRef = React.useRef(logout);
  logoutRef.current = logout;
  useEffect(() => {
    const onExpired = () => {
      logoutRef.current();
      toast("Your session has ended. Please sign in again.", "error");
    };
    window.addEventListener("orbelo-session-expired", onExpired);
    return () => window.removeEventListener("orbelo-session-expired", onExpired);
  }, []);

  // Keep the sign-in across reloads and new tabs: the saved token is checked with the server and the user restored.
  useEffect(() => {
    let alive = true;
    const saved = (() => {
      try {
        return localStorage.getItem("orbelo_access_token") || localStorage.getItem("orbelo_refresh_token");
      } catch {
        return null;
      }
    })();
    if (!saved) {
      setSessionChecked(true);
      return;
    }
    api.auth
      .me()
      .then((res: any) => {
        const bUser = res?.data;
        if (!alive || !bUser) return;
        const bRole: UserRole = bUser.role || "admin";
        setCurrentUser({
          id: bUser.id || bUser._id,
          role: bRole,
          name: bUser.name,
          email: bUser.email,
          title: bUser.title || getRoleDetails(bRole, bUser.email, bUser.name).title,
          phone: bUser.phone,
          company: bUser.company,
          location: bUser.location,
          bio: bUser.bio,
          tokens: bUser.tokens,
          tokenTier: bUser.tokenTier,
          subscriptionStatus: bUser.subscriptionStatus,
          subscriptionExpiresAt: bUser.subscriptionExpiresAt,
          notificationPreferences: bUser.notificationPreferences,
          tokenTransactions: bUser.tokenTransactions,
          mustChangePassword: Boolean(bUser.mustChangePassword),
          notifyEmail: bUser.notifyEmail !== false
        });
        setRoleState(bRole);
        setActiveNav(getRoleDefaultNav(bRole));
        if (typeof bUser.tokens === "number") setTokenBalance(bUser.tokens);
        if (bUser.tokenTier) setTokenTier(bUser.tokenTier);
        if (bUser.subscriptionStatus) setSubscriptionStatus(bUser.subscriptionStatus);
        if (bUser.subscriptionExpiresAt) setSubscriptionExpiresAt(bUser.subscriptionExpiresAt);
        setIsAuthenticated(true);
        refreshMessages().catch(() => {});
      })
      .catch(() => {
        /* not signed in any more: the login screen shows */
      })
      .finally(() => {
        if (alive) setSessionChecked(true);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Settings come from the server: public part for everyone, full Settings once signed in
  useEffect(() => {
    let alive = true;
    const load = isAuthenticated ? api.settings.get() : api.settings.getPublic();
    load
      .then((res: any) => {
        if (alive && res?.data && typeof res.data === "object") setSettings((prev) => mergeSettings(prev, res.data));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  // Tabs stay in step: signing out in one tab signs out all; another user signing in reloads the other tabs.
  useEffect(() => {
    const userOf = (token: string | null) => {
      if (!token) return null;
      try {
        const part = token.split(".")[1];
        const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
        return String(json.userId || json.id || json.sub || "");
      } catch {
        return null;
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== "orbelo_access_token") return;
      if (!e.newValue) {
        setIsAuthenticated(false);
        setCurrentUser(null);
        return;
      }
      const before = userOf(e.oldValue);
      const after = userOf(e.newValue);
      if (after && before !== after) window.location.reload();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setRole = (newRole: UserRole) => {
    setRoleState(newRole);
    if (currentUser) {
      const details = getRoleDetails(newRole, currentUser.email, currentUser.name);
      setCurrentUser({
        ...currentUser,
        role: newRole,
        title: details.title
      });
    }
    setActiveNav(getRoleDefaultNav(newRole));
  };

  const openDocument = (booking: Booking, docType: DocumentType) => {
    setActiveBooking(booking);
    setActiveDocType(docType);
    setIsDocumentModalOpen(true);

    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "DOCUMENT_VIEWED",
        entityType: "Document",
        entityId: booking.tripNumber,
        details: `Opened document ${docType} for trip ${booking.tripNumber}`
      });
    }
  };

  const closeDocument = () => {
    setIsDocumentModalOpen(false);
  };

  const openChecklist = (booking: Booking) => {
    setActiveBooking(booking);
    setIsChecklistDrawerOpen(true);
  };

  const closeChecklist = () => {
    setIsChecklistDrawerOpen(false);
  };

  const openNewQuoteModal = () => {
    setIsNewQuoteModalOpen(true);
  };

  const closeNewQuoteModal = () => {
    setIsNewQuoteModalOpen(false);
  };

  const addBooking = async (newBooking: Booking): Promise<Booking> => {
    let persisted: Booking = newBooking;
    try {
      const response = await api.bookings.create(newBooking);
      const backendBooking = normalizeBooking(response?.data || response);
      persisted = {
        ...backendBooking,
        id: backendBooking.id || newBooking.id,
        tripId: newBooking.tripId || backendBooking.tripId,
        tripNumber: newBooking.tripNumber || backendBooking.tripNumber,
        quoteReference: newBooking.quoteReference || backendBooking.quoteReference,
      };
      setBookingsSource("backend");
    } catch (err: any) {
      console.warn("Backend addBooking notice (saving locally):", err?.message);
      persisted = newBooking;
    }

    setBookings((prev) => {
      const familyToken = extractFeToken(persisted.tripId || persisted.tripNumber || persisted.quoteId || persisted.quoteReference || persisted.id);
      return [
        persisted,
        ...prev
          .filter((booking) => booking.id !== persisted.id)
          .map((booking) => {
            const bToken = extractFeToken(booking.tripId || booking.tripNumber || booking.quoteId || booking.quoteReference || booking.id);
            if (familyToken && bToken && bToken === familyToken && booking.id !== persisted.id) {
              // R-023 / NF-09: For booked trips, older iterations are NOT cancelled!
              // They remain active base contracted iterations because revisions add to them.
              if (booking.isBooked || persisted.isBooked) {
                return {
                  ...booking,
                  isBooked: true,
                  isCancelled: false,
                  status: booking.status === "cancelled" ? "confirmed" : booking.status,
                  updatedAt: new Date().toISOString()
                };
              }
              // For quotes (unbooked), previous draft quote is superseded/expired
              return {
                ...booking,
                isCancelled: true,
                status: "cancelled" as any,
                quoteStatus: "expired" as any,
                cancellationReason: `Superseded by revision ${persisted.tripNumber || persisted.quoteId || persisted.id}`,
                supersededBy: persisted.id,
                updatedAt: new Date().toISOString()
              };
            }
            return booking;
          })
      ];
    });

    try {
      if (typeof window !== "undefined") {
        const saved = localStorage.getItem("orbelo_bookings_v2");
        const list: Booking[] = saved ? JSON.parse(saved) : [];
        const familyToken = extractFeToken(persisted.tripId || persisted.tripNumber || persisted.quoteId || persisted.quoteReference || persisted.id);
        const nextList = [
          persisted,
          ...list
            .filter((b) => b.id !== persisted.id)
            .map((b) => {
              const bToken = extractFeToken(b.tripId || b.tripNumber || b.quoteId || b.quoteReference || b.id);
              if (familyToken && bToken && bToken === familyToken && b.id !== persisted.id) {
                if (b.isBooked || persisted.isBooked) {
                  return {
                    ...b,
                    isBooked: true,
                    isCancelled: false,
                    status: b.status === "cancelled" ? "confirmed" : b.status,
                    updatedAt: new Date().toISOString()
                  };
                }
                return {
                  ...b,
                  isCancelled: true,
                  status: "cancelled" as any,
                  quoteStatus: "expired" as any,
                  cancellationReason: `Superseded by revision ${persisted.tripNumber || persisted.quoteId || persisted.id}`,
                  supersededBy: persisted.id,
                  updatedAt: new Date().toISOString()
                };
              }
              return b;
            })
        ];
        localStorage.setItem("orbelo_bookings_v2", JSON.stringify(nextList));
      }
    } catch {
      // ignore
    }
    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "BOOKING_CREATED",
        entityType: "Booking",
        entityId: persisted.tripNumber,
        details: `Created charter booking ${persisted.tripNumber} (${persisted.client.fullName})`
      });
    }
    return persisted;
  };

  const updateBookingStatus = (bookingId: string, status: BookingStatus) => {
    setBookings((prev) =>
      prev.map((b) => (b.id === bookingId ? { ...b, status, updatedAt: new Date().toISOString() } : b))
    );
    api.bookings.updateStatus(bookingId, status).catch((err) => console.log("Backend sync note:", err.message));
    if (activeBooking && activeBooking.id === bookingId) {
      setActiveBooking((prev) => (prev ? { ...prev, status } : null));
    }
    if (selectedBookingForDetail && selectedBookingForDetail.id === bookingId) {
      setSelectedBookingForDetail((prev) => (prev ? { ...prev, status } : null));
    }

    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "STATUS_UPDATE",
        entityType: "Booking",
        entityId: bookingId,
        details: `Updated booking status to: ${status}`
      });
    }
  };

  const updateBooking = (bookingId: string, updates: Partial<Booking>) => {
    setBookings((prev) =>
      prev.map((b) => (b.id === bookingId ? { ...b, ...updates, updatedAt: new Date().toISOString() } : b))
    );
    if (activeBooking && activeBooking.id === bookingId) {
      setActiveBooking((prev) => (prev ? { ...prev, ...updates } : null));
    }
    if (selectedBookingForDetail && selectedBookingForDetail.id === bookingId) {
      setSelectedBookingForDetail((prev) => (prev ? { ...prev, ...updates } : null));
    }
  };

  const saveBookingChanges = async (bookingId: string, updates: Partial<Booking>) => {
    updateBooking(bookingId, updates);
    try {
      await api.bookings.update(bookingId, updates);
    } catch (err: any) {
      // Offline or not on the backend yet: the change is kept locally (localStorage) and synced on the next save
      console.log("Backend sync note:", err?.message || err);
    }
  };

  const updateBookingPaymentStatus = (
    bookingId: string,
    paymentStatus: Booking["paymentStatus"],
    paymentReason?: string
  ) => {
    setBookings((prev) =>
      prev.map((b) =>
        b.id === bookingId
          ? {
              ...b,
              paymentStatus,
              ...(paymentReason !== undefined ? { paymentReason } : {}),
              updatedAt: new Date().toISOString()
            }
          : b
      )
    );
    api.bookings.updatePaymentStatus(bookingId, paymentStatus || "unpaid").catch((err) => console.log("Backend sync note:", err.message));
    if (activeBooking && activeBooking.id === bookingId) {
      setActiveBooking((prev) =>
        prev
          ? {
              ...prev,
              paymentStatus,
              ...(paymentReason !== undefined ? { paymentReason } : {})
            }
          : null
      );
    }
    if (selectedBookingForDetail && selectedBookingForDetail.id === bookingId) {
      setSelectedBookingForDetail((prev) =>
        prev
          ? {
              ...prev,
              paymentStatus,
              ...(paymentReason !== undefined ? { paymentReason } : {})
            }
          : null
      );
    }

    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "PAYMENT_STATUS_UPDATE",
        entityType: "Booking",
        entityId: bookingId,
        details: `Updated payment status to: ${paymentStatus}`
      });
    }
  };

  const toggleChecklistItem = (bookingId: string, stepId: string) => {
    const targetBooking = bookings.find((b) => b.id === bookingId);
    const targetStep = targetBooking?.checklist.find((item) => item.id === stepId);
    const nextCompleted = targetStep ? !targetStep.isCompleted : true;

    // Sync to backend in background
    api.bookings.toggleChecklist(bookingId, stepId, nextCompleted).catch((err) => {
      console.warn("Backend checklist sync notice:", err?.message);
    });

    setBookings((prev) =>
      prev.map((b) => {
        if (b.id !== bookingId) return b;
        const updatedChecklist = b.checklist.map((item) => {
          if (item.id !== stepId) return item;
          return {
            ...item,
            isCompleted: nextCompleted,
            completedAt: nextCompleted
              ? new Date().toLocaleString("de-DE", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit"
                })
              : undefined,
            completedBy: nextCompleted ? (role === "agent" ? "Handling Agent" : "Flight Dispatcher") : undefined
          };
        });
        return { ...b, checklist: updatedChecklist, updatedAt: new Date().toISOString() };
      })
    );

    if (activeBooking && activeBooking.id === bookingId) {
      setActiveBooking((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          checklist: prev.checklist.map((item) => {
            if (item.id !== stepId) return item;
            return {
              ...item,
              isCompleted: nextCompleted,
              completedAt: nextCompleted
                ? new Date().toLocaleString("de-DE", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit"
                  })
                : undefined,
              completedBy: nextCompleted ? (role === "agent" ? "Handling Agent" : "Flight Dispatcher") : undefined
            };
          })
        };
      });
    }

    if (selectedBookingForDetail && selectedBookingForDetail.id === bookingId) {
      setSelectedBookingForDetail((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          checklist: prev.checklist.map((item) => {
            if (item.id !== stepId) return item;
            return {
              ...item,
              isCompleted: nextCompleted,
              completedAt: nextCompleted
                ? new Date().toLocaleString("de-DE", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit"
                  })
                : undefined,
              completedBy: nextCompleted ? (role === "agent" ? "Handling Agent" : "Flight Dispatcher") : undefined
            };
          })
        };
      });
    }
  };

  const convertQuoteToBooked = async (bookingId: string, bookingCandidate?: Booking): Promise<Booking> => {
    const target = bookings.find((booking) => booking.id === bookingId) || bookingCandidate;
    if (!target || target.isCancelled) throw new Error("This quote iteration cannot be booked.");

    // Only the server can book (it refuses unless the agreement is signed); nothing is booked on this device alone
    const response = await api.quotes.convertToBooking(bookingId, bookingCandidate);
    const persisted: Booking = normalizeBooking(response?.data || response);

    const familyKey = getQuoteIterationGroupKey(target);
    const updatedAt = new Date().toISOString();
    setBookings((prev) => prev.map((booking) => {
      if (booking.id === persisted.id) return persisted;
      if (getQuoteIterationGroupKey(booking) !== familyKey) return booking;
      // If this iteration was already booked, keep it booked and active (revisions add to base contract)
      if (booking.isBooked) {
        return {
          ...booking,
          quoteGroupId: persisted.quoteGroupId,
          tripId: persisted.tripId,
        };
      }
      return {
        ...booking,
        quoteGroupId: persisted.quoteGroupId,
        tripId: persisted.tripId,
        isBooked: false,
        isCancelled: true,
        status: "cancelled",
        quoteStatus: "expired",
        cancellationReason: `Superseded by booked revision ${persisted.bookingRevisionId || persisted.tripNumber || persisted.id}`,
        supersededBy: persisted.id,
        updatedAt
      };
    }));
    // Do NOT open detail drawer popup - move directly to bookings page
    setSelectedBookingForDetail(null);
    if (activeBooking?.id === bookingId) setActiveBooking(persisted);
    setActiveNav("bookings");
    return persisted;
  };

  const sendQuoteToAgent = (bookingId: string) => {
    const target = bookings.find((booking) => booking.id === bookingId);
    if (!target || target.isCancelled || target.isBooked) return;

    const sentQuote: Booking = {
      ...target,
      quoteStatus: "sent",
      status: "quote_sent",
      updatedAt: new Date().toISOString()
    };
    setBookings((prev) => prev.map((booking) => booking.id === bookingId ? sentQuote : booking));
    if (selectedBookingForDetail?.id === bookingId) setSelectedBookingForDetail(sentQuote);

    api.quotes.send(bookingId)
      .catch((err) => console.warn("Quote email dispatch notice:", err.message));
  };

  const refreshBookings = async (): Promise<Booking[]> => {
    setIsBookingsLoading(true);
    try {
      const [bookingsRes, quotesRes] = await Promise.allSettled([
        api.bookings.list({ limit: 100 }),
        api.quotes.list({ limit: 100 })
      ]);

      const itemsMap = new Map<string, any>();

      if (bookingsRes.status === "fulfilled" && Array.isArray(bookingsRes.value?.data)) {
        bookingsRes.value.data.forEach((b: any) => {
          const id = b.id || b._id;
          if (id) itemsMap.set(String(id), b);
        });
      }

      if (quotesRes.status === "fulfilled") {
        const qList = (quotesRes.value as any)?.quotes || (quotesRes.value as any)?.data;
        if (Array.isArray(qList)) {
          qList.forEach((q: any) => {
            const id = q.id || q._id;
            if (id && !itemsMap.has(String(id))) {
              itemsMap.set(String(id), q);
            }
          });
        }
      }

      // When the backend answered, it is the source of truth even if empty.
      const backendAnswered = bookingsRes.status === "fulfilled" && Array.isArray(bookingsRes.value?.data);
      if (backendAnswered || itemsMap.size > 0) {
        const normalized = Array.from(itemsMap.values()).map(normalizeBooking);
        setBookings(normalized);
        setBookingsSource("backend");
        return normalized;
      }
    } catch (err: any) {
      console.warn("Backend bookings & quotes fetch notice:", err?.message);
    } finally {
      setIsBookingsLoading(false);
    }
    return bookings;
  };

  const refreshAgentRequests = async (): Promise<AgentRequest[]> => {
    try {
      const response = await api.agentRequests.list({ limit: 100 });
      if (!Array.isArray(response?.data)) throw new Error("Backend returned an invalid agent request list.");
      const normalized = response.data.map(normalizeAgentRequest);
      setAgentRequests(normalized);
      setAgentRequestsLoaded(true);
      return normalized;
    } catch (error) {
      console.warn("Backend agent requests fetch notice:", error);
      return agentRequests;
    }
  };

  // Load the requests from the backend as soon as someone is signed in, then keep them fresh
  useEffect(() => {
    if (!isAuthenticated) return;
    refreshAgentRequests().catch(() => {});
    const interval = setInterval(() => {
      refreshAgentRequests().catch(() => {});
    }, 60000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, currentUser?.email]);

  const addAgentRequest = async (
    reqData: Omit<AgentRequest, "id" | "createdAt" | "status">
  ): Promise<AgentRequest> => {
    const airportCodes = reqData.route.match(/\b[A-Z]{4}\b/g) || [];
    const response = await api.agentRequests.create({
      type: reqData.type,
      title: reqData.title || `Quote Request: ${reqData.route}`,
      agentName: reqData.agentName,
      agentEmail: reqData.agentEmail,
      clientName: reqData.clientName,
      clientEmail: reqData.clientEmail,
      clientPhone: reqData.clientPhone,
      route: reqData.route,
      originIcao: reqData.originIcao || airportCodes[0] || "LSGG",
      destIcao: reqData.destIcao || airportCodes[airportCodes.length - 1] || "LFMN",
      flightDate: reqData.flightDate || new Date().toISOString().slice(0, 10),
      returnDate: reqData.returnFlightDate,
      paxCount: reqData.paxCount || 1,
      tripType: reqData.tripType,
      aircraftCategory: "any",
      preferredAircraft: reqData.aircraftPreference || "",
      budget: 0,
      priority: reqData.priority || "normal",
      notes: reqData.specialRequests || reqData.budgetNotes || "",
      companyName: reqData.companyName,
      clientAddress: reqData.clientAddress,
      clientCityCountry: reqData.clientCityCountry,
      clientVatNumber: reqData.clientVatNumber,
      departureTime: reqData.departureTime,
      budgetNotes: reqData.budgetNotes,
      luggageCount: reqData.luggageCount,
      hasPets: reqData.hasPets,
      petDetails: reqData.petDetails || reqData.pets,
      groundTransportation: reqData.groundTransportation,
      helicopterTransfer: reqData.helicopterTransfer,
      agentMarginPct: reqData.agentMarginPct,
      specialNeeds: reqData.specialNeeds,
      isFlexibleTime: reqData.isFlexibleTime,
      limousineService: reqData.limousineService,
      luxuryCarRental: reqData.luxuryCarRental,
      helicopterService: reqData.helicopterService,
      deicingInsurance: reqData.deicingInsurance,
      carbonOffset: reqData.carbonOffset,
      cancellationInsurance: reqData.cancellationInsurance,
      additionalLegs: reqData.multiLegs,
    });
    const newReq = normalizeAgentRequest(response.data);
    setAgentRequests((prev) => [newReq, ...prev.filter((request) => request.id !== newReq.id)]);

    // Create a notification for admin
    const newNotif: Notification = {
      id: `notif-${Date.now()}`,
      type: "info",
      title: "New Curator request",
      message: `${newReq.agentName} submitted a ${newReq.type} request for ${newReq.route} (${newReq.clientName}).`,
      timestamp: "Just now",
      read: false,
      entityId: newReq.id,
      entityType: "request"
    };
    setNotifications((prev) => [newNotif, ...prev]);

    addAuditEntry({
      userEmail: newReq.agentEmail,
      userName: newReq.agentName,
      action: "REQUEST_SUBMITTED",
      entityType: "AgentRequest",
      entityId: newReq.id,
      details: `Submitted ${newReq.type} request for route ${newReq.route}`
    });

    return newReq;
  };

  const updateAgentRequestStatus = (reqId: string, status: RequestStatus, bookingId?: string, adminNotes?: string) => {
    setAgentRequests((prev) =>
      prev.map((r) =>
        r.id === reqId
          ? {
              ...r,
              status,
              ...(bookingId ? { generatedBookingId: bookingId } : {}),
              ...(adminNotes ? { adminNotes } : {})
            }
          : r
      )
    );
    api.agentRequests.updateStatus(reqId, status).catch((err) => console.log("Backend sync note:", err.message));

    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "REQUEST_STATUS_UPDATE",
        entityType: "AgentRequest",
        entityId: reqId,
        details: `Updated request status to ${status}${adminNotes ? ` (${adminNotes})` : ""}`
      });
    }
  };

  const updateAgentRequestAvinodeId = (reqId: string, avInodeId: string) => {
    setAgentRequests((prev) =>
      prev.map((r) => (r.id === reqId ? { ...r, avInodeId } : r))
    );
  };

  const addSourcingOption = (reqId: string, option: Omit<SourcingOption, "id" | "createdAt">) => {
    const newOption: SourcingOption = {
      ...option,
      id: `src-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      createdAt: new Date().toISOString()
    };

    setAgentRequests((prev) =>
      prev.map((r) => {
        if (r.id !== reqId) return r;
        const existing = r.sourcingOptions || [];
        return {
          ...r,
          status: r.status === "pending" ? "in_sourcing" : r.status,
          sourcingOptions: [newOption, ...existing]
        };
      })
    );

    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "SOURCING_LOG_ADDED",
        entityType: "AgentRequest",
        entityId: reqId,
        details: `Added sourcing option: ${newOption.operatorName} (${newOption.aircraftType}) - ${newOption.currency} ${newOption.price}`
      });
    }
  };

  const addMessage = (reqId: string, message: Omit<RequestMessage, "id" | "timestamp">) => {
    const newMsg: RequestMessage = {
      ...message,
      id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    };

    setAgentRequests((prev) =>
      prev.map((r) => {
        if (r.id !== reqId) return r;
        const existing = r.messages || [];
        return {
          ...r,
          messages: [...existing, newMsg]
        };
      })
    );

    api.agentRequests
      .addMessage(reqId, message.content, (message as any).attachments)
      .catch((err) => console.log("Backend message sync notice:", err.message));

    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "MESSAGE_POSTED",
        entityType: "AgentRequest",
        entityId: reqId,
        details: `Message from ${message.senderName}: "${message.content.substring(0, 40)}${message.content.length > 40 ? "..." : ""}"`
      });
    }
  };

  const fulfillRequest = async (req: AgentRequest): Promise<void> => {
    const existingBooking = bookings.find((b) => b.id === req.bookingId || b.id === req.generatedBookingId);
    if (existingBooking) {
      updateAgentRequestStatus(req.id, "completed", existingBooking.id, "Generated & dispatched to agent");
      const docType: DocumentType =
        req.type === "quote" ? "quotation" : req.type === "flight_brief" ? "flight_brief" : "invoice";
      openDocument(existingBooking, docType);
      return;
    }

    const origCode = req.originIcao || "LSGG";
    const destCode = req.destIcao || "LFMN";
    const origAirport = findAirportByCode(origCode);
    const destAirport = findAirportByCode(destCode);
    const dist = calculateDistanceNm(
      origAirport.coordinates?.lat || 46.2,
      origAirport.coordinates?.lng || 6.1,
      destAirport.coordinates?.lat || 43.6,
      destAirport.coordinates?.lng || 7.2
    );
    const flightMinutes = estimateFlightTimeMinutes(dist);

    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const newAccountNumber = `${Math.floor(200000 + Math.random() * 800000)}`;

    const matchedAircraft =
      fleetData.find((a) =>
        req.aircraftPreference?.toLowerCase().includes(a.name.toLowerCase()) ||
        req.aircraftPreference?.toLowerCase().includes(a.category.toLowerCase())
      ) || fleetData[0];

    const generatedLegs: FlightLeg[] = [
      {
        legNumber: 1,
        flightDate: req.flightDate || "2026-10-24",
        origin: origAirport,
        destination: destAirport,
        departureTimeLocal: req.departureTime ? `${req.departureTime} h` : "11:00 h",
        arrivalTimeLocal: "12:15 h",
        flightTimeFormatted: formatFlightTime(flightMinutes),
        paxCount: req.paxCount || 2,
        flightNumber: "",
        aircraftRegistration: "",
        crew: [
          { role: "CMDR", name: "Capt. Audrain, Emmanuel", phone: "+43 664 8489 904" },
          { role: "F/O", name: "El Hassani Amrani, Hajar", phone: "+43 664 8489 928" }
        ],
        passengers: [
          { id: "p1", fullName: req.clientName, isLeadPassenger: true }
        ],
        departureHandling: {
          name: `${origAirport.name} FBO`,
          airportCode: origAirport.icao,
          phone: "+41 58 158 1811",
          email: `ops@${origAirport.icao.toLowerCase()}.handling.aero`
        },
        arrivalHandling: {
          name: `${destAirport.name} FBO`,
          airportCode: destAirport.icao,
          phone: "+33 493 213737",
          email: `ops@${destAirport.icao.toLowerCase()}.handling.aero`
        }
      }
    ];

    if (req.tripType === "round_trip" || req.returnFlightDate) {
      generatedLegs.push({
        legNumber: 2,
        flightDate: req.returnFlightDate || req.flightDate,
        origin: destAirport,
        destination: origAirport,
        departureTimeLocal: "16:00 h",
        arrivalTimeLocal: "17:15 h",
        flightTimeFormatted: formatFlightTime(flightMinutes),
        paxCount: req.paxCount || 2,
        flightNumber: "",
        aircraftRegistration: "",
        crew: [
          { role: "CMDR", name: "Capt. Audrain, Emmanuel", phone: "+43 664 8489 904" },
          { role: "F/O", name: "El Hassani Amrani, Hajar", phone: "+43 664 8489 928" }
        ],
        passengers: [
          { id: "p2", fullName: req.clientName, isLeadPassenger: true }
        ],
        departureHandling: {
          name: `${destAirport.name} FBO`,
          airportCode: destAirport.icao,
          phone: "+33 493 213737",
          email: `ops@${destAirport.icao.toLowerCase()}.handling.aero`
        },
        arrivalHandling: {
          name: `${origAirport.name} FBO`,
          airportCode: origAirport.icao,
          phone: "+41 58 158 1811",
          email: `ops@${origAirport.icao.toLowerCase()}.handling.aero`
        }
      });
    }

    const calculatedPricing = calculatePricing(
      matchedAircraft,
      generatedLegs,
      {
        limousineService: !!req.limousineService,
        luxuryCarRental: !!req.luxuryCarRental,
        helicopterService: !!req.helicopterService,
        vipCateringDetails: req.specialRequests || "Complimentary VIP Catering",
        deicingInsurance: req.deicingInsurance || "none",
        deicingCostPerLeg: req.deicingInsurance === "at_reservation" ? 400 : req.deicingInsurance === "within_48h" ? 800 : 0,
        carbonOffset: req.carbonOffset || "neutral",
        carbonOffsetRatePerHour: 33,
        cancellationInsurance: !!req.cancellationInsurance
      },
      "EUR"
    );

    const newBooking: Booking = {
      id: "",
      tripId: "",
      quoteGroupId: "",
      quoteId: "",
      quoteReference: "",
      tripNumber: "",
      invoiceNumber: "",
      accountNumber: newAccountNumber,
      contractDate: new Date().toLocaleDateString("de-DE"),
      quoteExpirationDate: new Date(Date.now() + 86400000 * 2).toLocaleDateString("de-DE") + ", 18:00z",
      paymentDueDate: req.invoiceDueDate || new Date(Date.now() + 86400000 * 3).toLocaleDateString("de-DE"),
      status: req.type === "quote" ? "quote_sent" : "confirmed",
      paymentStatus: "unpaid",
      quoteStatus: req.type === "quote" ? "sent" : undefined,
      quoteVersion: 1,
      sourcingOptions: req.sourcingOptions || [],
      tripType: req.tripType || (req.returnFlightDate ? "round_trip" : "one_way"),
      aircraft: matchedAircraft,
      client: {
        fullName: req.clientName,
        companyName: req.companyName,
        streetAddress: req.clientAddress || "3606 Enterprise Ave",
        cityPostalCountry: req.clientCityCountry || "FL-34104 Naples, United States",
        phone: req.clientPhone,
        email: req.clientEmail,
        vatNumber: req.clientVatNumber
      },
      operator: defaultOperator,
      legs: generatedLegs,
      pricing: calculatedPricing,
      services: {
        limousineService: !!req.limousineService,
        luxuryCarRental: !!req.luxuryCarRental,
        helicopterService: !!req.helicopterService,
        vipCateringDetails: req.specialRequests || "Taittinger Champagne and fine hors d'oeuvres",
        deicingInsurance: req.deicingInsurance || "none",
        deicingCostPerLeg: req.deicingInsurance === "at_reservation" ? 400 : req.deicingInsurance === "within_48h" ? 800 : 0,
        carbonOffset: req.carbonOffset || "neutral",
        carbonOffsetRatePerHour: 33,
        cancellationInsurance: !!req.cancellationInsurance
      },
      checklist: [
        { id: "step-1", label: "Aircraft Airworthiness & ARC Validity Verified", category: "aircraft", isCompleted: true, completedAt: "Just now", completedBy: "Flight Dispatcher", requiredForDispatch: true },
        { id: "step-2", label: "ATC Eurocontrol Flight Plan Filed & Accepted", category: "permits", isCompleted: true, completedAt: "Just now", completedBy: "Flight Dispatcher", requiredForDispatch: true },
        { id: "step-3", label: "Origin & Destination FBO Ramp Handling Booked", category: "ground", isCompleted: false, requiredForDispatch: true },
        { id: "step-4", label: "Airport Slots & PPR Cleared", category: "permits", isCompleted: false, requiredForDispatch: true }
      ],
      agentName: req.agentName,
      agentEmail: req.agentEmail,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const response = await api.agentRequests.fulfill(req.id, newBooking);
    const persistedBooking = normalizeBooking(response.data?.booking);
    const persistedRequest = response.data?.request;
    setBookings((prev) => [persistedBooking, ...prev.filter((booking) => booking.id !== persistedBooking.id)]);
    setBookingsSource("backend");
    if (persistedRequest) {
      setAgentRequests((prev) => prev.map((request) =>
        request.id === req.id
          ? { ...persistedRequest, id: persistedRequest.id || persistedRequest._id }
          : request
      ));
    }
    const docType: DocumentType =
      req.type === "quote" ? "quotation" : req.type === "flight_brief" ? "flight_brief" : "invoice";

    // Auto-deliver in-app message to agent with the generated document attached
    const docName = req.type === "quote" ? "Quotation" : req.type === "flight_brief" ? "Flight Brief" : "Tax Invoice";
    sendMessage({
      channel: "broker_desk",
      recipientEmail: req.agentEmail,
      recipientName: req.agentName,
      recipientRole: "agent",
      content: `Official ${docName} compiled and delivered for ${req.clientName} (${req.route}). Booking reference: ${persistedBooking.tripNumber}.`,
      tripNumber: persistedBooking.tripNumber,
      requestId: req.id,
      attachments: [
        {
          name: `Official_${docName}_${persistedBooking.tripNumber}.pdf`,
          type: req.type === "quote" ? "quotation" : req.type === "flight_brief" ? "flight_brief" : "invoice",
          tripNumber: persistedBooking.tripNumber,
          docType: docType,
          fileSize: "285 KB"
        }
      ]
    }).catch(() => {});

    openDocument(persistedBooking, docType);
  };

  const addClient = (client: ClientRecord) => {
    setClients((prev) => [client, ...prev]);
    api.clients.create(client).catch((err) => console.log("Backend sync note:", err.message));
    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "CLIENT_CREATED",
        entityType: "Client",
        entityId: client.id,
        details: `Created client account: ${client.fullName} (${client.companyName || "Private"})`
      });
    }
  };

  // Accounts are kept on the backend too, so a new account shows on every device
  const saveAccountRecord = (acc: AccountRecord) => {
    if (!acc?.accountNumber || !acc.name) return;
    const { quoteDefaults: _qd, ...record } = acc as any;
    api.accountPreferences
      .saveRecord(acc.accountNumber, record)
      .catch((err) => console.warn("Backend account save notice:", err?.message));
  };

  const addAccount = (acc: AccountRecord) => {
    setAccounts((prev) => {
      const next = [acc, ...prev.filter((a) => a.id !== acc.id && a.accountNumber !== acc.accountNumber)];
      try { localStorage.setItem("orbelo_accounts_v2", JSON.stringify(next)); } catch {}
      return next;
    });
    saveAccountRecord(acc);
    addAuditEntry({
      userEmail: currentUser?.email || "admin@orbelo.com",
      userName: currentUser?.name || "System Admin",
      action: "ACCOUNT_CREATED",
      entityType: "Account",
      entityId: acc.accountNumber || acc.id,
      details: `Created new account "${acc.name}" (${acc.accountType}) in ${acc.country}${acc.isAgent ? " [Curator account]" : ""}`
    });
  };

  const updateAccount = (id: string, updates: Partial<AccountRecord>) => {
    setAccounts((prev) => {
      const next = prev.map((a) => (a.id === id ? { ...a, ...updates } : a));
      try { localStorage.setItem("orbelo_accounts_v2", JSON.stringify(next)); } catch {}
      return next;
    });
    // Anything other than the quote builder defaults is an edit of the account itself
    if (Object.keys(updates).some((k) => k !== "quoteDefaults")) {
      const before = accounts.find((a) => a.id === id);
      if (before) saveAccountRecord({ ...before, ...updates } as AccountRecord);
    }
    // Quote builder defaults are also kept on the backend, per account number
    if (updates.quoteDefaults) {
      const acc = accounts.find((a) => a.id === id);
      const accountNumber = acc?.accountNumber || id;
      const d = updates.quoteDefaults;
      api.accountPreferences
        .save(accountNumber, {
          accountId: id,
          quoteDefaults: {
            authorisedOwnerId: d.authorisedOwnerId || "",
            isHandledByPa: Boolean(d.isHandledByPa),
            assistantContactId: d.assistantContactId || "",
            ...(d.sendDocsTo ? { sendDocsTo: d.sendDocsTo } : {}),
            ...(d.signsAgreement ? { signsAgreement: d.signsAgreement } : {})
          }
        })
        .catch((err) => console.log("Backend sync note:", err?.message));
    }
  };

  const deleteAccount = (id: string) => {
    setAccounts((prev) => {
      const next = prev.filter((a) => a.id !== id);
      try { localStorage.setItem("orbelo_accounts_v2", JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const addContact = (contact: ContactRecord) => {
    setContacts((prev) => {
      const next = [contact, ...prev].sort((a, b) => a.lastName.localeCompare(b.lastName));
      try { localStorage.setItem("orbelo_contacts_v2", JSON.stringify(next)); } catch {}
      return next;
    });
    api.contacts.create(contact).catch((err) => console.warn("Backend contact create notice:", err.message));
    addAuditEntry({
      userEmail: currentUser?.email || "admin@orbelo.com",
      userName: currentUser?.name || "System Admin",
      action: "CONTACT_CREATED",
      entityType: "Contact",
      entityId: contact.id,
      details: `Created contact profile for ${personFullName(contact)} (${contact.country})${contact.isAgent ? " [Agent Contact]" : ""}`
    });
  };

  const updateContact = (id: string, updates: Partial<ContactRecord>) => {
    setContacts((prev) => {
      const next = prev.map((c) => (c.id === id ? { ...c, ...updates } : c)).sort((a, b) => a.lastName.localeCompare(b.lastName));
      try { localStorage.setItem("orbelo_contacts_v2", JSON.stringify(next)); } catch {}
      return next;
    });
    api.contacts.update(id, updates).catch((err) => console.warn("Backend contact update notice:", err.message));
  };

  const deleteContact = (id: string) => {
    setContacts((prev) => {
      const next = prev.filter((c) => c.id !== id);
      try { localStorage.setItem("orbelo_contacts_v2", JSON.stringify(next)); } catch {}
      return next;
    });
    api.contacts.delete(id).catch((err) => console.warn("Backend contact delete notice:", err.message));
  };

  const reviseBookingRoute = async (
    bookingId: string,
    newLegs: FlightLeg[],
    reason: string,
    pricingOverrides?: Partial<PricingBreakdown>
  ): Promise<void> => {
    const original = bookings.find((booking) => booking.id === bookingId);
    if (!original) throw new Error("The booking could not be found.");
    const pricing: PricingBreakdown = pricingOverrides
      ? { ...original.pricing, ...pricingOverrides }
      : calculatePricing(original.aircraft, newLegs, original.services, original.pricing.currency || "EUR");
    const response = await api.bookings.revise(bookingId, {
      legs: newLegs,
      pricing,
      revisionReason: reason,
    });
    const revised = normalizeBooking(response.data);
    setBookings((prev) => [revised, ...prev]);
    if (selectedBookingForDetail?.id === bookingId) setSelectedBookingForDetail(revised);
    if (activeBooking?.id === bookingId) setActiveBooking(revised);
    addAuditEntry({
      userEmail: currentUser?.email || "ops@orbelo.com",
      userName: currentUser?.name || "Flight Operations",
      action: "TRIP_ROUTE_REVISED",
      entityType: "Booking",
      entityId: revised.bookingRevisionId || revised.id,
      details: `Altered trip route for ${revised.bookingRevisionId || revised.tripId}: ${reason}.`
    });
  };

  const reviseBookingWithCreditNote = async (
    bookingId: string,
    overrides: Partial<Booking>,
    reason: string
  ): Promise<Booking | null> => {
    const original = bookings.find((booking) => booking.id === bookingId);
    const originalIsBooked = original && (
      original.isBooked || ["confirmed", "dispatched", "in_flight", "completed", "flown"].includes(original.status)
    );
    if (!original || original.isCancelled || !originalIsBooked) return null;

    const nextPricing = overrides.pricing
      ? { ...original.pricing, ...overrides.pricing }
      : original.pricing;
    const previousTotal = original.pricing.totalFlightPrice || 0;
    const nextTotal = nextPricing.totalFlightPrice || 0;
    const delta = overrides.isSupplementalRevision ? nextTotal : nextTotal - previousTotal;
    const response = await api.bookings.revise(bookingId, { ...overrides, revisionReason: reason });
    const revised = normalizeBooking(response.data);
    setBookings((prev) => [revised, ...prev]);
    if (selectedBookingForDetail?.id === bookingId) setSelectedBookingForDetail(revised);
    if (activeBooking?.id === bookingId) setActiveBooking(revised);

    addAuditEntry({
      userEmail: currentUser?.email || "ops@orbelo.com",
      userName: currentUser?.name || "Operations Desk",
      action: "BOOKING_REVISED",
      entityType: "Booking",
      entityId: revised.bookingRevisionId || revised.id,
      details: `Created booking revision ${revised.bookingRevisionId || revised.id} for trip ${revised.tripId}. ${overrides.isSupplementalRevision ? `Supplemental invoice amount: ${delta}.` : delta === 0 ? (revised.creditNotes?.length ? "Line adjustments recorded with no net price change." : "No price adjustment.") : `Credit note ${revised.creditNotes?.[0]?.creditNoteNumber || "generated"}: ${delta > 0 ? "client owes" : "refund due"} ${Math.abs(delta)}.`} ${reason}`
    });
    return revised;
  };

  const issueCreditNote = (
    bookingId: string,
    note: {
      amount?: number;
      reason: string;
      clientOwes: number;
      weOweClient: number;
      netBalance: number;
      originalTotal?: number;
      newTotal?: number;
      cancellationFee?: number;
      complementaryDeductions?: number;
      complementaryDeduction?: number;
    },
    extraUpdates?: Partial<Booking>
  ): { creditNoteNumber: string; booking: Booking | null } => {
    const creditNoteNumber = `CR-${Math.floor(100000 + Math.random() * 900000)}`;
    const todayFormatted = new Date().toLocaleDateString("de-DE");
    const creditRecord = {
      id: `cn-${Date.now()}`,
      number: creditNoteNumber,
      creditNoteNumber,
      date: todayFormatted,
      issueDate: todayFormatted,
      amount: note.amount ?? Math.abs(note.netBalance),
      ...note
    };

    const source = bookings.find((b) => b.id === bookingId) || null;
    let targetBooking: Booking | null = null;
    if (source) {
      const updatedAudit = [
        {
          id: `act-${Date.now()}`,
          action: "CREDIT_NOTE_ISSUED",
          details: `Official Credit Note ${creditNoteNumber} issued. Amount: €${creditRecord.amount.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Balance: Client owes €${note.clientOwes}, We owe €${note.weOweClient}, Net Balance: €${note.netBalance}.`,
          timestamp: new Date().toLocaleString(),
          author: currentUser?.name || "Finance Operations",
          docType: "credit_note"
        },
        ...(source.tripActionAudit || [])
      ];
      targetBooking = {
        ...source,
        creditNotes: [creditRecord, ...(source.creditNotes || [])],
        tripActionAudit: updatedAudit,
        ...(extraUpdates || {}),
        updatedAt: new Date().toISOString()
      };
      const next = targetBooking;
      setBookings((prev) => prev.map((b) => (b.id === bookingId ? next : b)));
      if (selectedBookingForDetail?.id === bookingId) setSelectedBookingForDetail(next);
      if (activeBooking?.id === bookingId) setActiveBooking(next);
      // Saved on the backend with the trip
      api.bookings
        .update(bookingId, {
          creditNotes: next.creditNotes,
          tripActionAudit: next.tripActionAudit,
          ...(extraUpdates || {})
        })
        .catch((err) => console.log("Backend sync note:", err?.message));
    }

    addAuditEntry({
      userEmail: currentUser?.email || "finance@orbelo.com",
      userName: currentUser?.name || "Finance Operations",
      action: "CREDIT_NOTE_CREATED",
      entityType: "CreditNote",
      entityId: creditNoteNumber,
      details: `Issued credit note ${creditNoteNumber} for booking ${bookingId}. Reason: "${note.reason}". Net balance: €${note.netBalance}`
    });
    return { creditNoteNumber, booking: targetBooking };
  };

  const reviseQuote = async (quoteIdOrTripId: string, overrides?: Partial<Booking>): Promise<Booking> => {
    const baseBooking = bookings.find(
      (b) => b.quoteId === quoteIdOrTripId || b.id === quoteIdOrTripId || b.tripId === quoteIdOrTripId
    ) || null;
    if (!baseBooking || baseBooking.isCancelled || baseBooking.isBooked) {
      throw new Error("This quote iteration is no longer available for revision.");
    }

    const related = bookings.filter((booking) =>
      getQuoteIterationGroupKey(booking) === getQuoteIterationGroupKey(baseBooking)
    );
    const getVersion = (booking: Booking) => {
      const explicitVersion = Number(booking.quoteVersion);
      if (Number.isFinite(explicitVersion) && explicitVersion > 0) return explicitVersion;
      const match = (booking.quoteId || booking.quoteReference || "").match(/-(?:V)?(\d+)$/i);
      return match ? Number(match[1]) : 1;
    };
    const latestVersion = Math.max(0, ...related.map(getVersion));
    if (getVersion(baseBooking) < latestVersion) {
      throw new Error("Only the latest quote iteration can be revised.");
    }

    const response = await api.quotes.revise(baseBooking.id, overrides);
    const revised = normalizeBooking(response?.data || response);
    const isBooked = Boolean(revised.isBooked);
    const now = new Date().toISOString();
    const quoteFamilyKey = getQuoteIterationGroupKey(baseBooking);
    setBookings((prev) => [
      revised,
      ...prev.map((booking) => {
        if (getQuoteIterationGroupKey(booking) === quoteFamilyKey && booking.id !== revised.id) {
          if (!booking.isCancelled && !booking.isBooked && !isBooked) {
            return {
              ...booking,
              quoteGroupId: revised.quoteGroupId,
              tripId: revised.tripId,
              isBooked: false,
              isCancelled: true,
              status: "cancelled" as const,
              quoteStatus: "expired" as const,
              cancellationReason: `Superseded by revision ${revised.quoteId}`,
              supersededBy: revised.id,
              updatedAt: now
            };
          }
          return {
            ...booking,
            isBooked: true,
            isCancelled: false,
            quoteGroupId: revised.quoteGroupId,
            tripId: revised.tripId,
          };
        }
        return booking;
      })
    ]);
    setActiveBooking(revised);
    setSelectedBookingForDetail(revised);
    addAuditEntry({
      userEmail: currentUser?.email || "broker@orbelo.com",
      userName: currentUser?.name || "Charter Broker",
      action: "QUOTE_REVISED",
      entityType: "Quote",
      entityId: revised.quoteId || revised.id,
      details: `Issued quote revision ${revised.quoteId || "—"} under Trip ${revised.tripId || "—"}.`
    });

    return revised;
  };

  const advanceQuoteToContract = async (quoteId: string, overrides: Partial<Booking>): Promise<Booking> => {
    const response = await api.quotes.advanceToContract(quoteId, overrides);
    const advanced = normalizeBooking(response.data);
    setBookings((prev) => prev.map((booking) => booking.id === advanced.id ? advanced : booking));
    if (selectedBookingForDetail?.id === advanced.id) setSelectedBookingForDetail(advanced);
    if (activeBooking?.id === advanced.id) setActiveBooking(advanced);
    return advanced;
  };

  const getTripRevisions = (tripId: string): Booking[] => {
    const raw = (tripId || "").toUpperCase();
    const token = extractFeToken(tripId);
    return bookings
      .filter((b) => {
        if (b.tripId?.toUpperCase() === raw || b.id?.toUpperCase() === raw || b.tripNumber?.toUpperCase() === raw) return true;
        if (token) {
          const bToken = extractFeToken(b.tripId || b.tripNumber || b.quoteId || b.quoteReference || b.id);
          if (bToken && bToken.toUpperCase() === token.toUpperCase()) return true;
        }
        return false;
      })
      .sort((a, b) => (a.quoteVersion || 1) - (b.quoteVersion || 1));
  };

  const syncPassengerToContact = (
    passenger: any,
    associatedAccountId?: string,
    associatedAccountName?: string,
    tripId?: string
  ) => {
    if (!passenger) return;
    const rawFullName = (passenger.fullName || passenger.name || "").trim();
    const nameParts = rawFullName.split(/\s+/).filter(Boolean);
    const pFirst = (passenger.firstName || passenger.first_name || nameParts[0] || "").trim();
    const pLast = (passenger.lastName || passenger.last_name || nameParts[nameParts.length - 1] || "").trim();
    const pPassport = (passenger.passportNumber || passenger.passport_number || "").trim();

    if (!pFirst && !pLast && !pPassport) return;

    setContacts((prev) => {
      const existingIdx = prev.findIndex((c) => {
        if (pPassport && c.passportDetails?.passportNumber && c.passportDetails.passportNumber.toLowerCase() === pPassport.toLowerCase()) {
          return true;
        }
        if (pFirst && pLast && c.firstName.toLowerCase() === pFirst.toLowerCase() && c.lastName.toLowerCase() === pLast.toLowerCase()) {
          return true;
        }
        return false;
      });

      if (existingIdx >= 0) {
        const existing = prev[existingIdx];
        const existingTrips = existing.tripsFlown || [];
        const nextTrips = tripId && !existingTrips.includes(tripId) ? [...existingTrips, tripId] : existingTrips;
        const updated: ContactRecord = {
          ...existing,
          prefix: passenger.prefix || existing.prefix,
          middleName1: passenger.middleName1 || nameParts.slice(1, -1)[0] || existing.middleName1,
          middleName2: passenger.middleName2 || existing.middleName2,
          lastName1: passenger.lastName1 || existing.lastName1,
          lastName2: passenger.lastName2 || existing.lastName2,
          suffix: passenger.suffix || existing.suffix,
          title: passenger.title || existing.title,
          associatedAccountId: associatedAccountId || existing.associatedAccountId,
          associatedAccountName: associatedAccountName || existing.associatedAccountName,
          tripsFlown: nextTrips,
          passportDetails: pPassport
            ? {
                passportNumber: pPassport,
                issuingCountry: passenger.nationality || existing.passportDetails?.issuingCountry || "United States",
                placeOfBirth: existing.passportDetails?.placeOfBirth || "",
                dateOfBirth: passenger.dateOfBirth || passenger.dob || existing.passportDetails?.dateOfBirth || "",
                expirationDate: passenger.passportExpiry || existing.passportDetails?.expirationDate || ""
              }
            : existing.passportDetails
        };
        const nextList = [...prev];
        nextList[existingIdx] = updated;
        try { localStorage.setItem("orbelo_contacts_v2", JSON.stringify(nextList)); } catch {}
        return nextList;
      }

      const newContact: ContactRecord = {
        id: `cnt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        prefix: passenger.prefix || "",
        firstName: pFirst || "Passenger",
        middleName1: passenger.middleName1 || nameParts.slice(1, -1)[0] || "",
        middleName2: passenger.middleName2 || "",
        middleName: passenger.middleName || "",
        lastName1: passenger.lastName1 || "",
        lastName2: passenger.lastName2 || "",
        lastName: pLast || "Guest",
        suffix: passenger.suffix || "",
        title: passenger.title || "Passenger",
        tripsFlown: tripId ? [tripId] : [],
        email: passenger.email || `${(pFirst || "pax").toLowerCase()}.${(pLast || "client").toLowerCase()}@client.vip`,
        phone: passenger.phone || "+1 555 019 2831",
        country: passenger.nationality || "United States",
        gender: (passenger.gender || "Other") as any,
        weightKg: Number(passenger.weightKg || 75),
        associatedAccountId: associatedAccountId || undefined,
        associatedAccountName: associatedAccountName || undefined,
        isAgent: false,
        bioIdType: "passport",
        passportDetails: pPassport
          ? {
              passportNumber: pPassport,
              issuingCountry: passenger.nationality || "United States",
              placeOfBirth: "",
              dateOfBirth: passenger.dateOfBirth || passenger.dob || "",
              expirationDate: passenger.passportExpiry || ""
            }
          : undefined,
        createdAt: new Date().toISOString()
      };

      const nextList = [newContact, ...prev];
      try { localStorage.setItem("orbelo_contacts_v2", JSON.stringify(nextList)); } catch {}
      return nextList;
    });
  };

  const getTripHistoryForContact = (contactId: string): Booking[] => {
    const contact = contacts.find((c) => c.id === contactId);
    if (!contact) return [];

    const pPassport = contact.passportDetails?.passportNumber?.toLowerCase();
    const cFull = personFullName(contact).toLowerCase().trim();
    // Older records may hold the name without the middle name
    const cShort = `${contact.firstName || ""} ${contact.lastName1 || contact.lastName || ""}`.toLowerCase().replace(/\s+/g, " ").trim();
    const sameName = (v?: string) => {
      const n = String(v || "").replace(/\s*\(lead\)\s*$/i, "").toLowerCase().replace(/\s+/g, " ").trim();
      return Boolean(n && (n === cFull || (cShort.length > 2 && n === cShort)));
    };
    const cEmail = contact.email?.toLowerCase().trim();

    return bookings.filter((b) => {
      if (contact.tripsFlown && (
        (b.tripId && contact.tripsFlown.includes(b.tripId)) ||
        (b.tripNumber && contact.tripsFlown.includes(b.tripNumber)) ||
        contact.tripsFlown.includes(b.id)
      )) {
        return true;
      }
      if (cEmail && b.client?.email?.toLowerCase().trim() === cEmail) return true;
      if (sameName(b.client?.fullName)) return true;

      if (Array.isArray(b.legs)) {
        for (const leg of b.legs) {
          if (Array.isArray(leg.passengers)) {
            for (const p of leg.passengers) {
              const passNo = (p.passportNumber || "").toLowerCase();
              if (pPassport && passNo && passNo === pPassport) return true;
              if ((p as any).contactId && (p as any).contactId === contact.id) return true;
              if (sameName(p.fullName || personFullName(p))) return true;
            }
          }
        }
      }
      return false;
    });
  };

  const agentConfirmQuote = (bookingId: string) => {
    let targetBooking: Booking | null = null;
    setBookings((prev) =>
      prev.map((b) => {
        if (b.id !== bookingId) return b;
        const updatedAudit = [
          {
            id: `act-${Date.now()}`,
            action: "AGENT_QUOTE_CONFIRMED",
            details: `Charter agent ${currentUser?.name || "Agent"} confirmed quote. Awaiting Super Admin final confirmation & payment verification.`,
            timestamp: new Date().toLocaleString(),
            author: currentUser?.name || "Curator",
            docType: "quotation"
          },
          ...(b.tripActionAudit || [])
        ];
        const updated: Booking = {
          ...b,
          agentConfirmedPendingSuperAdmin: true,
          quoteStatus: "pending",
          tripActionAudit: updatedAudit,
          updatedAt: new Date().toISOString()
        };
        targetBooking = updated;
        return updated;
      })
    );

    if (targetBooking) {
      if (selectedBookingForDetail?.id === bookingId) setSelectedBookingForDetail(targetBooking);
      if (activeBooking?.id === bookingId) setActiveBooking(targetBooking);
    }

    setNotifications((prev) => [
      {
        id: `notif-agent-conf-${Date.now()}`,
        type: "warning",
        title: "Curator confirmed a quote",
        message: `Curator ${currentUser?.name || ""} confirmed quote ${targetBooking?.quoteReference || bookingId}. Pending Super Admin confirmation and payment clearing.`,
        timestamp: "Just now",
        read: false,
        entityId: bookingId,
        entityType: "booking"
      },
      ...prev
    ]);
  };

  const superAdminConfirmQuote = async (bookingId: string): Promise<void> => {
    try {
      await convertQuoteToBooked(bookingId);
    } catch (error) {
      setNotifications((prev) => [{
        id: `notif-booking-failed-${Date.now()}`,
        type: "error",
        title: "Booking could not be confirmed",
        message: error instanceof Error ? error.message : "The backend could not confirm this quote.",
        timestamp: "Just now",
        read: false,
        entityId: bookingId,
        entityType: "booking"
      }, ...prev]);
      return;
    }

    const updatedAt = new Date().toISOString();
    setBookings((prev) => prev.map((booking) => booking.id === bookingId
      ? {
          ...booking,
          isSuperAdminConfirmed: true,
          agentConfirmedPendingSuperAdmin: false,
          updatedAt
        }
      : booking
    ));
  };

  const signCharterContract = (bookingId: string, signatoryName?: string) => {
    let targetBooking: Booking | null = null;
    setBookings((prev) =>
      prev.map((b) => {
        if (b.id !== bookingId) return b;
        const signatory = signatoryName || b.client.fullName;
        const updatedAudit = [
          {
            id: `act-${Date.now()}`,
            action: "CONTRACT_SIGNED",
            details: `Master Charter Agreement officially signed and executed by ${signatory}. Booking is fully confirmed and moved to active operations.`,
            timestamp: new Date().toLocaleString(),
            author: signatory,
            docType: "charter_agreement"
          },
          ...(b.tripActionAudit || [])
        ];
        const updated: Booking = {
          ...b,
          isContractSigned: true,
          contractSignedDate: new Date().toLocaleDateString("de-DE"),
          contractSignedBy: signatory,
          status: "confirmed",
          quoteStatus: "accepted",
          tripActionAudit: updatedAudit,
          updatedAt: new Date().toISOString()
        };
        targetBooking = updated;
        return updated;
      })
    );

    if (targetBooking) {
      if (selectedBookingForDetail?.id === bookingId) setSelectedBookingForDetail(targetBooking);
      if (activeBooking?.id === bookingId) setActiveBooking(targetBooking);
    }

    try {
      api.contracts.sign(bookingId, signatoryName).catch((e: any) => {
        console.log("Backend contract sign sync:", e.message);
      });
    } catch {}
  };

  // Backend services for creating and getting invoices, flight briefs, and contracts
  const getInvoices = (): Booking[] => {
    return bookings.filter((b) => b.invoiceNumber);
  };

  const createInvoice = async (invoiceData: Partial<Booking> | any): Promise<Booking> => {
    const response = await api.invoices.create(invoiceData);
    const persistedBooking = normalizeBooking(response.data);
    setBookings((prev) => [
      persistedBooking,
      ...prev.filter((booking) => booking.id !== persistedBooking.id),
    ]);

    addAuditEntry({
      userEmail: currentUser?.email || "ops@orbelo.com",
      userName: currentUser?.name || "Operations Desk",
      action: "INVOICE_CREATED",
      entityType: "Invoice",
      entityId: persistedBooking.invoiceNumber,
      details: `Generated commercial tax invoice INV-${persistedBooking.invoiceNumber} for trip ${persistedBooking.tripNumber} (${invoiceData.client?.fullName})`
    });

    return persistedBooking;
  };

  const getFlightBriefs = (): Booking[] => {
    return bookings.filter((b) => b.tripNumber && b.legs && b.legs.length > 0);
  };

  const createFlightBrief = async (briefData: Partial<Booking> | any): Promise<Booking> => {
    const response = await api.flightBriefs.create(briefData);
    const persistedBooking = normalizeBooking(response.data);
    setBookings((prev) => [
      persistedBooking,
      ...prev.filter((booking) => booking.id !== persistedBooking.id),
    ]);
    setBookingsSource("backend");
    const contactResponse = await api.flightBriefs.syncPassengers(
      persistedBooking.id,
      (persistedBooking.legs || []).flatMap((leg) => leg.passengers || []),
      persistedBooking.accountNumber
    );
    if (contactResponse?.data?.length) {
      setContacts((prev) => {
        const synced = contactResponse.data.map((contact: any) => ({
          ...contact,
          id: contact.id || contact._id
        }));
        const syncedIds = new Set(synced.map((contact: ContactRecord) => contact.id));
        const next = [...synced, ...prev.filter((contact) => !syncedIds.has(contact.id))];
        try { localStorage.setItem("orbelo_contacts_v2", JSON.stringify(next)); } catch {}
        return next;
      });
    }

    addAuditEntry({
      userEmail: currentUser?.email || "dispatch@orbelo.com",
      userName: currentUser?.name || "Dispatch Command",
      action: "FLIGHT_BRIEF_CREATED",
      entityType: "FlightBrief",
      entityId: persistedBooking.tripNumber,
      details: `Generated flight operations brief for Trip ${persistedBooking.tripNumber} (${briefData.client?.fullName})`
    });

    return persistedBooking;
  };

  const getContracts = (): Booking[] => {
    return bookings.filter((b) => b.tripNumber || b.isContractSigned);
  };

  const createContract = async (contractData: Partial<Booking> | any): Promise<Booking> => {
    let contractRecord = contractData;
    const existing = bookings.find((booking) => booking.id && booking.id === contractData.id);
    if (existing?.quoteId && !existing.isBooked) {
      const conversion = await api.quotes.convertToBooking(existing.id);
      contractRecord = { ...contractData, ...conversion.data };
    }

    const response = await api.contracts.create({
      ...contractRecord,
      isBooked: true,
      status: "confirmed",
      quoteStatus: "accepted",
    });
    const persistedBooking = normalizeBooking(response.data);
    const contractRef = `CA-${persistedBooking.tripNumber}`;
    setBookings((prev) => [
      persistedBooking,
      ...prev.filter((booking) => booking.id !== persistedBooking.id),
    ]);
    setBookingsSource("backend");

    addAuditEntry({
      userEmail: currentUser?.email || "legal@orbelo.com",
      userName: currentUser?.name || "Legal Operations",
      action: "CONTRACT_CREATED",
      entityType: "Contract",
      entityId: contractRef,
      details: `Generated aircraft charter agreement ${contractRef} for trip ${persistedBooking.tripNumber} (${persistedBooking.client?.fullName})`
    });

    return persistedBooking;
  };

  const addOperator = (op: OperatorRecord): Promise<OperatorRecord> => {
    setOperators((prev) => [op, ...prev]);
    const saved = api.operators
      .create(op)
      .then((res: any) => {
        // The backend's record (its id, checklist) replaces the local one; the same AOC returns the existing operator
        const rec = res && (res.data || res);
        if (rec && (rec._id || rec.id)) {
          const merged = { ...op, ...rec, id: String(rec.id || rec._id) } as OperatorRecord;
          setOperators((prev) => {
            const others = prev.filter((o) => o.id !== op.id && o.id !== merged.id);
            return [merged, ...others];
          });
          return merged;
        }
        return op;
      })
      .catch((err) => {
        setOperators((prev) => prev.filter((o) => o.id !== op.id));
        throw err;
      });
    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "OPERATOR_ADDED",
        entityType: "Operator",
        entityId: op.id,
        details: `Added new operator: ${op.legalName} (${op.aocNumber})`
      });
    }
    return saved;
  };

  const updateOperatorStatus = (opId: string, status: OperatorRecord["status"]) => {
    setOperators((prev) =>
      prev.map((op) => (op.id === opId ? { ...op, status } : op))
    );
    api.operators.updateStatus(opId, status).catch((err) => console.log("Backend sync note:", err.message));
    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "OPERATOR_STATUS_CHANGED",
        entityType: "Operator",
        entityId: opId,
        details: `Updated operator status to: ${status}`
      });
    }
  };

  const updateOperatorChecklist = (
    opId: string,
    docId: string,
    status: "pass" | "fail" | "pending",
    notes?: string
  ) => {
    setOperators((prev) =>
      prev.map((op) => {
        if (op.id !== opId) return op;
        const updatedChecklist = op.qualificationChecklist.map((doc) =>
          doc.id === docId ? { ...doc, status, ...(notes !== undefined ? { notes } : {}) } : doc
        );
        return { ...op, qualificationChecklist: updatedChecklist };
      })
    );
    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "OPERATOR_DOC_CHECKED",
        entityType: "Operator",
        entityId: opId,
        details: `Updated qualification doc ${docId} to ${status}`
      });
    }
  };

  const markNotificationRead = (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
    api.notifications.markRead(id).catch((err) => console.log("Backend sync note:", err.message));
  };

  // ─── In-App Messaging Methods ──────────────────────────────────────────────
  const sendMessage = async (msgData: {
    channel?: string;
    recipientEmail?: string;
    recipientName?: string;
    recipientRole?: string;
    content: string;
    tripNumber?: string;
    requestId?: string;
    attachments?: MessageAttachment[];
  }) => {
    const sEmail = (currentUser?.email || (role === "agent" ? "agent@orbelo.com" : "admin@orbelo.com")).trim().toLowerCase();
    const rEmail = msgData.recipientEmail ? msgData.recipientEmail.trim().toLowerCase() : undefined;
    const finalChannel = msgData.channel && msgData.channel !== "direct"
      ? msgData.channel
      : (rEmail ? "direct" : "operations");

    const newMsg: AppMessage = {
      id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      channel: finalChannel,
      senderId: currentUser?.id || "",
      senderName: currentUser?.name || (role === "agent" ? "Marcus Vance" : "Operations Desk"),
      senderEmail: sEmail,
      senderRole: (currentUser?.role || role || "operations") as any,
      recipientEmail: rEmail,
      recipientName: msgData.recipientName,
      recipientRole: msgData.recipientRole,
      content: msgData.content,
      tripNumber: msgData.tripNumber,
      requestId: msgData.requestId,
      attachments: msgData.attachments,
      timestamp: new Date().toISOString().replace("T", " ").substring(0, 16),
      read: true,
    };

    setMessages((prev) => {
      const next = [...prev, newMsg];
      try {
        localStorage.setItem("orbelo_messages_v2", JSON.stringify(next));
      } catch {}
      return next;
    });

    api.messages
      .send({
        channel: finalChannel,
        recipientEmail: rEmail,
        recipientName: msgData.recipientName,
        recipientRole: msgData.recipientRole,
        content: msgData.content,
        tripNumber: msgData.tripNumber,
        requestId: msgData.requestId,
        attachments: msgData.attachments,
      })
      .then((res) => {
        if (res?.data?.id) {
          setMessages((prev) => prev.map((m) => (m.id === newMsg.id ? { ...m, id: res.data.id } : m)));
        }
      })
      .catch((err) => console.log("Backend message sync notice:", err.message));

    if (msgData.requestId) {
      addMessage(msgData.requestId, {
        senderName: newMsg.senderName,
        senderRole: newMsg.senderRole,
        content: newMsg.content,
        isFromAdmin: role !== "agent"
      });
    }

    if (currentUser) {
      addAuditEntry({
        userEmail: currentUser.email,
        userName: currentUser.name,
        action: "MESSAGE_SENT",
        entityType: "Message",
        entityId: newMsg.id,
        details: `Sent message in ${newMsg.channel}${msgData.tripNumber ? ` [${msgData.tripNumber}]` : ""}`
      });
    }
  };

  const markMessageRead = (msgId: string) => {
    setMessages((prev) => {
      const next = prev.map((m) => (m.id === msgId ? { ...m, read: true } : m));
      try {
        localStorage.setItem("orbelo_messages_v2", JSON.stringify(next));
      } catch {}
      return next;
    });
    api.messages.markRead(msgId).catch(() => {});
  };

  const unreadMessageCount = messages.filter((m) => {
    if (m.read) return false;
    const myEmail = (currentUser?.email || "").trim().toLowerCase();
    const sEmail = (m.senderEmail || "").trim().toLowerCase();
    if (sEmail && sEmail === myEmail) return false;

    // Direct message
    if (m.channel === "direct") {
      const rEmail = (m.recipientEmail || "").trim().toLowerCase();
      return rEmail === myEmail;
    }

    // Public department channel
    return true;
  }).length;

  // ─── Tokenomics & Subscription Methods ──────────────────────────────────────
  const openTokenModal = (prompt?: string) => {
    setTokenModalPrompt(prompt || "");
    setIsTokenModalOpen(true);
  };

  const closeTokenModal = () => {
    setIsTokenModalOpen(false);
    setTokenModalPrompt("");
  };

  const subscribeOrRefillTokens = async (
    currency: "GBP" | "USD" = "GBP",
    paymentMethod: string = "card"
  ): Promise<{ success: boolean; tokens: number }> => {
    const pricePaid = currency === "USD" ? 600 : 500;
    try {
      const res = await api.tokens.subscribe({ currency, paymentMethod });
      if (res?.data) {
        setTokenBalance(res.data.tokens);
        setTokenTier((res.data.tokenTier as any) || "standard");
        setSubscriptionStatus((res.data.subscriptionStatus as any) || "active");
        if (res.data.subscriptionExpiresAt) {
          setSubscriptionExpiresAt(res.data.subscriptionExpiresAt);
        }
        if (res.data.transaction) {
          setTokenTransactions((prev) => [res.data.transaction, ...prev]);
        }
        localStorage.setItem("orbelo_agent_tokens", String(res.data.tokens));

        const notif: Notification = {
          id: `notif-${Date.now()}`,
          type: "success",
          title: "Tokens Credited",
          message: `Successfully topped up 2,000 tokens (${currency === "USD" ? "$600" : "£500"}). New balance: ${res.data.tokens.toLocaleString("en-GB")} tokens.`,
          timestamp: "Just now",
          read: false
        };
        setNotifications((prev) => [notif, ...prev]);

        addAuditEntry({
          userEmail: currentUser?.email || "agent@orbelo.com",
          userName: currentUser?.name || "Marcus Vance",
          action: "TOKEN_SUBSCRIPTION_PURCHASE",
          entityType: "Tokens",
          entityId: res.data.transaction?.id || `TX-${Date.now()}`,
          details: `Subscribed to 2,000 tokens for ${currency === "USD" ? "$600 USD" : "£500 GBP"} via ${paymentMethod}`
        });

        return { success: true, tokens: res.data.tokens };
      }
    } catch (err: any) {
      console.warn("Backend token subscription offline, applying local credit:", err?.message);
    }

    // Local resilience mode
    const newBal = tokenBalance + 2000;
    const newTx: TokenTransaction = {
      id: `tx-${Date.now()}`,
      type: "credit",
      amount: 2000,
      balanceAfter: newBal,
      action: "SUBSCRIPTION_PURCHASE",
      description: `Subscribed to 2,000 Token Package (${currency === "USD" ? "$600 USD" : "£500 GBP"}) via ${paymentMethod}`,
      currency,
      pricePaid,
      createdAt: new Date().toISOString()
    };
    setTokenBalance(newBal);
    setTokenTier("standard");
    setSubscriptionStatus("active");
    setTokenTransactions((prev) => [newTx, ...prev]);
    localStorage.setItem("orbelo_agent_tokens", String(newBal));

    const notif: Notification = {
      id: `notif-${Date.now()}`,
      type: "success",
      title: "Tokens Credited",
      message: `Successfully topped up 2,000 tokens (${currency === "USD" ? "$600" : "£500"}). New balance: ${newBal.toLocaleString("en-GB")} tokens.`,
      timestamp: "Just now",
      read: false
    };
    setNotifications((prev) => [notif, ...prev]);

    return { success: true, tokens: newBal };
  };

  const deductTokens = async (
    amount: number = 100,
    action: string = "CORE_ACTION",
    description?: string
  ): Promise<{ success: boolean; remaining: number }> => {
    if (role !== "agent") {
      return { success: true, remaining: 999999 };
    }
    try {
      const res = await api.tokens.deduct({ amount, action, description });
      if (res?.success) {
        if (!res.bypassed && typeof res.balance === "number") {
          setTokenBalance(res.balance);
          if (res.transaction) {
            setTokenTransactions((prev) => [res.transaction, ...prev]);
          }
          localStorage.setItem("orbelo_agent_tokens", String(res.balance));
          return { success: true, remaining: res.balance };
        }
      }
    } catch (err: any) {
      console.warn("Backend token deduction offline, applying local debit:", err?.message);
    }

    const newBal = Math.max(0, tokenBalance - amount);
    const newTx: TokenTransaction = {
      id: `tx-${Date.now()}`,
      type: "debit",
      amount,
      balanceAfter: newBal,
      action,
      description: description || `Used ${amount} tokens for ${action}`,
      currency: "GBP",
      pricePaid: 0,
      createdAt: new Date().toISOString()
    };
    setTokenBalance(newBal);
    setTokenTransactions((prev) => [newTx, ...prev]);
    localStorage.setItem("orbelo_agent_tokens", String(newBal));
    return { success: true, remaining: newBal };
  };

  const checkAndSpendTokens = async (
    actionName: string,
    cost: number = 100,
    description?: string
  ): Promise<boolean> => {
    if (role !== "agent") {
      return true; // Staff role has unlimited access
    }
    if (tokenBalance < cost) {
      setTokenModalPrompt(
        `You need ${cost} tokens to ${actionName}. Your current balance is ${tokenBalance.toLocaleString("en-GB")} tokens. Please subscribe or refill to continue accessing broker functionalities.`
      );
      setIsTokenModalOpen(true);
      const notif: Notification = {
        id: `notif-${Date.now()}`,
        type: "warning",
        title: "Insufficient Tokens",
        message: `Action blocked: You need ${cost} tokens to ${actionName}. Current balance: ${tokenBalance.toLocaleString("en-GB")} tokens.`,
        timestamp: "Just now",
        read: false
      };
      setNotifications((prev) => [notif, ...prev]);
      return false;
    }
    await deductTokens(cost, actionName, description);
    return true;
  };

  // ─── User Profile & Password Methods ─────────────────────────────────────────
  const updateUserProfile = async (updates: Partial<UserProfile>): Promise<boolean> => {
    setCurrentUser((prev) => (prev ? { ...prev, ...updates } : null));
    let saved = true;
    try {
      await api.profile.update(updates);
    } catch (err: any) {
      saved = false;
      console.warn("Backend profile update sync notice:", err?.message);
    }
    if (currentUser?.email) {
      setUsers((prev) =>
        prev.map((u) =>
          u.email.toLowerCase() === currentUser.email.toLowerCase()
            ? { ...u, ...updates }
            : u
        )
      );
    }
    const notif: Notification = {
      id: `notif-${Date.now()}`,
      type: "success",
      title: "Profile Updated",
      message: "Your profile details have been saved successfully.",
      timestamp: "Just now",
      read: false
    };
    setNotifications((prev) => [notif, ...prev]);
    return saved;
  };

  const changeUserPassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    try {
      const res = await api.profile.changePassword({ currentPassword, newPassword });
      const notif: Notification = {
        id: `notif-${Date.now()}`,
        type: "success",
        title: "Password Changed",
        message: res?.message || "Password updated successfully.",
        timestamp: "Just now",
        read: false
      };
      setNotifications((prev) => [notif, ...prev]);
      return { success: true, message: res?.message || "Password updated successfully." };
    } catch (err: any) {
      return {
        success: false,
        message: err?.message || "Failed to update password. Please verify your current password."
      };
    }
  };

  const resetToDefaultData = () => {
    setBookings(initialBookings);
    setClients(initialClients);
    setAgentRequests([]);
    setOperators(initialOperators);
    setAuditLog(initialAuditLog);
    setNotifications(initialNotifications);
    try {
      localStorage.removeItem("orbelo_bookings_v2");
      localStorage.removeItem("orbelo_requests_v2");
      localStorage.removeItem("orbelo_clients_v2");
      localStorage.removeItem("orbelo_operators_v2");
      localStorage.removeItem("orbelo_audit_v2");
      localStorage.removeItem("orbelo_notifications_v2");
    } catch {
      // Ignore
    }
  };

  return (
    <AviationContext.Provider
      value={{
        isAuthenticated,
        sessionChecked,
        completePasswordChange,
        currentUser,
        role,
        login,
        logout,
        setRole,
        users,
        addUser,
        updateUser,
        deleteUser,
        refreshUsers,
        settings,
        updateSettings,
        activeNav,
        setActiveNav,
        bookings,
        activeBooking,
        activeDocType,
        isDocumentModalOpen,
        isChecklistDrawerOpen,
        isNewQuoteModalOpen,
        selectedBookingForDetail,
        setSelectedBookingForDetail,
        refreshBookings,
        refreshAgentRequests,
        agentRequestsLoaded,
        isBookingsLoading,
        bookingsSource,
        searchQuery,
        setSearchQuery,
        statusFilter,
        setStatusFilter,
        openDocument,
        closeDocument,
        openChecklist,
        closeChecklist,
        openNewQuoteModal,
        closeNewQuoteModal,
        addBooking,
        updateBooking,
        saveBookingChanges,
        updateBookingStatus,
        updateBookingPaymentStatus,
        toggleChecklistItem,
        convertQuoteToBooked,
        sendQuoteToAgent,
        agentRequests,
        addAgentRequest,
        updateAgentRequestStatus,
        updateAgentRequestAvinodeId,
        addSourcingOption,
        addMessage,
        fulfillRequest,
        clients,
        addClient,
        prefillClientForQuote,
        setPrefillClientForQuote,
        accounts,
        addAccount,
        updateAccount,
        deleteAccount,
        contacts,
        addContact,
        updateContact,
        deleteContact,
        reviseBookingRoute,
        reviseBookingWithCreditNote,
        issueCreditNote,
        agentConfirmQuote,
        superAdminConfirmQuote,
        signCharterContract,
        bookingToRevise,
        setBookingToRevise,
        reviseQuote,
        advanceQuoteToContract,
        syncPassengerToContact,
        getTripHistoryForContact,
        getTripRevisions,
        createInvoice,
        getInvoices,
        createFlightBrief,
        getFlightBriefs,
        createContract,
        getContracts,
        operators,
        addOperator,
        updateOperatorStatus,
        updateOperatorChecklist,
        auditLog,
        addAuditEntry,
        refreshAuditLog,
        notifications,
        markNotificationRead,
        messages,
        refreshMessages,
        sendMessage,
        markMessageRead,
        unreadMessageCount,
        tokenBalance,
        tokenTier,
        subscriptionStatus,
        subscriptionExpiresAt,
        tokenTransactions,
        isTokenModalOpen,
        tokenModalPrompt,
        openTokenModal,
        closeTokenModal,
        subscribeOrRefillTokens,
        deductTokens,
        checkAndSpendTokens,
        updateUserProfile,
        changeUserPassword,
        resetToDefaultData
      }}
    >
      {children}
    </AviationContext.Provider>
  );
}

export function useAviation() {
  const context = useContext(AviationContext);
  if (!context) {
    throw new Error("useAviation must be used within an AviationProvider");
  }
  return context;
}
