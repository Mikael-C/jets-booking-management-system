/**
 * Passengers per leg (client change 8, build pack §3 / §8): who flies which leg, what was booked,
 * what is still missing, and the amber/red flag per leg.
 *
 * Storage is the booking's own legs: `legs[i].paxCount` is what was sold, `legs[i].passengers`
 * are the people ticked on that leg. A person is the same person on every leg they fly
 * (matched by contact id, passenger id or name).
 */

export const PAX_FIELDS: [keyof LegPerson, string][] = [
  ["name", "Full name"],
  ["dob", "Date of birth"],
  ["nationality", "Nationality"],
  ["passport", "Passport no."],
  ["expiry", "Passport expiry"]
];

export interface LegPerson {
  key: string;
  name: string;
  dob: string;
  nationality: string;
  passport: string;
  expiry: string;
  contactId?: string;
  lead?: boolean;
  /** one flag per live leg, same order as `legs` */
  legs: boolean[];
}

export interface LegRow {
  /** index into the booking's legs array (cancelled legs are skipped) */
  index: number;
  from: string;
  to: string;
  date: string;
  departs: string;
  arrives: string;
  /** what was booked on this leg */
  pax: number;
  pets: number;
  weapons: number;
}

export interface LegInfo {
  named: number;
  /** booked seats without a name yet */
  unnamed: number;
  /** more people ticked than booked */
  over: number;
  incomplete: number;
  issues: string[];
  hoursToGo: number | null;
  sev: "ok" | "warn" | "bad" | "flown";
}

const str = (v: any) => (v === null || v === undefined ? "" : String(v)).trim();
export const keyOfPassenger = (p: any) => str(p?.contactId) || str(p?.id) || str(p?.fullName).replace(/\s*\(lead\)\s*$/i, "").toLowerCase();

function fromContact(p: any, contacts: any[]) {
  const id = str(p?.contactId);
  if (!id || !Array.isArray(contacts)) return null;
  return contacts.find((c) => str(c?.id) === id || str(c?._id) === id) || null;
}

/** Build the per-leg view from the booking's legs (and saved contacts, for passport details kept there). */
export function legPassengerView(legsRaw: any[], contacts: any[] = []): { legs: LegRow[]; people: LegPerson[] } {
  const live = (legsRaw || []).map((l, index) => ({ l, index })).filter(({ l }) => l && !l.isCancelled);
  const people: LegPerson[] = [];
  const byKey = new Map<string, LegPerson>();
  live.forEach(({ l }, li) => {
    (Array.isArray(l.passengers) ? l.passengers : []).forEach((p: any) => {
      const key = keyOfPassenger(p);
      if (!key) return;
      // One record per person (P2-13): the same name without a conflicting contact is the same person
      const nameKey = str(p.fullName).replace(/\s*\(lead\)\s*$/i, "").replace(/\s+/g, " ").toLowerCase();
      let person = byKey.get(key);
      if (!person && nameKey) {
        const same = people.find((x) => x.name.replace(/\s+/g, " ").toLowerCase() === nameKey && (!x.contactId || !str(p.contactId) || x.contactId === str(p.contactId)));
        if (same) {
          person = same;
          byKey.set(key, same);
        }
      }
      if (person) {
        // Fill what the other entry of the same person did not have
        const c = fromContact(p, contacts);
        const pp = (c && (c.passportDetails || c.idDetails)) || {};
        if (!person.contactId && str(p.contactId)) person.contactId = str(p.contactId);
        if (!person.dob) person.dob = str(p.dateOfBirth) || str(c?.dateOfBirth) || str(c?.birthDate);
        if (!person.nationality) person.nationality = str(p.nationality) || str(c?.nationality) || str(pp.issuingCountry) || str(pp.nationality);
        if (!person.passport) person.passport = str(p.passportNumber) || str(pp.passportNumber) || str(pp.idNumber);
        if (!person.expiry) person.expiry = str(p.passportExpiry) || str(pp.expirationDate);
        if (p.isLeadPassenger) person.lead = true;
      }
      if (!person) {
        const c = fromContact(p, contacts);
        const pp = (c && (c.passportDetails || c.idDetails)) || {};
        const cName = c ? str(c.fullName) || [str(c.firstName), str(c.lastName)].filter(Boolean).join(" ") : "";
        person = {
          key,
          name: str(p.fullName).replace(/\s*\(lead\)\s*$/i, "") || cName,
          dob: str(p.dateOfBirth) || str(c?.dateOfBirth) || str(c?.birthDate),
          nationality: str(p.nationality) || str(c?.nationality) || str(pp.issuingCountry) || str(pp.nationality),
          passport: str(p.passportNumber) || str(pp.passportNumber) || str(pp.idNumber),
          expiry: str(p.passportExpiry) || str(pp.expirationDate),
          contactId: str(p.contactId) || undefined,
          lead: Boolean(p.isLeadPassenger),
          legs: live.map(() => false)
        };
        byKey.set(key, person);
        people.push(person);
      }
      person.legs[li] = true;
    });
  });
  const legs: LegRow[] = live.map(({ l, index }) => ({
    index,
    from: str(l.origin?.icao) || str(l.origin?.iata) || str(l.from),
    to: str(l.destination?.icao) || str(l.destination?.iata) || str(l.to),
    date: str(l.flightDate),
    departs: str(l.departureTimeLocal) || str(l.departureTime),
    arrives: str(l.arrivalTimeLocal),
    pax: Math.max(0, Number(l.paxCount) || 0),
    pets: l.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? Math.max(1, Number(l.pets.petCount) || 0) : 0,
    weapons: l.weapons && l.weapons.onBoard ? 1 : 0
  }));
  return { legs, people };
}

