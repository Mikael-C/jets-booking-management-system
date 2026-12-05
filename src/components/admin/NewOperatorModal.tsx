"use client";

import React, { useEffect, useState } from "react";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import NameFields from "@/components/ui/NameFields";
import type { OperatorRecord } from "@/types/aviation";

const inCls = "w-full bg-white border border-gray-200 rounded-lg p-2 text-xs text-gray-900 focus:outline-none focus:border-gray-400";
const lbCls = "block text-[12px] font-semibold text-gray-500 uppercase mb-1";

// The nine checks every operator goes through before approval (same list as the backend)
const CHECKLIST = [
  "Air Operator Certificate (AOC)",
  "Aircraft registered on AOC",
  "Certificate of Airworthiness (ARC)",
  "Third Party & Passenger Liability Insurance",
  "Independent Safety Audit Rating",
  "Crew Licensing, Medicals & Recurrent Training",
  "24/7 Operations Control Center (OCC)",
  "No Sub-Charter without Prior Consent Clause",
  "Master Charter Broker Agreement Signed"
];

/** Operators → New operator. Saved as "pending" with the qualification checklist; approve it from its page. */
export default function NewOperatorModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated?: (op: OperatorRecord) => void }) {
  const { operators, addOperator } = useAviation();
  const blank = {
    legalName: "",
    tradingName: "",
    aocNumber: "",
    aocAuthority: "",
    aocExpiry: "",
    baseIcao: "",
    salesContact: "",
    salesEmail: "",
    opsPhone: "",
    opsEmail: "",
    insuranceExpiry: "",
    safetyRating: "",
    safetyRatingProvider: "",
    notes: ""
  };
  const [f, setF] = useState(blank);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setF(blank);
      setError("");
      setSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  const set = (k: keyof typeof blank, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    setError("");
  };
  const email = (v: string) => !v.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
  const dup = f.aocNumber.trim() ? operators.find((o) => String(o.aocNumber || "").toLowerCase() === f.aocNumber.trim().toLowerCase()) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!f.legalName.trim()) return setError("Add the operator's legal name.");
    if (!f.aocNumber.trim()) return setError("Add the AOC number.");
    if (f.baseIcao.trim() && !/^[A-Za-z0-9]{3,4}$/.test(f.baseIcao.trim())) return setError("The base is a 3 or 4 letter ICAO code.");
    if (!email(f.salesEmail) || !email(f.opsEmail)) return setError("An email address doesn't look right.");
    if (dup) return setError(`${dup.tradingName || dup.legalName} already has AOC ${dup.aocNumber}.`);
    setSaving(true);
    const op: OperatorRecord = {
      id: `op-${Date.now().toString(36)}`,
      legalName: f.legalName.trim(),
      tradingName: f.tradingName.trim() || f.legalName.trim(),
      aocNumber: f.aocNumber.trim().toUpperCase(),
      aocAuthority: f.aocAuthority.trim(),
      aocExpiry: f.aocExpiry,
      baseIcao: f.baseIcao.trim().toUpperCase(),
      salesContact: f.salesContact.trim(),
      salesEmail: f.salesEmail.trim(),
      opsPhone: f.opsPhone.trim(),
      opsEmail: f.opsEmail.trim(),
      status: "pending",
      insuranceExpiry: f.insuranceExpiry || undefined,
      safetyRating: f.safetyRating.trim() || undefined,
      safetyRatingProvider: f.safetyRatingProvider.trim() || undefined,
      notes: f.notes.trim() || undefined,
      qualificationChecklist: CHECKLIST.map((docType, i) => ({ id: `doc-${i + 1}`, docType, status: "pending" as const })),
      createdAt: new Date().toISOString()
    };
    try {
      const saved = await addOperator(op);
      toast(`${saved.tradingName || saved.legalName} added · pending until the checks are done.`);
      onCreated?.(saved);
      onClose();
    } catch (err: any) {
      setError(err?.message || "The operator could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const field = (k: keyof typeof blank, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className={lbCls}>{label}</label>
      <input className={inCls} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} />
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-xl border border-gray-200 shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">New operator</h3>
            <p className="text-xs text-gray-500 mt-0.5">Saved as pending with the 9 qualification checks. Approve it from its page once they pass.</p>
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700 text-lg leading-none" aria-label="Close">
            ×
          </button>
        </div>
        <form onSubmit={submit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {field("legalName", "Legal name *", { autoFocus: true })}
            {field("tradingName", "Trading name", { placeholder: "if different" })}
            {field("aocNumber", "AOC number *")}
            {field("aocAuthority", "AOC authority", { placeholder: "e.g. EASA, UK CAA, NCAA" })}
            {field("aocExpiry", "AOC expiry", { type: "date" })}
            {field("baseIcao", "Base (ICAO)", { placeholder: "e.g. EGKB", maxLength: 4 })}
          </div>
          <div>
            <div className="text-[12px] font-semibold text-gray-700 mb-2">Sales contact</div>
            <NameFields value={f.salesContact} onChange={(full) => set("salesContact", full)} inputClassName={inCls} labelClassName={lbCls} required={false} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {field("salesEmail", "Sales email", { type: "email" })}
            {field("opsEmail", "Ops email", { type: "email" })}
            {field("opsPhone", "Ops phone (24/7)")}
            {field("insuranceExpiry", "Insurance expiry", { type: "date" })}
            {field("safetyRating", "Safety rating", { placeholder: "e.g. ARGUS Platinum" })}
            {field("safetyRatingProvider", "Rating provider", { placeholder: "e.g. ARGUS, Wyvern, IS-BAO" })}
          </div>
          <div>
            <label className={lbCls}>Notes</label>
            <textarea className={inCls} rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
          {dup && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">{dup.tradingName || dup.legalName} already has this AOC number.</div>}
          {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">{error}</div>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-[#111827] text-white font-semibold hover:bg-black disabled:opacity-40">
              {saving ? "Saving…" : "Add operator"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
