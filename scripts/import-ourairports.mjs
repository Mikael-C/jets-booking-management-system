/**
 * OurAirports import · `npm run import:airports`
 *
 * Downloads the open OurAirports data (airports, runways, radio frequencies; updated daily at
 * https://ourairports.com/data/) and writes public/data/ourAirports.json in a compact format
 * that the app loads in the background (src/lib/airportDirectory.ts).
 *
 * OurAirports does not publish FBOs. FBOs come from the curated list in src/data/airports.ts
 * and from what the desk adds on the Airports page (saved on the backend).
 *
 * Options:
 *   --no-heliports   leave out heliports and balloon ports
 *   --airports-only  skip runways and frequencies (smaller, faster)
 */
import { mkdir, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASES = process.env.OURAIRPORTS_BASE
  ? [process.env.OURAIRPORTS_BASE]
  : ["https://davidmegginson.github.io/ourairports-data", "https://raw.githubusercontent.com/davidmegginson/ourairports-data/main"];
const outputPath = fileURLToPath(new URL("../public/data/ourAirports.json", import.meta.url));
const args = new Set(process.argv.slice(2));
const withHeliports = !args.has("--no-heliports");
const airportsOnly = args.has("--airports-only");

// kind codes kept in the file: L large, M medium, S small, H heliport, W seaplane base, B balloon port
const KIND = {
  large_airport: "L",
  medium_airport: "M",
  small_airport: "S",
  heliport: "H",
  seaplane_base: "W",
  balloonport: "B",
};
const REGIONS = { AF: "africa", AN: "antarctica", AS: "asia", EU: "europe", NA: "north_america", OC: "asia_pacific", SA: "americas" };
const MIDDLE_EAST = new Set(["AE", "BH", "CY", "EG", "IL", "IQ", "IR", "JO", "KW", "LB", "OM", "PS", "QA", "SA", "SY", "TR", "YE"]);
const FREQ_TYPES = ["TWR", "GND", "ATIS", "APP", "DEL", "CLD", "AFIS", "UNIC", "CTAF", "A/G", "RDO", "OPS"];
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  const [header, ...records] = rows;
  if (!header?.length) throw new Error("Empty CSV");
  return records.filter((r) => r.length > 1).map((values) => Object.fromEntries(header.map((k, i) => [k, values[i] ?? ""])));
}

async function download(file, required) {
  let lastError;
  for (const base of BASES) {
    const url = `${base}/${file}`;
    try {
      process.stdout.write(`Downloading ${url} … `);
      const res = await fetch(url, { headers: { "User-Agent": "orbelo-airport-import" } });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const text = await res.text();
      console.log(`${(text.length / 1e6).toFixed(1)} MB`);
      return { url, records: parseCsv(text) };
    } catch (err) {
      console.log(`failed (${err.message})`);
      lastError = err;
    }
  }
  if (required) throw new Error(`Could not download ${file}: ${lastError?.message}`);
  console.warn(`  ${file} skipped; airports are still imported without it.`);
  return { url: "", records: [] };
}

const SURFACES = [
  [/^(asp|asph|asphalt|bit|bitum|pem|asp-|asphalt-)/i, "Asphalt"],
  [/^(con|conc|concrete|pec|cop)/i, "Concrete"],
  [/^(grs|grass|turf|tur|gra?ss)/i, "Grass"],
  [/^(gre|grv|grvl|gravel)/i, "Gravel"],
  [/^(dirt|dir|earth|ear|soil|clay|cla|lat|laterite)/i, "Dirt"],
  [/^(san|sand)/i, "Sand"],
  [/^(wat|water)/i, "Water"],
  [/^(ice|snow)/i, "Ice / snow"],
  [/^(cor|coral)/i, "Coral"],
  [/^(mat|mats|psp|metal|alum|stee)/i, "Matting"],
];
const surfaceLabel = (raw) => {
  const v = String(raw || "").trim();
  if (!v) return "";
  for (const [re, label] of SURFACES) if (re.test(v)) return label;
  return v.length <= 3 ? v.toUpperCase() : v.charAt(0).toUpperCase() + v.slice(1).toLowerCase();
};

function bestRunways(records) {
  const byAirport = new Map();
  for (const r of records) {
    if (r.closed === "1") continue;
    const ft = Number(r.length_ft);
    if (!Number.isFinite(ft) || ft <= 0) continue;
    const key = r.airport_ref;
    const cur = byAirport.get(key);
    const count = (cur?.count || 0) + 1;
    if (!cur || ft > cur.ft) byAirport.set(key, { ft, surface: surfaceLabel(r.surface), lit: r.lighted === "1" ? 1 : 0, count });
    else cur.count = count;
  }
  return byAirport;
}

