"use client";

import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

/**
 * Client quote link (build pack §6 F3, F6): a direct client sees the options and chooses one, without login.
 * Choosing books nothing: the desk rechecks the aircraft, then the charter agreement follows by email.
 */
type Opt = { letter: string; aircraft: string; category: string; year: number | null; seats: number | null; lavatory: boolean; image: string; sameAircraft: boolean; legs: { legNo: number; aircraft: string }[]; clientTotal: number; currency: string; recommended: boolean; closed: boolean };
type Q = { ref: string; client: string; legs: { n: number; route: string; date: string; departs: string; pax: number }[]; expires: string | null; isExpired: boolean; options: Opt[]; chosenOption: string | null; superseded: boolean; hasCurator: boolean };

const money = (n: number, cur: string) => `${cur === "EUR" ? "€" : cur === "USD" ? "$" : cur === "GBP" ? "£" : `${cur} `} ${(Number(n) || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: string) => {
  const x = new Date(`${String(d).slice(0, 10)}T12:00:00Z`);
  return isNaN(x.getTime()) ? d : x.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
};

export default function ClientQuotePage({ params }: { params: { token: string } }) {
  const [q, setQ] = useState<Q | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api.publicQuote.get(params.token);
      setQ(r.data);
      setError("");
    } catch (e: any) {
      setError(e?.message || "This quote could not be opened.");
    }
  }, [params.token]);
  useEffect(() => {
    load();
  }, [load]);

  const choose = async (letter: string) => {
    if (!window.confirm(`Choose option ${letter}? We recheck the aircraft and send you the charter agreement to sign.`)) return;
    setBusy(letter);
    try {
      await api.publicQuote.choose(params.token, letter);
      setDone(`Thank you. Option ${letter} is with us: we are rechecking the aircraft and will email the charter agreement for your signature.`);
      load();
    } catch (e: any) {
      setError(e?.message || "Your choice could not be sent.");
    } finally {
      setBusy("");
    }
  };

  const page = (inner: React.ReactNode) => (
    <main className="ds" style={{ background: "#f4f1ea", minHeight: "100vh", padding: "24px 12px" }}>
      <div style={{ maxWidth: 620, margin: "0 auto" }}>{inner}</div>
    </main>
  );
  if (error && !q) return page(<div className="card" style={{ textAlign: "center" }}>{error}</div>);
  if (!q) return page(<p className="mu" aria-busy="true">Loading…</p>);
  const chosen = q.chosenOption;
  const canChoose = !q.hasCurator && !q.superseded && !q.isExpired && !chosen;
  const validText = q.expires ? new Date(q.expires).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const title = q.legs.length ? q.legs.map((l) => l.route).join(" · ") : q.ref;
  const dates = q.legs.length ? [day(q.legs[0].date), q.legs.length > 1 ? day(q.legs[q.legs.length - 1].date) : ""].filter(Boolean).join(" – ") : "";

  return page(
    <>
      <div className="card">
        <div className="mu">
          QUOTE {q.ref}
          {validText ? (q.isExpired ? " · EXPIRED" : ` · VALID UNTIL ${validText.toUpperCase()}`) : ""}
        </div>
        <h1 style={{ margin: "6px 0" }}>
          {title}
          {dates ? ` · ${dates}` : ""}
        </h1>
        {q.client ? <div className="s">{q.client}</div> : null}
        {q.legs.map((l) => (
          <div className="row" key={l.n}>
            <span>{l.route}</span>
            <span className="s">
              {day(l.date)}
              {l.departs ? ` · ${l.departs} LT` : ""}
              {l.pax ? ` · ${l.pax} pax` : ""}
            </span>
          </div>
        ))}
        {q.isExpired && (
          <div className="s" style={{ color: "var(--red)", marginTop: 6 }}>
            This quote has expired. Reply to our email and we renew it.
          </div>
        )}
      </div>

      {done && <div className="note">{done}</div>}
      {!done && chosen && <div className="note">Option {chosen} is chosen. We are rechecking the aircraft; the charter agreement follows by email.</div>}
      {error && (
        <div className="s" style={{ color: "var(--red)" }}>
          {error}
        </div>
      )}

      {q.options.map((o) => (
        <div key={o.letter} className={`opt ${chosen === o.letter ? "ch" : o.recommended && !o.closed ? "rec" : ""}`} style={{ marginTop: 12, opacity: o.closed && chosen !== o.letter ? 0.5 : 1 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <b>
              Option {o.letter} · {o.sameAircraft ? o.aircraft : o.legs.map((l) => `Leg ${l.legNo}: ${l.aircraft}`).join(" · ")}
            </b>
            {o.recommended && !o.closed ? <span className="pill gold">Recommended</span> : o.closed ? <span className="mu">{chosen === o.letter ? "Chosen" : "Not chosen"}</span> : null}
          </div>
          {o.image ? <img src={o.image} alt={o.aircraft} style={{ width: "100%", height: 140, objectFit: "cover", borderRadius: 8, margin: "8px 0" }} /> : null}
          <div className="mu">{[o.category, o.year ? `built ${o.year}` : "", o.seats ? `${o.seats} seats` : "", o.lavatory ? "lavatory" : ""].filter(Boolean).join(" · ")}</div>
          <div className="row">
            <span className="s">Total</span>
            <b>{money(o.clientTotal, o.currency)}</b>
          </div>
          {canChoose && !o.closed && (
            <div style={{ textAlign: "right" }}>
              <button type="button" className={`btn ${o.recommended ? "p" : ""}`} disabled={busy !== ""} onClick={() => choose(o.letter)}>
                {busy === o.letter ? "Sending…" : `Choose option ${o.letter}`}
              </button>
            </div>
          )}
        </div>
      ))}
      {q.hasCurator && (
        <div className="mu" style={{ textAlign: "center", marginTop: 14 }}>
          Your Curator confirms your choice with our desk.
        </div>
      )}
      <div className="mu" style={{ textAlign: "center", margin: "14px 0" }}>
        Questions? Reply to the email or call the desk 24/7. Subject to aircraft availability, slots, permits and operator confirmation; nothing is booked until you sign the charter agreement.
      </div>
    </>
  );
}
