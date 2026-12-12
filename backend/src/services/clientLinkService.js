/**
 * Client trip page (build pack §5 Client link, §7 F12): a link without login for the client.
 *
 *   not_shared  default after booking
 *   shared      the Curator authorised it (the desk for direct clients); link sent
 *   revoked     the Curator or the Super admin revoked it
 *   expired     7 days after the last flight
 *
 * The page never shows the operator, buying price, margins or internal notes. Prices and payment status show
 * only when "Show prices and payment status" was switched on.
 */
const crypto = require('crypto');
const Contact = require('../models/Contact');
const { ensureLedger, computeLedger, round2 } = require('./ledgerService');
const { lastFlight } = require('./payoutService');

const DAY = 24 * 3600 * 1000;
const tokenOf = (b) => String(b.tripId || '').replace(/^TRI-/i, '');
const code = (a) => (a && (a.icao || a.iata || a.code)) || (typeof a === 'string' ? a : '');
const placeOf = (a) => (a && (a.city || a.name)) || '';

function baseUrl(origin) {
  const env = process.env.FRONTEND_URL || process.env.APP_URL || '';
  const o = String(origin || '').trim();
  const pick = env || (/^https?:\/\/[^\s/]+$/i.test(o) ? o : '');
  return pick.replace(/\/$/, '');
}

function linkState(b, origin) {
  const l = b.clientLink || {};
  const last = lastFlight(b);
  const expiresAt = l.expiresAt ? new Date(l.expiresAt) : last ? new Date(last.getTime() + 7 * DAY) : null;
  let state = 'not_shared';
  if (l.revokedAt) state = 'revoked';
  else if (l.token && l.sharedAt) state = expiresAt && expiresAt.getTime() < Date.now() ? 'expired' : 'shared';
  const base = baseUrl(origin || l.origin);
  return {
    state,
    showPrices: Boolean(l.showPrices),
    url: l.token && state === 'shared' ? `${base}/t/${l.token}` : '',
    authorisedBy: l.authorisedBy || '',
    authorisedByRole: l.authorisedByRole || '',
    authorisedAt: l.sharedAt || null,
    revokedAt: l.revokedAt || null,
    revokedBy: l.revokedBy || '',
    expiresAt: expiresAt ? expiresAt.toISOString() : null
  };
}

/** Shares (or re-shares) the link. Keeps the token when it already exists and was not revoked. */
function share(doc, { by, role, showPrices, origin }) {
  const cur = doc.clientLink || {};
  const last = lastFlight(doc);
  const token = cur.token && !cur.revokedAt ? cur.token : crypto.randomBytes(24).toString('base64url');
  doc.clientLink = {
    ...cur,
    token,
    showPrices: Boolean(showPrices),
    sharedAt: new Date(),
    authorisedBy: by,
    authorisedByRole: role,
    revokedAt: null,
    revokedBy: '',
    origin: baseUrl(origin) || cur.origin || '',
    expiresAt: last ? new Date(last.getTime() + 7 * DAY) : null
  };
  // The shared address is kept on the trip so the flight brief can print it (Live status)
  const st = linkState(doc, origin);
  doc.clientLink.url = st.url || '';
  doc.markModified('clientLink');
  return st;
}

function revoke(doc, by) {
  doc.clientLink = { ...(doc.clientLink || {}), revokedAt: new Date(), revokedBy: by, url: '' };
  doc.markModified('clientLink');
  return linkState(doc);
}

