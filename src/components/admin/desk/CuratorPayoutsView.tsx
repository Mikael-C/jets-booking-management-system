"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, type PayoutRow } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import { Ref, Seg } from "@/components/ui/proto";
import { DeskModal, eur, shortDate } from "./deskUi";


/**
 * Payments → Curator payouts (build pack §7 F13): basis (agreement and rate), condition, amount.
 * Ready 7 days after the last flight when the client paid in full. Only the MD sees "Authorise";
 * Finance then records the bank reference.
 */
export default function CuratorPayoutsView() {
  const { role } = useAviation();
  const [data, setData] = useState<{ rows: PayoutRow[]; totals: Record<string, number>; canAuthorise: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string>("");
  const [paying, setPaying] = useState<PayoutRow | null>(null);
  const [bankRef, setBankRef] = useState("");
  const [filter, setFilter] = useState<"open" | "all">("open");

  const load = useCallback(async () => {
    try {
      const res = await api.payouts.list();
      setData(res.data);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "Payouts could not be loaded.");
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const authorise = async (p: PayoutRow) => {
    if (!window.confirm(`Authorise ${eur(p.amount, p.currency)} to ${p.curatorName || p.curatorEmail} for ${p.trip}?`)) return;
    setBusy(p.token);
    try {
      await api.payouts.authorise(p.token);
      toast(`Payout ${p.id} authorised. The Curator is told.`);
      await load();
    } catch (err: any) {
      toast(err?.message || "The payout could not be authorised.", "error");
    } finally {
      setBusy("");
    }
  };

  const markPaid = async () => {
    if (!paying || !bankRef.trim()) return;
    setBusy(paying.token);
    try {
      await api.payouts.paid(paying.token, bankRef.trim());
      toast(`Payout ${paying.id} recorded as paid.`);
      setPaying(null);
      setBankRef("");
      await load();
    } catch (err: any) {
      toast(err?.message || "The payment could not be recorded.", "error");
    } finally {
      setBusy("");
    }
  };

  if (error && !data)
    return (
      <div className="card">
        {error}{" "}
        <span className="link" onClick={load}>
          Try again
        </span>
      </div>
    );
  if (!data) return <p className="mu">Loading payouts…</p>;

  const rows = data.rows.filter((r) => filter === "all" || (r.status !== "paid" && r.status !== "cancelled"));
  const canPay = role === "finance" || role === "super_admin";
  const t = data.totals;

  const pill = (p: (typeof rows)[number]) =>
    p.status === "ready" ? (
      <span className="pill warn">Ready · needs MD</span>
    ) : p.status === "authorised" ? (
      <span className="pill inf">Authorised · to pay</span>
    ) : p.status === "paid" ? (
      <span className="pill ok">Authorised · paid {p.paidAt ? shortDate(p.paidAt) : ""}</span>
    ) : p.status === "blocked" ? (
      <span className="pill bad">Blocked</span>
    ) : (
      <span className="pill gr">{p.statusLabel || "Not due"}</span>
    );

  return (
    <>
      <div className="note">
        The MD authorises every payout against the Curator&rsquo;s signed agreement. A payout becomes ready one week after the last flight, once the client has paid in full.{" "}
        {data.canAuthorise ? "You can authorise." : "Only the MD can authorise; you can prepare and check."}
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", margin: "0 0 10px" }}>
        <Seg
          value={filter}
          onChange={setFilter}
          options={[
            { key: "open", label: "Open" },
            { key: "all", label: "All" }
          ]}
        />
        <span className="mu">
          Ready {eur(Number(t.ready) || 0)} · authorised {eur(Number(t.authorised) || 0)} · blocked {eur(Number(t.blocked) || 0)} · paid {eur(Number(t.paid) || 0)}
        </span>
      </div>
      <div className="card" style={{ padding: "4px 8px" }}>
        <table>
          <thead>
            <tr>
              <th>Payout</th>
              <th>Curator</th>
              <th>Trip</th>
              <th>Basis (agreement)</th>
              <th>Condition</th>
              <th style={{ textAlign: "right" }}>Amount</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="s">
                  No payouts here.
                </td>
              </tr>
            )}
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="m">{p.id}</td>
                <td>{p.curatorName || p.curatorEmail}</td>
                <td>
                  <Link href={`/trips/${p.token}/accounting`} style={{ color: "inherit", textDecoration: "none" }}>
                    <Ref value={p.trip} />
                  </Link>
                </td>
                <td className="s">
                  {p.agreement}
                  {p.ratePct ? ` · mark-up ${p.ratePct} %` : ""}
                </td>
                <td className="s">
                  Last flight {p.lastFlight ? shortDate(p.lastFlight) : "—"} · {p.paidInFull ? "client paid in full" : "client has an open balance"}
                  {p.reason && p.status !== "blocked" ? ` · ${p.reason}` : ""}
                </td>
                <td style={{ textAlign: "right" }}>{eur(p.amount, p.currency)}</td>
                <td>
                  {pill(p)}
                  {p.authorisedAt && p.status !== "paid" ? <div className="mu">by {p.authorisedBy} · {shortDate(p.authorisedAt)}</div> : null}
                  {p.paidAt && p.bankRef ? <div className="mu">ref {p.bankRef}</div> : null}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {p.status === "ready" &&
                    (data.canAuthorise ? (
                      <button type="button" className="btn p sm" disabled={busy === p.token} onClick={() => authorise(p)}>
                        {busy === p.token ? "…" : "Authorise"}
                      </button>
                    ) : (
                      <span className="mu">MD only</span>
                    ))}
                  {p.status === "authorised" && canPay && (
                    <button type="button" className="btn sm" onClick={() => setPaying(p)}>
                      Record paid
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {paying && (
        <DeskModal title={`Record payout ${paying.id} as paid`} onClose={() => setPaying(null)}>
          <p className="s" style={{ marginTop: 0 }}>
            {eur(paying.amount, paying.currency)} to {paying.curatorName || paying.curatorEmail}, authorised by {paying.authorisedBy}.
          </p>
          <label className="f">Bank transfer reference</label>
          <input className="in" value={bankRef} onChange={(e) => setBankRef(e.target.value)} autoFocus />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setPaying(null)}>
              Cancel
            </button>
            <button type="button" className="btn p" disabled={!bankRef.trim() || busy === paying.token} onClick={markPaid}>
              Save
            </button>
          </div>
        </DeskModal>
      )}
    </>
  );
}
