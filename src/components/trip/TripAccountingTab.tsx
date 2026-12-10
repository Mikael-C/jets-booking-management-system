"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { MoneyNote, Booking } from "@/types/aviation";
import { api } from "@/lib/api";
import { useAviation } from "@/lib/aviationContext";
import DocId from "@/components/ui/DocId";
import { creditNoteDocBooking, invoiceDocBooking, money } from "@/lib/financeDocs";

interface LedgerInvoice {
  number: string;
  amount: number;
  paid: number;
  credited: number;
  open: number;
  status: string;
  purpose?: string;
  line?: string;
  paymentLink?: { url: string } | null;
  kind?: string;
  replacedBy?: string;
}

interface LedgerRow {
  id: string;
  at: string | null;
  version: string;
  document: string;
  docType: "invoice" | "credit_note" | "payment" | "version";
  line: string;
  amount: number;
  status: string;
  statusText: string;
  proofName?: string;
  proofUrl?: string;
  paymentId?: string;
  internalNote?: string;
}

interface Ledger {
  bookingId: string;
  currency: string;
  versionLabel: string;
  totals: { invoiced: number; credited: number; netDue: number; received: number; openBalance: number };
  transferSettlement?: {
    cardSurchargeMode: boolean;
    bankTransferPrice: number;
    charterPriceTotal: number;
    difference: number;
    signedAt: string | null;
    deadlineAt: string | null;
    windowExpired: boolean;
    hasDifferenceInvoice: boolean;
  };
  invoices: LedgerInvoice[];
  creditNotes: { number: string; amount: number; against: string; reasonCategory: string; internalNote: string; issuedAt: string; direction: string; sharedWithCurator?: boolean }[];
  rows: LedgerRow[];
  nextCreditNoteNumber: string;
  /** After a booking revision: one invoice for the new price (needed = not issued yet) */
  revisedInvoice?: { needed: boolean; amount: number; currency: string; replaces: { number: string }[]; issued?: string | null } | null;
}

interface Props {
  trip: Booking;
  openDocument: (booking: Booking, docType: "invoice" | "credit_note" | "credit_note_summary" | "quotation" | "flight_brief" | "balance_statement") => void;
  /** Called after the ledger changes so the trip page refreshes its own copy of the booking. */
  onChanged?: (ledger: Ledger) => void;
  /** Saves trip fields (the "To review" notes) */
  onSaveTrip?: (updates: Partial<Booking>) => void;
  userName?: string;
}

const REASONS = ["Cancellation", "Complimentary service", "Price correction", "Goodwill"] as const;
const OUTPUTS = [
  ["credit_only", "Credit note only"],
  ["invoice_remainder", "Invoice for remainder"],
  ["both", "Both"]
] as const;

const labelCls = "block text-[12px] font-semibold uppercase tracking-[0.08em] text-slate-500 mb-1.5";
const inputCls =
  "w-full bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400";
const thCls = "text-left text-[12px] font-semibold uppercase tracking-[0.08em] text-slate-500 py-3 pr-3 whitespace-nowrap";

const statusCls = (r: LedgerRow) => {
  if (["paid", "received", "credited"].includes(r.status)) return "bg-emerald-50 text-emerald-700";
  if (r.status === "overdue") return "bg-rose-50 text-rose-700";
  if (["unpaid", "part_paid", "proof_uploaded"].includes(r.status)) return "bg-amber-50 text-amber-800 border border-amber-200";
  return "bg-slate-100 text-slate-700";
};

const parseMoney = (v: string) => Math.max(0, parseFloat(String(v).replace(/[^0-9.]/g, "")) || 0);