const hhmm = (t) => {
  const m = String(t || '').match(/(\d{1,2})[:.h]?(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};
const minus30 = (t) => {
  const v = hhmm(t);
  if (!v) return '';
  const [h, m] = v.split(':').map(Number);
  const x = (h * 60 + m - 30 + 24 * 60) % (24 * 60);
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};
const mapLink = (q) => (q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : '');
const mapEmbed = (q) => (q ? `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=15&output=embed` : '');

/**
 * Where the client goes for a leg: the FBO's street address when the desk set one, else the airport's coordinates
 * (exact pin), else the airport by name and code. Coordinates come from the airport saved on the leg.
 */
function placeQuery(l, side) {
  const h = (side === 'dep' ? l.departureHandling : l.arrivalHandling) || {};
  const a = (side === 'dep' ? l.origin : l.destination) || {};
  const coords = a.coordinates || (side === 'dep' ? l.fromCoords : l.toCoords) || {};
  const name = String(h.name || '').trim();
  const address = String(h.address || '').trim();
  if (address) return [name, address].filter(Boolean).join(', ');
  const lat = Number(coords.lat);
  const lng = Number(coords.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng)) return `${lat.toFixed(5)},${lng.toFixed(5)}`;
  const icao = code(a);
  return [name, a.name || `${placeOf(a)} airport`, icao].filter(Boolean).join(' ');
}

/** Everything the client sees, and nothing else. */
/** Full name from its parts: first, middle and last (the middle name is kept when there is one). */
const joinName = (...parts) => parts.map((x) => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');

/**
 * The services on one leg as the client sees them (no prices, no suppliers): the car or helicopter with where it
 * picks up and drops off, catering, anything else. Services stay on the leg they were booked for.
 */
function legServices(b, legNo, leg) {
  const list = (Array.isArray(b.tripServices) ? b.tripServices : []).filter(
    (s) => s && s.status !== 'cancelled' && (Number(s.legNumber) === legNo || (Number(s.legNumber) === 0 && s.type === 'catering'))
  );
  const airportName = (side) => {
    const a = side === 'departure' ? leg.origin : leg.destination;
    return (a && (a.name || a.icao)) || '';
  };
  return list.map((s) => {
    const when = s.timing === 'departure' ? 'departure' : s.timing === 'arrival' || s.timing === 'both' ? 'arrival' : '';
    if (s.type === 'limousine') {
      const ap = airportName(when || 'arrival');
      const place = String(s.location || '').trim();
      return {
        kind: 'car',
        title: when === 'departure' ? 'Car to the airport' : 'Car on arrival',
        detail:
          when === 'departure'
            ? [place ? `Pick-up at ${place}` : 'Pick-up place to be confirmed', ap ? `to ${ap}` : ''].filter(Boolean).join(' · ')
            : [ap ? `Your driver meets you at ${ap}` : 'Your driver meets you at the aircraft', place ? `to ${place}` : ''].filter(Boolean).join(' · '),
        extra: [s.vehicle || '', Number(s.passengers) ? `${s.passengers} passengers` : '', s.instructions || ''].filter(Boolean).join(' · '),
        from: when === 'departure' ? place : ap,
        to: when === 'departure' ? ap : place,
        confirmed: s.status === 'confirmed'
      };
    }
    if (s.type === 'helicopter') {
      return {
        kind: 'helicopter',
        title: when === 'departure' ? 'Helicopter to the airport' : 'Helicopter on arrival',
        detail: [s.from, s.to].filter(Boolean).join(' → ') || 'Route to be confirmed',
        extra: [s.helicopterType || '', Number(s.passengers) ? `${s.passengers} passengers` : '', s.luggage || ''].filter(Boolean).join(' · '),
        from: s.from || '',
        to: s.to || '',
        confirmed: s.status === 'confirmed'
      };
    }
    if (s.type === 'catering') {
      return { kind: 'catering', title: 'Catering on board', detail: [s.menu || '', s.dietary ? `dietary: ${s.dietary}` : ''].filter(Boolean).join(' · '), extra: '', confirmed: s.status === 'confirmed' };
    }
    return { kind: 'other', title: s.title || 'Service', detail: s.instructions || '', extra: '', confirmed: s.status === 'confirmed' };
  });
}

async function publicView(b, { company = {}, curator = null } = {}) {
  const legs = (b.legs || []).filter((l) => l && !l.isCancelled);
  const showPrices = Boolean(b.clientLink && b.clientLink.showPrices);
  const list = (Array.isArray(b.passengers) && b.passengers.length ? b.passengers : (legs[0] && legs[0].passengers) || []) || [];
  const ids = list.map((p) => String(p.contactId || '')).filter(Boolean);
  const contacts = ids.length
    ? await Contact.find({ $or: [{ id: { $in: ids } }, { _id: { $in: ids.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } }] })
        .select('id fullName passportDetails idDetails')
        .lean()
        .catch(() => [])
    : [];
  const passengers = list.map((p, i) => {
    const c = contacts.find((x) => p.contactId && (String(x.id) === String(p.contactId) || String(x._id) === String(p.contactId)));
    const pp = (c && (c.passportDetails || c.idDetails)) || {};
    return { index: i, name: String(p.fullName || (c && c.fullName) || `Passenger ${i + 1}`).replace(/\s*\(lead\)\s*$/i, ''), complete: Boolean(p.passportNumber || pp.passportNumber || pp.idNumber) };
  });

  let status = 'Booked';
  let payment = null;
  const doc = { ...b };
  ensureLedger(doc);
  const ledger = computeLedger(doc);
  const open = round2(ledger.totals.openBalance);
  if (b.isCancelled || String(b.status || '').toLowerCase() === 'cancelled' || b.tripCancellation) status = 'Cancelled';
  else {
    const last = lastFlight(b);
    if (last && last.getTime() < Date.now()) status = 'Flown';
    else if (ledger.totals.netDue > 0 && open <= 0.005) status = 'Paid · ready for your flight';
  }
  if (showPrices) {
    payment = {
      currency: ledger.currency,
      total: round2(ledger.totals.netDue),
      paid: round2(ledger.totals.received),
      open,
      invoices: ledger.invoices
        .filter((i) => !['combined', 'void'].includes(i.status))
        .map((i) => ({ number: i.number, amount: i.amount, open: i.open, payUrl: (i.paymentLink && i.paymentLink.url) || '' }))
    };
  }

  const ground = (Array.isArray(b.tripServices) ? b.tripServices : [])
    .filter((s) => s && /ground|limo|car|transfer|helicopter/i.test(`${s.type || ''} ${s.name || ''} ${s.category || ''}`))
    .map((s) => [s.name || s.type || 'Transfer', s.details || s.description || s.pickUpLocation || ''].filter(Boolean).join(' · '));

  return {
    trip: `TRI-${tokenOf(b)}`,
    client: (b.client && (b.client.fullName || b.client.companyName)) || '',
    status,
    flights: legs.map((l, i) => {
      const reg = l.aircraftRegistration || '';
      const depFbo = (l.departureHandling && l.departureHandling.name) || '';
      const arrFbo = (l.arrivalHandling && l.arrivalHandling.name) || '';
      return {
        n: i + 1,
        date: l.flightDate || '',
        from: {
          code: code(l.origin),
          place: placeOf(l.origin),
          airport: (l.origin && l.origin.name) || '',
          fbo: depFbo,
          address: (l.departureHandling && l.departureHandling.address) || '',
          map: mapLink(placeQuery(l, 'dep')),
          embed: mapEmbed(placeQuery(l, 'dep'))
        },
        to: {
          code: code(l.destination),
          place: placeOf(l.destination),
          airport: (l.destination && l.destination.name) || '',
          fbo: arrFbo,
          address: (l.arrivalHandling && l.arrivalHandling.address) || '',
          map: mapLink(placeQuery(l, 'arr')),
          embed: mapEmbed(placeQuery(l, 'arr'))
        },
        departs: hhmm(l.departureTimeLocal || l.departureTime),
        arrives: hhmm(l.arrivalTimeLocal || l.arrivalTime),
        beAtTerminal: minus30(l.departureTimeLocal || l.departureTime),
        aircraft: (l.aircraftSpec && l.aircraftSpec.name) || l.aircraftType || (l.aircraft && l.aircraft.name) || (b.aircraft && (b.aircraft.name || b.aircraft.model)) || '',
        registration: reg,
        flightNumber: l.flightNumber || '',
        follow: reg ? `https://www.flightaware.com/live/flight/${encodeURIComponent(reg.replace(/[^A-Za-z0-9]/g, ''))}` : '',
        // Passengers per leg (client change 8): names only; unnamed seats show "Name to follow"
        pax: Math.max(Number(l.paxCount) || 0, (l.passengers || []).length),
        names: (l.passengers || []).map((p) => String(p.fullName || '').replace(/\s*\(lead\)\s*$/i, '')).filter(Boolean),
        pets: l.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? Math.max(1, Number(l.pets.petCount) || 0) : 0,
        services: legServices(b, i + 1, l),
        // The crew once the desk has assigned them (names and role only; same crew as the leg before when set so)
        crew: crewOfLeg(legs, i)
      };
    }),
    ground,
    passengers,
    documents: [
      { label: `Charter agreement CA-${tokenOf(b)}-${String(Number(b.quoteVersion) || 1).padStart(3, '0')}`, state: 'Signed' },
      ...(b.lastBriefIssuedAt ? [{ label: 'Flight brief', state: 'Sent by email' }] : []),
      ...(showPrices ? (payment ? payment.invoices.map((i) => ({ label: `Invoice ${i.number}`, state: i.open > 0.005 ? 'Open' : 'Paid' })) : []) : [])
    ],
    payment,
    contacts: [
      ...(curator ? [{ role: 'Your Curator', name: curator.name || '', email: curator.email || '', phone: curator.phone || '' }] : []),
      { role: '24/7 desk', name: company.name || 'OrbAero', email: company.email || company.opsEmail || '', phone: company.phone || company.opsPhone || '' }
    ],
    expiresAt: linkState(b).expiresAt
  };
}

/** Passport details from the client page: stored on the trip's passengers and on the saved contact. */
async function savePassport(doc, { index, passportNumber, nationality, passportExpiry, dateOfBirth }) {
  const num = String(passportNumber || '').trim().toUpperCase();
  if (!/^[A-Z0-9<]{5,20}$/.test(num)) return { error: 'Enter the passport number (letters and digits).' };
  if (passportExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(String(passportExpiry))) return { error: 'Enter the expiry date.' };
  if (dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(String(dateOfBirth))) return { error: 'Enter the date of birth.' };
  const legs = (doc.legs || []).map((l) => (typeof l.toObject === 'function' ? l.toObject() : l));
  const live = legs.filter((l) => !l.isCancelled);
  const base = (Array.isArray(doc.passengers) && doc.passengers.length ? doc.passengers : (live[0] && live[0].passengers) || []) || [];
  const p = base[Number(index)];
  if (!p) return { error: 'Passenger not found.' };
  const who = typeof p.toObject === 'function' ? p.toObject() : p;
  const same = (x) => (who.contactId && String(x.contactId) === String(who.contactId)) || String(x.fullName || '').trim() === String(who.fullName || '').trim();
  const apply = (x) => {
    const v = typeof x.toObject === 'function' ? x.toObject() : x;
    if (!same(v)) return v;
    return { ...v, passportNumber: num, nationality: String(nationality || v.nationality || '').slice(0, 60), passportExpiry: passportExpiry || v.passportExpiry || '', dateOfBirth: dateOfBirth || v.dateOfBirth || '', documentType: 'Passport', passportFrom: 'client page' };
  };
  doc.legs = legs.map((l) => ({ ...l, passengers: (l.passengers || []).map(apply) }));
  if (Array.isArray(doc.passengers) && doc.passengers.length) doc.passengers = doc.passengers.map(apply);
  doc.markModified('legs');
  doc.markModified('passengers');
  await doc.save();
  if (who.contactId) {
    const q = /^[a-f0-9]{24}$/i.test(String(who.contactId)) ? { $or: [{ id: who.contactId }, { _id: who.contactId }] } : { id: who.contactId };
    await Contact.updateOne(q, {
      $set: {
        'passportDetails.passportNumber': num,
        'passportDetails.nationality': String(nationality || ''),
        'passportDetails.expirationDate': passportExpiry || '',
        ...(dateOfBirth ? { dateOfBirth } : {})
      }
    }).catch(() => {});
  }
  return { name: String(who.fullName || '').replace(/\s*\(lead\)\s*$/i, '') };
}

/**
 * A passenger added by the client on the trip page: first, middle and last name. They take a seat that has no
 * name yet on each leg chosen (every leg with a free seat when none is chosen), and are saved as a contact.
 */
const CREW_LABEL = { CMDR: 'Captain', 'F/O': 'First officer', 'Cabin Attendant': 'Flight attendant' };
function crewOfLeg(legs, i) {
  let k = i;
  // "Same crew as leg before" legs may carry no crew of their own
  while (k > 0 && !(Array.isArray(legs[k].crew) && legs[k].crew.some((c) => c && c.name)) && legs[k].sameCrewAsPreviousLeg !== false) k -= 1;
  const crew = Array.isArray(legs[k] && legs[k].crew) ? legs[k].crew : [];
  const order = ['CMDR', 'F/O', 'Cabin Attendant'];
  return crew
    .filter((c) => c && String(c.name || '').trim())
    .sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))
    .map((c) => ({ role: CREW_LABEL[c.role] || 'Crew', name: String(c.name).trim() }));
}

