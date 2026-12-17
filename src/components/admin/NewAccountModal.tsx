"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useAviation } from "@/lib/aviationContext";
import { countriesList } from "@/data/countries";
import { joinName, nameOk, newAccountNumber, newContactRecord } from "@/lib/personName";
import type { AccountRecord } from "@/types/aviation";

const inCls = "w-full bg-white border border-gray-200 rounded-lg p-2 text-xs text-gray-900 focus:outline-none focus:border-gray-400";
const lbCls = "block text-[12px] font-semibold text-gray-500 uppercase mb-1";

/**
 * Accounts → New account. A company (with its authorised owner) or an individual (who is the owner).
 * The owner is saved as a contact too, so Accounts and Contacts stay in step.
 */
export default function NewAccountModal({
  open,
  onClose,
  onCreated,
  initial
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: (a: AccountRecord) => void;
  /** Prefill, e.g. the client as a Curator named it on a request */
  initial?: { type?: AccountRecord["accountType"]; company?: string; first?: string; middle?: string; last?: string; email?: string; phone?: string; agentName?: string };
}) {
  const { accounts, addAccount, addContact } = useAviation();
  const blank = {
    type: "entity" as AccountRecord["accountType"],
    company: "",
    first: "",
    middle: "",
    last: "",
    roleTitle: "Authorised owner",
    email: "",
    phone: "",
    country: "",
    billingAddress: "",
    vatTaxNumber: "",
    agentName: "",
    sendDocumentsTo: "",
    notes: ""
  };
  const [f, setF] = useState(blank);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      const pre = Object.fromEntries(Object.entries(initial || {}).filter(([, v]) => v !== undefined && v !== null)) as Partial<typeof blank>;
      setF({ ...blank, ...pre });
      setError("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const curators = useMemo(() => {
    const s = new Set<string>();
    accounts.forEach((a) => a.agentName && s.add(a.agentName));
    return Array.from(s).sort();
  }, [accounts]);

  const ownerName = joinName(f);
  const accountName = f.type === "entity" ? f.company.trim() : ownerName;
  const duplicate = useMemo(() => {
    const n = accountName.toLowerCase();
    return n ? accounts.find((a) => String(a.name || "").toLowerCase() === n || String(a.legalName || "").toLowerCase() === n) || null : null;
  }, [accounts, accountName]);

  if (!open) return null;

  const set = (k: keyof typeof blank, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    setError("");
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (f.type === "entity" && !f.company.trim()) return setError("Add the company's legal name.");
    if (!nameOk(f)) return setError(f.type === "entity" ? "Add the authorised owner's first and last name." : "First name and last name are needed.");
    if (!f.country) return setError("Choose the country.");
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return setError("The email address doesn't look right.");

    const accountNumber = newAccountNumber(accounts.map((a) => a.accountNumber));
    const id = `acc-${accountNumber.toLowerCase()}`;
    const owner = newContactRecord({
      first: f.first,
      middle: f.middle,
      last: f.last,
      email: f.email.trim(),
      phone: f.phone.trim(),
      country: f.country,
      roleTitle: f.roleTitle.trim() || "Authorised owner",
      title: f.roleTitle.trim() || "Authorised owner",
      associatedAccountId: id,
      associatedAccountName: accountName
    });
    const acc: AccountRecord = {
      id,
      accountNumber,
      accountType: f.type,
      name: accountName,
      legalName: accountName,
      country: f.country,
      email: f.email.trim(),
      phone: f.phone.trim(),
      billingAddress: f.billingAddress.trim(),
      vatTaxNumber: f.vatTaxNumber.trim() || undefined,
      isAgent: false,
      agentName: f.agentName || undefined,
      preferredContactName: owner.fullName,
      preferredContactEmail: owner.email,
      preferredContactPhone: owner.phone,
      sendDocumentsTo: f.sendDocumentsTo.trim() || owner.email || undefined,
      notes: f.notes.trim() || undefined,
      authorizedPersons: [
        {
          id: `ap-${owner.id}`,
          fullName: owner.fullName || ownerName,
          roleTitle: owner.roleTitle,
          isPrimaryAccountName: f.type === "individual",
          email: owner.email,
          phone: owner.phone,
          idDocumentType: "passport",
          contactId: owner.id
        }
      ],
      totalBookings: 0,
      totalSpend: 0,
      lifetimeTrips: 0,
      lifetimeSince: new Date().getFullYear().toString(),
      recentTrips: [],
      createdAt: new Date().toISOString()
    };
    addAccount(acc);
    addContact(owner);
    onCreated?.(acc);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-xl border border-gray-200 shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">New account</h3>
            <p className="text-xs text-gray-500 mt-0.5">The owner is saved in Contacts as well, linked to this account.</p>
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700 text-lg leading-none" aria-label="Close">
            ×
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4 text-xs">
          <div className="flex gap-2">
            {(
              [
                ["entity", "Company"],
                ["individual", "Individual"]
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => setF((p) => ({ ...p, type: v, roleTitle: v === "individual" ? "Account holder" : "Authorised owner" }))}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                  f.type === v ? "bg-[#111827] text-white border-[#111827]" : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {f.type === "entity" && (
            <div>
              <label className={lbCls}>Company legal name *</label>
              <input className={inCls} value={f.company} onChange={(e) => set("company", e.target.value)} autoFocus />
            </div>
          )}

          <div>
            <div className="text-[12px] font-semibold text-gray-700 mb-2">{f.type === "entity" ? "Authorised owner" : "Account holder"}</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={lbCls}>First name *</label>
                <input className={inCls} value={f.first} onChange={(e) => set("first", e.target.value)} autoFocus={f.type === "individual"} />
              </div>
              <div>
                <label className={lbCls}>Middle name</label>
                <input className={inCls} value={f.middle} onChange={(e) => set("middle", e.target.value)} placeholder="optional" />
              </div>
              <div>
                <label className={lbCls}>Last name *</label>
                <input className={inCls} value={f.last} onChange={(e) => set("last", e.target.value)} />
              </div>
            </div>
            {f.type === "entity" && (
              <div className="mt-3 sm:w-1/2">
                <label className={lbCls}>Role</label>
                <input className={inCls} value={f.roleTitle} onChange={(e) => set("roleTitle", e.target.value)} />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={lbCls}>Email</label>
              <input type="email" className={inCls} value={f.email} onChange={(e) => set("email", e.target.value)} />
            </div>
            <div>
              <label className={lbCls}>Phone</label>
              <input className={inCls} value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+44 …" />
            </div>
            <div>
              <label className={lbCls}>Country *</label>
              <select className={inCls} value={f.country} onChange={(e) => set("country", e.target.value)}>
                <option value="">Choose</option>
                {countriesList.map((c) => (
                  <option key={c.code} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={lbCls}>VAT / tax ID</label>
              <input className={inCls} value={f.vatTaxNumber} onChange={(e) => set("vatTaxNumber", e.target.value)} placeholder="optional" />
            </div>
            <div className="sm:col-span-2">
              <label className={lbCls}>Billing address</label>
              <input className={inCls} value={f.billingAddress} onChange={(e) => set("billingAddress", e.target.value)} />
            </div>
            <div>
              <label className={lbCls}>Send documents to</label>
              <input className={inCls} value={f.sendDocumentsTo} onChange={(e) => set("sendDocumentsTo", e.target.value)} placeholder={f.email || "email address"} />
            </div>
            <div>
              <label className={lbCls}>Curator</label>
              <select className={inCls} value={f.agentName} onChange={(e) => set("agentName", e.target.value)}>
                <option value="">Direct client (no Curator)</option>
                {curators.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={lbCls}>Notes</label>
            <textarea className={inCls} rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>

          {duplicate && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
              {duplicate.name} ({duplicate.accountNumber}) already exists. Save only if this is a different account.
            </div>
          )}
          {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">{error}</div>}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#111827] text-white font-semibold hover:bg-black">
              Create account
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
