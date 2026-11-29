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
}

const usd = (n: number) => n.toLocaleString("en-US");
const cityOf = (a?: Airport | null, code?: string) => (a ? (a.city || a.name || code || "").split(/[\/,(]/)[0].trim() : code || "");

export default function AgentPriceEstimateView() {
  const router = useRouter();
  const params = useSearchParams();
  const [from, setFrom] = useState(params?.get("from") || "");
  const [to, setTo] = useState(params?.get("to") || "");
  const [fromAp, setFromAp] = useState<Airport | null>(null);
  const [toAp, setToAp] = useState<Airport | null>(null);
  const [date, setDate] = useState(params?.get("date") || "");
  const [pax, setPax] = useState(params?.get("pax") || "");
  const [trip, setTrip] = useState<"return" | "one_way">(params?.get("trip") === "one_way" ? "one_way" : "return");
  const [rows, setRows] = useState<EstimateRow[] | null>(null);
  const [placeholders, setPlaceholders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [cat, setCat] = useState<string>(params?.get("category") || "");
  const [airports] = useAirportDirectory();

  // Airports given in the link (e.g. from "Request this" or a shared estimate)
  useEffect(() => {
    if (from && !fromAp) setFromAp(airports.find((a) => a.icao === from) || null);
    if (to && !toAp) setToAp(airports.find((a) => a.icao === to) || null);
  }, [airports, from, to, fromAp, toAp]);

  // Estimate as soon as both airports are known (no tokens are used)
  useEffect(() => {
    if (!from || !to || from === to) {
      setRows(null);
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
  }, [from, to, fromAp, toAp, pax, trip, date]);

  const shareText = useMemo(() => {
    if (!rows || !rows.length) return "";
    const first = rows[0];
    const route = `${cityOf(fromAp, from)}–${cityOf(toAp, to)}${trip === "return" ? " return" : ""}`;
    return `${route}${pax ? `, ${pax} pax` : ""}, ${first.label.toLowerCase()} about $${usd(first.estimate ?? first.low)} (estimate, not a quote). Shall I get you a firm offer?`;
  }, [rows, fromAp, toAp, from, to, trip, pax]);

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
              <CuratorAirportInput
                value={from}
                onChange={(code, a) => {
                  setFrom(code);
                  setFromAp(a || null);
                }}
              />
            </div>
            <div>
              <label className="f">To</label>
              <CuratorAirportInput
                value={to}
                onChange={(code, a) => {
                  setTo(code);
                  setToAp(a || null);
                }}
              />
            </div>
            <div>
              <label className="f">Date</label>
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
                <span className="mu">Pick both airports</span>
              )}
            </span>
          </div>
          <div className="row">
            <span>Round trip</span>
            <span>
              <select className="in" style={{ width: "auto" }} value={trip} onChange={(e) => setTrip(e.target.value as "return" | "one_way")}>
                <option value="return">Yes · back the same day</option>
                <option value="one_way">No · one way</option>
              </select>
            </span>
          </div>
        </div>

        <div className="card">
          <h2>Estimated client price</h2>
          {!chosen ? (
            <p className="s">{error ? error : loading ? "Working out the estimate…" : rows && rows.length === 0 ? `No category seats ${pax} passengers. Ask the desk for a larger aircraft.` : "Pick both airports to see the estimate."}</p>
          ) : (
            <>
              <div style={{ fontSize: 28, fontWeight: 600 }}>{chosen.estimate !== undefined ? `$ ${usd(chosen.estimate)}` : `$ ${usd(chosen.low)} – ${usd(chosen.high)}`}</div>
              <div className="s">
                {[chosen.label, trip === "return" ? "round trip" : "one way", pax ? `${pax} pax` : "", chosen.flyingTime ? `${chosen.flyingTime} each way` : ""].filter(Boolean).join(" · ")}
              </div>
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
