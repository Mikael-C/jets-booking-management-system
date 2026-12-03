"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import { clientParty, docMoney, fmtDate, representative, round2, tripNo, tripToken, versionOf } from "@/lib/documentData";
import { Box, DocPage, Section, TitleBlock, mono, thCls, useDocSettings, useLedger } from "./docKit";

/**
 * Balance statement BS-{trip}-{version}: every invoice, credit note and payment on the trip in date order,
 * with a running balance and a check line (invoiced − credited − received = balance).
 */
export default function BalanceStatementDoc({ booking }: { booking: Booking }) {
  const settings = useDocSettings();
  const { users } = useAviation() as any;
  const { ledger, state } = useLedger(booking.id);
  const party = clientParty(booking);
  const rep = representative(booking, users || [], settings.company);
  const number = `BS-${tripToken(booking)}-${versionOf(booking)}`;
  const currency = ledger?.currency || booking.pricing?.currency || "EUR";

  type Row = { at: number; date: any; ref: string; text: string; debit: number; credit: number };
  const rows: Row[] = [];
  const t = (d: any) => new Date(d || 0).getTime() || 0;
  (ledger?.invoices || [])
    .filter((i: any) => !["combined", "void"].includes(i.status))
    .forEach((i: any) => rows.push({ at: t(i.issuedAt), date: i.issuedAt, ref: i.number, text: `Invoice · ${String(i.line || i.purpose || "charter").replace(/^Charter · /, "")}`, debit: round2(i.amount), credit: 0 }));
  (ledger?.creditNotes || []).forEach((n: any) =>
    n.direction === "charge"
      ? rows.push({ at: t(n.issuedAt), date: n.issuedAt, ref: n.number, text: `Charge · ${n.reasonCategory || "additional"}`, debit: round2(n.amount), credit: 0 })
      : rows.push({ at: t(n.issuedAt), date: n.issuedAt, ref: n.number, text: `Credit note${n.against ? ` against ${n.against}` : ""}`, debit: 0, credit: round2(n.amount) })
  );
  (ledger?.payments || [])
    .filter((p: any) => p.status === "received")
    .forEach((p: any) =>
      rows.push({
        at: t(p.receivedAt || p.createdAt),
        date: p.receivedAt || p.createdAt,
        ref: p.reference || p.invoiceNumber || "",
        text: `Payment received · ${p.method === "card" ? "card" : "bank transfer"}${p.invoiceNumber ? ` for ${p.invoiceNumber}` : ""}`,
        debit: 0,
        credit: round2(p.amount)
      })
    );
  rows.sort((a, b) => a.at - b.at);

  let running = 0;
  const lines = rows.map((r) => {
    running = round2(running + r.debit - r.credit);
    return { ...r, balance: running };
  });
  const invoiced = round2(rows.filter((r) => r.debit > 0).reduce((s, r) => s + r.debit, 0));
  const credited = round2(rows.filter((r) => r.credit > 0 && /^Credit/.test(r.text)).reduce((s, r) => s + r.credit, 0));
  const received = round2(rows.filter((r) => r.credit > 0 && /^Payment/.test(r.text)).reduce((s, r) => s + r.credit, 0));
  const balance = round2(invoiced - credited - received);
  const checks = Math.abs(balance - running) < 0.01;

  return (
    <div className="balance-statement-document bg-transparent select-none print:max-w-none">
      <DocPage footerLeft={`${number} · ${party.name}`} page={1} pages={1}>
        <TitleBlock
          title="Balance statement"
          id={number}
          meta={[
            { label: "Client", value: party.name || "—" },
            { label: "Account", value: party.account || booking.accountNumber || "—" },
            { label: "Trip", value: `TRI-${tripToken(booking)}-${versionOf(booking)}` },
            { label: "As of", value: fmtDate(new Date()) },
            { label: "Trip total now", value: docMoney(Number(booking.pricing?.totalFlightPrice) || 0, currency) },
            { label: "Curator", value: String((booking as any).agentName || "") || rep.name || "—" }
          ]}
        />

        {!ledger ? (
          <p className="text-[#6B7280]">{state === "loading" ? "Loading the trip account…" : "The trip account could not be loaded."}</p>
        ) : (
          <>
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b-2 border-[#111827]">
                  <th className={`${thCls} w-[95px]`}>Date</th>
                  <th className={`${thCls} w-[150px]`}>Reference</th>
                  <th className={thCls}>Description</th>
                  <th className={`${thCls} text-right w-[105px]`}>Charged</th>
                  <th className={`${thCls} text-right w-[105px]`}>Paid / credited</th>
                  <th className={`${thCls} text-right w-[110px]`}>Balance</th>
                </tr>
              </thead>
              <tbody>
                {lines.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-[8px] px-[6px] text-[#6B7280]">
                      Nothing has been invoiced on this trip yet.
                    </td>
                  </tr>
                )}
                {lines.map((r, i) => (
                  <tr key={i} className="border-b border-[#E5E7EB] align-top">
                    <td className="py-[6px] px-[6px] whitespace-nowrap">{fmtDate(r.date)}</td>
                    <td className={`py-[6px] px-[6px] ${mono} text-[11.5px]`}>{r.ref}</td>
                    <td className="py-[6px] px-[6px]">{r.text}</td>
                    <td className="py-[6px] px-[6px] text-right whitespace-nowrap">{r.debit ? docMoney(r.debit, currency) : ""}</td>
                    <td className="py-[6px] px-[6px] text-right whitespace-nowrap">{r.credit ? docMoney(r.credit, currency) : ""}</td>
                    <td className="py-[6px] px-[6px] text-right whitespace-nowrap font-semibold">{docMoney(r.balance, currency)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-b-2 border-[#111827]">
                  <td colSpan={5} className="py-[9px] px-[6px] font-bold">
                    {balance > 0.005 ? "Balance to pay" : balance < -0.005 ? "Balance owed to you" : "Balance"}
                  </td>
                  <td className="py-[9px] px-[6px] text-right font-bold text-[15px] whitespace-nowrap">{docMoney(Math.abs(balance), currency)}</td>
                </tr>
              </tbody>
            </table>

            <Box>
              {balance > 0.005
                ? `Please pay ${docMoney(balance, currency)}.`
                : balance < -0.005
                  ? `The credit of ${docMoney(-balance, currency)} is refunded to you by bank transfer. Nothing is due.`
                  : "Nothing is due."}
            </Box>
            <Section className="mt-4 mb-2">Check</Section>
            <div className={`text-[12.5px] ${checks ? "text-[#374151]" : "text-[#B91C1C]"}`}>
              Invoiced {docMoney(invoiced, currency)} − credited {docMoney(credited, currency)} − received {docMoney(received, currency)} = {docMoney(balance, currency)}
              {checks ? " · matches the running balance" : " · does not match the running balance, please contact us"}
            </div>
          </>
        )}
      </DocPage>
    </div>
  );
}
