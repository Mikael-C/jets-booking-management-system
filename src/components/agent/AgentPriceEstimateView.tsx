"use client";
import React, { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import type { Airport } from "@/types/aviation";
import { useAirportDirectory } from "@/lib/airportDirectory";
import CuratorAirportInput from "./CuratorAirportInput";

interface EstimateRow {
  key: string;
  label: string;
  seats: string;
  flyingTime: string;
  low: number;
  high: number;
  estimate?: number;
  totalFlyingTime?: string;
  legTimes?: string[];
}

export type TripKind = "return" | "one_way" | "multi_leg";
/** What a page that embeds the estimate (the New request wizard) already knows about the trip. */
export interface EstimateSeed {
  trip: TripKind;
  legs: { from: string; to: string; date: string; time: string }[];
  pax: string;
  /** estimate category key, e.g. "light" */
  category?: string;
}
interface EstimateLeg {
  from: string;
  fromAp: Airport | null;
  to: string;
  toAp: Airport | null;
  date: string;
  time: string;
}
const MAX_LEGS = 12;

const usd = (n: number) => n.toLocaleString("en-US");
const cityOf = (a?: Airport | null, code?: string) => (a ? (a.city || a.name || code || "").split(/[\/,(]/)[0].trim() : code || "");
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const emptyLeg = (date = ""): EstimateLeg => ({ from: "", fromAp: null, to: "", toAp: null, date, time: "" });

export default function AgentPriceEstimateView({
  embedded = false,
  seed,
  onUseCategory
}: {
  /** Shown in a side panel (e.g. inside New request): one column, no page title, no "Turn into a request" */
  embedded?: boolean;
  /** Starting values from the page that opened the estimate; the link parameters are ignored when given */
  seed?: EstimateSeed;
  /** Embedded only: put the chosen category into the request being written */
  onUseCategory?: (key: string, label: string) => void;
} = {}) {
  const router = useRouter();
  const params = useSearchParams();
  const today = todayIso();

  // Independent legs: each leg has its own From, To, Date, and Time (not locked to the previous leg's arrival)
  const [legs, setLegs] = useState<EstimateLeg[]>(() => {
    if (seed) {
      const list: EstimateLeg[] = (seed.legs || []).slice(0, MAX_LEGS).map((l) => ({
        from: String(l?.from || "").toUpperCase(),
        fromAp: null,
        to: String(l?.to || "").toUpperCase(),
        toAp: null,
        date: String(l?.date || ""),
        time: String(l?.time || "")
      }));
      if (!list.length) list.push(emptyLeg());
      if (seed.trip === "multi_leg" && list.length < 2) list.push(emptyLeg());
      return seed.trip === "multi_leg" ? list : [list[0]];
    }
    const rawLegs = params?.get("legs");
    if (rawLegs) {
      try {
        const parsed = JSON.parse(rawLegs);
        if (Array.isArray(parsed) && parsed.length >= 1) {
          return parsed.slice(0, MAX_LEGS).map((l: any) => ({
            from: String(l?.from || "").toUpperCase(),
            fromAp: null,
            to: String(l?.to || "").toUpperCase(),
            toAp: null,
            date: String(l?.date || ""),
            time: String(l?.time || "")
          }));
        }
      } catch {
        // fall through to legacy route/from/to params
      }
    }
    const route = (params?.get("route") || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
    if (params?.get("trip") === "multi_leg" && route.length >= 3) {
      return route.slice(1, MAX_LEGS + 1).map((code, i) => ({
        from: route[i],
        fromAp: null,
        to: code,
        toAp: null,
        date: i === 0 ? params?.get("date") || "" : "",
        time: ""
      }));
    }
    return [
      {
        from: (params?.get("from") || "").toUpperCase(),
        fromAp: null,
        to: (params?.get("to") || "").toUpperCase(),
        toAp: null,
        date: params?.get("date") || "",
        time: params?.get("time") || ""
      }
    ];
  });
  const [pax, setPax] = useState(seed ? seed.pax || "" : params?.get("pax") || "");
  // One way is the default (client change, Dec 2026); a round trip only when asked for
  const [trip, setTrip] = useState<TripKind>(() => {
    const t = seed ? seed.trip : params?.get("trip");
    return t === "return" || t === "round_trip" ? "return" : t === "multi_leg" ? "multi_leg" : "one_way";
  });
  const multi = trip === "multi_leg";
  const from = legs[0]?.from || "";
  const to = legs[0]?.to || "";
  const fromAp = legs[0]?.fromAp || null;
  const toAp = legs[0]?.toAp || null;
  const date = legs[0]?.date || "";
  const time = legs[0]?.time || "";
  const updateLeg = (i: number, patch: Partial<EstimateLeg>) =>
    setLegs((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const changeTrip = (t: TripKind) => {
    setTrip(t);
    if (t === "multi_leg") setLegs((prev) => (prev.length >= 2 ? prev : [...prev, emptyLeg()]));
    else setLegs((prev) => [prev[0] || emptyLeg()]);
  };
  const [rows, setRows] = useState<EstimateRow[] | null>(null);
  const [placeholders, setPlaceholders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [cat, setCat] = useState<string>(seed ? seed.category || "" : params?.get("category") || "");
  const [airports] = useAirportDirectory();

  // Airports given in the link (e.g. from "Request this" or a shared estimate)
  useEffect(() => {
    if (!legs.some((l) => (l.from && !l.fromAp) || (l.to && !l.toAp))) return;
    setLegs((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        let fromApNext = l.fromAp;
        let toApNext = l.toAp;
        if (l.from && !fromApNext) {
          const ap = airports.find((a) => a.icao === l.from) || null;
          if (ap) {
            fromApNext = ap;
            changed = true;
          }
        }
        if (l.to && !toApNext) {
          const ap = airports.find((a) => a.icao === l.to) || null;
          if (ap) {
            toApNext = ap;
            changed = true;
          }
        }
        return fromApNext !== l.fromAp || toApNext !== l.toAp ? { ...l, fromAp: fromApNext, toAp: toApNext } : l;
      });
      return changed ? next : prev;
    });
  }, [airports, legs]);

  // What is still missing before an estimate can be worked out
  const used = multi ? legs : [legs[0]];
  const missingIdx = used.findIndex((l) => !l.from || !l.to);
  const sameLegIdx = used.findIndex((l) => l.from && l.to && l.from === l.to);
  const legDateError = (i: number): string | null => {
    const l = used[i];
    if (!l || !l.date) return null;
    if (l.date < today) return "Date cannot be in the past.";
    if (i > 0) {
      const prev = used[i - 1];
      if (prev?.date && l.date < prev.date) return `Leg ${i + 1} date cannot be before Leg ${i}.`;
      if (prev?.date && l.date === prev.date && l.time && prev.time && l.time < prev.time) {
        return `Leg ${i + 1} departure time cannot be before Leg ${i}.`;
      }
    }
    return null;
  };
  const dateProblemIdx = used.findIndex((_, i) => Boolean(legDateError(i)));
  const routeKey = used
    .map((l) => `${l.from}:${l.fromAp?.coordinates?.lat ?? ""},${l.fromAp?.coordinates?.lng ?? ""}->${l.to}:${l.toAp?.coordinates?.lat ?? ""},${l.toAp?.coordinates?.lng ?? ""}@${l.date}`)
    .join("|");

  // Estimate as soon as every airport is known (no tokens are used)
  useEffect(() => {
    if (missingIdx !== -1 || sameLegIdx !== -1) {
      setRows(null);
      setError(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      api.curator
        .estimate({
          from,
          to,
          fromLat: fromAp?.coordinates?.lat,
          fromLng: fromAp?.coordinates?.lng,
          toLat: toAp?.coordinates?.lat,
          toLng: toAp?.coordinates?.lng,
          legs: multi
            ? JSON.stringify(
                used.map((l) => ({
                  from: { code: l.from, lat: l.fromAp?.coordinates?.lat, lng: l.fromAp?.coordinates?.lng },
                  to: { code: l.to, lat: l.toAp?.coordinates?.lat, lng: l.toAp?.coordinates?.lng },
                  date: l.date || undefined,
                  time: l.time || undefined
                }))
              )
            : undefined,
          pax: pax || undefined,
          trip,
          date: date || undefined
        })
        .then((res) => {
          if (!alive) return;
          setRows(res.data.rows || []);
          setPlaceholders(Boolean(res.data.placeholders));
          setError(null);
        })
        .catch((err: any) => alive && setError(err?.message || "The estimate could not be worked out."))
        .finally(() => alive && setLoading(false));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey, missingIdx, sameLegIdx, multi, pax, trip, date]);

  const shareText = useMemo(() => {
    if (!rows || !rows.length) return "";
    // The category on screen, not simply the first one
    const first = rows.find((r) => r.key === cat) || rows[0];
    const route = multi
      ? used.map((l) => `${cityOf(l.fromAp, l.from)}–${cityOf(l.toAp, l.to)}`).join(", ")
      : `${cityOf(fromAp, from)}–${cityOf(toAp, to)}${trip === "return" ? " return" : ""}`;
    return `${route}${pax ? `, ${pax} pax` : ""}, ${first.label.toLowerCase()} about $${usd(first.estimate ?? first.low)} (estimate, not a quote). Shall I get you a firm offer?`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, routeKey, trip, pax, cat]);

  const copy = async () => {
    if (!shareText) return;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("Copy this text", shareText);
    }
  };

  const requestThis = (r: EstimateRow) => {
    if (dateProblemIdx !== -1) {
      setError(legDateError(dateProblemIdx));
      return;
    }
    const q = new URLSearchParams({ from, to, trip, category: r.key });
    if (multi) {
      q.set(
        "legs",
        JSON.stringify(
          used.map((l) => ({
            from: l.from,
            to: l.to,
            date: l.date || "",
            time: l.time || ""
          }))
        )
      );
    } else {
      if (date) q.set("date", date);
      if (time) q.set("time", time);
    }
    if (pax) q.set("pax", pax);
    router.push(`/agent/requests/new?${q.toString()}`);
  };

  // One amount for the chosen category (prototype cEstimate); the smallest category that seats everyone by default
  const chosen = rows && rows.length ? rows.find((r) => r.key === cat) || rows[0] : null;

  return (
    <div>
      {!embedded && (
        <div className="ph">
          <h1>Price estimate</h1>
        </div>
      )}
      <div className={embedded ? "est-embedded" : "grid2"}>
        <div className="card">
          {!multi ? (
            <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <label className="f">From</label>
                <CuratorAirportInput value={from} onChange={(code, a) => updateLeg(0, { from: code, fromAp: a || null })} />
              </div>
              <div>
                <label className="f">To</label>
                <CuratorAirportInput value={to} onChange={(code, a) => updateLeg(0, { to: code, toAp: a || null })} />
              </div>
              <div>
                <label className="f">Date</label>
                <input
                  type="date"
                  min={today}
                  value={date}
                  onChange={(e) => updateLeg(0, { date: e.target.value })}
                  className="in"
                  style={legDateError(0) ? { borderColor: "#b91c1c" } : undefined}
                />
                {legDateError(0) && <div style={{ fontSize: 12, color: "#fca5a5", marginTop: 4 }}>{legDateError(0)}</div>}
              </div>
              <div>
                <label className="f">Departure time (local)</label>
                <input type="time" value={time} onChange={(e) => updateLeg(0, { time: e.target.value })} className="in" />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <label className="f">Passengers</label>
                <input type="number" min={1} max={19} value={pax} onChange={(e) => setPax(e.target.value)} className="in" />
              </div>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {legs.map((l, i) => {
                const prevDate = i > 0 ? legs[i - 1]?.date : "";
                const minDate = prevDate && prevDate > today ? prevDate : today;
                const dErr = legDateError(i);
                return (
                  <div key={i} className="card" style={{ padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
                      <strong style={{ fontSize: 13 }}>Leg {i + 1}</strong>
                      {legs.length > 2 && (
                        <span className="link" onClick={() => setLegs((prev) => prev.filter((_, j) => j !== i))}>
                          Remove
                        </span>
                      )}
                    </div>
                    <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <div>
                        <label className="f">From</label>
                        <CuratorAirportInput value={l.from} onChange={(code, a) => updateLeg(i, { from: code, fromAp: a || null })} />
                      </div>
                      <div>
                        <label className="f">To</label>
                        <CuratorAirportInput value={l.to} onChange={(code, a) => updateLeg(i, { to: code, toAp: a || null })} />
                      </div>
                      <div>
                        <label className="f">Date</label>
                        <input
                          type="date"
                          min={minDate}
                          value={l.date}
                          onChange={(e) => updateLeg(i, { date: e.target.value })}
                          className="in"
                          style={dErr ? { borderColor: "#b91c1c" } : undefined}
                        />
                      </div>
                      <div>
                        <label className="f">Departure time (local)</label>
                        <input type="time" value={l.time} onChange={(e) => updateLeg(i, { time: e.target.value })} className="in" />
                      </div>
                    </div>
                    {dErr && <div style={{ fontSize: 12, color: "#fca5a5", marginTop: 6 }}>{dErr}</div>}
                  </div>
                );
              })}
              {legs.length < MAX_LEGS && (
                <div>
                  <button type="button" className="btn" onClick={() => setLegs((prev) => [...prev, emptyLeg()])}>
                    + Add leg
                  </button>
                </div>
              )}
              <div>
                <label className="f">Passengers</label>
                <input type="number" min={1} max={19} value={pax} onChange={(e) => setPax(e.target.value)} className="in" />
              </div>
            </div>
          )}
          <div className="row" style={{ marginTop: 10 }}>
            <span>Category</span>
            <span>
              {rows && rows.length ? (
                <select className="in" style={{ width: "auto" }} value={chosen?.key || ""} onChange={(e) => setCat(e.target.value)}>
                  {rows.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label} · {r.seats} seats
                    </option>
                  ))}
                </select>
              ) : (
                <span className="mu">{multi ? "Pick every airport" : "Pick both airports"}</span>
              )}
            </span>
          </div>
          <div className="row">
            <span>Trip</span>
            <span>
              <select className="in" style={{ width: "auto" }} value={trip} onChange={(e) => changeTrip(e.target.value as TripKind)} data-plain>
                <option value="one_way">One way</option>
                <option value="return">Round trip · back the same day</option>
                <option value="multi_leg">Multi-leg</option>
              </select>
            </span>
          </div>
        </div>

        <div className="card">
          <h2>Estimated client price</h2>
          {!chosen ? (
            <p className="s">
              {sameLegIdx !== -1
                ? `Leg ${sameLegIdx + 1} starts and ends at the same airport. Pick a different one.`
                : error
                ? error
                : loading
                ? "Working out the estimate…"
                : rows && rows.length === 0
                ? `No category seats ${pax} passengers. Ask the desk for a larger aircraft.`
                : multi
                ? "Pick every airport to see the estimate."
                : "Pick both airports to see the estimate."}
            </p>
          ) : (
            <>
              {/* Always the range; the most likely figure under it */}
              <div style={{ fontSize: 28, fontWeight: 600 }}>
                {chosen.low !== undefined && chosen.high !== undefined && chosen.high > chosen.low ? `$ ${usd(chosen.low)} – ${usd(chosen.high)}` : `$ ${usd(chosen.estimate ?? chosen.low)}`}
              </div>
              {chosen.estimate !== undefined && chosen.high > chosen.low ? <div className="mu">Most likely about $ {usd(chosen.estimate)}</div> : null}
              <div className="s">
                {[
                  chosen.label,
                  multi ? `multi-leg · ${used.length} legs` : trip === "return" ? "round trip" : "one way",
                  pax ? `${pax} pax` : "",
                  multi ? (chosen.totalFlyingTime ? `${chosen.totalFlyingTime} flying in all` : "") : chosen.flyingTime ? `${chosen.flyingTime} each way` : ""
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {multi && chosen.legTimes && chosen.legTimes.length === used.length && (
                <div style={{ marginTop: 8 }}>
                  {chosen.legTimes.map((t, i) => (
                    <div key={i} className="row">
                      <span className="s">
                        {cityOf(used[i].fromAp, used[i].from)} → {cityOf(used[i].toAp, used[i].to)}
                      </span>
                      <span className="s">{t}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="mu" style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
                An estimate from public market data, not a quote. Your own mark-up is added when the desk quotes. Valid for orientation only.
                {placeholders ? " Indicative range from market rates until the desk fills in its rate table." : ""}
              </div>
              {dateProblemIdx !== -1 && (
                <div style={{ fontSize: 13, color: "#fca5a5", marginTop: 8 }}>{legDateError(dateProblemIdx)}</div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, gap: 10 }}>
                <span className="link" onClick={copy}>
                  {copied ? "Copied" : "Copy for WhatsApp"}
                </span>
                {embedded ? (
                  onUseCategory && (
                    <button type="button" className="btn" onClick={() => onUseCategory(chosen.key, chosen.label)}>
                      Use {chosen.label.toLowerCase()} in this request
                    </button>
                  )
                ) : (
                  <button type="button" className="btn p" onClick={() => requestThis(chosen)} disabled={dateProblemIdx !== -1}>
                    Turn into a request
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <p className="mu">{embedded ? "Each estimate uses no tokens." : "Each estimate uses no tokens. Turning it into a request uses 1 token, as usual."}</p>
    </div>
  );
}
