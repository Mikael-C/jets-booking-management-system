"use client";

import React, { useDeferredValue, useEffect, useMemo, useState } from "react";
import TablePager, { usePagedRows } from "@/components/ui/TablePager";
import { useAviation } from "@/lib/aviationContext";
import { getAirportDirectoryMeta, saveAirportRecord, useAirportDirectory, verifyAirportRecord } from "@/lib/airportDirectory";
import { rankAirports } from "@/lib/airportSearch";
import { toast } from "@/components/ui/Toaster";
import { Airport, FboOption } from "@/types/aviation";

interface AirportsViewProps {
  selectedAirportIcao?: string;
}

type TypeFilter = "all" | "airports" | "small" | "heliports" | "seaplane" | "fbos";

const TYPE_PILLS: [TypeFilter, string][] = [
  ["all", "All"],
  ["airports", "Airports"],
  ["small", "Small airfields"],
  ["heliports", "Heliports"],
  ["seaplane", "Seaplane bases"],
  ["fbos", "With FBOs"],
];

const REGIONS: [string, string][] = [
  ["all", "All regions"],
  ["europe", "Europe"],
  ["north_america", "North America"],
  ["americas", "South America"],
  ["middle_east", "Middle East"],
  ["africa", "Africa"],
  ["asia", "Asia"],
  ["asia_pacific", "Oceania"],
  ["antarctica", "Antarctica"],
];

const DESK_ROLES = ["super_admin", "admin", "operations"];

const isAirport = (a: Airport) => a.size === "large" || a.size === "medium" || (a.type === "airport" && !a.size) || a.type === "international" || a.type === "fbo" || a.type === "dedicated";
const matchesType = (a: Airport, t: TypeFilter) => {
  if (t === "all") return true;
  if (t === "airports") return isAirport(a);
  if (t === "small") return a.size === "small" || a.type === "airstrip" || a.type === "altiport" || a.type === "private";
  if (t === "heliports") return a.type === "heliport";
  if (t === "seaplane") return a.type === "seaplane_base";
  return (a.fbos?.length || 0) > 0;
};
const rankOf = (a: Airport) => ((a.fbos?.length || 0) > 0 ? 0 : a.size === "large" ? 1 : a.size === "medium" ? 2 : isAirport(a) ? 2 : a.size === "small" ? 3 : 4);
const typeText = (a: Airport) => a.typeLabel || (a.type ? a.type.replace(/_/g, " ") : "Airport");
const fmtDate = (d?: string) => {
  if (!d) return "";
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};
const pill = (on: boolean) =>
  `px-3 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
    on ? "bg-[#111827] text-white" : "bg-white border border-gray-200 text-gray-700 hover:bg-gray-50"
  }`;
const inCls = "w-full bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs text-gray-900 focus:outline-none focus:border-gray-400";
const lbl = "text-[12px] font-semibold text-gray-400 uppercase tracking-wider mb-1";

