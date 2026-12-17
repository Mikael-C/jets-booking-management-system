/**
 * Everything the printed documents show, worked out from the saved booking and Settings.
 * Prices always add up: every line is rounded to the cent and the last charter line takes the
 * remaining cent, so the lines equal the total the client is charged.
 */
import type { Aircraft, AppSettings, Booking, FlightLeg } from "@/types/aviation";
import { getAirportTimezone } from "@/lib/aviationTimezones";
import { calculateDistanceNm } from "@/lib/pricingCalculator";
import { charterPriceFromTransfer } from "@/lib/priceEngine";

/** Rounds to the cent, half a cent up (25,741.485 → 25,741.49; plain Math.round(n * 100) gives .48 in floating point). */
export const round2 = (n: number) => {
  const v = Number(n) || 0;
  if (!Number.isFinite(v)) return 0;
  // toPrecision(15) drops floating-point noise from a product (24,871 × 1.035 = 25,741.484999…97)
  const a = Math.abs(Number(v.toPrecision(15)));
  let r = Number(`${Math.round(Number(`${a}e2`))}e-2`);
  if (!Number.isFinite(r)) r = Math.round(a * 100) / 100;
  return v < 0 ? -r : r;
};
export const pad3 = (n?: number | string) => String(n || 1).padStart(3, "0");

