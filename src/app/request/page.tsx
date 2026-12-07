"use client";

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { money } from "@/lib/financeDocs";
import { useAirportDirectory } from "@/lib/airportDirectory";
import { rankAirports } from "@/lib/airportSearch";
import type { Airport } from "@/types/aviation";

/**
 * Website request form (build pack F13, review D-1a). Public, no login: route, dates, passengers per leg,
 * contact, and the booking deposit by card when card payment is set up. Creates REQ-… with source "Website";
 * the desk sees it on Direct clients and quotes it like any request.
 */

interface Leg {
  from: string;
  to: string;
  date: string;
  time: string;
  pax: string;
}
const emptyLeg = (from = ""): Leg => ({ from, to: "", date: "", time: "", pax: "" });
const inCls = "w-full border border-slate-300 rounded-lg px-3 py-2.5 text-[15px] text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#C9A54C]/50";
const labelCls = "block text-[13px] font-semibold text-slate-600 mb-1";
const label = (a?: Airport | null) => (a ? `${(a.city || a.name || "").split(/[\/,(]/)[0].trim()} (${a.icao})` : "");

function AirportField({ value, onChange, airports, placeholder }: { value: string; onChange: (icao: string) => void; airports: Airport[]; placeholder: string }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const deferred = useDeferredValue(text);
  const box = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => airports.find((a) => a.icao === value) || null, [airports, value]);
  useEffect(() => {
    if (!open) setText(selected ? label(selected) : value || "");
  }, [selected, value, open]);
  useEffect(() => {
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const results = useMemo(() => (open && deferred.trim().length >= 2 ? rankAirports(airports, deferred).slice(0, 8) : []), [airports, deferred, open]);
  const pick = (a: Airport) => {
    onChange(a.icao);
    setText(label(a));
    setOpen(false);
  };
  return (
    <div ref={box} className="relative">
      <input
        className={inCls}
        value={text}
        placeholder={placeholder}
        onFocus={(e) => {
          setOpen(true);
          e.target.select();
        }}
        onChange={(e) => {
          setText(e.target.value);
          setHi(0);
          setOpen(true);
          const code = e.target.value.trim().toUpperCase();
          if (/^[A-Z0-9]{4}$/.test(code)) {
            const exact = airports.find((a) => a.icao === code);
            if (exact) onChange(exact.icao);
          }
        }}
        onKeyDown={(e) => {
          if (!open || !results.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setHi((h) => Math.min(results.length - 1, h + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(0, h - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(results[Math.min(hi, results.length - 1)]);
          } else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && results.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-lg shadow-xl py-1 max-h-72 overflow-y-auto">
          {results.map((a, i) => (
            <button
              key={a.icao}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(i)}
              onClick={() => pick(a)}
              className={`w-full text-left px-3 py-2 flex items-center justify-between gap-3 text-[14px] ${i === hi ? "bg-slate-100" : ""}`}
            >
              <span className="truncate text-slate-900">
                {a.city || a.name} <span className="text-slate-500">· {a.name}</span>
              </span>
              <span className="font-mono text-[13px] text-[#9A7B2F]">{a.icao}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function WebsiteRequestPage() {
  const [airports] = useAirportDirectory();
  const [config, setConfig] = useState<{ deposit: { amount: number; currency: string; terms: string }; card: boolean } | null>(null);
  const [legs, setLegs] = useState<Leg[]>([emptyLeg()]);
  const [returnTrip, setReturnTrip] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [company, setCompany] = useState("");
  const [notes, setNotes] = useState("");
  const [trap, setTrap] = useState("");
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ ref: string; route?: string; deposit?: { amount: number; currency: string; status: string } | null; cancelled?: boolean } | null>(null);
  const today = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    api.publicRequest
      .config()
      .then((r) => setConfig(r.data))
      .catch(() => setConfig(null));
    // Back from the card payment
    const q = new URLSearchParams(window.location.search);
    const ref = q.get("ref");
    const k = q.get("k");
    if (ref && k) {
      api.publicRequest
        .check(ref, k)
        .then((r) => setDone({ ref: r.data.requestNumber, route: r.data.route, deposit: r.data.deposit, cancelled: q.get("paid") === "0" }))
        .catch(() => setDone({ ref, cancelled: q.get("paid") === "0" }));
    }
  }, []);

  const [returnLeg, setReturnLeg] = useState<Leg>(emptyLeg());

  const setLeg = (i: number, patch: Partial<Leg>) =>
    setLegs((prev) =>
      prev.map((l, j) => {
        if (j === i) return { ...l, ...patch };
        // The next flight leaves from where this one lands, unless it was changed
        if (j === i + 1 && patch.to !== undefined && (!l.from || l.from === prev[i].to)) return { ...l, from: patch.to };
        return l;
      })
    );

  const allFlights = (): Leg[] =>
    returnTrip && legs.length === 1 ? [legs[0], { from: legs[0].to, to: legs[0].from, date: returnLeg.date, time: returnLeg.time, pax: returnLeg.pax || legs[0].pax }] : legs;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const list = allFlights();
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      if (!l.from || !l.to) return setError(`Flight ${i + 1}: choose both airports.`);
      if (l.from === l.to) return setError(`Flight ${i + 1}: departure and destination are the same.`);
      if (!l.date || l.date < today) return setError(`Flight ${i + 1}: choose a date from today on.`);
      if (i > 0 && l.date < list[i - 1].date) return setError(`Flight ${i + 1} is dated before flight ${i}.`);
      if (!(Number(l.pax || list[0].pax) >= 1)) return setError(`Flight ${i + 1}: add the number of passengers.`);
    }
    if (name.trim().length < 2) return setError("Please add your name.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Please add a valid email address.");
    if (!agree) return setError("Please confirm we may contact you about this request.");
    setSending(true);
    try {
      const r = await api.publicRequest.create({
        legs: list.map((l) => ({ ...l, pax: Number(l.pax || list[0].pax) || 0 })),
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        company: company.trim(),
        notes: notes.trim(),
        website: trap,
        origin: window.location.origin
      });
      if (r.data.checkoutUrl) {
        window.location.href = r.data.checkoutUrl;
        return;
      }
      setDone({ ref: r.data.requestNumber, route: list.map((l, i) => (i === 0 ? `${l.from} → ${l.to}` : l.to)).join(" → ") });
    } catch (err: any) {
      setError(err?.message || "The request could not be sent. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const dep = config?.deposit;
  const withDeposit = Boolean(config?.card && dep && dep.amount > 0);

  return (
    <div className="min-h-screen bg-[#F3F4F6] flex items-start justify-center px-4 py-10">
      <div className="w-full max-w-2xl space-y-5">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-[#C9A54C]" />
          <span className="text-xl font-bold text-slate-900">Orbelo</span>
        </div>

        {done ? (
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-2">
            <h1 className="text-xl font-bold text-slate-900 m-0">Thank you{done.ref ? ` · ${done.ref}` : ""}</h1>
            {done.route && <div className="text-slate-600 text-[15px]">{done.route}</div>}
            {done.deposit && done.deposit.status === "paid" && (
              <div className="text-emerald-700 text-[15px] font-semibold">Your booking deposit of {money(done.deposit.amount, done.deposit.currency)} has been received.</div>
            )}
            {done.cancelled && (!done.deposit || done.deposit.status !== "paid") && (
              <div className="text-amber-800 text-[15px]">The card payment was not completed. Your request is with us; we will contact you about the deposit.</div>
            )}
            <p className="text-slate-600 text-[15px] m-0">Our desk is sourcing aircraft and will send you a quote by email.</p>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-5">
            <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
              <h1 className="text-xl font-bold text-slate-900 m-0">Request a private jet quote</h1>
              <div className="flex gap-2 flex-wrap">
                {[
                  ["one", "One way"],
                  ["return", "Return"],
                  ["multi", "Several flights"]
                ].map(([k, t]) => {
                  const on = k === "return" ? returnTrip : k === "multi" ? legs.length > 1 : !returnTrip && legs.length === 1;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setReturnTrip(k === "return");
                        if (k === "multi" && legs.length < 2) setLegs((p) => [...p, emptyLeg(p[0].to)]);
                        if (k !== "multi") setLegs((p) => [p[0]]);
                      }}
                      className={`px-3 py-1.5 rounded-full border text-[14px] ${on ? "bg-[#0B1320] text-white border-[#0B1320]" : "bg-white text-slate-700 border-slate-300"}`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>

              {legs.map((l, i) => (
                <div key={i} className="border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="flex justify-between items-center">
                    <div className="text-[14px] font-bold text-slate-800">Flight {i + 1}</div>
                    {legs.length > 2 && (
                      <button type="button" className="text-[13px] text-rose-700" onClick={() => setLegs((p) => p.filter((_, j) => j !== i))}>
                        Remove
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>From</label>
                      <AirportField airports={airports} value={l.from} onChange={(v) => setLeg(i, { from: v })} placeholder="City or airport" />
                    </div>
                    <div>
                      <label className={labelCls}>To</label>
                      <AirportField airports={airports} value={l.to} onChange={(v) => setLeg(i, { to: v })} placeholder="City or airport" />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>Date</label>
                      <input type="date" min={today} className={inCls} value={l.date} onChange={(e) => setLeg(i, { date: e.target.value })} />
                    </div>
                    <div>
                      <label className={labelCls}>Time (local)</label>
                      <input type="time" className={inCls} value={l.time} onChange={(e) => setLeg(i, { time: e.target.value })} />
                    </div>
                    <div>
                      <label className={labelCls}>Passengers</label>
                      <input
                        type="number"
                        min={1}
                        max={99}
                        className={inCls}
                        value={l.pax}
                        placeholder={i > 0 ? legs[0].pax || "" : ""}
                        onChange={(e) => setLeg(i, { pax: e.target.value.replace(/[^0-9]/g, "").slice(0, 2) })}
                      />
                    </div>
                  </div>
                </div>
              ))}
              {returnTrip && legs.length === 1 && (
                <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="text-[14px] font-bold text-slate-800">
                    Return · {legs[0].to || "—"} → {legs[0].from || "—"}
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>Date</label>
                      <input type="date" min={legs[0].date || today} className={inCls} value={returnLeg.date} onChange={(e) => setReturnLeg({ ...returnLeg, date: e.target.value })} />
                    </div>
                    <div>
                      <label className={labelCls}>Time (local)</label>
                      <input type="time" className={inCls} value={returnLeg.time} onChange={(e) => setReturnLeg({ ...returnLeg, time: e.target.value })} />
                    </div>
                    <div>
                      <label className={labelCls}>Passengers</label>
                      <input
                        type="number"
                        min={1}
                        max={99}
                        className={inCls}
                        value={returnLeg.pax}
                        placeholder={legs[0].pax || ""}
                        onChange={(e) => setReturnLeg({ ...returnLeg, pax: e.target.value.replace(/[^0-9]/g, "").slice(0, 2) })}
                      />
                    </div>
                  </div>
                </div>
              )}
              {legs.length > 1 && (
                <button type="button" className="text-[14px] font-semibold text-[#0B1320] underline" onClick={() => setLegs((p) => [...p, emptyLeg(p[p.length - 1].to)])}>
                  + Add a flight
                </button>
              )}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
              <h2 className="text-[16px] font-bold text-slate-900 m-0">Your details</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Full name</label>
                  <input className={inCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                </div>
                <div>
                  <label className={labelCls}>Company (optional)</label>
                  <input className={inCls} value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="organization" />
                </div>
                <div>
                  <label className={labelCls}>Email</label>
                  <input type="email" className={inCls} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
                </div>
                <div>
                  <label className={labelCls}>Phone or WhatsApp (optional)</label>
                  <input className={inCls} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
                </div>
              </div>
              <div>
                <label className={labelCls}>Anything else (luggage, pets, catering…)</label>
                <textarea className={`${inCls} resize-none`} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
              {/* Not shown to people: catches automated spam */}
              <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} className="hidden" aria-hidden="true" name="website" />
              <label className="flex items-start gap-2 text-[14px] text-slate-700 cursor-pointer">
                <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>You may contact me about this request by email or phone.</span>
              </label>
            </div>

            {withDeposit && dep && (
              <div className="bg-white rounded-xl border border-slate-200 p-5 text-[14px] text-slate-700">
                A booking deposit of <b>{money(dep.amount, dep.currency)}</b> is paid by card when you send the request; {dep.terms}
              </div>
            )}
            {error && <div className="text-rose-700 text-[14px]">{error}</div>}
            <button type="submit" disabled={sending} className="w-full bg-[#0B1320] hover:bg-slate-800 text-white rounded-lg py-3 text-[15px] font-semibold disabled:opacity-60">
              {sending ? "Sending…" : withDeposit && dep ? `Send request and pay ${money(dep.amount, dep.currency)} deposit` : "Send request"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