function frequencyMap(records) {
  const byAirport = new Map();
  for (const r of records) {
    const type = String(r.type || "").trim().toUpperCase();
    const mhz = Number(r.frequency_mhz);
    if (!type || !Number.isFinite(mhz) || mhz <= 0) continue;
    const list = byAirport.get(r.airport_ref) || [];
    list.push({ type, mhz, rank: FREQ_TYPES.indexOf(type) === -1 ? 99 : FREQ_TYPES.indexOf(type) });
    byAirport.set(r.airport_ref, list);
  }
  const out = new Map();
  for (const [key, list] of byAirport) {
    const seen = new Set();
    const picked = list
      .sort((a, b) => a.rank - b.rank || a.mhz - b.mhz)
      .filter((f) => (seen.has(f.type) ? false : (seen.add(f.type), true)))
      .slice(0, 6)
      .map((f) => `${f.type} ${f.mhz.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}`);
    if (picked.length) out.set(key, picked.join("|"));
  }
  return out;
}

async function main() {
  const started = Date.now();
  const airports = await download("airports.csv", true);
  const runways = airportsOnly ? { url: "", records: [] } : await download("runways.csv", false);
  const freqs = airportsOnly ? { url: "", records: [] } : await download("airport-frequencies.csv", false);

  const rwy = bestRunways(runways.records);
  const frq = frequencyMap(freqs.records);
  const countries = [];
  const countryIdx = new Map();
  const regions = [];
  const regionIdx = new Map();
  const idx = (list, map, value) => {
    if (!map.has(value)) {
      map.set(value, list.length);
      list.push(value);
    }
    return map.get(value);
  };

  const rows = [];
  const counts = { L: 0, M: 0, S: 0, H: 0, W: 0, B: 0 };
  for (const a of airports.records) {
    const kind = KIND[a.type];
    if (!kind || !a.id || !a.name) continue;
    if (!withHeliports && (kind === "H" || kind === "B")) continue;
    const code = (a.icao_code || a.gps_code || a.ident || a.local_code || "").trim().toUpperCase();
    if (!code) continue;
    const lat = Number(a.latitude_deg);
    const lng = Number(a.longitude_deg);
    const okCoords = a.latitude_deg !== "" && a.longitude_deg !== "" && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const cc = (a.iso_country || "").toUpperCase();
    let country = cc;
    try {
      country = cc ? countryNames.of(cc) || cc : "";
    } catch {
      country = cc;
    }
    const region = MIDDLE_EAST.has(cc) ? "middle_east" : REGIONS[a.continent] || "other";
    const elev = Number(a.elevation_ft);
    const r = rwy.get(a.id);
    const row = [
      Number(a.id),
      a.name.trim(),
      (a.municipality || "").trim(),
      idx(countries, countryIdx, country || "Unknown"),
      (a.iata_code || "").trim().toUpperCase(),
      code,
      kind,
      idx(regions, regionIdx, region),
      okCoords ? Math.round(lat * 1e5) / 1e5 : "",
      okCoords ? Math.round(lng * 1e5) / 1e5 : "",
      a.elevation_ft !== "" && Number.isFinite(elev) ? Math.round(elev) : "",
      r ? Math.round(r.ft * 0.3048) : "",
      r?.surface || "",
      r?.lit ?? "",
      a.scheduled_service === "yes" ? 1 : "",
      frq.get(a.id) || "",
      r?.count || "",
    ];
    while (row.length && row[row.length - 1] === "") row.pop();
    rows.push(row);
    counts[kind] += 1;
  }

  if (rows.length < 1000) throw new Error(`Import produced only ${rows.length} airports; the existing file was kept.`);

  // Large and medium airports first, so lists and searches show the useful ones on top
  const order = { L: 0, M: 1, S: 2, W: 3, H: 4, B: 5 };
  rows.sort((a, b) => order[a[6]] - order[b[6]] || String(a[1]).localeCompare(String(b[1])));

  const payload = {
    version: 2,
    source: {
      name: "OurAirports (ourairports.com), open data",
      airports: airports.url,
      runways: runways.url || null,
      frequencies: freqs.url || null,
    },
    importedAt: new Date().toISOString(),
    counts: { total: rows.length, large: counts.L, medium: counts.M, small: counts.S, heliports: counts.H, seaplaneBases: counts.W, balloonports: counts.B },
    columns: ["id", "name", "city", "country", "iata", "icao", "kind", "region", "lat", "lng", "elevationFt", "runwayM", "runwaySurface", "runwayLit", "scheduled", "frequencies", "runwayCount"],
    countries,
    regions,
    rows,
  };

  await mkdir(path.dirname(outputPath), { recursive: true });
  const tmp = `${outputPath}.tmp`;
  await writeFile(tmp, `${JSON.stringify(payload)}\n`);
  await rename(tmp, outputPath);
  console.log(
    `\nImported ${rows.length.toLocaleString("en-GB")} aerodromes in ${((Date.now() - started) / 1000).toFixed(1)} s` +
      `\n  large ${counts.L} · medium ${counts.M} · small ${counts.S} · heliports ${counts.H} · seaplane ${counts.W} · balloon ${counts.B}` +
      `\n  with runway data ${rows.filter((r) => r[11] !== undefined && r[11] !== "").length} · with frequencies ${rows.filter((r) => r[15]).length}` +
      `\n  → ${outputPath}`
  );
}

main().catch((error) => {
  console.error("\nOurAirports import failed:", error.message || error);
  console.error("The existing public/data/ourAirports.json was not changed.");
  process.exitCode = 1;
});
