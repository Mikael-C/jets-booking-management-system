"use client";

import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

/**
 * Client trip page (build pack §7 F12): phone-first, no login. Status, flights with "be at the terminal" time,
 * FBO with map link, aircraft and registration, ground transport, passengers with "Add passport details",
 * documents, payment (only when prices are shown), contacts. Never the operator, buying price or margins.
 */

type Flight = {
  n: number;
  date: string;
  from: { code: string; place: string; fbo: string; map: string };
  to: { code: string; place: string; fbo: string; map: string };
  departs: string;
  arrives: string;
  beAtTerminal: string;
  aircraft: string;
  registration: string;
  flightNumber: string;
  follow: string;
};
type Trip = {
  trip: string;
  client: string;
  status: string;
  flights: Flight[];
  ground: string[];
  passengers: { index: number; name: string; complete: boolean }[];
  documents: { label: string; state: string }[];
  payment: { currency: string; total: number; paid: number; open: number; invoices: { number: string; amount: number; open: number; payUrl: string }[] } | null;
  contacts: { role: string; name: string; email: string; phone: string }[];
  expiresAt: string | null;
};

const money = (n: number, cur: string) => `${cur === "EUR" ? "€" : cur === "USD" ? "$" : cur === "GBP" ? "£" : `${cur} `} ${(Number(n) || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: string) => {
  const x = new Date(`${String(d).slice(0, 10)}T12:00:00Z`);
  return isNaN(x.getTime()) ? d : x.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
      <h2 className="text-[13px] font-bold uppercase tracking-wider text-slate-500 m-0">{title}</h2>
      {children}
    </section>
  );
}

function PassportForm({ token, index, name, onDone }: { token: string; index: number; name: string; onDone: () => void }) {
  const [f, setF] = useState({ passportNumber: "", nationality: "", passportExpiry: "", dateOfBirth: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const field = "w-full border border-slate-300 rounded-lg px-3 py-2.5 text-[15px] text-slate-900 focus:outline-none focus:border-slate-500";
  const submit = async () => {
    setBusy(true);
    setErr("");
    try {
      await api.publicTrip.passport(token, { index, ...f });
      onDone();
    } catch (e: any) {
      setErr(e?.message || "The details could not be saved.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 space-y-2 bg-slate-50 rounded-xl p-3">
      <div className="text-[14px] font-semibold text-slate-900">Passport · {name}</div>
      <input className={field} placeholder="Passport number" value={f.passportNumber} onChange={(e) => setF({ ...f, passportNumber: e.target.value })} autoComplete="off" />
      <input className={field} placeholder="Nationality" value={f.nationality} onChange={(e) => setF({ ...f, nationality: e.target.value })} />
      <label className="block text-[13px] text-slate-600">
        Expiry date
        <input type="date" className={field} value={f.passportExpiry} onChange={(e) => setF({ ...f, passportExpiry: e.target.value })} />
      </label>
      <label className="block text-[13px] text-slate-600">
        Date of birth
        <input type="date" className={field} value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} />
      </label>
      {err && <div className="text-[14px] text-rose-700">{err}</div>}
      <button type="button" disabled={busy || !f.passportNumber.trim()} onClick={submit} className="w-full bg-slate-900 text-white rounded-lg py-3 text-[15px] font-semibold disabled:opacity-40">
        {busy ? "Saving…" : "Save passport details"}
      </button>
      <p className="text-[12px] text-slate-500 m-0">Sent over an encrypted connection and kept on your passenger record for this trip and the operator&apos;s manifest.</p>
    </div>
  );
}

export default function ClientTripPage({ params }: { params: { token: string } }) {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [saved, setSaved] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await api.publicTrip.get(params.token);
      setTrip(res.data);
      setError("");
    } catch (e: any) {
      setError(e?.message || "This trip page could not be opened.");
    }
  }, [params.token]);
  useEffect(() => {
    load();
  }, [load]);

  if (error)
    return (
      <main className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 max-w-md text-center text-[15px] text-slate-700">{error}</div>
      </main>
    );
  if (!trip) return <main className="min-h-screen bg-slate-100" aria-busy="true" />;

  return (
    <main className="min-h-screen bg-slate-100 py-6 px-4">
      <div className="max-w-xl mx-auto space-y-4">
        <header className="space-y-1">
          <div className="text-[13px] font-bold tracking-wider text-slate-500">ORBELO</div>
          <h1 className="text-[24px] font-bold text-slate-900 m-0">{trip.client ? `${trip.client.split(" ")[0]}'s trip` : "Your trip"}</h1>
          <div className="flex items-center gap-2 text-[14px] text-slate-600">
            <span className="font-mono">{trip.trip}</span>
            <span className="inline-flex px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 text-[13px] font-semibold">{trip.status}</span>
          </div>
        </header>

        {trip.flights.map((f) => (
          <Section key={f.n} title={`Flight ${f.n} · ${day(f.date)}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[22px] font-bold text-slate-900">{f.departs || "—"}</div>
                <div className="text-[15px] font-semibold text-slate-900">{f.from.code}</div>
                <div className="text-[13px] text-slate-500">{f.from.place}</div>
              </div>
              <div className="text-slate-400 pt-2">→</div>
              <div className="text-right">
                <div className="text-[22px] font-bold text-slate-900">{f.arrives || "—"}</div>
                <div className="text-[15px] font-semibold text-slate-900">{f.to.code}</div>
                <div className="text-[13px] text-slate-500">{f.to.place}</div>
              </div>
            </div>
            <div className="text-[13px] text-slate-500">Local times at each airport.</div>
            {f.beAtTerminal && (
              <div className="bg-amber-50 text-amber-900 rounded-xl px-3 py-2 text-[15px]">
                Be at the terminal by <b>{f.beAtTerminal}</b>
              </div>
            )}
            <div className="text-[14px] text-slate-700 space-y-1">
              <div>
                Terminal: {f.from.fbo || `${f.from.place} airport`}{" "}
                {f.from.map && (
                  <a href={f.from.map} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">
                    Map
                  </a>
                )}
              </div>
              <div>
                Aircraft: {f.aircraft || "To be confirmed"}
                {f.registration ? ` · ${f.registration}` : ""}
                {f.flightNumber ? ` · flight ${f.flightNumber}` : ""}
              </div>
              {f.follow && (
                <a href={f.follow} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">
                  Follow this flight
                </a>
              )}
            </div>
          </Section>
        ))}

        {trip.ground.length > 0 && (
          <Section title="Ground transport">
            <ul className="m-0 pl-5 text-[15px] text-slate-800 space-y-1">
              {trip.ground.map((g, i) => (
                <li key={i}>{g}</li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="Passengers">
          {saved && <div className="text-[14px] text-emerald-700">{saved}</div>}
          {trip.passengers.length === 0 && <div className="text-[15px] text-slate-500">Passenger names follow.</div>}
          {trip.passengers.map((p) => (
            <div key={p.index} className="border-b border-slate-100 last:border-0 pb-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] text-slate-900">{p.name}</span>
                {p.complete ? (
                  <span className="text-[13px] text-emerald-700 font-semibold">Passport received</span>
                ) : (
                  <button type="button" onClick={() => setOpen(open === p.index ? null : p.index)} className="text-[14px] text-blue-700 font-semibold">
                    Add passport details
                  </button>
                )}
              </div>
              {open === p.index && !p.complete && (
                <PassportForm
                  token={params.token}
                  index={p.index}
                  name={p.name}
                  onDone={() => {
                    setOpen(null);
                    setSaved(`Passport details saved for ${p.name}.`);
                    load();
                  }}
                />
              )}
            </div>
          ))}
        </Section>

        <Section title="Documents">
          {trip.documents.map((d, i) => (
            <div key={i} className="flex justify-between text-[15px]">
              <span className="text-slate-900">{d.label}</span>
              <span className="text-slate-500">{d.state}</span>
            </div>
          ))}
        </Section>

        {trip.payment && (
          <Section title="Payment">
            <div className="flex justify-between text-[15px]">
              <span>Total</span>
              <span className="font-semibold">{money(trip.payment.total, trip.payment.currency)}</span>
            </div>
            <div className="flex justify-between text-[15px]">
              <span>Paid</span>
              <span>{money(trip.payment.paid, trip.payment.currency)}</span>
            </div>
            <div className="flex justify-between text-[15px] font-bold">
              <span>Open</span>
              <span>{money(trip.payment.open, trip.payment.currency)}</span>
            </div>
            {trip.payment.invoices
              .filter((i) => i.open > 0.005 && i.payUrl)
              .map((i) => (
                <a key={i.number} href={i.payUrl} className="block text-center bg-slate-900 text-white rounded-lg py-3 text-[15px] font-semibold">
                  Pay {i.number}
                </a>
              ))}
          </Section>
        )}

        <Section title="Contacts">
          {trip.contacts.map((c, i) => (
            <div key={i} className="text-[15px]">
              <div className="text-[13px] text-slate-500">{c.role}</div>
              <div className="font-semibold text-slate-900">{c.name}</div>
              <div className="flex gap-4">
                {c.phone && (
                  <a href={`tel:${c.phone.replace(/\s/g, "")}`} className="text-blue-700 underline">
                    {c.phone}
                  </a>
                )}
                {c.email && (
                  <a href={`mailto:${c.email}`} className="text-blue-700 underline">
                    {c.email}
                  </a>
                )}
              </div>
            </div>
          ))}
        </Section>

        {trip.expiresAt && (
          <p className="text-[13px] text-slate-500 text-center">
            This page is available until {new Date(trip.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.
          </p>
        )}
      </div>
    </main>
  );
}
