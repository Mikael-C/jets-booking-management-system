"use client";

import React from "react";
import { Booking, FlightLeg } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import { fbosFor } from "@/components/trip/tripTabUtils";
import {
  settingsFor,
  clientParty,
  docOptions,
  sameAircraftAllLegs,
  docMoney,
  documentPricing,
  fmtDate,
  fmtStamp,
  legAircraft,
  parseDocDate,
  quoteNo,
  representative,
  aircraftPhotos,
  agreementLinksFor,
  cityOf,
  FLOATING_FLEET_TEXT
} from "@/lib/documentData";
import { DocPage, DocPhotos, GoldBox, Ph, RecBadge, Section, TitleBlock, useDocSettings } from "./docKit";
import { CancellationTable, LegsTable, PriceBlock, ServiceTable } from "./docBlocks";
import { charterPriceFromTransfer } from "@/lib/priceEngine";
import type { QuoteOption } from "@/lib/quoteOptions";

interface QuotationDocProps {
  booking: Booking;
}

/** Kept for older imports: "€ 1,234.00", negatives "− € 1,234.00". */
export function formatDocCurrency(amount: number, currency: string = "EUR"): string {
  return docMoney(amount, currency).replace(/^– /, "− ");
}

/** FBO name saved on the leg, when it is a real handler at that airport (not a placeholder). */
export function realFbo(leg: FlightLeg, side: "departure" | "arrival"): string {
  const h = side === "departure" ? leg.departureHandling : leg.arrivalHandling;
  const icao = side === "departure" ? leg.origin?.icao : leg.destination?.icao;
  const name = String(h?.name || "").trim();
  if (!name) return "";
  const changed = side === "departure" ? leg.departureFboChanged : leg.arrivalFboChanged;
  if (changed || fbosFor(icao).some((f) => f.name === name)) return name.replace(/\s+FBO$/i, "");
  return "";
}

/** "16 Nov 2026, 18:00 LT"; free text is printed as saved. */
function validUntil(raw?: string): string {
  if (!raw) return "";
  const d = parseDocDate(raw);
  if (!d) return raw;
  const hasTime = /\d{1,2}:\d{2}/.test(raw);
  return `${fmtDate(d)}${hasTime ? `, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} LT` : ""}`;
}

export default function QuotationDoc({ booking }: QuotationDocProps) {
  return <QuotationPages booking={booking} />;
}

/** An option's photos: its exterior, cabin and extras; per leg when each leg has its own aircraft. */
function optionPhotos(o: QuoteOption, routes: string[] = []): { src: string; label: string; group?: string }[] {
  if (o.sameAircraft === false) {
    const legs = o.legs || [];
    const perLeg = legs.length <= 2 ? 4 : 2;
    const out: { src: string; label: string; group: string }[] = [];
    legs.forEach((l, i) => {
      const group = `Leg ${i + 1}${routes[i] ? ` · ${routes[i]}` : ""}${l.aircraftName ? ` · ${l.aircraftName}` : ""}`;
      const seen = new Set<string>();
      [String(l.image || (i === 0 ? o.image : "") || ""), String(l.cabinImage || ""), ...(l.extraPhotos || []).map(String)]
        .filter((src) => src && !src.startsWith("__") && (seen.has(src) ? false : (seen.add(src), true)))
        .slice(0, perLeg)
        .forEach((src, k) => out.push({ src, label: `Leg ${i + 1} · photo ${k + 1}`, group }));
    });
    return out;
  }
  const list: { src: string; label: string }[] = [
    { src: String(o.image || ""), label: "Exterior" },
    { src: String(o.cabinImage || ""), label: "Cabin" },
    ...(o.extraPhotos || []).map((src, k) => ({ src: String(src), label: `Photo ${k + 1}` }))
  ];
  const seen = new Set<string>();
  return list.filter((p) => p.src && !p.src.startsWith("__") && (seen.has(p.src) ? false : (seen.add(p.src), true))).slice(0, 6);
}

