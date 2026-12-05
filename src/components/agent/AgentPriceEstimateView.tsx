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
  publicRate?: number;
  markup?: number;
  markupPct?: number;
  estimate?: number;
  totalFlyingTime?: string;
  legTimes?: string[];
}

type TripKind = "return" | "one_way" | "multi_leg";
interface Stop {
  code: string;
  ap: Airport | null;
}
const MAX_LEGS = 12;

const usd = (n: number) => n.toLocaleString("en-US");
const cityOf = (a?: Airport | null, code?: string) => (a ? (a.city || a.name || code || "").split(/[\/,(]/)[0].trim() : code || "");

export default function AgentPriceEstimateView() {
  const router = useRouter();
  const params = useSearchParams();
  // Stops in flying order: From, To, then (multi-leg) every next airport
  const [stops, setStops] = useState<Stop[]>(() => {
    const route = (params?.get("route") || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
    if (params?.get("trip") === "multi_leg" && route.length >= 3) return route.slice(0, MAX_LEGS + 1).map((code) => ({ code, ap: null }));
    return [
      { code: params?.get("from") || "", ap: null },
      { code: params?.get("to") || "", ap: null }
    ];
  });
  const [date, setDate] = useState(params?.get("date") || "");
  const [pax, setPax] = useState(params?.get("pax") || "");
  const [trip, setTrip] = useState<TripKind>(() => {
    const t = params?.get("trip");
    return t === "one_way" ? "one_way" : t === "multi_leg" ? "multi_leg" : "return";
  });
  const from = stops[0]?.code || "";
  const to = stops[1]?.code || "";
  const fromAp = stops[0]?.ap || null;
  const toAp = stops[1]?.ap || null;
  const multi = trip === "multi_leg";
  const setStop = (i: number, code: string, ap?: Airport) => setStops((prev) => prev.map((st, j) => (j === i ? { code, ap: ap || null } : st)));
  const changeTrip = (t: TripKind) => {
    setTrip(t);
    if (t === "multi_leg") setStops((prev) => (prev.length >= 3 ? prev : [...prev, { code: "", ap: null }]));
    else setStops((prev) => prev.slice(0, 2));
  };
  const [rows, setRows] = useState<EstimateRow[] | null>(null);
  const [placeholders, setPlaceholders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [cat, setCat] = useState<string>(params?.get("category") || "");
  const [airports] = useAirportDirectory();

  // Airports given in the link (e.g. from "Request this" or a shared estimate)
  useEffect(() => {
    if (!stops.some((st) => st.code && !st.ap)) return;
    setStops((prev) => {
      let changed = false;
      const next = prev.map((st) => {
        if (!st.code || st.ap) return st;
        const ap = airports.find((a) => a.icao === st.code) || null;
        if (ap) changed = true;
        return ap ? { ...st, ap } : st;
      });
      return changed ? next : prev;
    });
  }, [airports, stops]);

  // What is still missing before an estimate can be worked out
  const used = multi ? stops : stops.slice(0, 2);
  const missing = used.findIndex((st) => !st.code);
  const sameAsPrevious = used.findIndex((st, i) => i > 0 && st.code && st.code === used[i - 1].code);
  const routeKey = used.map((st) => `${st.code}:${st.ap?.coordinates?.lat ?? ""},${st.ap?.coordinates?.lng ?? ""}`).join("|");

  // Estimate as soon as every airport is known (no tokens are used)
  useEffect(() => {
    if (missing !== -1 || sameAsPrevious !== -1) {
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
          stops: multi ? JSON.stringify(used.map((st) => ({ code: st.code, lat: st.ap?.coordinates?.lat, lng: st.ap?.coordinates?.lng }))) : undefined,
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
  }, [routeKey, missing, sameAsPrevious, multi, pax, trip, date]);

  const shareText = useMemo(() => {
    if (!rows || !rows.length) return "";
    const first = rows[0];
    const route = multi
      ? used.map((st) => cityOf(st.ap, st.code)).join("–")
      : `${cityOf(fromAp, from)}–${cityOf(toAp, to)}${trip === "return" ? " return" : ""}`;
    return `${route}${pax ? `, ${pax} pax` : ""}, ${first.label.toLowerCase()} about $${usd(first.estimate ?? first.low)} (estimate, not a quote). Shall I get you a firm offer?`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, routeKey, trip, pax]);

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
    const q = new URLSearchParams({ from, to, trip, category: r.key });
    if (multi) q.set("route", used.map((st) => st.code).join(","));
    if (date) q.set("date", date);
    if (pax) q.set("pax", pax);
    router.push(`/agent/requests/new?${q.toString()}`);
  };

  // One amount for the chosen category (prototype cEstimate); the smallest category that seats everyone by default
  const chosen = rows && rows.length ? rows.find((r) => r.key === cat) || rows[0] : null;

  return (
    <div>
      <div className="ph">
        <h1>Price estimate</h1>
      </div>
      <div className="grid2">
        <div className="card">
          <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>
              <label className="f">From</label>
              <CuratorAirportInput value={from} onChange={(code, a) => setStop(0, code, a)} />
            </div>
            <div>
              <label className="f">To</label>
              <CuratorAirportInput value={to} onChange={(code, a) => setStop(1, code, a)} />
            </div>
            {multi &&
              stops.slice(2).map((st, k) => {
                const i = k + 2;
                return (
                  <div key={i} style={{ gridColumn: "1 / -1" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                      <label className="f">
                        Then to · leg {i}
                      </label>
                      {stops.length > 3 && (
                        <span className="link" onClick={() => setStops((prev) => prev.filter((_, j) => j !== i))}>
                          Remove
                        </span>
                      )}
                    </div>
                    <CuratorAirportInput value={st.code} onChange={(code, a) => setStop(i, code, a)} />
                  </div>
                );
              })}
            {multi && stops.length < MAX_LEGS + 1 && (
              <div style={{ gridColumn: "1 / -1" }}>
                <button type="button" className="btn" onClick={() => setStops((prev) => [...prev, { code: "", ap: null }])}>
                  + Add leg
                </button>
              </div>
            )}
            <div>
              <label className="f">{multi ? "Date of the first flight" : "Date"}</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="in" />
            </div>
            <div>
              <label className="f">Passengers</label>
              <input type="number" min={1} max={19} value={pax} onChange={(e) => setPax(e.target.value)} className="in" />
            </div>
          </div>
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
                <option value="return">Round trip · back the same day</option>
                <option value="one_way">One way</option>
                <option value="multi_leg">Multi-leg</option>
              </select>
            </span>
          </div>
        </div>

        <div className="card">
          <h2>Estimated client price</h2>
          {!chosen ? (
            <p className="s">
              {sameAsPrevious !== -1
                ? `Leg ${sameAsPrevious} starts and ends at the same airport. Pick a different one.`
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
              <div style={{ fontSize: 28, fontWeight: 600 }}>{chosen.estimate !== undefined ? `$ ${usd(chosen.estimate)}` : `$ ${usd(chosen.low)} – ${usd(chosen.high)}`}</div>
              <div className="s">
                {[
                  chosen.label,
                  multi ? `multi-leg · ${used.length - 1} legs` : trip === "return" ? "round trip" : "one way",
                  pax ? `${pax} pax` : "",
                  multi ? (chosen.totalFlyingTime ? `${chosen.totalFlyingTime} flying in all` : "") : chosen.flyingTime ? `${chosen.flyingTime} each way` : ""
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {multi && chosen.legTimes && chosen.legTimes.length === used.length - 1 && (
                <div style={{ marginTop: 8 }}>
                  {chosen.legTimes.map((t, i) => (
                    <div key={i} className="row">
                      <span className="s">
                        {cityOf(used[i].ap, used[i].code)} → {cityOf(used[i + 1].ap, used[i + 1].code)}
                      </span>
                      <span className="s">{t}</span>
                    </div>
                  ))}
                </div>
              )}
              {chosen.estimate !== undefined && (
                <>
                  <div className="row" style={{ marginTop: 10 }}>
                    <span className="s">Public market rate</span>
                    <span>$ {usd(chosen.publicRate || 0)}</span>
                  </div>
                  <div className="row">
                    <span className="s">OrbAero mark-up {chosen.markupPct} %</span>
                    <span>$ {usd(chosen.markup || 0)}</span>
                  </div>
                </>
              )}
              <div className="mu" style={{ marginTop: 8 }}>
                An estimate from public market data, not a quote. Your own mark-up is added when the desk quotes. Valid for orientation only.
                {placeholders ? " Shown as a range until the rate table is filled in Settings." : ""}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, gap: 10 }}>
                <span className="link" onClick={copy}>
                  {copied ? "Copied" : "Copy for WhatsApp"}
                </span>
                <button type="button" className="btn p" onClick={() => requestThis(chosen)}>
                  Turn into a request
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      <p className="mu">Each estimate uses no tokens. Turning it into a request uses 1 token, as usual.</p>
    </div>
  );
}
