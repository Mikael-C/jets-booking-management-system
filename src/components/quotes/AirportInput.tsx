"use client";

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useAirportDirectory } from "@/lib/airportDirectory";
import { rankAirports } from "@/lib/airportSearch";

/**
 * Quote builder airport field (prototype step 2): a plain input showing "LOWW Vienna".
 * Type a city, a name, an ICAO or IATA code; pick from the list. Escape or a click outside closes it.
 */
export default function AirportInput({
  value,
  onPick,
  placeholder = "City or ICAO",
  invalid
}: {
  value: any;
  onPick: (airport: any) => void;
  placeholder?: string;
  invalid?: boolean;
}) {
  const [airports, , loaded] = useAirportDirectory();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const box = useRef<HTMLDivElement>(null);
  const label = value?.icao ? `${value.icao} ${value.city || value.name || ""}`.trim() : "";

  const hits = useMemo(() => (dq.trim() ? rankAirports(airports, dq, true).slice(0, 8) : []), [airports, dq]);

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);

  const pick = (a: any) => {
    onPick(a);
    setOpen(false);
    setQ("");
  };

  return (
    <div ref={box} style={{ position: "relative" }}>
      <input
        className="in"
        placeholder={loaded ? placeholder : "Loading airports…"}
        value={open ? q : label}
        title={value?.name ? `${value.icao} · ${value.name}` : undefined}
        style={invalid ? { borderColor: "#c9473e" } : undefined}
        onFocus={() => {
          setOpen(true);
          setQ("");
        }}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" && hits[0]) {
            e.preventDefault();
            pick(hits[0]);
          }
        }}
      />
      {open && q.trim() && (
        <div
          style={{
            position: "absolute",
            zIndex: 40,
            top: "calc(100% + 4px)",
            left: 0,
            minWidth: 280,
            background: "#fff",
            border: "1px solid var(--line)",
            borderRadius: 10,
            boxShadow: "0 10px 30px rgba(15,26,38,.12)",
            padding: 4
          }}
        >
          {hits.length === 0 ? (
            <div className="mu" style={{ padding: "8px 10px" }}>
              No airport matches “{q}”
            </div>
          ) : (
            hits.map((a: any) => (
              <div
                key={a.icao}
                role="option"
                aria-selected={a.icao === value?.icao}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(a);
                }}
                style={{ padding: "7px 10px", borderRadius: 8, cursor: "pointer", display: "flex", gap: 10, alignItems: "baseline" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "#f1f3f5")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "")}
              >
                <span className="m" style={{ fontWeight: 500 }}>
                  {a.icao}
                </span>
                <span style={{ flex: 1 }}>{a.city || a.name}</span>
                <span className="mu">{[a.iata, a.country].filter(Boolean).join(" · ")}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
