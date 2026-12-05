"use client";

import { useCallback, useEffect, useState } from "react";
import { airportsData } from "@/data/airports";
import { Airport, FboOption } from "@/types/aviation";
import { prepareAirportSearch } from "@/lib/airportSearch";
import { setRuntimeAirportDirectory } from "@/lib/airportDirectoryStore";
import { api } from "@/lib/api";

/**
 * The airport directory used everywhere in the app:
 *  1. OurAirports open data (public/data/ourAirports.json, ~72,000 aerodromes; `npm run import:airports`)
 *  2. the curated airports in src/data/airports.ts (FBOs, hours, notes) on top
 *  3. what the desk saved on the Airports page (FBOs, hours, customs, slots, restrictions), from the backend
 * Loaded once per page and shared by every component.
 */

const STORAGE_KEY = "orbelo_airport_directory_v2";
const LEGACY_STORAGE_KEY = "orbelo_airport_directory_v1";
const RECORDS_CACHE_KEY = "orbelo_airport_records_v1";
const CHANGE_EVENT = "orbelo:airport-directory-updated";

export interface AirportDirectoryMeta {
  total: number;
  importedAt: string | null;
  source: string;
  hasRunways: boolean;
  counts: Record<string, number>;
}

interface StoredAirportDirectory {
  version: 2;
  overrides: Airport[];
  customAirports: Airport[];
}

/** A desk record from /api/airport-records */
export interface AirportDeskRecord {
  icao: string;
  fbos?: FboOption[];
  operatingHours?: string;
  customsHours?: string;
  slotsRequired?: boolean;
  extensionPossibilities?: string;
  restrictions?: string[];
  notes?: string;
  lastVerifiedAt?: string;
  lastVerifiedBy?: string;
  log?: { at: string; by: string; text: string; kind?: string }[];
}

const KIND: Record<string, Pick<Airport, "type" | "typeLabel" | "size">> = {
  L: { type: "airport", typeLabel: "Large Airport", size: "large" },
  M: { type: "airport", typeLabel: "Medium Airport", size: "medium" },
  S: { type: "airstrip", typeLabel: "Small Airport", size: "small" },
  H: { type: "heliport", typeLabel: "Heliport" },
  W: { type: "seaplane_base", typeLabel: "Seaplane Base" },
  B: { type: "balloonport", typeLabel: "Balloonport" },
};

let baseAirportDirectory: Airport[] = airportsData;
let baseAirportDirectoryPromise: Promise<Airport[]> | null = null;
let directoryMeta: AirportDirectoryMeta = {
  total: airportsData.length,
  importedAt: null,
  source: "curated",
  hasRunways: false,
  counts: {},
};
let deskRecords = new Map<string, AirportDeskRecord>();
let deskRecordsPromise: Promise<void> | null = null;
let currentDirectory: Airport[] | null = null;
let currentPromise: Promise<Airport[]> | null = null;

const codeKey = (v?: string) => String(v || "").trim().toUpperCase();

// ---------- OurAirports file ----------

function decodeCompact(data: any): Airport[] {
  const countries: string[] = Array.isArray(data.countries) ? data.countries : [];
  const regions: string[] = Array.isArray(data.regions) ? data.regions : [];
  const out: Airport[] = new Array(data.rows.length);
  let n = 0;
  for (const r of data.rows as any[]) {
    if (!Array.isArray(r) || !r[1] || !r[5]) continue;
    const kind = KIND[r[6]] || KIND.S;
    const country = countries[r[3]] || "";
    const a: Airport = {
      id: `ourairports-${r[0]}`,
      name: r[1],
      city: r[2] || country || "",
      country,
      iata: r[4] || "",
      icao: r[5],
      ...kind,
      region: regions[r[7]] || "other",
      source: "ourairports",
    };
    if (r[8] !== "" && r[8] !== undefined && r[9] !== "" && r[9] !== undefined) a.coordinates = { lat: Number(r[8]), lng: Number(r[9]) };
    if (r[10] !== "" && r[10] !== undefined) a.elevation = `${Number(r[10]).toLocaleString("en-GB")} ft`;
    if (r[11] !== "" && r[11] !== undefined) {
      const m = Number(r[11]);
      a.longestRunwayMeters = m;
      a.runwaySurface = r[12] || undefined;
      a.runwayLength = `${m.toLocaleString("en-GB")} m / ${Math.round(m / 0.3048).toLocaleString("en-GB")} ft${r[12] ? ` · ${r[12]}` : ""}`;
    }
    if (r[13] !== "" && r[13] !== undefined) a.runwayLit = r[13] === 1;
    if (r[14] === 1) a.scheduledService = true;
    if (r[15]) a.frequencies = String(r[15]).split("|");
    if (r[16]) a.runwayCount = Number(r[16]);
    out[n++] = a;
  }
  out.length = n;
  return out;
}

