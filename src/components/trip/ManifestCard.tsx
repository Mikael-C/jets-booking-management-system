"use client";
import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Ref } from "@/components/ui/proto";

type Manifest = {
  state: "waiting" | "ready" | "sent" | "changed";
  number: string;
  legs: { leg: number; from: string; to: string; date: string; issues: string[]; sev: string; hoursToGo: number | null }[];
  sends: { number: string; at: string; by: string; to: string[] }[];
  last: { number: string; at: string; by: string; to: string[] } | null;
  operatorEmails: string[];
};

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/**
 * Passenger manifest (client change 12): for the operator only. Waiting until every leg is complete, then Ready;
 * a desk user sends it from here. When the passengers change after sending: "Manifest changed · resend".
 */
export default function ManifestCard({ bookingId, canSend, onOpen }: { bookingId: string; canSend: boolean; onOpen: () => void }) {
  const [m, setM] = useState<Manifest | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState("");
  const [notice, setNotice] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.bookings.manifest(bookingId);
      setM(res.data);
      setTo((prev) => prev || (res.data?.operatorEmails || []).join(", "));
      setError("");
    } catch (err: any) {
      setError(err?.message || "The manifest status could not be loaded.");
    }
  }, [bookingId]);
  useEffect(() => {
    load();
  }, [load]);

  const send = async () => {
    if (!m) return;
    setBusy(true);
    setNotice(null);
    try {
      const list = to
        .split(/[,;\s]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      const res = await api.bookings.sendManifest(bookingId, list);
      setNotice({ tone: "ok", text: `${res.data.number} sent to ${res.data.to.join(", ")}.` });
      await load();
    } catch (err: any) {
      setNotice({ tone: "bad", text: err?.message || "The manifest could not be sent." });
    } finally {
      setBusy(false);
    }
  };

  const pill =
    !m ? null : m.state === "sent" ? (
      <span className="pill ok">Sent {when(m.last?.at)}</span>
    ) : m.state === "changed" ? (
      <span className="pill bad">Manifest changed · resend</span>
    ) : m.state === "ready" ? (
      <span className="pill inf">Ready to send</span>
    ) : (
      <span className="pill warn">Waiting for passengers</span>
    );
  const soon = m?.legs.find((l) => l.hoursToGo !== null && l.hoursToGo >= 0 && l.hoursToGo <= 48);

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h2 style={{ margin: 0 }}>Passenger manifest</h2>
        {pill}
      </div>
      {error && <div className="note" style={{ marginTop: 8 }}>{error}</div>}
      {m && (
        <>
          <div className="row" style={{ marginTop: 10 }}>
            <span className="m" style={{ cursor: "pointer" }} onClick={onOpen} title="Open the PDF">
              <Ref value={m.number} />
            </span>
            <span style={{ flex: 1, marginLeft: 12 }} className="mu">
              For the operator only · one table per leg with passenger details, pets and weapons
            </span>
          </div>

          {m.legs.map((l) => (
            <div className="row" key={l.leg} style={{ marginTop: 6 }}>
              <span style={{ minWidth: 190 }}>
                Leg {l.leg} · {l.from} → {l.to}
              </span>
              {l.sev === "flown" ? (
                <span className="pill gr">Flown</span>
              ) : l.issues.length ? (
                <span className={`pill ${l.sev === "bad" ? "bad" : "warn"}`}>{l.issues.join(" · ")}</span>
              ) : (
                <span className="pill ok">Complete</span>
              )}
            </div>
          ))}

          {m.state !== "sent" && soon && (
            <div className="note" style={{ marginTop: 10 }}>
              Leg {soon.leg} departs in {Math.max(1, Math.round(soon.hoursToGo || 0))} h and the manifest has not been sent{m.state === "changed" ? " since the passengers changed" : ""}.
            </div>
          )}

          {canSend && (m.state === "ready" || m.state === "changed") && (
            <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}>
              <input className="in" style={{ flex: 1, minWidth: 240 }} value={to} onChange={(e) => setTo(e.target.value)} placeholder="Operator email (operations)" />
              <button type="button" className="btn p" disabled={busy || !to.trim()} onClick={send}>
                {busy ? "Sending…" : m.state === "changed" ? `Resend as ${m.number}` : `Send ${m.number} to the operator`}
              </button>
            </div>
          )}
          {m.state === "waiting" && <div className="mu" style={{ marginTop: 8 }}>The manifest can be sent once every leg has all names and passport details.</div>}

          {notice && (
            <div className={`note ${notice.tone === "bad" ? "bad" : ""}`} style={{ marginTop: 10 }}>
              {notice.text}
            </div>
          )}

          {m.sends.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="s" style={{ marginBottom: 4 }}>
                Sent
              </div>
              {[...m.sends].reverse().map((s) => (
                <div className="row mu" key={s.number + s.at}>
                  <span className="m" style={{ minWidth: 150 }}>
                    {s.number}
                  </span>
                  <span style={{ flex: 1 }}>
                    {when(s.at)} · {s.by} → {(s.to || []).join(", ")}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
