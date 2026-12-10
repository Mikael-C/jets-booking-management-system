"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import Oid, { parseId } from "@/components/ui/Oid";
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
  tripToken,
  versionOf
} from "@/lib/documentData";
import { Box, DocPage, GoldBox, Ph, TitleBlock, useDocSettings, useLedger } from "./docKit";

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

  const invoices: any[] = ledger?.invoices || [];
  const wanted = booking.invoiceNumber && /^INV-/i.test(booking.invoiceNumber) ? booking.invoiceNumber : "";
  const inv =
    invoices.find((i) => i.number === wanted) ||
    (!wanted ? invoices.find((i) => i.kind === "charter" && !["combined", "void"].includes(i.status)) || invoices[0] : undefined);
  const currency = inv?.currency || ledger?.currency || booking.pricing?.currency || "EUR";
  const number = inv?.number || wanted || `INV-${tripToken(booking)}-${versionOf(booking)}-1`;

  const override = (booking as any).docInvoice as { amount: number; title?: string; description?: string; supplementary?: boolean; reason?: string } | undefined;
  const supplementary = Boolean(override?.supplementary);
  const amount = round2(override ? override.amount : inv ? inv.amount : booking.pricing?.totalFlightPrice);
  const isCharter = override ? true : inv ? inv.kind === "charter" || /^charter/i.test(inv.line || "") : true;
  const isCombined = !override && Array.isArray(inv?.combinedFrom) && inv.combinedFrom.length > 0;
  const payments: any[] = (ledger?.payments || []).filter((p: any) => p.invoiceNumber === number);
  const received = payments.filter((p) => p.status === "received");
  const lastReceived = received[received.length - 1];
  const credits: any[] = (ledger?.creditNotes || []).filter((n: any) => n.direction === "credit" && n.against === number);
  const depositPaid = round2(received.filter((p: any) => p.kind === "deposit").reduce((x: number, p: any) => x + (Number(p.amount) || 0), 0));

  const bank =
    (settings.bankAccounts || []).find((b) => b.currency === currency && b.isDefault) ||
    (settings.bankAccounts || []).find((b) => b.currency === currency) ||
    (settings.bankAccounts || [])[0];
  const legs = (booking.legs || []).filter((l) => !l.isCancelled);
  const cardAmount = round2(amount * (1 + cardFee / 100));
  const payLink = inv?.paymentLink?.url ? String(inv.paymentLink.url).replace(/^https?:\/\//, "") : "";

  let status: { text: string; tone: string; rest: string };
  const st = inv?.status || (booking.paymentStatus === "fully_paid" ? "paid" : "unpaid");
  if (inv?.replacedBy) {
    status = { text: "Replaced", tone: "text-[#4A5566]", rest: ` · by the revised invoice ${inv.replacedBy}${credits.length ? ` · closed by ${credits.map((c) => c.number).join(", ")}` : ""}` };
  } else if (st === "paid") {
    status = {
      text: "Paid in full",
      tone: "text-[#2e6b3f]",
      rest: lastReceived
        ? ` · ${METHOD[lastReceived.method] || "payment"} received ${fmtDate(lastReceived.receivedAt || lastReceived.createdAt)}${lastReceived.reference ? ` · ref ${lastReceived.reference}` : ""}`
        : credits.length
          ? ` · settled by ${credits.map((c) => c.number).join(", ")}`
          : ""
    };
  } else if (st === "credited") status = { text: "Credited", tone: "text-[#4A5566]", rest: credits.length ? ` · ${credits.map((c) => c.number).join(", ")}` : "" };
  else if (st === "combined") status = { text: "Combined", tone: "text-[#4A5566]", rest: " · replaced by a combined invoice" };
  else if (st === "proof_uploaded") status = { text: "Transfer proof received", tone: "text-[#7A5F2E]", rest: " · being confirmed" };
  else if (st === "part_paid")
    status = { text: "Part paid", tone: "text-[#7A5F2E]", rest: ` · ${docMoney(inv?.paid || 0, currency)} received · ${docMoney(inv?.open || 0, currency)} open` };
  else if (st === "overdue") status = { text: "Overdue", tone: "text-[#9b2c25]", rest: inv?.dueDate ? ` · was due ${fmtDate(inv.dueDate)}` : "" };
  else status = { text: "Open", tone: "text-[#7A5F2E]", rest: inv?.dueDate ? ` · due ${fmtDate(inv.dueDate)}` : "" };

  const due = inv?.dueDate ? `${isCharter ? "Before departure, " : ""}${fmtDate(inv.dueDate)}` : booking.paymentDueDate || "";
  const lineParts = String(inv?.line || "").split(" · ");

  const pricing = documentPricing(booking, cardFee, settings.pricing?.cardSurchargeMode);
  const itemised = isCharter && !isCombined && !supplementary && pricing.total > 0 && Math.abs(pricing.total - amount) < 0.01;
  const svcRows = itemised ? serviceRows(booking) : [];

  type Line = { desc: React.ReactNode; leg: string; tax: string; amount: number };
  const taxLines: any[] = Array.isArray((booking as any).taxLines) ? (booking as any).taxLines : [];
  const taxOf = (kinds: string[], leg: number | null, base: number) => {
    const hit = taxLines.find((t) => kinds.includes(t.kind) && (leg === null || Number(t.legNumber) === leg) && Math.abs((Number(t.base) || 0) - base) < 0.01);
    if (hit && hit.short && hit.short !== "—" && hit.short !== "to confirm") return String(hit.short);
    if (!hit || !(Number(hit.amount) > 0)) return taxLines.length || docTaxes(booking) ? "exempt" : "";
    return `${Math.round(((Number(hit.amount) || 0) / (Number(hit.base) || 1)) * 1000) / 10} %`;
  };
  const svcList: any[] = Array.isArray((booking as any).tripServices) ? (booking as any).tripServices : [];
  const svcLeg = (sv: any) => (sv && Number(sv.legNumber) > 0 ? String(sv.legNumber) : legs.length > 1 ? "all" : "1");
  const legSpan = legs.length > 1 ? `1–${legs.length}` : "1";
  const acName = legs[0] ? legAircraft(booking, legs[0] as any, 0).name : "";

  const charterLines = (_bk: Booking, pr: ReturnType<typeof documentPricing>): Line[] => {
    const netTarget = round2(pr.total - pr.vat);
    if (!taxLines.length) {
      return [
        {
          desc: `Charter · ${acName || "aircraft"} · all legs${svcRows.length > 0 ? " & included services" : ""}`,
          leg: legSpan,
          tax: "exempt",
          amount: netTarget
        }
      ];
    }
    const groups = new Map<string, { tax: string; amount: number; hasCharter: boolean }>();
    taxLines.forEach((t: any) => {
      const base = round2(Number(t?.base) || 0);
      if (base <= 0) return;
      const rate =
        t.short && t.short !== "—" && t.short !== "to confirm"
          ? String(t.short)
          : Number(t.amount) > 0
            ? `${Math.round(((Number(t.amount) || 0) / base) * 1000) / 10} %`
            : "exempt";
      const curGroup = groups.get(rate) || { tax: rate, amount: 0, hasCharter: false };
      curGroup.amount = round2(curGroup.amount + base);
      if (t.kind === "charter" || t.kind === "passenger_fee") curGroup.hasCharter = true;
      groups.set(rate, curGroup);
    });
    const list = Array.from(groups.values());
    if (!list.length) {
      return [
        {
          desc: `Charter · ${acName || "aircraft"} · all legs${svcRows.length > 0 ? " & included services" : ""}`,
          leg: legSpan,
          tax: "exempt",
          amount: netTarget
        }
      ];
    }
    const groupedSum = round2(list.reduce((s, g) => s + g.amount, 0));
    const drift = round2(netTarget - groupedSum);
    if (drift !== 0) {
      const targetGroup = list.find((g) => g.hasCharter) || list[0];
      targetGroup.amount = round2(targetGroup.amount + drift);
    }
    return list.map((g) => ({
      desc: g.hasCharter
        ? `Charter · ${acName || "aircraft"} · all legs${list.length === 1 && svcRows.length > 0 ? " & included services" : ""}`
        : `Additional services (${g.tax})`,
      leg: g.hasCharter ? legSpan : legs.length > 1 ? "all" : "1",
      tax: g.tax,
      amount: g.amount
    }));
  };

  const taxes = docTaxes(booking);
  const exemptWording = (taxes?.wordings || []).join(" ") || company.vatWording || company.vatExemptionClause || "";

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
    if (dCharter) supLines.push({ desc: `Charter price adjustment · ${docMoney(prevPricing.charterTotal, currency)} → ${docMoney(pricing.charterTotal, currency)}`, leg: legSpan, tax: "exempt", amount: dCharter });
    if (dFees) supLines.push({ desc: "Charter & passenger fee adjustment · difference", leg: "", tax: "exempt", amount: dFees });
    if (dSvc) {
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
        per.push({ desc: `${name} · ${!a ? "added" : !b2 ? "cancelled" : "price change"}`, leg: svcLeg(sv), tax: sv.taxText || "", amount: d });
      });
      if (per.length && Math.abs(round2(per.reduce((x, l) => x + l.amount, 0)) - dSvc) < 0.01) supLines.push(...per);
      else supLines.push({ desc: "Additional services · difference", leg: "", tax: "", amount: dSvc });
    }
    if (dTax) supLines.push({ desc: "Taxes · difference", leg: "", tax: "", amount: dTax });
  }
  const supAddsUp = supLines.length > 0 && Math.abs(round2(supLines.reduce((x, l) => x + l.amount, 0)) - amount) < 0.01;

  const lines: Line[] = itemised
    ? charterLines(booking, pricing)
    : supplementary && supAddsUp
      ? supLines
      : [
          {
            desc: supplementary ? (
              <>{override?.title || "Booking revision"} · difference</>
            ) : isCombined ? (
              <>Combined invoice · replaces {inv.combinedFrom.join(", ")}</>
            ) : isCharter ? (
              override?.title || `Charter · ${acName || "aircraft"} · all legs`
            ) : (
              <>
                {lineParts[0] || inv?.purpose || "Additional service"}
                {lineParts.length > 1 ? <div className="text-[11.5px] text-[#4A5566]">{lineParts.slice(1).join(" · ")}</div> : null}
              </>
            ),
            leg: isCharter
              ? legSpan
              : (() => {
                  const sv = svcList.find((x) => x && x.invoiceNumber === number);
                  if (sv) return svcLeg(sv);
                  const m = String(inv?.line || "").match(/leg\s*(\d+)/i);
                  return m ? m[1] : legs.length > 1 ? "all" : "1";
                })(),
            tax: isCharter
              ? taxOf(["charter"], null, amount) || "exempt"
              : (() => {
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
  const isTransferPrice = !supplementary && !pricing.cardSurchargeMode && isCharter && Math.abs(amount - pricing.bankTransferTotal) < 0.01 && pricing.transferDiff > 0.005;

  return (
    <div className="invoice-document bg-transparent select-none print:max-w-none">
      <DocPage footerLeft={`${number} · ${party.name}`} page={1} pages={1}>
        <TitleBlock
          title="Invoice"
          id={number}
          extra={supplementary ? <div className="text-[11px] font-medium text-[#4A5566]">Supplementary · revision {revLabel}</div> : undefined}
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
            { label: "Account", value: party.account || "—", mono: Boolean(party.account) },
            {
              label: "Trip",
              value: (
                <>
                  <Oid id={`TRI-${tripToken(booking)}-${ver}`} className="oid-print" />
                  {route ? ` · ${route}` : ""}
                  {dates ? ` · ${dates}` : ""}
                </>
              )
            },
            { label: "Issued", value: fmtDate(inv?.issuedAt || booking.contractDate || booking.createdAt) || <Ph label="date" /> },
            { label: "Due", value: <b>{due || "—"}</b> },
            { label: "Agreement", value: agreementNo(booking), mono: true }
          ]}
        />

        {supplementary && (
          <GoldBox>
            <b>Revision {revLabel}:</b> {override?.reason || override?.description || "change to the booking"}. Revised agreement{" "}
            <Oid id={agreementNo(booking)} className="oid-print" />. This invoice covers the difference only.
          </GoldBox>
        )}

        <table className="doc-d nv mt-2">
          <thead>
            <tr>
              <th>Description</th>
              <th>Leg</th>
              <th>Tax</th>
              <th className="n">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.desc}</td>
                <td>{l.leg}</td>
                <td className="text-[#4A5566]">{l.tax}</td>
                <td className="n">{docMoney(l.amount, currency)}</td>
              </tr>
            ))}
            {itemised && (
              <>
                <tr className="sub">
                  <td colSpan={3} className="text-right">
                    Net
                  </td>
                  <td className="n">{docMoney(round2(net), currency)}</td>
                </tr>
                {(taxes?.lines || []).map((t) => (
                  <tr key={`${t.label}-${t.rateLabel}`} className="sub">
                    <td colSpan={3} className="text-right">
                      {t.label} · {t.rateLabel}
                    </td>
                    <td className="n">{docMoney(t.amount, currency)}</td>
                  </tr>
                ))}
                {!taxes && pricing.vat > 0 && (
                  <tr className="sub">
                    <td colSpan={3} className="text-right">
                      VAT
                    </td>
                    <td className="n">{docMoney(pricing.vat, currency)}</td>
                  </tr>
                )}
                {exemptWording && (
                  <tr className="sub">
                    <td colSpan={3} className="text-right">
                      {(taxes?.lines || []).length ? "Other lines" : "Flights and passenger fees"} · {exemptWording}
                    </td>
                    <td className="n">{docMoney(0, currency)}</td>
                  </tr>
                )}
              </>
            )}
            <tr className="tot">
              <td colSpan={3}>{supplementary ? "Total · difference" : isTransferPrice ? "Total · bank transfer price" : "Total"}</td>
              <td className="n">{docMoney(amount, currency)}</td>
            </tr>
            {depositPaid > 0 && (
              <>
                <tr className="sub">
                  <td colSpan={3} className="text-right">
                    Less booking deposit paid
                  </td>
                  <td className="n">− {docMoney(depositPaid, currency)}</td>
                </tr>
                <tr className="tot">
                  <td colSpan={3}>Balance</td>
                  <td className="n">{docMoney(round2(amount - depositPaid), currency)}</td>
                </tr>
              </>
            )}
          </tbody>
        </table>

        {supplementary && prevPricing && (
          <div className="text-[11.5px] text-[#4A5566] mt-1">
            Trip total after revision {revLabel}: {docMoney(pricing.total, currency)} (was {docMoney(prevPricing.total, currency)}).
          </div>
        )}

        <Box className="mt-3">
          {st === "paid" ? (
            <b>Paid in full{status.rest}</b>
          ) : (
            <>
              <b>Please pay {docMoney(open, currency)}</b> by bank transfer to {company.legalEntity || company.name}
              {bank ? (
                <>
                  {" "}
                  · IBAN <span className="font-mono">{bank.iban}</span>
                  {bank.bic ? (
                    <>
                      {" "}
                      · BIC <span className="font-mono">{bank.bic}</span>
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  {" "}
                  · <Ph label="bank account in Settings" />
                </>
              )}{" "}
              · reference {parseId(number) ? <Oid id={number} className="oid-print font-semibold" /> : <b>{number}</b>}.
              {!pricing.cardSurchargeMode && isCharter && !supplementary && pricing.transferDiff > 0.005 ? (
                <div className="mt-1.5 text-[11.5px] text-[#4A5566]">
                  Lower bank transfer price ({docMoney(pricing.bankTransferTotal, currency)}) applies only if full funds arrive within 48 hours of signature; otherwise the Charter price of {docMoney(pricing.docTotal, currency)} applies (no card surcharge).
                </div>
              ) : null}
              {payLink ? (
                <div className="mt-1.5 text-[12px]">
                  {pricing.cardSurchargeMode
                    ? `Or pay by card (${docMoney(cardAmount, currency)} incl. ${cardFee} % card fee): ${payLink}`
                    : `Pay online (bank transfer or card · ${docMoney(isCharter && !supplementary ? pricing.docTotal : open, currency)}, no card surcharge): ${payLink}`}
                </div>
              ) : null}
              {st !== "unpaid" && status.text !== "Open" ? (
                <div className="mt-1.5 text-[12px]">
                  <span className={`font-semibold ${status.tone}`}>{status.text}</span>
                  {status.rest}
                </div>
              ) : null}
            </>
          )}
          <div className="text-[11.5px] text-[#4A5566] mt-2">
            {company.legalEntity || company.name} sells this trip as principal.
            {exemptWording ? ` Flights and passenger fees: ${exemptWording}.` : ""} Service taxes as shown per line.
            {state === "loading" && !ledger ? " Checking the payment status…" : ""}
          </div>
        </Box>
      </DocPage>
    </div>
  );
}
