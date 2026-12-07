"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { MoneyNote } from "@/types/aviation";
import { Booking, TripServiceItem, TripServiceType } from "@/types/aviation";
import { api } from "@/lib/api";
import { invoiceDocBooking, creditNoteDocBooking } from "@/lib/financeDocs";
import { deriveTripServices, formatDay, formatMoney, makeActivity } from "./tripTabUtils";

interface TripServicesTabProps {
  trip: Booking;
  onSave: (updates: Partial<Booking>) => void;
  /** Opens an invoice or credit-note document. */
  onOpenDocument: (booking: Booking, type: "invoice" | "credit_note") => void;
  userName: string;
}

const labelCls = "block text-[12px] font-bold uppercase text-slate-400 tracking-wider mb-1";
const inputCls =
  "w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900 disabled:bg-slate-50 disabled:text-slate-500";
const pillCls = (on: boolean) =>
  `px-2.5 py-1 rounded-full border text-[12px] font-medium transition-all ${
    on ? "bg-[#0B1320] text-white border-[#0B1320]" : "bg-white text-slate-700 border-slate-200 hover:border-slate-400"
  }`;

const STATUS: Record<TripServiceItem["status"], { label: string; cls: string }> = {
  requested: { label: "Requested", cls: "bg-amber-50 text-amber-800 border-amber-200/70" },
  requested_operator: { label: "Requested from operator", cls: "bg-slate-100 text-slate-700 border-slate-200/70" },
  confirmed: { label: "Confirmed with supplier", cls: "bg-emerald-50 text-emerald-700 border-emerald-200/70" },
  cancelled: { label: "Cancelled", cls: "bg-rose-50 text-rose-700 border-rose-200/70" }
};

const parseMoney = (v: string) => Math.max(0, parseFloat(String(v).replace(/[^0-9.]/g, "")) || 0);

