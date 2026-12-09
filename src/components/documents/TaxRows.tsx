"use client";

import React from "react";
import type { Booking } from "@/types/aviation";
import { docMoney, docTaxes } from "@/lib/documentData";
import { AmountRow, Ph } from "./docKit";

/**
 * Tax lines on the quote and the agreement (R-091): one line per country and rate, plus the exemption wording.
 * Supports `asRows` inside `table.doc-d` (FE5556 priceBlock) or standalone block rows.
 */
export default function TaxRows({
  booking,
  vat,
  currency,
  fallbackWording,
  asRows = false
}: {
  booking: Booking;
  vat: number;
  currency: string;
  fallbackWording?: string;
  asRows?: boolean;
}) {
  const taxes = docTaxes(booking);

  if (asRows) {
    if (!taxes) {
      return (
        <tr className="sub">
          <td>
            VAT · <Ph value={fallbackWording} label="rate and exemption text per tax advice" className="text-[11.5px]" />
          </td>
          <td className="n">{docMoney(vat, currency)}</td>
        </tr>
      );
    }
    const wording = taxes.wordings.join(" ");
    if (taxes.lines.length === 0) {
      return (
        <tr className="sub">
          <td>Tax · {wording || "none charged"}</td>
          <td className="n">{docMoney(0, currency)}</td>
        </tr>
      );
    }
    return (
      <>
        {taxes.lines.map((t) => (
          <tr key={`${t.label}-${t.rateLabel}`} className="sub">
            <td>
              {t.label} · {t.rateLabel}
            </td>
            <td className="n">{docMoney(t.amount, currency)}</td>
          </tr>
        ))}
        {wording && (
          <tr className="sub">
            <td colSpan={2} className="text-[11.5px] text-[#4A5566]">
              {wording}
            </td>
          </tr>
        )}
      </>
    );
  }

  if (!taxes) {
    return (
      <AmountRow
        label={
          <>
            VAT · <Ph value={fallbackWording} label="rate and exemption text per tax advice" className="text-[12px]" />
          </>
        }
        amount={docMoney(vat, currency)}
        border="dark"
      />
    );
  }
  const wording = taxes.wordings.join(" ");
  if (taxes.lines.length === 0) {
    return <AmountRow label={<>Tax · {wording || "none charged"}</>} amount={docMoney(0, currency)} border="dark" />;
  }
  return (
    <>
      {taxes.lines.map((t, i) => (
        <AmountRow
          key={`${t.label}-${t.rateLabel}`}
          label={`${t.label} · ${t.rateLabel}`}
          amount={docMoney(t.amount, currency)}
          border={i === taxes.lines.length - 1 && !wording ? "dark" : "light"}
        />
      ))}
      {wording && <div className="px-[6px] py-[6px] border-b-[1.5px] border-[#1E2D44] text-[11.5px] text-[#4A5566]">{wording}</div>}
    </>
  );
}
