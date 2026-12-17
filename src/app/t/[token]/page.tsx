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
  from: { code: string; place: string; fbo: string; map: string; embed?: string; airport?: string; address?: string };
  to: { code: string; place: string; fbo: string; map: string; embed?: string; airport?: string; address?: string };
  departs: string;
  arrives: string;
  beAtTerminal: string;
  aircraft: string;
  registration: string;
  flightNumber: string;
  follow: string;
  pax?: number;
  names?: string[];
  pets?: number;
  /** Services on this flight: car or helicopter with pick-up and drop-off, catering, other */
  services?: { kind: string; title: string; detail: string; extra: string; from?: string; to?: string; confirmed: boolean }[];
  /** Crew once assigned: role and name */
  crew?: { role: string; name: string }[];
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
    <div className="card" style={{ marginTop: 12, marginBottom: 0 }}>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/**
 * Boarding passes: one pass per passenger per flight (a seat with no name yet shows "Name to follow"), with the
 * route, date, be-at-the-terminal and departure times, the FBO, aircraft and registration. Swipe between them on a phone.
 */
function BoardingPasses({ flights, client }: { flights: Flight[]; client: string }) {
  const passes = flights.flatMap((f) => {
    const named = (f.names || []).filter(Boolean);
    const seats = Math.max(named.length, Number(f.pax) || 0, 1);
    return Array.from({ length: seats }, (_, i) => ({ f, name: named[i] || "", seat: i + 1, seats }));
  });
  const [at, setAt] = useState(0);
  if (!passes.length) return null;
  const idx = Math.min(at, passes.length - 1);
  const { f, name, seat, seats } = passes[idx];
  const cell = (label: string, value: React.ReactNode, align: "left" | "right" = "left") => (
    <div style={{ textAlign: align, minWidth: 0 }}>
      <div style={{ fontSize: 10, letterSpacing: ".14em", opacity: 0.7 }}>{label}</div>
      <div style={{ fontWeight: 600, fontSize: 14, marginTop: 2, overflowWrap: "anywhere" }}>{value || "—"}</div>
    </div>
  );
  return (
    <Section title="Boarding passes">
      <div
        role="group"
        aria-label={`Boarding pass ${idx + 1} of ${passes.length}`}
        style={{ borderRadius: 18, overflow: "hidden", boxShadow: "0 10px 28px rgba(22,32,43,.18)", border: "1px solid #E4DCCB" }}
      >
        <div style={{ background: "linear-gradient(135deg,#C9A052,#E0B76A)", color: "#16202b", padding: "16px 18px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
            <span style={{ letterSpacing: ".18em", fontSize: 11, fontWeight: 700 }}>ORBAERO · BOARDING PASS</span>
            <span className="m" style={{ fontSize: 12 }}>
              Flight {f.n}
              {f.flightNumber ? ` · ${f.flightNumber}` : ""}
            </span>
          </div>
          <div style={{ marginTop: 10, fontSize: 13, opacity: 0.85 }}>Passenger</div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{name || `Name to follow${seats > 1 ? ` · seat ${seat}` : ""}`}</div>
          {client && client !== name ? <div style={{ fontSize: 12, opacity: 0.8 }}>{client}</div> : null}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 14, gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: ".02em", lineHeight: 1 }}>{f.from.code}</div>
              <div style={{ fontSize: 12, overflowWrap: "anywhere" }}>{f.from.place}</div>
            </div>
            <div aria-hidden style={{ fontSize: 20 }}>✈</div>
            <div style={{ textAlign: "right", minWidth: 0 }}>
              <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: ".02em", lineHeight: 1 }}>{f.to.code}</div>
              <div style={{ fontSize: 12, overflowWrap: "anywhere" }}>{f.to.place}</div>
            </div>
          </div>
        </div>
        <div style={{ background: "#16202b", color: "#fff", padding: "14px 18px", display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 12 }}>
          {cell("DATE", day(f.date).split(" ").slice(0, 3).join(" "))}
          {cell("AT TERMINAL", f.beAtTerminal ? `${f.beAtTerminal} LT` : "")}
          {cell("DEPARTS", f.departs ? `${f.departs} LT` : "", "right")}
          {cell("FBO", f.from.fbo || f.from.airport || "")}
          {cell("AIRCRAFT", f.aircraft)}
          {cell("REGISTRATION", f.registration || "To follow", "right")}
        </div>
      </div>
      {passes.length > 1 ? (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 10 }}>
          <button type="button" className="btn sm" disabled={idx === 0} onClick={() => setAt(idx - 1)}>
            ‹ Previous
          </button>
          <span className="mu">
            {idx + 1} of {passes.length}
          </span>
          <button type="button" className="btn sm" disabled={idx >= passes.length - 1} onClick={() => setAt(idx + 1)}>
            Next ›
          </button>
        </div>
      ) : null}
      <p className="mu" style={{ marginTop: 8, marginBottom: 0 }}>
        Show this pass and your passport at the FBO. Times are local.
      </p>
    </Section>
  );
}

