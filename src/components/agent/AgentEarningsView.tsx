"use client";
import React from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import Oid from "@/components/ui/Oid";
import { Badge, Card, LoadState, PageTitle, cardCls, money, tdCls, thCls, useLoad, type Tone } from "./curatorUi";

type Data = {
  rows: { id: string; trip: string; token: string; client: string; amount: number; currency: string; lastFlight: string | null; status: string; statusLabel: string; reason: string; paidAt: string | null }[];
  totals: { earnedThisYear: number; withTheMd: number; paidOut: number; upcoming: number };
  currency: string;
};

const TONE: Record<string, Tone> = { paid: "green", authorised: "green", ready: "amber", blocked: "red", not_due: "slate", cancelled: "grey" };
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

/** Earnings (build pack §7 F13, §9): your mark-up per trip and where each payout stands. */
export default function AgentEarningsView() {
  const { data, error, loading, reload } = useLoad<Data>(() => api.curator.earnings(), []);
  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;
  const cur = data.currency;
  return (
    <div>
      <PageTitle title="Earnings" sub="Your mark-up on each booked trip. A payout is ready 7 days after the last flight once the client has paid in full; the MD authorises it." />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        {[
          ["Earned this year", data.totals.earnedThisYear],
          ["With the MD", data.totals.withTheMd],
          ["Paid out", data.totals.paidOut]
        ].map(([label, v]) => (
          <Card key={String(label)}>
            <div className="text-[12px] font-bold tracking-[0.08em] text-[#93A1B5] uppercase">{label}</div>
            <div className="text-[28px] font-bold text-white mt-1">{money(Number(v) || 0, cur, 2)}</div>
          </Card>
        ))}
      </div>
      <div className={`${cardCls} overflow-hidden`}>
        <table className="w-full">
          <thead className="border-b border-white/[0.07]">
            <tr>
              <th className={thCls}>Payout</th>
              <th className={thCls}>Trip</th>
              <th className={thCls}>Last flight</th>
              <th className={`${thCls} text-right`}>Your mark-up</th>
              <th className={thCls}>Status</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-[15px] text-[#93A1B5]">
                  No booked trips yet.
                </td>
              </tr>
            )}
            {data.rows.map((r) => (
              <tr key={r.id} className="border-b border-white/[0.05]">
                <td className={tdCls}>
                  <Oid id={r.id} />
                </td>
                <td className={tdCls}>
                  <Link href={`/agent/trips/${r.token}`} className="hover:underline">
                    <Oid id={r.trip} />
                  </Link>
                  {r.client && <div className="text-[13px] text-[#93A1B5]">{r.client}</div>}
                </td>
                <td className={tdCls}>{day(r.lastFlight)}</td>
                <td className={`${tdCls} text-right font-semibold`}>{money(r.amount, r.currency, 2)}</td>
                <td className={tdCls}>
                  <Badge tone={TONE[r.status] || "slate"}>{r.statusLabel}</Badge>
                  {r.reason && (r.status === "blocked" || r.status === "not_due") && <div className="text-[13px] text-[#93A1B5] mt-1">{r.reason}</div>}
                  {r.paidAt && <div className="text-[13px] text-[#93A1B5] mt-1">Paid {day(r.paidAt)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
