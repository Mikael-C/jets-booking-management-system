/**
 * Desk inbox for Curator messages (mounted at /api/curator-inbox, desk roles only).
 * Every message a Curator sends from a request ("Message desk", change requests, proofs…)
 * is kept on that request; this lists them with the Curator's name and the request ID.
 *
 *   GET  /                       threads, newest activity first (+ unread count)
 *   POST /:requestId/read        mark a thread read
 *   POST /:requestId/reply       answer the Curator (shows on their request page)
 *   POST /:requestId/typing      the desk is writing (typing dots in the Curator app for 8 s)
 *
 * A thread key is a request number (REQ-…) or, for a trip made without a request, its trip
 * number (TRI-…); those conversations are kept on the trip (curatorMessages).
 * "GEN:<curator email>" is the Curator's General conversation (build pack §12), kept in ThreadMessage.
 * The desk shows all of a Curator's conversations as one thread, each message tagged with its record.
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { scopeFilter, curatorEmailsFor, canSee } = require('../services/scopeService');
const ThreadMessage = require('../models/ThreadMessage');
const { notify, curatorUser } = require('../services/notificationService');
const AgentRequest = require('../models/AgentRequest');
const Booking = require('../models/Booking');
const User = require('../models/User');

const DESK = new Set(['super_admin', 'admin', 'finance', 'operations', 'system']);

function findRequest(id) {
  const s = String(id || '');
  const or = [{ id: s }, { requestNumber: s }];
  if (/^[a-f0-9]{24}$/i.test(s)) or.push({ _id: s });
  return AgentRequest.findOne({ $or: or, isDeleted: { $ne: true } });
}

/** A trip made without a request keeps its Curator conversation on the trip (key "TRI-XX0000"). */
async function findTrip(id) {
  const m = String(id || '').match(/^TRI-([A-Z]{2}\d{3,6})$/i);
  if (!m) return null;
  const versions = await Booking.find({ tripId: `TRI-${m[1].toUpperCase()}`, isDeleted: { $ne: true }, isDraft: { $ne: true } });
  if (!versions.length) return null;
  // The version that holds the conversation, else the booked one, else the latest
  return (
    versions.find((v) => Array.isArray(v.curatorMessages) && v.curatorMessages.length) ||
    versions.find((v) => v.isBooked && !v.isCancelled) ||
    versions.sort((a, b) => (Number(b.quoteVersion) || 1) - (Number(a.quoteVersion) || 1))[0]
  );
}

/** The request or trip and its message list. */
async function findThread(id) {
  const gen = String(id || '').match(/^GEN:(.+)$/i);
  if (gen) {
    const email = gen[1].trim().toLowerCase();
    const docs = await ThreadMessage.find({ threadKey: email }).sort({ timestamp: 1 });
    return { general: true, email, doc: { agentEmail: email }, list: docs, save: () => Promise.all(docs.filter((d) => d.isModified()).map((d) => d.save())) };
  }
  const r = await findRequest(id);
  if (r) return { doc: r, list: r.messages, save: () => r.save() };
  const b = await findTrip(id);
  if (!b) return null;
  if (!Array.isArray(b.curatorMessages)) b.curatorMessages = [];
  return {
    doc: b,
    list: b.curatorMessages,
    save: () => {
      b.markModified('curatorMessages');
      return b.save();
    }
  };
}

const toThread = ({ key, curator, curatorEmail, client, route, flightDate, status, kind, raw, related }) => {
  const msgs = (raw || [])
    .map((m) => ({
      id: m.id || String(m._id),
      from: m.sender,
      role: m.senderRole,
      fromCurator: !DESK.has(m.senderRole),
      text: m.message,
      at: m.timestamp,
      read: DESK.has(m.senderRole) ? true : Boolean(m.readByDeskAt)
    }))
    .sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));
  if (!msgs.length) return null;
  const last = msgs[msgs.length - 1];
  const curatorMsgs = msgs.filter((m) => m.fromCurator);
  return {
    requestId: key,
    kind,
    // What the conversation is about now: the request, its quote, or the booked trip
    related: related || { kind: kind === 'trip' ? 'trip' : 'request', ref: key },
    curator: curator || (curatorMsgs[0] && curatorMsgs[0].from) || 'Curator',
    curatorEmail: curatorEmail || '',
    client: client || '',
    route: route || '',
    flightDate: flightDate || '',
    status,
    unread: curatorMsgs.filter((m) => !m.read).length,
    lastAt: last.at,
    lastText: last.text,
    lastFromCurator: last.fromCurator,
    messages: msgs
  };
};

