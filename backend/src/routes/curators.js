const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const User = require('../models/User');
const Booking = require('../models/Booking');
const AgentRequest = require('../models/AgentRequest');
const P = require('../services/curatorPortalService');
const { curatorEmailsFor, allCuratorEmails, seesDirect, clearScopeCache, loadPeople, isAway, ROLE_LABEL } = require('../services/scopeService');
const { createAuditEntry } = require('../services/auditService');
const { getSettings, saveSettings } = require('../services/settingsService');

/**
 * Desk · Curators (build pack §8): the list grouped by tier, and one "channel" per Curator with everything
 * of theirs — waiting on you, introductions, requests, quotes, trips, messages, documents, earnings.
 *
 *   GET  /                 list (scoped: account managers see their own Curators)
 *   GET  /staff            staff who can own a Curator (for owner / stand-in pickers)
 *   GET  /:id              one Curator's channel
 *   PUT  /:id              tier, city, owner, stand-in (owner and stand-in: Super admin only, logged)
 *   PUT  /staff/:id/absences  a staff member's away periods (Super admin, or the person themself)
 *   GET  /duty-rota · PUT  who sees direct clients (Super admin saves; empty = every account manager)
 *   GET  /direct           Direct clients: requests and trips with no Curator (duty rota decides who sees them)
 *   POST /invite           invite a Curator: practice account until the Curator agreement is signed
 */

const HEAVY = '-signedDocuments -wetSignature.file -signOtp -contractSignature.signatureImage -documentSnapshot';
const DESK = new Set(['super_admin', 'admin', 'finance', 'operations', 'system']);
// Two tiers (client decision, Dec 2026): Patron and Curator. The old Founding is a Patron, the old Associate a Curator.
const TIERS = ['Patron', 'Curator'];

const tierName = (t) => (['founding', 'patron'].includes(String(t || '').toLowerCase()) ? 'Patron' : 'Curator');
const idOf = (u) => String(u && (u._id || u.id));
const pad3 = (n) => String(Number(n) || 1).padStart(3, '0');
const dayText = (d) => {
  if (!d) return '';
  const x = new Date(`${String(d).slice(0, 10)}T12:00:00Z`);
  return isNaN(x.getTime()) ? String(d) : x.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
};

async function mayManage(req, curator) {
  const emails = await curatorEmailsFor(req.user);
  return emails === null || emails.includes(String(curator.email || '').toLowerCase());
}

