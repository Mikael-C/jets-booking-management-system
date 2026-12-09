"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import Oid, { parseId } from "@/components/ui/Oid";
import { agreementNo, clientParty, docMoney, fmtDate, round2, tripToken, versionOf } from "@/lib/documentData";
import { DocPage, GoldBox, Ph, Section, TitleBlock, useLedger } from "./docKit";

/** The consolidated credit note's number: CNS-<trip>-<version> */
export const creditNoteSummaryNo = (b: Partial<Booking>) => `CNS-${tripToken(b)}-${versionOf(b)}`;

/**
 * Consolidated credit note (FE5556): every credit note of the trip on one page
 * with the total credited and what it leaves to pay or to refund.
 */
export default function CreditNoteSummaryDoc({ booking }: { booking: Booking }) {
  const { ledger, state } = useLedger(booking.id);
  const { currentUser } = useAviation() as any;
  const isCurator = currentUser?.role === "agent";
  const party = clientParty(booking);
  const currency = ledger?.currency || booking.pricing?.currency || "EUR";
  const ver = versionOf(booking);
  const number = creditNoteSummaryNo(booking);

  const all: any[] = (ledger?.creditNotes || []).filter((n: any) => n && n.direction !== "charge");
  const notes = (isCurator ? all.filter((n) => n.sharedWithCurator !== false) : all).sort(
    (a, b) => String(a.issuedAt || "").localeCompare(String(b.issuedAt || "")) || String(a.number).localeCompare(String(b.number))
  );
  const invoicesAll: any[] = ledger?.invoices || [];
  const invoices = invoicesAll.filter((i: any) => !["combined", "void"].includes(i.status));
  const lineOf = (inv: string) => {
    const i = invoicesAll.find((x: any) => x.number === inv);
    if (!i) return "";
    return i.kind === "charter" || /^charter/i.test(i.line || "")
      ? "Charter"
      : String(i.line || i.purpose || "")
          .replace(/^Additional service · /i, "")
          .split(" · ")[0];
  };
  const reasonOf = (n: any) => String(n.reasonText || n.reasonCategory || n.reason || "").trim() || "Credit";

  const totalCredit = round2(notes.reduce((s, n) => s + (Number(n.amount) || 0), 0));
  const charges: any[] = (ledger?.creditNotes || []).filter((n: any) => n && n.direction === "charge");
  const invoiced = round2(invoices.reduce((s, i) => s + (Number(i.amount) || 0), 0) + charges.reduce((s, n) => s + (Number(n.amount) || 0), 0));
  const creditedAll = round2(all.reduce((s, n) => s + (Number(n.amount) || 0), 0));
  const received = round2((ledger?.payments || []).filter((p: any) => p.status === "received").reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0));
  const balance = round2(invoiced - creditedAll - received);

  const legs = (booking.legs || []).filter((l: any) => l && !l.isCancelled);
  const dates = legs.length ? `${fmtDate(legs[0].flightDate)}${legs.length > 1 ? ` – ${fmtDate(legs[legs.length - 1].flightDate)}` : ""}` : "";
  const latest = notes.length ? notes[notes.length - 1].issuedAt : "";
  const cancelled = Boolean((booking as any).tripCancellation) || String(booking.status) === "cancelled";

  return (
    <div className="credit-note-summary-document bg-transparent select-none print:max-w-none">
      <DocPage footerLeft={`${number} · ${party.name}`} page={1} pages={1}>
        <TitleBlock
          title="Credit note · consolidated"
          id={number}
          meta={[
            {
              label: "Credit to",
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
                  {dates ? ` · ${dates}` : ""}
                </>
              )
            },
            { label: "Date", value: fmtDate(new Date().toISOString()) },
            { label: "Credit notes", value: notes.length ? `${notes.length} · last ${fmtDate(latest) || "—"}` : "—" },
            { label: "Agreement", value: agreementNo(booking), mono: true }
          ]}
        />

        <GoldBox>
          {cancelled ? <b>Trip cancelled. </b> : null}
          All credits on this trip in one document. Each credit note below is also issued on its own and stays valid as issued.
        </GoldBox>

        {!ledger ? (
          <p className="text-[#4A5566]">{state === "loading" ? "Loading the credit notes…" : "The credit notes could not be loaded."}</p>
        ) : notes.length === 0 ? (
          <p className="text-[#4A5566]">No credit note has been issued on this trip.</p>
        ) : (
          <table className="doc-d nv mt-2">
            <thead>
              <tr>
                <th>Credit note</th>
                <th>Issued</th>
                <th>Credits invoice</th>
                <th>Reason</th>
                <th className="n">Amount</th>
              </tr>
            </thead>
            <tbody>
              {notes.map((n) => (
                <tr key={n.number}>
                  <td className="whitespace-nowrap">{parseId(n.number) ? <Oid id={n.number} className="oid-print" /> : n.number}</td>
                  <td className="whitespace-nowrap">{fmtDate(n.issuedAt) || "—"}</td>
                  <td>
                    {n.against ? (parseId(n.against) ? <Oid id={n.against} className="oid-print" /> : n.against) : "—"}
                    {n.against && lineOf(n.against) ? <div className="text-[11px] text-[#4A5566]">{lineOf(n.against)}</div> : null}
                  </td>
                  <td>{reasonOf(n)}</td>
                  <td className="n">{docMoney(-(Number(n.amount) || 0), currency)}</td>
                </tr>
              ))}
              <tr className="tot">
                <td colSpan={4}>Total credited</td>
                <td className="n">{docMoney(-totalCredit, currency)}</td>
              </tr>
            </tbody>
          </table>
        )}

        {ledger && !isCurator && (
          <>
            <Section>Trip balance</Section>
            <table className="doc-d">
              <tbody>
                <tr>
                  <td>Invoiced</td>
                  <td className="n">{docMoney(invoiced, currency)}</td>
                </tr>
                <tr>
                  <td>Credited</td>
                  <td className="n">{docMoney(-creditedAll, currency)}</td>
                </tr>
                <tr>
                  <td>Received</td>
                  <td className="n">{docMoney(-received, currency)}</td>
                </tr>
                <tr className="tot">
                  <td>{balance < -0.005 ? "Refund due to you" : balance > 0.005 ? "Balance still to pay" : "Balance"}</td>
                  <td className="n">{docMoney(Math.abs(balance), currency)}</td>
                </tr>
              </tbody>
            </table>
          </>
        )}
        <div className="text-[11.5px] text-[#4A5566] mt-2">
          See balance statement <Oid id={`BS-${tripToken(booking)}-${ver}`} className="oid-print" /> for every invoice and payment.
        </div>
      </DocPage>
    </div>
  );
}
