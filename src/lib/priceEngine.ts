/**
 * Price engine (build pack §11, client changes 1–7 of 30 Nov 2026). One calculation for the builder, the
 * options, the documents and the Curator breakdown.
 *
 *  · Tier: company margin % from the charter buying price alone (fees and services do not move it).
 *  · Charter: company margin = buying × tier; Curator mark-up = (buying + company margin) × Curator %.
 *  · Passenger fees: every fee line always carries both margins (same rates), added into that leg's charter
 *    price; the fee itself prints at cost.
 *  · Services: buying and selling price; selling − buying is the company extra (company only). Switch
 *    "Apply trip margins to services" (default off): on → company margin = selling × tier, Curator mark-up =
 *    (selling + company margin) × Curator %. Off → client price = selling.
 *  · Overrides: charter, each fee line and each service line, typed in % or €; the € amount is stored.
 *  · Rounding: every margin and mark-up is rounded to the cent first; totals are sums of rounded lines.
 */

/** Rounds to the cent, half a cent up (25,741.485 → 25,741.49; plain Math.round(n * 100) gives .48 in floating point). */
export const r2 = (n: number) => {
  const v = Number(n) || 0;
  if (!Number.isFinite(v)) return 0;
  // toPrecision(15) drops floating-point noise from a product (24,871 × 1.035 = 25,741.484999…97)
  const a = Math.abs(Number(v.toPrecision(15)));
  let r = Number(`${Math.round(Number(`${a}e2`))}e-2`);
  if (!Number.isFinite(r)) r = Math.round(a * 100) / 100;
  return v < 0 ? -r : r;
};

/**
 * Charter price (the Total on client documents, paid by card or by a late bank transfer):
 * bank transfer price + 3 %, rounded up to the next 100 (e.g. 18,381.72 -> 19,000.00).
 */
export const charterPriceFromTransfer = (bankTransferPrice: number): number => {
  const b = r2(bankTransferPrice);
  if (!(b > 0)) return 0;
  return Math.ceil(r2(b * 1.03) / 100) * 100;
};

export interface MarginOverride {
  /** company margin in € (stored amount) */
  cm?: number | null;
  /** Curator mark-up in € (stored amount) */
  mk?: number | null;
}

export interface FeeLineIn {
  key: string;
  /** 1-based leg number */
  leg: number;
  label: string;
  cost: number;
}

export interface ServiceLineIn {
  key: string;
  leg: number;
  label: string;
  buying: number;
  selling: number;
}

export interface PricedLine {
  key: string;
  leg: number;
  label: string;
  kind: "fee" | "service";
  /** fees: cost; services: buying */
  cost: number;
  /** services only */
  selling: number;
  /** services only: selling − buying (company only) */
  extra: number;
  cm: number;
  mk: number;
  /** what the client pays for the line (fees: at cost on documents; margins sit in the charter) */
  client: number;
  cmOverridden: boolean;
  mkOverridden: boolean;
}

export interface BreakdownRow {
  item: "Charter" | "Passenger fees" | "Services";
  /** client price of the item before the Curator's mark-up */
  desk: number;
  /** null: no mark-up, priced by the desk */
  markup: number | null;
}

export interface PriceResult {
  tierPct: number;
  curatorPct: number;
  charter: { buying: number; cm: number; mk: number; cmOverridden: boolean; mkOverridden: boolean };
  fees: PricedLine[];
  services: PricedLine[];
  feeCost: number;
  feeCm: number;
  feeMk: number;
  svcBuying: number;
  svcSelling: number;
  svcExtra: number;
  svcCm: number;
  svcMk: number;
  svcClient: number;
  /** charter price printed on documents = buying + both charter margins + both fee margins */
  docCharter: number;
  /** fee margins per leg (1-based leg → amount), added into that leg's charter price */
  feeMarginByLeg: Record<number, number>;
  /** client total before taxes */
  total: number;
  company: number;
  curator: number;
  breakdown: BreakdownRow[];
}

const ov = (v: number | null | undefined) => (v === null || v === undefined || v === ("" as any) || isNaN(Number(v)) ? null : r2(Number(v)));