/** One flight at a time: tabs (and swipe on a phone) move between the legs; the map shows the departure terminal. */
function FlightCards({ flights }: { flights: Flight[] }) {
  const [i, setI] = useState(0);
  const [allNames, setAllNames] = useState(false);
  const [showMap, setShowMap] = useState(true);
  const touch = React.useRef<number | null>(null);
  const f = flights[Math.min(i, flights.length - 1)];
  const go = (n: number) => {
    setI(Math.max(0, Math.min(flights.length - 1, n)));
    setAllNames(false);
  };
  const names = (f.names || []).slice(0, Number(f.pax) || (f.names || []).length);
  const tbc = Math.max(0, Number(f.pax || 0) - names.length);
  const listed = [...names, ...Array.from({ length: tbc }, () => "")];
  const visible = allNames ? listed : listed.slice(0, 4);
  return (
    <div style={{ marginTop: 12 }}>
      {flights.length > 1 && (
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4 }} role="tablist" aria-label="Flights">
          {flights.map((x, k) => (
            <button
              key={x.n}
              type="button"
              role="tab"
              aria-selected={k === i}
              onClick={() => go(k)}
              style={{
                flex: "none",
                border: "1px solid " + (k === i ? "#16202b" : "#d9d4c7"),
                background: k === i ? "#16202b" : "#fff",
                color: k === i ? "#fff" : "#16202b",
                borderRadius: 999,
                padding: "6px 12px",
                font: "inherit",
                fontSize: 13,
                cursor: "pointer",
                whiteSpace: "nowrap"
              }}
            >
              {x.n} · {x.from.code} → {x.to.code}
            </button>
          ))}
        </div>
      )}
      <div
        className="card"
        style={{ marginTop: 8, marginBottom: 0 }}
        onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (touch.current === null) return;
          const dx = e.changedTouches[0].clientX - touch.current;
          touch.current = null;
          if (Math.abs(dx) > 50) go(i + (dx < 0 ? 1 : -1));
        }}
      >
        <div className="mu" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <span>
            FLIGHT {f.n} OF {flights.length} · {day(f.date).toUpperCase()}
          </span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "8px 0", gap: 10 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 600 }}>{f.departs || "—"}</div>
            <div className="s">
              {f.from.code}
              {f.from.place ? ` · ${f.from.place}` : ""}
            </div>
          </div>
          <div className="mu" style={{ textAlign: "center", fontSize: 12 }}>
            ✈
            <br />
            {f.aircraft || ""}
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="s" style={{ fontSize: 14 }}>{f.arrives ? `${f.arrives} est.` : "—"}</div>
            <div className="s">
              {f.to.code}
              {f.to.place ? ` · ${f.to.place}` : ""}
            </div>
          </div>
        </div>
        <div className="note" style={{ margin: "4px 0 8px" }}>
          Please be at the terminal {f.beAtTerminal ? `by ${f.beAtTerminal}` : "30 minutes before departure"}.
        </div>
        <div className="row">
          <span className="s">Terminal</span>
          <span style={{ textAlign: "right" }}>
            {f.from.fbo || f.from.airport || `${f.from.place} airport`}
            {f.from.address ? <div className="mu">{f.from.address}</div> : null}
          </span>
        </div>
        {f.from.embed && showMap && (
          <div style={{ marginTop: 8, borderRadius: 12, overflow: "hidden", border: "1px solid #e3e6ea" }}>
            <iframe
              title={`Map · ${f.from.fbo || f.from.code}`}
              src={f.from.embed}
              style={{ width: "100%", height: 200, border: 0, display: "block" }}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              onError={() => setShowMap(false)}
            />
          </div>
        )}
        {f.from.map && (
          <div style={{ textAlign: "right", marginTop: 6 }}>
            <a className="link" href={f.from.map} target="_blank" rel="noopener noreferrer">
              Open in Google Maps · directions →
            </a>
          </div>
        )}
        <div className="row">
          <span className="s">Aircraft</span>
          <span style={{ textAlign: "right" }}>{[f.aircraft || "To be confirmed", f.registration, f.flightNumber ? `flight ${f.flightNumber}` : ""].filter(Boolean).join(" · ")}</span>
        </div>
        {(f.crew || []).length > 0 && (
          <div className="row" style={{ alignItems: "flex-start" }}>
            <span className="s">Your crew</span>
            <span style={{ textAlign: "right" }}>
              {(f.crew || []).map((m, k) => (
                <div key={k}>
                  {m.name} <span className="s">· {m.role}</span>
                </div>
              ))}
            </span>
          </div>
        )}
        {f.follow && (
          <div className="row">
            <span className="s">Live</span>
            <a className="link" href={f.follow} target="_blank" rel="noopener noreferrer">
              Follow this flight →
            </a>
          </div>
        )}
        {f.to.map && (
          <div className="row">
            <span className="s">Arrival</span>
            <a className="link" href={f.to.map} target="_blank" rel="noopener noreferrer" style={{ textAlign: "right" }}>
              {f.to.fbo || f.to.airport || `${f.to.place || f.to.code} airport`} · map
            </a>
          </div>
        )}
        {(f.services || []).length > 0 && (
          <div style={{ marginTop: 10, borderTop: "1px solid #e3e6ea", paddingTop: 8 }}>
            <div className="s" style={{ fontWeight: 500, marginBottom: 4 }}>
              On this flight
            </div>
            {(f.services || []).map((sv, k) => (
              <div key={k} style={{ display: "flex", gap: 10, padding: "6px 0", borderBottom: k < (f.services || []).length - 1 ? "1px dashed #e3e6ea" : 0 }}>
                <span aria-hidden="true" style={{ fontSize: 16, lineHeight: "20px" }}>
                  {sv.kind === "car" ? "🚘" : sv.kind === "helicopter" ? "🚁" : sv.kind === "catering" ? "🍽" : "✦"}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <b style={{ fontSize: 14 }}>{sv.title}</b>
                    <span className={`pill ${sv.confirmed ? "ok" : "inf"}`}>{sv.confirmed ? "Confirmed" : "Being arranged"}</span>
                  </div>
                  {sv.detail && <div style={{ fontSize: 14 }}>{sv.detail}</div>}
                  {sv.extra && <div className="mu">{sv.extra}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
        {listed.length > 0 && (
          <>
            <div className="s" style={{ marginTop: 8, fontWeight: 500 }}>
              Passengers · {listed.length}
            </div>
            {visible.map((n, k) => (
              <div className="row" key={k}>
                {n ? (
                  <span>{n}</span>
                ) : (
                  <span className="mu">
                    <i>Name to follow</i>
                  </span>
                )}
              </div>
            ))}
            {listed.length > 4 && (
              <span className="link" onClick={() => setAllNames(!allNames)}>
                {allNames ? "Show fewer" : `Show all ${listed.length}`}
              </span>
            )}
            {Number(f.pets) > 0 && <div className="mu">{f.pets} pet{Number(f.pets) === 1 ? "" : "s"} on this flight</div>}
          </>
        )}
        <div className="mu" style={{ marginTop: 6 }}>
          Local times at each airport. Arrival times are estimated.
        </div>
        {flights.length > 1 && (
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 10 }}>
            <button type="button" className="btn sm" disabled={i === 0} onClick={() => go(i - 1)}>
              ← Flight {Math.max(1, f.n - 1)}
            </button>
            <button type="button" className="btn sm" disabled={i === flights.length - 1} onClick={() => go(i + 1)}>
              Flight {Math.min(flights.length, f.n + 1)} →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function PassportForm({ token, index, name, onDone }: { token: string; index: number; name: string; onDone: () => void }) {
  const [f, setF] = useState({ passportNumber: "", nationality: "", passportExpiry: "", dateOfBirth: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const field = "in";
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
    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8, background: "#fafbfc", border: "1px solid var(--line)", borderRadius: 10, padding: 12 }}>
      <b>Passport · {name}</b>
      <input className={field} placeholder="Passport number" value={f.passportNumber} onChange={(e) => setF({ ...f, passportNumber: e.target.value })} autoComplete="off" />
      <input className={field} placeholder="Nationality" value={f.nationality} onChange={(e) => setF({ ...f, nationality: e.target.value })} />
      <div>
        <label className="f">Expiry date</label>
        <input type="date" className={field} value={f.passportExpiry} onChange={(e) => setF({ ...f, passportExpiry: e.target.value })} />
      </div>
      <div>
        <label className="f">Date of birth</label>
        <input type="date" className={field} value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} />
      </div>
      {err && (
        <div className="s" style={{ color: "var(--red)" }}>
          {err}
        </div>
      )}
      <button type="button" className="btn p" style={{ justifyContent: "center" }} disabled={busy || !f.passportNumber.trim()} onClick={submit}>
        {busy ? "Saving…" : "Save passport details"}
      </button>
      <div className="mu">Sent over an encrypted connection and kept on your passenger record for this trip and the operator&apos;s manifest.</div>
    </div>
  );
}

/** The client adds a passenger: first, middle and last name, on the flights that still have a seat without a name */
function AddPassengerForm({ token, flights, disabled, onDone }: { token: string; flights: Flight[]; disabled: boolean; onDone: (msg: string) => void }) {
  const openFlights = flights.filter((f) => (Number(f.pax) || 0) > (f.names || []).length);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ firstName: "", middleName: "", lastName: "" });
  const [legs, setLegs] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    setLegs(openFlights.map((x) => x.n));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flights]);
  if (openFlights.length === 0) return null;
  const field = "in";
  const submit = async () => {
    if (!f.firstName.trim() || !f.lastName.trim()) return setErr("Enter the first and last name.");
    if (openFlights.length > 1 && legs.length === 0) return setErr("Choose at least one flight.");
    setBusy(true);
    setErr("");
    try {
      const res = await api.publicTrip.addPassenger(token, {
        firstName: f.firstName.trim(),
        middleName: f.middleName.trim() || undefined,
        lastName: f.lastName.trim(),
        legs: openFlights.length > 1 ? legs : undefined
      });
      setF({ firstName: "", middleName: "", lastName: "" });
      setOpen(false);
      onDone(`${res.data?.name || "The passenger"} added. Add the passport details below.`);
    } catch (e: any) {
      setErr(e?.message || "The passenger could not be added.");
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <div style={{ marginTop: 10 }}>
        <button type="button" className="btn sm" disabled={disabled} onClick={() => setOpen(true)}>
          + Add a passenger
        </button>
      </div>
    );
  return (
    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8, background: "#fafbfc", border: "1px solid var(--line)", borderRadius: 10, padding: 12 }}>
      <b style={{ fontSize: 14 }}>Add a passenger</b>
      <input className={field} placeholder="First name" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} autoComplete="given-name" />
      <input className={field} placeholder="Middle name (optional)" value={f.middleName} onChange={(e) => setF({ ...f, middleName: e.target.value })} autoComplete="additional-name" />
      <input className={field} placeholder="Last name" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} autoComplete="family-name" />
      {openFlights.length > 1 && (
        <div>
          <div className="s" style={{ marginBottom: 4 }}>
            On which flights?
          </div>
          {openFlights.map((x) => (
            <label key={x.n} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, padding: "2px 0" }}>
              <input
                type="checkbox"
                checked={legs.includes(x.n)}
                onChange={(e) => setLegs((prev) => (e.target.checked ? [...prev, x.n].sort((a, b) => a - b) : prev.filter((n) => n !== x.n)))}
              />
              Flight {x.n} · {x.from.code} → {x.to.code} · {day(x.date)}
            </label>
          ))}
        </div>
      )}
      <div className="mu">Use the names exactly as in the passport.</div>
      {err && <div className="s" style={{ color: "var(--red)" }}>{err}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn p" style={{ flex: 1, justifyContent: "center" }} disabled={busy || !f.firstName.trim() || !f.lastName.trim()} onClick={submit}>
          {busy ? "Saving…" : "Add passenger"}
        </button>
      </div>
    </div>
  );
}

