"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { toast } from "@/components/ui/Toaster";
import NameFields from "@/components/ui/NameFields";

const SOURCES = ["Phone", "Email", "WhatsApp", "Personal contact", "Referral"];
const CATEGORIES = ["", "Turboprop", "Light Jet", "Midsize Jet", "Super Midsize Jet", "Heavy Jet", "Ultra Long Range", "Helicopter"];
type Leg = { from: string; to: string; date: string; time: string; pax: string };
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Desk · Direct clients → New request (D-1 b): a client who phoned, emailed, wrote on WhatsApp, a personal
 * contact or a referral. No Curator and no deposit; it lists on Direct clients with its source and opens in the
 * quote builder like any request.
 */
export default function NewDirectRequestModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [source, setSource] = useState("Phone");
  const [clientName, setClientName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [legs, setLegs] = useState<Leg[]>([{ from: "", to: "", date: "", time: "", pax: "" }]);
  const [category, setCategory] = useState("");
  const [optionsWanted, setOptionsWanted] = useState(1);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const setLeg = (i: number, k: keyof Leg, v: string) => {
    setLegs((list) => list.map((l, j) => (j === i ? { ...l, [k]: k === "from" || k === "to" ? v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) : v } : l)));
    setError("");
  };
  // A new leg starts where the last one landed, with the same passengers ("same as leg 1")
  const addLeg = () =>
    setLegs((list) => {
      const last = list[list.length - 1];
      return [...list, { from: last?.to || "", to: "", date: last?.date || "", time: "", pax: last?.pax || "" }];
    });

  const submit = async () => {
    if (saving) return;
    if (!clientName.trim()) return setError("Add the client's name.");
    if (!email.trim() && !phone.trim()) return setError("Add an email or a phone number for the client.");
    for (let i = 0; i < legs.length; i++) {
      const l = legs[i];
      if (l.from.length < 3 || l.to.length < 3) return setError(`Leg ${i + 1}: add both airport codes.`);
      if (!l.date) return setError(`Leg ${i + 1}: add the date.`);
      if (l.date < today()) return setError(`Leg ${i + 1} is dated in the past.`);
      if (!(Number(l.pax) > 0)) return setError(`Leg ${i + 1}: add the number of passengers.`);
    }
    setSaving(true);
    try {
      const res = await api.curators.newDirectRequest({
        source,
        clientName: clientName.trim(),
        companyName: companyName.trim() || undefined,
        clientEmail: email.trim() || undefined,
        clientPhone: phone.trim() || undefined,
        legs: legs.map((l) => ({ from: l.from, to: l.to, date: l.date, time: l.time, pax: Number(l.pax) || 0 })),
        category: category || undefined,
        notes: notes.trim() || undefined,
        optionsWanted
      });
      toast(`${res.data.requestNumber} created · source ${source}.`);
      onClose();
      router.push(res.data.href);
    } catch (err: any) {
      setError(err?.message || "The request could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ds" style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(15,26,38,.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onMouseDown={() => !saving && onClose()}>
      <div className="card" style={{ width: "100%", maxWidth: 760, maxHeight: "92vh", overflowY: "auto" }} onMouseDown={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
          <div>
            <h2 style={{ margin: 0 }}>New direct request</h2>
            <div className="mu" style={{ marginTop: 4 }}>A client without a Curator. No deposit; no Curator mark-up.</div>
          </div>
          <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
          <div>
            <span className="f">Came in by</span>
            <div className="seg" style={{ width: "fit-content" }}>
              {SOURCES.map((s) => (
                <button key={s} type="button" className={source === s ? "on" : ""} onClick={() => setSource(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="f">Client</span>
            <NameFields value={clientName} onChange={(full) => setClientName(full)} inputClassName="in" labelClassName="f" />
          </div>
          <div className="grid3">
            <div>
              <label className="f">Company (optional)</label>
              <input className="in" value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
            </div>
            <div>
              <label className="f">Email</label>
              <input className="in" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label className="f">Phone / WhatsApp</label>
              <input className="in" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
          </div>
          <div>
            <span className="f">Legs</span>
            {legs.map((l, i) => (
              <div key={i} style={{ display: "grid", gridTemplateColumns: "30px 1fr 1fr 150px 100px 80px 28px", gap: 8, alignItems: "center", marginBottom: 6 }}>
                <span className="mu">{i + 1}</span>
                <input className="in" placeholder="From (ICAO)" value={l.from} onChange={(e) => setLeg(i, "from", e.target.value)} />
                <input className="in" placeholder="To (ICAO)" value={l.to} onChange={(e) => setLeg(i, "to", e.target.value)} />
                <input className="in" type="date" min={today()} value={l.date} onChange={(e) => setLeg(i, "date", e.target.value)} />
                <input className="in" type="time" value={l.time} onChange={(e) => setLeg(i, "time", e.target.value)} />
                <input className="in" inputMode="numeric" placeholder="Pax" value={l.pax} onChange={(e) => setLeg(i, "pax", e.target.value.replace(/[^0-9]/g, ""))} />
                {legs.length > 1 ? (
                  <button type="button" className="btn ghost sm" onClick={() => setLegs((list) => list.filter((_, j) => j !== i))} aria-label="Remove leg">
                    ×
                  </button>
                ) : (
                  <span />
                )}
              </div>
            ))}
            <button type="button" className="btn sm" onClick={addLeg}>
              + Add leg
            </button>
          </div>
          <div className="grid3">
            <div>
              <label className="f">Aircraft category (wish)</label>
              <select className="in" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c || "Any"}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="f">Options to offer</label>
              <select className="in" value={optionsWanted} onChange={(e) => setOptionsWanted(Number(e.target.value))}>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "1 · one aircraft" : `${n} options`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="f">Notes (luggage, pets, services, what the client said)</label>
            <textarea className="in" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          {error && <div className="pill bad" style={{ whiteSpace: "normal", padding: "8px 12px", borderRadius: 8 }}>{error}</div>}
          <div className="acts" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="button" className="btn p" onClick={submit} disabled={saving}>
              {saving ? "Saving…" : "Create request"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