export function priceTrip(input: {
  charterBuying: number;
  tierPct: number;
  /** 0 when the quote has no Curator */
  curatorPct: number;
  fees: FeeLineIn[];
  services: ServiceLineIn[];
  applyMarginsToServices: boolean;
  charterOverride?: MarginOverride;
  /** per fee or service line key */
  lineOverrides?: Record<string, MarginOverride>;
}): PriceResult {
  const t = (Number(input.tierPct) || 0) / 100;
  const c = (Number(input.curatorPct) || 0) / 100;
  const b = r2(input.charterBuying);
  const cOv = input.charterOverride || {};
  const cmC = ov(cOv.cm);
  const chCm = cmC ?? r2(b * t);
  const mkC = ov(cOv.mk);
  const chMk = mkC ?? r2((b + chCm) * c);
  const lo = input.lineOverrides || {};

  const fees: PricedLine[] = (input.fees || []).map((f) => {
    const cost = r2(f.cost);
    const o = lo[f.key] || {};
    const cmO = ov(o.cm);
    const cm = cmO ?? r2(cost * t);
    const mkO = ov(o.mk);
    const mk = mkO ?? r2((cost + cm) * c);
    return { key: f.key, leg: f.leg, label: f.label, kind: "fee", cost, selling: cost, extra: 0, cm, mk, client: cost, cmOverridden: cmO !== null, mkOverridden: mkO !== null };
  });

  const services: PricedLine[] = (input.services || []).map((s) => {
    const buying = r2(s.buying);
    const selling = r2(s.selling);
    const o = lo[s.key] || {};
    const on = Boolean(input.applyMarginsToServices);
    const cmO = on ? ov(o.cm) : null;
    const cm = on ? cmO ?? r2(selling * t) : 0;
    const mkO = on ? ov(o.mk) : null;
    const mk = on ? mkO ?? r2((selling + cm) * c) : 0;
    return {
      key: s.key,
      leg: s.leg,
      label: s.label,
      kind: "service",
      cost: buying,
      selling,
      extra: r2(selling - buying),
      cm,
      mk,
      client: r2(selling + cm + mk),
      cmOverridden: cmO !== null,
      mkOverridden: mkO !== null
    };
  });

  const sum = (xs: PricedLine[], k: keyof PricedLine) => r2(xs.reduce((a, x) => a + (Number(x[k]) || 0), 0));
  const feeCost = sum(fees, "cost");
  const feeCm = sum(fees, "cm");
  const feeMk = sum(fees, "mk");
  const svcBuying = sum(services, "cost");
  const svcSelling = sum(services, "selling");
  const svcExtra = sum(services, "extra");
  const svcCm = sum(services, "cm");
  const svcMk = sum(services, "mk");
  const svcClient = sum(services, "client");
  const feeMarginByLeg: Record<number, number> = {};
  fees.forEach((f) => (feeMarginByLeg[f.leg] = r2((feeMarginByLeg[f.leg] || 0) + f.cm + f.mk)));
  const docCharter = r2(b + chCm + chMk + feeCm + feeMk);
  const total = r2(docCharter + feeCost + svcClient);
  const hasCurator = c > 0 || chMk > 0;
  const breakdown: BreakdownRow[] = [
    { item: "Charter", desk: r2(b + chCm), markup: chMk },
    ...(fees.length ? [{ item: "Passenger fees" as const, desk: r2(feeCost + feeCm), markup: feeMk }] : []),
    ...(services.length ? [{ item: "Services" as const, desk: r2(svcSelling + svcCm), markup: input.applyMarginsToServices && hasCurator ? svcMk : null }] : [])
  ];
  return {
    tierPct: Number(input.tierPct) || 0,
    curatorPct: Number(input.curatorPct) || 0,
    charter: { buying: b, cm: chCm, mk: chMk, cmOverridden: cmC !== null, mkOverridden: mkC !== null },
    fees,
    services,
    feeCost,
    feeCm,
    feeMk,
    svcBuying,
    svcSelling,
    svcExtra,
    svcCm,
    svcMk,
    svcClient,
    docCharter,
    feeMarginByLeg,
    total,
    company: r2(chCm + feeCm + svcExtra + svcCm),
    curator: r2(chMk + feeMk + svcMk),
    breakdown
  };
}

/**
 * An override typed by the desk: "8 %" / "8%" → that percent of the rule's base, "€ 500" / "500" → € 500.
 * Returns the € amount to store, or null for an empty field (back to the rule).
 */
export function parseOverride(text: string, base: number): number | null {
  const s = String(text || "").trim();
  if (!s) return null;
  const n = Number(s.replace(/[^0-9.,-]/g, "").replace(/,/g, ""));
  if (isNaN(n)) return null;
  if (/%/.test(s)) return r2((Number(base) || 0) * (n / 100));
  return r2(n);
}

/** "€ 1,120.00 · 10 %" style hint: the % an amount is of its base. */
export const pctOf = (amount: number, base: number) => (base > 0 ? Math.round((amount / base) * 1000) / 10 : 0);

/** Wordings for "Exempt this quote from all taxes" when Settings has none. */
export const DEFAULT_EXEMPT_WORDINGS = [
  "International passenger transport: exempt",
  "Diplomatic or international organisation: exempt",
  "Client established outside the EU, services used outside the EU: outside scope"
];