type Spec = {
  letter: string;
  name: string;
  category: string;
  built: string;
  refurbished: string;
  seats: string;
  lavatory: string;
  smoking: string;
  photos: { src: string; label: string; group?: string }[];
  floating: boolean;
  charter: number;
  total: number;
  bankTotal: number;
  taxes?: number;
  perLeg: PerLegRow[];
};

/** One leg's aircraft when each leg has its own (quotation per-leg table). */
type PerLegRow = { leg: number; route: string; name: string; category: string; built: string; seats: string; lavatory: string; price?: number };

/**
 * Charter quotation (FE5556): page 1 with the flights and, for an options quote, the comparison;
 * one page per option (photos, aircraft, price); the details page in smaller type (services,
 * price and payment, cancellation, terms). A single quote prints its aircraft and price on page 1.
 */
function QuotationPages({ booking }: QuotationDocProps) {
  const b: any = booking;
  const settings = settingsFor(booking, useDocSettings());
  const { users } = useAviation() as any;
  const company = settings.company;
  const pricing = documentPricing(booking, settings.pricing?.cardFeePercent ?? 3.5, settings.pricing?.cardSurchargeMode);
  const cur = pricing.currency;
  const party = clientParty(booking);
  const rep = representative(booking, users || [], company);
  const number = quoteNo(booking);
  const opts = docOptions(booking);
  const links = agreementLinksFor(booking, settings);
  const vatText = company.vatWording || company.vatExemptionClause;
  const legs = pricing.legs.map((x) => x.leg as any);
  const anyPets = legs.some((l) => l?.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0));
  const largest = Math.max(0, ...legs.map((l) => Number(l.paxCount) || l.passengers?.length || 0));
  const issuedAt = b.quoteSentAt || booking.createdAt || booking.updatedAt;
  const trip = legs.length ? [cityOf(legs[0].origin) || legs[0].origin?.icao, ...legs.map((l) => cityOf(l.destination) || l.destination?.icao)].join(" → ") : "";
  const curator = String(b.agentName || "").trim();

  const l0 = legs[0];
  const acA = l0 ? legAircraft(booking, l0, 0) : null;
  const same = sameAircraftAllLegs(booking);
  const routes = legs.map((l) => `${l?.origin?.icao || ""} → ${l?.destination?.icao || ""}`);
  const specA: Spec = {
    letter: "A",
    name: same ? acA?.name || "" : Array.from(new Set(legs.map((l, i) => legAircraft(booking, l, i).name).filter(Boolean))).join(" / "),
    category: acA?.category || "",
    built: acA?.built || "",
    refurbished: acA?.refurbished || "",
    seats: acA?.seats || "",
    lavatory: acA?.lavatory || "",
    smoking: acA?.smoking || "",
    photos: aircraftPhotos(booking),
    floating: Boolean(b.floatingFleet),
    charter: pricing.docCharterTotal,
    total: pricing.docTotal,
    bankTotal: pricing.bankTransferTotal,
    perLeg: same
      ? []
      : pricing.docLegs.map((x) => {
          const ac = legAircraft(booking, x.leg, x.index);
          const lg: any = x.leg || {};
          return {
            leg: x.legNumber,
            route: `${lg.origin?.icao || ""} → ${lg.destination?.icao || ""}`,
            name: ac.name,
            category: ac.category,
            built: [ac.built, ac.refurbished ? `refurb. ${ac.refurbished}` : ""].filter(Boolean).join(" · "),
            seats: ac.seats,
            lavatory: ac.lavatory,
            price: opts.showPricePerLeg ? x.price : undefined
          };
        })
  };
  const saved: QuoteOption[] = Array.isArray(b.options) ? (b.options as QuoteOption[]).filter((o) => o && !o.closed) : [];
  const isOptions = b.quoteKind === "options" && saved.length > 1;
  const feesTotalSum = pricing.passengerFees.reduce((a, f) => a + f.amount, 0);
  const svcTotalSum = pricing.services.reduce((a, s) => a + s.amount, 0);
  const specs: Spec[] = isOptions
    ? saved.map((o) => {
        if (o.letter === "A") {
          const optBank = Number(o.clientTotal) || specA.bankTotal;
          const optDoc = pricing.cardSurchargeMode ? optBank : Number((o as any).charterPriceTotal) || charterPriceFromTransfer(optBank);
          const optDiff = Math.max(0, Math.round((optDoc - optBank) * 100) / 100);
          return {
            ...specA,
            charter: o.charterPrice ? Math.round((Number(o.charterPrice) + feesTotalSum + (opts.servicesOneLine ? svcTotalSum : 0) + optDiff) * 100) / 100 : specA.charter,
            total: optDoc || specA.total,
            bankTotal: optBank
          };
        }
        const optBank = Number(o.clientTotal) || 0;
        const optDoc = pricing.cardSurchargeMode ? optBank : Number((o as any).charterPriceTotal) || charterPriceFromTransfer(optBank);
        const optDiff = Math.max(0, Math.round((optDoc - optBank) * 100) / 100);
        const optCharter = Math.round(((Number(o.charterPrice) || 0) + feesTotalSum + (opts.servicesOneLine ? svcTotalSum : 0) + optDiff) * 100) / 100;
        return {
          letter: o.letter,
          name: o.sameAircraft === false ? (o.legs || []).map((l) => l.aircraftName).filter(Boolean).join(" / ") : o.aircraftName,
          category: o.category || "",
          built: o.year ? String(o.year) : "",
          refurbished: (o as any).refurbished ? String((o as any).refurbished) : "",
          seats: o.seats ? String(o.seats) : "",
          lavatory: o.lavatory === false ? "No" : o.lavatory ? "Yes, enclosed" : "",
          smoking: "",
          photos: optionPhotos(o, routes),
          floating: Boolean(o.floatingFleet),
          charter: optCharter,
          total: optDoc,
          bankTotal: optBank,
          taxes: Number(o.taxes) || 0,
          perLeg:
            o.sameAircraft === false
              ? (o.legs || []).map((l: any, i) => ({
                  leg: i + 1,
                  route: routes[i] || "",
                  name: l.aircraftName,
                  category: l.category || "",
                  built: [l.year ? String(l.year) : "", l.refurbished ? `refurb. ${l.refurbished}` : ""].filter(Boolean).join(" · "),
                  seats: l.seats ? String(l.seats) : "",
                  lavatory: o.lavatory === false ? "No" : o.lavatory ? "Yes, enclosed" : "",
                  price: Array.isArray(o.legCharter) && opts.showPricePerLeg ? Number(o.legCharter[i]) || 0 : undefined
                }))
              : []
        };
      })
    : [specA];

  const recommended = isOptions ? String(b.recommendedOption || "") : "";
  const optionPages = isOptions ? specs.length : 0;
  const pages = 1 + optionPages + 1;
  const detailsPage = pages;
  const footer = `${number} · ${party.name}`;

  const meta = [
    {
      label: "Prepared for",
      value: (
        <>
          {party.name || <Ph label="client" />}
          {party.attn && party.attn !== party.name ? (
            <>
              <br />
              {party.attn}
            </>
          ) : null}
        </>
      )
    },
    { label: curator ? "Your Curator" : "Your contact", value: curator || rep.name || <Ph label="representative" /> },
    { label: "Issued", value: fmtStamp(issuedAt).replace(", ", " · ") || <Ph label="date" /> },
    { label: "Valid until", value: <b>{validUntil(booking.quoteExpirationDate) || "—"}</b> },
    { label: "Trip", value: trip || "—" },
    { label: "Account", value: party.account || "—", mono: Boolean(party.account) }
  ];

  const specRows: [string, (s: Spec) => React.ReactNode][] = [
    ["Aircraft", (s) => s.name || "—"],
    ["Category", (s) => s.category || "—"],
    ["Built · refurbished", (s) => `${s.built || "—"} · ${s.refurbished || "—"}`],
    ["Seats", (s) => s.seats || "—"],
    ["Lavatory", (s) => s.lavatory || "—"],
    ["Smoking", (s) => s.smoking || "—"]
  ];

  const specTable = (s: Spec) =>
    s.perLeg.length ? null : (
      <table className="doc-d mt-3">
        <tbody>
          {specRows.slice(1).map(([label, fn]) => (
            <tr key={label}>
              <td className="doc-lbl w-[38%]">{label}</td>
              <td>{fn(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );

  const perLegTable = (s: Spec) =>
    s.perLeg.length ? (
      <table className="doc-d mt-2">
        <thead>
          <tr>
            <th>Leg</th>
            <th>Aircraft</th>
            <th>Category</th>
            <th>Built</th>
            <th>Seats</th>
            <th>Lavatory</th>
            {s.perLeg.some((x) => x.price !== undefined) && <th className="n">Charter</th>}
          </tr>
        </thead>
        <tbody>
          {s.perLeg.map((x) => (
            <tr key={x.leg}>
              <td className="whitespace-nowrap">
                {x.leg}
                {x.route ? <div className="text-[10.5px] text-[#4A5566]">{x.route}</div> : null}
              </td>
              <td>{x.name || "—"}</td>
              <td>{x.category || "—"}</td>
              <td>{x.built || "—"}</td>
              <td>{x.seats || "—"}</td>
              <td>{x.lavatory || "—"}</td>
              {x.price !== undefined && <td className="n">{docMoney(x.price, cur)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    ) : null;

  const howToBook = isOptions ? (
    <GoldBox>
      <b>How to book:</b> tell {curator ? "your Curator" : "us"} which option you choose. We recheck the aircraft, then send the charter agreement for online signature. The booking is made when you sign.
    </GoldBox>
  ) : (
    <GoldBox>
      <b>How to book:</b> confirm with {curator ? "your Curator" : "us"}. We recheck the aircraft, then send the charter agreement for online signature. The booking is made when you sign.
    </GoldBox>
  );

  const anyBankDiscount = !pricing.cardSurchargeMode && specs.some((s) => s.bankTotal > 0 && s.total > s.bankTotal + 0.005);
  const linkCls = "text-[#1E2D44] underline decoration-[#B6924F] font-medium";

  return (
    <div className="quotation-document bg-transparent select-none print:max-w-none">
      {/* ── Page 1 ── */}
      <DocPage footerLeft={footer} page={1} pages={pages}>
        <TitleBlock
          title="Charter quotation"
          id={number}
          extra={isOptions ? <div className="text-[11px] font-medium text-[#4A5566]">{specs.length} options</div> : undefined}
          meta={meta}
        />
        <Section className="mt-0">Your flights</Section>
        <LegsTable booking={booking} />
        <div className="text-[11.5px] text-[#4A5566]">
          {anyPets ? "Pets travel in the cabin. " : ""}Times are local. Arrival times are estimates from the flight time.
        </div>

        {isOptions ? (
          <>
            <Section>Compare the options</Section>
            <table className="doc-d">
              <thead>
                <tr>
                  <th />
                  {specs.map((s) => (
                    <th key={s.letter}>
                      Option {s.letter}
                      {recommended === s.letter ? <RecBadge /> : null}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {specRows.map(([label, fn]) => (
                  <tr key={label}>
                    <td className="doc-lbl">{label}</td>
                    {specs.map((s) => (
                      <td key={s.letter}>{fn(s)}</td>
                    ))}
                  </tr>
                ))}
                {largest > 0 && (
                  <tr>
                    <td className="doc-lbl">Seats for the largest leg ({largest})</td>
                    {specs.map((s) => (
                      <td key={s.letter}>{Number(s.seats) ? (Number(s.seats) >= largest ? "✓ fits" : "✗") : "—"}</td>
                    ))}
                  </tr>
                )}
                <tr className="tot">
                  <td>Total price</td>
                  {specs.map((s) => (
                    <td key={s.letter} style={{ fontSize: "15px" }}>
                      {docMoney(s.total, cur)}
                    </td>
                  ))}
                </tr>
                {anyBankDiscount && (
                  <tr>
                    <td className="text-[#4A5566]">
                      Bank transfer price <span className="text-[11px]">(full funds within 48 h of signature)</span>
                    </td>
                    {specs.map((s) => (
                      <td key={s.letter} className="font-bold">
                        {docMoney(s.bankTotal, cur)}
                      </td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
            {howToBook}
            <div className="text-[11.5px] text-[#4A5566]">
              Prices include passenger fees, the additional services on page {detailsPage} and the taxes shown.
              {anyBankDiscount ? " No card surcharge; the lower bank transfer price applies if full funds arrive within 48 hours of signature." : ""}{" "}
              Each option has its own page.
            </div>
          </>
        ) : (
          <>
            <Section>Aircraft · {specA.name || <Ph label="aircraft" />}</Section>
            <DocPhotos photos={specA.photos} height={110} />
            {specA.floating && <div className="text-[11.5px] text-[#4A5566] mt-[6px]">{FLOATING_FLEET_TEXT}</div>}
            {specTable(specA)}
            {perLegTable(specA)}
            <Section>Price</Section>
            <PriceBlock booking={booking} detailsRef={`page ${detailsPage}`} fallbackWording={vatText} />
            {howToBook}
          </>
        )}
      </DocPage>

      {/* ── One page per option ── */}
      {isOptions &&
        specs.map((s, i) => (
          <DocPage key={s.letter} footerLeft={footer} page={2 + i} pages={pages}>
            <TitleBlock title="Charter quotation" id={number} extra={<div className="text-[11px] font-medium text-[#4A5566]">Option {s.letter}</div>} meta={[]} />
            <Section className="mt-0">
              Option {s.letter} · {s.name || "aircraft"}
              {recommended === s.letter ? <RecBadge /> : null}
            </Section>
            <DocPhotos photos={s.photos} height={116} />
            {s.floating && <div className="text-[11.5px] text-[#4A5566] mt-[6px]">{FLOATING_FLEET_TEXT}</div>}
            {specTable(s)}
            {perLegTable(s)}
            <Section>Price · option {s.letter}</Section>
            <PriceBlock
              booking={booking}
              charter={s.charter}
              total={s.total}
              bankTotal={s.bankTotal}
              taxes={s.taxes}
              detailsRef={`page ${detailsPage}`}
              fallbackWording={vatText}
            />
            <div className="text-[11.5px] text-[#4A5566] mt-2">
              {s.perLeg.length ? "Each leg has its own aircraft and operator." : "Same aircraft and operator on every leg, so the charter is one price for the trip."}
            </div>
          </DocPage>
        ))}

      {/* ── Details (smaller type) ── */}
      <DocPage footerLeft={footer} page={detailsPage} pages={pages}>
        <TitleBlock title="Charter quotation" id={number} extra={<div className="text-[11px] font-medium text-[#4A5566]">Details</div>} meta={[]} />
        <div className="doc-small">
          <Section className="mt-0">Additional services{isOptions ? " · same for every option" : ""}</Section>
          <ServiceTable booking={booking} showPrices={!opts.servicesOneLine && opts.showServicePrices} />
          <Section>Price and payment</Section>
          <p className="m-0">
            The total includes passenger fees, additional services listed above and applicable taxes.{" "}
            {!pricing.cardSurchargeMode
              ? "No surcharge applies for any payment method; the lower bank transfer price applies if full cleared funds arrive within 48 hours of signature."
              : `Card payments carry the configured ${settings.pricing?.cardFeePercent ?? 3.5} % processing fee.`}
          </p>
          <Section>Cancellation by the client</Section>
          <CancellationTable policy={settings.cancellationPolicy || []} />
          <Section>Terms</Section>
          <p className="m-0">
            This quotation is subject to availability until the agreement is signed. It is governed by the{" "}
            <a href={links.terms.href} target="_blank" rel="noopener noreferrer" className={linkCls}>
              Brokerage Terms (C1)
            </a>
            , the{" "}
            <a href={links.cancellation.href} target="_blank" rel="noopener noreferrer" className={linkCls}>
              Cancellation Policy (C3)
            </a>{" "}
            and the{" "}
            <a href={links.privacy.href} target="_blank" rel="noopener noreferrer" className={linkCls}>
              Privacy Notice (C5)
            </a>
            . {company.legalEntity || company.name} contracts with the client as principal and arranges each flight with an approved air operator.
          </p>
        </div>
      </DocPage>
    </div>
  );
}