/** Everything of one Curator, grouped into trips, plus derived tasks. */
async function curatorData(curator, preloaded = null) {
  const email = curator.email;
  const [requests, bookings] = preloaded ? [preloaded.requests, preloaded.bookings] : await Promise.all([
    AgentRequest.find({ agentEmail: P.emailFilter(email), isDeleted: { $ne: true } }).sort({ createdAt: -1 }).lean(),
    Booking.find({ agentEmail: P.emailFilter(email), isDeleted: { $ne: true }, isDraft: { $ne: true } }).select(HEAVY).sort({ createdAt: -1 }).lean()
  ]);
  const groups = P.groupTrips(bookings);
  const quotedTokens = new Set(groups.map((g) => g.token));

  const reqRows = requests.map((r) => {
    const token = P.tripToken(r);
    const quoted = quotedTokens.has(token) || r.status === 'completed';
    return {
      id: String(r.id || r.requestNumber || r._id),
      ref: `REQ-${token}`,
      route: `${r.originIcao || ''} → ${r.destIcao || ''}`,
      date: dayText(r.flightDate),
      pax: Number(r.paxCount) || 0,
      source: r.source || r.channel || 'manual',
      status: r.status === 'declined' ? 'Declined' : quoted ? 'Quoted' : 'New',
      createdAt: r.createdAt,
      href: `/requests/${encodeURIComponent(r.id || r.requestNumber || r._id)}`
    };
  });

  const quoteRows = groups
    .filter((g) => !g.booked)
    .map((g) => {
      const q = g.latest;
      const state = q.wetSignature && q.wetSignature.uploadedAt && !q.wetSignature.confirmedAt
        ? 'Signed copy to confirm'
        : q.agreementSentAt
          ? 'Agreement sent'
          : q.clientConfirmedAt
            ? 'Confirmed · recheck'
            : q.isCancelled || ['declined', 'expired'].includes(q.quoteStatus)
              ? 'Closed'
              : 'Sent';
      return {
        id: q.id || String(q._id),
        ref: `QUO-${g.token}-${P.versionOf(q)}`,
        route: P.icaoRoute(q),
        client: P.clientName(q),
        state,
        total: Number(q.pricing && q.pricing.totalFlightPrice) || 0,
        currency: (q.pricing && q.pricing.currency) || 'EUR',
        // Options quote not chosen yet: "3 options" and the lowest client total (prototype quotes tab)
        kind: q.quoteKind === 'options' && Array.isArray(q.options) && q.options.length > 1 && !q.chosenOption ? `${q.options.length} options` : 'Single',
        from:
          q.quoteKind === 'options' && Array.isArray(q.options) && q.options.length > 1 && !q.chosenOption
            ? (() => {
                const totals = q.options.map((o) => Number(o && o.clientTotal)).filter((n) => isFinite(n) && n > 0);
                return totals.length ? Math.min(...totals) : Number(q.pricing && q.pricing.totalFlightPrice) || 0;
              })()
            : Number(q.pricing && q.pricing.totalFlightPrice) || 0,
        createdAt: q.createdAt,
        href: `/quotes/${P.quoteSlug(q)}`
      };
    });

  const tripRows = groups
    .filter((g) => g.booked)
    .map((g) => {
      const b = g.booked;
      const total = Number(b.pricing && b.pricing.totalFlightPrice) || 0;
      const paid = (Array.isArray(b.payments) ? b.payments : []).filter((p) => p && p.status === 'received').reduce((n, p) => n + (Number(p.amount) || 0), 0);
      const dep = P.firstDeparture(b);
      const flown = Boolean(b.isCompleted) || ['completed', 'flown'].includes(String(b.status));
      return {
        token: g.token,
        ref: `TRI-${g.token}-${P.versionOf(b)}`,
        route: P.icaoRoute(b),
        client: P.clientName(b),
        firstFlight: dep ? dep.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : '',
        status: b.isCancelled ? 'Cancelled' : flown ? 'Flown' : b.paymentStatus === 'fully_paid' ? 'Paid' : paid > 0 ? 'Part paid' : 'Booked · awaiting payment',
        total,
        commission: P.commissionOf(b).amount,
        currency: (b.pricing && b.pricing.currency) || 'EUR',
        flown,
        departure: dep ? dep.toISOString() : null,
        href: `/trips/${g.token}/itinerary`
      };
    });

  // Unanswered Curator messages (request threads and trip threads)
  const unreadMsgs = [];
  requests.forEach((r) =>
    (r.messages || []).forEach((m) => {
      if (!DESK.has(m.senderRole) && !m.readByDeskAt) unreadMsgs.push({ ref: `REQ-${P.tripToken(r)}`, text: m.message, at: m.timestamp });
    })
  );
  bookings.forEach((b) =>
    (b.curatorMessages || []).forEach((m) => {
      if (!DESK.has(m.senderRole) && !m.readByDeskAt) unreadMsgs.push({ ref: `TRI-${P.tripToken(b)}`, text: m.message || m.text, at: m.timestamp || m.at });
    })
  );
  unreadMsgs.sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));

  // Waiting on you (build pack §10): derived from data, most urgent first
  const now = Date.now();
  const waiting = [];
  reqRows
    .filter((r) => r.status === 'New')
    .forEach((r) => {
      const overdue = now - new Date(r.createdAt || now).getTime() > 30 * 60 * 1000;
      waiting.push({ kind: 'New request', tone: overdue ? 'bad' : 'info', detail: `${r.ref} · ${r.route} · ${r.date}${r.pax ? ` · ${r.pax} pax` : ''}`, href: r.href, action: 'Start quote', at: r.createdAt });
    });
  groups
    .filter((g) => !g.booked)
    .forEach((g) => {
      const q = g.latest;
      if (q.clientConfirmedAt && !q.agreementSentAt)
        waiting.push({ kind: 'Recheck availability', tone: 'bad', detail: `QUO-${g.token}-${P.versionOf(q)} confirmed by the Curator`, href: `/quotes/${P.quoteSlug(q)}`, action: 'Recheck', at: q.clientConfirmedAt });
      if (q.wetSignature && q.wetSignature.uploadedAt && !q.wetSignature.confirmedAt)
        waiting.push({ kind: 'Signed copy to confirm', tone: 'warn', detail: `CA-${g.token}-${P.versionOf(q)} uploaded`, href: `/quotes/${P.quoteSlug(q)}`, action: 'Review', at: q.wetSignature.uploadedAt });
      const r = P.requestForGroup(g, requests);
      const latestAt = new Date(q.createdAt || 0).getTime();
      const change = [...((r && r.changeRequests) || []), ...(q.changeRequests || [])].filter((c) => c && c.at && new Date(c.at).getTime() > latestAt).pop();
      if (change) waiting.push({ kind: 'Change requested', tone: 'warn', detail: String(change.text || '').slice(0, 120), href: `/quotes/${P.quoteSlug(q)}`, action: 'Revise', at: change.at });
    });
  tripRows
    .filter((t) => !t.flown && t.status === 'Booked · awaiting payment' && t.departure && new Date(t.departure).getTime() - now < 3 * 24 * 3600 * 1000)
    .forEach((t) => waiting.push({ kind: 'Payment due', tone: 'bad', detail: `${t.ref} · departs ${t.firstFlight}`, href: `/trips/${t.token}/accounting`, action: 'Open', at: t.departure }));
  if (unreadMsgs.length) {
    const last = unreadMsgs[unreadMsgs.length - 1];
    waiting.push({ kind: 'Unanswered message', tone: 'info', detail: `“${String(last.text || '').slice(0, 80)}”`, href: `messages`, action: 'Reply', at: last.at });
  }
  const order = { bad: 0, warn: 1, info: 2 };
  waiting.sort((a, b) => order[a.tone] - order[b.tone] || new Date(a.at || 0) - new Date(b.at || 0));

  // Documents produced for this Curator's trips
  const documents = [];
  const whoOf = (v) => ({ curator: v.agentName || '', agentEmail: String(v.agentEmail || '').toLowerCase(), client: (v.client && (v.client.companyName || v.client.fullName)) || '' });
  groups.forEach((g) => {
    g.versions.forEach((v) => {
      const ver = P.versionOf(v);
      if (!P.isBooked(v)) documents.push({ ...whoOf(v), ref: `QUO-${g.token}-${ver}`, type: 'Quote', date: v.createdAt, href: `/quotes/${P.quoteSlug(v)}` });
      else {
        documents.push({ ...whoOf(v), ref: `CA-${g.token}-${ver}`, type: 'Charter agreement', date: v.createdAt, href: `/trips/${g.token}/documents` });
        (Array.isArray(v.invoices) ? v.invoices : []).forEach((i) => i && i.number && documents.push({ ...whoOf(v), ref: i.number, type: 'Invoice', date: i.issuedAt || v.createdAt, href: `/trips/${g.token}/accounting` }));
        (Array.isArray(v.creditNotes) ? v.creditNotes : []).forEach((n) => n && (n.number || n.creditNoteNumber) && documents.push({ ...whoOf(v), ref: n.number || n.creditNoteNumber, type: 'Credit note', date: n.issuedAt || v.createdAt, href: `/trips/${g.token}/accounting` }));
        if (v.lastBriefIssuedAt) documents.push({ ...whoOf(v), ref: `FB-${g.token}-${ver}`, type: 'Flight brief', date: v.lastBriefIssuedAt, href: `/trips/${g.token}/itinerary` });
      }
    });
  });
  const seen = new Set();
  const docs = documents.filter((d) => (seen.has(d.ref) ? false : seen.add(d.ref))).sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  // Earnings: Curator mark-up amounts of booked trips
  const year = new Date().getUTCFullYear();
  const earnedThisYear = tripRows.filter((t) => t.flown && t.departure && new Date(t.departure).getUTCFullYear() === year).reduce((s, t) => s + t.commission, 0);
  const dueAfterFlights = tripRows.filter((t) => !t.flown && t.status !== 'Cancelled').reduce((s, t) => s + t.commission, 0);

  return {
    requests: reqRows,
    quotes: quoteRows,
    trips: tripRows,
    waiting,
    unread: unreadMsgs.length,
    documents: docs,
    earnings: { earnedThisYear: P.round2(earnedThisYear), dueAfterFlights: P.round2(dueAfterFlights), currency: 'EUR' }
  };
}

