"use client";

import React from "react";
import { docMoney, fmtDate } from "@/lib/documentData";
import { Box, DocPage, MetaGrid, Section, Stamp, TitleBlock, numCls, tdCls, thCls, totCls } from "./docKit";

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
  versions: { version: string; label: string; at: string | null; reason: string; clientPrice: number; deskPrice: number; markup: number; change: number | null; currency: string; breakdown: { item: string; desk: number; markup: number | null }[] }[];
}

/** Curator payout statement PO-{trip}-{version} (prototype documents.html · 7): desk price and mark-up, and how it changed. */
export default function PayoutStatementDoc({ s }: { s: PayoutStatement }) {
  const last = s.versions[s.versions.length - 1];
  const number = last ? `PO-${s.trip.replace(/^TRI-/, "")}${last.label}` : s.number;
  const cur = s.currency || "EUR";
  const rows = last?.breakdown?.length ? last.breakdown : last ? [{ item: "Trip", desk: last.deskPrice, markup: last.markup }] : [];
  const stamp =
    s.status === "paid" ? <Stamp tone="green">PAID</Stamp> : s.status === "authorised" ? <Stamp tone="blue">AUTHORISED BY THE MD</Stamp> : s.status === "blocked" ? <Stamp tone="red">ON HOLD</Stamp> : null;
  const pctOf = (m: number, d: number) => (d ? ` (${Math.round((m / d) * 1000) / 10} %)` : "");
  return (
    <div className="payout-statement-document bg-transparent print:max-w-none">
      <DocPage footerLeft={number} page={1} pages={1}>
        <TitleBlock title="Curator payout statement" id={number} extra={stamp ? <div className="mt-1">{stamp}</div> : undefined} meta={[]} />
        <MetaGrid
          items={[
            { label: "Curator", value: `${s.curator}${s.tier ? ` · ${s.tier}` : ""}` },
            { label: "Basis", value: "Curator agreement · mark-up on the signed version" },
            { label: "Trip", value: `${s.trip}${last ? last.label : ""}${s.client ? ` · ${s.client}` : ""}` },
            { label: "Last flight", value: s.lastFlight ? fmtDate(s.lastFlight) : "—" },
            { label: "Ready", value: s.readyAt ? `${fmtDate(s.readyAt)} · 7 days after the last flight, client paid in full` : s.reason || "—" },
            { label: "Authorised", value: s.authorisedAt ? `${s.authorisedBy || "MD"} · ${fmtDate(s.authorisedAt)}` : s.statusLabel || "Not yet" }
          ]}
        />

        <Section className="mt-0">Your mark-up</Section>
        <table className="w-full border-collapse mt-1 mb-2">
          <thead>
            <tr>
              <th className={thCls}>Item</th>
              <th className={`${thCls} text-right`}>Desk price</th>
              <th className={`${thCls} text-right`}>Your mark-up</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.item}>
                <td className={tdCls}>{r.item}</td>
                <td className={`${tdCls} ${numCls}`}>{docMoney(r.desk, cur)}</td>
                <td className={`${tdCls} ${numCls}`}>
                  {r.markup === null ? (
                    <span className="text-[#7a838d]">No mark-up · priced by the desk</span>
                  ) : (
                    <>
                      {docMoney(r.markup, cur)}
                      <span className="text-[#7a838d]">{pctOf(r.markup, r.desk)}</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
            <tr>
              <td className={totCls}>Payout</td>
              <td className={totCls} />
              <td className={`${totCls} ${numCls}`}>{docMoney(s.amount, cur)}</td>
            </tr>
          </tbody>
        </table>
        <div className="text-[10.5px] text-[#7a838d]">Desk price = client price of the item before your mark-up. Taxes are outside the mark-up.</div>

        <Section>How it changed</Section>
        <table className="w-full border-collapse mt-1 mb-2">
          <tbody>
            {s.versions.map((v) => (
              <tr key={v.label}>
                <td className={tdCls}>
                  {s.trip}
                  {v.label} · {v.change === null ? "booked" : v.reason || "revised"}
                </td>
                <td className={`${tdCls} ${numCls}`}>
                  {v.change === null ? docMoney(v.markup, cur) : `${v.change >= 0 ? "+ " : "− "}${docMoney(Math.abs(v.change), cur)}`}
                </td>
              </tr>
            ))}
            <tr>
              <td className={totCls}>Payout</td>
              <td className={`${totCls} ${numCls}`}>{docMoney(s.amount, cur)}</td>
            </tr>
          </tbody>
        </table>

        <Box>
          {s.status === "paid" ? (
            <>
              Paid by bank transfer on {s.paidAt ? fmtDate(s.paidAt) : "—"} to the account in your Curator profile
              {s.bankRef ? ` · bank reference ${s.bankRef}` : ""} · reference <b>{number}</b>.
            </>
          ) : (
            <>
              Paid by bank transfer to the account in your Curator profile · reference <b>{number}</b>
              {s.reason ? ` · ${s.reason}` : ""}.
            </>
          )}
        </Box>
      </DocPage>
    </div>
  );
}
