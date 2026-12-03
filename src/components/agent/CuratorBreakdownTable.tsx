"use client";

import React from "react";

export interface BreakdownRow {
  item: string;
  desk: number;
  markup: number | null;
}

const fmt = (n: number, currency = "EUR") =>
  `${currency === "EUR" ? "€" : currency === "USD" ? "$" : currency === "GBP" ? "£" : `${currency} `} ${(Number(n) || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * How the Curator's mark-up is built (client change 6): one row per item, desk price (client price before the
 * mark-up) and "your mark-up". Information only, no buttons. Taxes are outside the breakdown.
 */
export default function CuratorBreakdownTable({ rows, currency = "EUR", total }: { rows: BreakdownRow[]; currency?: string; total?: number }) {
  const sum = total ?? rows.reduce((a, r) => a + (Number(r.markup) || 0), 0);
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th style={{ textAlign: "right" }}>Desk price</th>
            <th style={{ textAlign: "right" }}>Your mark-up</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.item}>
              <td>{r.item}</td>
              <td style={{ textAlign: "right" }}>{fmt(r.desk, currency)}</td>
              <td style={{ textAlign: "right" }}>
                {r.markup === null || r.markup === undefined ? (
                  <span className="mu">No mark-up · priced by the desk</span>
                ) : (
                  <>
                    {fmt(r.markup, currency)}{" "}
                    <span className="mu">({r.desk > 0 ? Math.round((Number(r.markup) / r.desk) * 1000) / 10 : 0} %)</span>
                  </>
                )}
              </td>
            </tr>
          ))}
          <tr>
            <td>
              <b>Total</b>
            </td>
            <td />
            <td style={{ textAlign: "right" }}>
              <b>{fmt(sum, currency)}</b>
            </td>
          </tr>
        </tbody>
      </table>
      <div className="mu" style={{ marginTop: 6 }}>
        Desk price = client price before your mark-up. Taxes are outside the breakdown.
      </div>
    </>
  );
}