export default function ClientTripPage({ params }: { params: { token: string } }) {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [saved, setSaved] = useState("");
  // Signed-in preview (desk or Curator): /t/<trip>?preview=desk|curator[&prices=0|1] — read-only
  const [preview, setPreview] = useState<"" | "desk" | "curator" | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const p = q.get("preview");
    setPreview(p === "desk" || p === "curator" ? p : "");
  }, []);

  const load = useCallback(async () => {
    if (preview === null) return;
    try {
      const q = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("prices") : null;
      const prices = q === null ? undefined : q === "1";
      const res =
        preview === "desk"
          ? await api.clientLinks.preview(params.token, prices)
          : preview === "curator"
            ? await api.curator.clientPreview(params.token, prices)
            : await api.publicTrip.get(params.token);
      setTrip(res.data);
      setError("");
    } catch (e: any) {
      setError(e?.message || "This trip page could not be opened.");
    }
  }, [params.token, preview]);
  useEffect(() => {
    load();
  }, [load]);

  const page = (inner: React.ReactNode) => (
    <main className="ds" style={{ background: "#f4f1ea", minHeight: "100vh", padding: "24px 12px" }}>
      <div style={{ maxWidth: 460, margin: "0 auto" }}>{inner}</div>
    </main>
  );
  if (error) return page(<div className="card" style={{ textAlign: "center" }}>{error}</div>);
  if (!trip) return page(<p className="mu" aria-busy="true">Loading…</p>);
  const first = trip.flights[0];
  const routeTitle = trip.flights.length ? [trip.flights[0].from.place || trip.flights[0].from.code, ...trip.flights.map((f) => f.to.place || f.to.code)].filter((v, i, a) => i === 0 || v !== a[i - 1]).join(" → ") : trip.trip;

  return page(
    <>
      <div style={{ background: "#16202b", color: "#fff", borderRadius: 16, padding: "18px 20px" }}>
        <div style={{ letterSpacing: ".14em", fontSize: 12, opacity: 0.8 }}>ORBELO · YOUR TRIP</div>
        <div style={{ fontSize: 24, fontWeight: 600, marginTop: 6 }}>{routeTitle}</div>
        <div style={{ opacity: 0.85 }}>
          {[
            first ? day(first.date) : "",
            (() => {
              const n = Math.max(trip.passengers.length, ...trip.flights.map((f) => Number(f.pax) || 0));
              return n ? `${n} passenger${n === 1 ? "" : "s"}` : "";
            })(),
            trip.flights.length > 1 ? `${trip.flights.length} flights` : ""
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
        <div style={{ marginTop: 10 }}>
          <span className="pill" style={{ background: "#2e6b3f", color: "#fff" }}>
            {trip.status}
          </span>{" "}
          <span style={{ opacity: 0.7, fontSize: 12 }} className="m">
            {trip.trip}
          </span>
        </div>
      </div>

      {trip.flights.length > 0 && <FlightCards flights={trip.flights} />}

      {trip.flights.length > 0 && <BoardingPasses flights={trip.flights} client={trip.client} />}

      {trip.ground.length > 0 && !trip.flights.some((f) => (f.services || []).length > 0) && (
        <Section title="Ground transport">
          {trip.ground.map((g, i) => (
            <div className="row" key={i}>
              <span>{g}</span>
            </div>
          ))}
        </Section>
      )}

      <Section title="Passengers">
        {saved && (
          <div className="s" style={{ color: "var(--green)" }}>
            {saved}
          </div>
        )}
        {trip.passengers.length === 0 && <p className="s">Passenger names follow.</p>}
        {trip.passengers.map((p) => (
          <div key={p.index}>
            <div className="row">
              <span>{p.name}</span>
              {p.complete ? (
                <span className="pill ok">Ready</span>
              ) : (
                <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                  <span className="pill warn">Passport needed</span>
                  <button type="button" className="btn sm" disabled={Boolean(preview)} onClick={() => setOpen(open === p.index ? null : p.index)}>
                    Add passport details
                  </button>
                </span>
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
        <AddPassengerForm
          token={params.token}
          flights={trip.flights}
          disabled={Boolean(preview)}
          onDone={(msg) => {
            setSaved(msg);
            load();
          }}
        />
      </Section>

      {trip.payment && (
        <Section title="Payment">
          <div className="row">
            <span>Total</span>
            <b>{money(trip.payment.total, trip.payment.currency)}</b>
          </div>
          <div className="row">
            <span>Paid</span>
            <span>{money(trip.payment.paid, trip.payment.currency)}</span>
          </div>
          <div className="row">
            <span>Open</span>
            <span>{money(trip.payment.open, trip.payment.currency)}</span>
          </div>
          {trip.payment.invoices
            .filter((i) => i.open > 0.005 && i.payUrl)
            .map((i) => (
              <div key={i.number} style={{ textAlign: "right", marginTop: 8 }}>
                <a className="btn p" href={i.payUrl}>
                  Pay {i.number}
                </a>
              </div>
            ))}
        </Section>
      )}

      <Section title="Documents">
        {trip.documents.map((d, i) => (
          <div className="row" key={i}>
            <span>{d.label}</span>
            <span className="mu">{d.state}</span>
          </div>
        ))}
      </Section>

      <Section title="Your contacts">
        {trip.contacts.map((c, i) => (
          <div className="row" key={i}>
            <span>
              {c.name} <span className="mu">· {c.role}</span>
            </span>
            <span style={{ display: "inline-flex", gap: 10 }}>
              {c.phone && (
                <a className="link" href={`tel:${c.phone.replace(/\s/g, "")}`}>
                  Call
                </a>
              )}
              {c.phone && (
                <a className="link" href={`https://wa.me/${c.phone.replace(/[^0-9]/g, "")}`} target="_blank" rel="noopener noreferrer">
                  WhatsApp
                </a>
              )}
              {c.email && (
                <a className="link" href={`mailto:${c.email}`}>
                  Email
                </a>
              )}
            </span>
          </div>
        ))}
        <div className="mu" style={{ marginTop: 6 }}>
          To change anything, contact your Curator.
        </div>
      </Section>

      <div className="mu" style={{ textAlign: "center", margin: "14px 0" }}>
        {trip.expiresAt ? `This link expires ${new Date(trip.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : ""}
      </div>
    </>
  );
}
