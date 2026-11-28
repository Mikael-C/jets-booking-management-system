"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, type PayoutRow } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import Oid from "@/components/ui/Oid";
import { DeskModal, deskBtn, deskGhostBtn, deskField, deskLabel, deskTh, EmptyRow, eur, shortDate } from "./deskUi";

const PILL: Record<string, string> = {
  ready: "bg-amber-50 text-amber-800",
  authorised: "bg-sky-50 text-sky-800",
  paid: "bg-emerald-50 text-emerald-700",
  blocked: "bg-rose-50 text-rose-700",
  not_due: "bg-slate-100 text-slate-600",
  cancelled: "bg-slate-100 text-slate-500"
};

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
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-rose-700 flex items-center justify-between">
        <span>{error}</span>
        <button type="button" onClick={load} className="underline">
          Try again
        </button>
      </div>
    );
  if (!data) return <div className="bg-white border border-slate-200 rounded-xl p-6 text-[13px] text-slate-400">Loading payouts…</div>;

  const rows = data.rows.filter((r) => filter === "all" || (r.status !== "paid" && r.status !== "cancelled"));
  const canPay = role === "finance" || role === "super_admin";
  const t = data.totals;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          ["Ready · with the MD", t.ready],
          ["Authorised · to pay", t.authorised],
          ["Blocked · client open", t.blocked],
          ["Paid", t.paid]
        ].map(([label, value]) => (
          <div key={String(label)} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">{label}</div>
            <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">{eur(Number(value) || 0)}</div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2">
        {(["open", "all"] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-full text-[12px] font-semibold border ${filter === f ? "bg-[#0f172a] text-white border-[#0f172a]" : "bg-white text-slate-600 border-slate-200"}`}
          >
            {f === "open" ? "Open" : "All"}
          </button>
        ))}
        {!data.canAuthorise && <span className="text-[12px] text-slate-500 ml-2">Only the MD (Super admin) authorises payouts.</span>}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className={deskTh}>Payout</th>
                <th className={deskTh}>Curator</th>
                <th className={deskTh}>Basis</th>
                <th className={deskTh}>Condition</th>
                <th className={`${deskTh} text-right`}>Amount</th>
                <th className={deskTh}>Status</th>
                <th className={deskTh} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 && <EmptyRow cols={7} text="No payouts here." />}
              {rows.map((p) => (
                <tr key={p.id} className="align-top">
                  <td className="px-4 py-3">
                    <Oid id={p.id} />
                    <div className="text-[12px] text-slate-500">
                      <Link href={`/trips/${p.token}/accounting`} className="hover:underline">
                        {p.trip}
                      </Link>
                      {p.client ? ` · ${p.client}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-900">{p.curatorName || p.curatorEmail}</td>
                  <td className="px-4 py-3 text-slate-700">
                    <div className="font-mono text-[12px]">{p.agreement}</div>
                    <div className="text-[12px] text-slate-500">Curator mark-up{p.ratePct ? ` · ${p.ratePct} %` : ""}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>Last flight {p.lastFlight ? shortDate(p.lastFlight) : "—"}</div>
                    <div className={`text-[12px] ${p.paidInFull ? "text-emerald-700" : "text-rose-700"}`}>{p.paidInFull ? "Client paid in full" : "Client has an open balance"}</div>
                    {p.reason && p.status !== "blocked" && <div className="text-[12px] text-slate-500">{p.reason}</div>}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">{eur(p.amount, p.currency)}</td>
                  <td className="px-4 py-3">
                    <span className={`pill ${PILL[p.status] || "bg-slate-100 text-slate-600"}`}>{p.statusLabel}</span>
                    {p.authorisedAt && <div className="text-[12px] text-slate-500 mt-1">by {p.authorisedBy} · {shortDate(p.authorisedAt)}</div>}
                    {p.paidAt && <div className="text-[12px] text-slate-500">ref {p.bankRef}</div>}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {p.status === "ready" && data.canAuthorise && (
                      <button type="button" className={deskBtn} disabled={busy === p.token} onClick={() => authorise(p)}>
                        {busy === p.token ? "…" : "Authorise"}
                      </button>
                    )}
                    {p.status === "authorised" && canPay && (
                      <button type="button" className={deskGhostBtn} onClick={() => setPaying(p)}>
                        Record paid
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {paying && (
        <DeskModal title={`Record payout ${paying.id} as paid`} onClose={() => setPaying(null)}>
          <div className="space-y-3">
            <p className="text-[13px] text-slate-600 m-0">
              {eur(paying.amount, paying.currency)} to {paying.curatorName || paying.curatorEmail}, authorised by {paying.authorisedBy}.
            </p>
            <label className="block">
              <span className={deskLabel}>Bank transfer reference</span>
              <input className={deskField} value={bankRef} onChange={(e) => setBankRef(e.target.value)} autoFocus />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className={deskGhostBtn} onClick={() => setPaying(null)}>
                Cancel
              </button>
              <button type="button" className={deskBtn} disabled={!bankRef.trim() || busy === paying.token} onClick={markPaid}>
                Save
              </button>
            </div>
          </div>
        </DeskModal>
      )}
    </div>
  );
}
