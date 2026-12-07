/**
 * Passenger manifest MF-{trip}-{nnn} (client change 12): for the operator only, one table per leg with full
 * passenger details, pets and weapons. Waiting (a leg is incomplete) → Ready → Sent; when the passengers change
 * after sending, the state is "changed" and the next send gets the next number.
 */
const crypto = require('crypto');
const Contact = require('../models/Contact');
const Operator = require('../models/Operator');
const LP = require('./legPassengers');

const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const pad3 = (n) => String(n || 1).padStart(3, '0');
const esc = (v) => str(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tokenOf = (b) => str(b.tripId || b.tripNumber).replace(/^(TRI|QUO)-/i, '').replace(/-\d{3}$/, '') || str(b._id).slice(-6);

async function contactsFor(b) {
  const ids = [...new Set((b.legs || []).flatMap((l) => (l.passengers || []).map((p) => str(p.contactId))).filter(Boolean))];
  if (!ids.length) return [];
  return Contact.find({ $or: [{ id: { $in: ids } }, { _id: { $in: ids.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } }] })
    .select('id fullName dateOfBirth nationality passportDetails idDetails')
    .lean()
    .catch(() => []);
}

/** Everything that goes on the manifest, leg by leg. */
function contentOf(b, v) {
  const live = (b.legs || []).filter((l) => l && !l.isCancelled);
  return v.legs.map((leg, li) => {
    const l = live[li] || {};
    const pets = l.pets && (l.pets.hasPets || Number(l.pets.petCount) > 0) ? l.pets : null;
    const weapons = l.weapons && l.weapons.onBoard ? l.weapons : null;
    return {
      leg: li + 1,
      from: leg.from,
      to: leg.to,
      date: leg.date,
      departs: leg.departs,
      pax: leg.pax,
      people: v.people.filter((p) => p.legs[li]).map((p) => ({ name: p.name, dob: p.dob, nationality: p.nationality, passport: p.passport, expiry: p.expiry, lead: p.lead })),
      pets: pets ? { count: Math.max(1, Number(pets.petCount) || 0), details: str(pets.details || pets.description || pets.species) } : null,
      weapons: weapons ? { details: str(weapons.details || weapons.description || 'Declared on board') } : null
    };
  });
}

function stateOf(b, contacts, now = Date.now()) {
  const v = LP.view(b, contacts);
  const legs = v.legs.map((_, li) => LP.legInfo(v, li, now));
  const content = contentOf(b, v);
  const hash = crypto.createHash('sha1').update(JSON.stringify(content)).digest('hex').slice(0, 16);
  const sends = Array.isArray(b.manifestSends) ? b.manifestSends : [];
  const last = sends[sends.length - 1] || null;
  const complete = legs.every((x) => x.sev === 'ok' || x.sev === 'flown');
  const state = !complete ? 'waiting' : !last ? 'ready' : last.hash === hash ? 'sent' : 'changed';
  const token = tokenOf(b);
  // The manifest carries the trip's version number (P3): MF-FE6460-004 for TRI-FE6460-004
  const version = Number(b.quoteVersion) || 1;
  return {
    state,
    number: `MF-${token}-${pad3(version)}`,
    hash,
    legs: legs.map((x, i) => ({ leg: i + 1, from: v.legs[i].from, to: v.legs[i].to, date: v.legs[i].date, issues: x.issues, sev: x.sev, hoursToGo: x.hoursToGo })),
    sends: sends.map((s) => ({ number: s.number, at: s.at, by: s.by, to: s.to })),
    last: last ? { number: last.number, at: last.at, by: last.by, to: last.to } : null,
    content
  };
}

/** Operator ops emails for the trip's legs (operations first, sales as fallback). */
async function operatorEmails(b) {
  const ids = [...new Set([...(b.legOperators || []).map((o) => str(o && o.operatorId)), str(b.operatorId)].filter(Boolean))];
  if (!ids.length) return [];
  const ops = await Operator.find({ $or: [{ id: { $in: ids } }, { _id: { $in: ids.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } }] })
    .select('opsEmail salesEmail legalName')
    .lean()
    .catch(() => []);
  return [...new Set(ops.map((o) => str(o.opsEmail) || str(o.salesEmail)).filter(Boolean))];
}

function htmlOf(number, tripRef, content, brand) {
  const td = 'style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:13px"';
  const th = 'style="padding:6px 8px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#4b5563;border-bottom:2px solid #111827"';
  const legs = content
    .map(
      (l) => `
    <h3 style="margin:22px 0 6px;font-size:15px">Leg ${l.leg} · ${esc(l.from)} → ${esc(l.to)} · ${esc(l.date)} ${esc(l.departs)} · ${l.people.length} passenger${l.people.length === 1 ? '' : 's'}</h3>
    <table style="border-collapse:collapse;width:100%">
      <tr><th ${th}>#</th><th ${th}>Name</th><th ${th}>Date of birth</th><th ${th}>Nationality</th><th ${th}>Passport / ID</th><th ${th}>Expiry</th></tr>
      ${l.people
        .map((p, i) => `<tr><td ${td}>${i + 1}</td><td ${td}>${esc(p.name)}${p.lead ? ' (lead)' : ''}</td><td ${td}>${esc(p.dob)}</td><td ${td}>${esc(p.nationality)}</td><td ${td}>${esc(p.passport)}</td><td ${td}>${esc(p.expiry)}</td></tr>`)
        .join('')}
    </table>
    <p style="font-size:13px;margin:6px 0 0">Pets: ${l.pets ? `${l.pets.count}${l.pets.details ? ` · ${esc(l.pets.details)}` : ''}` : 'none'} · Weapons: ${l.weapons ? esc(l.weapons.details) : 'none'}</p>`
    )
    .join('');
  return `<div style="font-family:Arial,sans-serif;color:#111827">
    <div style="font-size:12px;letter-spacing:.2em;font-weight:700">${esc(brand)}</div>
    <h2 style="margin:10px 0 2px">Passenger manifest ${esc(number)}</h2>
    <div style="color:#4b5563;font-size:13px">Trip ${esc(tripRef)} · for the operator only · confidential personal data</div>
    ${legs}
    <p style="font-size:12px;color:#6b7280;margin-top:22px">This manifest replaces any earlier version for this trip. Please use it for crew, handling and border formalities only.</p>
  </div>`;
}

module.exports = { stateOf, contactsFor, operatorEmails, htmlOf, tokenOf };