router.get('/', async (req, res) => {
  // Account managers see only their own Curators' conversations (build pack §2)
  const scope = await scopeFilter(req.user);
  const scoped = (q) => (scope ? { $and: [q, scope] } : q);
  const scopeEmails = await curatorEmailsFor(req.user);
  const [requests, trips] = await Promise.all([
    AgentRequest.find(scoped({ isDeleted: { $ne: true }, 'messages.0': { $exists: true } }))
      .select('id requestNumber agentName agentEmail clientName companyName route flightDate status messages updatedAt')
      .lean(),
    Booking.find(scoped({ isDeleted: { $ne: true }, 'curatorMessages.0': { $exists: true } }))
      .select('tripId agentName agentEmail client legs status curatorMessages')
      .lean()
  ]);
  const general = await ThreadMessage.find(scopeEmails ? { threadKey: { $in: scopeEmails } } : {})
    .sort({ timestamp: 1 })
    .lean()
    .catch(() => []);
  // A request may have become a quote or a booked trip: name that in notices
  const pad3 = (n) => String(Number(n) || 1).padStart(3, '0');
  const tokenOf = (b) => String(b.tripId || '').replace(/^TRI-/i, '');
  const relatedByRequest = new Map();
  const ids = requests.flatMap((r) => [r.id, r.requestNumber, String(r._id)].filter(Boolean).map(String));
  if (ids.length) {
    const linked = await Booking.find({ sourceAgentRequestId: { $in: ids }, isDeleted: { $ne: true }, isDraft: { $ne: true } })
      .select('sourceAgentRequestId tripId quoteVersion isBooked isCancelled status')
      .lean()
      .catch(() => []);
    linked.forEach((b) => {
      const k = String(b.sourceAgentRequestId);
      const cur = relatedByRequest.get(k);
      const booked = b.isBooked && !b.isCancelled;
      const ref = booked ? `TRI-${tokenOf(b)}` : `QUO-${tokenOf(b)}-${pad3(b.quoteVersion)}`;
      const entry = { kind: booked ? 'trip' : 'quote', ref, version: Number(b.quoteVersion) || 1 };
      if (!tokenOf(b)) return;
      if (!cur || (entry.kind === 'trip' && cur.kind !== 'trip') || (cur.kind !== 'trip' && entry.version > cur.version)) relatedByRequest.set(k, entry);
    });
  }
  const relatedOf = (r) =>
    [r.requestNumber, r.id, String(r._id)].filter(Boolean).map((k) => relatedByRequest.get(String(k))).find(Boolean) || null;

  const threads = [
    ...requests.map((r) =>
      toThread({
        key: r.requestNumber || r.id,
        kind: 'request',
        curator: r.agentName,
        curatorEmail: r.agentEmail,
        client: r.companyName || r.clientName,
        route: r.route,
        flightDate: r.flightDate,
        status: r.status,
        raw: r.messages,
        related: (() => {
          const rel = relatedOf(r);
          return rel ? { kind: rel.kind, ref: rel.ref, request: r.requestNumber || r.id } : { kind: 'request', ref: r.requestNumber || r.id };
        })()
      })
    ),
    ...trips.map((b) => {
      const legs = (b.legs || []).filter((l) => !l.isCancelled);
      const code = (a) => (a && (a.icao || a.code)) || '';
      return toThread({
        key: b.tripId,
        kind: 'trip',
        curator: b.agentName,
        curatorEmail: b.agentEmail,
        client: (b.client && (b.client.companyName || b.client.fullName)) || '',
        route: legs.length ? [code(legs[0].origin), ...legs.map((l) => code(l.destination))].filter(Boolean).join(' → ') : '',
        flightDate: (legs[0] && legs[0].flightDate) || '',
        status: b.status,
        raw: b.curatorMessages
      });
    })
  ];
  // Every Curator account, so the desk sees Curators even before they write
  const curators = await User.find({ role: 'agent', isDeleted: { $ne: true }, ...(scopeEmails ? { email: { $in: scopeEmails } } : {}) })
    .select('name email isActive')
    .sort({ name: 1 })
    .lean()
    .catch(() => []);
  // General conversations: one per Curator
  const nameByEmail = new Map(curators.map((u) => [String(u.email || '').toLowerCase(), u.name || u.email]));
  const byCurator = new Map();
  general.forEach((m) => {
    if (!byCurator.has(m.threadKey)) byCurator.set(m.threadKey, []);
    byCurator.get(m.threadKey).push(m);
  });
  byCurator.forEach((list, email) =>
    threads.push(
      toThread({
        key: `GEN:${email}`,
        kind: 'general',
        curator: nameByEmail.get(email) || email,
        curatorEmail: email,
        status: '',
        raw: list,
        related: { kind: 'general', ref: 'General' }
      })
    )
  );
  const list = threads.filter(Boolean).sort((a, b) => new Date(b.lastAt || 0) - new Date(a.lastAt || 0));
  res.json({
    success: true,
    data: {
      threads: list,
      unread: list.reduce((n, t) => n + t.unread, 0),
      curators: curators.map((u) => ({ name: u.name || u.email, email: String(u.email || '').toLowerCase(), active: u.isActive !== false }))
    }
  });
});

