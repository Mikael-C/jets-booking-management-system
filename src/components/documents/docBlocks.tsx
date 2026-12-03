"use client";

/**
 * Blocks shared by the document templates (prototype documents.html): the flights table, the price block,
 * passenger fees per leg, the services table and the cancellation scale.
 */
import React from "react";
import type { Booking, CancellationFeeStep } from "@/types/aviation";
import { cityOf, docMoney, documentPricing, fmtDay, legAircraft, legTiming, round2, serviceRows } from "@/lib/documentData";
import TaxRows from "./TaxRows";
import { Ph, numCls, tdCls, thCls, totCls } from "./docKit";

const liveLegsOf = (b: Booking) => (b.legs || []).filter((l: any) => l && !l.isCancelled);
const petsOf = (l: any) => (l?.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? Math.max(1, Number(l.pets.petCount) || 0) : 0);

/** "Fri 18 Dec 2026" */
export const longDay = (v?: string) => fmtDay(v, true) || "";

/** Leg · Date · Route · Departs · Arrives · [Aircraft] · Passengers · Pets */
export function LegsTable({ booking, withAircraft = false }: { booking: Booking; withAircraft?: boolean }) {
  const legs = liveLegsOf(booking);
  return (
    <table className="w-full border-collapse mt-1 mb-2">
      <thead>
        <tr>
          <th className={thCls}>Leg</th>
          <th className={thCls}>Date</th>
          <th className={thCls}>Route</th>
          <th className={thCls}>Departs</th>
          <th className={thCls}>Arrives</th>
          {withAircraft && <th className={thCls}>Aircraft</th>}
          <th className={`${thCls} text-center`}>Passengers</th>
          <th className={`${thCls} text-center`}>Pets</th>
        </tr>
      </thead>
      <tbody>
        {legs.map((l: any, i) => {
          const ac = legAircraft(booking, l, i);
          const t = legTiming(l, ac as any);
          const pax = Number(l.paxCount) || l.passengers?.length || 0;
          return (
            <tr key={i}>
              <td className={tdCls}>{i + 1}</td>
              <td className={`${tdCls} whitespace-nowrap`}>{longDay(l.flightDate)}</td>
              <td className={tdCls}>
                {cityOf(l.origin) || l.origin?.icao} → {cityOf(l.destination) || l.destination?.icao}
                <div className="text-[#7a838d]">
                  {l.origin?.icao} → {l.destination?.icao}
                </div>
              </td>
              <td className={tdCls}>{t.dep || l.departureTimeLocal || "—"}</td>
              <td className={tdCls}>
                {t.arr || "—"}
                {t.dayOffset > 0 ? <sup className="text-[9px] ml-0.5">+{t.dayOffset}</sup> : null}
              </td>
              {withAircraft && <td className={tdCls}>{ac.name || "—"}</td>}
              <td className={`${tdCls} text-center`}>{pax || "—"}</td>
              <td className={`${tdCls} text-center`}>{petsOf(l) || "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Charter · passenger fees at cost · services as one line · taxes · total (quote option pages, agreement page 1). */
export function PriceBlock({
  booking,
  charter,
  total,
  taxes,
  detailsRef,
  fallbackWording
}: {
  booking: Booking;
  /** Charter price for this option (defaults to the booking's) */
  charter?: number;
  total?: number;
  /** Tax amount for this option when it differs from the booking's lines */
  taxes?: number;
  detailsRef?: string;
  fallbackWording?: string;
}) {
  const pricing = documentPricing(booking);
  const cur = pricing.currency;
  const legs = liveLegsOf(booking);
  const fees = round2(pricing.passengerFees.reduce((a, f) => a + f.amount, 0));
  const svc = round2(pricing.services.reduce((a, s) => a + s.amount, 0));
  const svcCount = serviceRows(booking).length || pricing.services.length;
  const ref = detailsRef ? <span className="text-[#7a838d]"> ({`details on ${detailsRef}`})</span> : null;
  return (
    <table className="w-full border-collapse mt-1 mb-2">
      <tbody>
        <tr>
          <td className={tdCls}>
            Charter price · all {legs.length} leg{legs.length === 1 ? "" : "s"}
          </td>
          <td className={`${tdCls} ${numCls}`}>{docMoney(charter ?? pricing.charterTotal, cur)}</td>
        </tr>
        {fees > 0 && (
          <tr>
            <td className={tdCls}>
              Passenger fees · at cost{detailsRef ? <span className="text-[#7a838d]"> (per leg on {detailsRef})</span> : null}
            </td>
            <td className={`${tdCls} ${numCls}`}>{docMoney(fees, cur)}</td>
          </tr>
        )}
        {pricing.services.length > 0 && (
          <tr>
            <td className={tdCls}>
              Additional services · {svcCount}
              {ref}
            </td>
            <td className={`${tdCls} ${numCls}`}>{svc > 0 ? docMoney(svc, cur) : "Included"}</td>
          </tr>
        )}
        <tr>
          <td colSpan={2} className="p-0">
            {taxes !== undefined && Math.abs(taxes - pricing.vat) > 0.009 ? (
              <div className="flex justify-between px-[6px] py-[6px] border-b border-[#e3e6ea] text-[#4d5763]">
                <span>Taxes · as per the tax table</span>
                <span>{docMoney(taxes, cur)}</span>
              </div>
            ) : (
              <TaxRows booking={booking} vat={pricing.vat} currency={cur} fallbackWording={fallbackWording} />
            )}
          </td>
        </tr>
        <tr>
          <td className={totCls}>Total</td>
          <td className={`${totCls} ${numCls}`}>{docMoney(total ?? pricing.total, cur)}</td>
        </tr>
      </tbody>
    </table>
  );
}

/** Leg · Charge · Passengers · Rate · Amount, at cost; legs without a charge are named under the total. */
export function FeeTable({ booking }: { booking: Booking }) {
  const cur = (booking.pricing as any)?.currency || "EUR";
  const legs = liveLegsOf(booking);
  const items = ((booking as any).passengerFeeItems || []).filter((f: any) => f && Number(f.lineAtCost) > 0);
  if (!items.length) return <div className="text-[#7a838d]">No passenger fees on this trip.</div>;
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
    <table className="w-full border-collapse mt-1 mb-2">
      <thead>
        <tr>
          <th className={thCls}>Leg</th>
          <th className={thCls}>Charge</th>
          <th className={`${thCls} text-right`}>Passengers</th>
          <th className={`${thCls} text-right`}>Rate</th>
          <th className={`${thCls} text-right`}>Amount</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r: any, k: number) => (
          <tr key={k}>
            <td className={tdCls}>{r.leg}</td>
            <td className={tdCls}>{r.desc}</td>
            <td className={`${tdCls} ${numCls}`}>{r.flat ? "flat" : r.pax}</td>
            <td className={`${tdCls} ${numCls}`}>{docMoney(r.rate, cur)}</td>
            <td className={`${tdCls} ${numCls}`}>{docMoney(r.amount, cur)}</td>
          </tr>
        ))}
        <tr>
          <td colSpan={4} className={tdCls}>
            <b>Passenger fees at cost</b>
            {without.length ? (
              <span className="text-[#7a838d]">
                {" "}
                · {without.map((x) => `leg ${x.i} (${cityOf((x.l as any).origin) || (x.l as any).origin?.icao || ""})`).join(", ")} {without.length === 1 ? "has" : "have"} no passenger charge
              </span>
            ) : null}
          </td>
          <td className={`${tdCls} ${numCls}`}>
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

/** Leg · Service · Details · Tax · Price (prices hidden when the desk chose so). */
export function ServiceTable({ booking, showPrices = true }: { booking: Booking; showPrices?: boolean }) {
  const cur = (booking.pricing as any)?.currency || "EUR";
  const rows = serviceRows(booking);
  if (!rows.length) return <div className="text-[#7a838d]">No additional services on this trip.</div>;
  const total = round2(rows.reduce((a, r) => a + r.amount, 0));
  return (
    <>
      <table className="w-full border-collapse mt-1 mb-2">
        <thead>
          <tr>
            <th className={thCls}>Leg</th>
            <th className={thCls}>Service</th>
            <th className={thCls}>Details</th>
            <th className={thCls}>Tax</th>
            <th className={`${thCls} text-right`}>Price</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className={tdCls}>{r.leg}</td>
              <td className={tdCls}>{r.title}</td>
              <td className={`${tdCls} text-[#7a838d]`}>{r.detail || "—"}</td>
              <td className={`${tdCls} text-[#7a838d]`}>{serviceTaxText(booking, r.leg, r.amount)}</td>
              <td className={`${tdCls} ${numCls}`}>{r.included ? <span className="text-[#7a838d]">included</span> : showPrices ? docMoney(r.amount, cur) : <span className="text-[#7a838d]">included</span>}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={4} className={tdCls}>
              <b>Additional services</b>
            </td>
            <td className={`${tdCls} ${numCls}`}>
              <b>{docMoney(total, cur)}</b>
            </td>
          </tr>
        </tbody>
      </table>
      {!showPrices && <div className="text-[10.5px] text-[#7a838d]">Individual service prices are hidden on this document. The total above is binding.</div>}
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
    <table className="w-full border-collapse mt-1 mb-2">
      <thead>
        <tr>
          <th className={thCls}>Notice before first departure</th>
          <th className={`${thCls} text-right`}>Fee (% of total)</th>
        </tr>
      </thead>
      <tbody>
        {steps.length
          ? steps.map((s) => (
              <tr key={s.id}>
                <td className={tdCls}>{noticeText(s)}</td>
                <td className={`${tdCls} ${numCls}`}>{s.feePercentage} %</td>
              </tr>
            ))
          : ["More than ... days", "... to ... days", "Less than ... hours, or no-show"].map((t) => (
              <tr key={t}>
                <td className={tdCls}>
                  <Ph label={t} />
                </td>
                <td className={`${tdCls} ${numCls}`}>
                  <Ph label="... %" />
                </td>
              </tr>
            ))}
      </tbody>
    </table>
  );
}