export const missingOf = (p: LegPerson) => PAX_FIELDS.filter(([k]) => !str(p[k])).map(([, label]) => label);

/** Flag rule: amber when something is missing and the leg is more than 48 h away; red within 48 h,
 *  or at once when more people are ticked than booked. */
export function legInfo(legs: LegRow[], people: LegPerson[], li: number, now = Date.now()): LegInfo {
  const leg = legs[li];
  const ppl = people.filter((p) => p.legs[li]);
  const incomplete = ppl.filter((p) => missingOf(p).length).length;
  const unnamed = Math.max(0, leg.pax - ppl.length);
  const over = Math.max(0, ppl.length - leg.pax);
  const issues: string[] = [];
  if (unnamed) issues.push(`${unnamed} passenger name${unnamed > 1 ? "s" : ""} missing`);
  if (incomplete) issues.push(`${incomplete} passenger${incomplete > 1 ? "s" : ""} with missing details`);
  if (over) issues.push(`${over} more ticked than booked · revise the count`);
  let hoursToGo: number | null = null;
  if (leg.date) {
    const t = new Date(`${leg.date}T${/^\d{2}:\d{2}/.test(leg.departs) ? leg.departs.slice(0, 5) : "12:00"}:00`).getTime();
    if (!isNaN(t)) hoursToGo = (t - now) / 3.6e6;
  }
  const sev: LegInfo["sev"] =
    hoursToGo !== null && hoursToGo < 0 ? "flown" : !issues.length ? "ok" : over || (hoursToGo !== null && hoursToGo <= 48) ? "bad" : "warn";
  return { named: Math.min(ppl.length, leg.pax), unnamed, over, incomplete, issues, hoursToGo, sev };
}

export const whenLabel = (h: number | null) =>
  h === null ? "" : h < 0 ? "Flown" : h <= 48 ? `${Math.round(h)} h to departure` : `${Math.floor(h / 24)} days to departure`;

/** Write the people back onto the legs (keeps every other field of an existing passenger entry). */
export function applyLegPassengers(legsRaw: any[], people: LegPerson[]): any[] {
  const liveIdx = (legsRaw || []).map((l, i) => (l && !l.isCancelled ? i : -1)).filter((i) => i >= 0);
  return (legsRaw || []).map((l, i) => {
    const li = liveIdx.indexOf(i);
    if (li < 0) return l;
    const existing: any[] = Array.isArray(l.passengers) ? l.passengers : [];
    const passengers = people
      .filter((p) => p.legs[li])
      .map((p) => {
        const old = existing.find((x) => keyOfPassenger(x) === p.key) || {};
        return {
          ...old,
          id: old.id || p.key,
          fullName: p.name,
          dateOfBirth: p.dob,
          nationality: p.nationality,
          passportNumber: p.passport,
          passportExpiry: p.expiry,
          ...(p.contactId ? { contactId: p.contactId } : {}),
          ...(p.passport ? { documentType: old.documentType || "Passport" } : {}),
          isLeadPassenger: Boolean(old.isLeadPassenger || p.lead)
        };
      });
    return { ...l, passengers };
  });
}

/** A person known under the trip's client account (flew or was added on another trip, or saved in Contacts under it). */
export interface KnownPassenger {
  key: string;
  name: string;
  dob: string;
  nationality: string;
  passport: string;
  expiry: string;
  contactId?: string;
  /** Last trip they were on (TRI token) and its date */
  lastTrip?: string;
  lastDate?: string;
  /** Has flown under this account (a leg in the past) */
  flown?: boolean;
  source?: "trip" | "account";
}

const lowerOf = (v: any) => str(v).toLowerCase();
const nameKeyOf = (v: any) => str(v).replace(/\s*\(lead\)\s*$/i, "").replace(/\s+/g, " ").toLowerCase();

/** The booking belongs to the same client account as the trip (account number, client e-mail or company). */
export function sameAccount(trip: any, b: any): boolean {
  if (!trip || !b) return false;
  const acc = lowerOf(trip.accountNumber);
  if (acc && lowerOf(b.accountNumber) === acc) return true;
  const tc = trip.client || {};
  const bc = b.client || {};
  if (lowerOf(tc.email) && lowerOf(bc.email) === lowerOf(tc.email)) return true;
  return Boolean(lowerOf(tc.companyName) && lowerOf(bc.companyName) === lowerOf(tc.companyName));
}