const SYMBOL: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", CHF: "CHF" };
/** "€ 31,363.20" · negatives "– € 250.00" */
export function docMoney(n: number, currency = "EUR"): string {
  const v = round2(n);
  const s = `${SYMBOL[currency] || currency} ${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return v < 0 ? `– ${s}` : s;
}

/** Accepts ISO dates, "dd.mm.yyyy" and Date. */
export function parseDocDate(v?: string | Date | null): Date | null {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const s = String(v).trim();
  const g = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ ,T]+(\d{1,2}):(\d{2}))?/);
  if (g) {
    const d = new Date(Number(g[3]), Number(g[2]) - 1, Number(g[1]), Number(g[4] || 12), Number(g[5] || 0));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00` : s);
  return Number.isNaN(d.getTime()) ? null : d;
}
/** "14 Nov 2026" */
export const fmtDate = (v?: string | Date | null) => {
  const d = parseDocDate(v);
  return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
};
/** "Tue 24 Nov" */
export const fmtDay = (v?: string | Date | null, withYear = false) => {
  const d = parseDocDate(v);
  if (!d) return "";
  return d
    .toLocaleDateString("en-GB", withYear ? { weekday: "short", day: "numeric", month: "short", year: "numeric" } : { weekday: "short", day: "2-digit", month: "short" })
    .replace(/,/g, "");
};
/** "03 Dec 2026, 16:00" */
export const fmtStamp = (v?: string | Date | null) => {
  const d = parseDocDate(v);
  if (!d) return "";
  return `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

/* ───────────── document numbers ───────────── */

export function tripToken(b: Partial<Booking>): string {
  const raw = String(b.tripId || b.tripNumber || b.quoteId || (b as any).quoteReference || b.id || "");
  const m = raw.match(/([A-Z]{2}\d{3,6})/i);
  return m ? m[1].toUpperCase() : raw.replace(/^(booking|trip|tri|quo)-/i, "").split("-")[0].toUpperCase();
}
export const versionOf = (b: Partial<Booking>) => pad3(b.quoteVersion || 1);
export const quoteNo = (b: Partial<Booking>) => `QUO-${tripToken(b)}-${versionOf(b)}`;
export const agreementNo = (b: Partial<Booking>) => `CA-${tripToken(b)}-${versionOf(b)}`;
export const briefNo = (b: Partial<Booking>) => `FB-${tripToken(b)}-${versionOf(b)}`;
export const tripNo = (b: Partial<Booking>) => `TRI-${tripToken(b)}`;

/* ───────────── parties ───────────── */

export interface Party {
  name: string;
  attn: string;
  lines: string[];
  account: string;
  email: string;
  phone: string;
}

/** Accounts known to the app, so a document can print the ACC number for an account stored by its id (P2-10) */
let DOC_ACCOUNTS: any[] = [];
export function setDocAccounts(list: any[]) {
  DOC_ACCOUNTS = Array.isArray(list) ? list : [];
}
const looksInternal = (x: string) => /^[a-f0-9]{24}$/i.test(x) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(x) || /^[a-f0-9]{16,}$/i.test(x);
/** The client's account number as printed (ACC-…), never an internal id */
export function accountNo(b: Booking): string {
  const c: any = b.client || {};
  const raw = [(b as any).clientAccountNumber, b.accountNumber, c.accountNumber, (b as any).accountId].map((x) => String(x || "").trim()).filter(Boolean);
  const acc = raw.find((x) => /^ACC-/i.test(x));
  if (acc) return acc.toUpperCase();
  for (const x of raw) {
    const hit = DOC_ACCOUNTS.find((a: any) => a && (a.id === x || a._id === x || a.accountNumber === x));
    if (hit && hit.accountNumber) return String(hit.accountNumber);
  }
  return raw.find((x) => !looksInternal(x)) || "";
}

export function clientParty(b: Booking): Party {
  const c: any = b.client || {};
  const name = c.companyName || c.fullName || "";
  const person = b.authorisedOwnerName || (c.companyName ? c.fullName : "") || "";
  const title = c.title || c.position || "";
  return {
    name,
    attn: person ? `${person}${title ? `, ${title}` : ""}` : "",
    lines: [c.streetAddress, c.cityPostalCountry].filter((x: string) => x && String(x).trim()),
    // An internal id (24 hex) is never printed as the account number (P2-10)
    account: accountNo(b),
    email: c.email || "",
    phone: c.phone || ""
  };
}

/** The Curator who sent the request, or the company desk when there is none. */
export function representative(b: Booking, users: any[] = [], company?: AppSettings["company"]) {
  if (b.agentName || b.agentEmail) {
    const u = users.find((x) => x?.email && b.agentEmail && String(x.email).toLowerCase() === String(b.agentEmail).toLowerCase());
    return {
      name: (u && u.name) || String(b.agentName || "").replace(/\s*\(.*\)\s*$/, ""),
      email: b.agentEmail || (u && u.email) || "",
      phone: (u && u.phone) || (b as any).agentPhone || ""
    };
  }
  // Direct client (D-3): the desk owner of the trip (who made the quote), else the first on the direct-client
  // duty rota, else the company's representative; never a placeholder
  const ownerEmail = String((b as any).createdByEmail || (b as any).ownerEmail || "").toLowerCase();
  const rota: string[] = Array.isArray((company as any)?.__rota) ? (company as any).__rota : [];
  const owner =
    (ownerEmail && users.find((x) => String(x?.email || "").toLowerCase() === ownerEmail)) ||
    (rota.length ? users.find((x) => rota.includes(String(x?._id || x?.id || ""))) : null) ||
    null;
  if (owner && owner.name) return { name: owner.name, email: owner.email || company?.email || "", phone: owner.phone || company?.phone || "" };
  return { name: company?.representativeName || company?.name || "", email: company?.email || "", phone: company?.phone || "" };
}

/* ───────────── legs ───────────── */

const liveLegs = (b: Booking) => (b.legs || []).filter((l) => !l.isCancelled);

const DEFAULT_KTAS: Record<string, number> = {
  turboprop: 280,
  piston: 180,
  "entry-level": 380,
  light: 400,
  "super-light": 420,
  midsize: 430,
  "super-midsize": 460,
  heavy: 470,
  large: 470,
  "ultra-long-range": 480,
  "vip-airliner": 450
};
const toMin = (t?: string) => {
  const m = String(t || "").match(/(\d{1,2})[:h.]?\s*(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const hhmm = (mins: number) => {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const parseDur = (t?: string) => {
  const m = String(t || "").match(/(\d+)\s*h\s*(\d+)?/i);
  return m ? Number(m[1]) * 60 + Number(m[2] || 0) : null;
};
export const fmtDuration = (mins?: number | null) => (mins && mins > 0 ? `${Math.floor(mins / 60)} h ${String(Math.round(mins % 60)).padStart(2, "0")}` : "");

/** Block time estimate from the great-circle distance and the aircraft's cruise speed (+25 min taxi, climb, descent). */
export function estimateLegMinutes(origin: any, destination: any, aircraft?: Partial<Aircraft> | null): number | null {
  const o = origin?.coordinates;
  const d = destination?.coordinates;
  if (!o || !d || !Number.isFinite(o.lat) || !Number.isFinite(d.lat)) return null;
  const nm = calculateDistanceNm(o.lat, o.lng, d.lat, d.lng) * 1.05;
  const parsed = parseInt(String(aircraft?.cruiseSpeed || "").replace(/[^0-9]/g, ""), 10);
  const ktas = parsed > 100 && parsed < 700 ? parsed : DEFAULT_KTAS[String(aircraft?.category || "")] || 430;
  return Math.round((nm / ktas) * 60 + 25);
}

/** Legs saved by older quote screens carry these made-up times. */
const PLACEHOLDER_TIMES = new Set(["1h 45m", "1h 30m"]);

export interface LegTiming {
  dep: string;
  arr: string;
  minutes: number | null;
  dayOffset: number;
  arrivalDate: Date | null;
}

/** Departure, arrival (local) and block time of a leg; computed when the leg has no real arrival yet. */
export function legTiming(leg: FlightLeg, aircraft?: Partial<Aircraft> | null): LegTiming {
  const dep = (leg.departureTimeLocal || "").replace(/\s*h$/, "");
  const depMin = toMin(dep);
  const tzDiff = getAirportTimezone(leg.destination || null).utcOffsetHours - getAirportTimezone(leg.origin || null).utcOffsetHours;
  const trusted =
    (typeof leg.flightTimeMinutes === "number" && leg.flightTimeMinutes > 0) ||
    leg.arrivalEdited ||
    leg.isDurationOverridden ||
    (leg.flightTimeFormatted && !PLACEHOLDER_TIMES.has(leg.flightTimeFormatted));
  let minutes: number | null = null;
  if (trusted) {
    minutes =
      (typeof leg.flightTimeMinutes === "number" && leg.flightTimeMinutes > 0 ? leg.flightTimeMinutes : null) ??
      (leg.manualDurationMinutes || null) ??
      parseDur(leg.flightTimeFormatted);
  }
  if (!minutes) minutes = estimateLegMinutes(leg.origin, leg.destination, aircraft);
  let arr = "";
  let dayOffset = 0;
  if (depMin !== null && minutes) {
    const arrAbs = depMin + minutes + tzDiff * 60;
    dayOffset = Math.floor(arrAbs / 1440);
    arr = hhmm(arrAbs);
    if (trusted && leg.arrivalEdited && toMin(leg.arrivalTimeLocal) !== null) arr = hhmm(toMin(leg.arrivalTimeLocal)!);
  } else if (trusted && leg.arrivalTimeLocal) {
    arr = leg.arrivalTimeLocal.replace(/\s*h$/, "");
  }
  const dd = parseDocDate(leg.flightDate);
  const arrivalDate = dd ? new Date(dd.getTime() + dayOffset * 86400000) : null;
  return { dep: depMin !== null ? hhmm(depMin) : dep, arr, minutes, dayOffset, arrivalDate };
}

export interface AircraftView {
  name: string;
  category: string;
  built: string;
  refurbished: string;
  seats: string;
  lavatory: string;
  lavatoryShort: string;
  smoking: string;
  exterior: string;
  cabin: string;
  registration: string;
}

const CATEGORY_LABEL: Record<string, string> = {
  turboprop: "Turboprop",
  piston: "Piston",
  "entry-level": "Very light jet",
  light: "Light jet",
  "super-light": "Super light jet",
  midsize: "Midsize",
  "super-midsize": "Super midsize",
  heavy: "Heavy",
  large: "Heavy",
  "ultra-long-range": "Ultra long range",
  "vip-airliner": "VIP airliner"
};

/** The aircraft flying a leg: the leg's own choice from the quote, else the trip aircraft. */
export function legAircraft(b: Booking, leg: FlightLeg, index: number): AircraftView {
  const spec: any = (leg as any).aircraftSpec || {};
  const base: any = b.aircraft || {};
  const op = (b.legOperators || []).find((o) => o.legNumber === (leg.legNumber || index + 1));
  const sameAsTrip = !spec.name && (!leg.aircraftType || leg.aircraftType === base.name) && (!op?.aircraftName || op.aircraftName === base.name);
  const name = spec.name || leg.aircraftType || op?.aircraftName || base.name || "";
  // One source for the aircraft's details: what was entered on the quote for this leg; the trip aircraft only
  // fills what the quote left empty (so the built year is the same in every place it is shown)
  const src: any = sameAsTrip ? { ...base, ...Object.fromEntries(Object.entries(spec).filter(([, v]) => v !== undefined && v !== null && v !== "")) } : spec;
  const category = spec.categoryLabel || spec.category || (sameAsTrip ? base.categoryLabel || CATEGORY_LABEL[base.category] : "") || "";
  const lavOn = src.lavatoryOnBoard ?? src.toilette;
  const lavType = String(src.lavatoryType || (lavOn ? "Enclosed" : "")).toLowerCase();
  return {
    name,
    category: CATEGORY_LABEL[category] || category,
    built: String(src.yearOfMake || src.yearOfManufacture || ""),
    refurbished: String(src.yearOfRefurbishment || ""),
    seats: String(src.seats || src.passengers || ""),
    lavatory: lavOn === undefined ? "" : lavOn ? `Yes, ${lavType || "enclosed"}` : "No",
    lavatoryShort: lavOn === undefined ? "" : lavOn ? `lavatory ${lavType || "enclosed"}` : "no lavatory",
    smoking: src.smokingCabin === undefined ? "" : src.smokingCabin ? "Smoking permitted" : "Non-smoking",
    exterior: spec.exteriorPhoto || (index === 0 || sameAsTrip ? b.aircraftCustomImages?.exterior || base.imageExterior : "") || "",
    cabin: spec.cabinPhoto || (index === 0 || sameAsTrip ? b.aircraftCustomImages?.interior || base.imageInterior : "") || "",
    registration: leg.aircraftRegistration || (sameAsTrip ? base.registration : "") || ""
  };
}

export const cityOf = (a: any) => String((a && (a.city || a.name)) || "").split(/[\/,(]/)[0].trim();
export const placeOf = (a: any) => String((a && (a.name || a.city)) || "").replace(/\s+(International\s+)?Airport$/i, "").trim();

/* ───────────── prices ───────────── */

export interface PriceLine {
  label: string;
  amount: number;
  included?: boolean;
}
export interface DocPricing {
  currency: string;
  legs: { legNumber: number; index: number; leg: FlightLeg; price: number }[];
  /** Client document leg prices (passenger fees always inside; services inside when one-line price is on; +3% rounded up to next 100 in no-surcharge mode) */
  docLegs: { legNumber: number; index: number; leg: FlightLeg; price: number }[];
  charterTotal: number;
  /** Charter price printed on Quotation & Charter Agreement */
  docCharterTotal: number;
  passengerFees: PriceLine[];
  services: PriceLine[];
  vat: number;
  /** Calculated / bank transfer total */
  total: number;
  /** Total printed on Quotation & Charter Agreement (Charter price in no-surcharge mode; equals total in surcharge mode) */
  docTotal: number;
  bankTransferTotal: number;
  transferDiff: number;
  cardSurchargeMode: boolean;
  servicesOneLine: boolean;
  card: number;
  cardFeePercent: number;
}

/** Charter price per leg, passenger fees, services, VAT: lines that add up exactly to the total charged. */
export function documentPricing(b: Booking, cardFeePercent = 3.5, cardSurchargeModeArg?: boolean): DocPricing {
  const p: any = b.pricing || {};
  const snapPricing: any = (b as any).documentSnapshot?.pricing || {};
  const cardSurchargeMode = Boolean(cardSurchargeModeArg ?? p.cardSurchargeMode ?? snapPricing.cardSurchargeMode ?? false);
  const currency = p.currency || "EUR";
  // The client total. The builder saves the bank transfer price equal to it; a booking made from an options quote
  // before the fix kept option A's bank transfer price next to option B's total, so the total wins when set.
  const total = round2(Number(p.totalFlightPrice) > 0 ? p.totalFlightPrice : p.bankTransferPrice);
  const vat = round2(p.vatAmount);
  const legs = liveLegs(b);
  const opts = docOptions(b);

  const feeItems = (b.passengerFeeItems || []).filter((f) => f && Number(f.lineAtCost) > 0);
  const passengerFees: PriceLine[] = feeItems.map((f) => {
    const legNums = (f.legs || []).slice().sort((a, b) => a - b);
    const where =
      legNums.length === 1
        ? (f as any).side === "Arrival"
          ? `leg ${legNums[0]} ${cityOf((b.legs || [])[legNums[0] - 1]?.destination)} arrival`.trim()
          : `leg ${legNums[0]} ${cityOf((b.legs || [])[legNums[0] - 1]?.origin)} departure`.trim()
        : legNums.length === legs.length && legs.length > 1
          ? legs.length === 2
            ? "both legs"
            : "all legs"
          : `legs ${legNums.join(", ")}`;
    const each = f.charged === "pax" ? ` · ${f.pax} × ${docMoney(f.amount, currency)}` : "";
    return { label: `Passenger fees · ${where}${each}`, amount: round2(f.lineAtCost) };
  });
  if (!feeItems.length && Number(p.passengerFees) > 0) passengerFees.push({ label: "Passenger fees", amount: round2(p.passengerFees) });

  let services: PriceLine[] = (b.manualServices || [])
    .filter((s: any) => s && s.name)
    .map((s: any) => {
      const amount = round2(s.price ?? s.amount ?? 0);
      const details = String(s.details || s.description || "").trim();
      const extra = details ? (details.includes("(") ? ` · ${details}` : ` (${details})`) : "";
      return { label: `${s.name}${extra}`, amount, included: amount === 0 };
    });
  if (!services.length) {
    services = (b.tripServices || [])
      .filter((s: any) => s && s.status !== "cancelled")
      .map((s: any) => {
        const veh = s.vehicle ? (String(s.vehicle).toLowerCase() === "luxury" ? "limousine" : String(s.vehicle).toLowerCase()) : "";
        const base =
          s.title ||
          (s.type === "limousine"
            ? `Ground transfer${veh ? ` · ${veh}` : ""}`
            : { helicopter: "Helicopter transfer", catering: "Catering" }[s.type as string]) ||
          "Service";
        const leg = s.legNumber ? ` · leg ${s.legNumber}` : "";
        const when = s.timing ? ` ${s.timing}` : "";
        const amount = s.included ? 0 : round2(s.clientPrice);
        return { label: `${base}${leg}${when}${s.airport ? ` ${s.airport}` : ""}`, amount, included: amount === 0 };
      });
  }

  const feesSum = round2(passengerFees.reduce((s, l) => s + l.amount, 0));
  const servicesSum = round2(services.reduce((s, l) => s + l.amount, 0));
  const charterTotal = Math.max(0, round2(total - vat - feesSum - servicesSum));

  const charterPriceTotal = cardSurchargeMode
    ? total
    : round2(Number(p.charterPriceTotal) >= total && Number(p.charterPriceTotal) > 0 ? Number(p.charterPriceTotal) : charterPriceFromTransfer(total));
  const transferDiff = round2(Math.max(0, charterPriceTotal - total));
  const docTotal = charterPriceTotal;
  const docCharterTotal = round2(charterTotal + feesSum + (opts.servicesOneLine ? servicesSum : 0) + transferDiff);

  // Split the charter total over the legs (saved per-leg prices, else buying prices, else block time, else evenly)
  const weightsFrom = (fn: (leg: FlightLeg, i: number) => number) => legs.map(fn);
  const ok = (w: number[]) => w.length > 0 && w.every((x) => x > 0);
  let weights = weightsFrom((l) => Number((l as any).charterPrice) || 0);
  if (!ok(weights)) weights = weightsFrom((l) => Number(((b as any).legPricing || []).find((x: any) => x.legNumber === l.legNumber)?.charterPrice) || 0);
  if (!ok(weights)) weights = weightsFrom((l, i) => Number((b.legOperators || []).find((o) => o.legNumber === (l.legNumber || i + 1))?.buyingPrice) || Number((l as any).buyingPrice) || 0);
  if (!ok(weights)) weights = weightsFrom((l, i) => legTiming(l, legAircraft(b, l, i) as any).minutes || 0);
  if (!ok(weights)) weights = legs.map(() => 1);
  const wSum = weights.reduce((s, x) => s + x, 0) || 1;
  const splitAcrossLegs = (targetTotal: number) => {
    let allocated = 0;
    return legs.map((leg, i) => {
      const price = i === legs.length - 1 ? round2(targetTotal - allocated) : round2((targetTotal * weights[i]) / wSum);
      allocated = round2(allocated + price);
      return { legNumber: leg.legNumber || i + 1, index: i, leg, price };
    });
  };
  const legPrices = splitAcrossLegs(charterTotal);
  const docLegs = splitAcrossLegs(docCharterTotal);

  return {
    currency,
    legs: legPrices,
    docLegs,
    charterTotal,
    docCharterTotal,
    passengerFees,
    services,
    vat,
    total,
    docTotal,
    bankTransferTotal: total,
    transferDiff,
    cardSurchargeMode,
    servicesOneLine: opts.servicesOneLine,
    card: cardSurchargeMode ? round2(total * (1 + cardFeePercent / 100)) : charterPriceTotal,
    cardFeePercent
  };
}

export const legsWord = (nums: number[]) => {
  const n = [...nums].sort((a, b) => a - b);
  if (n.length === 0) return "";
  if (n.length === 1) return `leg ${n[0]}`;
  if (n.length === 2) return `legs ${n[0]} and ${n[1]}`;
  return `legs ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
};

