"use client";
import React from "react";
import { api } from "@/lib/api";
import CuratorBreakdownTable from "./CuratorBreakdownTable";
import { LoadState, money, useLoad } from "./curatorUi";

type Version = {
  version: string;
  label: string;
  at: string | null;
  reason: string;
  clientPrice: number;
  deskPrice: number;
  markup: number;
  change: number | null;
  currency: string;
  breakdown: any[];
};
type Statement = {
  number: string;
  trip: string;
  client: string;
  curator: string;
  currency: string;
  amount: number;
  status: string;
  statusLabel: string;
  reason: string;
  paidAt: string | null;
  versions: Version[];
};

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

/** Payout statement PO-{trip}: desk price and your mark-up per item, and how the mark-up changed by version. */
export default function PayoutStatementModal({ token, onClose }: { token: string; onClose: () => void }) {
  const { data, error, loading, reload } = useLoad<Statement>(() => api.curator.payoutStatement(token), [token]);
  const last = data?.versions[data.versions.length - 1];
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto p-4 print:static print:bg-white print:p-0" onClick={onClose}>
      <div className="card payout-statement" style={{ maxWidth: 820, width: "100%", marginTop: 24 }} onClick={(e) => e.stopPropagation()}>
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : (
          <>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <div className="s">Payout statement</div>
                <h2 style={{ margin: "2px 0 0" }} className="m">
                  {data.number}
                </h2>
                <div className="mu">
                  Trip {data.trip}
                  {data.client ? ` · ${data.client}` : ""} · {data.curator}
                </div>
              </div>
              <div className="row print:hidden" style={{ gap: 8 }}>
                <button type="button" className="btn sm" onClick={() => window.print()}>
                  Print
                </button>
                <button type="button" className="btn sm ghost" onClick={onClose}>
                  Close
                </button>
              </div>
            </div>

            <div className="grid3" style={{ marginTop: 14 }}>
              <div className="stat">
                <span className="s">Your payout</span>
                <b>{money(data.amount, data.currency, 2)}</b>
              </div>
              <div className="stat">
                <span className="s">Desk price</span>
                <b>{money(last?.deskPrice ?? 0, data.currency, 2)}</b>
              </div>
              <div className="stat">
                <span className="s">Status</span>
                <b style={{ fontSize: 15 }}>{data.status === "paid" ? `Paid ${day(data.paidAt)}` : data.statusLabel || "—"}</b>
                {data.reason ? <div className="mu">{data.reason}</div> : null}
              </div>
            </div>

            {last && last.breakdown.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3 style={{ margin: "0 0 6px" }}>Breakdown · booking {last.label}</h3>
                <CuratorBreakdownTable rows={last.breakdown} currency={data.currency} total={last.markup} />
              </div>
            )}

            <div style={{ marginTop: 16 }}>
              <h3 style={{ margin: "0 0 6px" }}>How it changed by version</h3>
              <table>
                <thead>
                  <tr>
                    <th>Version</th>
                    <th>Date</th>
                    <th>Reason</th>
                    <th style={{ textAlign: "right" }}>Desk price</th>
                    <th style={{ textAlign: "right" }}>Your mark-up</th>
                    <th style={{ textAlign: "right" }}>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {data.versions.map((v) => (
                    <tr key={v.label}>
                      <td className="m">{v.label}</td>
                      <td className="s">{day(v.at)}</td>
                      <td className="s">{v.reason || (v.change === null ? "Booked" : "—")}</td>
                      <td style={{ textAlign: "right" }}>{money(v.deskPrice, v.currency, 2)}</td>
                      <td style={{ textAlign: "right" }}>{money(v.markup, v.currency, 2)}</td>
                      <td style={{ textAlign: "right" }}>
                        {v.change === null ? "—" : `${v.change > 0 ? "+" : v.change < 0 ? "−" : ""}${money(Math.abs(v.change), v.currency, 2)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mu" style={{ marginTop: 8 }}>
                Your payout is the mark-up on the latest booked version. Paid by bank transfer after the MD authorises, 7 days after the last flight once your client has paid in full.
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
