const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const AgentRequest = require('../models/AgentRequest');

/**
 * Search by reference (build pack §4). The core (two letters + digits, e.g. FE1013) is what is matched:
 *  - upper-case and trim; drop a leading REQ/QUO/CA/TRI/INV/CN/BS/FB/PO and its dash; drop trailing -digit groups
 *  - exact core first, then cores that start with what was typed ("FE10" finds FE1013)
 * Results are grouped per core: the request, every quote and trip version, agreement, invoices, credit notes,
 * briefs. A full ID with a version ("QUO-FE1013-002") also returns `open`, the page of that exact version.
 */
const PREFIXES = ['REQ', 'QUO', 'CA', 'TRI', 'INV', 'CN', 'BS', 'FB', 'PO'];

function normalise(q) {
  const raw = String(q || '').trim().toUpperCase().replace(/\s*-\s*/g, '-');
  const prefix = (raw.match(new RegExp(`^(${PREFIXES.join('|')})-`)) || [])[1] || '';
  const version = (raw.match(/-(\d{3})(?:-\d+)?$/) || [])[1] || '';
  const core = raw.replace(new RegExp(`^(${PREFIXES.join('|')})-`), '').replace(/(-\d+)+$/, '');
  return { raw, prefix, version, core: /^[A-Z0-9]+$/.test(core) ? core : '' };
}

const coreOf = (s) => ((String(s || '').toUpperCase().match(/[A-Z]{2}\d{3,6}/) || [])[0] || '');
const pad3 = (n) => String(Number(n) || 1).padStart(3, '0');
const isBooked = (b) => Boolean(b.isBooked);

router.get('/', async (req, res) => {
  const { raw, prefix, version, core } = normalise(req.query.q);
  if (core.length < 2) return res.json({ success: true, data: { query: raw, core, groups: [] } });

  const starts = new RegExp(`(^|-)${core}`, 'i');
  const scopeBooking = { isDeleted: { $ne: true } };
  const scopeRequest = { isDeleted: { $ne: true } };
  // A Curator only finds their own records
  if (req.user && req.user.role === 'agent') {
    scopeBooking.agentEmail = req.user.email;
    scopeRequest.agentEmail = req.user.email;
  }

  const [bookings, requests] = await Promise.all([
    Booking.find({
      ...scopeBooking,
      $or: [{ tripId: starts }, { quoteId: starts }, { tripNumber: starts }, { quoteGroupId: starts }, { invoiceNumber: starts }]
    })
      .select('id _id tripId quoteId tripNumber quoteGroupId quoteVersion isBooked invoiceNumber invoices creditNotes client agentName legs.origin legs.destination legs.flightDate status quoteStatus createdAt')
      .limit(200)
      .lean(),
    AgentRequest.find({ ...scopeRequest, $or: [{ requestNumber: starts }, { tripId: starts }] })
      .select('id _id requestNumber tripId clientName companyName agentName originIcao destIcao flightDate status createdAt')
      .limit(50)
      .lean()
  ]);

  const groups = new Map();
  const groupFor = (c) => {
    if (!groups.has(c)) groups.set(c, { core: c, exact: c === core, items: [] });
    return groups.get(c);
  };
  const route = (b) => {
    const l = (b.legs || [])[0] || {};
    const code = (a) => (a && (a.icao || a.iata)) || '';
    return [code(l.origin), code(l.destination)].filter(Boolean).join(' → ');
  };

  requests.forEach((r) => {
    const c = coreOf(r.requestNumber || r.tripId);
    if (!c) return;
    groupFor(c).items.push({
      type: 'request',
      ref: `REQ-${c}`,
      label: [r.companyName || r.clientName, `${r.originIcao || ''} → ${r.destIcao || ''}`, r.agentName].filter(Boolean).join(' · '),
      href: `/requests/${encodeURIComponent(r.id || r.requestNumber || r._id)}`
    });
  });

  bookings.forEach((b) => {
    const c = coreOf(b.tripId || b.quoteId || b.tripNumber || b.quoteGroupId);
    if (!c) return;
    const g = groupFor(c);
    const v = pad3(b.quoteVersion);
    const who = [b.client && b.client.fullName, route(b), b.agentName].filter(Boolean).join(' · ');
    if (isBooked(b)) {
      g.items.push({ type: 'trip', version: v, ref: `TRI-${c}-${v}`, label: who, href: `/trips/${c}/itinerary` });
      g.items.push({ type: 'agreement', version: v, ref: `CA-${c}-${v}`, label: 'Charter agreement', href: `/trips/${c}/documents` });
    } else {
      g.items.push({ type: 'quote', version: v, ref: `QUO-${c}-${v}`, label: who, href: `/quotes/${encodeURIComponent(b.id || b._id)}` });
    }
    (Array.isArray(b.invoices) ? b.invoices : []).forEach((i) => {
      if (i && i.number) g.items.push({ type: 'invoice', ref: i.number, label: 'Invoice', href: `/trips/${c}/accounting` });
    });
    if (!Array.isArray(b.invoices) || !b.invoices.length) {
      if (isBooked(b) && b.invoiceNumber) g.items.push({ type: 'invoice', ref: b.invoiceNumber, label: 'Invoice', href: `/trips/${c}/accounting` });
    }
    (Array.isArray(b.creditNotes) ? b.creditNotes : []).forEach((n) => {
      const num = n && (n.number || n.creditNoteNumber);
      if (num) g.items.push({ type: 'credit_note', ref: num, label: 'Credit note', href: `/trips/${c}/accounting` });
    });
  });

  // One row per reference; newest version first inside a group; exact core first, then the rest A→Z
  const out = Array.from(groups.values()).map((g) => {
    const seen = new Set();
    g.items = g.items.filter((i) => (seen.has(i.ref) ? false : seen.add(i.ref))).sort((a, b) => {
      const order = ['request', 'quote', 'agreement', 'trip', 'invoice', 'credit_note'];
      return order.indexOf(a.type) - order.indexOf(b.type) || String(b.version || '').localeCompare(String(a.version || ''));
    });
    return g;
  });
  out.sort((a, b) => Number(b.exact) - Number(a.exact) || a.core.localeCompare(b.core));

  // A full ID with a version opens that exact record
  let open = null;
  if (prefix && version) {
    const full = raw;
    const hit = out.flatMap((g) => g.items).find((i) => i.ref.toUpperCase() === full || i.ref.toUpperCase().startsWith(`${full}-`));
    if (hit) open = hit.href;
  } else if (prefix === 'REQ') {
    const hit = out.flatMap((g) => g.items).find((i) => i.type === 'request' && i.ref === `REQ-${core}`);
    if (hit) open = hit.href;
  }

  // Curators open their own portal pages
  if (req.user && req.user.role === 'agent') {
    const toPortal = (i, c) => {
      if (i.type === 'request') return `/agent/requests/${encodeURIComponent(i.ref)}`;
      if (i.type === 'quote') return i.href.replace(/^\/quotes\//, '/agent/quotes/');
      return `/agent/trips/${c}`;
    };
    out.forEach((g) => g.items.forEach((i) => (i.href = toPortal(i, g.core))));
    if (open) {
      const hit = out.flatMap((g) => g.items.map((i) => ({ i, c: g.core }))).find(({ i }) => i.ref.toUpperCase() === raw || i.ref.toUpperCase().startsWith(`${raw}-`));
      open = hit ? hit.i.href : null;
    }
  }
  res.json({ success: true, data: { query: raw, core, open, groups: out.slice(0, 20) } });
});

module.exports = router;