/* ───────────── print options (set on the quote builder's review step) ───────────── */

export interface DocOptions {
  /** One charter line per leg on the quote and the agreement */
  showPricePerLeg: boolean;
  /** Additional services as one line on page 1, details on the service page */
  servicesOneLine: boolean;
  /** Prices next to each service on the service page */
  showServicePrices: boolean;
}

/** True when every leg flies the same aircraft (it is then printed once). */
export function sameAircraftAllLegs(b: Booking): boolean {
  const legs = liveLegs(b);
  if (legs.length < 2) return true;
  const names = legs.map((l, i) => legAircraft(b, l, i).name.toLowerCase());
  return names.every((n) => n === names[0]);
}

/** Saved choices, or the defaults: price per leg only when the aircraft differ; services as one line, with prices. */
export function docOptions(b: Booking): DocOptions {
  const o: any = (b as any).docOptions || {};
  return {
    showPricePerLeg: typeof o.showPricePerLeg === "boolean" ? o.showPricePerLeg : !sameAircraftAllLegs(b),
    servicesOneLine: typeof o.servicesOneLine === "boolean" ? o.servicesOneLine : true,
    showServicePrices: typeof o.showServicePrices === "boolean" ? o.showServicePrices : true
  };
}

export interface ServiceRow {
  /** "1", "2", "All" */
  leg: string;
  title: string;
  detail: string;
  amount: number;
  included: boolean;
  kind: string;
}

