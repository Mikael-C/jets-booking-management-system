"use client";

import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import { CANCEL_REASONS } from "@/lib/cancelReasons";

const money = (n: any, cur = "EUR") =>
  `${cur === "EUR" ? "€" : cur === "USD" ? "$" : cur === "GBP" ? "£" : `${cur} `} ${(Number(n) || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Preview {
  currency: string;
  departure: string | null;
  daysBefore: number | null;
  termsPct: number;
  termsStep: string;
  policy: { daysPriorMin: number; daysPriorMax: number | null; feePercentage: number; description: string }[];
  feePct: number;
  overridden: boolean;
  total: number;
  fee: number;
  credit: number;
  received: number;
  refund: number;
  stillOwed: number;
  request: { status: string; reason: string; note: string; by: string; at: string } | null;
  cancelled: any;
}

const notice = (s: Preview["policy"][number]) => {
  const unit = (d: number) => (d > 0 && d <= 3 ? `${d * 24} hours` : `${d} days`);
  const min = Number(s.daysPriorMin) || 0;
  const max = s.daysPriorMax === null || s.daysPriorMax === undefined ? null : Number(s.daysPriorMax);
  if (max === null) return `More than ${unit(min)}`;
  if (min <= 0) return `Less than ${unit(max)}, or no-show`;
  return `${unit(max)} to ${unit(min)}`;
};

/**
 * Cancelling a booked trip (desk): the cancellation terms give the fee; the desk can override it. Confirming
 * makes the credit notes for everything above the fee and marks the trip cancelled. A Curator's request shows here
 * with their reason; the desk confirms it or declines it.
 */
export default function TripCancellationPanel({
  bookingId,
  open,
  onClose,
  onDone
}: {
  bookingId: string;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [p, setP] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [feeText, setFeeText] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"" | "confirm" | "decline">("");

  const load = useCallback(
    async (fee?: number) => {
      try {
        const res = await api.registry.cancellation(bookingId, fee);
        setP(res.data);
        setError("");
        if (fee === undefined) {
          setFeeText(String(res.data?.termsPct ?? ""));
          if (res.data?.request?.status === "requested") {
            setReason(res.data.request.reason || "");
            setNote(res.data.request.note || "");
          }
        }
      } catch (e: any) {
        setError(e?.message || "The cancellation terms could not be loaded.");
      }
    },
    [bookingId]
  );

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  // The fee follows the override as it is typed
  useEffect(() => {
    if (!open || !p) return;
    const n = Number(feeText);
    if (feeText === "" || !Number.isFinite(n) || n < 0 || n > 100 || Math.abs(n - p.feePct) < 0.0001) return;
    const t = setTimeout(() => load(n), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feeText]);

  if (!open) return null;
  const cur = p?.currency || "EUR";
  const fee = Number(feeText);
  const feeOk = feeText !== "" && Number.isFinite(fee) && fee >= 0 && fee <= 100;
  const requested = p?.request?.status === "requested" ? p.request : null;

  const confirm = async () => {
    if (!reason) return toast("Choose the reason for the cancellation.", "error");
    if (!feeOk) return toast("The fee must be between 0 and 100 %.", "error");
    if (!window.confirm(`Cancel this trip with a ${fee} % fee (${money(p?.fee, cur)})? This makes the credit notes and cannot be undone.`)) return;
    setBusy("confirm");
    try {
      await api.registry.confirmCancellation(bookingId, { reason, note: note.trim() || undefined, feePct: fee });
      toast("Trip cancelled. The credit notes are on Money; send them from Documents when ready.");
      onDone();
      onClose();
    } catch (e: any) {
      toast(e?.message || "The trip could not be cancelled.", "error");
    } finally {
      setBusy("");
    }
  };

  const decline = async () => {
    const answer = window.prompt("Why does the trip stay booked? (sent to the Curator)", "");
    if (answer === null) return;
    setBusy("decline");
    try {
      await api.registry.declineCancellation(bookingId, answer.trim() || undefined);
      toast("Request answered: the trip stays booked. The Curator was told.");
      onDone();
      onClose();
    } catch (e: any) {
      toast(e?.message || "It could not be saved.", "error");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="card" style={{ borderColor: "#f1c4c4", marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <h2 style={{ margin: 0 }}>{requested ? "Cancellation requested" : "Cancel this trip"}</h2>
        <span className="link" onClick={onClose}>
          Close
        </span>
      </div>
      {requested && (
        <div className="note" style={{ marginTop: 8 }}>
          {requested.by} asked on {new Date(requested.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {requested.reason}
          {requested.note ? ` · ${requested.note}` : ""}
        </div>
      )}
      {error && <div className="mu" style={{ color: "var(--red)" }}>{error}</div>}
      {!p && !error && <div className="mu">Loading the cancellation terms…</div>}
      {p && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, marginTop: 10 }}>
          <div>
            <div className="f">Cancellation terms of this trip</div>
            {p.policy.length ? (
              p.policy.map((s, i) => (
                <div className="row" key={i}>
                  <span>{notice(s)} before departure</span>
                  <b>{s.feePercentage} %</b>
                </div>
              ))
            ) : (
              <div className="mu">No terms on file: set them in Settings. The fee is 100 % until overridden.</div>
            )}
            <div className="mu" style={{ marginTop: 6 }}>
              {p.daysBefore === null
                ? "No departure date on file."
                : p.daysBefore < 0
                ? "The first flight has already departed."
                : `First departure in ${p.daysBefore} day${p.daysBefore === 1 ? "" : "s"} · terms fee ${p.termsPct} %`}
            </div>
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            <label>
              <span className="f">Reason</span>
              <select className="in" value={reason} onChange={(e) => setReason(e.target.value)} data-plain>
                <option value="">Choose the reason</option>
                {CANCEL_REASONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="f">Fee (% of the trip total){Math.abs(fee - p.termsPct) > 0.0001 && feeOk ? ` · override (terms ${p.termsPct} %)` : ""}</span>
              <input className="in" inputMode="decimal" value={feeText} onChange={(e) => setFeeText(e.target.value.replace(/[^0-9.]/g, "").slice(0, 6))} />
            </label>
            <label>
              <span className="f">Note</span>
              <input className="in" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. client called 16:20" />
            </label>
          </div>
          <div>
            <div className="row">
              <span>Trip total (invoiced, net of credits)</span>
              <b>{money(p.total, cur)}</b>
            </div>
            <div className="row">
              <span>Cancellation fee {p.feePct} %</span>
              <b>{money(p.fee, cur)}</b>
            </div>
            <div className="row">
              <span>Credit to the client</span>
              <b>− {money(p.credit, cur)}</b>
            </div>
            <div className="row">
              <span>Received so far</span>
              <span>{money(p.received, cur)}</span>
            </div>
            {p.refund > 0.005 ? (
              <div className="row">
                <span>Refund owed to the client</span>
                <b style={{ color: "var(--red)" }}>{money(p.refund, cur)}</b>
              </div>
            ) : (
              <div className="row">
                <span>Fee still to be paid</span>
                <b>{money(p.stillOwed, cur)}</b>
              </div>
            )}
          </div>
        </div>
      )}
      {p && (
        <div className="acts" style={{ justifyContent: "flex-end", marginTop: 12 }}>
          {requested && (
            <button type="button" className="btn" disabled={busy !== ""} onClick={decline}>
              {busy === "decline" ? "Saving…" : "Keep the trip · decline request"}
            </button>
          )}
          <button type="button" className="btn p" style={{ background: "#9b1c1c", borderColor: "#9b1c1c" }} disabled={busy !== "" || !reason || !feeOk} onClick={confirm}>
            {busy === "confirm" ? "Cancelling…" : `Confirm cancellation · fee ${feeOk ? fee : "—"} %`}
          </button>
        </div>
      )}
    </div>
  );
}
