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
  if (b.isCancelled) status = 'Cancelled';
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
        pets: l.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? Math.max(1, Number(l.pets.petCount) || 0) : 0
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
      { role: '24/7 desk', name: company.name || 'Orbelo', email: company.email || company.opsEmail || '', phone: company.phone || company.opsPhone || '' }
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

module.exports = { linkState, share, revoke, publicView, savePassport };