const TYPE_TITLE: Record<string, string> = {
  limousine: "Ground transfer",
  helicopter: "Helicopter transfer",
  catering: "Catering",
  deicing: "De-icing protection"
};

/** Services on the service page: from the quote's structured services, else from the saved price lines. */
export function serviceRows(b: Booking): ServiceRow[] {
  const legs = liveLegs(b);
  const pricing = documentPricing(b);
  const target = round2(pricing.services.reduce((s, l) => s + l.amount, 0));
  const fromTrip: ServiceRow[] = (b.tripServices || [])
    .filter((s: any) => s && s.status !== "cancelled" && s.source !== "added")
    .map((s: any) => {
      const n = Number(s.legNumber) || 0;
      const leg = n > 0 ? legs[n - 1] || (b.legs || [])[n - 1] : undefined;
      const airport = s.timing === "departure" ? leg?.origin : leg?.destination;
      const place = cityOf(airport) || s.airport || "";
      let title = s.title || TYPE_TITLE[s.type] || "Service";
      if (s.type === "limousine") title = `Ground transfer · ${s.timing === "departure" ? "departure" : "arrival"}${place ? ` ${place}` : ""}`;
      if (s.type === "helicopter") title = `Helicopter transfer${place ? ` · ${place}` : ""}`;
      const detail =
        s.type === "limousine"
          ? [s.vehicle, s.passengers ? `${s.passengers} pax` : "", s.location ? (s.timing === "departure" ? `from ${s.location}` : `to ${s.location}`) : ""]
              .filter(Boolean)
              .join(" · ")
          : s.type === "helicopter"
            ? [s.from && s.to ? `${s.from} → ${s.to}` : s.to || "", s.passengers ? `${s.passengers} pax` : ""].filter(Boolean).join(" · ")
            : s.type === "catering"
              ? [s.menu, s.dietary].filter(Boolean).join(" · ")
              : String(s.instructions || s.details || "");
      const amount = s.included ? 0 : round2(s.clientPrice);
      return { leg: n > 0 ? String(n) : "All", title, detail, amount, included: amount === 0, kind: String(s.type || "custom") };
    });
  const tripSum = round2(fromTrip.reduce((s, r) => s + r.amount, 0));
  if (fromTrip.length && Math.abs(tripSum - target) < 0.01) return fromTrip;
  // Saved price lines: "Ground Transport (Arrival) · Leg 1"
  return (b.manualServices || [])
    .filter((s: any) => s && s.name)
    .map((s: any) => {
      const m = String(s.name).match(/·\s*leg\s*(\d+)/i);
      const amount = round2(s.price ?? s.amount ?? 0);
      const kind = /ground|limousine/i.test(s.name) ? "limousine" : /helicopter/i.test(s.name) ? "helicopter" : /catering/i.test(s.name) ? "catering" : "custom";
      return {
        leg: m ? m[1] : "All",
        title: String(s.name).replace(/\s*·\s*leg\s*\d+/i, ""),
        detail: String(s.details || s.description || ""),
        amount,
        included: amount === 0,
        kind
      };
    });
}

