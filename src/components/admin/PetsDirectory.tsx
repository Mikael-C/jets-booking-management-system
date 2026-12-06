"use client";

import React, { useMemo, useState } from "react";
import { useAviation } from "@/lib/aviationContext";
import { toast } from "@/components/ui/Toaster";
import { personFullName } from "@/lib/personName";
import { extractFeToken } from "@/lib/idGenerator";
import type { Booking, ContactRecord, PetRecord, TripPet } from "@/types/aviation";

export const PET_TYPES = ["Dog", "Cat", "Bird", "Falcon", "Rabbit", "Other"];
export const PET_TRAVELS = ["In cabin, in carrier", "In cabin, on leash", "In cabin, on lap", "In hold"];
export const PET_DOCUMENTS = ["EU pet passport", "Animal health certificate", "Import permit", "Rabies certificate", "Other"];

/** A pet in the directory, with its owner (a contact) */
export interface DirectoryPet extends PetRecord {
  ownerId: string;
  ownerName: string;
}

/** The trip's pet entry id for a directory pet: "pet:<owner contact>:<pet>" */
export const tripPetId = (ownerId: string, petId: string) => `pet:${ownerId}:${petId}`;

/** The pet as it is listed on a trip (Booking.pets) */
export const toTripPet = (ownerId: string, p: PetRecord): TripPet => ({
  id: tripPetId(ownerId, p.id),
  name: p.petName,
  species: p.petType,
  breed: p.breed || "",
  weightKg: Number(p.weightKg) || 0,
  travels: p.travels || "In cabin, in carrier",
  documents: p.documentType || "Pet passport",
  documentNumber: p.passportCertificateNumber || undefined,
  notes: p.specialCareNotes || undefined
});

