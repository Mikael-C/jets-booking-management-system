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

  if (error && !q)
    return (
      <main className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 max-w-md text-center text-[15px] text-slate-700">{error}</div>
      </main>
    );
  if (!q) return <main className="min-h-screen bg-slate-100" aria-busy="true" />;
  const chosen = q.chosenOption;
  const canChoose = !q.hasCurator && !q.superseded && !q.isExpired && !chosen;

  return (
    <main className="min-h-screen bg-slate-100 py-6 px-4">
      <div className="max-w-2xl mx-auto space-y-4">
        <header>
          <div className="text-[13px] font-bold tracking-wider text-slate-500">ORBELO</div>
          <h1 className="text-[24px] font-bold text-slate-900 m-0">Your charter options</h1>
          <div className="text-[14px] text-slate-600 font-mono">{q.ref}</div>
        </header>

        <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1">
          {q.legs.map((l) => (
            <div key={l.n} className="flex justify-between text-[15px]">
              <span className="font-mono text-slate-900">{l.route}</span>
              <span className="text-slate-600">
                {day(l.date)}
                {l.departs ? ` · ${l.departs} LT` : ""}
                {l.pax ? ` · ${l.pax} pax` : ""}
              </span>
            </div>
          ))}
          {q.expires && (
            <div className={`text-[13px] pt-1 ${q.isExpired ? "text-rose-700" : "text-slate-500"}`}>
              {q.isExpired ? "This quote has expired. Reply to our email and we renew it." : `Valid until ${new Date(q.expires).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}
            </div>
          )}
        </section>

        {done && <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-2xl p-4 text-[15px]">{done}</div>}
        {!done && chosen && <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-2xl p-4 text-[15px]">Option {chosen} is chosen. We are rechecking the aircraft; the charter agreement follows by email.</div>}
        {error && q && <div className="text-[14px] text-rose-700">{error}</div>}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {q.options.map((o) => (
            <div key={o.letter} className={`bg-white rounded-2xl border p-4 space-y-2 ${o.closed ? "opacity-50 border-slate-200" : o.recommended ? "border-amber-400" : "border-slate-200"}`}>
              <div className="h-[130px] rounded-xl bg-slate-100 overflow-hidden flex items-center justify-center text-[13px] text-slate-400">
                {o.image ? <img src={o.image} alt={o.aircraft} className="w-full h-full object-cover" /> : "Photo follows"}
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-[17px] font-bold text-slate-900">Option {o.letter}</span>
                {o.recommended && <span className="text-[12px] font-semibold text-amber-700">Recommended</span>}
                {o.closed && <span className="text-[12px] text-slate-500">{chosen === o.letter ? "Chosen" : "Not chosen"}</span>}
              </div>
              <div className="text-[15px] text-slate-900">{o.sameAircraft ? o.aircraft : o.legs.map((l) => `Leg ${l.legNo}: ${l.aircraft}`).join(" · ")}</div>
              <div className="text-[13px] text-slate-500">{[o.category, o.year ? `built ${o.year}` : "", o.seats ? `${o.seats} seats` : "", o.lavatory ? "lavatory" : ""].filter(Boolean).join(" · ")}</div>
              <div className="flex justify-between items-baseline border-t border-slate-100 pt-2">
                <span className="text-[13px] text-slate-500">Total</span>
                <span className="text-[19px] font-bold text-slate-900">{money(o.clientTotal, o.currency)}</span>
              </div>
              {canChoose && !o.closed && (
                <button type="button" disabled={busy !== ""} onClick={() => choose(o.letter)} className="w-full bg-slate-900 text-white rounded-lg py-3 text-[15px] font-semibold disabled:opacity-40">
                  {busy === o.letter ? "Sending…" : `Choose option ${o.letter}`}
                </button>
              )}
            </div>
          ))}
        </div>
        {q.hasCurator && <p className="text-[13px] text-slate-500 text-center">Your Curator confirms your choice with our desk.</p>}
        <p className="text-[13px] text-slate-500 text-center">Subject to aircraft availability, slots, permits and operator confirmation. Nothing is booked until you sign the charter agreement.</p>
      </div>
    </main>
  );
}