/** "4 ground transfers, catering" */
export function servicesSummary(rows: ServiceRow[]): string {
  const count = (k: string) => rows.filter((r) => r.kind === k).length;
  const parts: string[] = [];
  const g = count("limousine");
  const h = count("helicopter");
  if (g) parts.push(`${g} ground transfer${g === 1 ? "" : "s"}`);
  if (h) parts.push(`${h} helicopter transfer${h === 1 ? "" : "s"}`);
  if (count("catering")) parts.push("catering");
  rows
    .filter((r) => !["limousine", "helicopter", "catering"].includes(r.kind))
    .forEach((r) => {
      const t = r.title.toLowerCase();
      if (!parts.includes(t)) parts.push(t);
    });
  return parts.join(", ");
}

export interface FeeRow {
  label: string;
  amount: number;
}

/** "Leg 2 · Nice departure passenger charge · 4 × € 45.00 · at cost" */
export function passengerFeeRows(b: Booking): FeeRow[] {
  const cur = (b.pricing as any)?.currency || "EUR";
  return (b.passengerFeeItems || [])
    .filter((f) => f && Number(f.lineAtCost) > 0)
    .map((f) => {
      const nums = (f.legs || []).slice().sort((a, c) => a - c);
      const where = nums.length ? (nums.length === 1 ? `Leg ${nums[0]}` : `Legs ${nums.join(", ")}`) : "";
      const each = f.charged === "pax" ? `${f.pax} × ${docMoney(f.amount, cur)}` : "flat";
      return { label: [where, String(f.description || "Passenger charge"), each, "at cost"].filter(Boolean).join(" · "), amount: round2(f.lineAtCost) };
    });
}

