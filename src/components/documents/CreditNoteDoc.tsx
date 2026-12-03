"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import { agreementNo, clientParty, docMoney, fmtDate, round2, tripToken, versionOf } from "@/lib/documentData";
import { DocPage, GoldBox, Ph, Section, TitleBlock, numCls, tdCls, thCls, totCls, useLedger } from "./docKit";

interface CreditNoteDocProps {
  booking: Booking;
}

export default function CreditNoteDoc({ booking }: CreditNoteDocProps) {
  const { ledger, state } = useLedger(booking.id);
  const party = clientParty(booking);

  // The credit note asked for (first on the booking passed in), as saved in the trip ledger
  const asked: any = (booking.creditNotes || [])[0] || {};
  const askedNumber = asked.number || asked.creditNoteNumber || "";
  const notes: any[] = ledger?.creditNotes || [];
  const note = notes.find((n) => n.number === askedNumber) || (askedNumber ? null : notes[notes.length - 1]) || null;
  const number = note?.number || askedNumber;
  const amount = round2(note ? note.amount : Math.abs(Number(asked.amount) || 0));
  const isCharge = note ? note.direction === "charge" : false;
  const against = note?.against || asked.appliesTo || asked.against || "";
  const issued = note?.issuedAt || asked.issuedAt || asked.issueDate;
  const currency = ledger?.currency || booking.pricing?.currency || "EUR";

  const invoices: any[] = (ledger?.invoices || []).filter((i: any) => !["combined", "void"].includes(i.status));
  const againstInv = (ledger?.invoices || []).find((i: any) => i.number === against);
  const againstLine = againstInv
    ? againstInv.kind === "charter" || /^charter/i.test(againstInv.line || "")
      ? String(againstInv.line || "Charter").replace(/^Charter · /, "Private charter flight · ")
      : String(againstInv.line || againstInv.purpose || "").replace(/^Additional service · /i, "")
    : "";

  // Trip balance including every credit note up to and including this one
  const issuedTime = issued ? new Date(issued).getTime() || Infinity : Infinity;
  const creditsSoFar = notes.filter((n) => n.direction === "credit" && (n.number === number || (new Date(n.issuedAt || 0).getTime() || 0) <= issuedTime));
  const charges = notes.filter((n) => n.direction === "charge");
  const invoiced = round2(invoices.reduce((s, i) => s + i.amount, 0) + charges.reduce((s, n) => s + n.amount, 0));
  const credited = round2(creditsSoFar.reduce((s, n) => s + n.amount, 0));
  const receivedPayments: any[] = (ledger?.payments || []).filter((p: any) => p.status === "received");
  const received = round2(receivedPayments.reduce((s, p) => s + p.amount, 0));
  const balance = round2(invoiced - credited - received);
  const againstOpen = againstInv ? round2(againstInv.open) : null;
  const lastMethod = receivedPayments.length ? receivedPayments[receivedPayments.length - 1].method : "";

  // How the credit is used: open invoices on the trip first, then a refund of what is left
  const balanceBefore = round2(balance + (isCharge ? 0 : amount));
  const usedOnOpen = isCharge ? 0 : round2(Math.min(amount, Math.max(0, balanceBefore)));
  const refundPart = isCharge ? 0 : round2(amount - usedOnOpen);
  const openNames = invoices
    .filter((i: any) => i.number === against || Number(i.open) > 0.005)
    .sort((a: any, b: any) => (a.number === against ? -1 : b.number === against ? 1 : 0))
    .map((i: any) => i.number);

  let closing = "";
  if (ledger) {
    if (balance < -0.005)
      closing = `Refund due to you: ${docMoney(-balance, currency)}, paid back by ${lastMethod === "card" ? "card refund" : "bank transfer to the account you paid from"}.`;
    else if (balance > 0.005) closing = `Balance still to pay on this trip: ${docMoney(balance, currency)}.`;
    else closing = `${against && againstOpen !== null && againstOpen <= 0.005 ? `${against} is now settled. ` : ""}No payment is due and no refund is owed.`;
  }

  const ver = versionOf(booking);
  const legs = (booking.legs || []).filter((l: any) => l && !l.isCancelled);
  const dates = legs.length ? `${fmtDate(legs[0].flightDate)}${legs.length > 1 ? ` – ${fmtDate(legs[legs.length - 1].flightDate)}` : ""}` : "";
  const reason = String(note?.reasonText || note?.reason || note?.internalNote || asked.reason || note?.reasonCategory || "").trim();
  const legNo = note?.legNumber || asked.legNumber || "";
  const refundBy = note?.refundBy || "";
  const sign = isCharge ? 1 : -1;

  return (
    <div className="credit-note-document bg-transparent select-none print:max-w-none">
      <DocPage footerLeft={`${number} · ${party.name}`} page={1} pages={1}>
        <TitleBlock
          title={isCharge ? "Credit note · charge" : "Credit note"}
          id={number || "CN"}
          meta={[
            {
              label: isCharge ? "Charge to" : "Credit to",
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
            { label: "Account", value: party.account || booking.accountNumber || "—" },
            { label: "Trip", value: `TRI-${tripToken(booking)}-${ver}${dates ? ` · ${dates}` : ""}` },
            { label: "Issued", value: fmtDate(issued) || "—" },
            { label: isCharge ? "Relates to" : "Credits invoice", value: against || "—" },
            { label: "Agreement", value: agreementNo(booking) }
          ]}
        />

        <GoldBox>
          <b>Revision -{ver}:</b> {reason || (isCharge ? "additional charge on this trip" : "credit on this trip")}.
        </GoldBox>

        <table className="w-full border-collapse mt-1 mb-2">
          <thead>
            <tr>
              <th className={thCls}>Description</th>
              <th className={thCls}>Leg</th>
              <th className={thCls}>Tax</th>
              <th className={`${thCls} text-right`}>Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className={tdCls}>{isCharge ? note?.reasonCategory || "Additional charge" : againstLine || (against ? `Credit against ${against}` : "Credit on this trip")}</td>
              <td className={tdCls}>{legNo || "—"}</td>
              <td className={`${tdCls} text-[#7a838d]`}>as on the original invoice</td>
              <td className={`${tdCls} ${numCls}`}>{docMoney(sign * amount, currency)}</td>
            </tr>
            <tr>
              <td colSpan={3} className={totCls}>
                {isCharge ? "Total charged" : "Total credit"}
              </td>
              <td className={`${totCls} ${numCls}`}>{docMoney(sign * amount, currency)}</td>
            </tr>
          </tbody>
        </table>

        {!isCharge && (
          <>
            <Section>How the credit is used</Section>
            {!ledger ? (
              <p className="text-[#7a838d]">{state === "loading" ? "Loading the trip balance…" : "The trip balance could not be loaded."}</p>
            ) : (
              <table className="w-full border-collapse mt-1 mb-2">
                <tbody>
                  <tr>
                    <td className={tdCls}>{usedOnOpen > 0 ? `Applied first to the open amount of ${openNames.join(", ") || "the trip's invoices"}` : "No open invoice on this trip to apply it to"}</td>
                    <td className={`${tdCls} ${numCls}`}>{docMoney(-usedOnOpen, currency)}</td>
                  </tr>
                  <tr>
                    <td className={tdCls}>
                      Remaining credit · {refundPart > 0 ? `refunded by ${lastMethod === "card" ? "card refund" : "bank transfer to the account the client paid from"}${refundBy ? `, by ${fmtDate(refundBy)}` : ""}` : "nothing left to refund"}
                    </td>
                    <td className={`${tdCls} ${numCls}`}>{docMoney(-refundPart, currency)}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </>
        )}
        {ledger && (
          <div className="text-[10.5px] text-[#7a838d]">
            {closing} See balance statement BS-{tripToken(booking)}-{ver}.
          </div>
        )}
      </DocPage>
    </div>
  );
}