async function addPassenger(doc, { firstName, middleName, lastName, legs: legNos } = {}) {
  const first = String(firstName || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const middle = String(middleName || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const last = String(lastName || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!first || !last) return { error: 'Enter the first and last name.' };
  if (/[<>{}]/.test(first + middle + last)) return { error: 'Use letters only in the name.' };
  const fullName = joinName(first, middle, last);
  const legs = (doc.legs || []).map((l) => (typeof l.toObject === 'function' ? l.toObject() : l));
  const wanted = Array.isArray(legNos) && legNos.length ? new Set(legNos.map(Number)) : null;
  let liveNo = 0;
  const free = [];
  legs.forEach((l, i) => {
    if (l.isCancelled) return;
    liveNo += 1;
    const named = (l.passengers || []).length;
    const seats = Math.max(Number(l.paxCount) || 0, named);
    if ((!wanted || wanted.has(liveNo)) && named < seats) free.push({ i, n: liveNo });
  });
  if (!free.length) return { error: 'Every seat already has a name. Ask the desk if a seat should be added.' };
  const already = free.filter(({ i }) => (legs[i].passengers || []).some((p) => String(p.fullName || '').trim().toLowerCase() === fullName.toLowerCase()));
  if (already.length === free.length) return { error: `${fullName} is already on this trip.` };
  // Saved as a contact, linked to the client's account
  const contactId = `cnt-${crypto.randomBytes(6).toString('hex')}`;
  try {
    await Contact.create({
      id: contactId,
      firstName: first,
      middleName1: middle,
      lastName1: last,
      fullName,
      associatedAccountName: (doc.client && (doc.client.companyName || doc.client.fullName)) || '',
      accountNumber: doc.accountNumber || undefined,
      notes: `Added by the client on the trip page TRI-${tokenOf(doc)}`
    });
  } catch {
    // the trip still gets the passenger
  }
  const person = { id: `pax-${crypto.randomBytes(5).toString('hex')}`, fullName, firstName: first, middleName: middle, lastName: last, contactId, addedBy: 'client page' };
  const legsAdded = [];
  free.forEach(({ i, n }) => {
    if ((legs[i].passengers || []).some((p) => String(p.fullName || '').trim().toLowerCase() === fullName.toLowerCase())) return;
    legs[i] = { ...legs[i], passengers: [...(legs[i].passengers || []), { ...person }] };
    legsAdded.push(n);
  });
  doc.legs = legs;
  if (Array.isArray(doc.passengers) && doc.passengers.length && !doc.passengers.some((p) => String(p.fullName || '').trim().toLowerCase() === fullName.toLowerCase())) {
    doc.passengers = [...doc.passengers.map((p) => (typeof p.toObject === 'function' ? p.toObject() : p)), { ...person }];
    doc.markModified('passengers');
  }
  doc.markModified('legs');
  await doc.save();
  return { name: fullName, legs: legsAdded };
}

module.exports = { linkState, share, revoke, publicView, savePassport, addPassenger, joinName };