/** "round trip, 2 legs" · "one way" · "multi-leg, 3 legs" */
export function tripWord(b: Booking): string {
  const n = liveLegs(b).length;
  if (b.tripType === "round_trip") return `round trip, ${n} legs`;
  if (n <= 1) return "one way";
  return `multi-leg, ${n} legs`;
}

/** "legs 1–2" for a run of legs, else "legs 1, 3" */
export function legRange(nums: number[]): string {
  const n = [...nums].sort((a, b) => a - b);
  if (n.length === 0) return "";
  if (n.length === 1) return `leg ${n[0]}`;
  const run = n.every((x, i) => i === 0 || x === n[i - 1] + 1);
  return run ? `legs ${n[0]}–${n[n.length - 1]}` : `legs ${n.join(", ")}`;
}

/** The bank account for the document's currency (or the default one). */
export function bankFor(settings: Partial<AppSettings> | undefined, currency: string) {
  const list = (settings?.bankAccounts || []) as any[];
  return list.find((a) => a.currency === currency && a.isDefault) || list.find((a) => a.currency === currency) || list.find((a) => a.isDefault) || list[0] || null;
}

/* ───────────── taxes and links saved with the quote (R-091, R-093) ───────────── */

export interface DocTaxLine {
  label: string;
  rateLabel: string;
  amount: number;
  wording: string;
}