/**
 * People who flew, or were added as passengers, under the trip's account (any trip of the account, earlier
 * versions included) and the passengers saved in Contacts under it, with the details already known.
 * Mirrors known() in backend/src/services/legPassengers.js. `accountIds` are the account's ids as Contacts store them.
 */
export function knownPassengers(trip: any, bookings: any[] = [], contacts: any[] = [], accountIds: string[] = []): KnownPassenger[] {
  const out: KnownPassenger[] = [];
  const byKey = new Map<string, KnownPassenger>();
  const find = (contactId: string | undefined, name: string) => (contactId && byKey.get(`c:${contactId}`)) || byKey.get(`n:${nameKeyOf(name)}`) || null;
  const contactById = (id?: string) => (id ? (contacts || []).find((c) => str(c?.id) === id || str(c?._id) === id) || null : null);
  const merge = (rec: KnownPassenger, x: Partial<KnownPassenger>) => {
    (["dob", "nationality", "passport", "expiry"] as const).forEach((k) => {
      if (!rec[k] && x[k]) rec[k] = String(x[k]);
    });
    if (!rec.contactId && x.contactId) {
      rec.contactId = x.contactId;
      byKey.set(`c:${x.contactId}`, rec);
    }
  };
  const today = new Date().toISOString().slice(0, 10);
  (bookings || [])
    .filter((b) => b && !b.isDeleted && !b.isDraft && sameAccount(trip, b))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime())
    .forEach((b) => {
      const tok = str(b.tripId || b.tripNumber || "").toUpperCase();
      (b.legs || []).forEach((l: any) => {
        if (!l) return;
        (Array.isArray(l.passengers) ? l.passengers : []).forEach((p: any) => {
          const name = str(p?.fullName).replace(/\s*\(lead\)\s*$/i, "");
          if (!name) return;
          const contactId = str(p.contactId) || undefined;
          const c = contactById(contactId);
          const pp = (c && (c.passportDetails || c.idDetails)) || {};
          const x = {
            dob: str(p.dateOfBirth) || str(c?.dateOfBirth) || str(pp.dateOfBirth),
            nationality: str(p.nationality) || str(c?.nationality) || str(pp.nationality) || str(pp.issuingCountry),
            passport: str(p.passportNumber) || str(pp.passportNumber),
            expiry: str(p.passportExpiry) || str(pp.expirationDate),
            contactId
          };
          const date = str(l.flightDate).slice(0, 10);
          const flown = Boolean(!l.isCancelled && !b.isCancelled && date && date < today);
          let rec = find(contactId, name);
          if (!rec) {
            rec = { key: contactId || `n:${nameKeyOf(name)}`, name, dob: "", nationality: "", passport: "", expiry: "", lastTrip: tok, lastDate: date, flown, source: "trip" };
            byKey.set(`n:${nameKeyOf(name)}`, rec);
            out.push(rec);
          } else {
            if (flown) rec.flown = true;
            if (date && date > (rec.lastDate || "")) {
              rec.lastDate = date;
              rec.lastTrip = tok;
            }
          }
          merge(rec, x);
        });
      });
    });
  const accIds = new Set([...accountIds, trip?.accountNumber].map(lowerOf).filter(Boolean));
  const company = lowerOf(trip?.client?.companyName);
  (contacts || [])
    .filter((c) => c && !c.isDeleted && ((accIds.size && accIds.has(lowerOf(c.associatedAccountId))) || (company && lowerOf(c.associatedAccountName) === company)))
    .forEach((c) => {
      const id = str(c.id) || str(c._id);
      const name = str(c.fullName) || [str(c.firstName), str(c.middleName1 || c.middleName), str(c.lastName1 || c.lastName)].filter(Boolean).join(" ");
      if (!name) return;
      const pp = c.passportDetails || c.idDetails || {};
      const x = {
        dob: str(c.dateOfBirth) || str(pp.dateOfBirth),
        nationality: str(c.nationality) || str(pp.nationality) || str(pp.issuingCountry),
        passport: str(pp.passportNumber),
        expiry: str(pp.expirationDate),
        contactId: id || undefined
      };
      let rec = find(id, name);
      if (!rec) {
        rec = { key: id || `n:${nameKeyOf(name)}`, name, dob: "", nationality: "", passport: "", expiry: "", lastTrip: "", lastDate: "", flown: false, source: "account" };
        byKey.set(`n:${nameKeyOf(name)}`, rec);
        out.push(rec);
      }
      merge(rec, x);
    });
  return out
    .sort((a, b) => Number(Boolean(b.flown)) - Number(Boolean(a.flown)) || String(b.lastDate || "").localeCompare(String(a.lastDate || "")) || a.name.localeCompare(b.name))
    .slice(0, 60);
}
