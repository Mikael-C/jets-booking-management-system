"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Ref } from "@/components/ui/proto";
import { downloadCsv, money, shortDay } from "@/lib/financeDocs";

interface PayRow {
  id: string;
  kind: "payment" | "invoice";
  bookingId: string;
  paymentId?: string;
  status: "paid" | "proof_uploaded" | "awaiting" | "overdue";
  trip: string;
  tripToken: string;
  departure: string | null;
  client: string;
  clientEmail?: string;
  invoice: string;
  purpose: string;
  amount: number;
  currency: string;
  due: string | null;
  method: string;
  methodKey: "card" | "bank_transfer";
  proofName: string;
  proofUrl: string;
  paymentLink?: string;
  date: string | null;
}

interface Kpis {
  received: number;
  receivedCount: number;
  month: string;
  awaiting: number;
  awaitingTrips: number;
  overdue: number;
  soonUnpaidCount: number;
  soonUnpaidFirst: { trip: string; amount: number; currency: string } | null;
}

type Filter = "open" | "proof" | "paid" | "overdue" | "card" | "bank";

const thCls = "";
const labelCls = "f";
const inputCls = "in";

const statusPill = (r: PayRow) => {
  if (r.status === "paid") return { text: "Paid", cls: "ok" };
  if (r.status === "proof_uploaded") return { text: "Proof uploaded · confirm", cls: "warn" };
  if (r.status === "overdue") return { text: "Overdue", cls: "bad" };
  return { text: r.methodKey === "card" ? "Open · card" : "Open", cls: "warn" };
};

const flightLabel = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const days = Math.ceil((d.getTime() - Date.now()) / 86400000);
  const base = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  return days >= 0 && days <= 7 ? `${base} · in ${days} d` : base;
};