export function mergeAirportDirectory(importedAirports: Airport[], curatedAirports: Airport[] = airportsData): Airport[] {
  const result = [...importedAirports];
  const indexByCode = new Map<string, number>();
  result.forEach((airport, index) => {
    const code = codeKey(airport.icao);
    if (code && !indexByCode.has(code)) indexByCode.set(code, index);
  });
  // Curated airports (with their FBOs) sit on top of the open data; ones OurAirports lacks are added
  const extra: Airport[] = [];
  for (const curated of curatedAirports) {
    const code = codeKey(curated.icao);
    const i = code ? indexByCode.get(code) : undefined;
    if (i !== undefined) {
      const open = result[i];
      result[i] = {
        ...open,
        ...curated,
        id: curated.id,
        source: "curated",
        coordinates: curated.coordinates || open.coordinates,
        longestRunwayMeters: curated.longestRunwayMeters || open.longestRunwayMeters,
        runwayLength: curated.runwayLength || open.runwayLength,
        runwaySurface: curated.runwaySurface || open.runwaySurface,
        size: open.size,
        frequencies: open.frequencies,
        scheduledService: open.scheduledService,
      };
    } else {
      extra.push({ ...curated, source: "curated" });
    }
  }
  return extra.length ? [...extra, ...result] : result;
}

function loadBaseAirportDirectory(): Promise<Airport[]> {
  if (!baseAirportDirectoryPromise) {
    baseAirportDirectoryPromise = fetch("/data/ourAirports.json")
      .then(async (response) => {
        if (!response.ok) throw new Error(`Airport data request failed: ${response.status} ${response.statusText}`);
        return response.json();
      })
      .then((data: any) => {
        let imported: Airport[];
        if (data && Array.isArray(data.rows) && data.rows.length >= 1000) {
          imported = decodeCompact(data);
        } else if (data && Array.isArray(data.airports) && data.airports.length >= 1000) {
          imported = (data.airports as Airport[]).map((a) => ({ ...a, source: "ourairports" }));
        } else {
          throw new Error("The imported OurAirports file is missing or invalid.");
        }
        baseAirportDirectory = mergeAirportDirectory(imported);
        directoryMeta = {
          total: baseAirportDirectory.length,
          importedAt: data.importedAt || null,
          source: "OurAirports",
          hasRunways: Boolean(data?.source?.runways) || imported.some((a) => a.longestRunwayMeters),
          counts: data.counts || {},
        };
        return baseAirportDirectory;
      })
      .catch((error: unknown) => {
        baseAirportDirectoryPromise = null;
        throw error;
      });
  }
  return baseAirportDirectoryPromise;
}

// ---------- desk records (backend) ----------

