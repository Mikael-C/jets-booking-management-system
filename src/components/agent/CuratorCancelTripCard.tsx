"use client";

import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { CANCEL_REASONS } from "@/lib/cancelReasons";
import { fieldCls } from "./curatorUi";

const money = (n: any, cur = "EUR") =>
  `${cur === "EUR" ? "€" : cur === "USD" ? "$" : cur === "GBP" ? "£" : `${cur} `} ${(Number(n) || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The Curator asks the desk to cancel a booked trip, with a reason. The card shows what the cancellation terms
 * mean today (fee, refund); the desk confirms it and may adjust the fee.
 */
export default function CuratorCancelTripCard({
  bookingId,
  tripRef,
  request,
  onClose,
  onDone
}: {
  bookingId: string;
  tripRef: string;
  request: { status: string; reason: string; note: string; at: string; answer?: string } | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [p, setP] = useState<any>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    api.registry
      .cancellation(bookingId)
      .then((res) => setP(res.data))
      .catch(() => setP(null));
  }, [bookingId]);

  const pending = request?.status === "requested";
  const cur = p?.currency || "EUR";

  const send = async () => {
    if (!reason) return setMsg({ tone: "err", text: "Choose the reason for the cancellation." });
    setBusy(true);
    setMsg(null);
    try {
      await api.registry.requestCancellation(bookingId, { reason, note: note.trim() || undefined });
      setMsg({ tone: "ok", text: "Sent to the desk. They confirm the cancellation and the fee; you are told here and by message." });
      onDone();
    } catch (e: any) {
      setMsg({ tone: "err", text: e?.message || "The request could not be sent." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 style={{ margin: 0 }}>Cancel {tripRef}</h2>
        <span className="link" onClick={onClose}>
          Close
        </span>
      </div>
      {pending ? (
        <p className="text-[14px] text-[#93A1B5]">
          Requested on {new Date(request!.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {request!.reason}
          {request!.note ? ` · ${request!.note}` : ""}. The desk is reviewing it.
        </p>
      ) : (
        <>
          {p && (
            <div className="text-[14px] text-[#93A1B5]" style={{ margin: "8px 0" }}>
              Under the cancellation terms{p.daysBefore !== null && p.daysBefore >= 0 ? ` (${p.daysBefore} days before departure)` : ""}, the fee is{" "}
              <b className="text-white">{p.termsPct} %</b> · {money(p.fee, cur)}.{" "}
              {p.refund > 0.005 ? `${money(p.refund, cur)} would be refunded to your client.` : p.stillOwed > 0.005 ? `${money(p.stillOwed, cur)} of the fee is still to be paid.` : ""} The desk
              confirms the final fee.
            </div>
          )}
          {request?.status === "declined" && (
            <p className="text-[14px] text-[#93A1B5]">Your last request was not taken{request.answer ? `: ${request.answer}` : "."}</p>
          )}
          <div style={{ display: "grid", gap: 10, marginTop: 6 }}>
            <select className={fieldCls} value={reason} onChange={(e) => setReason(e.target.value)} data-plain>
              <option value="">Choose the reason</option>
              {CANCEL_REASONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            <textarea className={`${fieldCls} resize-none`} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the desk (optional)" />
          </div>
          <div className="acts" style={{ justifyContent: "flex-end", marginTop: 10 }}>
            <button type="button" className="btn" onClick={onClose}>
              Back
            </button>
            <button type="button" className="btn p" disabled={busy || !reason} onClick={send}>
              {busy ? "Sending…" : "Ask the desk to cancel"}
            </button>
          </div>
        </>
      )}
      {msg && <div className={`text-[14px] mt-2 ${msg.tone === "ok" ? "text-[#6BD49E]" : "text-[#F08C8C]"}`}>{msg.text}</div>}
    </div>
  );
}