export default function PaymentsView() {
  const [rows, setRows] = useState<PayRow[]>([]);
  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [errorText, setErrorText] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("open");
  const [sort, setSort] = useState<"newest" | "oldest" | "due">("newest");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isRecordOpen, setIsRecordOpen] = useState(false);
  const [form, setForm] = useState({ rowId: "", amount: "", method: "bank_transfer" as "bank_transfer" | "card", reference: "", date: new Date().toISOString().slice(0, 10) });
  const [formError, setFormError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await api.registry.payments();
      setRows(Array.isArray(res?.data?.rows) ? res.data.rows : []);
      setKpis(res?.data?.kpis || null);
      setState("ready");
    } catch (err: any) {
      setErrorText(err?.message || "The server could not be reached.");
      setState("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(
    () => ({
      open: rows.filter((r) => r.status !== "paid").length,
      proof: rows.filter((r) => r.status === "proof_uploaded").length
    }),
    [rows]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = rows.filter((r) => {
      if (filter === "open" && r.status === "paid") return false;
      if (filter === "proof" && r.status !== "proof_uploaded") return false;
      if (filter === "paid" && r.status !== "paid") return false;
      if (filter === "overdue" && r.status !== "overdue") return false;
      if (filter === "card" && r.methodKey !== "card") return false;
      if (filter === "bank" && r.methodKey !== "bank_transfer") return false;
      if (!q) return true;
      return [r.trip, r.invoice, r.client, r.purpose].some((x) => String(x || "").toLowerCase().includes(q));
    });
    list = [...list].sort((a, b) => {
      if (sort === "due") return new Date(a.due || "2999-01-01").getTime() - new Date(b.due || "2999-01-01").getTime();
      const diff = new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime();
      return sort === "newest" ? diff : -diff;
    });
    // Things to do first: proof to confirm, then overdue, then awaiting, then paid
    const rank = { proof_uploaded: 0, overdue: 1, awaiting: 2, paid: 3 } as const;
    if (filter === "open") list.sort((a, b) => rank[a.status] - rank[b.status]);
    return list;
  }, [rows, query, filter, sort]);

  const confirm = async (r: PayRow) => {
    if (!r.paymentId) return;
    setBusy(r.id);
    try {
      await api.registry.confirmPayment(r.bookingId, r.paymentId);
      setNotice(`Payment on ${r.invoice} confirmed as received.`);
      await load();
    } catch (err: any) {
      setNotice(err?.message || "Could not confirm the payment.");
    } finally {
      setBusy(null);
    }
  };

  const remind = async (r: PayRow) => {
    setBusy(r.id);
    try {
      const res = await api.registry.remind(r.bookingId, r.invoice);
      setNotice(res.data.emailed ? `Reminder for ${r.invoice} emailed to ${res.data.to}.` : `Reminder for ${r.invoice} logged. No email was sent (no client email or mail not set up).`);
    } catch (err: any) {
      setNotice(err?.message || "Could not send the reminder.");
    } finally {
      setBusy(null);
    }
  };

  const openRows = rows.filter((r) => r.kind === "invoice");

  const openRecord = (row?: PayRow) => {
    const target = row || openRows[0];
    setForm({
      rowId: target?.id || "",
      amount: target ? String(target.amount) : "",
      method: "bank_transfer",
      reference: "",
      date: new Date().toISOString().slice(0, 10)
    });
    setFormError("");
    setIsRecordOpen(true);
  };

  const submitRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = openRows.find((r) => r.id === form.rowId);
    const amount = parseFloat(form.amount.replace(/[^0-9.]/g, ""));
    if (!target) return setFormError("Pick the invoice the payment is for.");
    if (!(amount > 0)) return setFormError("Type the amount received.");
    setBusy("record");
    try {
      await api.registry.recordPayment(target.bookingId, {
        invoiceNumber: target.invoice,
        amount,
        method: form.method,
        reference: form.reference,
        receivedAt: new Date(`${form.date}T12:00:00Z`).toISOString()
      });
      setIsRecordOpen(false);
      setNotice(`Payment of ${money(amount, target.currency)} recorded on ${target.invoice}.`);
      await load();
    } catch (err: any) {
      setFormError(err?.message || "Could not record the payment.");
    } finally {
      setBusy(null);
    }
  };

  const exportCsv = () =>
    downloadCsv(`payments-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Status", "Trip", "Flight", "Invoice", "Client", "Purpose", "Amount", "Currency", "Due", "Method", "Proof"],
      ...filtered.map((r) => [statusPill(r).text, r.trip, r.departure ? r.departure.slice(0, 10) : "", r.invoice, r.client, r.purpose, r.amount.toFixed(2), r.currency, r.due ? r.due.slice(0, 10) : "", r.method, r.proofName])
    ]);

  const pill = (key: Filter, label: string) => (
    <button
      key={key}
      type="button"
      onClick={() => setFilter(key)}
      className={`px-3 py-1 rounded-full border text-xs font-semibold transition-colors ${
        filter === key ? "bg-[#111827] text-white border-[#111827] shadow-sm" : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
      }`}
    >
      {label}
    </button>
  );

  const kpiCell = (title: string, value: string, sub: React.ReactNode, tone = "text-slate-500") => (
    <div className="px-5 py-4 border-slate-200 [&:not(:last-child)]:border-r">
      <div className="text-[12px] font-semibold uppercase tracking-wider text-gray-400">{title}</div>
      <div className="text-xl font-bold text-slate-900 mt-1 leading-tight">{value}</div>
      <div className={`text-[12px] mt-0.5 ${tone}`}>{sub}</div>
    </div>
  );

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12 }}>
        <select className="in" style={{ width: "auto" }} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="open">Open ({counts.open})</option>
          <option value="proof">Proof uploaded ({counts.proof})</option>
          <option value="overdue">Overdue</option>
          <option value="paid">Paid</option>
          <option value="card">Card</option>
          <option value="bank">Bank transfer</option>
        </select>
        <select className="in" style={{ width: "auto" }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="due">Due soonest</option>
        </select>
        <span className="mu">
          Received {kpis?.month ? `in ${kpis.month}` : "this month"} {money(kpis?.received || 0).replace(/\.00$/, "")} · awaiting {money(kpis?.awaiting || 0).replace(/\.00$/, "")} · overdue{" "}
          <span style={{ color: (kpis?.overdue || 0) > 0 ? "var(--red)" : undefined }}>{money(kpis?.overdue || 0).replace(/\.00$/, "")}</span>
        </span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <button type="button" className="btn" onClick={exportCsv}>
            Export
          </button>
          <button type="button" className="btn p" onClick={() => openRecord()} disabled={openRows.length === 0}>
            Record payment
          </button>
        </span>
      </div>

      {notice && (
        <div className="note" style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
          <span>{notice}</span>
          <span className="link" onClick={() => setNotice(null)}>
            Close
          </span>
        </div>
      )}

      {isRecordOpen && (
        <form onSubmit={submitRecord} className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <h2>Record payment</h2>
            <span className="link" onClick={() => setIsRecordOpen(false)}>
              Close
            </span>
          </div>
          <div className="grid2" style={{ gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: 10 }}>
            <div>
              <label className="f">Invoice</label>
              <select
                className="in"
                value={form.rowId}
                onChange={(e) => {
                  const r = openRows.find((x) => x.id === e.target.value);
                  setForm({ ...form, rowId: e.target.value, amount: r ? String(r.amount) : form.amount });
                }}
              >
                {openRows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.invoice} · {r.client} · {money(r.amount, r.currency)} open
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="f">Amount received</label>
              <input className="in" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
            <div>
              <label className="f">Method</label>
              <select className="in" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as typeof form.method })}>
                <option value="bank_transfer">Bank transfer</option>
                <option value="card">Card</option>
              </select>
            </div>
            <div>
              <label className="f">Received on</label>
              <input className="in" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
          </div>
          <div style={{ marginTop: 10 }}>
            <label className="f">Bank reference</label>
            <input className="in" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="Optional" />
          </div>
          {formError && (
            <p className="s" style={{ color: "var(--red)" }}>
              {formError}
            </p>
          )}
          <div style={{ textAlign: "right", marginTop: 12 }}>
            <button type="submit" className="btn p" disabled={busy === "record"}>
              {busy === "record" ? "Saving…" : "Save payment"}
            </button>
          </div>
        </form>
      )}

      <div className="card" style={{ padding: "4px 8px" }}>
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Trip</th>
              <th>Client</th>
              <th>Purpose</th>
              <th>Due</th>
              <th style={{ textAlign: "right" }}>Open</th>
              <th></th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {state === "loading" && (
              <tr>
                <td colSpan={8} className="s">
                  Loading payments…
                </td>
              </tr>
            )}
            {state === "error" && (
              <tr>
                <td colSpan={8} className="s">
                  {errorText}{" "}
                  <span
                    className="link"
                    onClick={() => {
                      setState("loading");
                      load();
                    }}
                  >
                    Try again
                  </span>
                </td>
              </tr>
            )}
            {state === "ready" && filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="s">
                  Nothing here.
                </td>
              </tr>
            )}
            {filtered.map((r) => {
              const st = statusPill(r);
              return (
                <tr key={r.id}>
                  <td>
                    <Ref value={r.invoice} />
                  </td>
                  <td>
                    <Link href={`/trips/${r.tripToken}/accounting`} style={{ color: "inherit", textDecoration: "none" }}>
                      <Ref value={r.trip} />
                    </Link>
                    {r.departure ? <div className="mu">{flightLabel(r.departure)}</div> : null}
                  </td>
                  <td>{r.client}</td>
                  <td className="s">
                    {r.purpose}
                    {r.method ? ` · ${r.method}` : ""}
                  </td>
                  <td>{shortDay(r.due)}</td>
                  <td style={{ textAlign: "right" }}>{money(r.amount, r.currency)}</td>
                  <td>
                    <span className={`pill ${st.cls}`}>{st.text}</span>
                    {r.proofName ? (
                      <div className="mu">
                        {r.proofUrl ? (
                          <a className="link" href={r.proofUrl} download={r.proofName || "proof"} target="_blank" rel="noopener noreferrer">
                            {r.proofName}
                          </a>
                        ) : (
                          r.proofName
                        )}
                      </div>
                    ) : null}
                  </td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    {r.status === "proof_uploaded" && (
                      <button type="button" className="btn p sm" disabled={busy === r.id} onClick={() => confirm(r)}>
                        {busy === r.id ? "Saving…" : "Confirm received"}
                      </button>
                    )}
                    {(r.status === "awaiting" || r.status === "overdue") && (
                      <span style={{ display: "inline-flex", gap: 6 }}>
                        <button type="button" className="btn sm" disabled={busy === r.id} onClick={() => remind(r)}>
                          {busy === r.id ? "Sending…" : "Remind"}
                        </button>
                        <button type="button" className="btn sm ghost" onClick={() => openRecord(r)}>
                          Record
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mu">Two or three days before a flight with money still open, the account manager and the linked Curator are notified. Card payments turn green automatically.</p>
    </>
  );
}