function readCachedRecords(): AirportDeskRecord[] {
  try {
    const raw = window.localStorage.getItem(RECORDS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCachedRecords(): void {
  try {
    window.localStorage.setItem(RECORDS_CACHE_KEY, JSON.stringify(Array.from(deskRecords.values())));
  } catch {
    // storage full: the backend still has them
  }
}

function setRecords(list: AirportDeskRecord[]): void {
  deskRecords = new Map(list.filter((r) => r && r.icao).map((r) => [codeKey(r.icao), r]));
}

function loadDeskRecords(force = false): Promise<void> {
  if (!deskRecordsPromise || force) {
    if (deskRecords.size === 0 && typeof window !== "undefined") setRecords(readCachedRecords());
    const hasToken = typeof window !== "undefined" && Boolean(window.localStorage.getItem("orbelo_access_token") || window.localStorage.getItem("orbelo_refresh_token"));
    deskRecordsPromise = (hasToken ? api.airportRecords.list() : Promise.reject(new Error("not signed in")))
      .then((res) => {
        if (Array.isArray(res?.data)) {
          setRecords(res.data);
          writeCachedRecords();
        }
      })
      .catch(() => {
        // offline, signed out or a public page: keep the cached copy
      });
  }
  return deskRecordsPromise;
}

function applyRecord(airport: Airport, rec?: AirportDeskRecord): Airport {
  if (!rec) return airport;
  return {
    ...airport,
    ...(Array.isArray(rec.fbos) ? { fbos: rec.fbos } : {}),
    ...(rec.operatingHours ? { operatingHours: rec.operatingHours } : {}),
    ...(rec.customsHours ? { customsHours: rec.customsHours } : {}),
    ...(typeof rec.slotsRequired === "boolean" ? { slotsRequired: rec.slotsRequired } : {}),
    ...(rec.extensionPossibilities ? { extensionPossibilities: rec.extensionPossibilities } : {}),
    ...(Array.isArray(rec.restrictions) ? { restrictions: rec.restrictions } : {}),
    ...(rec.notes ? { deskNotes: rec.notes } : {}),
    ...(rec.lastVerifiedAt ? { lastVerifiedAt: rec.lastVerifiedAt, lastVerifiedBy: rec.lastVerifiedBy } : {}),
    ...(Array.isArray(rec.log) ? { updateLog: rec.log } : {}),
  };
}

// ---------- older browser-only changes ----------

function readStoredAirportUpdates(): Airport[] {
  try {
    const current = window.localStorage.getItem(STORAGE_KEY);
    if (current) {
      const parsed: any = JSON.parse(current);
      if (parsed?.version === 2 && Array.isArray(parsed.overrides) && Array.isArray(parsed.customAirports)) {
        return [...parsed.overrides, ...parsed.customAirports] as Airport[];
      }
      return [];
    }
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!legacy) return [];
    const parsed: unknown = JSON.parse(legacy);
    // Old full copies of the directory are not updates; only keep a short list of edits
    if (Array.isArray(parsed) && parsed.length <= 500) return parsed as Airport[];
  } catch (error) {
    console.warn("Unable to read saved airport directory changes.", error);
  }
  return [];
}

function buildDirectory(base: Airport[]): Airport[] {
  const updates = readStoredAirportUpdates();
  let list = base;
  if (updates.length) {
    list = [...base];
    const byCode = new Map<string, number>();
    list.forEach((a, i) => {
      const c = codeKey(a.icao);
      if (c && !byCode.has(c)) byCode.set(c, i);
    });
    for (const u of updates) {
      if (!u || !u.icao) continue;
      const i = byCode.get(codeKey(u.icao));
      if (i === undefined) list.push(u);
      // Older browser-only edits only fill gaps; the open data and the backend win
      else list[i] = { ...u, ...list[i], fbos: list[i].fbos && list[i].fbos!.length ? list[i].fbos : u.fbos };
    }
  }
  if (deskRecords.size) list = list.map((a) => applyRecord(a, deskRecords.get(codeKey(a.icao))));
  return list;
}

function publish(list: Airport[]): void {
  currentDirectory = list;
  setRuntimeAirportDirectory(list);
  prepareAirportSearch(list);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: list }));
}

async function getAirportDirectory(): Promise<Airport[]> {
  if (currentDirectory) return currentDirectory;
  if (!currentPromise) {
    currentPromise = (async () => {
      let base: Airport[];
      try {
        base = await loadBaseAirportDirectory();
      } catch (error) {
        console.error("Unable to load OurAirports data; using the curated airport directory.", error);
        base = airportsData;
      }
      await loadDeskRecords();
      const list = buildDirectory(base);
      currentDirectory = list;
      setRuntimeAirportDirectory(list);
      prepareAirportSearch(list);
      return list;
    })().finally(() => {
      currentPromise = null;
    });
  }
  return currentPromise;
}

export function getAirportDirectoryMeta(): AirportDirectoryMeta {
  return directoryMeta;
}

