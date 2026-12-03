"use client";
import React from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Ref as Oref } from "@/components/ui/proto";
import { LoadState, money, useLoad, type Tone } from "./curatorUi";
import PayoutStatementModal from "./PayoutStatementModal";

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
  const [statementFor, setStatementFor] = React.useState<string | null>(null);
  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;
  const cur = data.currency;
  const pill = (r: Data["rows"][number]) =>
    r.status === "paid" || r.status === "authorised" ? (
      <span className="pill ok">{r.status === "paid" ? `Paid${r.paidAt ? ` ${day(r.paidAt)}` : ""}` : "Authorised by MD"}</span>
    ) : r.status === "ready" ? (
      <span className="pill warn">With the MD</span>
    ) : r.status === "blocked" ? (
      <span className="pill bad">{r.statusLabel}</span>
    ) : (
      <span className="pill gr">{r.statusLabel || "Not due"}</span>
    );
  return (
    <div>
      <div className="ph">
        <h1>Earnings</h1>
      </div>
      <div className="grid3">
        <div className="stat">
          <span className="s">Earned this year</span>
          <b>{money(data.totals.earnedThisYear, cur, 2)}</b>
        </div>
        <div className="stat">
          <span className="s">Waiting for MD authorisation</span>
          <b>{money(data.totals.withTheMd, cur, 2)}</b>
        </div>
        <div className="stat">
          <span className="s">Paid out</span>
          <b>{money(data.totals.paidOut, cur, 2)}</b>
        </div>
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <table>
          <thead>
            <tr>
              <th>Payout</th>
              <th>Trip</th>
              <th>Condition</th>
              <th style={{ textAlign: "right" }}>Amount</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="s">
                  No payouts yet.
                </td>
              </tr>
            )}
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td className="m">{r.id}</td>
                <td>
                  <Link href={`/agent/trips/${r.token}`} style={{ color: "inherit", textDecoration: "none" }}>
                    <Oref value={r.trip} />
                  </Link>
                  {r.client ? <div className="mu">{r.client}</div> : null}
                </td>
                <td className="s">{r.reason || `Last flight ${day(r.lastFlight)}`}</td>
                <td style={{ textAlign: "right" }}>{money(r.amount, r.currency, 2)}</td>
                <td>{pill(r)}</td>
                <td>
                  <button type="button" className="btn sm ghost" onClick={() => setStatementFor(r.token)}>
                    Statement
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mu" style={{ marginTop: 8 }}>
          Paid by bank transfer after the MD authorises, under your signed Curator agreement. A payout is ready 7 days after the last flight once your client has paid in full.
        </div>
      </div>
      {statementFor && <PayoutStatementModal token={statementFor} onClose={() => setStatementFor(null)} />}
    </div>
  );
}
