"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import {
  agreementNo,
  cityOf,
  clientParty,
  docMoney,
  documentPricing,
  fmtDate,
  legAircraft,
  docTaxes,
  round2,
  serviceRows,
  servicesSummary,
  tripNo,
  tripToken,
  versionOf
} from "@/lib/documentData";
import { Box, DocPage, GoldBox, Ph, TitleBlock, numCls, subCls, tdCls, thCls, totCls, useDocSettings, useLedger } from "./docKit";

interface InvoiceDocProps {
  booking: Booking;
}

const METHOD: Record<string, string> = { bank_transfer: "bank transfer", card: "card payment" };

export default function InvoiceDoc({ booking }: InvoiceDocProps) {
  const settings = useDocSettings();
  const { bookings } = useAviation() as any;
  const company = settings.company;
  const cardFee = settings.pricing?.cardFeePercent ?? 3.5;
  const { ledger, state } = useLedger(booking.id);
  const party = clientParty(booking);

  // The invoice: the one asked for (or the trip's charter invoice), with its payments
  const invoices: any[] = ledger?.invoices || [];
  const wanted = booking.invoiceNumber && /^INV-/i.test(booking.invoiceNumber) ? booking.invoiceNumber : "";
  const inv =
    invoices.find((i) => i.number === wanted) ||
    (!wanted ? invoices.find((i) => i.kind === "charter" && !["combined", "void"].includes(i.status)) || invoices[0] : undefined);
  const currency = inv?.currency || ledger?.currency || booking.pricing?.currency || "EUR";
  const number = inv?.number || wanted || `INV-${tripToken(booking)}-${versionOf(booking)}-1`;
  // A revision invoice or the booking's total invoice: the amount and wording come with the request
  const override = (booking as any).docInvoice as { amount: number; title?: string; description?: string; supplementary?: boolean; reason?: string } | undefined;
  // A supplementary invoice charges the difference only, with the reason and the revised agreement
  const supplementary = Boolean(override?.supplementary);
  const amount = round2(override ? override.amount : inv ? inv.amount : booking.pricing?.totalFlightPrice);
  const isCharter = override ? true : inv ? inv.kind === "charter" || /^charter/i.test(inv.line || "") : true;
  const isCombined = !override && Array.isArray(inv?.combinedFrom) && inv.combinedFrom.length > 0;
  const payments: any[] = (ledger?.payments || []).filter((p: any) => p.invoiceNumber === number);
  const received = payments.filter((p) => p.status === "received");
  const lastReceived = received[received.length - 1];
  const credits: any[] = (ledger?.creditNotes || []).filter((n: any) => n.direction === "credit" && n.against === number);
  // The website booking deposit, counted on this invoice (D-4)
  const depositPaid = round2(received.filter((p: any) => p.kind === "deposit").reduce((x: number, p: any) => x + (Number(p.amount) || 0), 0));

  const bank = (settings.bankAccounts || []).find((b) => b.currency === currency && b.isDefault) || (settings.bankAccounts || []).find((b) => b.currency === currency) || (settings.bankAccounts || [])[0];
  const legs = (booking.legs || []).filter((l) => !l.isCancelled);
  const firstLeg = legs[0];
  const cardAmount = round2(amount * (1 + cardFee / 100));
  const payLink = inv?.paymentLink?.url ? String(inv.paymentLink.url).replace(/^https?:\/\//, "") : "";

  // Payment status line
  let status: { text: string; tone: string; rest: string };
  const st = inv?.status || (booking.paymentStatus === "fully_paid" ? "paid" : "unpaid");
  if (st === "paid") {
    status = {
      text: "Paid in full",
      tone: "text-[#15803D]",
      rest: lastReceived
        ? ` · ${METHOD[lastReceived.method] || "payment"} received ${fmtDate(lastReceived.receivedAt || lastReceived.createdAt)}${lastReceived.reference ? ` · ref ${lastReceived.reference}` : ""}`
        : credits.length
          ? ` · settled by ${credits.map((c) => c.number).join(", ")}`
          : ""
    };
  } else if (st === "credited") status = { text: "Credited", tone: "text-[#4B5563]", rest: credits.length ? ` · ${credits.map((c) => c.number).join(", ")}` : "" };
  else if (st === "combined") status = { text: "Combined", tone: "text-[#4B5563]", rest: " · replaced by a combined invoice" };
  else if (st === "proof_uploaded") status = { text: "Transfer proof received", tone: "text-[#B45309]", rest: " · being confirmed" };
  else if (st === "part_paid")
    status = { text: "Part paid", tone: "text-[#B45309]", rest: ` · ${docMoney(inv?.paid || 0, currency)} received · ${docMoney(inv?.open || 0, currency)} open` };
  else if (st === "overdue") status = { text: "Overdue", tone: "text-[#B91C1C]", rest: inv?.dueDate ? ` · was due ${fmtDate(inv.dueDate)}` : "" };
  else status = { text: "Open", tone: "text-[#B45309]", rest: inv?.dueDate ? ` · due ${fmtDate(inv.dueDate)}` : "" };

  const due = inv?.dueDate ? `${isCharter ? "Before departure, " : ""}${fmtDate(inv.dueDate)}` : booking.paymentDueDate || "";
  const lineParts = String(inv?.line || "").split(" · ");

  // The charter invoice itemised like the agreement: charter per leg, fees per leg at cost, services, taxes
  const pricing = documentPricing(booking, cardFee);
  const itemised = isCharter && !isCombined && !supplementary && pricing.total > 0 && Math.abs(pricing.total - amount) < 0.01;
  const svcRows = itemised ? serviceRows(booking) : [];
  const svcSum = round2(pricing.services.reduce((x, l) => x + l.amount, 0));
  const cell = "py-[7px] px-[6px]";

  // ---- the lines, as in the design: Description · Leg · Qty · Unit · Tax · Amount ----
  type Line = { desc: React.ReactNode; leg: string; qty: string; unit: number | null; tax: string; amount: number };
  const taxLines: any[] = Array.isArray((booking as any).taxLines) ? (booking as any).taxLines : [];
  const taxOf = (kinds: string[], leg: number | null, base: number) => {
    const hit = taxLines.find((t) => kinds.includes(t.kind) && (leg === null || Number(t.legNumber) === leg) && Math.abs((Number(t.base) || 0) - base) < 0.01);
    if (hit && hit.short && hit.short !== "—" && hit.short !== "to confirm") return String(hit.short);
    if (!hit || !(Number(hit.amount) > 0)) return taxLines.length || docTaxes(booking) ? "exempt" : "";
    return `${Math.round(((Number(hit.amount) || 0) / (Number(hit.base) || 1)) * 1000) / 10} %`;
  };
  // A service line: its leg and tax as quoted (P2-10, P2-11)
  const svcList: any[] = Array.isArray((booking as any).tripServices) ? (booking as any).tripServices : [];
  const svcLeg = (sv: any) => (sv && Number(sv.legNumber) > 0 ? String(sv.legNumber) : legs.length > 1 ? "all" : "1");
  const legSpan = legs.length > 1 ? `1–${legs.length}` : "1";
  const acName = legs[0] ? legAircraft(booking, legs[0] as any, 0).name : "";
  const charterLines = (bk: Booking, pr: ReturnType<typeof documentPricing>): Line[] => {
    const out: Line[] = [{ desc: `Charter · ${acName || "aircraft"} · all legs`, leg: legSpan, qty: "1", unit: pr.charterTotal, tax: taxOf(["charter"], null, pr.charterTotal) || "exempt", amount: pr.charterTotal }];
    const items: any[] = ((bk as any).passengerFeeItems || []).filter((f: any) => f && Number(f.lineAtCost) > 0);
    items.forEach((f) =>
      (Array.isArray(f.legs) && f.legs.length ? f.legs : [1]).forEach((n: number) => {
        const amt = f.legs?.length > 1 ? round2(f.charged === "pax" ? Number(f.amount) * (Number(f.pax) || 0) : Number(f.amount)) : round2(f.lineAtCost);
        out.push({
          desc: `${f.description || "Passenger charge"} · at cost`,
          leg: String(n),
          qty: f.charged === "pax" ? String(Number(f.pax) || 0) : "1",
          unit: Number(f.amount) || 0,
          tax: "exempt",
          amount: amt
        });
      })
    );
    serviceRows(bk).forEach((r) =>
      out.push({ desc: r.detail ? `${r.title} · ${r.detail}` : r.title, leg: r.leg, qty: "1", unit: r.amount, tax: taxOf(["ground", "helicopter", "service"], Number(r.leg) || null, r.amount), amount: r.amount })
    );
    return out;
  };
  const taxes = docTaxes(booking);
  const exemptWording = (taxes?.wordings || []).join(" ") || company.vatWording || company.vatExemptionClause || "";

  // Supplementary invoice: the previous booked version, to show what changed
  const prev = supplementary
    ? ((bookings || []) as Booking[])
        .filter((x) => x && x.id !== booking.id && tripToken(x) === tripToken(booking) && (x.isBooked || (x as any).status === "confirmed") && (Number(x.quoteVersion) || 1) < (Number(booking.quoteVersion) || 1))
        .sort((x, y) => (Number(y.quoteVersion) || 1) - (Number(x.quoteVersion) || 1))[0]
    : undefined;
  const prevPricing = prev ? documentPricing(prev, cardFee) : null;
  const supLines: Line[] = [];
  if (supplementary && prevPricing) {
    const dCharter = round2(pricing.charterTotal - prevPricing.charterTotal);
    const sumFees = (pr: any) => round2(pr.passengerFees.reduce((x: number, f: any) => x + f.amount, 0));
    const sumSvc = (pr: any) => round2(pr.services.reduce((x: number, f: any) => x + f.amount, 0));
    const dFees = round2(sumFees(pricing) - sumFees(prevPricing));
    const dSvc = round2(sumSvc(pricing) - sumSvc(prevPricing));
    const dTax = round2(pricing.vat - prevPricing.vat);
    if (dCharter) supLines.push({ desc: `Charter price adjustment · ${docMoney(prevPricing.charterTotal, currency)} → ${docMoney(pricing.charterTotal, currency)}`, leg: legSpan, qty: "1", unit: dCharter, tax: "exempt", amount: dCharter });
    if (dFees) supLines.push({ desc: "Passenger fees · at cost · difference", leg: "", qty: "1", unit: dFees, tax: "exempt", amount: dFees });
    if (dSvc) {
      // One line per service added, removed or repriced, with its leg and tax
      const live = (b: any) => (Array.isArray(b?.tripServices) ? b.tripServices : []).filter((x: any) => x && x.status !== "cancelled" && !x.included);
      const nowS = live(booking);
      const wasS = live(prev);
      const ids = Array.from(new Set([...nowS.map((x: any) => x.id), ...wasS.map((x: any) => x.id)]));
      const per: Line[] = [];
      ids.forEach((id) => {
        const a = wasS.find((x: any) => x.id === id);
        const b2 = nowS.find((x: any) => x.id === id);
        const d = round2((Number(b2?.clientPrice) || 0) - (Number(a?.clientPrice) || 0));
        if (!d) return;
        const sv = b2 || a;
        const name = sv.label || sv.title || (sv.type === "limousine" ? "Ground transfer" : sv.type === "helicopter" ? "Helicopter transfer" : sv.type === "catering" ? "Catering" : "Service");
        per.push({ desc: `${name} · ${!a ? "added" : !b2 ? "cancelled" : "price change"}`, leg: svcLeg(sv), qty: "1", unit: d, tax: sv.taxText || "", amount: d });
      });
      if (per.length && Math.abs(round2(per.reduce((x, l) => x + l.amount, 0)) - dSvc) < 0.01) supLines.push(...per);
      else supLines.push({ desc: "Additional services · difference", leg: "", qty: "1", unit: dSvc, tax: "", amount: dSvc });
    }
    if (dTax) supLines.push({ desc: "Taxes · difference", leg: "", qty: "", unit: null, tax: "", amount: dTax });
  }
  const supAddsUp = supLines.length > 0 && Math.abs(round2(supLines.reduce((x, l) => x + l.amount, 0)) - amount) < 0.01;

  const lines: Line[] = itemised
    ? charterLines(booking, pricing)
    : supplementary && supAddsUp
      ? supLines
      : [
          {
            desc: supplementary ? (
              <>
                {override?.title || "Booking revision"} · difference
              </>
            ) : isCombined ? (
              <>Combined invoice · replaces {inv.combinedFrom.join(", ")}</>
            ) : isCharter ? (
              override?.title || `Charter · ${acName || "aircraft"} · all legs`
            ) : (
              <>
                {lineParts[0] || inv?.purpose || "Additional service"}
                {lineParts.length > 1 ? <div className="text-[#7a838d]">{lineParts.slice(1).join(" · ")}</div> : null}
              </>
            ),
            leg: isCharter ? legSpan : (() => {
              const sv = svcList.find((x) => x && x.invoiceNumber === number);
              if (sv) return svcLeg(sv);
              const m = String(inv?.line || "").match(/leg\s*(\d+)/i);
              return m ? m[1] : legs.length > 1 ? "all" : "1";
            })(),
            qty: "1",
            unit: amount,
            tax: isCharter ? taxOf(["charter"], null, amount) || "exempt" : (() => {
              const sv = svcList.find((x) => x && x.invoiceNumber === number);
              return (sv && sv.taxText) || "—";
            })(),
            amount
          }
        ];
  const net = round2(lines.reduce((x, l) => x + l.amount, 0));
  const route = legs.length ? [cityOf(legs[0].origin) || legs[0].origin?.icao, ...legs.map((l) => cityOf(l.destination) || l.destination?.icao)].join(" → ") : "";
  const dates = legs.length ? `${fmtDate(legs[0].flightDate)}${legs.length > 1 ? ` – ${fmtDate(legs[legs.length - 1].flightDate)}` : ""}` : "";
  const ver = versionOf(booking);
  const revLabel = `-${ver}`;
  const open = inv ? Number(inv.open ?? amount) : amount;

  return (
    <div className="invoice-document bg-transparent select-none print:max-w-none">
      <DocPage footerLeft={`${number} · ${party.name}`} page={1} pages={1}>
        <TitleBlock
          title="Invoice"
          id={number}
          extra={supplementary ? <div className="text-[11px] text-[#7a838d]">Supplementary · revision {revLabel}</div> : undefined}
          meta={[
            {
              label: "Bill to",
              value: (
                <>
                  {party.name || <Ph label="client" />}
                  {party.lines.length ? (
                    <>
                      <br />
                      {party.lines.join(", ")}
                    </>
                  ) : null}
                </>
              )
            },
            { label: "Account", value: party.account || "—" },
            { label: "Trip", value: <>{`TRI-${tripToken(booking)}-${ver}`}{route ? ` · ${route}` : ""}{dates ? ` · ${dates}` : ""}</> },
            { label: "Issued", value: fmtDate(inv?.issuedAt || booking.contractDate || booking.createdAt) || <Ph label="date" /> },
            { label: "Due", value: <b>{due || "—"}</b> },
            { label: "Agreement", value: agreementNo(booking) }
          ]}
        />

        {supplementary && (
          <GoldBox>
            <b>Revision {revLabel}:</b> {override?.reason || override?.description || "change to the booking"}. Revised agreement {agreementNo(booking)}. This invoice covers the difference only.
          </GoldBox>
        )}

        <table className="w-full border-collapse mt-1 mb-2">
          <thead>
            <tr>
              <th className={thCls}>Description</th>
              <th className={thCls}>Leg</th>
              <th className={`${thCls} text-right`}>Qty</th>
              <th className={`${thCls} text-right`}>Unit</th>
              <th className={thCls}>Tax</th>
              <th className={`${thCls} text-right`}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className={tdCls}>{l.desc}</td>
                <td className={tdCls}>{l.leg}</td>
                <td className={`${tdCls} ${numCls}`}>{l.qty}</td>
                <td className={`${tdCls} ${numCls}`}>{l.unit === null ? "" : docMoney(l.unit, currency)}</td>
                <td className={`${tdCls} text-[#7a838d]`}>{l.tax}</td>
                <td className={`${tdCls} ${numCls}`}>{docMoney(l.amount, currency)}</td>
              </tr>
            ))}
            {itemised && (
              <>
                <tr>
                  <td colSpan={5} className={`${subCls} text-right`}>
                    Net
                  </td>
                  <td className={`${subCls} ${numCls}`}>{docMoney(round2(net), currency)}</td>
                </tr>
                {(taxes?.lines || []).map((t) => (
                  <tr key={`${t.label}-${t.rateLabel}`}>
                    <td colSpan={5} className={`${subCls} text-right`}>
                      {t.label} · {t.rateLabel}
                    </td>
                    <td className={`${subCls} ${numCls}`}>{docMoney(t.amount, currency)}</td>
                  </tr>
                ))}
                {!taxes && pricing.vat > 0 && (
                  <tr>
                    <td colSpan={5} className={`${subCls} text-right`}>
                      VAT
                    </td>
                    <td className={`${subCls} ${numCls}`}>{docMoney(pricing.vat, currency)}</td>
                  </tr>
                )}
                {exemptWording && (
                  <tr>
                    <td colSpan={5} className={`${subCls} text-right`}>
                      {(taxes?.lines || []).length ? "Other lines" : "Flights and passenger fees"} · {exemptWording}
                    </td>
                    <td className={`${subCls} ${numCls}`}>{docMoney(0, currency)}</td>
                  </tr>
                )}
              </>
            )}
            <tr>
              <td colSpan={5} className={totCls}>
                {supplementary ? "Total · difference" : "Total"}
              </td>
              <td className={`${totCls} ${numCls}`}>{docMoney(amount, currency)}</td>
            </tr>
            {depositPaid > 0 && (
              <>
                <tr>
                  <td colSpan={5} className={`${subCls} text-right`}>
                    Less booking deposit paid
                  </td>
                  <td className={`${subCls} ${numCls}`}>− {docMoney(depositPaid, currency)}</td>
                </tr>
                <tr>
                  <td colSpan={5} className={totCls}>
                    Balance
                  </td>
                  <td className={`${totCls} ${numCls}`}>{docMoney(round2(amount - depositPaid), currency)}</td>
                </tr>
              </>
            )}
          </tbody>
        </table>
        {supplementary && prevPricing && (
          <div className="text-[10.5px] text-[#7a838d]">
            Trip total after revision {revLabel}: {docMoney(pricing.total, currency)} (was {docMoney(prevPricing.total, currency)}).
          </div>
        )}

        <Box>
          {st === "paid" ? (
            <b>Paid in full{status.rest}</b>
          ) : (
            <>
              <b>Please pay {docMoney(open, currency)}</b> by bank transfer to {company.legalEntity || company.name}
              {bank ? (
                <>
                  {" "}
                  · IBAN {bank.iban}
                  {bank.bic ? ` · BIC ${bank.bic}` : ""}
                </>
              ) : (
                <>
                  {" "}
                  · <Ph label="bank account in Settings" />
                </>
              )}{" "}
              · reference <b>{number}</b>.
              {payLink ? <div className="mt-1">Or pay by card ({docMoney(cardAmount, currency)} incl. {cardFee} % card fee): {payLink}</div> : null}
              {st !== "unpaid" && status.text !== "Open" ? (
                <div className="mt-1">
                  <span className={`font-semibold ${status.tone}`}>{status.text}</span>
                  {status.rest}
                </div>
              ) : null}
            </>
          )}
          <div className="text-[10.5px] text-[#7a838d] mt-1">
            {company.legalEntity || company.name} sells this trip as principal.
            {exemptWording ? ` Flights and passenger fees: ${exemptWording}.` : ""} Service taxes as shown per line.
            {state === "loading" && !ledger ? " Checking the payment status…" : ""}
          </div>
        </Box>
      </DocPage>
    </div>
  );
}