const tripLabel = (b: Booking) => `TRI-${extractFeToken(b.tripNumber || b.tripId || b.id) || b.tripNumber || b.id}`;
const tripRoute = (b: Booking) => {
  const l = (b.legs || []).filter((x: any) => x && !x.isCancelled);
  if (!l.length) return "";
  const codes = [l[0].origin?.icao || l[0].origin?.iata || "", ...l.map((x) => x.destination?.icao || x.destination?.iata || "")].filter(Boolean);
  return `${codes.join(" → ")}${l[0].flightDate ? ` · ${new Date(`${l[0].flightDate}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}`;
};
const dayText = (d?: string) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

export function allPets(contacts: ContactRecord[]): DirectoryPet[] {
  const out: DirectoryPet[] = [];
  contacts.forEach((c) => (c.pets || []).forEach((p) => p && p.id && out.push({ ...p, ownerId: c.id, ownerName: personFullName(c) || c.fullName || "" })));
  return out.sort((a, b) => String(a.petName || "").localeCompare(String(b.petName || "")));
}

/** Trips a pet is on: those it was linked to, and those whose pet list carries it */
export function tripsOfPet(pet: DirectoryPet, bookings: Booking[]): Booking[] {
  const ids = new Set(pet.tripIds || []);
  const key = tripPetId(pet.ownerId, pet.id);
  return bookings.filter((b) => !b.isCancelled && (ids.has(b.id) || (b.pets || []).some((x) => x && x.id === key)));
}

/**
 * Contacts → Pets: every pet with its owner, account, document and trips. Pets are kept on their owner's contact,
 * so they follow the owner into every trip. Also used inside a contact (ownerId) for that person's pets.
 */
export default function PetsDirectory({ ownerId }: { ownerId?: string }) {
  const { contacts, accounts, bookings, updateContact, saveBookingChanges } = useAviation();
  const [q, setQ] = useState("");
  const [accountFilter, setAccountFilter] = useState("all");
  const [editing, setEditing] = useState<Partial<DirectoryPet> | null>(null);

  const pets = useMemo(() => allPets(contacts).filter((p) => !ownerId || p.ownerId === ownerId), [contacts, ownerId]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return pets.filter((p) => {
      if (accountFilter !== "all" && String(p.accountName || "") !== accountFilter) return false;
      if (!t) return true;
      return [p.petName, p.petType, p.breed, p.ownerName, p.accountName, p.microchipNumber, p.passportCertificateNumber].some((v) => String(v || "").toLowerCase().includes(t));
    });
  }, [pets, q, accountFilter]);
  const accountNames = useMemo(() => Array.from(new Set(pets.map((p) => p.accountName).filter(Boolean) as string[])).sort(), [pets]);

  const remove = (p: DirectoryPet) => {
    const owner = contacts.find((c) => c.id === p.ownerId);
    if (!owner) return;
    const onTrips = tripsOfPet(p, bookings).length;
    if (!window.confirm(`Remove ${p.petName} from ${p.ownerName}'s pets?${onTrips ? ` It stays on the ${onTrips} trip(s) it is already on.` : ""}`)) return;
    updateContact(owner.id, { pets: (owner.pets || []).filter((x) => x.id !== p.id) });
    toast(`${p.petName} removed.`);
  };

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {!ownerId && (
            <input
              type="text"
              placeholder="Search pets, owner, account, microchip…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="bg-white border border-gray-200 rounded-lg px-3.5 py-1.5 text-xs text-gray-900 placeholder-gray-400 w-64 focus:outline-none focus:border-gray-400 shadow-sm"
            />
          )}
          {!ownerId && accountNames.length > 0 && (
            <select
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="bg-white border border-gray-200 text-gray-700 rounded-full px-3 py-1 text-xs font-medium focus:outline-none shadow-sm"
            >
              <option value="all">Account: all</option>
              {accountNames.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          )}
        </div>
        <button
          type="button"
          onClick={() => setEditing({ ownerId: ownerId || "", petType: "Dog", travels: PET_TRAVELS[0], documentType: PET_DOCUMENTS[0] })}
          className="px-3.5 py-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold hover:bg-black shadow-sm"
        >
          + New pet
        </button>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-gray-100">
                {["Pet", "Owner · account", "Weight", "Document", "Microchip", "Trips", ""].map((h) => (
                  <th key={h} className="py-3 px-4 font-semibold text-gray-400 text-[12px] uppercase tracking-wider">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {shown.map((p) => {
                const trips = tripsOfPet(p, bookings);
                const expired = p.passportExpiry && p.passportExpiry < today;
                const vaccineOut = p.vaccinationExpiry && p.vaccinationExpiry < today;
                return (
                  <tr key={`${p.ownerId}-${p.id}`} className="hover:bg-gray-50 cursor-pointer" onClick={() => setEditing(p)}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-gray-900">{p.petName}</div>
                      <div className="text-gray-500">{[p.petType, p.breed, p.travels].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-gray-900">{p.ownerName || "—"}</div>
                      <div className="text-gray-500">{p.accountName || "No account"}</div>
                    </td>
                    <td className="py-3 px-4 text-gray-800">{p.weightKg ? `${p.weightKg} kg` : "—"}</td>
                    <td className="py-3 px-4">
                      {p.passportCertificateNumber ? (
                        <div className="text-gray-800">
                          {p.documentType || "Pet passport"} · <span className="font-mono">{p.passportCertificateNumber}</span>
                          {p.passportExpiry && <div className={expired ? "text-red-700" : "text-gray-500"}>{expired ? "Expired " : "Valid until "}{dayText(p.passportExpiry)}</div>}
                          {vaccineOut && <div className="text-red-700">Rabies vaccination expired {dayText(p.vaccinationExpiry)}</div>}
                        </div>
                      ) : (
                        <span className="text-amber-700 font-semibold">▲ No document</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-gray-700">{p.microchipNumber || "—"}</td>
                    <td className="py-3 px-4 text-gray-700">
                      {trips.length ? trips.slice(0, 3).map((b) => <div key={b.id}>{tripLabel(b)}</div>) : "—"}
                      {trips.length > 3 && <div className="text-gray-500">+{trips.length - 3} more</div>}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="text-gray-500 hover:text-gray-900 font-semibold mr-3" onClick={() => setEditing(p)}>
                        Edit
                      </button>
                      <button type="button" className="text-gray-400 hover:text-red-700" onClick={() => remove(p)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 px-4 text-gray-500">
                    {pets.length === 0 ? "No pets yet. Add one with + New pet; it is kept with its owner and can be added to their trips." : "No pet matches."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && <PetModal pet={editing} fixedOwnerId={ownerId} contacts={contacts} accounts={accounts} bookings={bookings} onClose={() => setEditing(null)} updateContact={updateContact} saveBookingChanges={saveBookingChanges} />}
    </div>
  );
}

function PetModal({
  pet,
  fixedOwnerId,
  contacts,
  accounts,
  bookings,
  onClose,
  updateContact,
  saveBookingChanges
}: {
  pet: Partial<DirectoryPet>;
  fixedOwnerId?: string;
  contacts: ContactRecord[];
  accounts: any[];
  bookings: Booking[];
  onClose: () => void;
  updateContact: (id: string, updates: Partial<ContactRecord>) => void;
  saveBookingChanges: (bookingId: string, updates: Partial<Booking>) => Promise<void>;
}) {
  const isNew = !pet.id;
  const [f, setF] = useState({
    ownerId: pet.ownerId || fixedOwnerId || "",
    petName: pet.petName || "",
    petType: pet.petType || "Dog",
    breed: pet.breed || "",
    colour: pet.colour || "",
    dateOfBirth: pet.dateOfBirth || "",
    weightKg: pet.weightKg ? String(pet.weightKg) : "",
    travels: pet.travels || PET_TRAVELS[0],
    microchipNumber: pet.microchipNumber || "",
    documentType: pet.documentType || PET_DOCUMENTS[0],
    passportCertificateNumber: pet.passportCertificateNumber || "",
    passportExpiry: pet.passportExpiry || "",
    vaccinationExpiry: pet.vaccinationExpiry || "",
    accountId: pet.accountId || "",
    specialCareNotes: pet.specialCareNotes || ""
  });
  const [tripIds, setTripIds] = useState<string[]>(() => {
    if (!pet.id || !pet.ownerId) return pet.tripIds || [];
    return tripsOfPet(pet as DirectoryPet, bookings).map((b) => b.id);
  });
  const [ownerQ, setOwnerQ] = useState("");
  const [error, setError] = useState("");
  const set = (k: keyof typeof f, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    setError("");
  };

  const owner = contacts.find((c) => c.id === f.ownerId);
  const ownerAccount = owner
    ? accounts.find((a) => (owner.associatedAccountId && (a.id === owner.associatedAccountId || a.accountNumber === owner.associatedAccountId)) || (owner.associatedAccountName && a.name === owner.associatedAccountName))
    : null;
  const account = accounts.find((a) => a.id === f.accountId || a.accountNumber === f.accountId) || (!f.accountId ? ownerAccount : null);

  const ownerMatches = useMemo(() => {
    const t = ownerQ.trim().toLowerCase();
    if (!t) return [];
    return contacts.filter((c) => (personFullName(c) || c.fullName || "").toLowerCase().includes(t)).slice(0, 8);
  }, [contacts, ownerQ]);

  // Trips of the owner's account first, then the owner's own trips; upcoming before past
  const tripChoices = useMemo(() => {
    const accNo = String(account?.accountNumber || account?.id || "").toLowerCase();
    const accName = String(account?.name || "").toLowerCase();
    const ownerName = String(owner ? personFullName(owner) : "").toLowerCase();
    return bookings
      .filter((b) => !b.isCancelled && (b.isBooked || b.isContractSigned || /confirmed|dispatched|in_flight|completed|flown|contract|quote/i.test(String(b.status || ""))))
      .filter((b) => {
        if (tripIds.includes(b.id)) return true;
        const mine =
          (accNo && String(b.accountNumber || "").toLowerCase() === accNo) ||
          (accName && String(b.client?.companyName || "").toLowerCase() === accName) ||
          (ownerName && (b.legs || []).some((l: any) => (l.passengers || []).some((p: any) => String(p.fullName || "").toLowerCase().indexOf(ownerName) === 0)));
        return Boolean(mine);
      })
      .sort((a, b) => String(b.legs?.[0]?.flightDate || "").localeCompare(String(a.legs?.[0]?.flightDate || "")))
      .slice(0, 30);
  }, [bookings, account, owner, tripIds]);

  const save = () => {
    if (!f.ownerId || !owner) return setError("Choose the owner (a contact).");
    if (!f.petName.trim()) return setError("Add the pet's name.");
    const weight = f.weightKg ? Number(String(f.weightKg).replace(",", ".")) : 0;
    if (f.weightKg && !(weight > 0 && weight < 200)) return setError("The weight is in kg, between 0 and 200.");
    const rec: PetRecord = {
      id: pet.id || `pet-${Date.now().toString(36)}`,
      petName: f.petName.trim(),
      petType: f.petType,
      breed: f.breed.trim(),
      colour: f.colour.trim() || undefined,
      dateOfBirth: f.dateOfBirth || undefined,
      weightKg: weight,
      travels: f.travels,
      microchipNumber: f.microchipNumber.trim() || undefined,
      documentType: f.documentType,
      passportCertificateNumber: f.passportCertificateNumber.trim() || undefined,
      passportExpiry: f.passportExpiry || undefined,
      vaccinationExpiry: f.vaccinationExpiry || undefined,
      specialCareNotes: f.specialCareNotes.trim() || undefined,
      accountId: account ? String(account.accountNumber || account.id) : undefined,
      accountName: account ? String(account.name) : undefined,
      tripIds,
      createdAt: pet.createdAt || new Date().toISOString()
    };
    // Moved to another owner: take it off the old one
    if (pet.id && pet.ownerId && pet.ownerId !== f.ownerId) {
      const prevOwner = contacts.find((c) => c.id === pet.ownerId);
      if (prevOwner) updateContact(prevOwner.id, { pets: (prevOwner.pets || []).filter((x) => x.id !== pet.id) });
    }
    const list = (owner.pets || []).filter((x) => x.id !== rec.id);
    updateContact(owner.id, { pets: [...list, rec] });
    // The trips' own pet lists follow: added, updated, or taken off
    const before = new Set(pet.id && pet.ownerId ? tripsOfPet(pet as DirectoryPet, bookings).map((b) => b.id) : []);
    const keyOld = pet.id && pet.ownerId ? tripPetId(pet.ownerId, pet.id) : "";
    const keyNew = tripPetId(owner.id, rec.id);
    bookings.forEach((b) => {
      const on = tripIds.includes(b.id);
      const was = before.has(b.id) || (b.pets || []).some((x) => x && (x.id === keyOld || x.id === keyNew));
      if (!on && !was) return;
      const others = (b.pets || []).filter((x) => x && x.id !== keyOld && x.id !== keyNew);
      const next = on ? [...others, toTripPet(owner.id, rec)] : others;
      const pd: any = b.petDetails || {};
      saveBookingChanges(b.id, {
        pets: next,
        ...(on ? { petDetails: { ...pd, hasPets: true, petCount: Math.max(Number(pd.petCount) || 0, next.length) } } : {})
      }).catch(() => undefined);
    });
    toast(isNew ? `${rec.petName} added to ${personFullName(owner)}'s pets.` : `${rec.petName} saved.`);
    onClose();
  };

  const inCls = "w-full bg-white border border-gray-200 rounded-lg p-2 text-xs text-gray-900 focus:outline-none focus:border-gray-400";
  const lbCls = "block text-[12px] font-semibold text-gray-500 uppercase mb-1";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-xl border border-gray-200 shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">{isNew ? "New pet" : pet.petName}</h3>
            <p className="text-gray-500 mt-0.5">Kept with its owner in Contacts, linked to the account and the trips it flies on.</p>
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700 text-lg leading-none" aria-label="Close">
            ×
          </button>
        </div>

        <div>
          <label className={lbCls}>Owner *</label>
          {owner ? (
            <div className="flex items-center justify-between gap-2 border border-gray-200 rounded-lg p-2">
              <span>
                {personFullName(owner)}
                <span className="text-gray-500">{owner.associatedAccountName ? ` · ${owner.associatedAccountName}` : ""}</span>
              </span>
              {!fixedOwnerId && (
                <button type="button" className="text-gray-500 hover:text-gray-900 font-semibold" onClick={() => set("ownerId", "")}>
                  Change
                </button>
              )}
            </div>
          ) : (
            <div className="relative">
              <input className={inCls} placeholder="Type the owner's name (a contact)…" value={ownerQ} onChange={(e) => setOwnerQ(e.target.value)} autoFocus />
              {ownerMatches.length > 0 && (
                <div className="absolute z-10 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-56 overflow-y-auto">
                  {ownerMatches.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="block w-full text-left px-3 py-2 hover:bg-gray-50"
                      onClick={() => {
                        set("ownerId", c.id);
                        setOwnerQ("");
                      }}
                    >
                      {personFullName(c)}
                      <span className="text-gray-500">{c.associatedAccountName ? ` · ${c.associatedAccountName}` : ""}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={lbCls}>Name *</label>
            <input className={inCls} value={f.petName} onChange={(e) => set("petName", e.target.value)} />
          </div>
          <div>
            <label className={lbCls}>Type</label>
            <select className={inCls} value={f.petType} onChange={(e) => set("petType", e.target.value)}>
              {PET_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={lbCls}>Breed</label>
            <input className={inCls} value={f.breed} onChange={(e) => set("breed", e.target.value)} />
          </div>
          <div>
            <label className={lbCls}>Weight (kg, with carrier)</label>
            <input className={inCls} inputMode="decimal" value={f.weightKg} onChange={(e) => set("weightKg", e.target.value)} />
          </div>
          <div>
            <label className={lbCls}>Colour</label>
            <input className={inCls} value={f.colour} onChange={(e) => set("colour", e.target.value)} />
          </div>
          <div>
            <label className={lbCls}>Date of birth</label>
            <input type="date" className={inCls} value={f.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} />
          </div>
          <div>
            <label className={lbCls}>Travels</label>
            <select className={inCls} value={f.travels} onChange={(e) => set("travels", e.target.value)}>
              {PET_TRAVELS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={lbCls}>Microchip no.</label>
            <input className={inCls} value={f.microchipNumber} onChange={(e) => set("microchipNumber", e.target.value)} />
          </div>
          <div>
            <label className={lbCls}>Account</label>
            <select className={inCls} value={f.accountId || (ownerAccount ? String(ownerAccount.accountNumber || ownerAccount.id) : "")} onChange={(e) => set("accountId", e.target.value)}>
              <option value="">No account</option>
              {accounts.map((a) => (
                <option key={a.accountNumber || a.id} value={a.accountNumber || a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={lbCls}>Document</label>
            <select className={inCls} value={f.documentType} onChange={(e) => set("documentType", e.target.value)}>
              {PET_DOCUMENTS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={lbCls}>Document no.</label>
            <input className={inCls} value={f.passportCertificateNumber} onChange={(e) => set("passportCertificateNumber", e.target.value)} />
          </div>
          <div>
            <label className={lbCls}>Document valid until</label>
            <input type="date" className={inCls} value={f.passportExpiry} onChange={(e) => set("passportExpiry", e.target.value)} />
          </div>
          <div>
            <label className={lbCls}>Rabies vaccination until</label>
            <input type="date" className={inCls} value={f.vaccinationExpiry} onChange={(e) => set("vaccinationExpiry", e.target.value)} />
          </div>
        </div>

        <div>
          <label className={lbCls}>Care notes</label>
          <textarea className={inCls} rows={2} value={f.specialCareNotes} onChange={(e) => set("specialCareNotes", e.target.value)} placeholder="Food, medication, temperament…" />
        </div>

        <div>
          <label className={lbCls}>Trips</label>
          {tripChoices.length === 0 ? (
            <p className="text-gray-500">{owner ? "No trips for this owner or account yet." : "Choose the owner to see their trips."}</p>
          ) : (
            <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-48 overflow-y-auto">
              {tripChoices.map((b) => (
                <label key={b.id} className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-gray-50">
                  <input type="checkbox" checked={tripIds.includes(b.id)} onChange={(e) => setTripIds((l) => (e.target.checked ? [...l, b.id] : l.filter((x) => x !== b.id)))} />
                  <span className="font-mono">{tripLabel(b)}</span>
                  <span className="text-gray-500">{tripRoute(b)}</span>
                </label>
              ))}
            </div>
          )}
          <p className="text-gray-500 mt-1">Ticking a trip here lists the pet on it; it can also be added from the trip&apos;s Passengers tab.</p>
        </div>

        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50">
            Cancel
          </button>
          <button type="button" onClick={save} className="px-4 py-2 rounded-lg bg-[#111827] text-white font-semibold hover:bg-black">
            {isNew ? "Add pet" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