/** Reloads the desk's saved airport records from the backend (e.g. after another user changed one). */
export async function refreshAirportRecords(): Promise<void> {
  await loadDeskRecords(true);
  publish(buildDirectory(baseAirportDirectory));
}

/**
 * Saves what the desk knows about one airport (FBOs, hours, customs, slots, restrictions, notes)
 * on the backend, and updates the directory everywhere in the app.
 */
export async function saveAirportRecord(
  icao: string,
  patch: Partial<Pick<AirportDeskRecord, "fbos" | "operatingHours" | "customsHours" | "slotsRequired" | "extensionPossibilities" | "restrictions" | "notes">> & { logText?: string }
): Promise<Airport | null> {
  const code = codeKey(icao);
  const res = await api.airportRecords.save(code, patch);
  const rec: AirportDeskRecord = res?.data || { icao: code, ...patch };
  deskRecords.set(code, rec);
  writeCachedRecords();
  return replaceOne(code, rec);
}

/** "Update after call": logs that the airport's details were confirmed. */
export async function verifyAirportRecord(icao: string, text?: string): Promise<Airport | null> {
  const code = codeKey(icao);
  const res = await api.airportRecords.verify(code, text);
  const rec: AirportDeskRecord = res?.data || { icao: code };
  deskRecords.set(code, rec);
  writeCachedRecords();
  return replaceOne(code, rec);
}

function replaceOne(code: string, rec: AirportDeskRecord): Airport | null {
  const list = currentDirectory || buildDirectory(baseAirportDirectory);
  const i = list.findIndex((a) => codeKey(a.icao) === code);
  if (i < 0) return null;
  const baseAirport = baseAirportDirectory.find((a) => codeKey(a.icao) === code) || list[i];
  const updated = applyRecord(baseAirport, rec);
  const next = list.slice();
  next[i] = updated;
  publish(next);
  return updated;
}

/** Kept for older callers: stores a list of browser-only edits (prefer saveAirportRecord). */
export function updateAirportDirectory(airports: Airport[]): void {
  if (typeof window === "undefined") return;
  const baseByCode = new Map(baseAirportDirectory.map((a) => [codeKey(a.icao), a]));
  const overrides: Airport[] = [];
  const customAirports: Airport[] = [];
  for (const airport of airports) {
    const b = baseByCode.get(codeKey(airport.icao));
    if (!b) customAirports.push(airport);
    else if (b !== airport && JSON.stringify(airport) !== JSON.stringify(b)) overrides.push(airport);
  }
  const saved: StoredAirportDirectory = { version: 2, overrides: overrides.slice(0, 500), customAirports: customAirports.slice(0, 500) };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch (error) {
    console.error("Unable to save airport directory changes.", error);
  }
  publish(airports);
}

export function useAirportDirectory(): [Airport[], (airports: Airport[]) => void, boolean] {
  const [airports, setAirports] = useState<Airport[]>(() => currentDirectory || airportsData);
  const [directoryLoaded, setDirectoryLoaded] = useState(Boolean(currentDirectory));

  useEffect(() => {
    let active = true;
    const onChange = (event: Event) => {
      const list = event instanceof CustomEvent && Array.isArray(event.detail) ? (event.detail as Airport[]) : currentDirectory;
      if (active && list) {
        setAirports(list);
        setDirectoryLoaded(true);
      }
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    void getAirportDirectory().then((list) => {
      if (!active) return;
      setAirports(list);
      setDirectoryLoaded(true);
    });
    return () => {
      active = false;
      window.removeEventListener(CHANGE_EVENT, onChange);
    };
  }, []);

  const save = useCallback((nextAirports: Airport[]) => {
    updateAirportDirectory(nextAirports);
    setAirports(nextAirports);
  }, []);

  return [airports, save, directoryLoaded];
}

/** Loads the directory in the background (AppShell), so FBO and airport lookups everywhere use the full data. */
export function preloadAirportDirectory(): void {
  if (typeof window === "undefined" || currentDirectory || currentPromise) return;
  const start = () => void getAirportDirectory().then((list) => publish(list));
  const idle = (window as any).requestIdleCallback as ((cb: () => void, o?: { timeout: number }) => number) | undefined;
  if (idle) idle(start, { timeout: 4000 });
  else window.setTimeout(start, 1500);
}