export default function AirportsView({ selectedAirportIcao }: AirportsViewProps = {}) {
  const [airports, , loaded] = useAirportDirectory();
  const { role } = useAviation();
  const canEdit = DESK_ROLES.includes(String(role));

  const [activeIcao, setActiveIcao] = useState<string | null>(selectedAirportIcao ? selectedAirportIcao.toUpperCase() : null);
  const [searchQuery, setSearchQuery] = useState("");
  const query = useDeferredValue(searchQuery);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [region, setRegion] = useState("all");
  const [country, setCountry] = useState("all");

  useEffect(() => {
    if (selectedAirportIcao) setActiveIcao(selectedAirportIcao.toUpperCase());
  }, [selectedAirportIcao]);

  // Browser back / forward between the list and an airport
  useEffect(() => {
    const onPop = () => {
      const m = window.location.pathname.match(/^\/airports\/([^/]+)/);
      setActiveIcao(m ? decodeURIComponent(m[1]).toUpperCase() : null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Useful ones first: airports with FBOs, then large, medium, small, the rest
  const sorted = useMemo(() => {
    // The OurAirports file is already in name order; a stable sort by rank keeps it
    const ranked = airports.map((a, i) => ({ a, r: rankOf(a), i }));
    ranked.sort((x, y) => x.r - y.r || x.i - y.i);
    return ranked.map((x) => x.a);
  }, [airports]);

  const counts = useMemo(() => {
    const c: Record<TypeFilter, number> = { all: airports.length, airports: 0, small: 0, heliports: 0, seaplane: 0, fbos: 0 };
    for (const a of airports) {
      (["airports", "small", "heliports", "seaplane", "fbos"] as TypeFilter[]).forEach((t) => {
        if (matchesType(a, t)) c[t] += 1;
      });
    }
    return c;
  }, [airports]);

  const countries = useMemo(() => {
    const s = new Set<string>();
    airports.forEach((a) => a.country && s.add(a.country));
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [airports]);

  const filtered = useMemo(() => {
    const base = query.trim() ? rankAirports(airports, query, true) : sorted;
    if (typeFilter === "all" && region === "all" && country === "all") return base;
    return base.filter(
      (a) => matchesType(a, typeFilter) && (region === "all" || a.region === region) && (country === "all" || a.country === country)
    );
  }, [airports, sorted, query, typeFilter, region, country]);

  const paged = usePagedRows(filtered, 25, JSON.stringify([query, typeFilter, region, country]));

  const activeAirport = useMemo(() => {
    if (!activeIcao) return null;
    const code = activeIcao.toUpperCase();
    return airports.find((a) => a.icao.toUpperCase() === code) || airports.find((a) => (a.iata || "").toUpperCase() === code) || null;
  }, [activeIcao, airports]);

  const openAirport = (a: Airport) => {
    setActiveIcao(a.icao.toUpperCase());
    window.history.pushState(null, "", `/airports/${encodeURIComponent(a.icao)}`);
    window.scrollTo({ top: 0 });
  };
  const backToList = () => {
    setActiveIcao(null);
    window.history.pushState(null, "", `/airports`);
  };

  if (activeIcao) {
    if (!activeAirport) {
      return (
        <div className="space-y-4 max-w-6xl mx-auto pb-12">
          <button onClick={backToList} className="text-xs text-gray-500 hover:text-gray-900">
            ← Airports
          </button>
          <div className="bg-white rounded-xl border border-gray-200 p-6 text-sm text-gray-700">
            {loaded ? (
              <>No airport with the code <strong>{activeIcao}</strong> is in the directory.</>
            ) : (
              <>Loading {activeIcao}…</>
            )}
          </div>
        </div>
      );
    }
    return <AirportDetail airport={activeAirport} canEdit={canEdit} onBack={backToList} />;
  }

  const meta = getAirportDirectoryMeta();

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-12">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Airports & FBOs</h1>
        <p className="text-xs text-gray-500 mt-1">
          {loaded ? (
            <>
              {airports.length.toLocaleString("en-GB")} airports, airfields and heliports from OurAirports
              {meta.importedAt ? ` · data from ${fmtDate(meta.importedAt)}` : ""} · {counts.fbos.toLocaleString("en-GB")} with FBOs on file
            </>
          ) : (
            "Loading the full airport list…"
          )}
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="search"
            placeholder="Search ICAO, IATA, airport, city, country or FBO…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3.5 py-1.5 text-xs text-gray-900 placeholder-gray-400 w-full sm:w-80 focus:outline-none focus:border-gray-400 shadow-sm"
          />
          <select value={region} onChange={(e) => setRegion(e.target.value)} className="bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs text-gray-800 shadow-sm">
            {REGIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <select value={country} onChange={(e) => setCountry(e.target.value)} className="bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs text-gray-800 shadow-sm max-w-[220px]">
            <option value="all">All countries</option>
            {countries.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {(searchQuery || region !== "all" || country !== "all" || typeFilter !== "all") && (
            <button
              type="button"
              className="text-xs text-blue-600 hover:underline"
              onClick={() => {
                setSearchQuery("");
                setRegion("all");
                setCountry("all");
                setTypeFilter("all");
              }}
            >
              Clear
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {TYPE_PILLS.map(([v, l]) => (
            <button key={v} type="button" onClick={() => setTypeFilter(v)} className={pill(typeFilter === v)}>
              {l} {loaded ? counts[v].toLocaleString("en-GB") : ""}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table id="airports-table" className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-gray-100 text-gray-400 text-[12px] uppercase tracking-wider">
                <th className="py-3 px-4 font-semibold">Code</th>
                <th className="py-3 px-4 font-semibold">Name</th>
                <th className="py-3 px-4 font-semibold">City / country</th>
                <th className="py-3 px-4 font-semibold">Type</th>
                <th className="py-3 px-4 font-semibold">Longest runway</th>
                <th className="py-3 px-4 text-center font-semibold">FBOs</th>
                <th className="py-3 px-4" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {paged.pageRows.map((a) => (
                <tr key={`${a.id}-${a.icao}`} onClick={() => openAirport(a)} className="hover:bg-gray-50/70 transition-colors cursor-pointer group">
                  <td className="py-3 px-4 font-mono font-bold text-gray-900 group-hover:text-blue-600 whitespace-nowrap">
                    {a.icao} {a.iata && <span className="text-gray-400 font-normal">({a.iata})</span>}
                  </td>
                  <td className="py-3 px-4 font-medium text-gray-900 min-w-[180px]">{a.name}</td>
                  <td className="py-3 px-4 text-gray-700 min-w-[140px]">{[a.city, a.country].filter((x, i, arr) => x && arr.indexOf(x) === i).join(", ")}</td>
                  <td className="py-3 px-4 text-gray-600 whitespace-nowrap">{typeText(a)}</td>
                  <td className="py-3 px-4 text-gray-600 font-mono whitespace-nowrap">
                    {a.longestRunwayMeters ? `${a.longestRunwayMeters.toLocaleString("en-GB")} m` : "—"}
                  </td>
                  <td className="py-3 px-4 text-center font-mono font-medium text-gray-900">{a.fbos?.length || <span className="text-gray-300">—</span>}</td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <span className="text-blue-600 group-hover:underline font-medium">Open</span>
                  </td>
                </tr>
              ))}
              {paged.pageRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-gray-500">
                    {loaded ? "No airport matches. Try the ICAO or IATA code, or clear the filters." : "Loading…"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[12px] text-gray-400 border-t border-gray-100">
          <span>{filtered.length.toLocaleString("en-GB")} shown</span>
          <span>Airport data: OurAirports open data · FBOs: Orbelo desk</span>
        </div>
        <TablePager {...paged} label="airports" scrollToId="airports-table" />
      </div>
    </div>
  );
}

// ============================================================
// One airport
// ============================================================

const blankFbo = (): FboOption => ({ id: "", name: "", phone: "", email: "", vhfFrequency: "", address: "", operatingHours: "", notes: "" });

function AirportDetail({ airport, canEdit, onBack }: { airport: Airport; canEdit: boolean; onBack: () => void }) {
  const { bookings } = useAviation();
  const icao = airport.icao.toUpperCase();
  const [saving, setSaving] = useState(false);
  const [editingOps, setEditingOps] = useState(false);
  const [ops, setOps] = useState({ operatingHours: "", customsHours: "", extensionPossibilities: "", slots: "" });
  const [newRestriction, setNewRestriction] = useState("");
  const [fboDraft, setFboDraft] = useState<FboOption | null>(null);
  const [fboIndex, setFboIndex] = useState<number>(-1);
  const [fboError, setFboError] = useState("");
  const [notesDraft, setNotesDraft] = useState<string | null>(null);

  useEffect(() => {
    setEditingOps(false);
    setFboDraft(null);
    setNotesDraft(null);
  }, [icao]);

  const fbos = airport.fbos || [];
  const restrictions = airport.restrictions || [];
  const log = (airport.updateLog || []).slice().reverse();

  const used = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const trips = (bookings || []).filter(
      (b: any) => !b.isCancelled && (b.legs || []).some((l: any) => l && !l.isCancelled && (l.origin?.icao === icao || l.destination?.icao === icao))
    );
    let next: { label: string; date: string } | null = null;
    for (const b of trips as any[]) {
      for (const l of b.legs || []) {
        if (!l || l.isCancelled || !(l.origin?.icao === icao || l.destination?.icao === icao)) continue;
        if (l.flightDate >= today && (!next || l.flightDate < next.date)) next = { label: b.tripNumber || b.tripId || b.id, date: l.flightDate };
      }
    }
    return { count: trips.length, next };
  }, [bookings, icao]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setSaving(true);
    try {
      await fn();
      toast(ok);
      return true;
    } catch (err: any) {
      toast(err?.message || "It could not be saved. Check the connection and try again.", "error");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const startOps = () => {
    setOps({
      operatingHours: airport.operatingHours || "",
      customsHours: airport.customsHours || "",
      extensionPossibilities: airport.extensionPossibilities || "",
      slots: typeof airport.slotsRequired === "boolean" ? (airport.slotsRequired ? "yes" : "no") : "",
    });
    setEditingOps(true);
  };
  const saveOps = async () => {
    const ok = await run(
      () =>
        saveAirportRecord(icao, {
          operatingHours: ops.operatingHours,
          customsHours: ops.customsHours,
          extensionPossibilities: ops.extensionPossibilities,
          ...(ops.slots ? { slotsRequired: ops.slots === "yes" } : {}),
          logText: "Operating details updated",
        }),
      "Operating details saved"
    );
    if (ok) setEditingOps(false);
  };

  const saveRestrictions = (next: string[], text: string) => run(() => saveAirportRecord(icao, { restrictions: next, logText: text }), "Restrictions saved");

  const openFbo = (i: number) => {
    setFboIndex(i);
    setFboDraft(i >= 0 ? { ...blankFbo(), ...fbos[i] } : blankFbo());
    setFboError("");
  };
  const saveFbo = async () => {
    if (!fboDraft) return;
    const name = fboDraft.name.trim();
    if (!name) return setFboError("The FBO needs a name.");
    if (fboDraft.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fboDraft.email.trim())) return setFboError("The email address doesn't look right.");
    if (fbos.some((f, i) => i !== fboIndex && f.name.trim().toLowerCase() === name.toLowerCase())) return setFboError(`${name} is already listed here.`);
    const clean: FboOption = {
      ...fboDraft,
      id: fboDraft.id || `${icao.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}-${Date.now().toString(36)}`,
      name,
      phone: (fboDraft.phone || "").trim(),
      email: (fboDraft.email || "").trim(),
      verifiedAt: new Date().toISOString(),
    };
    const next = fboIndex >= 0 ? fbos.map((f, i) => (i === fboIndex ? clean : f)) : [...fbos, clean];
    const ok = await run(() => saveAirportRecord(icao, { fbos: next, logText: `${name} ${fboIndex >= 0 ? "updated" : "added"}` }), fboIndex >= 0 ? "FBO updated" : "FBO added");
    if (ok) setFboDraft(null);
  };
  const removeFbo = async (i: number) => {
    const f = fbos[i];
    if (!f || !window.confirm(`Remove ${f.name} from ${icao}?`)) return;
    await run(() => saveAirportRecord(icao, { fbos: fbos.filter((_, j) => j !== i), logText: `${f.name} removed` }), "FBO removed");
  };

  const mapsUrl = airport.coordinates
    ? `https://www.google.com/maps/search/?api=1&query=${airport.coordinates.lat},${airport.coordinates.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${airport.name} ${airport.country}`)}`;

  const facts: [string, React.ReactNode][] = [
    ["Type", typeText(airport)],
    ["City", [airport.city, airport.country].filter((x, i, arr) => x && arr.indexOf(x) === i).join(", ") || "—"],
    ["IATA", airport.iata || "—"],
    ["Elevation", airport.elevation || "—"],
    [
      "Longest runway",
      airport.longestRunwayMeters
        ? `${airport.longestRunwayMeters.toLocaleString("en-GB")} m / ${Math.round(airport.longestRunwayMeters / 0.3048).toLocaleString("en-GB")} ft${
            airport.runwaySurface ? ` · ${airport.runwaySurface}` : ""
          }${airport.runwayLit ? " · lit" : ""}`
        : airport.runwayLength || "—",
    ],
    ["Runways", airport.runwayCount ? String(airport.runwayCount) : "—"],
    ["Scheduled flights", airport.scheduledService ? "Yes" : "No"],
    ["Coordinates", airport.coordinates ? `${airport.coordinates.lat.toFixed(4)}, ${airport.coordinates.lng.toFixed(4)}` : "—"],
  ];

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      <div className="flex items-center gap-1.5 text-xs text-gray-500 font-medium">
        <button onClick={onBack} className="hover:text-gray-900 transition-colors">
          Airports
        </button>
        <span>/</span>
        <span className="text-gray-800">{icao}</span>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight break-words">
            {icao} · {airport.name} {airport.iata && <span className="text-gray-500 font-normal uppercase">{airport.iata}</span>}
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            {typeText(airport)} · {[airport.city, airport.country].filter((x, i, arr) => x && arr.indexOf(x) === i).join(", ")}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <a href={mapsUrl} target="_blank" rel="noreferrer" className="bg-white border border-gray-200 text-gray-800 hover:bg-gray-50 text-xs font-semibold px-4 py-1.5 rounded-lg shadow-sm">
            Open in Google Maps
          </a>
          {canEdit && (
            <button
              disabled={saving}
              onClick={() => {
                const text = window.prompt("What did you confirm on the call?", "Hours and FBOs confirmed by phone");
                if (text !== null) run(() => verifyAirportRecord(icao, text.trim() || undefined), "Verification logged");
              }}
              className="bg-[#111827] text-white hover:bg-gray-800 text-xs font-semibold px-4 py-1.5 rounded-lg shadow-sm disabled:opacity-50"
            >
              Update after call
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6 min-w-0">
          {/* FBOs */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-gray-900">FBOs at {icao}</h2>
              {canEdit && !fboDraft && (
                <button onClick={() => openFbo(-1)} className="text-xs font-semibold text-blue-600 hover:underline">
                  + Add FBO
                </button>
              )}
            </div>

            {fbos.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-gray-100 text-gray-400 text-[12px] uppercase tracking-wider">
                      <th className="py-2.5 font-semibold pr-3">FBO</th>
                      <th className="py-2.5 font-semibold pr-3">Hours</th>
                      <th className="py-2.5 font-semibold pr-3">Phone</th>
                      <th className="py-2.5 font-semibold pr-3">Email</th>
                      <th className="py-2.5 font-semibold pr-3">VHF</th>
                      {canEdit && <th className="py-2.5" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {fbos.map((f, i) => (
                      <tr key={f.id || i} className="align-top">
                        <td className="py-3 pr-3 min-w-[160px]">
                          <div className="font-medium text-gray-900">{f.name}</div>
                          {f.address && <div className="text-gray-500 mt-0.5">{f.address}</div>}
                          {f.notes && <div className="text-gray-400 mt-0.5">{f.notes}</div>}
                        </td>
                        <td className="py-3 pr-3 text-gray-700 whitespace-nowrap">{f.operatingHours || airport.operatingHours || "—"}</td>
                        <td className="py-3 pr-3 text-gray-700 whitespace-nowrap">{f.phone ? <a href={`tel:${f.phone.replace(/\s/g, "")}`} className="hover:underline">{f.phone}</a> : "—"}</td>
                        <td className="py-3 pr-3 text-gray-700">{f.email ? <a href={`mailto:${f.email}`} className="hover:underline break-all">{f.email}</a> : "—"}</td>
                        <td className="py-3 pr-3 text-gray-700 whitespace-nowrap">{f.vhfFrequency || "—"}</td>
                        {canEdit && (
                          <td className="py-3 text-right whitespace-nowrap">
                            <button onClick={() => openFbo(i)} className="text-blue-600 hover:underline mr-3">
                              Edit
                            </button>
                            <button onClick={() => removeFbo(i)} className="text-red-600 hover:underline" disabled={saving}>
                              Remove
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              !fboDraft && (
                <p className="text-xs text-gray-500">
                  No FBO on file for {icao} yet. OurAirports doesn&apos;t list FBOs{canEdit ? ", so add the ones you work with here; they show in quotes and briefs straight away." : "."}
                </p>
              )
            )}

            {fboDraft && (
              <div className="rounded-lg border border-gray-200 bg-gray-50/60 p-4 space-y-3">
                <div className="text-xs font-semibold text-gray-800">{fboIndex >= 0 ? `Edit ${fbos[fboIndex]?.name}` : "New FBO"}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {(
                    [
                      ["name", "Name *", "e.g. Jet Aviation"],
                      ["operatingHours", "Hours", "e.g. H24 or 06:00–22:00 LT"],
                      ["phone", "Phone", "+41 …"],
                      ["email", "Email", "ops@…"],
                      ["vhfFrequency", "VHF", "e.g. 130.650"],
                      ["address", "Address", ""],
                    ] as [keyof FboOption, string, string][]
                  ).map(([k, l, ph]) => (
                    <label key={k} className="block">
                      <div className={lbl}>{l}</div>
                      <input
                        className={inCls}
                        value={String(fboDraft[k] || "")}
                        placeholder={ph}
                        onChange={(e) => {
                          setFboDraft({ ...fboDraft, [k]: e.target.value });
                          setFboError("");
                        }}
                        autoFocus={k === "name"}
                      />
                    </label>
                  ))}
                  <label className="block sm:col-span-2">
                    <div className={lbl}>Handling notes</div>
                    <textarea className={inCls} rows={2} value={fboDraft.notes || ""} onChange={(e) => setFboDraft({ ...fboDraft, notes: e.target.value })} />
                  </label>
                </div>
                {fboError && <div className="text-xs text-red-600">{fboError}</div>}
                <div className="flex justify-end gap-2">
                  <button onClick={() => setFboDraft(null)} className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 bg-white hover:bg-gray-50">
                    Cancel
                  </button>
                  <button onClick={saveFbo} disabled={saving} className="px-3 py-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold disabled:opacity-50">
                    {saving ? "Saving…" : "Save FBO"}
                  </button>
                </div>
              </div>
            )}
            <div className="pt-3 border-t border-gray-100 text-[12px] text-gray-400 leading-relaxed">
              The first FBO is used as the default handling agent on new quotes for this airport.
            </div>
          </div>

          {/* Operating details */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-gray-900">Operating details</h2>
              {canEdit && !editingOps && (
                <button onClick={startOps} className="text-xs font-semibold text-blue-600 hover:underline">
                  Edit
                </button>
              )}
            </div>
            {editingOps ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label>
                  <div className={lbl}>Hours</div>
                  <input className={inCls} value={ops.operatingHours} placeholder="e.g. 06:00–22:00 LT or H24" onChange={(e) => setOps({ ...ops, operatingHours: e.target.value })} />
                </label>
                <label>
                  <div className={lbl}>Customs</div>
                  <input className={inCls} value={ops.customsHours} placeholder="e.g. H24 at the FBOs, on request" onChange={(e) => setOps({ ...ops, customsHours: e.target.value })} />
                </label>
                <label>
                  <div className={lbl}>Extension</div>
                  <input className={inCls} value={ops.extensionPossibilities} placeholder="e.g. on request, 24 h notice" onChange={(e) => setOps({ ...ops, extensionPossibilities: e.target.value })} />
                </label>
                <label>
                  <div className={lbl}>Slots</div>
                  <select className={inCls} value={ops.slots} onChange={(e) => setOps({ ...ops, slots: e.target.value })} data-plain>
                    <option value="">Not known</option>
                    <option value="yes">Required</option>
                    <option value="no">Not required</option>
                  </select>
                </label>
                <div className="sm:col-span-2 flex justify-end gap-2">
                  <button onClick={() => setEditingOps(false)} className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50">
                    Cancel
                  </button>
                  <button onClick={saveOps} disabled={saving} className="px-3 py-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold disabled:opacity-50">
                    {saving ? "Saving…" : "Save"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-y-4 gap-x-6 text-xs">
                {(
                  [
                    ["Hours", airport.operatingHours],
                    ["Customs", airport.customsHours],
                    ["Extension", airport.extensionPossibilities],
                    ["Slots", typeof airport.slotsRequired === "boolean" ? (airport.slotsRequired ? "Required" : "Not required") : ""],
                    ["Last verified", airport.lastVerifiedAt ? `${fmtDate(airport.lastVerifiedAt)}${airport.lastVerifiedBy ? ` · ${airport.lastVerifiedBy}` : ""}` : ""],
                  ] as [string, string | undefined][]
                ).map(([l, v]) => (
                  <div key={l}>
                    <div className={lbl}>{l}</div>
                    <div className={`font-medium ${v ? "text-gray-900" : "text-gray-400"}`}>{v || "Not on file"}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Restrictions */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-3">
            <h2 className="text-sm font-bold text-gray-900">Restrictions and notes</h2>
            {restrictions.length === 0 && <p className="text-xs text-gray-500">None on file.</p>}
            <div className="space-y-2">
              {restrictions.map((r, i) => (
                <div key={i} className="p-3 bg-gray-50 rounded-lg text-xs text-gray-800 font-medium flex items-start justify-between gap-3">
                  <span>{r}</span>
                  {canEdit && (
                    <button
                      className="text-gray-400 hover:text-red-600 flex-shrink-0"
                      aria-label="Remove"
                      disabled={saving}
                      onClick={() => saveRestrictions(restrictions.filter((_, j) => j !== i), "Restriction removed")}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>
            {canEdit && (
              <form
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const t = newRestriction.trim();
                  if (!t) return;
                  const ok = await saveRestrictions([...restrictions, t], "Restriction added");
                  if (ok) setNewRestriction("");
                }}
              >
                <input className={inCls} placeholder="e.g. Night curfew 22:00–06:00, no extensions" value={newRestriction} onChange={(e) => setNewRestriction(e.target.value)} />
                <button type="submit" disabled={saving || !newRestriction.trim()} className="px-3 py-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold disabled:opacity-40 whitespace-nowrap">
                  Add
                </button>
              </form>
            )}
            {(airport.deskNotes || notesDraft !== null || canEdit) && (
              <div className="pt-3 border-t border-gray-100">
                <div className={lbl}>Desk notes</div>
                {notesDraft !== null ? (
                  <div className="space-y-2">
                    <textarea className={inCls} rows={3} value={notesDraft} onChange={(e) => setNotesDraft(e.target.value)} />
                    <div className="flex justify-end gap-2">
                      <button onClick={() => setNotesDraft(null)} className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700">
                        Cancel
                      </button>
                      <button
                        disabled={saving}
                        onClick={async () => {
                          const ok = await run(() => saveAirportRecord(icao, { notes: notesDraft, logText: "Notes updated" }), "Notes saved");
                          if (ok) setNotesDraft(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-gray-800 whitespace-pre-wrap">
                    {airport.deskNotes || <span className="text-gray-400">No notes.</span>}{" "}
                    {canEdit && (
                      <button className="text-blue-600 hover:underline ml-1" onClick={() => setNotesDraft(airport.deskNotes || "")}>
                        Edit
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Open data */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-gray-900">Airport data</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-y-4 gap-x-6 text-xs">
              {facts.map(([l, v]) => (
                <div key={l} className="min-w-0">
                  <div className={lbl}>{l}</div>
                  <div className="font-medium text-gray-900 break-words">{v}</div>
                </div>
              ))}
            </div>
            {airport.frequencies && airport.frequencies.length > 0 && (
              <div>
                <div className={lbl}>Frequencies</div>
                <div className="flex flex-wrap gap-1.5">
                  {airport.frequencies.map((f) => (
                    <span key={f} className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 text-[12px] font-mono">
                      {f} MHz
                    </span>
                  ))}
                </div>
              </div>
            )}
            <p className="text-[12px] text-gray-400">
              Source: OurAirports open data{airport.source === "curated" ? ", with Orbelo's own airport notes" : ""}.
            </p>
          </div>
        </div>

        <div className="lg:col-span-4 space-y-4 min-w-0">
          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-5">
            <div>
              <div className={lbl}>Used on</div>
              <div className="text-xs text-gray-700 space-y-1">
                <div className="font-medium text-gray-900">
                  {used.count} trip{used.count === 1 ? "" : "s"}
                </div>
                {used.next && (
                  <div className="text-gray-500">
                    Next: {used.next.label} · {fmtDate(used.next.date)}
                  </div>
                )}
              </div>
            </div>
            <div>
              <div className={lbl}>Update log</div>
              {log.length === 0 ? (
                <div className="text-xs text-gray-400">No updates yet.</div>
              ) : (
                <div className="space-y-1.5 text-xs text-gray-700 max-h-72 overflow-y-auto">
                  {log.map((e, i) => (
                    <div key={i}>
                      <span className="text-gray-400">{fmtDate(e.at)}</span> · {e.text}
                      {e.by ? <span className="text-gray-400"> ({e.by})</span> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <p className="text-[12px] text-gray-400 px-1 leading-relaxed">
            The open data is a start. Every FBO you add and every call you log is saved for the whole team, so the record keeps getting more accurate.
          </p>
        </div>
      </div>
    </div>
  );
}
