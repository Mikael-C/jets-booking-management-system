"use client";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "@/components/ui/Toaster";
import { api } from "@/lib/api";
import CuratorAirportInput from "./CuratorAirportInput";
import { AddClientModal, CuratorClient } from "./AgentClientsView";
import { GhostButton, GoldButton, announceTokens, cardCls, fieldCls, goldLinkCls, labelCls } from "./curatorUi";
import { CURATOR_RATE_CAP } from "@/lib/curatorRate";
import AgentPriceEstimateView, { EstimateSeed } from "./AgentPriceEstimateView";

const STEPS = ["Client", "Route, passengers and dates", "Aircraft and options", "Luggage, pets and weapons", "Services", "Mark-up and send"];
const CATEGORIES = ["Light", "Midsize", "Super midsize", "Heavy", "Ultra long range"];
const CATEGORY_FROM_KEY: Record<string, string> = { light: "Light", midsize: "Midsize", "super-midsize": "Super midsize", large: "Heavy", "ultra-long-range": "Ultra long range" };
const KEY_FROM_CATEGORY: Record<string, string> = Object.fromEntries(Object.entries(CATEGORY_FROM_KEY).map(([k, v]) => [v, k]));
/** An estimate category (key or label, e.g. "large" / "Heavy jet") as a request category ("Heavy") */
const categoryFromEstimate = (key: string, label: string): string | null => {
  if (CATEGORY_FROM_KEY[key]) return CATEGORY_FROM_KEY[key];
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z]/g, "");
  const l = norm(label).replace(/jet$/, "");
  return CATEGORIES.find((c) => norm(c) === l || norm(c) === norm(key)) || null;
};
const VEHICLES = ["Sedan", "SUV", "Van", "Luxury"];
const FLEX = ["Fixed", "± 1 hour", "± 2 hours", "± 3 hours", "Same day"];
const SPECIES = ["Dog", "Cat", "Bird", "Other"];
const TRAVELS = ["In cabin", "Carrier", "Hold"];

type TripType = "one_way" | "round_trip" | "multi_leg";
interface Leg {
  from: string;
  to: string;
  date: string;
  time: string;
  flex: string;
}
interface LegAircraft {
  category: string;
  model: string;
  why: string;
}
interface Weapon {
  type: string;
  count: string;
  permit: string;
}
interface Pet {
  name: string;
  species: string;
  breed: string;
  weightKg: string;
  travels: string;
}
interface GroundLeg {
  selected: boolean;
  arrival: { enabled: boolean; location: string; vehicle: string };
  departure: { enabled: boolean; location: string; vehicle: string };
  passengers: string;
  special: string;
}
interface HeliLeg {
  selected: boolean;
  passengers: string;
  type: string;
  from: string;
  to: string;
  luggage: string;
}
interface ExtraTransfer {
  pickup: string;
  dropoff: string;
  when: string;
  vehicle: string;
}

const emptyLeg = (): Leg => ({ from: "", to: "", date: "", time: "", flex: "Fixed" });
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Luggage by size (client change): the desk sees each size, not one suitcase count */
const BAG_SIZES = [
  { key: "large", label: "Large suitcases", hint: "Checked size, about 75–80 cm · up to 32 kg", short: "large" },
  { key: "medium", label: "Medium suitcases", hint: "About 65–70 cm · up to 23 kg", short: "medium" },
  { key: "cabin", label: "Cabin bags", hint: "Up to 55 × 40 × 20 cm · carry-on", short: "cabin" },
  { key: "soft", label: "Soft bags / duffels", hint: "Fit small jets best", short: "soft" }
] as const;
type BagKey = (typeof BAG_SIZES)[number]["key"];
type Bags = Record<BagKey, string>;
const bagNum = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
const bagsText = (b: Bags) =>
  BAG_SIZES.filter((x) => bagNum(b[x.key]) > 0)
    .map((x) => {
      const n = bagNum(b[x.key]);
      const noun = x.key === "large" || x.key === "medium" ? "suitcase" : "bag";
      return `${n} ${x.short} ${noun}${n === 1 ? "" : "s"}`;
    })
    .join(" · ");
const emptyGround = (): GroundLeg => ({
  selected: false,
  arrival: { enabled: false, location: "", vehicle: "Sedan" },
  departure: { enabled: false, location: "", vehicle: "Sedan" },
  passengers: "",
  special: ""
});
const emptyHeli = (): HeliLeg => ({ selected: false, passengers: "", type: "Twin-engine", from: "", to: "", luggage: "" });
const dayShort = (iso: string) => {
  if (!iso) return "";
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
};

// Choices as prototype buttons: dark when chosen
const pillCls = (on: boolean, size: "md" | "sm" = "md") => `btn ${size === "sm" ? "sm" : ""} ${on ? "p" : ""}`;
const boxCls = "card";
const legTitleCls = "font-mono font-bold text-[15px] text-white mb-3";
const checkCls = "w-4 h-4 accent-[#2F7BF6]";

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="inline-flex items-center gap-2.5 cursor-pointer text-[17px] text-white select-none">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className={checkCls} />
      {children}
    </label>
  );
}

