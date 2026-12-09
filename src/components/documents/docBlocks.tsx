"use client";

/**
 * Blocks shared by the FE5556 document templates: the flights table, the price block,
 * passenger fees per leg, the services table and the cancellation scale.
 */
import React from "react";
import type { Booking, CancellationFeeStep } from "@/types/aviation";
import { cityOf, docMoney, docOptions, documentPricing, fmtDay, legAircraft, legTiming, round2, serviceRows, servicesSummary, settingsFor } from "@/lib/documentData";
import TaxRows from "./TaxRows";
import { Ph, useDocSettings } from "./docKit";

const liveLegsOf = (b: Booking) => (b.legs || []).filter((l: any) => l && !l.isCancelled);
const petsOf = (l: any) => (l?.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? Math.max(1, Number(l.pets.petCount) || 0) : 0);

/** "Fri 18 Dec 2026" */
export const longDay = (v?: string) => fmtDay(v, true) || "";

/** Leg · Date · Route · Departs · Arrives · [Aircraft] · Passengers · Pets */
export function LegsTable({ booking, withAircraft = false }: { booking: Booking; withAircraft?: boolean }) {
  const legs = liveLegsOf(booking);
  return (
    <table className="doc-d">
      <thead>
        <tr>
          <th>Leg</th>
          <th>Date</th>
          <th>Route</th>
          <th>Departs</th>
          <th>Arrives</th>
          {withAircraft && <th>Aircraft</th>}
          <th className="c">Passengers</th>
          <th className="c">Pets</th>
        </tr>
      </thead>
      <tbody>
        {legs.map((l: any, i) => {
          const ac = legAircraft(booking, l, i);
          const t = legTiming(l, ac as any);
          const pax = Number(l.paxCount) || l.passengers?.length || 0;
          return (
            <tr key={i}>
              <td>{i + 1}</td>
              <td className="whitespace-nowrap">{longDay(l.flightDate)}</td>
              <td>
                {cityOf(l.origin) || l.origin?.icao} → {cityOf(l.destination) || l.destination?.icao}
                <div className="text-[11px] text-[#4A5566]">
                  {l.origin?.icao} → {l.destination?.icao}
                </div>
              </td>
              <td>{t.dep || l.departureTimeLocal || "—"}</td>
              <td>
                {t.arr || "—"}
                {t.dayOffset > 0 ? <sup className="text-[9px] ml-0.5">+{t.dayOffset}</sup> : null}
              </td>
              {withAircraft && <td>{ac.name || "—"}</td>}
              <td className="c">{pax || "—"}</td>
              <td className="c">{petsOf(l) || "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** FE5556 PriceBlock: Charter price (14px bold) + services + tax sub-rows + Total (19px) + Bank transfer price flex block. */
export function PriceBlock({
  booking,
  charter,
  total,
  bankTotal,
  taxes,
  detailsRef,
  fallbackWording,
  transferDeadline = "within 48 hours of signature"
}: {
  booking: Booking;
  /** Charter price for this option (defaults to the booking's docCharterTotal) */
  charter?: number;
  /** Total printed on the document (defaults to docTotal) */
  total?: number;
  /** Bank transfer price within 48h (defaults to bankTransferTotal) */
  bankTotal?: number;
  /** Tax amount for this option when it differs from the booking's lines */
  taxes?: number;
  detailsRef?: string;
  fallbackWording?: string;
  transferDeadline?: string;
}) {
  const settings = settingsFor(booking, useDocSettings());
  const pricing = documentPricing(booking, settings.pricing?.cardFeePercent ?? 3.5, settings.pricing?.cardSurchargeMode);
  const opts = docOptions(booking);
  const cur = pricing.currency;
  const legs = liveLegsOf(booking);
  const rows = serviceRows(booking);
  const svc = round2(pricing.services.reduce((a, s) => a + s.amount, 0));
  const svcSummary = servicesSummary(rows);
  const svcCount = rows.length || pricing.services.length;
  const shownTotal = total ?? pricing.docTotal;
  const shownBank = bankTotal ?? pricing.bankTransferTotal;
  const showTransferRow = !pricing.cardSurchargeMode && shownBank > 0 && shownTotal > shownBank + 0.005;
  const saving = round2(shownTotal - shownBank);

  return (
    <>
      <table className="doc-d">
        <tbody>
          <tr>
            <td style={{ padding: "13px 6px" }}>
              <div className="font-bold text-[14px] text-[#1E2D44]">
                Charter price · all {legs.length} leg{legs.length === 1 ? "" : "s"}
              </div>
              <div className="text-[11.5px] text-[#4A5566] mt-[1px]">
                Includes passenger fees
                {opts.servicesOneLine && svcCount > 0 ? ` and the additional services listed on ${detailsRef || "the details page"}` : ""}
              </div>
            </td>
            <td className="n font-bold text-[14px]" style={{ padding: "13px 6px" }}>
              {docMoney(charter ?? pricing.docCharterTotal, cur)}
            </td>
          </tr>
          {svcCount > 0 && !opts.servicesOneLine && (
            <tr>
              <td>
                Additional services · {svcSummary || svcCount}
                {detailsRef ? <span className="text-[#4A5566]"> (details on {detailsRef})</span> : null}
              </td>
              <td className="n">{svc > 0 ? docMoney(svc, cur) : "Included"}</td>
            </tr>
          )}
          {taxes !== undefined && Math.abs(taxes - pricing.vat) > 0.009 ? (
            <tr className="sub">
              <td>Taxes · as per the tax table</td>
              <td className="n">{docMoney(taxes, cur)}</td>
            </tr>
          ) : (
            <TaxRows asRows booking={booking} vat={pricing.vat} currency={cur} fallbackWording={fallbackWording} />
          )}
          <tr className="tot">
            <td>Total</td>
            <td className="n">{docMoney(shownTotal, cur)}</td>
          </tr>
        </tbody>
      </table>
      {showTransferRow && (
        <div className="flex items-baseline justify-between gap-4 px-[6px] py-[13px] border-b border-[#D6CCBA]">
          <div>
            <div className="font-bold text-[14px] text-[#1E2D44]">Bank transfer price</div>
            <div className="text-[11.5px] text-[#4A5566] mt-[1px]">
              Save {docMoney(saving, cur)} when full funds are received by bank transfer {transferDeadline}
            </div>
          </div>
          <div className="font-bold text-[19px] text-[#1E2D44] whitespace-nowrap">{docMoney(shownBank, cur)}</div>
        </div>
      )}
      <div className="text-[11.5px] text-[#4A5566] mt-[8px]">No other fee applies for any payment method.</div>
    </>
  );
}

/** Leg · Charge · Passengers · Rate · Amount, at cost; legs without a charge are named under the total. */
export function FeeTable({ booking }: { booking: Booking }) {
  const cur = (booking.pricing as any)?.currency || "EUR";
  const legs = liveLegsOf(booking);
  const items = ((booking as any).passengerFeeItems || []).filter((f: any) => f && Number(f.lineAtCost) > 0);
  if (!items.length) return <div className="text-[#4A5566]">No passenger fees on this trip.</div>;
  const rows = items.flatMap((f: any) =>
    (Array.isArray(f.legs) && f.legs.length ? f.legs : [1]).map((n: number) => {
      const pax = f.charged === "pax" ? Number(f.pax) || Number((legs[n - 1] as any)?.paxCount) || 0 : 0;
      const amount = f.legs?.length > 1 ? round2(f.charged === "pax" ? Number(f.amount) * pax : Number(f.amount)) : round2(f.lineAtCost);
      return { leg: Number(n), desc: String(f.description || "Passenger charge"), pax, rate: Number(f.amount) || 0, amount, flat: f.charged !== "pax" };
    })
  );
  const total = round2(rows.reduce((a: number, r: any) => a + r.amount, 0));
  const without = legs.map((l: any, i) => ({ i: i + 1, l })).filter((x) => !rows.some((r: any) => r.leg === x.i));
  return (
    <table className="doc-d">
      <thead>
        <tr>
          <th>Leg</th>
          <th>Charge</th>
          <th className="n">Passengers</th>
          <th className="n">Rate</th>
          <th className="n">Amount</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r: any, k: number) => (
          <tr key={k}>
            <td>{r.leg}</td>
            <td>{r.desc}</td>
            <td className="n">{r.flat ? "flat" : r.pax}</td>
            <td className="n">{docMoney(r.rate, cur)}</td>
            <td className="n">{docMoney(r.amount, cur)}</td>
          </tr>
        ))}
        <tr>
          <td colSpan={4}>
            <b>Passenger fees at cost</b>
            {without.length ? (
              <span className="text-[#4A5566]">
                {" "}
                · {without.map((x) => `leg ${x.i} (${cityOf((x.l as any).origin) || (x.l as any).origin?.icao || ""})`).join(", ")}{" "}
                {without.length === 1 ? "has" : "have"} no passenger charge
              </span>
            ) : null}
          </td>
          <td className="n">
            <b>{docMoney(total, cur)}</b>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/** Tax text per service from the tax lines saved with the quote: "10 %" or "exempt". */
function serviceTaxText(booking: Booking, leg: string, amount: number): string {
  const lines: any[] = Array.isArray((booking as any).taxLines) ? (booking as any).taxLines : [];
  const hit = lines.find(
    (t) => ["ground", "helicopter", "service"].includes(t.kind) && String(t.legNumber || "") === String(leg) && Math.abs((Number(t.base) || 0) - amount) < 0.01
  );
  if (!hit) return lines.length ? "exempt" : "—";
  if (!(Number(hit.amount) > 0)) return "exempt";
  return `${Math.round(((Number(hit.amount) || 0) / (Number(hit.base) || 1)) * 1000) / 10} %`;
}

/** Leg · Service · Details · Tax (and Price only when services are not folded into the one-line charter price and prices are shown). */
export function ServiceTable({ booking, showPrices = true }: { booking: Booking; showPrices?: boolean }) {
  const cur = (booking.pricing as any)?.currency || "EUR";
  const rows = serviceRows(booking);
  if (!rows.length) return <div className="text-[#4A5566]">No additional services on this trip.</div>;
  const total = round2(rows.reduce((a, r) => a + r.amount, 0));
  return (
    <>
      <table className="doc-d">
        <thead>
          <tr>
            <th>Leg</th>
            <th>Service</th>
            <th>Details</th>
            <th>Tax</th>
            {showPrices && <th className="n">Price</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r.leg}</td>
              <td>{r.title}</td>
              <td className="text-[#4A5566]">{r.detail || "—"}</td>
              <td className="text-[#4A5566]">{serviceTaxText(booking, r.leg, r.amount)}</td>
              {showPrices && <td className="n">{r.included ? <span className="text-[#4A5566]">included</span> : docMoney(r.amount, cur)}</td>}
            </tr>
          ))}
          {showPrices && (
            <tr>
              <td colSpan={4}>
                <b>Additional services</b>
              </td>
              <td className="n">
                <b>{docMoney(total, cur)}</b>
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {!showPrices && <div className="text-[11px] text-[#4A5566] mt-1">Services listed above are included in the charter price.</div>}
    </>
  );
}

/** "More than 14 days", "7 to 14 days", "Less than 72 hours, or no-show" */
export function noticeText(s: CancellationFeeStep): string {
  const unit = (d: number) => (d > 0 && d <= 3 ? `${d * 24} hours` : `${d} days`);
  const min = Number(s.daysPriorMin) || 0;
  const max = s.daysPriorMax === null || s.daysPriorMax === undefined ? null : Number(s.daysPriorMax);
  if (max === null) return `More than ${unit(min)}`;
  if (min <= 0) return `Less than ${unit(max)}, or no-show`;
  const hi = unit(max);
  const lo = unit(min);
  return hi.split(" ")[1] === lo.split(" ")[1] ? `${hi.split(" ")[0]} to ${lo}` : `${hi} to ${lo}`;
}

export function CancellationTable({ policy }: { policy: CancellationFeeStep[] }) {
  const steps = (policy || []).slice().sort((a, b) => (b.daysPriorMin || 0) - (a.daysPriorMin || 0));
  return (
    <table className="doc-d">
      <thead>
        <tr>
          <th>Notice before first departure</th>
          <th className="n">Fee (% of total)</th>
        </tr>
      </thead>
      <tbody>
        {steps.length
          ? steps.map((s) => (
              <tr key={s.id}>
                <td>{noticeText(s)}</td>
                <td className="n">{s.feePercentage} %</td>
              </tr>
            ))
          : ["More than ... days", "... to ... days", "Less than ... hours, or no-show"].map((t) => (
              <tr key={t}>
                <td>
                  <Ph label={t} />
                </td>
                <td className="n">
                  <Ph label="... %" />
                </td>
              </tr>
            ))}
      </tbody>
    </table>
  );
}