router.post('/:requestId/read', async (req, res) => {
  const t = await findThread(req.params.requestId);
  if (!t) return res.status(404).json({ success: false, message: 'Conversation not found' });
  if (!(await canSee(req.user, t.doc))) return res.status(403).json({ success: false, message: 'This conversation belongs to another account manager.' });
  let changed = false;
  (t.list || []).forEach((m) => {
    if (!DESK.has(m.senderRole) && !m.readByDeskAt) {
      m.readByDeskAt = new Date();
      changed = true;
    }
  });
  if (changed) await t.save();
  res.json({ success: true });
});

// The desk is writing a reply: the Curator's app shows the typing dots for a few seconds
router.post('/:requestId/typing', async (req, res) => {
  require('../services/deskPresence').setTyping(req.params.requestId);
  res.json({ success: true });
});

router.post('/:requestId/reply', async (req, res) => {
  const text = String((req.body && req.body.message) || '').trim();
  if (!text) return res.status(400).json({ success: false, message: 'Write a reply first.' });
  const t = await findThread(req.params.requestId);
  if (!t) return res.status(404).json({ success: false, message: 'Request or trip not found' });
  if (!(await canSee(req.user, t.doc))) return res.status(403).json({ success: false, message: 'This conversation belongs to another account manager.' });
  (t.list || []).forEach((m) => {
    if (!DESK.has(m.senderRole) && !m.readByDeskAt) m.readByDeskAt = new Date();
  });
  const entry = {
    id: crypto.randomUUID(),
    sender: (req.user && (req.user.name || req.user.email)) || 'Desk',
    senderRole: DESK.has(req.user && req.user.role) ? req.user.role : 'admin',
    senderEmail: (req.user && req.user.email) || '',
    message: text.slice(0, 4000),
    timestamp: new Date()
  };
  if (t.general) {
    await t.save();
    await ThreadMessage.create({ ...entry, threadKey: t.email, refTag: 'General' });
  } else {
    t.list.push(entry);
    await t.save();
  }
  // Answered: the desk's bell entries for this conversation are done, for everyone at the desk (P2-15)
  if (!t.general && t.doc) {
    const tok = t.doc.requestNumber || t.doc.tripId || t.doc.tripNumber || t.doc.quoteReference || req.params.requestId;
    require('../services/notificationService').resolveNotifications(tok, { events: ['curator_message', 'new_request'] }).catch(() => {});
  }
  // The Curator's bell: one line per conversation until they read it
  const curatorEmail = t.general ? t.email : t.doc.agentEmail;
  const who = await curatorUser(curatorEmail).catch(() => null);
  if (who) {
    const ref = t.general ? 'General' : String(req.params.requestId);
    notify(who, { event: 'desk_message', ref, title: `New message from the desk · ${ref}`, text: text.slice(0, 200), link: `/agent/messages?about=${encodeURIComponent(t.general ? 'GEN' : ref)}`, dedupe: true }).catch(() => {});
  }
  require('../services/deskPresence').clearTyping(req.params.requestId);
  res.status(201).json({ success: true });
});

module.exports = router;