export default function AgentNewRequestWizard() {
  const router = useRouter();
  const params = useSearchParams();

  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);

  // 1 · Client
  const [clients, setClients] = useState<CuratorClient[] | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [client, setClient] = useState<CuratorClient | null>(null);
  const [adding, setAdding] = useState(false);

  // 2 · Route & dates
  const today = todayIso();
  // One way is the default (client change, Dec 2026); the price estimate sends trip=return for a round trip
  const tripParam = params?.get("trip") || "";
  const initialTrip: TripType = tripParam === "multi_leg" ? "multi_leg" : tripParam === "return" || tripParam === "round_trip" ? "round_trip" : "one_way";
  const [tripType, setTripType] = useState<TripType>(initialTrip);
  const [legs, setLegs] = useState<Leg[]>(() => {
    const rawLegs = params?.get("legs");
    if (rawLegs) {
      try {
        const parsed = JSON.parse(rawLegs);
        if (Array.isArray(parsed) && parsed.length >= 1) {
          return parsed.map((l: any) => ({
            ...emptyLeg(),
            from: String(l?.from || "").toUpperCase(),
            to: String(l?.to || "").toUpperCase(),
            date: String(l?.date || ""),
            time: String(l?.time || "")
          }));
        }
      } catch {
        // fall through to route/from/to params
      }
    }
    // A multi-leg price estimate arrives as route=A,B,C,…
    const route = (params?.get("route") || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
    if (initialTrip === "multi_leg" && route.length >= 3) {
      return route.slice(1).map((code, i) => ({ ...emptyLeg(), from: route[i], to: code, date: i === 0 ? params?.get("date") || "" : "" }));
    }
    return [{ ...emptyLeg(), from: params?.get("from") || "", to: params?.get("to") || "", date: params?.get("date") || "", time: params?.get("time") || "" }];
  });
  const [ret, setRet] = useState<Leg>({ ...emptyLeg(), date: params?.get("date") || "" });

  // 3 · Aircraft
  const prefCategory = CATEGORY_FROM_KEY[params?.get("category") || ""] || "";
  const [aircraftMode, setAircraftMode] = useState<"same" | "per_leg">("same");
  // How many options the desk should offer (build pack §6 F1 step 3)
  const [optionsWanted, setOptionsWanted] = useState(1);
  // One category per option (P2-2): option A uses the aircraft below, B–D their own category
  const [optionCats, setOptionCats] = useState<string[]>([]);
  // Practice account: every step works, Send stays off until the Curator agreement is signed (§7 F14)
  const [practice, setPractice] = useState(false);
  React.useEffect(() => {
    api.curator
      .me()
      .then((r) => setPractice(r?.data ? r.data.agreementSigned === false : false))
      .catch(() => undefined);
  }, []);
  const [aircraft, setAircraft] = useState<LegAircraft[]>([{ category: prefCategory, model: "", why: "" }]);

  // 4 · Passengers, luggage, pets
  const [passengers, setPassengers] = useState(params?.get("pax") || "");
  // Passengers, pets and weapons per leg (P2-1): legs 2+ are "same as leg 1" until changed
  const [legPax, setLegPax] = useState<string[]>([]);
  const paxOfLeg = (i: number) => (i > 0 && legPax[i] !== undefined && legPax[i] !== "" ? legPax[i] : passengers);
  // undefined = same as leg 1
  const [petLegs, setPetLegs] = useState<(boolean | undefined)[]>([false]);
  const [weaponLegs, setWeaponLegs] = useState<(boolean | undefined)[]>([false]);
  const onLeg = (list: (boolean | undefined)[], i: number) => (i > 0 && list[i] !== undefined ? Boolean(list[i]) : Boolean(list[0]));
  const [weapons, setWeapons] = useState<Weapon[]>([{ type: "", count: "1", permit: "" }]);
  const [bags, setBags] = useState<Bags>({ large: "", medium: "", cabin: "", soft: "" });
  const [luggageWeight, setLuggageWeight] = useState("");
  // Hold luggage (everything except cabin bags) is the suitcase count the desk and the quote use
  const holdBags = bagNum(bags.large) + bagNum(bags.medium) + bagNum(bags.soft);
  const allBags = holdBags + bagNum(bags.cabin);
  const [oversize, setOversize] = useState("");
  const [pets, setPets] = useState<Pet[]>([{ name: "", species: "Dog", breed: "", weightKg: "", travels: "In cabin" }]);

  // 5 · Services
  const [ground, setGround] = useState<GroundLeg[]>([]);
  const [groundOpen, setGroundOpen] = useState(0);
  const [groundExtra, setGroundExtra] = useState<ExtraTransfer[]>([]);
  const [heli, setHeli] = useState<HeliLeg[]>([]);
  const [heliExtra, setHeliExtra] = useState<(HeliLeg & { when: string })[]>([]);
  const [catering, setCatering] = useState(false);
  const [deicing, setDeicing] = useState(false);
  const [meetAssist, setMeetAssist] = useState(false);
  const [notes, setNotes] = useState("");

  // 6 · Margin & send
  const [marginPct, setMarginPct] = useState("8");
  const [balance, setBalance] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [needTokens, setNeedTokens] = useState(false);

  const loadClients = async (selectId?: string) => {
    try {
      const res = await api.curator.clients();
      const list: CuratorClient[] = res.data || [];
      setClients(list);
      setClientError(null);
      const want = selectId || params?.get("client");
      if (want) {
        const found = list.find((c) => c.id === want);
        if (found) setClient(found);
      }
    } catch (err: any) {
      setClientError(err?.message || "Your clients could not be loaded.");
    }
  };
  useEffect(() => {
    loadClients();
    api.curator
      .me()
      .then((res) => setBalance(Number(res?.data?.tokens) || 0))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Legs as flown: a round trip adds the return leg. */
  const flightLegs: Leg[] = useMemo(() => {
    if (tripType === "round_trip") return [legs[0], { ...ret, from: legs[0].to, to: legs[0].from }];
    if (tripType === "one_way") return [legs[0]];
    return legs;
  }, [tripType, legs, ret]);

  // Price estimate in a side panel: opens over the wizard, so nothing typed so far is lost (client change, Dec 2026)
  const [estimateOpen, setEstimateOpen] = useState(false);
  const [estimateReset, setEstimateReset] = useState(0);
  useEffect(() => {
    const open = () => setEstimateOpen(true);
    // The "Price estimate" link in the top bar opens the panel here instead of leaving the page
    window.addEventListener("curator-open-estimate", open);
    return () => window.removeEventListener("curator-open-estimate", open);
  }, []);
  useEffect(() => {
    if (!estimateOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setEstimateOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [estimateOpen]);
  // The estimate starts from what has been entered so far: route, dates, passengers and category
  const estimateSeed: EstimateSeed = useMemo(() => {
    const paxNums = flightLegs.map((_, i) => Number(paxOfLeg(i)) || 0);
    const maxPax = Math.max(Number(passengers) || 0, ...paxNums);
    const source = tripType === "multi_leg" ? legs : [legs[0]];
    return {
      trip: tripType === "round_trip" ? "return" : tripType,
      legs: source.map((l) => ({ from: l?.from || "", to: l?.to || "", date: l?.date || "", time: l?.time || "" })),
      pax: maxPax > 0 ? String(maxPax) : "",
      category: KEY_FROM_CATEGORY[aircraft[0]?.category || ""] || ""
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripType, legs, flightLegs, passengers, legPax, aircraft]);
  const estimateKey = `${JSON.stringify(estimateSeed)}#${estimateReset}`;
  const applyEstimateCategory = (key: string, label: string) => {
    const category = categoryFromEstimate(key, label);
    if (!category) {
      toast(`Pick the category in step 3 (${label} is not on the list there).`, "error");
      return;
    }
    setAircraft((prev) => prev.map((a) => ({ ...a, category })));
    toast(`${category} is now the aircraft category for this request (step 3).`);
  };

  const petLegIdx = flightLegs.map((_, i) => i).filter((i) => onLeg(petLegs, i));
  const weaponLegIdx = flightLegs.map((_, i) => i).filter((i) => onLeg(weaponLegs, i));
  const hasPets = petLegIdx.length > 0;
  const hasWeapons = weaponLegIdx.length > 0;
  const setLegFlag = (which: "pets" | "weapons", i: number, v: boolean) =>
    (which === "pets" ? setPetLegs : setWeaponLegs)((prev) => {
      const next = [...prev];
      next[i] = i === 0 ? v : v === Boolean(prev[0]) ? undefined : v;
      return next;
    });

  // Keep the per-leg lists the same length as the legs
  useEffect(() => {
    const n = flightLegs.length;
    setAircraft((prev) => (prev.length === n ? prev : Array.from({ length: n }, (_, i) => prev[i] || { ...prev[0], model: "", why: "" })));
    setGround((prev) => (prev.length === n ? prev : Array.from({ length: n }, (_, i) => prev[i] || emptyGround())));
    setHeli((prev) => (prev.length === n ? prev : Array.from({ length: n }, (_, i) => prev[i] || emptyHeli())));
  }, [flightLegs.length]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = clients || [];
    if (!q) return list.slice(0, 8);
    return list.filter((c) => [c.name, c.authorisedPerson, c.assistant, c.email].some((v) => String(v || "").toLowerCase().includes(q)));
  }, [clients, search]);

  const tokenCost = flightLegs.length;

  const legDateFlag = (i: number): string | null => {
    const l = flightLegs[i];
    if (!l || !l.date) return null;
    if (l.date < today) return `Leg ${i + 1}: dates in the past cannot be requested.`;
    if (i > 0) {
      const prev = flightLegs[i - 1];
      if (prev?.date && l.date < prev.date) {
        return tripType === "round_trip"
          ? `Return leg cannot be dated before Leg 1 (${dayShort(prev.date)}).`
          : `Leg ${i + 1} cannot be dated before Leg ${i} (${dayShort(prev.date)}).`;
      }
      if (prev?.date && l.date === prev.date && l.time && prev.time && l.time < prev.time) {
        return tripType === "round_trip"
          ? `Return departure (${l.time}) cannot be before Leg 1 (${prev.time}).`
          : `Leg ${i + 1} departure (${l.time}) cannot be before Leg ${i} (${prev.time}).`;
      }
    }
    return null;
  };

  const validate = (s: number): string | null => {
    if (s === 1 && !client) return "Pick the client first.";
    if (s === 2) {
      for (let i = 0; i < flightLegs.length; i++) {
        const l = flightLegs[i];
        if (!l.from || !l.to) return `Leg ${i + 1}: pick both airports.`;
        if (l.from === l.to) return `Leg ${i + 1}: departure and destination are the same.`;
        if (!l.date) return `Leg ${i + 1}: add the date.`;
        const dateFlag = legDateFlag(i);
        if (dateFlag) return dateFlag;
      }
    }
    if (s === 2) {
      if (!(Number(passengers) >= 1)) return "Leg 1: add the number of passengers.";
      for (let i = 1; i < flightLegs.length; i++) if (!(Number(paxOfLeg(i)) >= 1)) return `Leg ${i + 1}: add the number of passengers.`;
    }
    if (s === 3) {
      const list = aircraftMode === "same" ? [aircraft[0]] : aircraft;
      if (list.some((a) => !a || !a.category)) return aircraftMode === "same" ? "Pick a category." : "Pick a category for every leg.";
      for (let k = 1; k < optionsWanted; k++) if (!optionCats[k]) return `Pick a category for option ${"ABCD"[k]}.`;
    }
    if (s === 4) {
      if (hasPets && !pets.some((p) => p.species || p.breed)) return "Add the pet details, or untick Pets on the legs (step 2).";
      if (hasWeapons && !weapons.some((w) => w.type.trim())) return "Add the weapon type, or untick Weapons on the legs (step 2).";
    }
    if (s === 5) {
      for (let i = 0; i < flightLegs.length; i++) {
        const g = ground[i];
        if (!g?.selected) continue;
        if (!g.arrival.enabled && !g.departure.enabled) return `Ground transport, leg ${i + 1}: choose drop-off on arrival, pick-up on departure, or both.`;
        if (g.arrival.enabled && !g.arrival.location.trim()) return `Ground transport, leg ${i + 1}: add the drop-off location.`;
        if (g.departure.enabled && !g.departure.location.trim()) return `Ground transport, leg ${i + 1}: add the pick-up location.`;
      }
      for (let i = 0; i < groundExtra.length; i++) {
        const x = groundExtra[i];
        if (!x.pickup.trim() || !x.dropoff.trim()) return `Extra transfer ${i + 1}: add both the pick-up and the drop-off.`;
      }
    }
    return null;
  };

  const go = (target: number) => {
    if (target > step) {
      for (let s = step; s < target; s++) {
        const msg = validate(s);
        if (msg) {
          setStep(s);
          setError(msg);
          return;
        }
      }
    }
    setError(null);
    setStep(target);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submit = async () => {
    for (let s = 1; s <= 5; s++) {
      const msg = validate(s);
      if (msg) {
        setStep(s);
        setError(msg);
        return;
      }
    }
    const rate = Number(marginPct);
    if (!(rate >= 0) || rate > CURATOR_RATE_CAP) {
      setStep(6);
      setError(`Your margin can be at most ${CURATOR_RATE_CAP} %.`);
      return;
    }
    setSending(true);
    setError(null);
    setNeedTokens(false);
    const aircraftList = aircraftMode === "same" ? flightLegs.map(() => aircraft[0]) : aircraft;
    try {
      const created = await api.curator.createRequest({
        clientId: client!.id,
        tripType,
        legs: flightLegs.map((l, i) => ({ ...l, pax: Number(paxOfLeg(i)) || Number(passengers), pets: onLeg(petLegs, i), weapons: onLeg(weaponLegs, i) })),
        passengers: Number(passengers),
        aircraftMode,
        legAircraft: aircraftList,
        suitcases: holdBags,
        luggageSizes: { large: bagNum(bags.large), medium: bagNum(bags.medium), cabin: bagNum(bags.cabin), soft: bagNum(bags.soft) },
        luggageWeightKg: Number(luggageWeight) > 0 ? Math.round(Number(luggageWeight)) : undefined,
        oversizeItems: oversize,
        hasPets,
        pets: hasPets ? pets.map((p) => ({ ...p, weightKg: Number(p.weightKg) || 0, legs: petLegIdx })) : [],
        hasWeapons,
        weapons: hasWeapons
          ? weapons
              .filter((w) => w.type.trim())
              .map((w) => ({ type: w.type.trim(), count: Math.max(1, Number(w.count) || 1), permit: w.permit.trim(), legs: weaponLegIdx }))
          : [],
        ground: {
          enabled: ground.some((g) => g.selected) || groundExtra.length > 0,
          legs: ground.map((g, i) => ({ ...g, leg: i + 1, passengers: Number(g.passengers) || Number(passengers) })),
          extra: groundExtra
        },
        helicopter: {
          enabled: heli.some((h) => h.selected) || heliExtra.length > 0,
          legs: heli.map((h, i) => ({ ...h, leg: i + 1, when: "on arrival", passengers: Number(h.passengers) || Number(passengers) })),
          extra: heliExtra
        },
        catering,
        deicing,
        meetAssist,
        notes,
        marginPct: Number(marginPct) || 0,
        optionsWanted,
        optionCategories: optionsWanted > 1 ? Array.from({ length: optionsWanted }, (_, k) => (k === 0 ? (aircraft[0]?.category || "") : optionCats[k] || "")) : []
      });
      announceTokens();
      toast(`Request ${created?.data?.requestNumber || ""} has been sent to the desk. ${tokenCost} token${tokenCost === 1 ? "" : "s"} used.`.replace("  ", " "));
      router.push("/agent/requests");
    } catch (err: any) {
      if (err?.code === "INSUFFICIENT_TOKENS") setNeedTokens(true);
      setError(err?.message || "The request could not be sent.");
      toast(err?.message || "The request could not be sent.", "error");
    } finally {
      setSending(false);
    }
  };

  // A leg's arrival becomes the next leg's departure while that one is empty or still followed it (P3)
  const updateLeg = (i: number, patch: Partial<Leg>) =>
    setLegs((prev) =>
      prev.map((l, j) => {
        if (j === i) return { ...l, ...patch };
        if (j === i + 1 && patch.to !== undefined && (!l.from || l.from === prev[i].to)) return { ...l, from: patch.to };
        return l;
      })
    );
  const updateAircraft = (i: number, patch: Partial<LegAircraft>) => setAircraft((prev) => prev.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const updateGround = (i: number, patch: Partial<GroundLeg>) => setGround((prev) => prev.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const updateHeli = (i: number, patch: Partial<HeliLeg>) => setHeli((prev) => prev.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  // On phones the keyboard covers the lower half of the screen: bring the focused field up into what stays visible
  const keepInView = (e: React.FocusEvent<HTMLElement>) => {
    const el = e.currentTarget;
    if (typeof window === "undefined") return;
    const lift = () => {
      const vv = window.visualViewport;
      const r = el.getBoundingClientRect();
      const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      if (r.bottom > visibleBottom - 16 || r.top < 0) el.scrollIntoView({ block: "center", behavior: "smooth" });
    };
    window.setTimeout(lift, 300);
    window.visualViewport?.addEventListener("resize", lift, { once: true });
  };
  const legHead = (i: number) => `Leg ${i + 1} · ${flightLegs[i]?.from || "—"} → ${flightLegs[i]?.to || "—"}`;

  const nextLabel = step < 6 ? `Continue to ${step + 1}` : "";
  const nav = (
    <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14 }}>
      {step > 1 ? (
        <button type="button" className="btn" onClick={() => go(step - 1)}>
          Back
        </button>
      ) : (
        <span />
      )}
      {step < 6 && (
        <button type="button" className="btn p" onClick={() => go(step + 1)}>
          {nextLabel}
        </button>
      )}
    </div>
  );

  return (
    <div className={estimateOpen ? "nr-est-open" : undefined}>
      <div className="ph">
        <div>
          <h1>New request</h1>
          <div className="s">{step === 1 ? "Pick an existing client; details fill in automatically." : `Step ${step} of 6${client ? ` · ${client.name}` : ""}`}</div>
        </div>
        <div className="acts">
          <button
            type="button"
            className="link"
            onClick={() => setEstimateOpen((v) => !v)}
            aria-expanded={estimateOpen}
            aria-controls="nr-estimate-panel"
            style={{ background: "none", border: 0, padding: 0, cursor: "pointer", font: "inherit" }}
          >
            {estimateOpen ? "Hide price estimate" : "Price estimate"}
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "230px minmax(0,1fr)", gap: 16, alignItems: "start" }}>
        <div className="card steps" style={{ padding: 8 }}>
          {STEPS.map((label, i) => {
            const n = i + 1;
            return (
              <a key={label} role="button" tabIndex={0} className={`${n === step ? "on" : ""} ${n < step ? "dn" : ""}`} onClick={() => go(n)} onKeyDown={(e) => e.key === "Enter" && go(n)}>
                <i>{n < step ? "✓" : n}</i>
                {label}
              </a>
            );
          })}
        </div>

        <div className="card">
          {/* ───────── 1 · Client ───────── */}
          {step === 1 && (
            <div>
              <h2>Who is the client?</h2>
              <label className={labelCls}>Search my clients</label>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, owner or email" className={`${fieldCls} py-3`} />
              {clientError && <div className="text-[14px] text-[#F08C8C] mt-3">{clientError}</div>}
              {clients && filteredClients.length > 0 && (
                <div className="mt-4 border border-[#263345] rounded-xl overflow-hidden">
                  {filteredClients.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setClient(c)}
                      className={`w-full text-left px-5 py-3.5 border-b border-[#263345] last:border-0 transition-colors ${
                        client?.id === c.id ? "bg-[#16233A]" : "hover:bg-white/[0.03]"
                      }`}
                    >
                      <span className="text-[18px] font-bold text-white">{c.name}</span>
                      <span className="text-[15px] text-[#A8B3C2]">
                        {" "}
                        · {c.authorisedPerson} ({c.type === "Person" ? "client" : "owner"}){c.assistant ? ` · ${c.assistant} (assistant)` : ""} · {c.trips}{" "}
                        trip{c.trips === 1 ? "" : "s"}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {clients && filteredClients.length === 0 && (
                <div className="mt-4 text-[15px] text-[#93A1B5]">{search ? "No client matches." : "You have no clients yet."}</div>
              )}
              <p className="text-[15px] text-[#A8B3C2] mt-4 mb-0">
                Not in your list?{" "}
                <button type="button" onClick={() => setAdding(true)} className="text-[#C9A24A] underline underline-offset-4">
                  Add a new client
                </button>
                : company, authorised owner, assistant (optional), email, WhatsApp.
              </p>
              {client && (
                <div className="mt-5 border border-[#263345] rounded-xl px-6 py-5 bg-[#0F1724]">
                  <div className="text-[15px] text-[#A8B3C2]">Selected</div>
                  <div className="text-[20px] font-bold text-white mt-2">{client.name}</div>
                  <div className="text-[15px] text-[#A8B3C2] mt-2">
                    Authorised owner: {client.authorisedPerson} · Documents to: {client.documentsTo}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ───────── 2 · Route & dates ───────── */}
          {step === 2 && (
            <div>
              <h2>Route &amp; dates</h2>
              <div className="flex flex-wrap gap-3 mb-5">
                {(
                  [
                    ["one_way", "One way"],
                    ["round_trip", "Round trip"],
                    ["multi_leg", "Multi-leg"]
                  ] as [TripType, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setTripType(k);
                      if (k === "multi_leg" && legs.length < 2) setLegs((prev) => [...prev, { ...emptyLeg(), from: prev[0].to }]);
                      if (k !== "multi_leg") setLegs((prev) => [prev[0]]);
                    }}
                    className={pillCls(tripType === k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="space-y-4">
                {legs.map((l, i) => (
                  <div key={i} className={boxCls}>
                    <div className="flex items-center justify-between">
                      <div className={legTitleCls}>Leg {i + 1}</div>
                      {tripType === "multi_leg" && legs.length > 2 && (
                        <button type="button" onClick={() => setLegs((prev) => prev.filter((_, j) => j !== i))} className="text-[13px] text-[#F08C8C]">
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>From</label>
                        <CuratorAirportInput value={l.from} onChange={(code) => updateLeg(i, { from: code })} />
                      </div>
                      <div>
                        <label className={labelCls}>To</label>
                        <CuratorAirportInput value={l.to} onChange={(code) => updateLeg(i, { to: code })} />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                      <div>
                        <label className={labelCls}>Date</label>
                        <input
                          type="date"
                          min={i > 0 && legs[i - 1]?.date && legs[i - 1].date > today ? legs[i - 1].date : today}
                          value={l.date}
                          onChange={(e) => updateLeg(i, { date: e.target.value })}
                          className={`${fieldCls} ${legDateFlag(i) ? "!border-[#F08C8C]" : ""}`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Departure (local)</label>
                        <input type="time" value={l.time} onChange={(e) => updateLeg(i, { time: e.target.value })} className={fieldCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Flexibility</label>
                        <select value={l.flex} onChange={(e) => updateLeg(i, { flex: e.target.value })} className={fieldCls}>
                          {FLEX.map((f) => (
                            <option key={f}>{f}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {legDateFlag(i) && (
                      <div className="mt-2.5 text-[13px] text-[#F08C8C] bg-[#3A161A]/60 border border-[#F08C8C]/40 rounded-lg px-3 py-2">
                        {legDateFlag(i)}
                      </div>
                    )}
                  </div>
                ))}
                {tripType === "round_trip" && (
                  <div className={boxCls}>
                    <div className={legTitleCls}>
                      Leg 2 · return · {legs[0].to || "—"} → {legs[0].from || "—"}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className={labelCls}>Date</label>
                        <input
                          type="date"
                          min={legs[0]?.date && legs[0].date > today ? legs[0].date : today}
                          value={ret.date}
                          onChange={(e) => setRet({ ...ret, date: e.target.value })}
                          className={`${fieldCls} ${legDateFlag(1) ? "!border-[#F08C8C]" : ""}`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Departure (local)</label>
                        <input type="time" value={ret.time} onChange={(e) => setRet({ ...ret, time: e.target.value })} className={fieldCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Flexibility</label>
                        <select value={ret.flex} onChange={(e) => setRet({ ...ret, flex: e.target.value })} className={fieldCls}>
                          {FLEX.map((f) => (
                            <option key={f}>{f}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {legDateFlag(1) && (
                      <div className="mt-2.5 text-[13px] text-[#F08C8C] bg-[#3A161A]/60 border border-[#F08C8C]/40 rounded-lg px-3 py-2">
                        {legDateFlag(1)}
                      </div>
                    )}
                  </div>
                )}
                {tripType === "multi_leg" && (
                  <GhostButton onClick={() => setLegs((prev) => [...prev, { ...emptyLeg(), from: prev[prev.length - 1].to }])}>+ Add leg</GhostButton>
                )}
              </div>
              <div className={`${boxCls} mt-5`}>
                <div className={legTitleCls}>On board, per leg</div>
                <div className="space-y-3">
                  {flightLegs.map((l, i) => (
                    <div key={i} className="grid grid-cols-1 md:grid-cols-[1fr_160px_auto_auto] gap-3 items-end">
                      <div className="text-[15px] text-white pb-3">
                        <span className="font-mono font-bold">Leg {i + 1}</span> <span className="text-[#93A1B5]">{l.from || "—"} → {l.to || "—"}</span>
                      </div>
                      <div>
                        <label className={labelCls}>Passengers</label>
                        {i === 0 ? (
                          <input type="number" min={1} value={passengers} onChange={(e) => setPassengers(e.target.value)} className={`${fieldCls} py-3`} />
                        ) : (
                          <input
                            type="number"
                            min={1}
                            value={legPax[i] ?? ""}
                            placeholder={`${passengers || "—"} · same as leg 1`}
                            onChange={(e) =>
                              setLegPax((list) => {
                                const next = [...list];
                                next[i] = e.target.value;
                                return next;
                              })
                            }
                            className={`${fieldCls} py-3`}
                          />
                        )}
                      </div>
                      <div className="pb-3">
                        <Check checked={onLeg(petLegs, i)} onChange={(v) => setLegFlag("pets", i, v)}>
                          Pets
                        </Check>
                      </div>
                      <div className="pb-3">
                        <Check checked={onLeg(weaponLegs, i)} onChange={(v) => setLegFlag("weapons", i, v)}>
                          Weapons
                        </Check>
                      </div>
                    </div>
                  ))}
                </div>
                {flightLegs.length > 1 && <p className="text-[13px] text-[#93A1B5] mt-3 mb-0">Legs 2 and on follow leg 1 until you change them.</p>}
                {(hasPets || hasWeapons) && <p className="text-[13px] text-[#93A1B5] mt-1 mb-0">Add the {[hasPets ? "pet" : "", hasWeapons ? "weapon" : ""].filter(Boolean).join(" and ")} details in step 4.</p>}
              </div>
              <p className="text-[15px] text-[#A8B3C2] mt-5 mb-0">Each leg uses 1 token when the request is sent.</p>
            </div>
          )}

          {/* ───────── 3 · Aircraft ───────── */}
          {step === 3 && (
            <div>
              <h2>Aircraft and options</h2>
              <div className="mb-6">
                <div className="text-[14px] text-[#A8B3C2] mb-2">How many options should the desk offer?</div>
                <div className="flex flex-wrap gap-3">
                  {[1, 2, 3, 4].map((n) => (
                    <button key={n} type="button" onClick={() => setOptionsWanted(n)} className={pillCls(optionsWanted === n)}>
                      {n === 1 ? "1 · one aircraft" : `${n} options`}
                    </button>
                  ))}
                </div>
                {optionsWanted > 1 && (
                  <p className="text-[13px] text-[#93A1B5] mt-2 mb-0">The desk compares {optionsWanted} aircraft. Option A uses the category below; pick a category for each other option.</p>
                )}
                {optionsWanted > 1 &&
                  Array.from({ length: optionsWanted - 1 }, (_, k) => k + 1).map((k) => (
                    <div key={k} className="mt-3">
                      <div className="text-[14px] text-[#A8B3C2] mb-2">Option {"ABCD"[k]} · category</div>
                      <div className="flex flex-wrap gap-2.5">
                        {CATEGORIES.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() =>
                              setOptionCats((prev) => {
                                const next = [...prev];
                                next[k] = c;
                                return next;
                              })
                            }
                            className={pillCls(optionCats[k] === c, "sm")}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
              {flightLegs.length > 1 && (
                <div className="flex flex-wrap gap-3 mb-5">
                  <button type="button" onClick={() => setAircraftMode("same")} className={pillCls(aircraftMode === "same")}>
                    Same aircraft on all legs
                  </button>
                  <button type="button" onClick={() => setAircraftMode("per_leg")} className={pillCls(aircraftMode === "per_leg")}>
                    Different aircraft per leg
                  </button>
                </div>
              )}
              <div className="space-y-4">
                {(aircraftMode === "same" ? [0] : flightLegs.map((_, i) => i)).map((i) => {
                  const a = aircraft[i] || { category: "", model: "", why: "" };
                  const l = flightLegs[i];
                  return (
                    <div key={i} className={boxCls}>
                      <div className={legTitleCls}>
                        {aircraftMode === "same"
                          ? flightLegs.length > 1
                            ? `All ${flightLegs.length} legs`
                            : `Leg 1 · ${l.from || "—"} → ${l.to || "—"}${l.date ? ` · ${dayShort(l.date)}` : ""}`
                          : `Leg ${i + 1} · ${l.from || "—"} → ${l.to || "—"}${l.date ? ` · ${dayShort(l.date)}` : ""}`}
                      </div>
                      <div className="flex flex-wrap gap-2.5 mb-4">
                        {CATEGORIES.map((c) => (
                          <button key={c} type="button" onClick={() => updateAircraft(i, { category: c })} className={pillCls(a.category === c)}>
                            {c}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className={labelCls}>Preferred model (optional)</label>
                          <input value={a.model} onChange={(e) => updateAircraft(i, { model: e.target.value })} className={fieldCls} />
                        </div>
                        <div>
                          <label className={labelCls}>Why (optional)</label>
                          <input value={a.why} onChange={(e) => updateAircraft(i, { why: e.target.value })} className={fieldCls} />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ───────── 4 · Passengers, luggage, pets ───────── */}
          {step === 4 && (
            <div>
              <h2>Luggage, pets and weapons</h2>
              <p className="text-[14px] text-[#93A1B5] mt-0 mb-2">
                Passengers: {flightLegs.map((_, i) => paxOfLeg(i) || "—").join(" / ")} {flightLegs.length > 1 ? "(per leg)" : ""} · set in step 2.
              </p>
              <div className="mt-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                  <h3 className="text-[17px] font-semibold text-white m-0">Luggage by size</h3>
                  <span className="text-[14px] text-[#A8B3C2]">
                    {allBags > 0 ? `${allBags} piece${allBags === 1 ? "" : "s"} in all · ${holdBags} in the hold` : "Leave at 0 if there is no luggage"}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {BAG_SIZES.map((b) => (
                    <div key={b.key}>
                      <label className={labelCls}>{b.label}</label>
                      <input
                        type="number"
                        min={0}
                        max={99}
                        inputMode="numeric"
                        value={bags[b.key]}
                        placeholder="0"
                        onChange={(e) => setBags((prev) => ({ ...prev, [b.key]: e.target.value.replace(/[^0-9]/g, "").slice(0, 2) }))}
                        className={`${fieldCls} py-3`}
                      />
                      <div className="text-[13px] text-[#A8B3C2] mt-1.5">{b.hint}</div>
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                  <div className="md:col-span-2">
                    <label className={labelCls}>Oversize items</label>
                    <input value={oversize} onChange={(e) => setOversize(e.target.value)} placeholder="e.g. Golf bag ×1, skis ×2, pram" className={`${fieldCls} py-3`} />
                  </div>
                  <div>
                    <label className={labelCls}>Total weight, approx. (kg, optional)</label>
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={luggageWeight}
                      onChange={(e) => setLuggageWeight(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                      className={`${fieldCls} py-3`}
                    />
                  </div>
                </div>
              </div>
              {hasPets && (
                <div className={`${boxCls} mt-5`}>
                  <div className={legTitleCls}>Pets · {petLegIdx.map((i) => `leg ${i + 1}`).join(", ")}</div>
                  <div className="space-y-4">
                    {pets.map((p, i) => {
                      const set = (patch: Partial<Pet>) => setPets((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <div key={i} className="grid grid-cols-[28px_1fr] gap-3 items-end">
                          <div className="text-[16px] font-bold text-white pb-3">{i + 1}</div>
                          <div className="grid grid-cols-2 md:grid-cols-[1fr_1fr_1fr_0.5fr_1fr_auto] gap-3 items-end">
                            <div>
                              <label className={labelCls}>Name (optional)</label>
                              <input value={p.name} onChange={(e) => set({ name: e.target.value })} className={fieldCls} />
                            </div>
                            <div>
                              <label className={labelCls}>Species</label>
                              <select value={p.species} onChange={(e) => set({ species: e.target.value })} className={fieldCls}>
                                {SPECIES.map((s) => (
                                  <option key={s}>{s}</option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className={labelCls}>Breed</label>
                              <input value={p.breed} onChange={(e) => set({ breed: e.target.value })} className={fieldCls} />
                            </div>
                            <div>
                              <label className={labelCls}>Weight kg</label>
                              <input type="number" min={0} value={p.weightKg} onChange={(e) => set({ weightKg: e.target.value })} className={fieldCls} />
                            </div>
                            <div>
                              <label className={labelCls}>Travels</label>
                              <select value={p.travels} onChange={(e) => set({ travels: e.target.value })} className={fieldCls}>
                                {TRAVELS.map((s) => (
                                  <option key={s}>{s}</option>
                                ))}
                              </select>
                            </div>
                            {pets.length > 1 ? (
                              <button type="button" onClick={() => setPets((prev) => prev.filter((_, j) => j !== i))} className="text-[13px] text-[#F08C8C] pb-3">
                                Remove
                              </button>
                            ) : (
                              <span />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <GhostButton className="mt-4" onClick={() => setPets((prev) => [...prev, { name: "", species: "Dog", breed: "", weightKg: "", travels: "In cabin" }])}>
                    + Add pet
                  </GhostButton>
                </div>
              )}
              {hasWeapons && (
                <div className={`${boxCls} mt-5`}>
                  <div className={legTitleCls}>Weapons · {weaponLegIdx.map((i) => `leg ${i + 1}`).join(", ")}</div>
                  <div className="space-y-4">
                    {weapons.map((w, i) => {
                      const set = (patch: Partial<Weapon>) => setWeapons((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <div key={i} className="grid grid-cols-2 md:grid-cols-[2fr_0.6fr_1.4fr_auto] gap-3 items-end">
                          <div>
                            <label className={labelCls}>Type</label>
                            <input value={w.type} placeholder="e.g. Hunting rifle" onChange={(e) => set({ type: e.target.value })} className={fieldCls} />
                          </div>
                          <div>
                            <label className={labelCls}>Count</label>
                            <input type="number" min={1} value={w.count} onChange={(e) => set({ count: e.target.value })} className={fieldCls} />
                          </div>
                          <div>
                            <label className={labelCls}>Permit number (optional)</label>
                            <input value={w.permit} onChange={(e) => set({ permit: e.target.value })} className={fieldCls} />
                          </div>
                          {weapons.length > 1 ? (
                            <button type="button" onClick={() => setWeapons((prev) => prev.filter((_, j) => j !== i))} className="text-[13px] text-[#F08C8C] pb-3">
                              Remove
                            </button>
                          ) : (
                            <span />
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <GhostButton className="mt-4" onClick={() => setWeapons((prev) => [...prev, { type: "", count: "1", permit: "" }])}>
                    + Add weapon
                  </GhostButton>
                  <p className="text-[13px] text-[#93A1B5] mt-3 mb-0">The desk arranges the declarations with the operator and the airports.</p>
                </div>
              )}
            </div>
          )}

          {/* ───────── 5 · Services ───────── */}
          {step === 5 && (
            <div>
              <h2>Services</h2>

              <div className={`${boxCls} mb-5`}>
                <h3 className="text-[18px] font-bold text-white mt-0 mb-4">Ground transportation</h3>
                <div className="flex flex-wrap gap-6 mb-4">
                  {flightLegs.map((_, i) => (
                    <Check
                      key={i}
                      checked={Boolean(ground[i]?.selected)}
                      onChange={(v) => {
                        updateGround(i, { selected: v });
                        if (v) setGroundOpen(i);
                      }}
                    >
                      Leg {i + 1}
                    </Check>
                  ))}
                </div>
                <div className="space-y-3">
                  {ground.map((g, i) =>
                    !g.selected ? null : groundOpen !== i ? (
                      <button key={i} type="button" onClick={() => setGroundOpen(i)} className="block text-left text-[15px] text-[#A8B3C2] hover:text-white">
                        {legHead(i)} —{" "}
                        {[g.departure.enabled ? `pick-up${g.departure.location ? ` from ${g.departure.location}` : ""}` : "", g.arrival.enabled ? `drop-off${g.arrival.location ? ` at ${g.arrival.location}` : ""}` : ""]
                          .filter(Boolean)
                          .join(" · ") || "no transfer chosen yet"}{" "}
                        (tap to edit)
                      </button>
                    ) : (
                      <div key={i} className={boxCls}>
                        <div className={legTitleCls}>{legHead(i)}</div>
                        <p className="text-[14px] text-[#A8B3C2] mt-0 mb-3">Choose what the client needs on this leg, then add where.</p>
                        {(["departure", "arrival"] as const).map((k) => (
                          <div key={k} className="mb-4">
                            <Check checked={g[k].enabled} onChange={(v) => updateGround(i, { [k]: { ...g[k], enabled: v } } as Partial<GroundLeg>)}>
                              {k === "arrival"
                                ? `Drop-off on arrival at ${flightLegs[i]?.to || "the destination"}`
                                : `Pick-up to the departure at ${flightLegs[i]?.from || "the airport"}`}
                            </Check>
                            {g[k].enabled && (
                              <div className="mt-3">
                                <label className={labelCls}>{k === "arrival" ? "Drop-off location (hotel or address)" : "Pick-up location (hotel or address)"}</label>
                                <div className="flex flex-col md:flex-row gap-3">
                                  <input
                                    value={g[k].location}
                                    onChange={(e) => updateGround(i, { [k]: { ...g[k], location: e.target.value } } as Partial<GroundLeg>)}
                                    className={`${fieldCls} flex-1`}
                                  />
                                  <div className="flex gap-2 shrink-0">
                                    {VEHICLES.map((v) => (
                                      <button
                                        key={v}
                                        type="button"
                                        onClick={() => updateGround(i, { [k]: { ...g[k], vehicle: v } } as Partial<GroundLeg>)}
                                        className={pillCls(g[k].vehicle === v, "sm")}
                                      >
                                        {v}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                        <div className="grid grid-cols-1 md:grid-cols-[160px_1fr] gap-3">
                          <div>
                            <label className={labelCls}>Passengers</label>
                            <input
                              type="number"
                              min={1}
                              value={g.passengers}
                              placeholder={passengers}
                              onChange={(e) => updateGround(i, { passengers: e.target.value })}
                              className={fieldCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Special requests</label>
                            <input value={g.special} onChange={(e) => updateGround(i, { special: e.target.value })} className={fieldCls} />
                          </div>
                        </div>
                      </div>
                    )
                  )}
                  {groundExtra.map((x, i) => {
                    const set = (patch: Partial<ExtraTransfer>) => setGroundExtra((prev) => prev.map((y, j) => (j === i ? { ...y, ...patch } : y)));
                    return (
                      <div key={`gx-${i}`} className={boxCls}>
                        <div className="flex items-center justify-between">
                          <div className={legTitleCls}>Extra transfer {i + 1}</div>
                          <button type="button" onClick={() => setGroundExtra((prev) => prev.filter((_, j) => j !== i))} className="text-[13px] text-[#F08C8C]">
                            Remove
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <div>
                            <label className={labelCls}>Pick-up</label>
                            <input value={x.pickup} onChange={(e) => set({ pickup: e.target.value })} className={fieldCls} />
                          </div>
                          <div>
                            <label className={labelCls}>Drop-off</label>
                            <input value={x.dropoff} onChange={(e) => set({ dropoff: e.target.value })} className={fieldCls} />
                          </div>
                          <div>
                            <label className={labelCls}>When</label>
                            <input value={x.when} onChange={(e) => set({ when: e.target.value })} placeholder="e.g. 6 Dec 19:00" className={fieldCls} />
                          </div>
                        </div>
                        <div className="flex gap-2 mt-3">
                          {VEHICLES.map((v) => (
                            <button key={v} type="button" onClick={() => set({ vehicle: v })} className={pillCls(x.vehicle === v, "sm")}>
                              {v}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <GhostButton className="mt-4" onClick={() => setGroundExtra((prev) => [...prev, { pickup: "", dropoff: "", when: "", vehicle: "Sedan" }])}>
                  + Add another transfer
                </GhostButton>
              </div>

              <div className={`${boxCls} mb-5`}>
                <h3 className="text-[18px] font-bold text-white mt-0 mb-4">Helicopter transfer</h3>
                <div className="flex flex-wrap gap-6 mb-4">
                  {flightLegs.map((_, i) => (
                    <Check
                      key={i}
                      checked={Boolean(heli[i]?.selected)}
                      onChange={(v) => updateHeli(i, { selected: v, from: heli[i]?.from || flightLegs[i]?.to || "" })}
                    >
                      Leg {i + 1}
                    </Check>
                  ))}
                </div>
                <div className="space-y-3">
                  {[...heli.map((h, i) => ({ h, i, extra: false as const })), ...heliExtra.map((h, i) => ({ h, i, extra: true as const }))].map(({ h, i, extra }) => {
                    if (!extra && !h.selected) return null;
                    const set = (patch: Partial<HeliLeg & { when: string }>) =>
                      extra ? setHeliExtra((prev) => prev.map((y, j) => (j === i ? { ...y, ...patch } : y))) : updateHeli(i, patch);
                    return (
                      <div key={`${extra ? "hx" : "h"}-${i}`} className={boxCls}>
                        <div className="flex items-center justify-between">
                          <div className={legTitleCls}>{extra ? `Extra helicopter transfer ${i + 1}` : `Leg ${i + 1} · on arrival`}</div>
                          {extra && (
                            <button type="button" onClick={() => setHeliExtra((prev) => prev.filter((_, j) => j !== i))} className="text-[13px] text-[#F08C8C]">
                              Remove
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-[120px_1fr_1fr_1fr] gap-3">
                          <div>
                            <label className={labelCls}>Passengers</label>
                            <input type="number" min={1} value={h.passengers} placeholder={passengers} onChange={(e) => set({ passengers: e.target.value })} className={fieldCls} />
                          </div>
                          <div>
                            <label className={labelCls}>Helicopter type</label>
                            <select value={h.type} onChange={(e) => set({ type: e.target.value })} className={fieldCls}>
                              {["Twin-engine", "Single-engine", "VIP twin-engine (AW139 / EC155)"].map((t) => (
                                <option key={t}>{t}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className={labelCls}>From</label>
                            <input value={h.from} onChange={(e) => set({ from: e.target.value })} className={fieldCls} />
                          </div>
                          <div>
                            <label className={labelCls}>To</label>
                            <input value={h.to} onChange={(e) => set({ to: e.target.value })} className={fieldCls} />
                          </div>
                        </div>
                        <div className="mt-3">
                          <label className={labelCls}>Luggage</label>
                          <input value={h.luggage} onChange={(e) => set({ luggage: e.target.value })} className={fieldCls} />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <GhostButton className="mt-4" onClick={() => setHeliExtra((prev) => [...prev, { ...emptyHeli(), selected: true, when: "" }])}>
                  + Add another helicopter transfer
                </GhostButton>
              </div>

              <div className="flex flex-wrap gap-8">
                <Check checked={catering} onChange={setCatering}>
                  Catering
                </Check>
                <Check checked={deicing} onChange={setDeicing}>
                  De-icing protection
                </Check>
                <Check checked={meetAssist} onChange={setMeetAssist}>
                  Meet &amp; assist at terminal
                </Check>
              </div>
              <p className="text-[15px] text-[#A8B3C2] mt-3 mb-0">No prices here: the desk prices each service in the quote.</p>
            </div>
          )}

          {/* ───────── 6 · Margin & send ───────── */}
          {step === 6 && (
            <div>
              <h2>Margin &amp; send</h2>
              <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4 items-end">
                <div>
                  <label className={labelCls}>Your margin %</label>
                  <input type="number" min={0} max={CURATOR_RATE_CAP} step={0.5} value={marginPct} onChange={(e) => setMarginPct(e.target.value)} className={`${fieldCls} py-3`} />
                </div>
                <p className="text-[15px] text-[#A8B3C2] m-0 pb-3">
                  Up to {CURATOR_RATE_CAP} %, added on top of the net price. The client sees only the final price.
                  {Number(marginPct) > CURATOR_RATE_CAP && <span className="block text-[#F2A7A0] mt-1">The most you can set is {CURATOR_RATE_CAP} %. Talk to the desk if this trip needs more.</span>}
                </p>
              </div>
              <div className={`${boxCls} mt-5 space-y-2 text-[16px]`}>
                <div className="text-white">
                  <span className="text-[#A8B3C2]">Client:</span> {client?.name || "—"}
                </div>
                {flightLegs.map((l, i) => (
                  <div key={i} className="text-white">
                    <span className="text-[#A8B3C2]">Leg {i + 1}:</span> <span className="font-mono">{l.from} → {l.to}</span> · {dayShort(l.date)}
                    {l.time ? ` ${l.time} LT` : ""} ·{" "}
                    {(aircraftMode === "same" ? aircraft[0] : aircraft[i])?.category || "any category"}
                    {(aircraftMode === "same" ? aircraft[0] : aircraft[i])?.model ? ` (${(aircraftMode === "same" ? aircraft[0] : aircraft[i])?.model})` : ""}
                  </div>
                ))}
                {optionsWanted > 1 && (
                  <div className="text-white">
                    <span className="text-[#A8B3C2]">Options:</span>{" "}
                    {Array.from({ length: optionsWanted }, (_, k) => `${"ABCD"[k]} ${k === 0 ? aircraft[0]?.category || "any" : optionCats[k] || "any"}`).join(" · ")}
                  </div>
                )}
                <div className="text-white">
                  <span className="text-[#A8B3C2]">Passengers:</span> {flightLegs.length > 1 ? flightLegs.map((_, i) => paxOfLeg(i) || "—").join(" / ") : passengers || "—"} · {bagsText(bags) || "no luggage"}
                  {Number(luggageWeight) > 0 ? ` · ≈ ${luggageWeight} kg` : ""}
                  {oversize ? ` · ${oversize}` : ""}
                  {hasPets ? ` · ${pets.length} pet${pets.length === 1 ? "" : "s"} (leg ${petLegIdx.map((i) => i + 1).join(", ")})` : ""}
                  {hasWeapons ? ` · weapons (leg ${weaponLegIdx.map((i) => i + 1).join(", ")})` : ""}
                </div>
                <div className="text-white">
                  <span className="text-[#A8B3C2]">Services:</span>{" "}
                  {[
                    ground.some((g) => g.selected) || groundExtra.length ? "ground transport" : "",
                    heli.some((h) => h.selected) || heliExtra.length ? "helicopter" : "",
                    catering ? "catering" : "",
                    deicing ? "de-icing protection" : "",
                    meetAssist ? "meet & assist" : ""
                  ]
                    .filter(Boolean)
                    .join(", ") || "none"}
                </div>
              </div>
              <div className="mt-5">
                <label className={labelCls}>Note to the desk (optional)</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onFocus={keepInView}
                  rows={3}
                  className={`${fieldCls} resize-none`}
                  style={{ scrollMarginBottom: 120 }}
                />
              </div>
              <p className="text-[15px] text-[#A8B3C2] mt-5 mb-0">
                This request uses <strong className="text-white">{tokenCost} token{tokenCost === 1 ? "" : "s"}</strong> (1 per leg).
                {balance !== null ? ` Your balance: ${balance}.` : ""}
              </p>
              {error && (
                <div className="mt-4 text-[14px] text-[#F08C8C]">
                  {error}{" "}
                  {needTokens && (
                    <Link href="/agent/tokens" className={goldLinkCls}>
                      Buy tokens
                    </Link>
                  )}
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14 }}>
                <button type="button" className="btn" onClick={() => go(5)}>
                  Back
                </button>
                <button type="button" className="btn p" onClick={submit} disabled={sending || practice} title={practice ? "Sign your Curator agreement first" : undefined}>
                  {sending ? "Sending…" : `Send request · ${tokenCost} token${tokenCost === 1 ? "" : "s"}`}
                </button>
              </div>
              {practice && (
                <p className="mu" style={{ marginTop: 8 }}>
                  Practice account: requests are not sent, and no tokens are used.{" "}
                  <Link href="/agent/documents" className={goldLinkCls}>
                    Sign the Curator agreement
                  </Link>
                </p>
              )}
            </div>
          )}

          {step < 6 && error && <div className="mt-4 text-[14px] text-[#F08C8C]">{error}</div>}
          {step < 6 && nav}
        </div>
      </div>

      {estimateOpen && (
        <>
          <div className="nr-est-backdrop" onClick={() => setEstimateOpen(false)} aria-hidden="true" />
          <aside id="nr-estimate-panel" className="nr-est-panel" role="dialog" aria-label="Price estimate">
            <div className="nr-est-head">
              <h2 style={{ margin: 0 }}>Price estimate</h2>
              <button type="button" className="btn" onClick={() => setEstimateOpen(false)} aria-label="Close the price estimate">
                Close
              </button>
            </div>
            <p className="mu" style={{ margin: "0 0 12px" }}>
              Worked out from the request so far and updated as you type. Trying other values here does not change your request.{" "}
              <span className="link" role="button" tabIndex={0} onClick={() => setEstimateReset((n) => n + 1)} onKeyDown={(e) => e.key === "Enter" && setEstimateReset((n) => n + 1)}>
                Reset to my request
              </span>
            </p>
            <AgentPriceEstimateView key={estimateKey} embedded seed={estimateSeed} onUseCategory={applyEstimateCategory} />
          </aside>
        </>
      )}

      {adding && (
        <AddClientModal
          onClose={() => setAdding(false)}
          onSaved={(id) => {
            setAdding(false);
            loadClients(id);
          }}
        />
      )}
    </div>
  );
}
