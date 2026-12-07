/**
 * Passengers per leg (client change 8, build pack §3 / §8). Mirrors src/lib/legPassengers.ts.
 * legs[i].paxCount = what was booked on the leg; legs[i].passengers = the people ticked on it.
 */
const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const keyOf = (p) => str(p && p.contactId) || str(p && p.id) || str(p && p.fullName).replace(/\s*\(lead\)\s*$/i, '').toLowerCase();

function contactFor(p, contacts) {
  const id = str(p && p.contactId);
  if (!id) return null;
  return (contacts || []).find((c) => str(c.id) === id || str(c._id) === id) || null;
}

function view(b, contacts = []) {
  const live = (b.legs || []).map((l, index) => ({ l, index })).filter(({ l }) => l && !l.isCancelled);
  const people = [];
  const byKey = new Map();
  live.forEach(({ l }, li) => {
    (Array.isArray(l.passengers) ? l.passengers : []).forEach((p) => {
      const key = keyOf(p);
      if (!key) return;
      // One record per person (P2-13): the same name without a conflicting contact is the same person
      const nameKey = str(p.fullName).replace(/\s*\(lead\)\s*$/i, '').replace(/\s+/g, ' ').toLowerCase();
      let person = byKey.get(key);
      if (!person && nameKey) {
        const same = people.find((x) => x.name.replace(/\s+/g, ' ').toLowerCase() === nameKey && (!x.contactId || !str(p.contactId) || x.contactId === str(p.contactId)));
        if (same) {
          person = same;
          byKey.set(key, same);
        }
      }
      if (person) {
        const c = contactFor(p, contacts);
        const pp = (c && (c.passportDetails || c.idDetails)) || {};
        if (!person.contactId && str(p.contactId)) person.contactId = str(p.contactId);
        if (!person.dob) person.dob = str(p.dateOfBirth) || str(c && c.dateOfBirth);
        if (!person.nationality) person.nationality = str(p.nationality) || str(c && c.nationality) || str(pp.issuingCountry) || str(pp.nationality);
        if (!person.passport) person.passport = str(p.passportNumber) || str(pp.passportNumber) || str(pp.idNumber);
        if (!person.expiry) person.expiry = str(p.passportExpiry) || str(pp.expirationDate);
        if (p.isLeadPassenger) person.lead = true;
      }
      if (!person) {
        const c = contactFor(p, contacts);
        const pp = (c && (c.passportDetails || c.idDetails)) || {};
        person = {
          key,
          name: str(p.fullName).replace(/\s*\(lead\)\s*$/i, '') || (c ? str(c.fullName) : ''),
          dob: str(p.dateOfBirth) || str(c && c.dateOfBirth),
          nationality: str(p.nationality) || str(c && c.nationality) || str(pp.issuingCountry) || str(pp.nationality),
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
  const legs = live.map(({ l, index }) => ({
    index,
    from: str(l.origin && (l.origin.icao || l.origin.iata)),
    to: str(l.destination && (l.destination.icao || l.destination.iata)),
    date: str(l.flightDate),
    departs: str(l.departureTimeLocal) || str(l.departureTime),
    arrives: str(l.arrivalTimeLocal),
    pax: Math.max(0, Number(l.paxCount) || 0),
    pets: l.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? Math.max(1, Number(l.pets.petCount) || 0) : 0,
    weapons: l.weapons && l.weapons.onBoard ? 1 : 0
  }));
  return { legs, people };
}

const clean = (v, n) => str(v).slice(0, n);

/** Sanitise people sent by a client of the API (only the five fields and the leg ticks). */
function sanitise(people, legCount) {
  return (Array.isArray(people) ? people : [])
    .filter((p) => p && (str(p.name) || str(p.key)))
    .slice(0, 60)
    .map((p) => ({
      key: clean(p.key, 80) || clean(p.name, 80).toLowerCase(),
      name: clean(p.name, 120),
      dob: clean(p.dob, 20),
      nationality: clean(p.nationality, 60),
      passport: clean(p.passport, 40),
      expiry: clean(p.expiry, 20),
      contactId: clean(p.contactId, 64) || undefined,
      lead: Boolean(p.lead),
      legs: Array.from({ length: legCount }, (_, i) => Boolean(Array.isArray(p.legs) && p.legs[i]))
    }));
}

/** Write the people onto the legs; keeps every other field of an existing passenger entry. */
function apply(doc, people) {
  const raw = (doc.legs || []).map((l) => (l && typeof l.toObject === 'function' ? l.toObject() : l));
  const liveIdx = raw.map((l, i) => (l && !l.isCancelled ? i : -1)).filter((i) => i >= 0);
  doc.legs = raw.map((l, i) => {
    const li = liveIdx.indexOf(i);
    if (li < 0) return l;
    const existing = Array.isArray(l.passengers) ? l.passengers : [];
    const passengers = people
      .filter((p) => p.legs[li])
      .map((p) => {
        const old = existing.find((x) => keyOf(x) === p.key) || {};
        return {
          ...old,
          id: old.id || p.key,
          fullName: p.name,
          dateOfBirth: p.dob,
          nationality: p.nationality,
          passportNumber: p.passport,
          passportExpiry: p.expiry,
          ...(p.contactId ? { contactId: p.contactId } : {}),
          ...(p.passport ? { documentType: old.documentType || 'Passport' } : {}),
          isLeadPassenger: Boolean(old.isLeadPassenger || p.lead)
        };
      });
    return { ...l, passengers };
  });
  doc.markModified('legs');
}

const FIELDS = ['name', 'dob', 'nationality', 'passport', 'expiry'];

/** Flag of one leg (same rule as the app): amber when something is missing and the leg is more than 48 h away;
 *  red within 48 h, or at once when more people are ticked than booked. */
function legInfo(v, li, now = Date.now()) {
  const leg = v.legs[li];
  const ppl = v.people.filter((p) => p.legs[li]);
  const incomplete = ppl.filter((p) => FIELDS.some((k) => !str(p[k]))).length;
  const unnamed = Math.max(0, leg.pax - ppl.length);
  const over = Math.max(0, ppl.length - leg.pax);
  const issues = [];
  if (unnamed) issues.push(`${unnamed} passenger name${unnamed > 1 ? 's' : ''} missing`);
  if (incomplete) issues.push(`${incomplete} passenger${incomplete > 1 ? 's' : ''} with missing details`);
  if (over) issues.push(`${over} more ticked than booked`);
  let hoursToGo = null;
  if (leg.date) {
    const t = new Date(`${leg.date}T${/^\d{2}:\d{2}/.test(leg.departs) ? leg.departs.slice(0, 5) : '12:00'}:00Z`).getTime();
    if (!isNaN(t)) hoursToGo = (t - now) / 3.6e6;
  }
  const sev = hoursToGo !== null && hoursToGo < 0 ? 'flown' : !issues.length ? 'ok' : over || (hoursToGo !== null && hoursToGo <= 48) ? 'bad' : 'warn';
  return { unnamed, over, incomplete, issues, hoursToGo, sev };
}

module.exports = { view, sanitise, apply, keyOf, legInfo };
