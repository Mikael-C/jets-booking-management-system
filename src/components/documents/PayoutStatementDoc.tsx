"use client";

import React from "react";
import Oid, { parseId } from "@/components/ui/Oid";
import { docMoney, fmtDate } from "@/lib/documentData";
import { Box, DocPage, MetaGrid, Section, Stamp, TitleBlock } from "./docKit";

export interface PayoutStatement {
  number: string;
  trip: string;
  client: string;
  curator: string;
  tier?: string;
  currency: string;
  amount: number;
  status: string;
  statusLabel: string;
  reason: string;
  paidAt: string | null;
  lastFlight?: string | null;
  readyAt?: string | null;
  authorisedAt?: string | null;
  authorisedBy?: string;
  bankRef?: string;
  versions: {
    version: string;
    label: string;
    at: string | null;
    reason: string;
    clientPrice: number;
    deskPrice: number;
    markup: number;
    change: number | null;
    currency: string;
    breakdown: { item: string; desk: number; markup: number | null }[];
  }[];
}

/** Curator payout statement PO-{trip}-{version} (FE5556): desk price and mark-up, and how it changed. */
export default function PayoutStatementDoc({ s }: { s: PayoutStatement }) {
  const last = s.versions[s.versions.length - 1];
  const number = last ? `PO-${s.trip.replace(/^TRI-/, "")}${last.label}` : s.number;
  const cur = s.currency || "EUR";
  const rows = last?.breakdown?.length ? last.breakdown : last ? [{ item: "Trip", desk: last.deskPrice, markup: last.markup }] : [];
  const stamp =
    s.status === "paid" ? (
      <Stamp tone="green">PAID</Stamp>
    ) : s.status === "authorised" ? (
      <Stamp tone="blue">AUTHORISED BY THE MD</Stamp>
    ) : s.status === "blocked" ? (
      <Stamp tone="red">ON HOLD</Stamp>
    ) : null;
  const pctOf = (m: number, d: number) => (d ? ` (${Math.round((m / d) * 1000) / 10} %)` : "");
  const tripId = `${s.trip}${last ? last.label : ""}`;

  return (
    <div className="payout-statement-document bg-transparent print:max-w-none">
      <DocPage footerLeft={number} page={1} pages={1}>
        <TitleBlock title="Curator payout statement" id={number} extra={stamp} meta={[]} />
        <MetaGrid
          items={[
            { label: "Curator", value: `${s.curator}${s.tier ? ` · ${s.tier}` : ""}` },
            { label: "Basis", value: "Curator agreement · mark-up on the signed version" },
            {
              label: "Trip",
              value: (
                <>
                  {parseId(tripId) ? <Oid id={tripId} className="oid-print" /> : tripId}
                  {s.client ? ` · ${s.client}` : ""}
                </>
              )
            },
            { label: "Last flight", value: s.lastFlight ? fmtDate(s.lastFlight) : "—" },
            { label: "Ready", value: s.readyAt ? `${fmtDate(s.readyAt)} · 7 days after the last flight, client paid in full` : s.reason || "—" },
            { label: "Authorised", value: s.authorisedAt ? `${s.authorisedBy || "MD"} · ${fmtDate(s.authorisedAt)}` : s.statusLabel || "Not yet" }
          ]}
        />

        <Section className="mt-0">Your mark-up</Section>
        <table className="doc-d">
          <thead>
            <tr>
              <th>Item</th>
              <th className="n">Desk price</th>
              <th className="n">Your mark-up</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.item}>
                <td>{r.item}</td>
                <td className="n">{docMoney(r.desk, cur)}</td>
                <td className="n">
                  {r.markup === null ? (
                    <span className="text-[#4A5566]">No mark-up · priced by the desk</span>
                  ) : (
                    <>
                      {docMoney(r.markup, cur)}
                      <span className="text-[#4A5566]">{pctOf(r.markup, r.desk)}</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
            <tr className="tot">
              <td>Payout</td>
              <td />
              <td className="n">{docMoney(s.amount, cur)}</td>
            </tr>
          </tbody>
        </table>
        <div className="text-[11.5px] text-[#4A5566]">
          Desk price = client price of the item before your mark-up. Taxes are outside the mark-up.
        </div>

        <Section>How it changed</Section>
        <table className="doc-d">
          <tbody>
            {s.versions.map((v) => {
              const vId = `${s.trip}${v.label}`;
              return (
                <tr key={v.label}>
                  <td>
                    {parseId(vId) ? <Oid id={vId} className="oid-print" /> : vId} · {v.change === null ? "booked" : v.reason || "revised"}
                  </td>
                  <td className="n">
                    {v.change === null ? docMoney(v.markup, cur) : `${v.change >= 0 ? "+ " : "− "}${docMoney(Math.abs(v.change), cur)}`}
                  </td>
                </tr>
              );
            })}
            <tr className="tot">
              <td>Payout</td>
              <td className="n">{docMoney(s.amount, cur)}</td>
            </tr>
          </tbody>
        </table>

        <Box className="mt-3">
          {s.status === "paid" ? (
            <>
              Paid by bank transfer on {s.paidAt ? fmtDate(s.paidAt) : "—"} to the account in your Curator profile
              {s.bankRef ? ` · bank reference ${s.bankRef}` : ""} · reference{" "}
              {parseId(number) ? <Oid id={number} className="oid-print font-semibold" /> : <b>{number}</b>}.
            </>
          ) : (
            <>
              Paid by bank transfer to the account in your Curator profile · reference{" "}
              {parseId(number) ? <Oid id={number} className="oid-print font-semibold" /> : <b>{number}</b>}
              {s.reason ? ` · ${s.reason}` : ""}.
            </>
          )}
        </Box>
      </DocPage>
    </div>
  );
}