export default function TripServicesTab({ trip, onSave, onOpenDocument, userName }: TripServicesTabProps) {
  const legs = trip.legs || [];
  const currency = trip.pricing?.currency || "EUR";
  const saved: TripServiceItem[] = useMemo(() => trip.tripServices ?? deriveTripServices(trip), [trip]);
  const [items, setItems] = useState<TripServiceItem[]>(saved);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, { client?: string; supplier?: string }>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  // After booking, any price change to a service is a booking revision (build pack rule, P2-6): new version,
  // revised agreement for the client to sign, supplementary invoice or credit note
  const t: any = trip;
  const booked = Boolean(
    t.isBooked || t.isContractSigned || t.contractSignedDate || ["booked", "paid", "accepted", "contract_signed", "confirmed", "dispatched", "in_flight", "completed", "flown"].includes(String(t.status || "").toLowerCase())
  );
  const reviseHref = (cancel?: string) => `/bookings/${encodeURIComponent(trip.id)}/revise?change=services${cancel ? `&cancel=${encodeURIComponent(cancel)}` : ""}`;

  useEffect(() => {
    setItems(saved);
  }, [saved]);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  };

  const legLabel = (n?: number) => {
    if (!n) return legs.length > 1 ? "all legs" : "leg 1";
    const l = legs[n - 1];
    return l ? `leg ${n}` : `leg ${n}`;
  };

  const titleFor = (s: TripServiceItem) => {
    const where =
      s.timing && s.airport
        ? ` · ${s.timing === "both" ? "arrival and departure" : `on ${s.timing}`} ${s.airport}`
        : s.timing
        ? ` · on ${s.timing}`
        : "";
    if (s.type === "limousine") return `${s.vehicle === "Luxury" ? "Ground transfer · limousine" : `Ground transfer${s.vehicle ? ` · ${s.vehicle.toLowerCase()}` : ""}`} · ${legLabel(s.legNumber)}${where}`;
    if (s.type === "helicopter") return `Helicopter transfer · ${legLabel(s.legNumber)}${where}`;
    if (s.type === "catering") return `Catering · ${legLabel(s.legNumber)}`;
    const at = s.where === "arrival" ? ` · at ${legs[(s.legNumber || 1) - 1]?.destination?.icao || "arrival"}` : s.where === "departure" ? ` · at ${legs[(s.legNumber || 1) - 1]?.origin?.icao || "departure"}` : "";
    return `${s.title || s.label || "Custom service"}${s.legNumber ? ` · ${legLabel(s.legNumber)}` : ""}${at}`;
  };

  const persist = (next: TripServiceItem[], activityText?: string, extra: Partial<Booking> = {}) => {
    setItems(next);
    onSave({
      tripServices: next,
      ...(activityText
        ? { itineraryActivity: [makeActivity(userName, activityText, "other", "services"), ...(trip.itineraryActivity || [])] }
        : {}),
      ...extra
    });
  };

  const patchLocal = (id: string, patch: Partial<TripServiceItem>) =>
    setItems((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  /** Saves a field change (on blur, or right away for selects and pills). */
  const commit = (id: string, patch: Partial<TripServiceItem> = {}) => {
    const next = items.map((s) => (s.id === id ? { ...s, ...patch } : s));
    if (JSON.stringify(next) === JSON.stringify(saved)) return;
    persist(next);
  };

  // ---------- add ----------
  const addService = (type: TripServiceType) => {
    const firstLeg = legs[0];
    const pax = firstLeg?.passengers?.length || firstLeg?.paxCount || 1;
    const base: TripServiceItem = {
      id: `svc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      legNumber: type === "catering" && legs.length > 1 ? 0 : 1,
      clientPrice: 0,
      supplierCost: 0,
      status: "requested",
      source: "added",
      billing: "not_billed",
      addedAt: new Date().toISOString(),
      addedBy: userName
    };
    let item: TripServiceItem = base;
    if (type === "limousine") {
      item = { ...base, timing: "arrival", airport: firstLeg?.destination?.icao, location: "", vehicle: "Luxury", passengers: pax };
    } else if (type === "helicopter") {
      item = {
        ...base,
        timing: "arrival",
        airport: firstLeg?.destination?.icao,
        from: firstLeg?.destination?.name || firstLeg?.destination?.icao || "",
        to: "",
        helicopterType: "Twin-engine, e.g. AW109",
        passengers: pax,
        luggage: ""
      };
    } else if (type === "catering") {
      item = { ...base, menu: "VIP menu 1", dietary: "", included: false, status: "requested_operator" };
    } else {
      item = { ...base, title: "Custom service", instructions: "" };
    }
    persist([item, ...items], `${titleFor(item)} added`);
    flash("Service added. Fill in the details and the client price, then bill it.");
  };

  // ---------- billing (invoices and credit notes live in the trip ledger on the backend) ----------
  const totals = () => {
    const total = Number(trip.pricing?.totalFlightPrice) || 0;
    const services = Number(trip.pricing?.additionalServicesTotal) || 0;
    const subtotal = Number(trip.pricing?.subtotal) || total;
    return { total, services, subtotal };
  };

  const billAddedService = async (s: TripServiceItem) => {
    const price = s.included ? 0 : Number(s.clientPrice) || 0;
    if (price <= 0) {
      flash("Set a client price first (an included service has nothing to bill).");
      return;
    }
    const label = titleFor(s);
    setWorking(s.id);
    try {
      const res = await api.registry.createInvoice(trip.id, {
        amount: price,
        purpose: "Additional service",
        line: `Additional service · ${label}`,
        kind: "additional"
      });
      const inv = [...(res.data?.invoices || [])].reverse().find((i: any) => i.line === `Additional service · ${label}`);
      const number = inv?.number || "";
      const { total, services, subtotal } = totals();
      const next = items.map((x) => (x.id === s.id ? { ...x, billing: "invoiced" as const, invoiceNumber: number } : x));
      persist(next, `${label} billed on invoice ${number} · ${formatMoney(price, currency)}`, {
        pricing: { ...trip.pricing, additionalServicesTotal: services + price, subtotal: subtotal + price, totalFlightPrice: total + price },
        manualServices: [
          ...(trip.manualServices || []),
          { id: `svc-line-${s.id}`, name: label, price, details: [s.location, s.vehicle, s.menu, s.instructions].filter(Boolean).join(" · ") }
        ]
      });
      if (number) onOpenDocument(invoiceDocBooking(trip, { number, amount: price }), "invoice");
    } catch (err: any) {
      flash(err?.message || "The invoice could not be created. Try again.");
    } finally {
      setWorking(null);
    }
  };

  const cancelService = async (s: TripServiceItem, withBalance = false) => {
    setConfirmCancel(null);
    const label = titleFor(s);
    // Not billed yet: simply remove it
    if (s.billing === "not_billed") {
      persist(items.filter((x) => x.id !== s.id), `${label} removed`);
      return;
    }
    const price = s.included ? 0 : Number(s.clientPrice) || 0;
    const { total, services, subtotal } = totals();
    // The cancelled service leaves the price lines too, so the price build and the Curator's commission count
    // active services only (P1-6)
    const lineKey = String(label).toLowerCase();
    let dropped = false;
    const keptLines = (trip.manualServices || []).filter((m: any) => {
      if (dropped || !m) return true;
      const hit = m.id === `svc-line-${s.id}` || String(m.name || "").toLowerCase() === lineKey;
      if (hit) dropped = true;
      return !hit;
    });
    const lowerPricing: Partial<Booking> =
      price > 0
        ? {
            pricing: {
              ...trip.pricing,
              additionalServicesTotal: Math.max(0, services - price),
              subtotal: Math.max(0, subtotal - price),
              totalFlightPrice: Math.max(0, total - price)
            },
            ...(dropped ? { manualServices: keptLines } : {})
          }
        : {};
    if (price <= 0) {
      persist(items.map((x) => (x.id === s.id ? { ...x, status: "cancelled" as const } : x)), `${label} cancelled`);
      return;
    }
    setWorking(s.id);
    try {
      // Credit the client against the invoice the service was billed on (or the charter invoice for quote services)
      const ledger = (await api.registry.ledger(trip.id)).data;
      const invoices: any[] = ledger?.invoices || [];
      const againstInv =
        invoices.find((i) => i.number === s.invoiceNumber && !["combined", "void"].includes(i.status)) ||
        invoices.find((i) => i.combinedFrom?.includes?.(s.invoiceNumber)) ||
        invoices.find((i) => i.kind === "charter" && !["combined", "void"].includes(i.status)) ||
        invoices.find((i) => !["combined", "void"].includes(i.status) && i.amount - i.credited >= price);
      if (!againstInv) {
        // The trip is not invoiced yet (still a quote): the price simply comes off the total
        persist(items.map((x) => (x.id === s.id ? { ...x, status: "cancelled" as const } : x)), `${label} cancelled`, lowerPricing);
        return;
      }
      const res = await api.registry.createCreditNote(trip.id, {
        against: againstInv.number,
        reasonCategory: "Cancellation",
        amount: Math.min(price, Math.max(0, againstInv.amount - againstInv.credited)),
        internalNote: `Service cancelled · ${label}`,
        output: "credit_only"
      });
      const note = (res.data?.creditNotes || []).find((n: any) => n.internalNote === `Service cancelled · ${label}`);
      // Optionally one clean invoice for what is still open on that invoice
      let balanceInvoice = "";
      if (withBalance) {
        const after = (res.data?.invoices || []).find((i: any) => i.number === againstInv.number);
        if (after && Number(after.open) > 0.005) {
          const re = await api.registry.reissueInvoice(trip.id, againstInv.number);
          const fresh = [...(re.data?.invoices || [])].reverse().find((i: any) => i.reissuedFrom === againstInv.number);
          balanceInvoice = fresh?.number || "";
        }
      }
      persist(
        items.map((x) => (x.id === s.id ? { ...x, status: "cancelled" as const, cancelCreditNoteNumber: note?.number } : x)),
        `${label} cancelled · credit note ${note?.number || ""} · ${formatMoney(price, currency)} back to the client${balanceInvoice ? ` · invoice ${balanceInvoice} for the balance` : ""}`,
        lowerPricing
      );
      flash(
        `Credit note ${note?.number || ""} created. It is on the Curator's trip page with a message.${
          balanceInvoice ? ` Invoice ${balanceInvoice} for the balance is on the Curator's trip page.` : ""
        }`
      );
    } catch (err: any) {
      flash(err?.message || "The credit note could not be created. Try again.");
    } finally {
      setWorking(null);
    }
  };

  const commitPrice = (s: TripServiceItem, which: "client" | "supplier") => {
    const draft = priceDrafts[s.id]?.[which];
    if (draft === undefined) return;
    const value = parseMoney(draft);
    setPriceDrafts((prev) => ({ ...prev, [s.id]: { ...prev[s.id], [which]: undefined } }));
    const before = Number(which === "client" ? s.clientPrice : s.supplierCost) || 0;
    if (Math.abs(value - before) < 0.005) return;
    const patch: Partial<TripServiceItem> = which === "client" ? { clientPrice: value } : { supplierCost: value };
    // Already billed (or in the quoted total): the new figure replaces the old one, and Money gets a note to check
    // whether an invoice (client owes more) or a credit note (money back) is needed. Supplier cost is margin only.
    const billed = s.billing !== "not_billed" || s.source === "quote";
    if (!billed || s.status === "cancelled") {
      commit(s.id, patch);
      return;
    }
    const label = titleFor(s);
    const diff = Math.round((value - before) * 100) / 100;
    const note: MoneyNote = {
      id: `mn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      by: userName,
      serviceId: s.id,
      label,
      kind: which === "supplier" ? "cost" : diff > 0 ? "invoice" : "credit_note",
      amount: Math.abs(diff),
      from: before,
      to: value,
      against: s.invoiceNumber || undefined,
      status: "open"
    };
    const next = items.map((x) => (x.id === s.id ? { ...x, ...patch } : x));
    const what = which === "client" ? "Client price" : "Supplier cost";
    persist(
      next,
      `${what} of ${label} changed from ${formatMoney(before, currency)} to ${formatMoney(value, currency)}${which === "client" ? " · Money: check invoice or credit note" : ""}`,
      { moneyNotes: [note, ...((trip as any).moneyNotes || [])] } as Partial<Booking>
    );
    flash(
      which === "client"
        ? `${what} changed. Money has a note to ${diff > 0 ? `invoice ${formatMoney(diff, currency)} more` : `credit ${formatMoney(-diff, currency)} back`} once confirmed.`
        : `${what} changed. Money has a note (margin only, the client price is unchanged).`
    );
  };

  const priceInput = (s: TripServiceItem, which: "client" | "supplier", locked: boolean) => {
    const raw = which === "client" ? s.clientPrice : s.supplierCost;
    const draft = priceDrafts[s.id]?.[which];
    return (
      <input
        type="text"
        inputMode="decimal"
        disabled={locked}
        value={draft !== undefined ? draft : formatMoney(raw, currency)}
        onFocus={() => setPriceDrafts((prev) => ({ ...prev, [s.id]: { ...prev[s.id], [which]: raw ? String(raw) : "" } }))}
        onChange={(e) => setPriceDrafts((prev) => ({ ...prev, [s.id]: { ...prev[s.id], [which]: e.target.value } }))}
        onBlur={() => commitPrice(s, which)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className={inputCls}
      />
    );
  };

  const legSelect = (s: TripServiceItem, locked: boolean, allowAll: boolean) => (
    <select
      value={s.legNumber ?? 0}
      disabled={locked}
      onChange={(e) => {
        const n = parseInt(e.target.value, 10);
        // The service moves to that leg with its details; the airport follows the new leg
        if (s.timing && n > 0) commit(s.id, placeFor(s, s.timing === "departure" ? "departure" : "arrival", n));
        else commit(s.id, { legNumber: n });
      }}
      className={inputCls}
    >
      {allowAll && legs.length > 1 && <option value={0}>All legs</option>}
      {legs.map((l, i) => (
        <option key={i} value={i + 1}>
          Leg {i + 1} · {l.origin?.icao} → {l.destination?.icao}
        </option>
      ))}
    </select>
  );

  /**
   * Where a service happens follows its leg and its timing: on arrival at the leg's destination, on departure at its
   * origin. For a helicopter the airport side of From / To changes with it; the place the desk typed is kept.
   */
  const placeFor = (s: TripServiceItem, timing: "arrival" | "departure", legNumber: number): Partial<TripServiceItem> => {
    const leg = legs[(legNumber || 1) - 1];
    const ap = timing === "departure" ? leg?.origin : leg?.destination;
    const airport = ap?.icao || "";
    if (s.type !== "helicopter") return { timing, legNumber, airport };
    const label = String(ap?.name || ap?.icao || "");
    // The non-airport end (hotel, villa, …) as typed, whichever side it was on before
    const airportsBefore = new Set(
      [legs[(s.legNumber || 1) - 1]?.origin, legs[(s.legNumber || 1) - 1]?.destination]
        .flatMap((a: any) => [a?.name, a?.icao])
        .filter(Boolean)
        .map((x: string) => x.toLowerCase())
    );
    const isAirport = (v?: string) => Boolean(v && (airportsBefore.has(v.toLowerCase()) || v.toUpperCase() === s.airport));
    const place = s.timing === "departure" ? s.from : s.timing === "arrival" ? s.to : !isAirport(s.to) ? s.to : s.from;
    const clean = isAirport(place) ? "" : place || "";
    return timing === "arrival" ? { timing, legNumber, airport, from: label, to: clean } : { timing, legNumber, airport, from: clean, to: label };
  };

  const timingPills = (s: TripServiceItem, locked: boolean) => (
    <div className="flex items-center gap-1.5 flex-wrap">
      {(["arrival", "departure"] as const).map((t) => (
        <button
          key={t}
          type="button"
          disabled={locked}
          onClick={() => {
            if (s.timing === t) return;
            commit(s.id, placeFor(s, t, s.legNumber || 1));
          }}
          className={pillCls(s.timing === t || (t === "arrival" && s.timing === "both"))}
        >
          {t === "arrival" ? "On arrival" : "On departure"}
        </button>
      ))}
    </div>
  );

  const text = (s: TripServiceItem, field: keyof TripServiceItem, placeholder: string, locked = false) => (
    <input
      type="text"
      disabled={locked}
      value={String((s[field] as any) ?? "")}
      onChange={(e) => patchLocal(s.id, { [field]: e.target.value } as Partial<TripServiceItem>)}
      onBlur={() => commit(s.id)}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      placeholder={placeholder}
      className={inputCls}
    />
  );

  const footerFor = (s: TripServiceItem) => {
    const parts: string[] = [];
    if (s.source === "quote") parts.push(`From the quote${trip.quoteId ? ` ${trip.quoteId}` : ""} · included in the quoted total`);
    else parts.push(`Added ${formatDay(s.addedAt)}${s.addedBy ? ` by ${s.addedBy}` : ""}`);
    if (s.billing === "not_billed" && s.status !== "cancelled") parts.push("not billed yet");
    if (s.invoiceNumber) parts.push(`invoiced as ${s.invoiceNumber}`);
    if (s.creditNoteNumber) parts.push(`credit note ${s.creditNoteNumber}`);
    if (s.cancelCreditNoteNumber) parts.push(`cancelled · credit note ${s.cancelCreditNoteNumber}`);
    if (s.taxText) parts.push(`tax ${s.taxText}${Number(s.taxAmount) > 0 ? ` ${formatMoney(Number(s.taxAmount), currency)}` : ""}`);
    const buy = Number(s.buying ?? s.supplierCost) || 0;
    const sell = Number(s.selling ?? s.clientPrice) || 0;
    if (buy > 0 && sell > 0) parts.push(`margin ${formatMoney(Math.round((sell - buy) * 100) / 100, currency)}`);
    return parts.join(" · ");
  };

  const active = items.filter((s) => s.status !== "cancelled");
  const cancelled = items.filter((s) => s.status === "cancelled");

  const renderCard = (s: TripServiceItem) => {
    const isCancelled = s.status === "cancelled";
    // Prices can be changed after billing too: the change is kept and Money gets a note to invoice or credit it
    // After booking the client price changes only through a booking revision (new version, revised agreement)
    const priceLocked = isCancelled || booked;
    const st = STATUS[s.status];
    return (
      <div key={s.id} className={`bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-4 ${isCancelled ? "opacity-70" : ""}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {s.type === "custom" ? (
            <input
              type="text"
              disabled={isCancelled}
              value={s.title || ""}
              onChange={(e) => patchLocal(s.id, { title: e.target.value })}
              onBlur={() => commit(s.id)}
              className="text-sm font-bold text-slate-900 bg-transparent border-b border-dashed border-transparent hover:border-slate-300 focus:border-slate-500 focus:outline-none py-0.5 min-w-[200px]"
            />
          ) : (
            <h3 className="text-sm font-bold text-slate-900 m-0">{titleFor(s)}</h3>
          )}
          {isCancelled ? (
            <span className={`border text-[12px] font-medium px-2.5 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
          ) : (
            <select
              value={s.status}
              onChange={(e) => {
                // Every status change is logged on the trip (History)
                const status = e.target.value as TripServiceItem["status"];
                const label =
                  status === "confirmed" ? "confirmed with supplier" : status === "requested_operator" ? "requested from operator" : "requested";
                persist(
                  items.map((x) => (x.id === s.id ? { ...x, status, ...(status === "confirmed" ? { confirmedAt: new Date().toISOString(), confirmedBy: userName } : {}) } : x)),
                  `${titleFor(s)} · ${label}`
                );
              }}
              className={`border text-[12px] font-medium px-2.5 py-1 rounded-full cursor-pointer focus:outline-none ${st.cls}`}
            >
              <option value="requested">Requested</option>
              <option value="requested_operator">Requested from operator</option>
              <option value="confirmed">Confirmed with supplier</option>
            </select>
          )}
        </div>

        {s.type === "limousine" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <label className={labelCls}>Leg</label>
              {legSelect(s, isCancelled, false)}
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>When</label>
              {timingPills(s, isCancelled)}
            </div>
            <div>
              <label className={labelCls}>{s.timing === "departure" ? "Pick-up" : "Drop-off"}</label>
              {text(s, "location", "e.g. Hotel des Bergues, Geneva", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>Vehicle</label>
              <select
                value={s.vehicle || "Luxury"}
                disabled={isCancelled}
                onChange={(e) => commit(s.id, { vehicle: e.target.value })}
                className={inputCls}
              >
                {["Sedan", "SUV", "Van", "Luxury", "Armoured SUV"].map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Passengers</label>
              <input
                type="number"
                min={1}
                disabled={isCancelled}
                value={s.passengers ?? ""}
                onChange={(e) => patchLocal(s.id, { passengers: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                onBlur={() => commit(s.id)}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Selling · client price</label>
              {priceInput(s, "client", priceLocked)}
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className={labelCls}>Special instructions</label>
              {text(s, "instructions", "e.g. Meet at aircraft, name board", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>Buying · supplier (admin only)</label>
              {priceInput(s, "supplier", isCancelled)}
            </div>
          </div>
        )}

        {s.type === "helicopter" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <label className={labelCls}>Leg</label>
              {legSelect(s, isCancelled, false)}
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>When</label>
              {timingPills(s, isCancelled)}
            </div>
            <div>
              <label className={labelCls}>From{s.timing === "departure" ? " · pick-up" : " · airport"}</label>
              {text(s, "from", s.timing === "departure" ? "e.g. Marriott hotel, heliport" : "the arrival airport", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>To{s.timing === "departure" ? " · airport" : " · drop-off"}</label>
              {text(s, "to", s.timing === "departure" ? "the departure airport" : "e.g. Monaco Heliport, Marriott hotel", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>Helicopter type</label>
              {text(s, "helicopterType", "Twin-engine, e.g. AW109", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>Passengers</label>
              <input
                type="number"
                min={1}
                disabled={isCancelled}
                value={s.passengers ?? ""}
                onChange={(e) => patchLocal(s.id, { passengers: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                onBlur={() => commit(s.id)}
                className={inputCls}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls}>Luggage</label>
              {text(s, "luggage", "e.g. 4 cabin bags, 2 soft suitcases", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>Selling · client price</label>
              {priceInput(s, "client", priceLocked)}
            </div>
            <div>
              <label className={labelCls}>Buying · supplier (admin only)</label>
              {priceInput(s, "supplier", isCancelled)}
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className={labelCls}>Special requests</label>
              {text(s, "instructions", "e.g. Landing permission at the hotel helipad", isCancelled)}
            </div>
          </div>
        )}

        {s.type === "catering" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <label className={labelCls}>Leg</label>
              {legSelect(s, isCancelled, true)}
            </div>
            <div>
              <label className={labelCls}>Menu</label>
              {text(s, "menu", "e.g. VIP menu 2 · light lunch", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>Dietary notes</label>
              {text(s, "dietary", "e.g. 1 vegetarian", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>Selling · client price</label>
              {s.included ? (
                <div className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-600">Included</div>
              ) : (
                priceInput(s, "client", priceLocked)
              )}
              {!priceLocked && (
                <label className="flex items-center gap-1.5 mt-1.5 text-[12px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(s.included)}
                    onChange={(e) => commit(s.id, { included: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#1F6FEB]"
                  />
                  Included in the charter price
                </label>
              )}
            </div>
          </div>
        )}

        {s.type === "custom" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <label className={labelCls}>Leg</label>
              {legSelect(s, isCancelled, true)}
            </div>
            <div className="sm:col-span-1 lg:col-span-3">
              <label className={labelCls}>Details</label>
              {text(s, "instructions", "What the client gets", isCancelled)}
            </div>
            <div>
              <label className={labelCls}>Selling · client price</label>
              {priceInput(s, "client", priceLocked)}
            </div>
            <div>
              <label className={labelCls}>Buying · supplier (admin only)</label>
              {priceInput(s, "supplier", isCancelled)}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-[12px] text-slate-400">{footerFor(s)}</div>
          {!isCancelled && (
            <div className="flex items-center gap-2">
              {s.billing === "not_billed" && !booked && (
                <button
                  type="button"
                  disabled={working === s.id}
                  onClick={() => billAddedService(s)}
                  className="bg-[#0B1320] hover:bg-slate-800 text-white px-3 py-1.5 rounded-lg text-xs font-semibold shadow-sm disabled:opacity-50"
                >
                  {working === s.id ? "Creating…" : "Bill the client (invoice)"}
                </button>
              )}
              {s.billing === "invoiced" && <span className="text-[12px] font-medium text-emerald-700">✓ Billed on {s.invoiceNumber}</span>}
              {s.billing === "credit_note" && (
                <span className="text-[12px] font-medium text-emerald-700">✓ Billed on credit note {s.creditNoteNumber}</span>
              )}
              {booked && !s.included && Number(s.clientPrice) > 0 ? (
                <Link
                  href={reviseHref(titleFor(s))}
                  title="A new version: revised agreement for the client to sign and a credit note for the service"
                  className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-medium"
                >
                  Cancel service · booking revision →
                </Link>
              ) : confirmCancel === s.id ? (
                <span className="flex items-center gap-1.5 text-[12px]">
                  <span className="text-slate-600">
                    {s.billing === "not_billed"
                      ? "Remove this service?"
                      : `Cancel and credit ${formatMoney(s.included ? 0 : s.clientPrice, currency)} back?`}
                  </span>
                  <button type="button" disabled={working === s.id} onClick={() => cancelService(s)} className="font-semibold text-rose-700 hover:underline disabled:opacity-50">
                    {s.billing === "not_billed" ? "Yes" : "Yes · credit note"}
                  </button>
                  {s.billing !== "not_billed" && !s.included && Number(s.clientPrice) > 0 && (
                    <button
                      type="button"
                      disabled={working === s.id}
                      onClick={() => cancelService(s, true)}
                      title="Also issues one new invoice for what is still open"
                      className="font-semibold text-rose-700 hover:underline disabled:opacity-50"
                    >
                      Yes · credit note + invoice for balance
                    </button>
                  )}
                  <button type="button" onClick={() => setConfirmCancel(null)} className="font-semibold text-slate-600 hover:underline">
                    No
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmCancel(s.id)}
                  className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-medium"
                >
                  {s.billing === "not_billed" ? "Remove" : "Cancel service"}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {toast && <div className="fixed bottom-6 right-6 z-50 bg-[#0B1320] text-white text-sm px-4 py-2.5 rounded-lg shadow-xl">{toast}</div>}

      {booked ? (
        <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600 max-w-[640px]">
            The trip is booked. Adding a service, cancelling one or changing a client price makes a new version: a revised agreement for the client to sign,
            and an invoice or credit note for the difference. Status, supplier and details change here.
          </div>
          <Link href={reviseHref()} className="bg-[#0B1320] hover:bg-slate-800 text-white px-3 py-1.5 rounded-lg text-xs font-semibold shadow-sm">
            Add or change services →
          </Link>
        </div>
      ) : (
      <div className="flex items-center gap-2 flex-wrap">
        {(
          [
            ["limousine", "+ VIP limousine"],
            ["helicopter", "+ Helicopter transfer"],
            ["catering", "+ Catering"],
            ["custom", "+ Custom service"]
          ] as const
        ).map(([type, label]) => (
          <button
            key={type}
            type="button"
            onClick={() => addService(type)}
            className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-medium shadow-sm transition-colors"
          >
            {label}
          </button>
        ))}
      </div>
      )}

      {active.length === 0 && (
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm text-xs text-slate-500">
          {booked ? "No services on this trip yet." : "No services on this trip yet. Add one with the buttons above; it is billed to the client on its own invoice."}
        </div>
      )}
      {active.map(renderCard)}

      {!active.some((s) => s.type === "helicopter") && (
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-sm space-y-2">
          <h3 className="text-sm font-bold text-slate-900 m-0">Helicopter transfer</h3>
          <p className="text-xs text-slate-400 leading-relaxed m-0">
            Not requested. When added: leg · on arrival / on departure / both · passengers · helicopter type · from and to · luggage ·
            special requests · client price · supplier cost.
          </p>
        </div>
      )}

      {cancelled.length > 0 && (
        <div className="space-y-3">
          <div className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">Cancelled</div>
          {cancelled.map(renderCard)}
        </div>
      )}
    </div>
  );
}
