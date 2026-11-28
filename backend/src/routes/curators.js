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
const TIERS = ['Founding', 'Patron', 'Associate'];

const tierName = (t) => {
  const s = String(t || '').toLowerCase();
  return TIERS.find((x) => x.toLowerCase() === s) || (s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Associate');
};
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
        createdAt: q.createdAt,
        href: `/quotes/${encodeURIComponent(q.id || q._id)}`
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
        waiting.push({ kind: 'Recheck availability', tone: 'bad', detail: `QUO-${g.token}-${P.versionOf(q)} confirmed by the Curator`, href: `/quotes/${encodeURIComponent(q.id || q._id)}`, action: 'Recheck', at: q.clientConfirmedAt });
      if (q.wetSignature && q.wetSignature.uploadedAt && !q.wetSignature.confirmedAt)
        waiting.push({ kind: 'Signed copy to confirm', tone: 'warn', detail: `CA-${g.token}-${P.versionOf(q)} uploaded`, href: `/quotes/${encodeURIComponent(q.id || q._id)}`, action: 'Review', at: q.wetSignature.uploadedAt });
      const r = P.requestForGroup(g, requests);
      const latestAt = new Date(q.createdAt || 0).getTime();
      const change = [...((r && r.changeRequests) || []), ...(q.changeRequests || [])].filter((c) => c && c.at && new Date(c.at).getTime() > latestAt).pop();
      if (change) waiting.push({ kind: 'Change requested', tone: 'warn', detail: String(change.text || '').slice(0, 120), href: `/quotes/${encodeURIComponent(q.id || q._id)}`, action: 'Revise', at: change.at });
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
  groups.forEach((g) => {
    g.versions.forEach((v) => {
      const ver = P.versionOf(v);
      if (!P.isBooked(v)) documents.push({ ref: `QUO-${g.token}-${ver}`, type: 'Quote', date: v.createdAt, href: `/quotes/${encodeURIComponent(v.id || v._id)}` });
      else {
        documents.push({ ref: `CA-${g.token}-${ver}`, type: 'Charter agreement', date: v.createdAt, href: `/trips/${g.token}/documents` });
        (Array.isArray(v.invoices) ? v.invoices : []).forEach((i) => i && i.number && documents.push({ ref: i.number, type: 'Invoice', date: i.issuedAt || v.createdAt, href: `/trips/${g.token}/accounting` }));
        (Array.isArray(v.creditNotes) ? v.creditNotes : []).forEach((n) => n && (n.number || n.creditNoteNumber) && documents.push({ ref: n.number || n.creditNoteNumber, type: 'Credit note', date: n.issuedAt || v.createdAt, href: `/trips/${g.token}/accounting` }));
        if (v.lastBriefIssuedAt) documents.push({ ref: `FB-${g.token}-${ver}`, type: 'Flight brief', date: v.lastBriefIssuedAt, href: `/trips/${g.token}/itinerary` });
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
    tier: tierName(c.curatorTier),
    city: c.curatorCity || c.location || '',
    since: c.agreementSignedAt || c.createdAt || null,
    signed: Boolean(c.agreementSignedAt),
    active: c.isActive !== false,
    tokens: Number(c.tokens) || 0,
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
    .select('name email curatorTier curatorCity location ownerStaffId standinStaffId agreementSignedAt createdAt isActive tokens')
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
  d.requests.forEach((row) => {
    const r = byRequest.get(String(row.id));
    if (r) Object.assign(row, { client: r.clientName || r.companyName || '', email: r.clientEmail || '', source: r.source || 'manual', deposit: Number(r.depositAmount || (r.deposit && r.deposit.amount) || 0) || 0 });
  });
  res.json({ success: true, data: { onRota: true, requests: d.requests, quotes: d.quotes, trips: d.trips, waiting: d.waiting } });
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
  res.json({ success: true, data: { curator: headerOf(c, staffById), ...d } });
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
  if (body.tier !== undefined) set('curatorTier', tierName(body.tier), 'Tier');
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
  if (!changes.length) return res.json({ success: true, data: { changed: false } });
  await c.save();
  clearScopeCache();
  createAuditEntry({ user: req.user, action: 'CURATOR_UPDATED', entityType: 'Curator', entityId: String(c._id), details: `${c.name}: ${changes.join('; ')}`, req }).catch(() => {});
  res.json({ success: true, data: { changed: true, changes } });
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