/** Tax lines saved on the quote version: one per country and rate, plus exemption wordings. Null for older quotes. */
export function docTaxes(b: Booking): { lines: DocTaxLine[]; wordings: string[] } | null {
  const t: any = (b as any).taxSummary;
  if (!t || !Array.isArray(t.lines)) return null;
  return {
    lines: t.lines.filter((l: any) => l && Number(l.amount) > 0).map((l: any) => ({ label: String(l.label || "Tax"), rateLabel: String(l.rateLabel || ""), amount: round2(l.amount), wording: String(l.wording || "") })),
    wordings: Array.isArray(t.wordings) ? t.wordings.map(String).filter(Boolean) : []
  };
}

/** Settings as they were when the quote was issued (issued documents keep their wording, policy and links). */
export function settingsFor(b: Booking, live: AppSettings): AppSettings {
  const snap: any = (b as any).documentSnapshot;
  if (!snap) return live;
  return {
    ...live,
    company: { ...live.company, ...(snap.company || {}) },
    cancellationPolicy: Array.isArray(snap.cancellationPolicy) && snap.cancellationPolicy.length ? snap.cancellationPolicy : live.cancellationPolicy,
    termsVersions: Array.isArray(snap.termsVersions) && snap.termsVersions.length ? snap.termsVersions : live.termsVersions,
    bankAccounts: Array.isArray(snap.bankAccounts) && snap.bankAccounts.length ? snap.bankAccounts : live.bankAccounts,
    documents: { ...((live as any).documents || {}), ...(snap.documents || {}) },
    pricing: { ...(live.pricing || { cardFeePercent: 3.5 }), ...(snap.pricing || {}) }
  } as AppSettings;
}

export interface AgreementLinks {
  signLabel: string;
  signHref: string;
  form: { label: string; href: string };
  terms: { label: string; href: string };
  cancellation: { label: string; href: string };
  privacy: { label: string; href: string };
}