function headerOf(c, staffById) {
  const owner = c.ownerStaffId ? staffById.get(String(c.ownerStaffId)) : null;
  const standin = c.standinStaffId ? staffById.get(String(c.standinStaffId)) : null;
  return {
    id: idOf(c),
    name: c.name,
    email: c.email,
    // The one tier shown: Patron (the setting, or an old Founding/Patron account) or Curator
    tier: require('../services/patronService').tierLabel(c),
    city: c.curatorCity || c.location || '',
    since: c.agreementSignedAt || c.createdAt || null,
    signed: Boolean(c.agreementSignedAt),
    active: c.isActive !== false,
    tokens: Number(c.tokens) || 0,
    // OrbAero: Patron is a setting (older Founding Curators count until it is set)
    isPatron: require('../services/patronService').isPatron(c, c.curatorTier),
    patronFeePct: require('../services/patronService').feePctOf(c),
    payoutPreference: c.payoutPreference || 'bank_transfer',
    owner: owner ? { id: idOf(owner), name: owner.name, away: isAway(owner) } : null,
    standin: standin ? { id: idOf(standin), name: standin.name } : null
  };
}

router.get('/', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  const emails = await curatorEmailsFor(req.user);
  const { staff } = await loadPeople();
  const staffById = new Map(staff.map((s) => [idOf(s), s]));
  const curators = await User.find({ role: 'agent', ...(emails ? { email: { $in: emails } } : {}) })
    .select('name email curatorTier curatorCity location ownerStaffId standinStaffId agreementSignedAt createdAt isActive tokens isPatron patronFeePct payoutPreference introRules')
    .sort({ name: 1 })
    .lean();
  const rows = await Promise.all(
    curators.map(async (c) => {
      const d = await curatorData(c);
      return {
        ...headerOf(c, staffById),
        waiting: d.waiting.length,
        newRequests: d.requests.filter((r) => r.status === 'New').length,
        openQuotes: d.quotes.filter((q) => q.state !== 'Closed').length,
        trips: d.trips.filter((t) => t.status !== 'Cancelled').length,
        unread: d.unread
      };
    })
  );
  res.json({ success: true, data: rows });
});

router.get('/staff', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  const { staff } = await loadPeople();
  res.json({
    success: true,
    data: staff.map((s) => ({ id: idOf(s), name: s.name, email: s.email, role: s.role, roleLabel: ROLE_LABEL[s.role] || s.role, away: isAway(s), absences: Array.isArray(s.absences) ? s.absences : [] }))
  });
});

router.put('/staff/:id/absences', async (req, res) => {
  const self = String(req.user._id || req.user.id) === String(req.params.id);
  if (req.user.role !== 'super_admin' && !self) return res.status(403).json({ success: false, message: 'Not allowed' });
  const person = await User.findOne({ _id: req.params.id, role: { $ne: 'agent' } });
  if (!person) return res.status(404).json({ success: false, message: 'Staff member not found' });
  const list = (Array.isArray(req.body && req.body.absences) ? req.body.absences : [])
    .map((a) => ({ from: new Date(a.from), to: new Date(a.to), note: String(a.note || '').slice(0, 200) }))
    .filter((a) => !isNaN(a.from.getTime()) && !isNaN(a.to.getTime()) && a.to >= a.from)
    .slice(0, 50);
  person.absences = list;
  await person.save();
  clearScopeCache();
  createAuditEntry({ user: req.user, action: 'STAFF_ABSENCES_UPDATED', entityType: 'User', entityId: String(person._id), details: `${person.name}: ${list.length} away period(s)`, req }).catch(() => {});
  res.json({ success: true, data: { absences: list } });
});

router.get('/duty-rota', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  const s = await getSettings();
  res.json({ success: true, data: { staffIds: Array.isArray(s.directDutyRota) ? s.directDutyRota.map(String) : [] } });
});

router.put('/duty-rota', async (req, res) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ success: false, message: 'Only a Super admin sets the duty rota.' });
  const ids = (Array.isArray(req.body && req.body.staffIds) ? req.body.staffIds : []).map(String).filter((x) => /^[a-f0-9]{24}$/i.test(x));
  await saveSettings({ directDutyRota: ids }, req.user.email);
  createAuditEntry({ user: req.user, action: 'DUTY_ROTA_UPDATED', entityType: 'Settings', entityId: 'directDutyRota', details: ids.length ? `${ids.length} on the direct-client rota` : 'Rota cleared: every account manager sees direct clients', req }).catch(() => {});
  res.json({ success: true, data: { staffIds: ids } });
});