export default function TripAccountingTab({ trip, openDocument, onChanged, onSaveTrip, userName = "" }: Props) {
  const { settings } = useAviation();
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const creditCount = (ledger?.creditNotes || []).filter((n) => n && n.direction !== "charge").length;
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "info" | "error"; url?: string } | null>(null);

  // New credit note form
  const [against, setAgainst] = useState("");
  // Empty until the desk picks the invoice and the amount (P2-9): no invoice, fee or credit is suggested
  const [reason, setReason] = useState<(typeof REASONS)[number]>("Price correction");
  const [feePct, setFeePct] = useState("");
  const [amountText, setAmountText] = useState("");
  const [amountTouched, setAmountTouched] = useState(false);
  const [internalNote, setInternalNote] = useState("");
  const [output, setOutput] = useState<(typeof OUTPUTS)[number][0]>("credit_only");

  // Record payment form
  const [isPayOpen, setIsPayOpen] = useState(false);
  const [isInvOpen, setIsInvOpen] = useState(false);
  const [invForm, setInvForm] = useState({ line: "", amount: "" });
  const [payForm, setPayForm] = useState({ invoice: "", amount: "", method: "bank_transfer" as "bank_transfer" | "card", reference: "" });

  const apply = (l: Ledger) => {
    setLedger(l);
    setState("ready");
    onChanged?.(l);
  };

  const load = useCallback(async () => {
    try {
      const res = await api.registry.ledger(trip.id);
      setLedger(res.data);
      setState("ready");
    } catch (err: any) {
      setErrorText(err?.message || "The server could not be reached.");
      setState("error");
    }
  }, [trip.id]);

  useEffect(() => {
    setState("loading");
    load();
  }, [load]);

  const creditable = useMemo(
    () => (ledger?.invoices || []).filter((i) => !["combined", "void"].includes(i.status) && i.amount - i.credited > 0.005),
    [ledger]
  );
  const openInvoices = useMemo(() => (ledger?.invoices || []).filter((i) => i.open > 0.005 && !["combined", "void"].includes(i.status)), [ledger]);

  useEffect(() => {
    // An invoice that can no longer be credited is unpicked; nothing is picked for the desk
    if (against && !creditable.some((i) => i.number === against)) setAgainst("");
  }, [creditable, against]);

  const target = creditable.find((i) => i.number === against);
  const creditableLeft = target ? Math.round((target.amount - target.credited) * 100) / 100 : 0;
  const fee = Math.min(100, Math.max(0, parseFloat(feePct) || 0));
  const suggested = reason === "Cancellation" ? Math.round(creditableLeft * (1 - fee / 100) * 100) / 100 : creditableLeft;

  // The amount is typed by the desk; the suggestion is offered as a link next to the field
  useEffect(() => {
    if (!amountTouched) setAmountText("");
  }, [against, amountTouched]);

  const creditAmount = parseMoney(amountText);
  const totals = ledger?.totals;
  // Same net effect for every output: with "remainder", the full credit is offset by the new invoice for what is left
  const netAfter = totals ? Math.round((totals.netDue - creditAmount) * 100) / 100 : 0;
  const refundOwed = totals ? Math.max(0, Math.round((totals.received - netAfter) * 100) / 100) : 0;

  const docBookingForInvoice = (number: string) => {
    const inv = ledger?.invoices.find((i) => i.number === number);
    return inv ? invoiceDocBooking(trip, { number: inv.number, amount: inv.amount }) : trip;
  };

  const run = async (key: string, fn: () => Promise<{ data: Ledger }>, success: string, after?: (l: Ledger) => void) => {
    setBusy(key);
    setNotice(null);
    try {
      const res = await fn();
      apply(res.data);
      setNotice({ text: success, tone: "info" });
      after?.(res.data);
    } catch (err: any) {
      setNotice({ text: err?.message || "That did not work. Try again.", tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const createCreditNote = () => {
    if (!target) return setNotice({ text: creditable.length ? "Choose the invoice to credit." : "There is no invoice left to credit on this trip.", tone: "error" });
    if (!(creditAmount > 0)) return setNotice({ text: "Type a credit amount.", tone: "error" });
    if (creditAmount > creditableLeft + 0.005)
      return setNotice({ text: `The credit can't be more than ${money(creditableLeft, ledger?.currency)} left on ${target.number}.`, tone: "error" });
    const number = ledger?.nextCreditNoteNumber || "";
    run(
      "credit",
      () =>
        api.registry.createCreditNote(trip.id, {
          against: target.number,
          reasonCategory: reason,
          cancellationFeePct: reason === "Cancellation" ? fee : 0,
          amount: creditAmount,
          internalNote,
          output
        }),
      `Credit note ${number} created against ${target.number}. It is on the Curator's trip page with a message.${
        output !== "credit_only" ? " The invoice for the remainder is on the Curator's trip page." : ""
      }`,
      () => {
        setAmountTouched(false);
        setInternalNote("");
      }
    );
  };

  // Pay link: the desk chooses bank transfer or card (card adds the card fee from Settings) (P2-8)
  const [payChoice, setPayChoice] = useState<string | null>(null);
  const payLink = async (number: string, method: "bank" | "card" = "bank") => {
    setPayChoice(null);
    setBusy(`link-${number}`);
    try {
      const res = await api.registry.paymentLink(trip.id, number, window.location.origin, method);
      let copied = false;
      try {
        await navigator.clipboard.writeText(res.data.url);
        copied = true;
      } catch {
        copied = false;
      }
      setNotice({
        text: `${copied ? "Payment link copied" : "Payment link ready"} for ${number} · ${
          res.data.method === "card" && res.data.cardAmount
            ? res.data.cardSurchargeMode && res.data.cardFeePct
              ? `card ${money(res.data.cardAmount, res.data.currency)} (incl. ${res.data.cardFeePct} % card fee)`
              : `card ${money(res.data.cardAmount, res.data.currency)} (Charter price · no card surcharge)`
            : `bank transfer ${money(res.data.amount, res.data.currency)}`
        }`,
        tone: "info",
        url: res.data.url
      });
      await load();
    } catch (err: any) {
      setNotice({ text: err?.message || "The payment link could not be created.", tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const createInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseMoney(invForm.amount);
    if (!invForm.line.trim()) return setNotice({ text: "Say what the invoice is for.", tone: "error" });
    if (!(amount > 0)) return setNotice({ text: "Type the invoice amount.", tone: "error" });
    run(
      "invoice",
      () => api.registry.createInvoice(trip.id, { amount, line: invForm.line.trim(), purpose: invForm.line.trim() }) as Promise<{ data: Ledger }>,
      `Invoice for ${money(amount, ledger?.currency)} issued.`,
      () => {
        setIsInvOpen(false);
        setInvForm({ line: "", amount: "" });
      }
    );
  };

  const recordPayment = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseMoney(payForm.amount);
    if (!payForm.invoice) return setNotice({ text: "Pick the invoice the payment is for.", tone: "error" });
    if (!(amount > 0)) return setNotice({ text: "Type the amount received.", tone: "error" });
    run(
      "pay",
      () => api.registry.recordPayment(trip.id, { invoiceNumber: payForm.invoice, amount, method: payForm.method, reference: payForm.reference }),
      `Payment of ${money(amount, ledger?.currency)} recorded on ${payForm.invoice}.`,
      () => setIsPayOpen(false)
    );
  };

  if (state === "loading") {
    return <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-400">Loading the trip&apos;s accounts…</div>;
  }
  if (state === "error" || !ledger || !totals) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-rose-700">
        {errorText || "The accounts could not be loaded."}{" "}
        <button type="button" onClick={() => { setState("loading"); load(); }} className="underline">
          Try again
        </button>
      </div>
    );
  }

  const cur = ledger.currency;
  const kpi = (label: string, value: number, tone = "text-slate-900") => (
    <div className="bg-white border border-slate-200 rounded-xl px-6 py-5">
      <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-slate-500">{label}</div>
      <div className={`font-mono text-[24px] font-semibold mt-2 ${tone}`}>{money(value, cur)}</div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <div className="grid3">
          <div className="stat">
            <span className="s">Total</span>
            <b>{money(totals.netDue, cur)}</b>
          </div>
          <div className="stat">
            <span className="s">Paid</span>
            <b>{money(totals.received, cur)}</b>
          </div>
          <div className="stat">
            <span className="s">{totals.openBalance < -0.005 ? "Refund owed" : "Open"}</span>
            <b style={{ color: totals.openBalance > 0.005 || totals.openBalance < -0.005 ? "var(--red)" : "var(--green)" }}>{money(Math.abs(totals.openBalance), cur)}</b>
          </div>
        </div>
        {(totals.credited > 0.005 || Math.abs(totals.invoiced - totals.netDue) > 0.005) && (
          <div className="mu" style={{ marginTop: 6 }} title="Every invoice ever issued on this trip, less every credit note. A reissued invoice is counted once as issued and once as credited.">
            Total = invoiced {money(totals.invoiced, cur)} − credited {money(totals.credited, cur)} = {money(totals.netDue, cur)}
            {totals.received > 0.005 ? ` · paid ${money(totals.received, cur)} · ${totals.openBalance < -0.005 ? "refund owed" : "open"} ${money(Math.abs(totals.openBalance), cur)}` : ""}
          </div>
        )}
        {ledger.transferSettlement && !ledger.transferSettlement.cardSurchargeMode && ledger.transferSettlement.difference > 0.005 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
            <span>
              Bank transfer price {money(ledger.transferSettlement.bankTransferPrice, cur)} (full funds within 48 h of signature) · Charter price{" "}
              {money(ledger.transferSettlement.charterPriceTotal, cur)} (difference {money(ledger.transferSettlement.difference, cur)}, company only).
              {ledger.transferSettlement.hasDifferenceInvoice
                ? " Supplementary invoice for the difference issued."
                : ledger.transferSettlement.windowExpired
                  ? " 48 h window elapsed."
                  : ""}
            </span>
            {!ledger.transferSettlement.hasDifferenceInvoice && totals.openBalance > 0.005 && (
              <button
                type="button"
                className="btn sm"
                disabled={busy === "late-transfer"}
                onClick={() =>
                  run(
                    "late-transfer",
                    () => api.registry.lateTransferInvoice(trip.id),
                    `Supplementary invoice for ${money(ledger.transferSettlement!.difference, cur)} issued (late transfer after 48 h).`
                  )
                }
              >
                {busy === "late-transfer"
                  ? "Issuing…"
                  : `Late transfer · invoice +${money(ledger.transferSettlement.difference, cur)}`}
              </button>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-sm ${
            notice.tone === "error" ? "bg-rose-50 border border-rose-200 text-rose-800" : "bg-[#EEF4FD] border border-[#C9DBF5] text-slate-800"
          }`}
        >
          <span>
            {notice.text}
            {notice.url && (
              <>
                {" · "}
                <a href={notice.url} target="_blank" rel="noopener noreferrer" className="text-[#1F5FAE] underline break-all">
                  {notice.url}
                </a>
              </>
            )}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs opacity-70 hover:opacity-100">
            Close
          </button>
        </div>
      )}

      {(() => {
        // Service price or cost changes after billing: confirm here whether an invoice or credit note follows
        const notes: MoneyNote[] = ((trip as any).moneyNotes || []).filter((n: MoneyNote) => n && n.status === "open");
        if (!notes.length) return null;
        const close = (n: MoneyNote, status: "done" | "dismissed", ref = "") =>
          onSaveTrip?.({
            moneyNotes: ((trip as any).moneyNotes || []).map((x: MoneyNote) =>
              x.id === n.id ? { ...x, status, doneRef: ref || undefined, doneBy: userName, doneAt: new Date().toISOString() } : x
            )
          } as Partial<Booking>);
        const againstFor = (n: MoneyNote) => {
          const live = (ledger?.invoices || []).filter((i) => !["combined", "void"].includes(i.status));
          return (
            live.find((i) => i.number === n.against && i.amount - i.credited >= n.amount - 0.005) ||
            live.find((i) => /charter/i.test(String(i.line || i.purpose || "")) && i.amount - i.credited >= n.amount - 0.005) ||
            live.find((i) => i.amount - i.credited >= n.amount - 0.005)
          );
        };
        return (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-3">
            <div>
              <h2 style={{ margin: 0 }}>To review · {notes.length}</h2>
              <p className="text-[13px] text-slate-600 m-0">Prices changed after billing. Confirm the invoice or credit note, or dismiss if nothing is owed.</p>
            </div>
            {notes.map((n) => {
              const inv = n.kind === "credit_note" ? againstFor(n) : null;
              return (
                <div key={n.id} className="flex flex-wrap items-center justify-between gap-3 bg-white border border-amber-100 rounded-lg px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-[15px] text-slate-900 font-medium">{n.label}</div>
                    <div className="text-[13px] text-slate-600">
                      {n.kind === "cost" ? "Supplier cost" : "Client price"} {money(n.from, cur)} → {money(n.to, cur)} · {n.by || "desk"} ·{" "}
                      {new Date(n.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                      {n.kind === "cost" ? " · margin only, the client price did not change" : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {n.kind === "invoice" && (
                      <button
                        type="button"
                        className="btn p"
                        disabled={busy === `mn-${n.id}`}
                        onClick={() =>
                          run(
                            `mn-${n.id}`,
                            () => api.registry.createInvoice(trip.id, { amount: n.amount, purpose: "Price change", line: `${n.label} · price change`, kind: "additional" }),
                            `Invoice for ${money(n.amount, cur)} created. The Curator was told.`,
                            (l) => close(n, "done", [...l.invoices].reverse()[0]?.number || "")
                          )
                        }
                      >
                        Create invoice {money(n.amount, cur)}
                      </button>
                    )}
                    {n.kind === "credit_note" && (
                      <button
                        type="button"
                        className="btn p"
                        disabled={busy === `mn-${n.id}` || !inv}
                        title={inv ? `Against ${inv.number}` : "No invoice with enough left to credit"}
                        onClick={() =>
                          inv &&
                          run(
                            `mn-${n.id}`,
                            () =>
                              api.registry.createCreditNote(trip.id, {
                                against: inv.number,
                                reasonCategory: "Price correction",
                                amount: n.amount,
                                internalNote: `${n.label} · price ${money(n.from, cur)} → ${money(n.to, cur)}`,
                                output: "credit_only"
                              }),
                            `Credit note for ${money(n.amount, cur)} created against ${inv.number}. Send it from Documents when ready.`,
                            (l) => close(n, "done", l.creditNotes[0]?.number || "")
                          )
                        }
                      >
                        Create credit note {money(n.amount, cur)}
                      </button>
                    )}
                    <button type="button" className="btn" onClick={() => close(n, "dismissed")}>
                      {n.kind === "cost" ? "Noted" : "Dismiss"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })()}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-6 items-start">
        {/* Trip ledger */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <h2 style={{ margin: 0 }}>Invoices and credit notes</h2>
            <div className="acts">
              <button type="button" className="btn" onClick={() => openDocument(trip, "balance_statement")} title="Every invoice, credit note and payment with a running balance">
                Balance statement
              </button>
              {creditCount > 0 && (
                <button type="button" className="btn" onClick={() => openDocument(trip, "credit_note_summary")} title="Every credit note of this trip in one document, to download or send to the Curator">
                  All credit notes · one PDF
                </button>
              )}
              <button type="button" className="btn" onClick={() => setIsInvOpen((v) => !v)}>
                New invoice
              </button>
              <button
                type="button"
                onClick={() => {
                  setPayForm({ invoice: openInvoices[0]?.number || "", amount: openInvoices[0] ? String(openInvoices[0].open) : "", method: "bank_transfer", reference: "" });
                  setIsPayOpen((v) => !v);
                }}
                disabled={openInvoices.length === 0}
                className="btn p"
              >
                Record payment
              </button>
              {ledger.revisedInvoice?.needed && (
                <button
                  type="button"
                  disabled={busy === "revised"}
                  title={`One invoice for the revised price; replaces ${(ledger.revisedInvoice.replaces || []).map((r) => r.number).join(", ")} (closed by a credit note)`}
                  onClick={() =>
                    run("revised", () => api.registry.revisedInvoice(trip.id), "Revised invoice issued.", (l) => {
                      const fresh = [...l.invoices].reverse().find((i) => i.kind === "revised_total");
                      if (fresh) openDocument(invoiceDocBooking(trip, { number: fresh.number, amount: fresh.amount }), "invoice");
                    })
                  }
                  className="btn p"
                >
                  {busy === "revised" ? "Issuing…" : `Issue revised invoice · ${money(ledger.revisedInvoice.amount, ledger.currency)}`}
                </button>
              )}
              <button
                type="button"
                disabled={openInvoices.length < 2 || busy === "combine"}
                title={openInvoices.length < 2 ? "Needs at least two open invoices" : "One invoice for everything still open"}
                onClick={() =>
                  run("combine", () => api.registry.combine(trip.id), "Open invoices combined into one.", (l) => {
                    const combined = [...l.invoices].reverse().find((i) => i.status !== "combined" && i.line?.startsWith("Combined"));
                    if (combined) openDocument(invoiceDocBooking(trip, { number: combined.number, amount: combined.amount }), "invoice");
                  })
                }
                className="btn sm ghost"
              >
                {busy === "combine" ? "Combining…" : "Combine into one invoice"}
              </button>
            </div>
          </div>

          {isInvOpen && (
            <form onSubmit={createInvoice} className="card" style={{ background: "#fafbfc", marginBottom: 12 }}>
              <div className="grid3">
                <div style={{ gridColumn: "span 2" }}>
                  <label className="f">What it is for</label>
                  <input className="in" value={invForm.line} onChange={(e) => setInvForm({ ...invForm, line: e.target.value })} placeholder="e.g. Additional catering, leg 2" />
                </div>
                <div>
                  <label className="f">Amount ({ledger.currency})</label>
                  <input className="in" inputMode="decimal" value={invForm.amount} onChange={(e) => setInvForm({ ...invForm, amount: e.target.value })} placeholder="0.00" />
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
                <button type="button" className="btn" onClick={() => setIsInvOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn p" disabled={busy === "invoice"}>
                  {busy === "invoice" ? "Issuing…" : "Issue invoice"}
                </button>
              </div>
              <div className="mu" style={{ marginTop: 6 }}>Numbered after the last invoice on this trip; due 2 days before the first flight.</div>
            </form>
          )}

          {isPayOpen && (
            <form onSubmit={recordPayment} className="mb-4 bg-slate-50 border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div className="sm:col-span-2">
                <label className={labelCls}>Invoice</label>
                <select
                  value={payForm.invoice}
                  onChange={(e) => {
                    const inv = openInvoices.find((i) => i.number === e.target.value);
                    setPayForm({ ...payForm, invoice: e.target.value, amount: inv ? String(inv.open) : payForm.amount });
                  }}
                  className={inputCls}
                >
                  {openInvoices.map((i) => (
                    <option key={i.number} value={i.number}>
                      {i.number} · {money(i.open, cur)} open
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Amount</label>
                <input inputMode="decimal" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Method</label>
                <select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value as typeof payForm.method })} className={inputCls}>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className={labelCls}>Reference</label>
                <input value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} placeholder="Optional" className={inputCls} />
              </div>
              <button type="submit" disabled={busy === "pay"} className="bg-[#0B1320] hover:bg-slate-800 text-white px-4 py-2.5 rounded-lg text-[15px] font-semibold disabled:opacity-50">
                {busy === "pay" ? "Saving…" : "Save payment"}
              </button>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-[15px]">
              <thead className="border-b border-slate-200">
                <tr>
                  <th className={thCls}>Version</th>
                  <th className={thCls}>Document</th>
                  <th className={thCls}>Line</th>
                  <th className={`${thCls} text-right`}>Amount</th>
                  <th className={thCls}>Status</th>
                  <th className={thCls}></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-sm text-slate-400">
                      No invoices yet. The charter invoice is created when the quote is booked.
                    </td>
                  </tr>
                )}
                {ledger.rows.filter((r) => r.docType !== "version").map((r) => {
                  const inv = r.docType === "invoice" ? ledger.invoices.find((i) => i.number === r.document) : undefined;
                  return (
                    <tr key={r.id} className="align-top" title={r.docType === "credit_note" && r.internalNote ? `Internal: ${r.internalNote}` : undefined}>
                      <td className="py-3.5 pr-3 font-mono text-[14px] text-slate-700 whitespace-nowrap">{r.version}</td>
                      <td className="py-3.5 pr-3 font-mono text-[14px] text-slate-700 whitespace-nowrap">{r.document}</td>
                      <td className="py-3.5 pr-3 text-slate-800 min-w-[160px]">{r.line}</td>
                      <td className="py-3.5 pr-3 font-mono text-[14px] text-slate-900 text-right whitespace-nowrap">{money(r.amount, cur)}</td>
                      <td className="py-3.5 pr-3">
                        <span className={`text-[14px] px-2 py-0.5 rounded whitespace-nowrap ${statusCls(r)}`}>{r.statusText}</span>
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="flex flex-col items-end gap-1 text-[13px]">
                          {r.docType === "invoice" && (
                            <button type="button" onClick={() => openDocument(docBookingForInvoice(r.document), "invoice")} className="text-[#1F5FAE] hover:underline">
                              PDF
                            </button>
                          )}
                          {r.docType === "invoice" && inv && inv.open > 0.005 && !["combined", "void"].includes(inv.status) && (
                            payChoice === inv.number ? (
                              <span className="inline-flex items-center gap-2 text-[13px]">
                                <button type="button" onClick={() => payLink(inv.number, "bank")} className="text-[#1F5FAE] hover:underline">
                                  Bank transfer
                                </button>
                                <button type="button" onClick={() => payLink(inv.number, "card")} className="text-[#1F5FAE] hover:underline">
                                  {(settings as any)?.pricing?.cardSurchargeMode
                                    ? `Card +${Number((settings as any)?.pricing?.cardFeePercent ?? 3.5)} %`
                                    : "Card (Charter price)"}
                                </button>
                                <button type="button" onClick={() => setPayChoice(null)} className="text-slate-400 hover:underline">
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button type="button" disabled={busy === `link-${inv.number}`} onClick={() => setPayChoice(inv.number)} className="text-[#1F5FAE] hover:underline disabled:opacity-50">
                                {busy === `link-${inv.number}` ? "Creating…" : inv.paymentLink?.url ? "New pay link" : "Pay link"}
                              </button>
                            )
                          )}
                          {r.docType === "invoice" && inv && inv.credited > 0.005 && inv.open > 0.005 && !["combined", "void"].includes(inv.status) && (
                            <button
                              type="button"
                              title="Credits what is still open on this invoice and issues one new invoice for it"
                              disabled={busy === `reissue-${inv.number}`}
                              onClick={() =>
                                run(
                                  `reissue-${inv.number}`,
                                  () => api.registry.reissueInvoice(trip.id, inv.number),
                                  `New invoice for the balance of ${inv.number} (${money(inv.open, cur)}). The Curator was told.`
                                )
                              }
                              className="text-[#1F5FAE] hover:underline disabled:opacity-50"
                            >
                              {busy === `reissue-${inv.number}` ? "Reissuing…" : "Invoice for balance"}
                            </button>
                          )}
                          {r.docType === "credit_note" && (
                            <button
                              type="button"
                              onClick={() => {
                                const n = ledger.creditNotes.find((x) => x.number === r.document);
                                if (n) openDocument(creditNoteDocBooking(trip, { number: n.number, amount: n.amount, against: n.against, reasonCategory: n.reasonCategory, issuedAt: n.issuedAt }), "credit_note");
                              }}
                              className="text-[#1F5FAE] hover:underline"
                            >
                              PDF
                            </button>
                          )}
                          {r.docType === "payment" && r.proofUrl && (
                            <a href={r.proofUrl} download={r.proofName || "proof"} target="_blank" rel="noopener noreferrer" className="text-[#1F5FAE] hover:underline">
                              Proof
                            </a>
                          )}
                          {r.docType === "payment" && r.status === "proof_uploaded" && r.paymentId && (
                            <button
                              type="button"
                              disabled={busy === `confirm-${r.paymentId}`}
                              onClick={() => run(`confirm-${r.paymentId}`, () => api.registry.confirmPayment(trip.id, r.paymentId as string), "Payment confirmed as received.")}
                              className="font-semibold text-[#1F5FAE] hover:underline disabled:opacity-50"
                            >
                              Confirm received
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(() => {
            // What is still to pay, invoice by invoice: it always adds up to the Open figure above
            const live = ledger.invoices.filter((i) => !["combined", "void"].includes(i.status) && i.open > 0.005);
            if (!live.length) return null;
            // Older trips may carry charge notes (money owed without an invoice); they count in the balance too
            const charges = Math.round(ledger.creditNotes.filter((n) => n && n.direction === "charge").reduce((a, n) => a + (Number(n.amount) || 0), 0) * 100) / 100;
            const sum = Math.round((live.reduce((a, i) => a + i.open, 0) + charges) * 100) / 100;
            const matches = Math.abs(sum - Math.max(0, totals.openBalance)) <= 0.01;
            return (
              <div className={`mt-3 rounded-lg px-4 py-2.5 text-[13px] ${matches ? "bg-slate-50 text-slate-600" : "bg-rose-50 text-rose-800"}`}>
                Still to pay:{" "}
                {live.map((i, idx) => (
                  <span key={i.number}>
                    {idx > 0 ? " + " : ""}
                    <span className="font-mono">{i.number}</span> {money(i.open, cur)}
                  </span>
                ))}
                {charges > 0.005 ? <span> + charges {money(charges, cur)}</span> : null}{" "}
                = <b className="font-mono">{money(sum, cur)}</b>
                {matches ? "" : ` · does not match the open balance of ${money(totals.openBalance, cur)}; check payments recorded without an invoice`}
              </div>
            );
          })()}
        </div>

        {/* New credit note */}
        <div id="new-credit-note-card" className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 scroll-mt-6">
          <h3 className="text-[19px] font-bold text-slate-900 m-0">
            New credit note · <span className="font-semibold">{ledger.nextCreditNoteNumber}</span>
          </h3>

          {creditable.length === 0 ? (
            <p className="text-sm text-slate-500 m-0">There is no invoice left to credit on this trip.</p>
          ) : (
            <>
              <div>
                <label className={labelCls}>Against</label>
                <select
                  value={against}
                  onChange={(e) => {
                    setAgainst(e.target.value);
                    setAmountTouched(false);
                  }}
                  className={inputCls}
                >
                  <option value="">Choose the invoice to credit</option>
                  {creditable.map((i) => (
                    <option key={i.number} value={i.number}>
                      {i.number} · {money(i.amount, cur)} · {i.status.replace("_", " ")}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelCls}>Reason (internal, not printed)</label>
                <div className="flex flex-wrap gap-2">
                  {REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setReason(r);
                        setAmountTouched(false);
                      }}
                      className={`px-4 py-2 rounded-lg text-[15px] transition-colors ${
                        reason === r ? "bg-[#0B1320] text-white" : "bg-white border border-slate-200 text-slate-800 hover:bg-slate-50"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Cancellation fee</label>
                  <div className="relative">
                    <input
                      inputMode="decimal"
                      disabled={reason !== "Cancellation"}
                      value={reason === "Cancellation" ? feePct : "0"}
                      onChange={(e) => {
                        setFeePct(e.target.value.replace(/[^0-9.]/g, ""));
                        setAmountTouched(false);
                      }}
                      className={`${inputCls} pr-8 disabled:bg-slate-50 disabled:text-slate-400`}
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500">%</span>
                  </div>
                </div>
                <div>
                  <label className={labelCls}>
                    Credit amount
                    {target && suggested > 0 && !(creditAmount > 0) && (
                      <button
                        type="button"
                        className="ml-2 underline text-slate-600 font-normal normal-case"
                        onClick={() => {
                          setAmountText(suggested.toFixed(2));
                          setAmountTouched(true);
                        }}
                      >
                        use {money(suggested, cur)}
                      </button>
                    )}
                  </label>
                  <input
                    inputMode="decimal"
                    placeholder={target ? `up to ${money(creditableLeft, cur)}` : "choose the invoice first"}
                    disabled={!target}
                    value={amountText}
                    onChange={(e) => {
                      setAmountText(e.target.value);
                      setAmountTouched(true);
                    }}
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>Internal note</label>
                <input
                  value={internalNote}
                  onChange={(e) => setInternalNote(e.target.value)}
                  placeholder={reason === "Cancellation" ? "e.g. Client cancelled 16 Nov, 4 days before flight." : "Why this credit is given"}
                  className={inputCls}
                />
              </div>

              <div className="bg-slate-50 rounded-lg px-4 py-3 space-y-1.5 text-[14px]">
                <div className="flex justify-between">
                  <span className="text-slate-500">Invoiced</span>
                  <span className="font-mono text-slate-900">{money(totals.invoiced, cur)}</span>
                </div>
                {totals.credited > 0.005 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Already credited</span>
                    <span className="font-mono text-slate-900">{money(-totals.credited, cur)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">This credit note</span>
                  <span className="font-mono text-slate-900">{money(-creditAmount, cur)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-1.5">
                  <span className="text-slate-500">Trip total after this credit</span>
                  <span className="font-mono text-slate-900">{money(netAfter, cur)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Received</span>
                  <span className="font-mono text-slate-900">{money(totals.received, cur)}</span>
                </div>
                <div className="flex justify-between font-semibold">
                  <span className="text-slate-700">Refund owed to client</span>
                  <span className={`font-mono ${refundOwed > 0 ? "text-rose-700" : "text-slate-900"}`}>{money(refundOwed, cur)}</span>
                </div>
              </div>

              <div>
                <label className={labelCls}>Output</label>
                <div className="flex flex-wrap gap-2">
                  {OUTPUTS.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setOutput(key)}
                      className={`px-4 py-2 rounded-lg text-[15px] transition-colors ${
                        output === key ? "bg-[#0B1320] text-white" : "bg-white border border-slate-200 text-slate-800 hover:bg-slate-50"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {output !== "credit_only" && target && creditableLeft - creditAmount > 0.005 && (
                  <p className="text-[13px] text-slate-500 mt-2 mb-0">
                    {target.number} is credited in full and a new invoice of {money(creditableLeft - creditAmount, cur)} is issued for the remainder.
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={createCreditNote}
                disabled={busy === "credit" || !target || !(creditAmount > 0)}
                className="w-full bg-[#0B1320] hover:bg-slate-800 text-white px-4 py-3 rounded-lg text-[15px] font-semibold disabled:opacity-50"
              >
                {busy === "credit" ? "Creating…" : `Create credit note ${ledger.nextCreditNoteNumber}`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