/**
 * Links printed on the agreement. Each legal link carries the issue date so it opens the version in force that day;
 * the signing link carries the private key of this agreement.
 */
export function agreementLinksFor(b: Booking, settings?: Partial<AppSettings>): AgreementLinks {
  const snap: any = ((b as any).documentSnapshot || {}).links || {};
  const docs: any = (settings as any)?.documents || {};
  const legalHost = String(snap.legalBase || docs.legalBaseUrl || "orbaero.com").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const signHost = String(snap.signHost || docs.signHost || "sign.orbaero.com").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const issued = parseDocDate((b as any).quoteSentAt || b.createdAt) || new Date();
  const on = `${issued.getFullYear()}-${String(issued.getMonth() + 1).padStart(2, "0")}-${String(issued.getDate()).padStart(2, "0")}`;
  const legal = (path: string) => ({ label: `${legalHost}/legal/${path}`, href: `https://${legalHost}/legal/${path}?on=${on}` });
  const number = agreementNo(b);
  const token = String((b as any).signToken || "");
  const envBase = typeof process !== "undefined" ? (process.env.NEXT_PUBLIC_SIGN_BASE_URL as string | undefined) : undefined;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const base = String(envBase || (origin ? `${origin}/sign` : `https://${signHost}`)).replace(/\/+$/, "");
  return {
    signLabel: `${signHost}/${number}`,
    signHref: token ? `${base}/${encodeURIComponent(number)}?k=${token}` : "",
    form: legal("charter-agreement"),
    terms: legal("terms"),
    cancellation: legal("cancellation"),
    privacy: legal("privacy")
  };
}

/* ───────────── photos, floating fleet, brand (§20, client changes 10–11) ───────────── */

/** Every stored photo of the trip's aircraft: exterior, cabin, then extras added in the builder. No empty boxes. */
export function aircraftPhotos(b: Booking): { src: string; label: string; group?: string }[] {
  const legs: any[] = liveLegs(b).length ? liveLegs(b) : b.legs || [];
  const ok = (p: { src: string }) => p.src && !p.src.startsWith("__");
  const dedupe = (list: { src: string; label: string }[]) => {
    const seen = new Set<string>();
    return list.filter((p) => ok(p) && (seen.has(p.src) ? false : (seen.add(p.src), true)));
  };
  const globalExtras: string[] = Array.isArray((b as any).aircraftCustomImages?.cabinViews) ? (b as any).aircraftCustomImages.cabinViews.filter(Boolean) : [];
  const legExtras = (leg: any): string[] | null => (Array.isArray(leg?.aircraftSpec?.extraPhotos) ? leg.aircraftSpec.extraPhotos.filter(Boolean) : null);
  if (!legs.length || sameAircraftAllLegs(b)) {
    const leg0: any = legs[0];
    const ac = leg0 ? legAircraft(b, leg0, 0) : ({} as any);
    const extras = legExtras(leg0) || globalExtras;
    return dedupe([
      { src: String(ac.exterior || ""), label: "Exterior" },
      { src: String(ac.cabin || ""), label: "Cabin" },
      ...extras.map((src, i) => ({ src: String(src), label: `Photo ${i + 1}` }))
    ]);
  }
  // Different aircraft per leg: each leg's own photos under "Leg 1 · DNMM → DNAA · aircraft"
  const perLeg = legs.length <= 2 ? 4 : 2;
  const out: { src: string; label: string; group: string }[] = [];
  legs.forEach((leg, i) => {
    const ac = legAircraft(b, leg, i);
    const group = `Leg ${i + 1} · ${leg?.origin?.icao || ""} → ${leg?.destination?.icao || ""}${ac.name ? ` · ${ac.name}` : ""}`;
    const seen = new Set<string>();
    [String(ac.exterior || ""), String(ac.cabin || ""), ...(legExtras(leg) || []).map(String)]
      .filter((src) => src && !src.startsWith("__") && (seen.has(src) ? false : (seen.add(src), true)))
      .slice(0, perLeg)
      .forEach((src, k) => out.push({ src, label: `Leg ${i + 1} · photo ${k + 1}`, group }));
  });
  return out;
}

export const FLOATING_FLEET_TEXT =
  "Floating fleet: the aircraft flown may differ in interior and year of manufacture from the one shown, at the operator’s choice, within the same type and category.";

export const isFloatingFleet = (b: Booking) => Boolean((b as any).floatingFleet);

/** The name printed for the company's countersignature (Settings → Company → Name clients see). */
export const brandName = (settings: any) => String(settings?.company?.clientName || settings?.company?.name || "ORBELO").toUpperCase();
