/**
 * Options quotes (build pack §3 QuoteOption, §6 F4/F6, §11).
 *
 * A quote can offer 2 to 4 options, A–D. Every option covers every leg. Option A is the aircraft built in the
 * main steps of the quote builder; B–D are added in step 04. Fees, services and passenger fees are the same for
 * every option; the charter price (and the taxes on it) differs.
 *
 *   buying          = buying total (same aircraft and operator on all legs) or the sum of the legs
 *   company margin  = tier % (Settings, by the option's own buying value) × buying, unless overridden by an amount
 *   Curator mark-up = Curator rate × (buying + company margin), unless overridden by an amount
 *   charter price   = buying + company margin + Curator mark-up
 *
 * Amounts are stored with two decimals; percentages are only shown as hints.
 */

export const OPTION_LETTERS = ["A", "B", "C", "D"] as const;
export type OptionLetter = (typeof OPTION_LETTERS)[number];

export interface QuoteOptionLeg {
  legNo: number;
  operatorId?: string;
  operatorName: string;
  aircraftName: string;
  category?: string;
  year?: number | null;
  seats?: number | null;
  refurbished?: number | null;
  buying: number;
  /** This leg's own photos (different aircraft per leg): exterior, cabin, extras */
  image?: string;
  cabinImage?: string;
  extraPhotos?: string[];
}

export interface QuoteOption {
  letter: OptionLetter;
  sameAircraft: boolean;
  operatorId?: string;
  operatorName: string;
  aircraftName: string;
  category?: string;
  year?: number | null;
  refurbished?: number | null;
  seats?: number | null;
  lavatory?: boolean;
  /** Floating fleet: the documents print the floating-fleet line for this option (§20) */
  floatingFleet?: boolean;
  registration?: string;
  image?: string;
  cabinImage?: string;
  extraPhotos?: string[];
  buyingTotal: number;
  legs: QuoteOptionLeg[];
  companyMarginOverride: number | null;
  curatorMarkupOverride: number | null;
  // Worked out and frozen when the quote is saved
  buying?: number;
  companyMargin?: number;
  companyMarginPct?: number;
  curatorMarkup?: number;
  curatorMarkupPct?: number;
  charterPrice?: number;
  legCharter?: number[];
  extras?: number;
  taxes?: number;
  clientTotal?: number;
  currency?: string;
  closed?: boolean;
}

export interface MarginTierLike {
  minCost?: number | null;
  maxCost?: number | null;
  marginPercent?: number | null;
}

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** The margin tier % for a buying value (Settings → Margin tiers). */
export function tierPctFor(buying: number, tiers: MarginTierLike[] | undefined, fallback = 0): number {
  const list = (tiers || []).slice().sort((a, b) => (Number(a.minCost) || 0) - (Number(b.minCost) || 0));
  if (!list.length) return fallback;
  const v = Number(buying) || 0;
  const hit =
    list.find((t) => v >= (Number(t.minCost) || 0) && (t.maxCost === null || t.maxCost === undefined || v < Number(t.maxCost))) ||
    list[list.length - 1];
  return Number(hit.marginPercent) || 0;
}

export function buyingOf(o: Pick<QuoteOption, "sameAircraft" | "buyingTotal" | "legs">): number {
  return round2(o.sameAircraft ? Number(o.buyingTotal) || 0 : (o.legs || []).reduce((s, l) => s + (Number(l.buying) || 0), 0));
}

/**
 * Prices one option. `curatorRatePct` is the Curator's rate (0 for a direct client). `legWeights` spreads the
 * charter price over the legs when the option is priced as one amount (the main quote's leg split).
 */
export function priceOption(
  o: QuoteOption,
  { tiers, curatorRatePct, legCount, legWeights, fallbackTierPct = 0 }: { tiers?: MarginTierLike[]; curatorRatePct: number; legCount: number; legWeights?: number[]; fallbackTierPct?: number }
) {
  const buying = buyingOf(o);
  const tierPct = tierPctFor(buying, tiers, fallbackTierPct);
  const companyMargin = o.companyMarginOverride !== null && o.companyMarginOverride !== undefined && !isNaN(Number(o.companyMarginOverride))
    ? round2(Number(o.companyMarginOverride))
    : round2((buying * tierPct) / 100);
  const curatorMarkup = o.curatorMarkupOverride !== null && o.curatorMarkupOverride !== undefined && !isNaN(Number(o.curatorMarkupOverride))
    ? round2(Number(o.curatorMarkupOverride))
    : round2(((buying + companyMargin) * (Number(curatorRatePct) || 0)) / 100);
  const charterPrice = round2(buying + companyMargin + curatorMarkup);
  // Charter per leg: by each leg's own buying price, else by the main quote's split
  const weights =
    !o.sameAircraft && (o.legs || []).length === legCount && buying > 0
      ? o.legs.map((l) => (Number(l.buying) || 0) / buying)
      : legWeights && legWeights.length === legCount && legWeights.some((w) => w > 0)
        ? legWeights
        : Array.from({ length: legCount }, () => 1 / Math.max(1, legCount));
  const wSum = weights.reduce((s, w) => s + w, 0) || 1;
  const legCharter = weights.map((w) => round2((charterPrice * w) / wSum));
  const drift = round2(charterPrice - legCharter.reduce((s, x) => s + x, 0));
  if (legCharter.length && drift) legCharter[legCharter.length - 1] = round2(legCharter[legCharter.length - 1] + drift);
  return {
    buying,
    tierPct,
    companyMargin,
    companyMarginPct: buying > 0 ? Math.round((companyMargin / buying) * 1000) / 10 : 0,
    curatorMarkup,
    curatorMarkupPct: buying + companyMargin > 0 ? Math.round((curatorMarkup / (buying + companyMargin)) * 1000) / 10 : 0,
    charterPrice,
    legCharter
  };
}

export function blankOption(letter: OptionLetter, legCount: number): QuoteOption {
  return {
    letter,
    sameAircraft: true,
    operatorName: "",
    aircraftName: "",
    category: "",
    year: null,
    seats: null,
    lavatory: true,
    registration: "",
    buyingTotal: 0,
    legs: Array.from({ length: legCount }, (_, i) => ({ legNo: i + 1, operatorName: "", aircraftName: "", buying: 0 })),
    companyMarginOverride: null,
    curatorMarkupOverride: null
  };
}

/** What makes an option complete enough to send. */
export function optionProblems(o: QuoteOption): string[] {
  const out: string[] = [];
  if (o.sameAircraft) {
    if (!o.aircraftName.trim()) out.push(`Option ${o.letter}: choose the aircraft`);
    if (!o.operatorName.trim()) out.push(`Option ${o.letter}: choose the operator`);
    if (!(Number(o.buyingTotal) > 0)) out.push(`Option ${o.letter}: enter the buying price`);
  } else {
    o.legs.forEach((l) => {
      if (!l.aircraftName.trim() || !l.operatorName.trim()) out.push(`Option ${o.letter}, leg ${l.legNo}: choose operator and aircraft`);
      if (!(Number(l.buying) > 0)) out.push(`Option ${o.letter}, leg ${l.legNo}: enter the buying price`);
    });
  }
  return out;
}
