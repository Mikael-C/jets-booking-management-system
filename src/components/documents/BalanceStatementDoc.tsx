"use client";

import React from "react";
import { Booking } from "@/types/aviation";
import { useAviation } from "@/lib/aviationContext";
import Oid, { parseId } from "@/components/ui/Oid";
import { clientParty, docMoney, fmtDate, representative, round2, tripToken, versionOf } from "@/lib/documentData";
import { Box, DocPage, TitleBlock, useDocSettings, useLedger } from "./docKit";

/**
 * Balance statement BS-{trip}-{version} (FE5556): every invoice, credit note and payment on the trip in date order,
 * with a running balance and a check line (invoiced - credited - received = balance).
 */
export default function BalanceStatementDoc({ booking }: { booking: Booking }) {
  const settings = useDocSettings();
  const { users } = useAviation() as any;
  const { ledger, state } = useLedger(booking.id);
  const party = clientParty(booking);
  const rep = representative(booking, users || [], settings.company);
  const ver = versionOf(booking);
  const number = `BS-${tripToken(booking)}-${ver}`;
  const currency = ledger?.currency || booking.pricing?.currency || "EUR";

  type Row = { at: number; date: any; ref: string; text: string; debit: number; credit: number };
  const rows: Row[] = [];
  const t = (d: any) => new Date(d || 0).getTime() || 0;
  (ledger?.invoices || [])
    .filter((i: any) => !["combined", "void"].includes(i.status))
    .forEach((i: any) =>
      rows.push({
        at: t(i.issuedAt),
        date: i.issuedAt,
        ref: i.number,
        text: `Invoice · ${String(i.line || i.purpose || "charter").replace(/^Charter · /, "")}`,
        debit: round2(i.amount),
        credit: 0
      })
    );
  (ledger?.creditNotes || []).forEach((n: any) =>
    n.direction === "charge"
      ? rows.push({ at: t(n.issuedAt), date: n.issuedAt, ref: n.number, text: `Charge · ${n.reasonCategory || "additional"}`, debit: round2(n.amount), credit: 0 })
      : rows.push({
          at: t(n.issuedAt),
          date: n.issuedAt,
          ref: n.number,
          text: `Credit note${n.against ? ` against ${n.against}` : ""}`,
          debit: 0,
          credit: round2(n.amount)
        })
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
            { label: "Account", value: party.account || "—", mono: Boolean(party.account) },
            { label: "Trip", value: `TRI-${tripToken(booking)}-${ver}`, mono: true },
            { label: "As of", value: fmtDate(new Date()) },
            { label: "Trip total now", value: docMoney(Number(booking.pricing?.totalFlightPrice) || 0, currency) },
            { label: "Curator", value: String((booking as any).agentName || "") || rep.name || "—" }
          ]}
        />

        {!ledger ? (
          <p className="text-[#4A5566]">{state === "loading" ? "Loading the trip account…" : "The trip account could not be loaded."}</p>
        ) : (
          <>
            <table className="doc-d mt-2">
              <thead>
                <tr>
                  <th className="w-[95px]">Date</th>
                  <th className="w-[155px]">Document</th>
                  <th>Description</th>
                  <th className="n w-[105px]">Charged</th>
                  <th className="n w-[115px]">Paid or credited</th>
                  <th className="n w-[110px]">Balance</th>
                </tr>
              </thead>
              <tbody>
                {lines.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-[#4A5566] py-3">
                      Nothing has been invoiced on this trip yet.
                    </td>
                  </tr>
                )}
                {lines.map((r, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap">{fmtDate(r.date)}</td>
                    <td className="text-[12px] whitespace-nowrap">
                      {parseId(r.ref) ? <Oid id={r.ref} className="oid-print" /> : <span className="font-mono">{r.ref || "—"}</span>}
                    </td>
                    <td>{r.text}</td>
                    <td className="n">{r.debit ? docMoney(r.debit, currency) : ""}</td>
                    <td className="n">{r.credit ? docMoney(r.credit, currency) : ""}</td>
                    <td className="n font-semibold">{docMoney(r.balance, currency)}</td>
                  </tr>
                ))}
                <tr className="tot">
                  <td colSpan={5}>{balance > 0.005 ? "Balance due" : balance < -0.005 ? "Balance in your favour" : "Balance"}</td>
                  <td className="n">{docMoney(Math.abs(balance), currency)}</td>
                </tr>
              </tbody>
            </table>

            <Box className="mt-3">
              {balance > 0.005
                ? `Please pay ${docMoney(balance, currency)}.`
                : balance < -0.005
                  ? `The credit of ${docMoney(-balance, currency)} is refunded to you by bank transfer. Nothing is due.`
                  : "Nothing is due."}
            </Box>
            <div className={`text-[11.5px] mt-2 ${checks ? "text-[#4A5566]" : "text-[#9b2c25]"}`}>
              Invoiced {docMoney(invoiced, currency)} − credited {docMoney(credited, currency)} − received {docMoney(received, currency)} ={" "}
              {docMoney(balance, currency)}
              {checks ? " · matches the running balance." : " · does not match the running balance, please contact us."}
            </div>
          </>
        )}
      </DocPage>
    </div>
  );
}
