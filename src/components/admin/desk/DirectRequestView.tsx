"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, type DirectRequest, type StaffRow } from "@/lib/api";
import { useCrumb } from "@/components/layout/AppShell";
import { Ref, KV, MoreMenu, Thread } from "@/components/ui/proto";
import { extractFeToken, quotePathFromRef } from "@/lib/idGenerator";
import { DeskModal } from "./deskUi";
import { toast } from "@/components/ui/Toaster";

/**
 * Desk · one direct client request (prototype directPage): the request, the deposit, the owner on duty,
 * the account, and messages with the client (replies are emailed and stay in the thread).
 */
export default function DirectRequestView({ id }: { id: string }) {
  const router = useRouter();
  const [d, setD] = useState<DirectRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"" | "deposit" | "owner">("");

  const load = useCallback(async () => {
    try {
      const res = await api.curators.directGet(id);
      setD(res.data);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "The request could not be loaded.");
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  useCrumb(
    <>
      <Link href="/">Home</Link> / <Link href="/direct">Direct clients</Link> / {d ? d.client || d.ref : "…"}
    </>,
    [d?.client, d?.ref]
  );

  if (error && !d)
    return (
      <div className="card">
        {error}{" "}
        <span className="link" onClick={load}>
          Try again
        </span>
      </div>
    );
  if (!d) return <p className="mu">Loading…</p>;

  const day = (v?: string | null, time = false) => {
    if (!v) return "";
    const x = new Date(String(v).length === 10 ? `${v}T12:00:00` : v);
    if (Number.isNaN(x.getTime())) return String(v);
    const dd = x.toLocaleDateString("en-GB", { weekday: time ? undefined : "short", day: "numeric", month: "short" });
    return time ? `${dd} ${x.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : dd;
  };
  const sym = (c: string) => (c === "EUR" ? "€" : c === "GBP" ? "£" : c === "CHF" ? "CHF" : "$");
  const dates = d.returnDate ? `${day(d.flightDate)} – ${day(d.returnDate)}` : day(d.flightDate);
  const quoted = d.status === "completed" || Boolean(d.quoteGroupId);
  const quoteHref = d.quoteGroupId || d.tripId ? quotePathFromRef(String(d.quoteGroupId || d.tripId)) : "";

  const decline = async () => {
    if (!window.confirm(`Decline ${d.ref}? ${d.deposit.amount ? "Refund the deposit to the client separately." : ""}`)) return;
    try {
      await api.agentRequests.updateStatus(d.id, "declined");
      toast(`${d.ref} declined.`);
      load();
    } catch (err: any) {
      toast(err?.message || "The request could not be declined.", "error");
    }
  };

  return (
    <>
      <div className="ph">
        <div>
          <h1>
            <Ref value={d.ref} style={{ fontSize: 20 }} />
          </h1>
          <div className="s">{[d.client, d.route, dates, d.pax ? `${d.pax} pax` : "", d.source].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="acts">
          <MoreMenu
            items={[
              { label: d.deposit.amount ? "Change deposit" : "Record deposit", onClick: () => setDialog("deposit") },
              { label: d.owner ? "Change owner" : "Assign owner", onClick: () => setDialog("owner") },
              { label: d.deposit.amount ? "Decline and refund deposit" : "Decline request", onClick: decline, danger: true, hidden: d.status === "declined" || quoted }
            ]}
          />
          {quoted && d.clientViewPath ? (
            <>
              {quoteHref && (
                <Link className="btn" href={quoteHref}>
                  Open quote
                </Link>
              )}
              <a className="btn" href={d.clientViewPath} target="_blank" rel="noopener noreferrer">
                Open client view
              </a>
            </>
          ) : quoted && quoteHref ? (
            <Link className="btn" href={quoteHref}>
              Open quote
            </Link>
          ) : (
            <button type="button" className="btn p" disabled={d.status === "declined"} onClick={() => router.push(`/quotes/new?fromRequest=${encodeURIComponent(d.id)}`)}>
              Start quote
            </button>
          )}
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Request</h2>
          <KV k="Client">{[d.client, d.email, d.phone].filter(Boolean).join(" · ") || "—"}</KV>
          {d.company && d.company !== d.client ? <KV k="Company">{d.company}</KV> : null}
          <KV k="Route">{d.route}</KV>
          <KV k="Dates">{dates || "—"}</KV>
          <KV k="Passengers">{d.pax || "—"}</KV>
          <KV k="Category">{d.category}</KV>
          {d.note ? <KV k="Note">{d.note}</KV> : null}
          <KV k="Deposit">
            {d.deposit.amount ? (
              `${sym(d.deposit.currency)} ${d.deposit.amount.toLocaleString("en-GB")} paid${d.deposit.method ? ` by ${d.deposit.method}` : ""}${d.deposit.paidAt ? ` · ${day(d.deposit.paidAt, true)}` : ""}`
            ) : (
              <span className="link" onClick={() => setDialog("deposit")}>
                None recorded · record
              </span>
            )}
          </KV>
          <KV k="Owner">
            {d.owner ? (
              d.owner.name
            ) : (
              <span className="link" onClick={() => setDialog("owner")}>
                Duty rota · assign
              </span>
            )}
          </KV>
          <KV k="Account">
            {d.accountId || d.accountNumber ? (
              <Link className="link" href={`/accounts/${encodeURIComponent(d.accountNumber || d.accountId)}`}>
                {d.accountNumber || "Open account"}
              </Link>
            ) : (
              "Created when the quote is sent"
            )}
            {d.kyc ? ` · ${d.kyc}` : ""}
          </KV>
        </div>

        <div className="card">
          <h2>Messages with the client</h2>
          <Thread
            messages={d.messages.map((m) => ({
              id: m.id,
              mine: m.fromDesk,
              tag: d.ref,
              text: m.text,
              who: m.fromDesk ? m.who || "Desk" : `${m.who || d.client || "Client"}${d.source === "Website form" ? " · website" : ""}`,
              at: day(m.at, true)
            }))}
            placeholder="Reply by email (stays in this thread)"
            onSend={async (text) => {
              try {
                const res = await api.curators.directMessage(d.id, text);
                setD(res.data);
                toast(res.data.emailed ? `Emailed to ${d.email}.` : d.email ? "Saved on the thread. The email could not be sent (check email settings)." : "Saved on the thread. No client email on file.");
              } catch (err: any) {
                toast(err?.message || "The message could not be sent.", "error");
                throw err;
              }
            }}
          />
        </div>
      </div>

      {dialog === "deposit" && <DepositDialog d={d} onClose={() => setDialog("")} onSaved={(x) => { setD(x); setDialog(""); }} />}
      {dialog === "owner" && <OwnerDialog d={d} onClose={() => setDialog("")} onSaved={(x) => { setD(x); setDialog(""); }} />}
    </>
  );
}

function DepositDialog({ d, onClose, onSaved }: { d: DirectRequest; onClose: () => void; onSaved: (x: DirectRequest) => void }) {
  const [amount, setAmount] = useState(String(d.deposit.amount || 500));
  const [currency, setCurrency] = useState(d.deposit.currency || "USD");
  const [method, setMethod] = useState(d.deposit.method || "card");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n < 0) return toast("Enter the deposit amount.", "error");
    setBusy(true);
    try {
      const res = await api.curators.directUpdate(d.id, { deposit: { amount: n, currency, method } });
      toast(n ? "Deposit recorded. It is credited on the first invoice." : "Deposit cleared.");
      onSaved(res.data);
    } catch (err: any) {
      toast(err?.message || "The deposit could not be saved.", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <DeskModal title={`Deposit · ${d.ref}`} onClose={onClose} width="max-w-md">
      <div className="grid2" style={{ gridTemplateColumns: "1fr 110px", gap: 10 }}>
        <div>
          <label className="f">Amount</label>
          <input className="in" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label className="f">Currency</label>
          <select className="in" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {["USD", "EUR", "GBP", "CHF"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
      </div>
      <div style={{ marginTop: 10 }}>
        <label className="f">Paid by</label>
        <select className="in" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="card">Card</option>
          <option value="bank transfer">Bank transfer</option>
        </select>
      </div>
      <div className="mu" style={{ marginTop: 8 }}>
        Credited on the first invoice; refunded if no aircraft is found.
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn p" onClick={save} disabled={busy}>
          Save
        </button>
      </div>
    </DeskModal>
  );
}

function OwnerDialog({ d, onClose, onSaved }: { d: DirectRequest; onClose: () => void; onSaved: (x: DirectRequest) => void }) {
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [owner, setOwner] = useState(d.owner?.id || "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.curators
      .staff()
      .then((r) => setStaff((r.data || []).filter((s) => s.role !== "agent")))
      .catch(() => setStaff([]));
  }, []);
  const save = async () => {
    setBusy(true);
    try {
      const res = await api.curators.directUpdate(d.id, { ownerStaffId: owner || null });
      toast(owner ? "Owner set." : "Back to the duty rota.");
      onSaved(res.data);
    } catch (err: any) {
      toast(err?.message || "The owner could not be saved.", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <DeskModal title={`Owner · ${d.ref}`} onClose={onClose} width="max-w-md">
      <label className="f">Desk owner</label>
      <select className="in" value={owner} onChange={(e) => setOwner(e.target.value)}>
        <option value="">Duty rota (no single owner)</option>
        {staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} · {s.roleLabel}
            {s.away ? " · away" : ""}
          </option>
        ))}
      </select>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn p" onClick={save} disabled={busy}>
          Save
        </button>
      </div>
    </DeskModal>
  );
}