router.get('/direct', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  if (!(await seesDirect(req.user))) return res.json({ success: true, data: { onRota: false, requests: [], quotes: [], trips: [] } });
  const every = await allCuratorEmails();
  const notCurator = { agentEmail: { $nin: every.map((e) => new RegExp(`^${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) } };
  const [requests, bookings] = await Promise.all([
    AgentRequest.find({ ...notCurator, isDeleted: { $ne: true } }).sort({ createdAt: -1 }).limit(300).lean(),
    Booking.find({ ...notCurator, isDeleted: { $ne: true }, isDraft: { $ne: true } }).select(HEAVY).sort({ createdAt: -1 }).limit(600).lean()
  ]);
  const d = await curatorData({ email: '' }, { requests, bookings });
  const byRequest = new Map(requests.map((r) => [String(r.id || r.requestNumber || r._id), r]));
  const { staff } = await loadPeople();
  d.requests.forEach((row) => {
    const r = byRequest.get(String(row.id));
    if (!r) return;
    const owner = r.directOwnerStaffId ? staff.find((s) => idOf(s) === String(r.directOwnerStaffId)) : null;
    Object.assign(row, {
      client: r.clientName || r.companyName || '',
      email: r.clientEmail || '',
      source: r.source || 'manual',
      // Only a deposit actually received counts (a website deposit waits for the card payment)
      deposit: Number(r.depositAmount || (r.deposit && r.deposit.status !== 'awaiting_payment' && r.deposit.amount) || 0) || 0,
      depositCurrency: (r.deposit && r.deposit.currency) || 'EUR',
      owner: owner ? owner.name : '',
      href: `/direct/${encodeURIComponent(String(r.requestNumber || r.id || r._id))}`
    });
  });
  res.json({ success: true, data: { onRota: true, requests: d.requests, quotes: d.quotes, trips: d.trips, waiting: d.waiting } });
});

// Every document the user can see (prototype Documents · All): quotes, agreements, invoices, credit notes, briefs
router.get('/documents', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  const { scopeFilter } = require('../services/scopeService');
  const scope = await scopeFilter(req.user);
  const base = { isDeleted: { $ne: true }, isDraft: { $ne: true } };
  const bookings = await Booking.find(scope ? { $and: [base, scope] } : base)
    .select(HEAVY)
    .sort({ createdAt: -1 })
    .limit(1500)
    .lean();
  const d = await curatorData({ email: '' }, { requests: [], bookings });
  res.json({ success: true, data: d.documents.slice(0, 1000) });
});

/**
 * POST /api/curators/direct/requests · the desk starts a direct request (D-1 b): a client who phoned, emailed,
 * wrote on WhatsApp, a personal contact or a referral. No Curator, no tokens, no deposit. It lists on Direct
 * clients with its source and goes to the builder like any request.
 */
const DIRECT_SOURCES = ['Phone', 'Email', 'WhatsApp', 'Personal contact', 'Referral'];
router.post('/direct/requests', async (req, res) => {
  if (!DESK.has(req.user.role) || req.user.role === 'finance') return res.status(403).json({ success: false, message: 'Only the desk can start a direct request.' });
  const b = req.body || {};
  const clean = (v, max = 200) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  const source = DIRECT_SOURCES.includes(b.source) ? b.source : '';
  if (!source) return res.status(400).json({ success: false, message: 'Say where the request came from (phone, email, WhatsApp, personal contact or referral).' });
  const clientName = clean(b.clientName, 160);
  if (!clientName) return res.status(400).json({ success: false, message: "Add the client's name." });
  const email = clean(b.clientEmail, 160).toLowerCase();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ success: false, message: 'The email address does not look right.' });
  const today = new Date().toISOString().slice(0, 10);
  const legs = (Array.isArray(b.legs) ? b.legs : [])
    .map((l) => ({
      originIcao: clean(l.from || l.originIcao, 4).toUpperCase(),
      destIcao: clean(l.to || l.destIcao, 4).toUpperCase(),
      flightDate: clean(l.date || l.flightDate, 10),
      departureTime: clean(l.time || l.departureTime, 5),
      paxCount: Math.max(0, Math.min(99, Math.floor(Number(l.pax || l.paxCount) || 0)))
    }))
    .filter((l) => l.originIcao || l.destIcao);
  if (!legs.length) return res.status(400).json({ success: false, message: 'Add at least one leg (from and to).' });
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i];
    if (!/^[A-Z0-9]{3,4}$/.test(l.originIcao) || !/^[A-Z0-9]{3,4}$/.test(l.destIcao)) return res.status(400).json({ success: false, message: `Leg ${i + 1}: use the airport codes (ICAO).` });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.flightDate)) return res.status(400).json({ success: false, message: `Leg ${i + 1}: add the date.` });
    if (l.flightDate < today) return res.status(400).json({ success: false, message: `Leg ${i + 1} is dated in the past.` });
    if (!(l.paxCount > 0)) return res.status(400).json({ success: false, message: `Leg ${i + 1}: add the number of passengers.` });
  }
  const { getNextFeSequence } = require('../services/bookingIdentifiers');
  const token = await getNextFeSequence();
  const requestNumber = `REQ-${token}`;
  const route = [legs[0].originIcao, ...legs.map((l) => l.destIcao)].join(' → ');
  const round = legs.length === 2 && legs[1].originIcao === legs[0].destIcao && legs[1].destIcao === legs[0].originIcao;
  try {
    const r = await AgentRequest.create({
      id: requestNumber,
      requestNumber,
      tripId: `TRI-${token}`,
      quoteGroupId: `QUO-${token}`,
      type: 'quote',
      title: `Direct request: ${route} (${clean(b.companyName, 160) || clientName})`,
      agentName: '',
      agentEmail: '',
      status: 'pending',
      source,
      createdByDesk: req.user.name || req.user.email,
      createdByEmail: String(req.user.email || '').toLowerCase(),
      directOwnerStaffId: String(req.user._id || ''),
      clientName,
      clientEmail: email,
      clientPhone: clean(b.clientPhone, 60),
      companyName: clean(b.companyName, 160),
      route,
      tripType: legs.length === 1 ? 'one_way' : round ? 'round_trip' : 'multi_leg',
      originIcao: legs[0].originIcao,
      destIcao: legs[0].destIcao,
      flightDate: legs[0].flightDate,
      departureTime: legs[0].departureTime,
      returnFlightDate: round ? legs[1].flightDate : '',
      multiLegs: legs,
      additionalLegs: legs.slice(1),
      paxCount: Math.max(...legs.map((l) => l.paxCount)),
      categoryLabel: clean(b.category, 60),
      deskNote: clean(b.notes, 2000),
      agentMarginPct: 0,
      optionsWanted: Math.max(1, Math.min(4, Number(b.optionsWanted) || 1)),
      deposit: null,
      tokensUsed: 0
    });
    await createAuditEntry({ user: req.user, action: 'DIRECT_REQUEST_CREATED', entityType: 'agent_request', entityId: requestNumber, details: `${source} · ${clientName} · ${route}`, req }).catch(() => {});
    res.status(201).json({ success: true, data: { id: r.id, requestNumber, href: `/direct/${encodeURIComponent(requestNumber)}` } });
  } catch (err) {
    res.status(500).json({ success: false, message: 'The request could not be saved. Try again.' });
  }
});

// One direct request (prototype directPage): client, deposit, owner, account. Deposit and owner are set by the desk.
const findDirect = async (id) => {
  const key = String(id || '');
  const bare = key.replace(/^REQ-/i, '');
  return AgentRequest.findOne({
    isDeleted: { $ne: true },
    $or: [{ id: key }, { requestNumber: key }, { requestNumber: `REQ-${bare}` }, { id: bare }, ...(/^[a-f0-9]{24}$/i.test(key) ? [{ _id: key }] : [])]
  });
};
const directView = async (r) => {
  const { staff } = await loadPeople();
  const owner = r.directOwnerStaffId ? staff.find((s) => idOf(s) === String(r.directOwnerStaffId)) : null;
  const dep = r.deposit && typeof r.deposit === 'object' ? r.deposit : {};
  return {
    id: r.id || r.requestNumber || String(r._id),
    ref: r.requestNumber || r.id,
    client: r.clientName || r.companyName || '',
    company: r.companyName || '',
    email: r.clientEmail || '',
    phone: r.clientPhone || '',
    route: r.route || `${r.originIcao || ''} → ${r.destIcao || ''}`,
    flightDate: r.flightDate || '',
    returnDate: r.returnFlightDate || '',
    tripType: r.tripType || '',
    pax: r.paxCount || 0,
    category: r.categoryLabel || r.aircraftPreference || 'Any',
    note: r.deskNote || r.notes || r.specialRequests || '',
    source: r.channel === 'website' || r.source === 'direct' || r.source === 'Website' ? 'Website' : r.source === 'avinode' ? 'Avinode' : DIRECT_SOURCES.includes(r.source) ? r.source : 'Desk',
    status: r.status,
    createdAt: r.createdAt,
    deposit: {
      amount: Number(r.depositAmount || (dep.status !== 'awaiting_payment' && dep.amount) || 0) || 0,
      status: dep.status || (Number(r.depositAmount || dep.amount) > 0 ? 'paid' : ''),
      currency: dep.currency || r.depositCurrency || 'EUR',
      method: dep.method || '',
      paidAt: dep.paidAt || null
    },
    owner: owner ? { id: idOf(owner), name: owner.name } : null,
    accountId: r.accountId || '',
    accountNumber: r.accountNumber || '',
    kyc: r.kycNote || '',
    tripId: r.tripId || r.createdTripId || '',
    quoteGroupId: r.quoteGroupId || '',
    messages: (r.messages || []).map((m) => ({
      id: m.id || String(m._id || ''),
      text: m.message || m.content || m.text || '',
      who: m.senderName || '',
      fromDesk:
        !(m.senderEmail && r.clientEmail && String(m.senderEmail).toLowerCase() === String(r.clientEmail).toLowerCase()) &&
        ['super_admin', 'admin', 'finance', 'operations'].includes(m.senderRole),
      at: m.timestamp || m.createdAt || null
    }))
  };
};

// What the direct client sees (prototype "Open client view"): the quote link for an options quote, else the signing page
async function clientViewPath(r) {
  const ids = [r.id, r.requestNumber, r._id && String(r._id)].filter(Boolean).map(String);
  const b = await Booking.findOne({ sourceAgentRequestId: { $in: ids }, signToken: { $exists: true, $ne: '' }, isDeleted: { $ne: true } })
    .sort({ quoteVersion: -1, createdAt: -1 })
    .select('tripId tripNumber quoteId quoteVersion options signToken')
    .lean();
  if (!b) return null;
  if (Array.isArray(b.options) && b.options.length > 1) return `/q/${encodeURIComponent(b.signToken)}`;
  const { agreementNumber } = require('../services/agreementLinks');
  return `/sign/${encodeURIComponent(agreementNumber(b))}?k=${b.signToken}`;
}

router.get('/direct/:id', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  if (!(await seesDirect(req.user))) return res.status(403).json({ success: false, code: 'NOT_ON_ROTA', message: 'You are not on the duty rota for direct clients.' });
  const r = await findDirect(req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Request not found' });
  const every = await allCuratorEmails();
  if (r.agentEmail && every.includes(String(r.agentEmail).toLowerCase())) return res.status(409).json({ success: false, code: 'HAS_CURATOR', message: 'This request belongs to a Curator.' });
  const view = await directView(r.toObject());
  view.clientViewPath = await clientViewPath(r).catch(() => null);
  res.json({ success: true, data: view });
});

router.put('/direct/:id', async (req, res) => {
  if (!['super_admin', 'admin', 'finance', 'operations'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not allowed' });
  if (!(await seesDirect(req.user))) return res.status(403).json({ success: false, message: 'You are not on the duty rota for direct clients.' });
  const r = await findDirect(req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Request not found' });
  const body = req.body || {};
  const changes = [];
  if (body.deposit) {
    const amount = Math.max(0, Math.round(Number(body.deposit.amount) * 100) / 100);
    if (!isFinite(amount)) return res.status(400).json({ success: false, message: 'Enter the deposit amount.' });
    const currency = ['USD', 'EUR', 'GBP', 'CHF'].includes(String(body.deposit.currency || '').toUpperCase()) ? String(body.deposit.currency).toUpperCase() : 'EUR';
    const method = String(body.deposit.method || 'card').slice(0, 40);
    const paidAt = body.deposit.paidAt && !isNaN(new Date(body.deposit.paidAt)) ? new Date(body.deposit.paidAt) : new Date();
    r.set('deposit', { amount, currency, method, paidAt, recordedBy: req.user.name || req.user.email });
    r.set('depositAmount', amount);
    changes.push(amount ? `Deposit ${currency} ${amount} by ${method}` : 'Deposit cleared');
  }
  if (body.ownerStaffId !== undefined) {
    const { staff } = await loadPeople();
    const owner = body.ownerStaffId ? staff.find((s) => idOf(s) === String(body.ownerStaffId)) : null;
    if (body.ownerStaffId && !owner) return res.status(400).json({ success: false, message: 'Choose a desk user.' });
    r.set('directOwnerStaffId', owner ? idOf(owner) : null);
    changes.push(`Owner: ${owner ? owner.name : 'none'}`);
  }
  if (!changes.length) return res.json({ success: true, data: await directView(r.toObject()) });
  r.markModified('deposit');
  await r.save();
  createAuditEntry({ user: req.user, action: 'DIRECT_REQUEST_UPDATED', entityType: 'AgentRequest', entityId: String(r.requestNumber || r.id), details: changes.join(' · '), req }).catch(() => {});
  res.json({ success: true, data: await directView(r.toObject()) });
});

// Reply to a direct client: kept on the request thread and emailed to the client (prototype "Reply by email")
router.post('/direct/:id/message', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  if (!(await seesDirect(req.user))) return res.status(403).json({ success: false, message: 'You are not on the duty rota for direct clients.' });
  const text = String((req.body && req.body.message) || '').trim().slice(0, 4000);
  if (!text) return res.status(400).json({ success: false, message: 'Write a message first.' });
  const r = await findDirect(req.params.id);
  if (!r) return res.status(404).json({ success: false, message: 'Request not found' });
  r.messages.push({ id: crypto.randomUUID(), sender: req.user.name || 'Desk', senderRole: req.user.role, senderEmail: req.user.email, message: text, timestamp: new Date() });
  await r.save();
  let emailed = false;
  if (r.clientEmail) {
    try {
      const { sendEmail } = require('../services/emailService');
      const ref = r.requestNumber || r.id;
      const esc = (v) => String(v).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
      const sent = await sendEmail({
        to: r.clientEmail,
        subject: `Your request ${ref}`,
        text: `${text}\n\n${req.user.name || 'The OrbAero desk'}\nReference ${ref}`,
        html: `<p>${esc(text).replace(/\n/g, '<br>')}</p><p>${esc(req.user.name || 'The OrbAero desk')}<br><span style="color:#7a838d">Reference ${esc(ref)}</span></p>`
      });
      emailed = Boolean(sent && sent.success);
    } catch {
      emailed = false;
    }
  }
  res.json({ success: true, data: { ...(await directView(r.toObject())), emailed } });
});

router.get('/:id', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  const c = await User.findOne({ role: 'agent', ...(/^[a-f0-9]{24}$/i.test(req.params.id) ? { _id: req.params.id } : { email: String(req.params.id).toLowerCase() }) }).lean();
  if (!c) return res.status(404).json({ success: false, message: 'Curator not found' });
  if (!(await mayManage(req, c))) {
    const { staff } = await loadPeople();
    const owner = staff.find((s) => idOf(s) === String(c.ownerStaffId));
    return res.status(403).json({ success: false, code: 'NOT_YOURS', message: `This Curator is assigned to ${owner ? owner.name : 'another account manager'}. Ask a Super admin to reassign.` });
  }
  const { staff } = await loadPeople();
  const staffById = new Map(staff.map((s) => [idOf(s), s]));
  const d = await curatorData(c);
  // Founding: card code and introductions (prototype introTab); new ones also wait on the desk
  let introductions = null;
  if (require('../services/patronService').isPatron(c, c.curatorTier)) {
    const I = require('../services/introService');
    const Introduction = require('../models/Introduction');
    const list = await Introduction.find({ curatorId: c._id }).sort({ createdAt: -1 }).limit(200).lean();
    introductions = { code: c.introCode || '', scans: await I.viewAll(list), rules: require('../services/introRules').introRulesText(require('../services/introRules').introRulesOf(c)) };
    introductions.scans
      .filter((x) => x.status === 'new')
      .forEach((x) =>
        d.waiting.unshift({ kind: x.source === 'scan' ? 'Card scan · call the client' : 'Introduction · call the client', tone: 'warn', detail: `${x.client}${x.phone ? ` · ${x.phone}` : ''}${x.need ? ` · “${x.need.slice(0, 60)}”` : ''}`, href: 'introductions', action: 'Open', at: x.at })
      );
  }
  res.json({ success: true, data: { curator: headerOf(c, staffById), ...d, introductions } });
});

// The desk marks an introduction contacted, turned into a request, or closed
router.put('/introductions/:id', async (req, res) => {
  if (!['super_admin', 'admin', 'operations'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not allowed' });
  const Introduction = require('../models/Introduction');
  const intro = /^[a-f0-9]{24}$/i.test(req.params.id) ? await Introduction.findById(req.params.id) : null;
  if (!intro) return res.status(404).json({ success: false, message: 'Introduction not found' });
  const c = await User.findById(intro.curatorId).lean();
  if (c && !(await mayManage(req, c))) return res.status(403).json({ success: false, message: 'This Curator is not assigned to you.' });
  const status = ['new', 'contacted', 'request', 'closed'].includes(req.body && req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ success: false, message: 'Choose a status.' });
  intro.status = status;
  if (req.body.requestRef !== undefined) intro.requestRef = String(req.body.requestRef || '').slice(0, 40);
  intro.handledBy = req.user.name || req.user.email;
  intro.handledAt = new Date();
  await intro.save();
  createAuditEntry({ user: req.user, action: 'INTRODUCTION_UPDATED', entityType: 'Introduction', entityId: String(intro._id), details: `${intro.clientName}: ${status}`, req }).catch(() => {});
  res.json({ success: true, data: { id: String(intro._id), status } });
});

router.put('/:id', async (req, res) => {
  const role = req.user.role;
  if (!['super_admin', 'admin'].includes(role)) return res.status(403).json({ success: false, message: 'Not allowed' });
  const c = await User.findOne({ _id: req.params.id, role: 'agent' });
  if (!c) return res.status(404).json({ success: false, message: 'Curator not found' });
  if (!(await mayManage(req, c))) return res.status(403).json({ success: false, message: 'This Curator is not assigned to you.' });
  const body = req.body || {};
  const changes = [];
  const set = (field, value, label) => {
    const before = c[field] ? String(c[field]) : '';
    const after = value ? String(value) : '';
    if (before !== after) {
      changes.push(`${label}: ${before || '—'} → ${after || '—'}`);
      c[field] = value || (field.endsWith('StaffId') ? null : '');
    }
  };
  if (body.tier !== undefined) {
    // The tier is the Patron setting: Patron has the card and introductions, Curator does not
    const t = tierName(body.tier);
    set('curatorTier', t, 'Tier');
    const v = t === 'Patron';
    if (c.isPatron !== v && body.isPatron === undefined) {
      changes.push(`Patron: ${c.isPatron === true ? 'yes' : c.isPatron === false ? 'no' : 'not set'} → ${v ? 'yes' : 'no'}`);
      c.isPatron = v;
    }
  }
  // Introduction rules agreed with this Patron (window, rescan, where requests go)
  if (body.introRules !== undefined && body.introRules !== null) {
    const R = require('../services/introRules');
    const before = R.introRulesOf(c);
    const after = R.parseIntroRules(body.introRules);
    if (after && (before.window !== after.window || before.rescan !== after.rescan || before.goesTo !== after.goesTo)) {
      const t0 = R.introRulesText(before);
      const t1 = R.introRulesText(after);
      changes.push(`Introduction rules: ${t0.windowText}, ${t0.rescanText}, ${t0.goesToText} → ${t1.windowText}, ${t1.rescanText}, ${t1.goesToText}`);
      c.introRules = after;
      c.markModified('introRules');
    }
  }
  if (body.city !== undefined) set('curatorCity', String(body.city).slice(0, 80), 'City');
  // Owner and stand-in: only the Super admin reassigns (open work moves with the Curator; history keeps names)
  if (body.ownerStaffId !== undefined || body.standinStaffId !== undefined) {
    if (role !== 'super_admin') return res.status(403).json({ success: false, message: 'Only a Super admin reassigns Curators.' });
    const ids = [body.ownerStaffId, body.standinStaffId].filter(Boolean);
    if (ids.length) {
      const found = await User.find({ _id: { $in: ids }, role: { $ne: 'agent' } }).select('_id').lean();
      if (found.length !== new Set(ids.map(String)).size) return res.status(400).json({ success: false, message: 'Owner and stand-in must be staff members.' });
    }
    if (body.ownerStaffId && body.standinStaffId && String(body.ownerStaffId) === String(body.standinStaffId)) {
      return res.status(400).json({ success: false, message: 'The stand-in must be someone other than the owner.' });
    }
    if (body.ownerStaffId !== undefined) set('ownerStaffId', body.ownerStaffId || null, 'Owner');
    if (body.standinStaffId !== undefined) set('standinStaffId', body.standinStaffId || null, 'Stand-in');
  }
  // Patron setting, fee and payout choice (OrbAero app · build pack › Patron)
  if (body.isPatron !== undefined) {
    const v = body.isPatron === null ? null : Boolean(body.isPatron);
    if (c.isPatron !== v) {
      changes.push(`Patron: ${c.isPatron === true ? 'yes' : c.isPatron === false ? 'no' : 'not set'} → ${v === true ? 'yes' : v === false ? 'no' : 'not set'}`);
      c.isPatron = v;
    }
  }
  if (body.patronFeePct !== undefined) {
    const n = body.patronFeePct === null || body.patronFeePct === '' ? null : Number(body.patronFeePct);
    if (n !== null && !(n >= 0 && n <= 20)) return res.status(400).json({ success: false, message: 'The Patron fee is between 0 and 20 %.' });
    if ((c.patronFeePct ?? null) !== n) {
      changes.push(`Patron fee: ${c.patronFeePct ?? 'standard'} → ${n ?? 'standard'}`);
      c.patronFeePct = n;
    }
  }
  if (body.payoutPreference !== undefined) {
    if (!['bank_transfer', 'flight_credit'].includes(body.payoutPreference)) return res.status(400).json({ success: false, message: 'Payout is bank_transfer or flight_credit.' });
    if (c.payoutPreference !== body.payoutPreference) {
      changes.push(`Patron payout: ${c.payoutPreference || 'bank_transfer'} → ${body.payoutPreference}`);
      c.payoutPreference = body.payoutPreference;
    }
  }
  if (!changes.length) return res.json({ success: true, data: { changed: false } });
  await c.save();
  clearScopeCache();
  createAuditEntry({ user: req.user, action: 'CURATOR_UPDATED', entityType: 'Curator', entityId: String(c._id), details: `${c.name}: ${changes.join('; ')}`, req }).catch(() => {});
  res.json({ success: true, data: { changed: true, changes } });
});

// Patron summary as the Curator sees it in the app, and the fees the desk paid out or credited
router.get('/:id/patron', async (req, res) => {
  if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Not available' });
  const c = await User.findOne({ _id: req.params.id, role: 'agent' });
  if (!c) return res.status(404).json({ success: false, message: 'Curator not found' });
  if (!(await mayManage(req, c))) return res.status(403).json({ success: false, message: 'This Curator is not assigned to you.' });
  const PS = require('../services/patronService');
  if (!PS.isPatron(c, c.curatorTier)) return res.status(409).json({ success: false, message: 'This Curator is not a Patron.' });
  res.json({ success: true, data: await PS.summary(c) });
});

router.post('/:id/patron-payouts', async (req, res) => {
  if (!['super_admin', 'admin', 'finance'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not allowed' });
  const c = await User.findOne({ _id: req.params.id, role: 'agent' });
  if (!c) return res.status(404).json({ success: false, message: 'Curator not found' });
  const body = req.body || {};
  const amount = Math.round((Number(body.amount) || 0) * 100) / 100;
  if (!(amount > 0)) return res.status(400).json({ success: false, message: 'Enter the amount paid or credited.' });
  const method = ['bank_transfer', 'flight_credit'].includes(body.method) ? body.method : c.payoutPreference || 'bank_transfer';
  const entry = {
    amount,
    currency: String(body.currency || 'EUR').toUpperCase().slice(0, 3),
    method,
    tripRef: String(body.tripRef || '').slice(0, 40),
    note: String(body.note || '').slice(0, 200),
    by: req.user.name || req.user.email,
    at: new Date()
  };
  c.patronPayouts = [...(c.patronPayouts || []), entry];
  await c.save();
  createAuditEntry({ user: req.user, action: 'PATRON_PAYOUT', entityType: 'Curator', entityId: String(c._id), details: `${c.name}: ${entry.currency} ${amount} as ${method}${entry.tripRef ? ` (${entry.tripRef})` : ''}`, req }).catch(() => {});
  const { notify } = require('../services/notificationService');
  notify(c, {
    event: 'patron_payout',
    ref: entry.tripRef || 'Patron',
    title: method === 'flight_credit' ? 'Patron fee added as flight credit' : 'Patron fee paid',
    text: method === 'flight_credit' ? 'Your Patron fee was added to your flight credit.' : 'Your Patron fee was sent by bank transfer.',
    link: '/agent/referral',
    priority: 'medium'
  }).catch(() => {});
  res.status(201).json({ success: true, data: c.patronPayouts[c.patronPayouts.length - 1] });
});

router.post('/:id/tokens', async (req, res) => {
  if (!['super_admin', 'admin'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not allowed' });
  const c = await User.findOne({ _id: req.params.id, role: 'agent' });
  if (!c) return res.status(404).json({ success: false, message: 'Curator not found' });
  if (!(await mayManage(req, c))) return res.status(403).json({ success: false, message: 'This Curator is not assigned to you.' });
  const added = Math.round(Number(req.body && req.body.tokens));
  if (!Number.isFinite(added) || added <= 0 || added > 1000) {
    return res.status(400).json({ success: false, message: 'Enter between 1 and 1000 tokens.' });
  }
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 200);
  c.tokens = Math.max(0, Number(c.tokens) || 0) + added;
  if (c.tokenState && typeof c.tokenState === 'object') {
    c.tokenState.free = Math.max(0, Number(c.tokenState.free) || 0) + added;
    c.markModified('tokenState');
  }
  c.tokenTransactions = c.tokenTransactions || [];
  c.tokenTransactions.push({
    id: `tx-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
    type: 'credit',
    amount: added,
    balanceAfter: c.tokens,
    action: 'DESK_TOPUP',
    description: reason ? `Desk top-up · ${reason}` : `Desk top-up by ${req.user.name || req.user.email}`,
    currency: 'EUR',
    pricePaid: 0,
    bucket: 'free',
    movement: reason ? `Added by desk · ${reason}` : `Added by ${String(req.user.name || 'desk').split(' ')[0]}`,
    createdAt: new Date()
  });
  await c.save();
  try {
    const CuratorTierConfig = require('../models/CuratorTierConfig');
    const config = await CuratorTierConfig.findOne({ singletonKey: 'default_config' });
    if (config) {
      config.topUpHistory.unshift({
        curatorId: String(c._id),
        curatorName: c.name,
        tokensAdded: added,
        grantedBy: req.user.name || req.user.email,
        date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        createdAt: new Date()
      });
      await config.save();
    }
  } catch { /* non-blocking */ }
  createAuditEntry({
    user: req.user,
    action: 'CURATOR_TOKENS_ADDED',
    entityType: 'Curator',
    entityId: String(c._id),
    details: `${c.name}: +${added} tokens (balance ${c.tokens})${reason ? ` — ${reason}` : ''}`,
    req
  }).catch(() => {});
  res.json({ success: true, data: { id: String(c._id), tokens: c.tokens, added } });
});

router.post('/invite', async (req, res) => {
  if (!['super_admin', 'admin'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not allowed' });
  const { name, email, tier, city, ownerStaffId, standinStaffId } = req.body || {};
  const mail = String(email || '').trim().toLowerCase();
  if (!name || !/^\S+@\S+\.\S+$/.test(mail)) return res.status(400).json({ success: false, message: 'Name and a valid email are required.' });
  if (await User.findOne({ email: mail })) return res.status(409).json({ success: false, message: `${mail} already has an account.` });
  // An account manager invites Curators they will own; the Super admin may choose the owner
  const owner = req.user.role === 'super_admin' ? ownerStaffId || req.user._id : req.user._id;
  const temp = crypto.randomBytes(9).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  const user = await User.create({
    name: String(name).trim(),
    email: mail,
    passwordHash: await User.hashPassword(temp),
    mustChangePassword: true,
    role: 'agent',
    isActive: true,
    curatorTier: tierName(tier),
    curatorCity: String(city || '').slice(0, 80),
    ownerStaffId: owner,
    standinStaffId: standinStaffId && String(standinStaffId) !== String(owner) ? standinStaffId : null,
    invitedAt: new Date(),
    invitedBy: req.user.email
  });
  clearScopeCache();
  // The invitation email carries the first password; until the Curator agreement is signed it is a practice account
  let emailed = false;
  try {
    const { sendEmail } = require('../services/emailService');
    if (typeof sendEmail === 'function') {
      const base = process.env.FRONTEND_URL || process.env.APP_URL || '';
      const sent = await sendEmail({
        to: mail,
        subject: 'Your Curator account',
        html: `<p>Dear ${String(name).trim()},</p><p>Your Curator account is ready${base ? ` at <a href="${base}">${base}</a>` : ''}.</p><p>Email: ${mail}<br>First password: <b>${temp}</b> (you choose your own at first sign-in)</p><p>You can explore with sample data straight away. Real requests open once your Curator agreement is signed in Documents.</p>`
      });
      emailed = Boolean(sent && sent.success);
    }
  } catch {
    emailed = false;
  }
  createAuditEntry({ user: req.user, action: 'CURATOR_INVITED', entityType: 'Curator', entityId: String(user._id), details: `Invited ${user.name} (${mail}) as ${user.curatorTier} Curator`, req }).catch(() => {});
  res.status(201).json({ success: true, data: { id: String(user._id), emailed, ...(emailed ? {} : { firstPassword: temp }) } });
});

module.exports = router;
