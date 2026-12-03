"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useAviation } from "@/lib/aviationContext";
import { countriesList } from "@/data/countries";
import { joinName, nameOk, newContactRecord } from "@/lib/personName";
import type { ContactRecord } from "@/types/aviation";

const inCls = "w-full bg-white border border-gray-200 rounded-lg p-2 text-xs text-gray-900 focus:outline-none focus:border-gray-400";
const lbCls = "block text-[12px] font-semibold text-gray-500 uppercase mb-1";

const ROLES = [
  { v: "passenger", label: "Passenger" },
  { v: "authorised", label: "Authorised person" },
  { v: "assistant", label: "Assistant (PA)" }
] as const;
type Role = (typeof ROLES)[number]["v"];

/**
 * Contacts → New contact. First, middle and last name, the account it belongs to and its role there.
 * Saved to Contacts (backend) and, for an authorised person or assistant, added to the account as well.
 */
export default function NewContactModal({
  open,
  onClose,
  onCreated,
  defaultAccountId,
  defaultRole = "passenger"
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: (c: ContactRecord) => void;
  defaultAccountId?: string;
  defaultRole?: Role;
}) {
  const { accounts, contacts, addContact, updateAccount } = useAviation();
  const blank = {
    first: "",
    middle: "",
    last: "",
    email: "",
    phone: "",
    country: "",
    nationality: "",
    gender: "Other" as ContactRecord["gender"],
    weightKg: "",
    accountId: defaultAccountId || "",
    role: defaultRole as Role,
    passportNumber: "",
    issuingCountry: "",
    dateOfBirth: "",
    expirationDate: "",
    notes: ""
  };
  const [f, setF] = useState(blank);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setF({ ...blank, accountId: defaultAccountId || "", role: defaultRole });
      setError("");
      setSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultAccountId, defaultRole]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const set = (k: keyof typeof blank, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    setError("");
  };

  const fullName = joinName(f);
  const duplicate = useMemo(() => {
    const n = fullName.toLowerCase();
    const e = f.email.trim().toLowerCase();
    if (!n && !e) return null;
    return (
      contacts.find((c) => {
        const cn = String(c.fullName || joinName({ first: c.firstName, middle: c.middleName1 || c.middleName, last: c.lastName })).toLowerCase();
        return (e && String(c.email || "").toLowerCase() === e) || (n.length > 3 && cn === n);
      }) || null
    );
  }, [contacts, fullName, f.email]);

  if (!open) return null;

  const account = accounts.find((a) => a.id === f.accountId) || null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!nameOk(f)) return setError("First name and last name are needed.");
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return setError("The email address doesn't look right.");
    if (f.role !== "passenger" && !account) return setError("Choose the account this person is authorised on.");
    setSaving(true);
    const roleTitle = f.role === "authorised" ? "Authorised person" : f.role === "assistant" ? "Assistant (PA)" : "Passenger";
    const hasPassport = Boolean(f.passportNumber.trim());
    const contact = newContactRecord({
      first: f.first,
      middle: f.middle,
      last: f.last,
      email: f.email.trim(),
      phone: f.phone.trim(),
      country: f.country,
      nationality: f.nationality || undefined,
      gender: f.gender,
      weightKg: Number(f.weightKg) || 0,
      roleTitle,
      title: roleTitle,
      associatedAccountId: account?.id,
      associatedAccountName: account?.name,
      hasPassport,
      bioIdType: "passport",
      notes: f.notes.trim() || undefined,
      ...(hasPassport
        ? {
            passportDetails: {
              passportNumber: f.passportNumber.trim().toUpperCase(),
              issuingCountry: f.issuingCountry,
              placeOfBirth: "",
              dateOfBirth: f.dateOfBirth,
              expirationDate: f.expirationDate
            }
          }
        : {})
    });
    addContact(contact);
    if (account && f.role !== "passenger") {
      const persons = Array.isArray(account.authorizedPersons) ? account.authorizedPersons : [];
      updateAccount(account.id, {
        authorizedPersons: [
          ...persons,
          {
            id: `ap-${contact.id}`,
            fullName: contact.fullName || fullName,
            roleTitle,
            email: contact.email,
            phone: contact.phone,
            idDocumentType: "passport",
            contactId: contact.id,
            hasPassport,
            ...(contact.passportDetails ? { passportDetails: contact.passportDetails } : {})
          }
        ]
      });
    }
    setSaving(false);
    onCreated?.(contact);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-xl border border-gray-200 shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">New contact</h3>
            <p className="text-xs text-gray-500 mt-0.5">A person, linked to an account with a role: passenger, authorised person or assistant.</p>
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700 text-lg leading-none" aria-label="Close">
            ×
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={lbCls}>First name *</label>
              <input className={inCls} value={f.first} onChange={(e) => set("first", e.target.value)} autoFocus />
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
              <label className={lbCls}>Country of residence</label>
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
              <label className={lbCls}>Nationality</label>
              <select className={inCls} value={f.nationality} onChange={(e) => set("nationality", e.target.value)}>
                <option value="">Choose</option>
                {countriesList.map((c) => (
                  <option key={c.code} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={lbCls}>Gender</label>
              <select className={inCls} value={f.gender} onChange={(e) => set("gender", e.target.value)}>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Not given</option>
              </select>
            </div>
            <div>
              <label className={lbCls}>Weight (kg)</label>
              <input type="number" min={0} className={inCls} value={f.weightKg} onChange={(e) => set("weightKg", e.target.value)} placeholder="for the load sheet" />
            </div>
          </div>

          <div className="rounded-lg border border-gray-100 bg-gray-50/60 p-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={lbCls}>Account</label>
                <select className={inCls} value={f.accountId} onChange={(e) => set("accountId", e.target.value)}>
                  <option value="">No account yet</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.accountNumber}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={lbCls}>Role on the account</label>
                <select className={inCls} value={f.role} onChange={(e) => set("role", e.target.value)} data-plain>
                  {ROLES.map((r) => (
                    <option key={r.v} value={r.v}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {f.role !== "passenger" && account && (
              <p className="text-[11px] text-gray-500">{fullName || "This person"} is also added to {account.name}'s authorised persons.</p>
            )}
          </div>

          <div>
            <div className="text-[12px] font-semibold text-gray-700 mb-2">Passport (optional, can be added later)</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className={lbCls}>Number</label>
                <input className={inCls} value={f.passportNumber} onChange={(e) => set("passportNumber", e.target.value)} />
              </div>
              <div>
                <label className={lbCls}>Issued by</label>
                <select className={inCls} value={f.issuingCountry} onChange={(e) => set("issuingCountry", e.target.value)}>
                  <option value="">Choose</option>
                  {countriesList.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={lbCls}>Date of birth</label>
                <input type="date" className={inCls} value={f.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} />
              </div>
              <div>
                <label className={lbCls}>Expires</label>
                <input type="date" className={inCls} value={f.expirationDate} onChange={(e) => set("expirationDate", e.target.value)} />
              </div>
            </div>
          </div>

          <div>
            <label className={lbCls}>Notes</label>
            <textarea className={inCls} rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>

          {duplicate && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
              {duplicate.fullName || `${duplicate.firstName} ${duplicate.lastName}`} is already in Contacts
              {duplicate.associatedAccountName ? ` (${duplicate.associatedAccountName})` : ""}. You can still save a new one if this is a different person.
            </div>
          )}
          {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">{error}</div>}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50">
              Cancel
            </button>
            <button type="submit" disabled={saving || !nameOk(f)} className="px-4 py-2 rounded-lg bg-[#111827] text-white font-semibold hover:bg-black disabled:opacity-40">
              Save contact
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
