/**
 * Curator portal (mounted at /api/curator, signed-in users). Every answer is built from the
 * signed-in Curator's own requests, quotes, trips, clients and token ledger; nothing else is visible.
 *
 *   GET  /me                          name and token balance (top bar)
 *   GET  /requests                    My requests and quotes
 *   POST /requests                    New request (spends 1 token per leg)
 *   POST /requests/:id/messages       Message the desk about a request
 *   GET  /messages                    Every conversation with the desk (one per request or trip)
 *   GET  /messages/:key  POST /messages/:key   One conversation (request, quote or trip key; GEN = General)
 *   GET  /thread                      The one thread with the desk: every message, tagged with its record
 *   GET  /quotes/:id                  Quote view
 *   POST /quotes/:id/confirm          Client agrees · confirm
 *   POST /quotes/:id/change           Ask for a change (2 free per request before signature)
 *   GET  /trips                       My trips
 *   GET  /trips/:id                   One trip: payment, passengers, documents, commission
 *   POST /trips/:id/proof             Client paid: upload the transfer proof
 *   POST /trips/:id/passports         Send passport details
 *   GET  /clients  POST /clients  POST /clients/:id/link
 *   GET|PATCH /clients/:id  POST|PATCH|DELETE /clients/:id/people[/:pid]  POST|PATCH|DELETE /clients/:id/notes[/:nid]
 *   GET  /documents                   Shared documents and every document the desk produced
 *   GET  /documents/library/:code     One shared document, to print as PDF
 *   POST /documents/library/:code/acknowledge
 *   POST /agreement/sign
 *   GET  /tokens  POST /tokens/buy  POST /tokens/purchases/:id/check
 *   GET  /estimate                    Price estimate by category
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');
const Booking = require('../models/Booking');
const AgentRequest = require('../models/AgentRequest');
const User = require('../models/User');
const Client = require('../models/Client');
const Contact = require('../models/Contact');
const { PolicyDocument } = require('../models/PolicyDocument');
const { getConfig } = require('./curatorTiers');
const library = require('./library');
const { ensureLedger, computeLedger } = require('../services/ledgerService');
const { getNextFeSequence } = require('../services/bookingIdentifiers');
const { createAuditEntry } = require('../services/auditService');
const airports = require('../utils/airportData');
const P = require('../services/curatorPortalService');
const { postToCurator, notifyDesk } = require('../services/curatorThread');
const ThreadMessage = require('../models/ThreadMessage');
const FlightWatch = require('../models/FlightWatch');
const DocumentLink = require('../models/DocumentLink');
const PassportScan = require('../models/PassportScan');
const O = require('../services/optionsService');
const { getSettings } = require('../services/settingsService');
const CL = require('../services/clientLinkService');
const { payoutOf, STATUS_LABEL: PAYOUT_LABEL } = require('../services/payoutService');
const { agreementNumber, ensureSignToken } = require('../services/agreementLinks');
const LP = require('../services/legPassengers');

const audit = (req, action, entityType, entityId, details) =>
  createAuditEntry({ user: req.user, action, entityType, entityId: String(entityId || ''), details, req }).catch(() => {});

const myEmail = (req) => String((req.user && req.user.email) || '').toLowerCase();

// Uploaded files and signing secrets are never needed for lists (they are fetched one at a time)
const HEAVY_FIELDS = '-signedDocuments -wetSignature.file -signOtp -contractSignature.signatureImage';

async function loadMine(req) {
  const email = myEmail(req);
  const [requests, bookings] = await Promise.all([
    AgentRequest.find({ agentEmail: P.emailFilter(email), isDeleted: { $ne: true } }).sort({ createdAt: -1 }).lean(),
    // Drafts saved on the quote builder stay with the desk until they are sent
    Booking.find({ agentEmail: P.emailFilter(email), isDeleted: { $ne: true }, isDraft: { $ne: true } })
      .select(HEAVY_FIELDS)
      .sort({ createdAt: -1 })
      .lean()
  ]);
  // Revisions saved before they carried the Curator's email still belong to the same trip
  const tripIds = [...new Set(bookings.map((b) => b.tripId).filter(Boolean))];
  if (tripIds.length) {
    const have = new Set(bookings.map((b) => String(b._id)));
    const strays = await Booking.find({
      tripId: { $in: tripIds },
      $or: [{ agentEmail: { $exists: false } }, { agentEmail: null }, { agentEmail: '' }],
      isDeleted: { $ne: true },
      isDraft: { $ne: true }
    })
      .select(HEAVY_FIELDS)
      .lean()
      .catch(() => []);
    strays.forEach((b) => {
      if (!have.has(String(b._id))) bookings.push(b);
    });
  }
  return { requests, bookings, groups: P.groupTrips(bookings) };
}

/** Writes a note into the request thread so the desk sees it on the Requests page. */
async function tellDesk(req, requestLean, text) {
  if (!requestLean) return;
  try {
    await AgentRequest.updateOne(
      { _id: requestLean._id },
      {
        $push: {
          messages: {
            id: crypto.randomUUID(),
            sender: req.user.name || req.user.email,
            senderRole: 'agent',
            senderEmail: req.user.email,
            message: text,
            timestamp: new Date()
          }
        }
      }
    );
  } catch {
    // the action itself is saved; the note is a courtesy
  }
}

const matchesId = (b, id) => {
  const s = String(id || '').toLowerCase();
  const slug = P.quoteSlug(b).toLowerCase();
  return slug === s || [b.id, String(b._id), b.quoteId, b.tripNumber, b.bookingRevisionId].filter(Boolean).map((x) => String(x).toLowerCase()).includes(s);
};

function findGroup(groups, id) {
  const raw = String(id || '').trim();
  const token = (raw.match(/([A-Z]{2}\d{3,6})/i) || [])[1];
  const byVersion = groups.find((g) => g.versions.some((v) => matchesId(v, raw)));
  if (byVersion) return byVersion;
  return token ? groups.find((g) => g.token === token.toUpperCase()) || null : null;
}

const docRef = (prefix, token, version) => ({ prefix, token, suffix: version ? `-${version}` : '' });

/**
 * Where an open quote stands on the way to a booking:
 *   quoted → confirmed (Curator confirms) → agreement_sent (desk sends the charter agreement)
 *   → signed_uploaded (Curator uploads the signed copy) → booked (desk confirms it)
 */
function dealOf(g) {
  if (g.booked) return { state: 'booked' };
  const q = g.latest || {};
  const wet = q.wetSignature || {};
  const base = { quoteId: q.id || String(q._id || ''), agreementRef: docRef('CA', g.token, P.versionOf(q)) };
  if (wet.uploadedAt && !wet.confirmedAt) return { ...base, state: 'signed_uploaded', uploadedAt: wet.uploadedAt, fileName: wet.fileName || '' };
  if (q.agreementSentAt) return { ...base, state: 'agreement_sent', sentAt: q.agreementSentAt };
  if (q.clientConfirmedAt) return { ...base, state: 'confirmed', confirmedAt: q.clientConfirmedAt };
  return { ...base, state: 'quoted' };
}
const DEAL_LABEL = {
  confirmed: 'Confirmed · desk preparing the agreement',
  agreement_sent: 'Agreement ready · upload the signed copy',
  signed_uploaded: 'Signed copy sent · desk confirming'
};

/* ─────────────────────────── messages with the desk ───────────────────────────
 * One conversation per request. A trip the desk made without a request keeps its conversation on
 * the trip itself (curatorMessages on the booked or latest version). Thread keys are the request
 * number (REQ-…) or the trip number (TRI-…).
 */
const fromDesk = (m) => m && m.senderRole !== 'agent';
// Desk replies show "Desk" to the Curator, never the staff member's name (build pack §12)
const threadMessages = (list) =>
  (list || [])
    .map((m) => ({
      id: m.id || String(m._id || ''),
      from: fromDesk(m) ? 'Desk' : m.sender,
      fromDesk: fromDesk(m),
      system: m.senderRole === 'system',
      text: m.message,
      at: m.timestamp,
      read: fromDesk(m) ? Boolean(m.readByCuratorAt) : true
    }))
    .sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));
const unreadOf = (list) => (list || []).filter((m) => fromDesk(m) && !m.readByCuratorAt).length;
const tripMain = (g) => g.booked || g.latest;
// The version that already holds the trip's conversation (a revision adds versions), else the main one
const threadVersion = (g) => g.versions.find((v) => Array.isArray(v.curatorMessages) && v.curatorMessages.length) || tripMain(g);
const requestKey = (r) => r.requestNumber || r.id;

/** Every conversation this Curator has (or can start): one per request, one per trip without a request. */
function threadIndex(requests, groups, general = []) {
  const threads = [];
  const linked = new Set();
  // General: about nothing in particular (build pack §12)
  threads.push({ key: 'GEN', kind: 'general', ref: { prefix: 'General', token: '', suffix: '' }, tripRef: null, client: '', route: '', href: '', raw: general, createdAt: null });
  requests.forEach((r) => {
    const gs = groups.filter((g) => P.requestForGroup(g, requests) === r);
    gs.forEach((g) => linked.add(g.token));
    const g = gs.find((x) => x.booked) || gs[0];
    threads.push({
      key: requestKey(r),
      kind: 'request',
      ref: docRef('REQ', P.tripToken(r), ''),
      tripRef: g ? docRef(g.booked ? 'TRI' : 'QUO', g.token, '') : null,
      client: r.companyName || r.clientName || '',
      route: r.route || [r.originIcao, r.destIcao].filter(Boolean).join(' → '),
      // Once quoted, the request lives inside its quote (client change, Dec 2026): the thread opens the latest quote
      href: g && g.booked
        ? `/agent/trips/${g.token}`
        : g && g.latest
        ? `/agent/quotes/${encodeURIComponent(g.latest.id || String(g.latest._id))}`
        : `/agent/requests/${encodeURIComponent(requestKey(r))}`,
      raw: r.messages || [],
      createdAt: r.createdAt
    });
  });
  groups
    .filter((g) => !linked.has(g.token))
    .forEach((g) => {
      const b = tripMain(g);
      const holder = threadVersion(g);
      threads.push({
        key: `TRI-${g.token}`,
        kind: 'trip',
        ref: docRef(g.booked ? 'TRI' : 'QUO', g.token, ''),
        tripRef: null,
        client: P.clientName(b),
        route: P.icaoRoute(b),
        href: g.booked ? `/agent/trips/${g.token}` : `/agent/quotes/${b.id || b._id}`,
        raw: holder.curatorMessages || [],
        createdAt: b.createdAt
      });
    });
  return threads.map((t) => {
    const msgs = threadMessages(t.raw);
    const last = msgs[msgs.length - 1] || null;
    const { raw, ...rest } = t;
    return { ...rest, count: msgs.length, unread: unreadOf(raw), lastAt: last ? last.at : null, lastText: last ? last.text : '', lastFromDesk: last ? last.fromDesk : false };
  });
}

/** The saved document a thread key points to: the request, or the trip version holding its messages. */
async function threadDoc(req, key) {
  const s = String(key || '').trim();
  if (/^GEN$/i.test(s)) {
    const docs = await ThreadMessage.find({ threadKey: myEmail(req) }).sort({ timestamp: 1 });
    return { kind: 'general', docs, key: 'GEN', ref: { prefix: 'General', token: '', suffix: '' }, title: 'General' };
  }
  const { requests, groups } = await loadMine(req);
  let r = requests.find((x) => [x.id, x.requestNumber, String(x._id)].filter(Boolean).map(String).includes(s));
  let g = null;
  if (!r) {
    g = findGroup(groups, s);
    if (!g) return null;
    r = P.requestForGroup(g, requests);
  }
  if (r) {
    const doc = await AgentRequest.findById(r._id);
    return doc ? { kind: 'request', doc, key: requestKey(r), ref: docRef('REQ', P.tripToken(r), ''), title: [r.companyName || r.clientName, r.route].filter(Boolean).join(' · ') } : null;
  }
  const main = tripMain(g);
  const doc = await Booking.findById(threadVersion(g)._id);
  return doc
    ? { kind: 'trip', doc, key: `TRI-${g.token}`, ref: docRef(g.booked ? 'TRI' : 'QUO', g.token, ''), title: [P.clientName(main), P.icaoRoute(main)].filter(Boolean).join(' · ') }
    : null;
}
const docMessages = (t) => (t.kind === 'general' ? t.docs : t.kind === 'request' ? t.doc.messages || [] : t.doc.curatorMessages || []);
const generalOf = (req) => ThreadMessage.find({ threadKey: myEmail(req) }).sort({ timestamp: 1 }).lean().catch(() => []);

/** Marks the desk's messages in a conversation read for the Curator. */
async function readThread(t) {
  let changed = false;
  docMessages(t).forEach((m) => {
    if (fromDesk(m) && !m.readByCuratorAt) {
      m.readByCuratorAt = new Date();
      changed = true;
    }
  });
  if (!changed) return;
  if (t.kind === 'general') await Promise.all(t.docs.filter((d) => d.isModified()).map((d) => d.save().catch(() => {})));
  else {
    if (t.kind === 'trip') t.doc.markModified('curatorMessages');
    await t.doc.save().catch(() => {});
  }
}

/** Adds a Curator message to a conversation and tells the desk (bell: one line per conversation until read). */
async function postFromCurator(req, t, text) {
  const entry = {
    id: crypto.randomUUID(),
    sender: req.user.name || req.user.email,
    senderRole: 'agent',
    senderEmail: req.user.email,
    message: text.slice(0, 4000),
    timestamp: new Date()
  };
  if (t.kind === 'general') {
    await ThreadMessage.create({ ...entry, threadKey: myEmail(req), refTag: 'General' });
  } else if (t.kind === 'request') {
    t.doc.messages.push(entry);
    await t.doc.save();
  } else {
    t.doc.curatorMessages = [...(t.doc.curatorMessages || []), entry];
    t.doc.markModified('curatorMessages');
    await t.doc.save();
  }
  const ref = t.kind === 'general' ? 'General' : `${t.ref.prefix}-${t.ref.token}`;
  // The Curator answered: their own "new message from the desk" entries on this trip are done (P2-15)
  if (t.kind !== 'general') require('../services/notificationService').resolveNotifications(t.ref.token, { events: ['desk_message'] }).catch(() => {});
  notifyDesk({
    curatorEmail: myEmail(req),
    event: 'curator_message',
    entityId: ref,
    title: `Message from ${req.user.name || req.user.email} · ${ref}`,
    message: text.slice(0, 200),
    link: '/inbox',
    dedupe: true,
    priority: 'medium'
  }).catch(() => {});
}

/* ─────────────────────────── top bar ─────────────────────────── */

const CURATOR_RATE_CAP = 12;
const PS = require('../services/patronService');
const presence = require('../services/deskPresence');

/** The Curator card's verify code (QR on the card back → /v/{code}); made once, never shown to clients as a login. */
const VERIFY_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
async function ensureVerifyCode(user) {
  if (user.verifyCode) return user.verifyCode;
  for (let i = 0; i < 5; i += 1) {
    const code = Array.from(crypto.randomBytes(8)).map((b) => VERIFY_ALPHA[b % VERIFY_ALPHA.length]).join('');
    // eslint-disable-next-line no-await-in-loop
    if (await User.exists({ verifyCode: code })) continue;
    // eslint-disable-next-line no-await-in-loop
    const r = await User.updateOne({ _id: user._id, $or: [{ verifyCode: { $exists: false } }, { verifyCode: null }, { verifyCode: '' }] }, { $set: { verifyCode: code } });
    if (r.modifiedCount || r.nModified) {
      user.verifyCode = code;
      return code;
    }
    const fresh = await User.findById(user._id).select('verifyCode').lean();
    if (fresh && fresh.verifyCode) return fresh.verifyCode;
  }
  return '';
}

/** Credit notes the Curator sees: those the desk sent (→ Curator), older ones without the flag, and those of a confirmed trip cancellation */
const curatorSeesCreditNote = (n, b) => {
  if (!n || !n.number || n.direction === 'charge') return false;
  if (n.sharedWithCurator !== false) return true;
  const cx = (b && b.tripCancellation) || null;
  return Boolean(cx && Array.isArray(cx.creditNotes) && cx.creditNotes.includes(n.number));
};

router.get('/me', async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  const config = await getConfig();
  const { requests, bookings, groups } = await loadMine(req);
  if (P.syncTokens(user, config, { requests, bookings })) await user.save();
  const threads = threadIndex(requests, groups, await generalOf(req));
  const unreadMessages = threads.reduce((n, t) => n + t.unread, 0);
  // New desk messages, split by where they belong: a booked trip (My trips) or a request / quote (My requests)
  const isTrip = (t) => /^\/agent\/trips\//.test(t.href || '');
  const unreadTrips = threads.filter(isTrip).reduce((n, t) => n + t.unread, 0);
  const unreadRequests = unreadMessages - unreadTrips;
  const tier = P.tierOf(user, config).tier;
  const patron = PS.isPatron(user, user.curatorTier);
  const verifyCode = await ensureVerifyCode(user).catch(() => '');
  const referralCode = patron ? await I.codeFor(user).catch(() => '') : '';
  res.json({
    success: true,
    data: {
      id: String(user._id),
      name: user.name,
      email: user.email,
      phone: user.phone || '',
      tokens: user.tokens || 0,
      tier,
      unreadMessages,
      unreadRequests,
      unreadTrips,
      agreementSigned: Boolean(user.agreementSignedAt),
      agreementSignedAt: user.agreementSignedAt || null,
      // OrbAero Curator app (build pack › Data changes)
      isPatron: patron,
      patronFeePct: patron ? PS.feePctOf(user) : null,
      referralCode,
      verifyCode,
      defaultView: patron && user.defaultView === 'referral' ? 'referral' : 'full',
      theme: user.themePreference || 'system',
      payoutPreference: user.payoutPreference || 'bank_transfer'
    }
  });
});

/* ─────────────────────────── messages ─────────────────────────── */

router.get('/messages', async (req, res) => {
  const { requests, groups } = await loadMine(req);
  const threads = threadIndex(requests, groups, await generalOf(req)).sort(
    (a, b) => new Date(b.lastAt || 0) - new Date(a.lastAt || 0) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );
  res.json({ success: true, data: { threads, unread: threads.reduce((n, t) => n + t.unread, 0), desk: { status: await presence.status() } } });
});

router.get('/messages/:key', async (req, res) => {
  const t = await threadDoc(req, req.params.key);
  if (!t) return res.status(404).json({ success: false, message: 'Conversation not found' });
  // Opening the conversation reads the desk's messages
  await readThread(t);
  const typingKey = t.kind === 'general' ? `GEN:${myEmail(req)}` : t.key;
  res.json({ success: true, data: { key: t.key, kind: t.kind, ref: t.ref, title: t.title, messages: threadMessages(docMessages(t)), deskTyping: presence.isTyping(typingKey) } });
});

router.post('/messages/:key', async (req, res) => {
  const text = String((req.body && req.body.message) || '').trim();
  if (!text) return res.status(400).json({ success: false, message: 'Write a message first.' });
  const t = await threadDoc(req, req.params.key);
  if (!t) return res.status(404).json({ success: false, message: 'Conversation not found' });
  await postFromCurator(req, t, text);
  res.status(201).json({ success: true, data: { key: t.key } });
});

/**
 * The Curator's one thread with the desk (build pack §12): every message of every request, quote and trip,
 * plus General, oldest first, each tagged with its record. Opening it reads the desk's messages.
 */
router.get('/thread', async (req, res) => {
  const { requests, groups } = await loadMine(req);
  const general = await generalOf(req);
  const index = threadIndex(requests, groups, general);
  const rawByKey = new Map();
  requests.forEach((r) => rawByKey.set(requestKey(r), r.messages || []));
  groups.forEach((g) => rawByKey.set(`TRI-${g.token}`, threadVersion(g).curatorMessages || []));
  rawByKey.set('GEN', general);
  const messages = [];
  index.forEach((t) => {
    const tag = t.kind === 'general' ? 'General' : `${t.ref.prefix}-${t.ref.token}`;
    threadMessages(rawByKey.get(t.key)).forEach((m) => messages.push({ ...m, key: t.key, tag, href: t.href || '' }));
  });
  messages.sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));
  const unread = messages.filter((m) => m.fromDesk && !m.read).length;
  // Read on open: only the conversations that have unread desk messages
  const unreadKeys = [...new Set(messages.filter((m) => m.fromDesk && !m.read).map((m) => m.key))];
  for (const key of unreadKeys) {
    const t = await threadDoc(req, key).catch(() => null);
    if (t) await readThread(t).catch(() => {});
  }
  const topics = index
    .map((t) => ({ key: t.key, tag: t.kind === 'general' ? 'General' : `${t.ref.prefix}-${t.ref.token}`, label: [t.client, t.route].filter(Boolean).join(' · '), href: t.href || '', lastAt: t.lastAt }))
    .sort((a, b) => (a.key === 'GEN' ? -1 : b.key === 'GEN' ? 1 : new Date(b.lastAt || 0) - new Date(a.lastAt || 0)));
  res.json({ success: true, data: { messages, unread, topics, desk: { status: await presence.status() } } });
});

/* ─────────────────────────── requests ─────────────────────────── */

function requestRows(requests, groups) {
  const now = Date.now();
  const rows = [];
  const groupsByRequest = new Map();
  const orphanGroups = [];
  groups.forEach((g) => {
    const r = P.requestForGroup(g, requests);
    if (r) {
      const k = String(r._id);
      if (!groupsByRequest.has(k)) groupsByRequest.set(k, []);
      groupsByRequest.get(k).push(g);
    } else orphanGroups.push(g);
  });

  // Every row can message the desk: on its request, or on the trip when there is no request
  const threadOf = (g, r) =>
    r ? { threadKey: requestKey(r), unread: unreadOf(r.messages) } : { threadKey: `TRI-${g.token}`, unread: unreadOf(threadVersion(g).curatorMessages) };

  const groupRow = (g, r) => {
    // Booked trips are listed under My trips only
    if (g.booked) return null;
    if (g.booked) {
      const b = g.booked;
      const p = b.pricing || {};
      return {
        id: `trip-${g.token}`,
        kind: 'trip',
        ref: docRef('TRI', g.token, ''),
        client: P.clientName(b),
        route: P.icaoRoute(b),
        flight: P.dayLabel(P.firstDeparture(b)),
        flightAt: P.firstDeparture(b),
        status: 'confirmed',
        statusLabel: String(b.status) === 'cancelled' || b.isCancelled ? 'Cancelled' : ['completed', 'flown'].includes(String(b.status)) ? 'Flown' : 'Booked',
        clientPrice: P.round2(p.totalFlightPrice),
        currency: p.currency || 'EUR',
        expires: null,
        action: { label: 'Open trip', href: `/agent/trips/${g.token}` },
        createdAt: b.createdAt,
        requestId: r ? r.requestNumber || r.id : null,
        ...threadOf(g, r)
      };
    }
    const q = g.latest;
    const p = q.pricing || {};
    const exp = P.expiryOf(q);
    const deal = dealOf(g);
    const confirmed = deal.state !== 'quoted';
    const expired = !confirmed && ((exp && exp.getTime() < now) || (q.isCancelled && !g.versions.some((v) => !v.isCancelled)));
    const declined = !confirmed && Boolean(q.declinedAt);
    return {
      deal,
      canConfirm: deal.state === 'quoted' && !expired && !declined,
      canUploadSigned: deal.state === 'agreement_sent',
      options: q.quoteKind === 'options' && Array.isArray(q.options) && !q.chosenOption ? q.options.length : 0,
      id: `quote-${q._id}`,
      kind: 'quote',
      ref: docRef('QUO', g.token, P.versionOf(q)),
      client: P.clientName(q),
      route: P.icaoRoute(q),
      flight: P.dayLabel(P.firstDeparture(q)),
      flightAt: P.firstDeparture(q),
      status: confirmed ? 'confirmed' : declined ? 'declined' : expired ? 'expired' : 'quoted',
      statusLabel: confirmed
        ? DEAL_LABEL[deal.state] || 'Client confirmed'
        : declined
        ? `Declined · ${q.declineReason || 'by the client'}`
        : expired
        ? 'Expired'
        : exp
        ? `Quoted · expires ${P.leftText(exp.getTime() - now)}`
        : 'Quoted',
      clientPrice: P.round2(p.totalFlightPrice),
      currency: p.currency || 'EUR',
      expires: confirmed || expired || declined || !exp ? null : P.leftText(exp.getTime() - now),
      action: { label: 'View quote', href: `/agent/quotes/${q.id || q._id}` },
      createdAt: q.createdAt,
      requestId: r ? r.requestNumber || r.id : null,
      ...threadOf(g, r)
    };
  };

  requests.forEach((r) => {
    const gs = groupsByRequest.get(String(r._id)) || [];
    const token = P.tripToken(r);
    const firstDate = r.flightDate ? new Date(String(r.flightDate).length === 10 ? `${r.flightDate}T12:00:00Z` : r.flightDate) : null;
    const base = {
      id: `req-${r._id}`,
      kind: 'request',
      ref: docRef('REQ', token, ''),
      client: r.companyName || r.clientName || '—',
      route: r.tripType === 'round_trip' ? `${r.originIcao} → ${r.destIcao}` : r.route || `${r.originIcao} → ${r.destIcao}`,
      flight: P.dayLabel(firstDate),
      flightAt: firstDate,
      clientPrice: null,
      currency: 'EUR',
      expires: null,
      createdAt: r.createdAt,
      requestId: r.requestNumber || r.id,
      threadKey: requestKey(r),
      unread: unreadOf(r.messages)
    };
    if (gs.length === 0) {
      if (r.status === 'declined') {
        rows.push({ ...base, status: 'expired', statusLabel: 'Declined · no aircraft', action: null });
      } else {
        rows.push({ ...base, status: 'waiting', statusLabel: 'Waiting for quote', action: { label: 'Message desk', message: true } });
      }
      return;
    }
    // A request whose trip is booked has moved to My trips
    if (gs.some((g) => g.booked)) return;
    // A quoted request becomes its quote (client change, Dec 2026): one row per quote, the request is shown inside it
    gs.forEach((g) => {
      const row = groupRow(g, r);
      if (row) rows.push(row);
    });
  });
  orphanGroups.forEach((g) => {
    const row = groupRow(g, null);
    if (row) rows.push(row);
  });
  rows.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return rows;
}

/** Extra card details for the app (build pack › Requests): tokens, legs, passengers, category, quote versions. */
function enrichRows(rows, requests, groups) {
  const byNumber = new Map(requests.map((r) => [String(r.requestNumber || r.id), r]));
  const groupByToken = new Map(groups.map((g) => [g.token, g]));
  const reqLegs = (r) => (Array.isArray(r.multiLegs) && r.multiLegs.length ? r.multiLegs.length : 1 + (Array.isArray(r.additionalLegs) ? r.additionalLegs.length : 0));
  return rows.map((row) => {
    const r = row.requestId ? byNumber.get(String(row.requestId)) : null;
    const token = (row.ref && row.ref.token) || '';
    const g = groupByToken.get(token) || null;
    const q = g ? g.latest : null;
    const legs = q ? P.liveLegs(q).length || null : r ? reqLegs(r) : null;
    const versions = g
      ? g.versions
          .filter((v) => v && !v.isDraft && !v.isDeleted)
          .map((v) => ({ v: P.versionOf(v), amount: P.round2(v.pricing && v.pricing.totalFlightPrice) || null }))
          .sort((a, b) => String(a.v).localeCompare(String(b.v)))
      : [];
    const cats = r && Array.isArray(r.optionCategories) && r.optionCategories.length ? r.optionCategories.map((c) => c.label).filter(Boolean) : [];
    return {
      ...row,
      tokens: r ? Number(r.tokensUsed) || reqLegs(r) : null,
      legs,
      passengers: q ? P.paxOf(q) || (r && r.paxCount) || null : r ? r.paxCount || null : null,
      category: cats.length ? cats.join(' / ') : (r && (r.categoryLabel || CATEGORY_LABELS[r.aircraftCategory])) || '',
      versions,
      // A trip exists only once the signed agreement is confirmed; until then everything stays on the quote
      tripToken: g && g.booked ? g.token : null
    };
  });
}

router.get('/requests', async (req, res) => {
  const { requests, groups } = await loadMine(req);
  const rows = enrichRows(requestRows(requests, groups), requests, groups);
  const counts = {
    all: rows.length,
    waiting: rows.filter((r) => r.status === 'waiting').length,
    quoted: rows.filter((r) => r.status === 'quoted').length,
    confirmed: rows.filter((r) => r.status === 'confirmed').length,
    expired: rows.filter((r) => r.status === 'expired').length
  };
  res.json({ success: true, data: { rows, counts } });
});

/** The request exactly as the Curator sent it: legs, passengers, luggage, pets, services, note and margin. */
function requestAsSent(r) {
  const legs = Array.isArray(r.multiLegs) && r.multiLegs.length
    ? r.multiLegs
    : [
        { originIcao: r.originIcao, destIcao: r.destIcao, flightDate: r.flightDate, departureTime: r.departureTime },
        ...(r.tripType === 'round_trip' ? [{ originIcao: r.destIcao, destIcao: r.originIcao, flightDate: r.returnFlightDate || r.returnDate, departureTime: r.returnDepartureTime || '' }] : [])
      ];
  return {
    id: r.requestNumber || r.id,
    ref: docRef('REQ', P.tripToken(r), ''),
    createdAt: r.createdAt,
    tripType: r.tripType,
    route: r.route,
    legs: legs.map((l, i) => ({
      n: i + 1,
      from: l.originIcao,
      to: l.destIcao,
      date: l.flightDate,
      time: l.departureTime || '',
      aircraft: (r.legAircraft || [])[r.aircraftMode === 'per_leg' ? i : 0] || null,
      pax: Number(l.paxCount) || r.paxCount,
      pets: Boolean(l.pets),
      weapons: Boolean(l.weapons)
    })),
    pax: r.paxCount,
    weapons: Array.isArray(r.weapons) ? r.weapons : [],
    optionsWanted: r.optionsWanted || 1,
    optionCategories: Array.isArray(r.optionCategories) ? r.optionCategories : [],
    luggage: r.luggageDetailsText || '',
    pets: Array.isArray(r.petList) ? r.petList : [],
    services: [
      r.groundTransportation && r.groundTransportation.enabled ? `Ground transport · ${(r.groundTransportation.flightLeg || []).join(', ')}` : '',
      r.helicopterTransfer && r.helicopterTransfer.enabled ? `Helicopter · ${(r.helicopterTransfer.flightLeg || []).join(', ')}` : '',
      r.cateringRequested ? 'Catering' : '',
      r.deicingInsurance && r.deicingInsurance !== 'none' ? 'De-icing protection' : '',
      r.meetAndAssist ? 'Meet & assist' : ''
    ].filter(Boolean),
    notes: r.deskNote !== undefined ? r.deskNote : r.specialRequests || '',
    marginPct: r.agentMarginPct,
    tokensUsed: r.tokensUsed || 0
  };
}

/** One request as the Curator sent it, the quotes made from it and the thread with the desk. */
router.get('/requests/:id', async (req, res) => {
  const id = String(req.params.id);
  const doc = await AgentRequest.findOne({
    agentEmail: P.emailFilter(myEmail(req)),
    isDeleted: { $ne: true },
    $or: [{ id }, { requestNumber: id }, ...(/^[a-f0-9]{24}$/i.test(id) ? [{ _id: id }] : [])]
  });
  if (!doc) return res.status(404).json({ success: false, message: 'Request not found' });
  // Desk replies count as read once the Curator opens the request
  let changed = false;
  (doc.messages || []).forEach((m) => {
    if (m.senderRole !== 'agent' && !m.readByCuratorAt) {
      m.readByCuratorAt = new Date();
      changed = true;
    }
  });
  if (changed) await doc.save().catch(() => {});
  const r = doc.toObject();
  const { groups } = await loadMine(req);
  const mine = groups.filter((g) => P.requestForGroup(g, [r]) === r || P.requestForGroup(g, [r]));
  const statusLabel = { pending: 'Waiting for quote', in_sourcing: 'Sourcing', processing: 'Being quoted', completed: 'Quoted', declined: 'Declined' }[r.status] || r.status;
  res.json({
    success: true,
    data: {
      ...requestAsSent(r),
      status: r.status,
      statusLabel,
      client: r.companyName || r.clientName || '',
      owner: r.clientName || '',
      clientEmail: r.clientEmail || '',
      // Where the open quote stands (Confirm → agreement → signed copy → booked)
      deal: (() => {
        const open = mine.find((g) => !g.booked);
        const booked = mine.find((g) => g.booked);
        if (booked) return { state: 'booked', tripHref: `/agent/trips/${booked.token}`, tripRef: docRef('TRI', booked.token, '') };
        if (!open) return null;
        const d = dealOf(open);
        const exp = P.expiryOf(open.latest);
        return { ...d, quoteRef: docRef('QUO', open.token, P.versionOf(open.latest)), expired: d.state === 'quoted' && Boolean(exp && exp.getTime() < Date.now()) };
      })(),
      // Every document the desk sent for this request, newest first
      documents: (() => {
        const out = [];
        mine.forEach((g) => {
          g.versions.forEach((v) => {
            const vid = v.id || String(v._id);
            const sent = Array.isArray(v.sentDocuments) ? v.sentDocuments : [];
            out.push({
              label: P.isBooked(v) ? 'Booking' : 'Quote',
              ref: docRef(P.isBooked(v) ? 'TRI' : 'QUO', g.token, P.versionOf(v)),
              bookingId: vid,
              quoteId: vid,
              tripToken: P.isBooked(v) ? g.token : null,
              docType: 'quotation',
              at: (sent.find((x) => x.kind === 'quotation') || {}).at || v.quoteSentAt || v.createdAt
            });
            // The charter agreement once the desk sent it (recorded as sent, or flagged on the version)
            const caSent = sent.filter((x) => x.kind === 'charter_agreement').slice(-1)[0] || (v.agreementSentAt ? { at: v.agreementSentAt } : null);
            if (caSent) out.push({ label: 'Charter agreement', ref: docRef('CA', g.token, P.versionOf(v)), bookingId: vid, quoteId: vid, docType: 'charter_agreement', at: caSent.at });
            const wet = v.wetSignature || {};
            if (wet.uploadedAt) {
              out.push({
                label: wet.confirmedAt ? 'Signed agreement · confirmed' : 'Signed agreement · sent to the desk',
                ref: docRef('CA', g.token, P.versionOf(v)),
                bookingId: vid,
                file: 'signed_upload',
                fileOwner: vid,
                at: wet.uploadedAt
              });
            }
          });
        });
        return out.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));
      })(),
      quotes: mine.flatMap((g) =>
        g.versions.map((v) => ({
          ref: docRef(P.isBooked(v) ? 'TRI' : 'QUO', g.token, P.versionOf(v)),
          href: P.isBooked(v) ? `/agent/trips/${g.token}` : `/agent/quotes/${v.id || v._id}`,
          price: P.round2(v.pricing && v.pricing.totalFlightPrice),
          currency: (v.pricing && v.pricing.currency) || 'EUR',
          at: v.createdAt,
          booked: P.isBooked(v)
        }))
      ),
      messages: (r.messages || [])
        .map((m) => ({
          id: m.id || String(m._id),
          from: m.sender,
          fromDesk: m.senderRole !== 'agent',
          text: m.message,
          at: m.timestamp
        }))
        .sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0))
    }
  });
});

router.post('/requests/:id/messages', async (req, res) => {
  const text = String((req.body && req.body.message) || '').trim();
  if (!text) return res.status(400).json({ success: false, message: 'Write a message first.' });
  const id = String(req.params.id);
  const request = await AgentRequest.findOne({
    agentEmail: P.emailFilter(myEmail(req)),
    $or: [{ id }, { requestNumber: id }, ...(/^[a-f0-9]{24}$/i.test(id) ? [{ _id: id }] : [])]
  });
  if (!request) return res.status(404).json({ success: false, message: 'Request not found' });
  await postFromCurator(req, { kind: 'request', doc: request, ref: docRef('REQ', P.tripToken(request), '') }, text);
  res.status(201).json({ success: true });
});

/** A version whose charter agreement is signed (online, by hand, or a signed file on record). */
const versionSigned = (x) =>
  Boolean(
    x &&
      (x.isContractSigned ||
        (x.contractSignature && x.contractSignature.signedAt) ||
        (x.wetSignature && x.wetSignature.confirmedAt) ||
        (Array.isArray(x.signedDocuments) && x.signedDocuments.some((f) => f && f.kind === 'agreement')))
  );
/** The latest version still needs the client's signature: a quote not yet booked, or a booking revision (P2-6). */
const awaitingSignature = (g) => Boolean(g && g.latest && !versionSigned(g.latest) && (!g.booked || P.isBooked(g.latest)));

const CATEGORY_LABELS = { light: 'Light', midsize: 'Midsize', 'super-midsize': 'Super midsize', large: 'Large', 'ultra-long-range': 'Ultra long range' };

router.post('/requests', async (req, res) => {
  // Curator mark-up is capped (decided by Obi); above it only a super admin on the desk can override
  if (Number((req.body || {}).marginPct) > CURATOR_RATE_CAP) {
    return res.status(400).json({ success: false, message: `Your margin can be at most ${CURATOR_RATE_CAP} %. Talk to the desk if this trip needs more.` });
  }
  const body = req.body || {};
  const legs = (Array.isArray(body.legs) ? body.legs : [])
    .map((l) => ({
      originIcao: String(l.from || l.originIcao || '').toUpperCase().trim(),
      destIcao: String(l.to || l.destIcao || '').toUpperCase().trim(),
      flightDate: String(l.date || l.flightDate || '').slice(0, 10),
      departureTime: String(l.time || l.departureTime || ''),
      flexibility: String(l.flex || ''),
      paxCount: Number(l.pax) || Number(body.passengers) || 1,
      // Pets and weapons on this leg (P2-1)
      pets: Boolean(l.pets),
      weapons: Boolean(l.weapons)
    }))
    .filter((l) => l.originIcao && l.destIcao);
  if (!legs.length) return res.status(400).json({ success: false, message: 'Add at least one leg with a departure and a destination.' });
  if (legs.some((l) => !l.flightDate)) return res.status(400).json({ success: false, message: 'Every leg needs a date.' });
  const todayIso = new Date().toISOString().slice(0, 10);
  const pastIdx = legs.findIndex((l) => l.flightDate < todayIso);
  if (pastIdx !== -1) {
    return res.status(400).json({ success: false, message: `Leg ${pastIdx + 1}: dates in the past cannot be requested.` });
  }
  for (let i = 1; i < legs.length; i++) {
    if (legs[i].flightDate < legs[i - 1].flightDate) {
      return res.status(400).json({ success: false, message: `Leg ${i + 1} cannot be dated before leg ${i}.` });
    }
    if (legs[i].flightDate === legs[i - 1].flightDate && legs[i].departureTime && legs[i - 1].departureTime && legs[i].departureTime < legs[i - 1].departureTime) {
      return res.status(400).json({ success: false, message: `Leg ${i + 1} departure time cannot be before leg ${i}.` });
    }
  }
  const pax = Number(body.passengers) || legs[0].paxCount;
  if (!(pax >= 1)) return res.status(400).json({ success: false, message: 'Add the number of passengers.' });

  // The client must be one of this Curator's clients
  const email = myEmail(req);
  let client = null;
  if (body.clientId && /^[a-f0-9]{24}$/i.test(String(body.clientId))) client = await Client.findById(body.clientId).lean();
  if (!client) return res.status(400).json({ success: false, message: 'Pick the client first.' });
  const tripType = ['one_way', 'round_trip', 'multi_leg'].includes(body.tripType) ? body.tripType : legs.length === 1 ? 'one_way' : legs.length === 2 && legs[0].originIcao === legs[1].destIcao ? 'round_trip' : 'multi_leg';
  const tokenCost = legs.length;

  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  // Practice account (build pack §7 F14): nothing is sent and no tokens are used until the agreement is signed
  if (!user.agreementSignedAt) {
    return res.status(409).json({ success: false, code: 'PRACTICE_ACCOUNT', message: 'Sign your Curator agreement first. Until then this is a practice account and nothing is sent.' });
  }
  const config = await getConfig();
  const mine = await loadMine(req);
  P.syncTokens(user, config, mine);

  const token = await getNextFeSequence();
  const requestNumber = `REQ-${token}`;
  const split = P.spendTokens(user, tokenCost, { movement: `Request · ${tokenCost} leg${tokenCost === 1 ? '' : 's'}`, tripRef: `REQ-${token}` });
  if (!split) {
    await user.save();
    return res.status(402).json({
      success: false,
      code: 'INSUFFICIENT_TOKENS',
      message: `This request needs ${tokenCost} token${tokenCost === 1 ? '' : 's'} (1 per leg). You have ${user.tokens}.`,
      balance: user.tokens
    });
  }

  const legAircraft = (Array.isArray(body.legAircraft) ? body.legAircraft : []).map((a, i) => ({
    leg: i + 1,
    category: P.categoryKey(a.category),
    categoryLabel: CATEGORY_LABELS[P.categoryKey(a.category)] || a.category || '',
    // "minimum": this category or larger · "exact": this category only (build pack › New request)
    categoryRule: a.categoryRule === 'exact' ? 'exact' : 'minimum',
    model: String(a.model || ''),
    why: String(a.why || '')
  }));
  // The aircraft options the Curator asked for, each with its own category rule (app sends options[])
  const optionList = (Array.isArray(body.options) ? body.options : []).slice(0, 4).map((o, i) => {
    const key = P.categoryKey(o && (o.categoryLabel || o.category));
    return {
      letter: 'ABCD'[i],
      key,
      label: CATEGORY_LABELS[key] || String((o && (o.categoryLabel || o.category)) || ''),
      categoryRule: o && o.categoryRule === 'exact' ? 'exact' : 'minimum',
      model: String((o && o.model) || '').slice(0, 120)
    };
  });
  const SERVICE_NAMES = ['Catering', 'Ground transport', 'Helicopter transfer', 'De-icing', 'Meet and assist'];
  const services = (Array.isArray(body.services) ? body.services : []).map((x) => String(x || '').trim()).filter((x) => SERVICE_NAMES.includes(x));
  const source = ['app', 'curator', 'portal'].includes(String(body.source || '')) ? String(body.source) : 'portal';
  const firstAircraft = legAircraft[0] || {};
  const pets = (Array.isArray(body.pets) ? body.pets : [])
    .filter((p) => p && (p.species || p.breed || p.name))
    .map((p) => ({
      name: String(p.name || ''),
      species: String(p.species || ''),
      petType: String(p.species || ''),
      breed: String(p.breed || ''),
      weightKg: Number(p.weightKg) || 0,
      travels: String(p.travels || ''),
      legs: Array.isArray(p.legs) ? p.legs.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : undefined
    }));
  const hasPets = Boolean(body.hasPets) && pets.length > 0;
  // Weapons on board, with the legs they travel on (P2-1)
  const weapons = (Array.isArray(body.weapons) ? body.weapons : [])
    .filter((w) => w && String(w.type || '').trim())
    .map((w, i) => ({
      id: `wpn-${i + 1}`,
      type: String(w.type).trim().slice(0, 120),
      count: Math.max(1, Math.min(99, Math.floor(Number(w.count) || 1))),
      permit: String(w.permit || '').trim().slice(0, 80),
      clearance: 'Not yet declared',
      legs: Array.isArray(w.legs) ? w.legs.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : undefined
    }));
  const hasWeapons = Boolean(body.hasWeapons) && weapons.length > 0;
  // One category per option (P2-2)
  const optionCategories = optionList.length > 1
    ? optionList.map((o) => ({ key: o.key, label: o.label, categoryRule: o.categoryRule, model: o.model }))
    : (Array.isArray(body.optionCategories) ? body.optionCategories : []).slice(0, 4).map((c) => ({
        key: P.categoryKey(c),
        label: CATEGORY_LABELS[P.categoryKey(c)] || String(c || '')
      }));
  const ground = body.ground && body.ground.enabled ? body.ground : null;
  const heli = body.helicopter && body.helicopter.enabled ? body.helicopter : null;
  const legLabel = (i) => `Leg ${i + 1}`;
  // Ground transport per leg: the Curator says on which leg, whether it is a drop-off on arrival, a pick-up
  // for departure or both, and where. Accepts the portal shape ({ arrival: { enabled, location, vehicle },
  // departure: {…} }) and the simpler app shape ({ leg, kind: 'dropoff' | 'pickup' | 'both', dropoffLocation,
  // pickupLocation, location, vehicle }). A leg with neither chosen is not a transfer and is left out.
  const cleanText = (v, n = 300) => String(v || '').trim().slice(0, n);
  const normalizeGroundLeg = (g, idx) => {
    if (!g || g.selected === false) return null;
    const legNo = Math.max(1, Math.min(legs.length, Math.floor(Number(g.leg) || idx + 1)));
    let arrival = g.arrival && typeof g.arrival === 'object' ? g.arrival : null;
    let departure = g.departure && typeof g.departure === 'object' ? g.departure : null;
    if (!arrival && !departure) {
      const kind = String(g.kind || g.type || '').toLowerCase().replace(/[^a-z]/g, '');
      const drop = ['dropoff', 'arrival', 'both'].includes(kind);
      const pick = ['pickup', 'departure', 'both'].includes(kind);
      arrival = { enabled: drop, location: g.dropoffLocation || (drop && !pick ? g.location : ''), vehicle: g.dropoffVehicle || g.vehicle };
      departure = { enabled: pick, location: g.pickupLocation || (pick && !drop ? g.location : ''), vehicle: g.pickupVehicle || g.vehicle };
    }
    const side = (x) => ({ enabled: Boolean(x && x.enabled), location: cleanText(x && x.location), vehicle: cleanText(x && x.vehicle, 40) || 'Sedan' });
    const a = side(arrival);
    const d = side(departure);
    if (!a.enabled && !d.enabled) return null;
    return { selected: true, leg: legNo, arrival: a, departure: d, passengers: Number(g.passengers) || pax, special: cleanText(g.special || g.specialRequests, 500) };
  };
  const groundLegs = ground
    ? (Array.isArray(ground.legs) ? ground.legs : [])
        .map(normalizeGroundLeg)
        .filter(Boolean)
        .filter((g, i, all) => all.findIndex((x) => x.leg === g.leg) === i)
    : [];
  const groundExtra = ground && Array.isArray(ground.extra)
    ? ground.extra
        .filter((x) => x && (x.pickup || x.dropoff))
        .slice(0, 10)
        .map((x) => ({ pickup: cleanText(x.pickup), dropoff: cleanText(x.dropoff), when: cleanText(x.when, 80), vehicle: cleanText(x.vehicle, 40) || 'Sedan' }))
    : [];
  const hasGround = groundLegs.length > 0 || groundExtra.length > 0;
  const heliLegs = heli ? (heli.legs || []).filter((h) => h && h.selected) : [];
  const firstGround = groundLegs[0] || {};
  const firstHeli = heliLegs[0] || {};
  const route =
    tripType === 'round_trip'
      ? `${legs[0].originIcao} ⇄ ${legs[0].destIcao}`
      : [legs[0].originIcao, ...legs.map((l) => l.destIcao)].join(' → ');
  const oversize = String(body.oversizeItems || '').trim();
  // Luggage by size (large, medium, cabin, soft); suitcases = everything in the hold
  const sizeIn = body.luggageSizes && typeof body.luggageSizes === 'object' ? body.luggageSizes : null;
  const bagCount = (v) => Math.max(0, Math.min(99, Math.floor(Number(v) || 0)));
  const sizes = sizeIn ? { large: bagCount(sizeIn.large), medium: bagCount(sizeIn.medium), cabin: bagCount(sizeIn.cabin), soft: bagCount(sizeIn.soft) } : null;
  const suitcases = sizes ? sizes.large + sizes.medium + sizes.soft : Number(body.suitcases) || 0;
  const luggageWeightKg = Math.max(0, Math.round(Number(body.luggageWeightKg) || 0));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const sizesText = sizes
    ? [
        sizes.large ? plural(sizes.large, 'large suitcase', 'large suitcases') : '',
        sizes.medium ? plural(sizes.medium, 'medium suitcase', 'medium suitcases') : '',
        sizes.soft ? plural(sizes.soft, 'soft bag', 'soft bags') : '',
        sizes.cabin ? plural(sizes.cabin, 'cabin bag', 'cabin bags') : ''
      ].filter(Boolean).join(', ')
    : suitcases ? plural(suitcases, 'suitcase', 'suitcases') : '';
  const clientLabel = client.companyName || client.fullName;

  try {
    const request = await AgentRequest.create({
      id: requestNumber,
      requestNumber,
      tripId: `TRI-${token}`,
      quoteGroupId: `QUO-${token}`,
      type: 'quote',
      title: `Charter request: ${route} (${clientLabel})`,
      agentName: req.user.name,
      agentEmail: req.user.email,
      status: 'pending',
      clientId: String(client._id),
      // The client's account number (ACC-…) for documents, never the internal id (P2-10)
      accountId: client.accountNumber || '',
      clientAccountNumber: client.accountNumber || '',
      clientName: client.authorisedPersonName || client.fullName,
      clientEmail: client.email,
      clientPhone: client.whatsapp || client.phone || '',
      companyName: client.clientType === 'person' ? '' : client.companyName || '',
      assistantName: client.assistantName || '',
      assistantEmail: client.assistantEmail || '',
      documentsTo: client.documentsTo || 'owner',
      route,
      tripType,
      originIcao: legs[0].originIcao,
      destIcao: legs[0].destIcao,
      flightDate: legs[0].flightDate,
      departureTime: legs[0].departureTime,
      isFlexibleTime: Boolean(legs[0].flexibility && legs[0].flexibility !== 'Fixed'),
      returnDate: tripType === 'round_trip' && legs[1] ? legs[1].flightDate : '',
      returnFlightDate: tripType === 'round_trip' && legs[1] ? legs[1].flightDate : '',
      returnDepartureTime: tripType === 'round_trip' && legs[1] ? legs[1].departureTime : '',
      multiLegs: legs,
      additionalLegs: legs.slice(1).map((l) => ({ originIcao: l.originIcao, destIcao: l.destIcao, flightDate: l.flightDate, departureTime: l.departureTime, paxCount: l.paxCount })),
      paxCount: pax,
      aircraftMode: body.aircraftMode === 'per_leg' ? 'per_leg' : 'same',
      aircraftCategory: firstAircraft.category || 'any',
      categoryLabel: firstAircraft.categoryLabel || '',
      preferredAircraft: firstAircraft.model || '',
      aircraftPreference: [firstAircraft.categoryLabel ? `${firstAircraft.categoryLabel}${firstAircraft.categoryRule === 'exact' ? ' only' : ' or larger'}` : '', firstAircraft.model].filter(Boolean).join(' · '),
      legAircraft,
      luggageCount: suitcases,
      luggage: {
        pieceCount: suitcases + (sizes ? sizes.cabin : 0),
        standardSuitcases: sizes ? sizes.large + sizes.medium : suitcases,
        totalWeightKg: luggageWeightKg,
        ...(sizes ? { sizes, dimensionsDescription: sizesText } : {}),
        specialLuggageDescription: oversize
      },
      luggageDetailsText: [sizesText, luggageWeightKg ? `≈ ${luggageWeightKg} kg` : '', oversize].filter(Boolean).join(' · '),
      oversizeItems: oversize,
      hasPets,
      petList: hasPets ? pets : [],
      pets: hasPets ? pets : [],
      petDetails: hasPets
        ? {
            hasPets: true,
            petCount: pets.length,
            totalWeightKg: pets.reduce((s, p) => s + (p.weightKg || 0), 0),
            breed: pets[0].breed,
            petType: pets[0].species,
            notes: pets.map((p) => [p.name, p.species, p.breed, p.weightKg ? `${p.weightKg} kg` : '', p.travels].filter(Boolean).join(' ')).join('; ')
          }
        : {},
      hasWeapons,
      weapons: hasWeapons ? weapons : [],
      limousineService: hasGround || services.includes('Ground transport'),
      helicopterService: Boolean(heli),
      groundTransportation: hasGround
        ? {
            enabled: true,
            flightLeg: groundLegs.map((g) => legLabel(Number(g.leg) - 1)),
            onArrival: {
              required: Boolean(firstGround.arrival && firstGround.arrival.enabled),
              dropOffLocation: (firstGround.arrival && firstGround.arrival.location) || '',
              vehiclePreference: (firstGround.arrival && firstGround.arrival.vehicle) || ''
            },
            onDeparture: {
              required: Boolean(firstGround.departure && firstGround.departure.enabled),
              pickUpLocation: (firstGround.departure && firstGround.departure.location) || '',
              vehiclePreference: (firstGround.departure && firstGround.departure.vehicle) || ''
            },
            additionalRequirements: { passengers: Number(firstGround.passengers) || pax, specialInstructions: firstGround.special || '' },
            perLeg: groundLegs,
            extraTransfers: groundExtra
          }
        : services.includes('Ground transport')
          ? // Ticked without leg details (older app versions): the desk reads the note and adds the transfers
            { enabled: true, flightLeg: [], perLeg: [], extraTransfers: [], detailsInNote: true }
          : {},
      helicopterTransfer: heli
        ? {
            enabled: true,
            flightLeg: heliLegs.map((h) => legLabel(Number(h.leg) - 1)),
            onArrival: {
              required: true,
              dropOffLocation: firstHeli.to || '',
              vehiclePreference: firstHeli.type || ''
            },
            onDeparture: { required: false, pickUpLocation: '', vehiclePreference: '' },
            additionalRequirements: { passengers: Number(firstHeli.passengers) || pax, specialInstructions: firstHeli.luggage ? `Luggage: ${firstHeli.luggage}` : '' },
            perLeg: heliLegs,
            extraTransfers: Array.isArray(heli.extra) ? heli.extra : []
          }
        : {},
      cateringRequested: Boolean(body.catering),
      deicingInsurance: body.deicing ? 'at_reservation' : 'none',
      meetAndAssist: Boolean(body.meetAssist),
      specialRequests: [body.catering ? 'Catering' : '', body.meetAssist ? 'Meet & assist at terminal' : ''].filter(Boolean).join(' · '),
      // The note to the desk stays its own field (P3: not merged into Services)
      deskNote: String(body.notes || '').trim().slice(0, 2000),
      agentMarginPct: Math.max(0, Math.min(CURATOR_RATE_CAP, Number(body.marginPct) || 0)),
      // How many options the desk should offer (build pack §6 F1)
      optionsWanted: Math.max(1, Math.min(4, Number(body.optionsWanted) || 1)),
      optionCategories,
      aircraftOptions: optionList,
      categoryRule: firstAircraft.categoryRule || (optionList[0] && optionList[0].categoryRule) || 'minimum',
      services,
      channel: source === 'app' || source === 'curator' ? 'curator_app' : 'curator_portal',
      tokensUsed: tokenCost,
      tokenSpend: split
    });
    await user.save();
    await Client.updateOne({ _id: client._id }, { $addToSet: { curatorEmails: email } }).catch(() => {});
    audit(req, 'agent_request_created', 'agent_request', request._id, { requestNumber, legs: legs.length, tokens: tokenCost });
    notifyDesk({
      curatorEmail: email,
      event: 'new_request',
      entityId: `REQ-${token}`,
      title: `New request REQ-${token} from ${req.user.name || req.user.email}`,
      message: `${legs.map((l) => `${l.originIcao} → ${l.destIcao} ${l.flightDate}`).join(', ')} · ${pax} pax`,
      link: `/requests/${encodeURIComponent(request.id || request.requestNumber || request._id)}`,
      email: true
    }).catch(() => {});
    res.status(201).json({ success: true, data: { id: request.requestNumber, requestNumber, tokens: user.tokens } });
  } catch (err) {
    P.refundSplit(user, split, { movement: 'Request not saved · returned', tripRef: `REQ-${token}` });
    await user.save().catch(() => {});
    res.status(400).json({ success: false, message: err && err.message ? err.message : 'The request could not be saved.' });
  }
});

/* ─────────────────────────── quote view ─────────────────────────── */

const relDay = (d) => {
  if (!d) return '';
  const x = new Date(d);
  const today = new Date();
  const a = Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
  const b = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const diff = Math.round((b - a) / P.DAY);
  if (diff === 0) return 'today';
  if (diff === 1) return 'yesterday';
  return P.dayLabel(x);
};

const departureText = (b) => {
  const leg = P.liveLegs(b)[0];
  if (!leg || !leg.flightDate) return '';
  const d = new Date(`${String(leg.flightDate).slice(0, 10)}T12:00:00Z`);
  const day = isNaN(d.getTime()) ? String(leg.flightDate) : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const time = leg.departureTimeLocal || leg.departureTime || '';
  return `${day}${time ? ` ${time} LT` : ''}`;
};

function expiresText(exp) {
  if (!exp) return '';
  const now = new Date();
  if (exp.getTime() < now.getTime()) return 'expired';
  const time = exp.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const sameDay = exp.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
  return sameDay ? `expires today ${time}` : `expires ${P.dayLabel(exp)} ${time}`;
}

router.get('/quotes/:id', async (req, res) => {
  const { requests, groups } = await loadMine(req);
  const g = findGroup(groups, req.params.id);
  if (!g) return res.status(404).json({ success: false, message: 'Quote not found' });
  const q = g.versions.find((v) => matchesId(v, req.params.id)) || g.latest;
  const r = P.requestForGroup(g, requests);
  const pricing = q.pricing || {};
  const c = P.commissionOf(q);
  const leg = P.liveLegs(q)[0] || {};
  const exp = P.expiryOf(q);
  const ac = q.aircraft || {};
  const owner = q.authorisedOwnerName || (q.client && q.client.fullName) || (r && r.clientName) || '';
  const suitcases = Number((q.luggage && q.luggage.pieceCount) || q.luggageCount || (r && r.luggageCount)) || 0;
  const changes = Array.isArray(r && r.changeRequests) ? r.changeRequests.length : Array.isArray(q.changeRequests) ? q.changeRequests.length : 0;
  // Charter agreement on the latest version: number, status, the client's signing link
  const qa = g.latest;
  let agreementView = null;
  if (qa && qa.agreementSentAt) {
    let token = qa.signToken;
    if (!token && awaitingSignature(g)) {
      token = crypto.randomBytes(16).toString('hex');
      await Booking.updateOne({ _id: qa._id, $or: [{ signToken: { $exists: false } }, { signToken: '' }, { signToken: null }] }, { $set: { signToken: token } }).catch(() => {});
      const fresh = await Booking.findById(qa._id).select('signToken').lean().catch(() => null);
      token = (fresh && fresh.signToken) || token;
    }
    const wetA = qa.wetSignature || {};
    const lastRejected = Array.isArray(qa.wetSignatureHistory) && qa.wetSignatureHistory.length ? qa.wetSignatureHistory[qa.wetSignatureHistory.length - 1] : null;
    agreementView = {
      ref: agreementNumber(qa),
      bookingId: qa.id || String(qa._id),
      sentAt: qa.agreementSentAt,
      state: !awaitingSignature(g) ? 'signed' : wetA.uploadedAt && !wetA.confirmedAt ? 'signed_uploaded' : 'awaiting',
      signPath: awaitingSignature(g) && token ? `/sign/${encodeURIComponent(agreementNumber(qa))}?k=${token}` : null,
      clientEmail: (qa.client && qa.client.email) || (r && r.clientEmail) || '',
      signer: qa.authorisedOwnerName || (qa.client && qa.client.fullName) || (r && r.clientName) || '',
      linkSentAt: qa.signLinkSentAt || null,
      linkSentTo: qa.signLinkSentTo || '',
      rejected: lastRejected && !wetA.uploadedAt ? { at: lastRejected.rejectedAt, reason: lastRejected.reason } : null
    };
  }
  // The quote's own legs as quoted (aircraft and times per leg); options carry their own below
  const legViews = P.optionLegsView(q, null);
  const versions = g.versions
    .map((v, i) => {
      const prev = i > 0 ? g.versions[i - 1] : null;
      let text = 'first quote';
      if (prev) {
        const diffs = P.differences(prev, v, { short: true });
        text = diffs.length ? diffs.join(', ') : 'revised';
        text = text.charAt(0).toLowerCase() + text.slice(1);
      }
      if (P.isBooked(v) && !(prev && P.isBooked(prev))) text = `booked${prev ? ` · ${text}` : ''}`;
      return { label: `-${P.versionOf(v)}`, text, when: relDay(v.createdAt), id: v.id || String(v._id) };
    })
    .reverse();

  res.json({
    success: true,
    data: {
      id: q.id || String(q._id),
      mongoId: String(q._id),
      ref: docRef('QUO', g.token, P.versionOf(q)),
      title: P.cityRoute(q),
      client: P.clientName(q),
      owner,
      departure: departureText(q),
      pax: P.paxOf(q),
      expires: expiresText(exp),
      isExpired: Boolean(exp && exp.getTime() < Date.now()),
      // Every leg with its own date, times and passengers (build pack §15 #10)
      legs: P.liveLegs(q).map((l, i) => {
        const code = (a) => (a && (a.icao || a.iata || a.code)) || (typeof a === 'string' ? a : '');
        const d = l.flightDate ? new Date(`${String(l.flightDate).slice(0, 10)}T12:00:00Z`) : null;
        return {
          n: i + 1,
          route: `${code(l.origin)} → ${code(l.destination)}`,
          date: d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : '',
          departs: l.departureTimeLocal || l.departureTime || '',
          arrives: l.arrivalTimeLocal || l.arrivalTime || '',
          pax: Math.max(Number(l.paxCount) || 0, Array.isArray(l.passengers) ? l.passengers.length : 0) || P.paxOf(q),
          // The desk changed this leg's passenger count from the request (client change 8)
          requestedPax: (() => {
            const rl = r && Array.isArray(r.legs) ? r.legs[i] : null;
            const n = rl ? Number(rl.paxCount || rl.pax) || 0 : i === 0 || !(r && Array.isArray(r.legs) && r.legs.length) ? Number(r && r.paxCount) || 0 : 0;
            return n || null;
          })(),
          aircraft: (legViews[i] && legViews[i].aircraft) || (l.aircraftSpec && l.aircraftSpec.name) || l.aircraftType || '',
          flightTime: (legViews[i] && legViews[i].flightTime) || '',
          seats: (legViews[i] && legViews[i].seats) || null,
          category: (legViews[i] && legViews[i].category) || ''
        };
      }),
      flight: {
        route: P.icaoRoute(q),
        // The aircraft actually quoted on the legs (per leg when they differ); the trip aircraft only as a last resort
        aircraft:
          P.aircraftText(legViews) ||
          [ac.model || ac.name || ac.type || '', ac.yearOfManufacture || ac.year || ac.manufactureYear || ''].filter(Boolean).join(' · '),
        luggage: (r && r.luggage && r.luggage.sizes && r.luggageDetailsText) || (suitcases ? `${suitcases} suitcase${suitcases === 1 ? '' : 's'}` : (r && r.luggageDetailsText) || ''),
        departs: leg.departureTimeLocal ? `${leg.departureTimeLocal} LT` : '',
        arrives: leg.arrivalTimeLocal ? `${leg.arrivalTimeLocal} LT` : '',
        services: P.servicesText(q).join(', ')
      },
      price: { net: c.net, marginPct: c.pct, margin: c.amount, client: c.clientPrice, currency: pricing.currency || 'EUR' },
      // How the Curator's mark-up is built (desk price · your mark-up per item), once an option is chosen
      breakdown: (() => {
        const opts = Array.isArray(q.options) ? q.options : [];
        const chosen = q.chosenOption || q.chosenOptionLetter || null;
        if (opts.length > 1 && !chosen) return null;
        const o = chosen ? opts.find((x) => x && x.letter === chosen) : null;
        return P.curatorBreakdownRows((o && Array.isArray(o.breakdown) && o.breakdown) || (Array.isArray(pricing.curatorBreakdown) ? pricing.curatorBreakdown : null));
      })(),
      // Options quote (build pack §6 F6): cards A–D with the client price and the Curator's own mark-up only
      kind: O.isOptionsQuote(q) ? 'options' : 'single',
      // Each option with its legs as quoted: aircraft, times, seats and photo per leg
      options: O.isOptionsQuote(q)
        ? q.options.map((o) => {
            const legs = P.optionLegsView(q, o);
            return {
              ...O.curatorView(o, { recommended: q.recommendedOption === o.letter }),
              aircraftText: P.aircraftText(legs),
              legPlan: legs
            };
          })
        : [],
      chosenOption: q.chosenOption || null,
      versions,
      state: {
        confirmedAt: q.clientConfirmedAt || null,
        booked: Boolean(g.booked),
        tripHref: g.booked ? `/agent/trips/${g.token}` : null,
        isLatest: String(q._id) === String(g.latest._id),
        latestHref: `/agent/quotes/${g.latest.id || g.latest._id}`,
        changesUsed: changes,
        freeChangesLeft: Math.max(0, 2 - changes),
        // After a choice the desk rechecks the aircraft before sending the agreement
        recheck: (q.recheck && q.recheck.status) || (q.clientConfirmedAt && !q.agreementSentAt ? 'pending' : null),
        agreementSent: Boolean(q.agreementSentAt),
        // The client declined (or the Curator withdrew) the quote, with the reason
        declined: q.declinedAt ? { at: q.declinedAt, reason: q.declineReason || '', note: q.declineNote || '', by: q.declinedBy || '' } : null,
        // The client's online signing page (same private link the agreement email carries)
        signPath: agreementView && agreementView.signPath
      },
      // The charter agreement the desk sent (client change: shown on the Curator quote page)
      agreement: agreementView,
      // The request as the Curator first sent it, shown inside the quote (client change, Dec 2026)
      request: r ? requestAsSent(r) : null
    }
  });
});

// POST /api/curator/quotes/:id/decline · the client declines (or the Curator withdraws) the quote, with a reason
const DECLINE_REASONS = ['Price too high', 'Found another operator', 'Dates or plans changed', 'Trip no longer needed', 'Aircraft not suitable', 'No answer from the client', 'Other'];
router.post('/quotes/:id/decline', async (req, res) => {
  const { groups } = await loadMine(req);
  const g = findGroup(groups, req.params.id);
  if (!g) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (g.booked) return res.status(409).json({ success: false, message: 'This trip is already booked; ask the desk to cancel it instead.' });
  const q = g.versions.find((v) => matchesId(v, req.params.id)) || g.latest;
  if (String(q._id) !== String(g.latest._id)) return res.status(409).json({ success: false, message: 'A newer version of this quote exists. Open the latest one.' });
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 80);
  if (!reason) return res.status(400).json({ success: false, message: 'Choose the reason.' });
  const note = String((req.body && req.body.note) || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  const doc = await Booking.findById(q._id);
  if (!doc) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (doc.declinedAt) return res.json({ success: true, data: { declinedAt: doc.declinedAt } });
  const by = req.user.name || req.user.email;
  doc.declinedAt = new Date();
  doc.declineReason = reason;
  doc.declineNote = note;
  doc.declinedBy = by;
  doc.quoteStatus = 'declined';
  await doc.save();
  const ref = `QUO-${g.token}-${P.versionOf(q)}`;
  await postToCurator(doc, { text: `My client declined ${ref}. Reason: ${reason}${note ? ` (${note})` : ''}.`, user: req.user, fromCurator: true });
  await notifyDesk({
    curatorEmail: myEmail(req),
    event: 'quote_declined',
    title: `Declined · ${ref}`,
    message: `${by}: the client declined ${ref} · ${reason}${note ? ` · ${note}` : ''}.`,
    entityId: ref,
    link: `/quotes/${P.quoteSlug(doc)}`,
    priority: 'medium'
  });
  audit(req, 'curator_quote_declined', 'Quote', ref, { reason, note });
  res.json({ success: true, data: { declinedAt: doc.declinedAt, reason, reasons: DECLINE_REASONS } });
});

router.post('/quotes/:id/confirm', async (req, res) => {
  const { requests, groups } = await loadMine(req);
  const g = findGroup(groups, req.params.id);
  if (!g) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (g.booked) return res.status(409).json({ success: false, message: 'This trip is already booked.' });
  const q = g.versions.find((v) => matchesId(v, req.params.id)) || g.latest;
  if (String(q._id) !== String(g.latest._id)) return res.status(409).json({ success: false, message: 'A newer version of this quote exists. Open the latest one.' });
  const exp = P.expiryOf(q);
  if (exp && exp.getTime() < Date.now()) return res.status(409).json({ success: false, message: 'This quote has expired. Ask the desk for a new one.' });
  const doc = await Booking.findById(q._id);
  if (!doc) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (doc.clientConfirmedAt) return res.json({ success: true, data: { confirmedAt: doc.clientConfirmedAt } });

  // Options quote: the chosen option becomes the next version (QUO-ROOT-002); the others close as "not chosen"
  if (O.isOptionsQuote(doc)) {
    const letter = String((req.body && req.body.option) || '').toUpperCase();
    const opt = O.optionOf(doc, letter);
    if (!opt || opt.closed) return res.status(400).json({ success: false, message: 'Choose one of the options on this quote.' });
    const patch = O.chosenVersionPatch(doc, letter, { by: req.user.name || req.user.email });
    const { createNextVersion } = require('./quotes');
    const out = await createNextVersion(doc, patch, {
      user: req.user,
      action: 'QUOTE_OPTION_CHOSEN',
      details: `Option ${letter} chosen on QUO-${g.token}-${P.versionOf(q)} by ${req.user.name || req.user.email}`
    });
    if (out.error) return res.status(out.status).json({ success: false, message: out.error });
    // The other options of the earlier version are closed
    await Booking.updateOne(
      { _id: doc._id },
      { $set: { options: doc.options.map((o) => ({ ...(o.toObject ? o.toObject() : o), closed: o.letter !== letter, chosen: o.letter === letter })), chosenOption: letter } }
    ).catch(() => {});
    const nb = out.booking;
    const ref = `QUO-${g.token}-${String(nb.quoteVersion || 2).padStart(3, '0')}`;
    // The Curator's side only says what the client chose; the desk's reply says what happens next
    await postToCurator(nb, { text: `My client selected option ${letter}${opt.aircraftName ? ` (${opt.aircraftName})` : ''}.`, user: req.user, fromCurator: true });
    await postToCurator(nb, {
      text: `Thank you. We are checking the availability of option ${letter}${opt.aircraftName ? ` (${opt.aircraftName})` : ''} with the operator. ${ref} holds this option only; the charter agreement follows once it is confirmed.`
    });
    await notifyDesk({
      curatorEmail: myEmail(req),
      event: 'option_chosen',
      title: `Recheck availability · ${ref} · option ${letter}`,
      message: `${req.user.name || req.user.email} chose option ${letter} (${opt.aircraftName || ''}). Recheck the aircraft, then send the agreement.`,
      entityId: ref,
      link: `/quotes/${P.quoteSlug(nb)}`,
      email: true
    });
    audit(req, 'curator_option_chosen', 'Quote', ref, { option: letter });
    return res.json({ success: true, data: { confirmedAt: nb.clientConfirmedAt, option: letter, ref, id: nb.id || String(nb._id) } });
  }

  doc.clientConfirmedAt = new Date();
  doc.clientConfirmedBy = req.user.name || req.user.email;
  doc.quoteStatus = 'client_confirmed';
  await doc.save();
  const ref = `QUO-${g.token}-${P.versionOf(q)}`;
  await postToCurator(doc, { text: `My client accepts quote ${ref}.`, user: req.user, fromCurator: true });
  await postToCurator(doc, { text: `Thank you. We are checking the availability of the aircraft on ${ref} with the operator; the charter agreement follows once it is confirmed.` });
  await notifyDesk({
    curatorEmail: myEmail(req),
    event: 'option_chosen',
    title: `Recheck availability · ${ref}`,
    message: `${req.user.name || req.user.email} confirmed ${ref}. Recheck the aircraft, then send the charter agreement.`,
    entityId: ref,
    link: `/quotes/${P.quoteSlug(q)}`,
    email: true
  });
  audit(req, 'curator_client_confirmed', 'Quote', ref, { ref });
  res.json({ success: true, data: { confirmedAt: doc.clientConfirmedAt } });
});

/** The signed charter agreement, uploaded by the Curator; the desk confirms it and books the trip. */
async function uploadSigned(req, res, g) {
  if (!g) return res.status(404).json({ success: false, message: 'Quote not found' });
  // A booking revision waits for the client's signature again (P2-6)
  if (!awaitingSignature(g)) return res.status(409).json({ success: false, message: 'This agreement is already signed.' });
  const q = g.latest;
  const doc = await Booking.findById(q._id);
  if (!doc) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (!doc.agreementSentAt) return res.status(409).json({ success: false, message: 'The desk has not sent the charter agreement for this quote yet.' });
  // A new upload replaces the Curator's own copy still waiting; an online signature by the client is kept
  if (doc.wetSignature && doc.wetSignature.uploadedAt && !doc.wetSignature.confirmedAt && doc.wetSignature.online) {
    return res.status(409).json({ success: false, message: 'Your client already signed this agreement online. The desk is confirming it to book the trip.' });
  }
  const b = req.body || {};
  const file = String(b.file || '');
  if (!/^data:(application\/pdf|image\/(png|jpeg));base64,/.test(file) || file.length > 8 * 1024 * 1024) {
    return res.status(400).json({ success: false, message: 'Upload the signed agreement as a PDF or image (up to 6 MB).' });
  }
  const signerName = String(b.signerName || '').trim();
  if (!signerName) return res.status(400).json({ success: false, message: 'Enter the name of the person who signed.' });
  doc.wetSignature = {
    uploadedAt: new Date(),
    uploadedBy: req.user.name || req.user.email,
    uploadedByRole: 'curator',
    fileName: String(b.fileName || 'signed-agreement.pdf').slice(0, 120),
    file,
    signerName,
    signerPosition: String(b.signerPosition || '').trim(),
    confirmedAt: null
  };
  await doc.save();
  const ref = `CA-${g.token}-${P.versionOf(q)}`;
  await postToCurator(doc, { text: `Signed charter agreement ${ref} uploaded (signed by ${signerName}). Please confirm it to book the trip.`, user: req.user, fromCurator: true });
  await notifyDesk({
    curatorEmail: myEmail(req),
    event: 'signed_copy',
    title: `Signed copy to confirm · ${ref}`,
    message: `${req.user.name || req.user.email} uploaded the signed ${ref}. Confirm it to book the trip.`,
    entityId: ref,
    link: `/quotes/${P.quoteSlug(q)}`
  });
  audit(req, 'curator_signed_agreement_uploaded', 'Quote', ref, { ref, signerName });
  res.status(201).json({ success: true, data: { ref, uploadedAt: doc.wetSignature.uploadedAt } });
}

// Send the client the online signing link for the charter agreement (by email from OrbAero, copy to the Curator's thread)
router.post('/quotes/:id/sign-link', async (req, res) => {
  const { groups } = await loadMine(req);
  const g = findGroup(groups, req.params.id);
  if (!g) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (!awaitingSignature(g)) return res.status(409).json({ success: false, message: 'This agreement is already signed.' });
  const doc = await Booking.findById(g.latest._id);
  if (!doc || !doc.agreementSentAt) return res.status(409).json({ success: false, message: 'The desk has not sent the charter agreement for this quote yet.' });
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, message: 'Enter the client\'s email address.' });
  const token = ensureSignToken(doc);
  const origin = String((req.body && req.body.origin) || process.env.FRONTEND_URL || '').replace(/\/$/, '');
  if (!/^https?:\/\//.test(origin)) return res.status(400).json({ success: false, message: 'The app address is missing; reload the page and try again.' });
  const ref = agreementNumber(doc);
  const url = `${origin}/sign/${encodeURIComponent(ref)}?k=${token}`;
  const signer = doc.authorisedOwnerName || (doc.client && doc.client.fullName) || '';
  const esc = (v) => String(v).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  const note = String((req.body && req.body.note) || '').trim().slice(0, 1000);
  const { sendEmail } = require('../services/emailService');
  let sent;
  try {
    sent = await sendEmail({
      to: email,
      subject: `Your charter agreement ${ref} · sign online`,
      text: `${signer ? `Dear ${signer},\n\n` : ''}${note ? `${note}\n\n` : ''}Your charter agreement ${ref} is ready. Read it and sign online here:\n${url}\n\nYou receive a one-time code by email to confirm your signature. Once you have signed, OrbAero confirms your booking.\n\n${req.user.name || ''}`,
      html: `${signer ? `<p>Dear ${esc(signer)},</p>` : ''}${note ? `<p>${esc(note).replace(/\n/g, '<br>')}</p>` : ''}<p>Your charter agreement <b>${esc(ref)}</b> is ready. Read it and sign online:</p><p><a href="${url}">${esc(url)}</a></p><p>You receive a one-time code by email to confirm your signature. Once you have signed, OrbAero confirms your booking.</p><p>${esc(req.user.name || '')}</p>`
    });
  } catch (err) {
    return res.status(502).json({ success: false, message: `The email could not be sent: ${(err && err.message) || 'mail service error'}. Copy the link and send it yourself.`, data: { url } });
  }
  if (sent && sent.success === false) return res.status(502).json({ success: false, message: `The email could not be sent: ${sent.message || sent.error || 'mail service error'}. Copy the link and send it yourself.`, data: { url } });
  doc.set('signLinkSentAt', new Date());
  doc.set('signLinkSentTo', email);
  if (doc.client && !doc.client.email) doc.set('client.email', email);
  await doc.save();
  await postToCurator(doc, { text: `Signing link for ${ref} emailed to ${email}.`, user: req.user, fromCurator: true }).catch(() => {});
  audit(req, 'curator_sign_link_sent', 'Quote', ref, { to: email });
  res.json({ success: true, data: { url, sentTo: email, sentAt: doc.get('signLinkSentAt') } });
});

router.post('/quotes/:id/signed-agreement', async (req, res) => {
  const { groups } = await loadMine(req);
  return uploadSigned(req, res, findGroup(groups, req.params.id));
});

router.post('/requests/:id/signed-agreement', async (req, res) => {
  const { requests, groups } = await loadMine(req);
  const id = String(req.params.id);
  const r = requests.find((x) => [x.id, x.requestNumber, String(x._id)].filter(Boolean).map(String).includes(id));
  if (!r) return res.status(404).json({ success: false, message: 'Request not found' });
  const g = groups.find((x) => !x.booked && P.requestForGroup(x, requests) === r);
  return uploadSigned(req, res, g || null);
});

router.post('/quotes/:id/change', async (req, res) => {
  const text = String((req.body && req.body.message) || '').trim();
  if (!text) return res.status(400).json({ success: false, message: 'Say what should change.' });
  const { requests, bookings, groups } = await loadMine(req);
  const g = findGroup(groups, req.params.id);
  if (!g) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (g.booked) return res.status(409).json({ success: false, code: 'SIGNED', message: 'The contract is signed. Message the desk about changes to the trip.' });
  const q = g.versions.find((v) => matchesId(v, req.params.id)) || g.latest;
  const ref = `QUO-${g.token}-${P.versionOf(q)}`;
  const r = P.requestForGroup(g, requests);
  const used = Array.isArray(r && r.changeRequests) ? r.changeRequests.length : Array.isArray(q.changeRequests) ? q.changeRequests.length : 0;
  if (used >= 2) {
    return res.status(409).json({
      success: false,
      code: 'NEW_REQUEST_NEEDED',
      message: 'Two changes per request are free before signing. A third change is a new request.'
    });
  }
  const entry = { text: text.slice(0, 2000), quoteRef: ref, at: new Date(), by: req.user.name || req.user.email };
  if (r) await AgentRequest.updateOne({ _id: r._id }, { $push: { changeRequests: entry } });
  else await Booking.updateOne({ _id: q._id }, { $push: { changeRequests: entry } });
  // The quote shows "Change requested" until a revised version is sent (P2-3)
  await Booking.updateOne({ _id: q._id }, { $set: { changeRequestedAt: entry.at, changeRequestText: entry.text } }).catch(() => {});
  await tellDesk(req, r, `Change requested on ${ref}: ${entry.text}`);
  notifyDesk({
    curatorEmail: myEmail(req),
    event: 'change_requested',
    title: `Change requested · ${ref}`,
    message: entry.text.slice(0, 200),
    entityId: ref,
    link: `/quotes/${P.quoteSlug(q)}`
  }).catch(() => {});

  const user = await User.findById(req.userId);
  if (user) {
    const config = await getConfig();
    P.syncTokens(user, config, { requests, bookings });
    P.pushTx(user, { type: 'debit', amount: 0, bucket: 'none', movement: `Revision ${used + 1} of 2 (free)`, tripRef: ref });
    user.markModified('tokenTransactions');
    await user.save();
  }
  audit(req, 'curator_change_requested', 'Quote', ref, { text: entry.text });
  res.status(201).json({ success: true, data: { changesUsed: used + 1, freeChangesLeft: Math.max(0, 1 - used) } });
});

/* ─────────────────────────── earnings ─────────────────────────── */

/** Earnings (build pack §7 F13, §9): payouts and their status; "with the MD" = ready or authorised. */
router.get('/earnings', async (req, res) => {
  const { groups } = await loadMine(req);
  const now = Date.now();
  const year = new Date().getUTCFullYear();
  const rows = groups
    .filter((g) => g.booked)
    .map((g) => payoutOf(g.booked, now))
    .filter(Boolean)
    .map((p) => ({
      id: p.id,
      trip: p.trip,
      token: p.token,
      client: p.client,
      amount: p.amount,
      currency: p.currency,
      lastFlight: p.lastFlight,
      status: p.status,
      statusLabel: PAYOUT_LABEL[p.status] || p.status,
      reason: p.status === 'blocked' ? 'Waiting for the client to pay in full' : p.reason,
      paidAt: p.paidAt,
      authorisedAt: p.authorisedAt
    }))
    .sort((a, b) => new Date(b.lastFlight || 0) - new Date(a.lastFlight || 0));
  const sum = (list) => Math.round(list.reduce((n, r) => n + r.amount, 0) * 100) / 100;
  res.json({
    success: true,
    data: {
      rows,
      totals: {
        earnedThisYear: sum(rows.filter((r) => r.status !== 'cancelled' && r.lastFlight && new Date(r.lastFlight).getUTCFullYear() === year && new Date(r.lastFlight).getTime() <= now)),
        withTheMd: sum(rows.filter((r) => r.status === 'ready' || r.status === 'authorised')),
        paidOut: sum(rows.filter((r) => r.status === 'paid')),
        upcoming: sum(rows.filter((r) => r.status === 'not_due' || r.status === 'blocked'))
      },
      currency: (rows[0] && rows[0].currency) || 'EUR'
    }
  });
});

/**
 * Payout statement PO-{trip}: the desk price and your mark-up per item, and how they changed by version.
 * Only booked versions count towards the payout; quotes before the booking are listed for reference.
 */
router.get('/earnings/:token/statement', async (req, res) => {
  const { groups } = await loadMine(req);
  const token = String(req.params.token || '').replace(/^(TRI|QUO|PO)-/i, '');
  const g = groups.find((x) => x.token === token);
  if (!g || !g.booked) return res.status(404).json({ success: false, message: 'No booked trip with that reference' });
  const payout = payoutOf(g.booked, Date.now());
  let prev = null;
  const versions = g.versions
    .filter((v) => P.isBooked(v) && !(v.isCancelled && v !== g.booked))
    .map((v) => {
      const c = P.commissionOf(v);
      const pricing = v.pricing || {};
      // Desk price = client price before the Curator's mark-up, taxes outside (sum of the breakdown when saved)
      const bd = Array.isArray(c.breakdown) ? c.breakdown : [];
      const desk = bd.length ? P.round2(bd.reduce((a, r) => a + (Number(r.desk) || 0), 0)) : P.round2(c.net - (Number(pricing.vatAmount) || 0));
      const row = {
        version: P.versionOf(v),
        label: `-${P.pad3(P.versionNumber(v))}`,
        at: v.revisedAt || v.updatedAt || v.createdAt || null,
        reason: v.revisionReason || v.changeReason || '',
        clientPrice: c.clientPrice,
        deskPrice: desk,
        markup: c.amount,
        change: prev ? P.round2(c.amount - prev.amount) : null,
        currency: c.currency,
        breakdown: c.breakdown || []
      };
      prev = c;
      return row;
    });
  const last = versions[versions.length - 1] || null;
  res.json({
    success: true,
    data: {
      number: `PO-${token}`,
      trip: `TRI-${token}`,
      token,
      client: P.clientName ? P.clientName(g.booked) : '',
      curator: req.user.name || req.user.email,
      tier: await (async () => {
        try {
          const user = await User.findById(req.userId).lean();
          return P.tierOf(user || {}, await getConfig()).tier || '';
        } catch (_) {
          return '';
        }
      })(),
      lastFlight: payout ? payout.lastFlight : null,
      readyAt: payout ? payout.readyAt : null,
      authorisedAt: payout ? payout.authorisedAt : null,
      authorisedBy: payout ? payout.authorisedBy : '',
      bankRef: payout ? payout.bankRef : '',
      currency: (last && last.currency) || 'EUR',
      amount: payout ? payout.amount : last ? last.markup : 0,
      status: payout ? payout.status : 'not_due',
      statusLabel: payout ? PAYOUT_LABEL[payout.status] || payout.status : '',
      reason: payout ? payout.reason : '',
      paidAt: payout ? payout.paidAt : null,
      versions
    }
  });
});

/* ─────────────────────────── trips ─────────────────────────── */

router.get('/trips', async (req, res) => {
  const { groups, requests } = await loadMine(req);
  const contactIds = [];
  groups.forEach((g) => g.booked && ((P.liveLegs(g.booked)[0] || {}).passengers || []).forEach((p) => p.contactId && contactIds.push(String(p.contactId))));
  const contacts = contactIds.length ? await Contact.find({ $or: [{ id: { $in: contactIds } }, { _id: { $in: contactIds.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } }] }).lean() : [];
  const rows = groups
    .filter((g) => g.booked)
    .map((g) => {
      const b = g.booked;
      // Older trips without a written ledger: work it out on a copy, so the list shows the same balance as the trip
      const lb = (b.invoices || []).length ? b : (() => {
        const copy = JSON.parse(JSON.stringify(b));
        ensureLedger(copy);
        return copy;
      })();
      const ledger = computeLedger(lb);
      const hasInvoices = (lb.invoices || []).length > 0;
      const openNow = hasInvoices ? Math.max(0, P.round2(ledger.totals.openBalance)) : null;
      const missing = P.passengersOf(b, contacts).filter((p) => !p.complete).length;
      const st = String(b.status || '').toLowerCase();
      return {
        token: g.token,
        ref: docRef('TRI', g.token, ''),
        title: P.cityRoute(b),
        client: P.clientName(b),
        route: P.icaoRoute(b),
        flight: P.dayLabel(P.firstDeparture(b)),
        flightAt: P.firstDeparture(b),
        // One balance (P1-6): "Paid" only when the ledger has nothing open
        status:
          b.isCancelled || st === 'cancelled' || b.tripCancellation
            ? 'Cancelled'
            : ['completed', 'flown'].includes(st)
              ? 'Flown'
              : hasInvoices && openNow <= 0.005
                ? 'Paid'
                : 'Booked',
        price: P.round2(b.pricing && b.pricing.totalFlightPrice),
        currency: (b.pricing && b.pricing.currency) || 'EUR',
        open: openNow,
        missingPassports: b.tripCancellation || String(b.status || '').toLowerCase() === 'cancelled' ? 0 : missing,
        ...(() => {
          const r = P.requestForGroup(g, requests);
          return r ? { threadKey: requestKey(r), unread: unreadOf(r.messages) } : { threadKey: `TRI-${g.token}`, unread: unreadOf(threadVersion(g).curatorMessages) };
        })()
      };
    })
    .sort((a, b) => new Date(b.flightAt || 0) - new Date(a.flightAt || 0));
  res.json({ success: true, data: rows });
});

async function tripDoc(req, res) {
  const { requests, groups } = await loadMine(req);
  const g = findGroup(groups, req.params.id);
  if (!g) {
    res.status(404).json({ success: false, message: 'Trip not found' });
    return null;
  }
  const main = g.booked || g.latest;
  const doc = await Booking.findById(main._id);
  if (!doc) {
    res.status(404).json({ success: false, message: 'Trip not found' });
    return null;
  }
  return { g, doc, request: P.requestForGroup(g, requests), groups };
}

/** Passengers known under the trip's client account: on the Curator's own trips, and saved in Contacts under it. */
async function knownPassengersFor(b, groups) {
  try {
    const bookings = (groups || []).flatMap((x) => x.versions || []);
    const mine = bookings.filter((x) => LP.sameAccount(b, x));
    const ids = [...new Set(mine.flatMap((x) => (x.legs || []).flatMap((l) => ((l && l.passengers) || []).map((p) => String((p && p.contactId) || '')))).filter(Boolean))];
    const esc = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const or = [];
    if (ids.length) or.push({ id: { $in: ids } }, { _id: { $in: ids.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } });
    if (b.accountNumber) or.push({ associatedAccountId: b.accountNumber });
    if (b.client && b.client.companyName) or.push({ associatedAccountName: new RegExp(`^${esc(String(b.client.companyName).trim())}$`, 'i') });
    const contacts = or.length ? await Contact.find({ $or: or, isDeleted: { $ne: true } }).limit(300).lean() : [];
    return LP.known(b, mine, contacts);
  } catch {
    return [];
  }
}

const INVOICE_STATUS = (inv) => {
  if (inv.replacedBy) return { text: `Replaced by ${inv.replacedBy}`, tone: 'grey' };
  if (inv.status === 'paid') return { text: 'Paid', tone: 'green' };
  if (inv.status === 'credited') return { text: 'Credited', tone: 'grey' };
  if (inv.status === 'proof_uploaded') return { text: 'Proof uploaded · desk confirming', tone: 'amber' };
  const due = inv.dueDate ? ` · due ${P.dayLabel(inv.dueDate)}` : '';
  if (inv.status === 'overdue') return { text: `Overdue${due}`, tone: 'red' };
  if (inv.status === 'part_paid') return { text: `Part paid${due}`, tone: 'amber' };
  return { text: `Open${due}`, tone: 'amber' };
};

router.get('/trips/:id', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc, request, groups } = found;
  if (P.isBooked(doc) && ensureLedger(doc)) await doc.save();
  const b = doc.toObject();
  const ledger = computeLedger(b);
  const c = P.commissionOf(b);
  const contactIds = [...new Set(P.liveLegs(b).flatMap((l) => (l.passengers || []).map((p) => String(p.contactId || ''))).filter(Boolean))];
  const contacts = contactIds.length ? await Contact.find({ $or: [{ id: { $in: contactIds } }, { _id: { $in: contactIds.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } }] }).lean() : [];
  const passengers = P.passengersOf(b, contacts);
  const missing = passengers.filter((p) => !p.complete).length;
  const v = P.versionOf(b);
  const currency = (b.pricing && b.pricing.currency) || 'EUR';

  const invoices = ledger.invoices
    .filter((i) => !['combined', 'void'].includes(i.status))
    .map((i) => {
      const what = i.kind === 'charter' || /^charter/i.test(i.line || '') ? 'charter' : String(i.line || i.purpose || 'invoice').replace(/^Additional service · /i, '').split(' · ')[0].toLowerCase();
      return {
        number: i.number,
        label: i.kind === 'charter' ? 'charter' : `${what} ${P.money(i.amount, currency)}`,
        amount: i.amount,
        open: i.open,
        dueAt: i.dueDate || null,
        status: INVOICE_STATUS(i)
      };
    });

  // Documents of the current version only (build pack §15 #12): its quote, ONE charter agreement row (the
  // signed copy when there is one), every invoice and credit note, the brief
  const documents = [];
  // Every issued document of the trip (P1-7, P1-9): the quote that was signed, every signed agreement (they are
  // the contract and never drop out), a revised agreement still to sign, invoices, credit notes, the balance
  // statement and the flight brief once issued. Drafts never.
  const idOf = (x) => x.id || String(x._id);
  const isSignedVersion = (x) =>
    Boolean((x.contractSignature && x.contractSignature.signedAt) || (x.wetSignature && x.wetSignature.confirmedAt) || (Array.isArray(x.signedDocuments) && x.signedDocuments.some((f) => f && f.kind === 'agreement')));
  const versionsAll = (g.versions || []).filter((x) => x && !x.isDeleted && !x.isDraft);
  const signedVersions = versionsAll.filter(isSignedVersion);
  const quoteVersion = signedVersions[0] || versionsAll.filter((x) => !P.isBooked(x) || isSignedVersion(x)).slice(-1)[0] || b;
  documents.push({ label: 'Quote', ref: docRef('QUO', g.token, P.versionOf(quoteVersion)), bookingId: idOf(quoteVersion), docType: 'quotation', ready: true });
  const signedFilesForRow = Array.isArray(b.signedDocuments) ? b.signedDocuments : [];
  signedVersions.forEach((x) => {
    const files = Array.isArray(x.signedDocuments) ? x.signedDocuments : [];
    const kind = files.some((f) => f.kind === 'agreement') ? 'agreement' : x.wetSignature && x.wetSignature.file ? 'signed_upload' : '';
    const how = x.wetSignature && x.wetSignature.confirmedAt && !(x.contractSignature && x.contractSignature.method === 'online') ? 'signed by hand' : 'signed';
    documents.push(
      kind
        ? { label: `Charter agreement · ${how}`, ref: docRef('CA', g.token, P.versionOf(x)), bookingId: idOf(x), file: kind, ready: true }
        : { label: `Charter agreement · ${how}`, ref: docRef('CA', g.token, P.versionOf(x)), bookingId: idOf(x), docType: 'charter_agreement', ready: true }
    );
  });
  if (!P.isBooked(b) && b.agreementSentAt && !isSignedVersion(b)) {
    // Opened before the desk confirmed the signed copy: the agreement waiting for signature still shows
    documents.push({ label: 'Charter agreement · to sign', ref: docRef('CA', g.token, v), bookingId: idOf(b), docType: 'charter_agreement', ready: true });
  }
  if (P.isBooked(b) && !isSignedVersion(b)) {
    documents.push({
      label: signedVersions.length ? 'Charter agreement · revised · to sign' : 'Charter agreement',
      ref: docRef('CA', g.token, v),
      bookingId: idOf(b),
      docType: 'charter_agreement',
      ready: true
    });
  }
  ledger.invoices
    .filter((i) => !['combined', 'void'].includes(i.status))
    .forEach((i) => {
      const m = String(i.number).match(/^INV-([A-Z0-9]+)-(\d{3}-\d+)$/i);
      // Which invoice: what it is for and its amount (charter, an added service, a remainder…)
      const forWhat = String(i.line || (i.kind === 'charter' ? 'Charter' : i.purpose || '')).split(' · ')[0].trim();
      documents.push({
        label: `Invoice${forWhat ? ` · ${forWhat}` : ''}${i.kind === 'revised_total' ? ' · revised total' : ''} · ${P.money(i.amount, ledger.currency || currency)}${i.replacedBy ? ` · replaced by ${i.replacedBy}` : ''}`,
        ref: m ? { prefix: 'INV', token: m[1], suffix: `-${m[2]}` } : { prefix: '', token: i.number, suffix: '' },
        bookingId: b.id || String(b._id),
        docType: 'invoice',
        invoice: { number: i.number, amount: i.amount, line: i.line || '' },
        ready: true
      });
    });
  (b.creditNotes || [])
    // Only credit notes the desk has sent (older ones without the flag count as sent)
    .filter((n) => curatorSeesCreditNote(n, b))
    .forEach((n) => {
      const m = String(n.number).match(/^CN-([A-Z0-9]+)-(\d{3}-\d+)$/i);
      documents.push({
        label: 'Credit note',
        ref: m ? { prefix: 'CN', token: m[1], suffix: `-${m[2]}` } : { prefix: '', token: n.number, suffix: '' },
        bookingId: b.id || String(b._id),
        docType: 'credit_note',
        creditNote: { number: n.number, amount: n.amount, against: n.against, reasonCategory: n.reasonCategory, issuedAt: n.issuedAt },
        ready: true
      });
    });
  // The consolidated credit note, once the desk has sent it
  if (b.creditNoteSummary && b.creditNoteSummary.sharedAt) {
    const cnCount = (b.creditNotes || []).filter((n) => curatorSeesCreditNote(n, b)).length;
    documents.push({
      label: `Credit notes · consolidated${cnCount ? ` (${cnCount})` : ''}`,
      ref: docRef('CNS', g.token, v),
      bookingId: b.id || String(b._id),
      docType: 'credit_note_summary',
      ready: true
    });
  }
  if (ledger.invoices.length) {
    documents.push({ label: 'Balance statement', ref: docRef('BS', g.token, v), bookingId: idOf(b), docType: 'balance_statement', ready: true });
  }
  if (b.lastBriefIssuedAt) documents.push({ label: 'Flight brief', ref: docRef('FB', g.token, v), bookingId: idOf(b), docType: 'flight_brief', ready: true });
  // The signature certificate of the online signing
  void signedFilesForRow;
  signedVersions
    .filter((x) => Array.isArray(x.signedDocuments) && x.signedDocuments.some((f) => f && f.kind === 'certificate'))
    .forEach((x) => documents.push({ label: `Signature certificate · -${P.versionOf(x)}`, ref: null, bookingId: idOf(x), file: 'certificate', ready: true }));

  const ac = b.aircraft || {};
  const st = String(b.status || '').toLowerCase();
  // Document timeline (OrbAero app screen 12): stage, state, and older versions marked as replaced
  const STAGE_OF = { quotation: 'quote', charter_agreement: 'agreement', invoice: 'payment', credit_note: 'payment', credit_note_summary: 'payment', balance_statement: 'payment', flight_brief: 'before-flight' };
  const baseRef = (d) => (d.ref ? `${d.ref.prefix}-${d.ref.token}` : '');
  documents.forEach((d) => {
    d.stage = d.file ? 'agreement' : STAGE_OF[d.docType] || 'after-flight';
    if (d.docType === 'invoice' && d.invoice) {
      const li = ledger.invoices.find((x) => x.number === d.invoice.number);
      if (li && li.replacedBy) {
        d.status = 'replaced';
        d.supersededBy = li.replacedBy;
        d.reason = 'Replaced after a revision';
      } else d.status = li && li.open > 0.005 ? 'open' : 'paid';
    } else if (d.file === 'certificate') d.status = 'signed';
    else d.status = /to sign/.test(d.label) ? 'to_sign' : /signed/.test(d.label) ? 'signed' : 'current';
  });
  // Older agreement versions: the newest one is current, the others are replaced by it
  const agreements = documents.filter((d) => d.stage === 'agreement' && d.ref && d.ref.prefix === 'CA');
  const newestSigned = agreements.filter((d) => d.status === 'signed').slice(-1)[0];
  agreements.forEach((d) => {
    const newer = newestSigned;
    if (!d.supersededBy && newer && newer !== d && agreements.indexOf(d) < agreements.indexOf(newer)) {
      d.supersededBy = `${baseRef(newer)}${newer.ref.suffix || ''}`;
      d.reason = d.reason || 'Revised agreement';
      if (d.status === 'signed') d.status = 'signed_replaced';
    }
  });
  // Commission statement: the Curator's own document, never shared with the client
  if (P.isBooked(b) && c && c.amount) {
    documents.push({ label: 'Commission statement', ref: docRef('CS', g.token, v), bookingId: idOf(b), docType: 'commission_statement', ready: true, stage: 'curator', status: 'current', curatorOnly: true });
  }
  // Client contact for WhatsApp-first sharing (the client record has the WhatsApp number)
  const clientRec = await Client.findOne(
    b.accountNumber || (b.client && b.client.accountNumber)
      ? { accountNumber: b.accountNumber || b.client.accountNumber }
      : { email: String((b.client && b.client.email) || '__none__').toLowerCase() }
  )
    .select('whatsapp phone email fullName companyName')
    .lean()
    .catch(() => null);
  const tail = ac.registration || ac.aircraftRegistration || (P.liveLegs(b).map((l) => l.aircraft && l.aircraft.registration).find(Boolean)) || '';
  const tripNo = b.tripNumber || '';
  // Passport photos sent from the app (Scan passport) and what the desk made of them; never the image itself
  const passportScans = await PassportScan.find({ $or: [{ tripToken: g.token }, { bookingId: { $in: versionsAll.map((x) => x._id).filter(Boolean) } }] })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean()
    .then((list) =>
      list.map((x) => ({
        id: String(x._id),
        personKey: x.personKey || '',
        personName: x.personName || '',
        fileName: x.fileName || 'passport.jpg',
        status: x.status || 'new',
        note: x.note || '',
        verifiedAt: x.verifiedAt || null,
        createdAt: x.createdAt
      }))
    )
    .catch(() => []);
  const watch = tail
    ? await FlightWatch.findOne({ $or: [{ tripNumber: tripNo }, { tripNumber: tripNo.replace(/^TRI-/i, '') }, { tripNumber: { $regex: `^${g.token}` } }, { bookingId: b.id || '' }] })
        .lean()
        .catch(() => null)
    : null;
  res.json({
    success: true,
    data: {
      token: g.token,
      bookingId: b.id || String(b._id),
      mongoId: String(b._id),
      threadKey: request ? requestKey(request) : `TRI-${g.token}`,
      ref: docRef('TRI', g.token, ''),
      title: P.cityRoute(b),
      sub: [P.clientName(b), departureText(b), P.aircraftText(P.optionLegsView(b, null)) || ac.model || ac.name || '', P.paxOf(b) ? `${P.paxOf(b)} pax` : ''].filter(Boolean),
      // Cancellation: the Curator's request (with reason) and, once the desk confirmed, the result
      cancellation: {
        request: b.cancellationRequest || null,
        cancelled: b.tripCancellation
          ? {
              at: b.tripCancellation.at,
              reason: b.tripCancellation.reason,
              feePct: b.tripCancellation.feePct,
              fee: b.tripCancellation.fee,
              refund: b.tripCancellation.refund
            }
          : null
      },
      badges: {
        contract: P.isBooked(b) ? 'signed' : 'awaiting',
        open: ledger.totals.openBalance > 0.005 ? P.round2(ledger.totals.openBalance) : 0,
        missingPassports: b.tripCancellation || String(b.status || '').toLowerCase() === 'cancelled' ? 0 : missing,
        cancelled: Boolean(b.isCancelled || st === 'cancelled')
      },
      currency,
      invoices,
      canUploadProof: invoices.some((i) => i.open > 0 && i.status.text.startsWith('Open')) || invoices.some((i) => i.open > 0 && /Overdue|Part paid/.test(i.status.text)),
      passengers,
      documents,
      commission: { pct: c.pct, amount: c.amount, currency, note: 'Paid 1 week after the flight', breakdown: c.breakdown || null },
      // Passengers per leg (client change 8): booked seats, who flies which leg, what is missing
      paxLegs: LP.view(b, contacts),
      passportScans,
      // Passengers known under the client's account, to pick when adding a passenger
      knownPassengers: await knownPassengersFor(b, groups),
      // Flights card (prototype): one row per live leg, local times
      legs: P.liveLegs(b).map((l) => ({
        from: (l.origin && (l.origin.icao || l.origin.iata)) || '',
        to: (l.destination && (l.destination.icao || l.destination.iata)) || '',
        date: l.flightDate || '',
        departs: l.departureTimeLocal || '',
        arrives: l.arrivalTimeLocal || ''
      })),
      // Client trip page card (build pack §7 F12): the Curator authorises it
      clientLink: P.isBooked(b) ? CL.linkState(b) : null,
      // OrbAero app: ticket card, WhatsApp-first sharing, flight watch
      client: P.clientName(b),
      clientEmail: (b.client && b.client.email) || (clientRec && clientRec.email) || '',
      clientWhatsapp: (clientRec && (clientRec.whatsapp || clientRec.phone)) || (b.client && (b.client.whatsapp || b.client.phone)) || '',
      aircraft: ac.model || ac.name || ac.type || P.aircraftText(P.optionLegsView(b, null)) || '',
      tailNumber: tail,
      flightWatch: watch
        ? { status: watch.status, label: watch.statusLabel || '', remaining: watch.status === 'landed' ? '' : watch.nowDescription || '', delayMinutes: watch.delayMinutes || 0 }
        : tail
          ? { status: 'scheduled', label: 'Watching from 24 h before departure', remaining: '' }
          : null
    }
  });
});

/** Curator asks for a change after booking (build pack §7 F10): task on the desk + message tagged TRI-…. */
router.post('/trips/:id/change', async (req, res) => {
  const text = String((req.body && req.body.message) || '').trim();
  if (!text) return res.status(400).json({ success: false, message: 'Say what should change.' });
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc, request } = found;
  if (!P.isBooked(doc) || doc.isCancelled) return res.status(409).json({ success: false, message: 'This trip is not booked.' });
  const entry = { text: text.slice(0, 2000), tripRef: `TRI-${g.token}`, at: new Date(), by: req.user.name || req.user.email };
  await Booking.updateOne({ _id: doc._id }, { $push: { changeRequests: entry } });
  const t = request
    ? { kind: 'request', doc: await AgentRequest.findById(request._id), ref: docRef('TRI', g.token, '') }
    : { kind: 'trip', doc, ref: docRef('TRI', g.token, '') };
  if (t.doc) await postFromCurator(req, t, `Change on booked trip TRI-${g.token}: ${entry.text}`).catch(() => {});
  notifyDesk({
    curatorEmail: myEmail(req),
    event: 'trip_change_requested',
    entityId: `TRI-${g.token}`,
    title: `Change on booked trip · TRI-${g.token}`,
    message: entry.text.slice(0, 200),
    link: `/bookings/${encodeURIComponent(doc.id || doc._id)}/revise`
  }).catch(() => {});
  audit(req, 'curator_trip_change_requested', 'Booking', `TRI-${g.token}`, { text: entry.text });
  res.status(201).json({ success: true });
});

/** Client trip page: authorise and send to the client, with or without prices (build pack §7 F12). */
// Preview of the client trip page for the Curator, before or after authorising it
router.get('/trips/:id/client-preview', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { doc } = found;
  if (!P.isBooked(doc) || doc.isCancelled) return res.status(409).json({ success: false, message: 'The client trip page exists once the trip is booked.' });
  const b = doc.toObject();
  if (req.query.prices !== undefined) b.clientLink = { ...(b.clientLink || {}), showPrices: req.query.prices === '1' };
  const settings = await getSettings().catch(() => ({}));
  const me = await User.findOne({ email: myEmail(req) }).select('name email phone').lean();
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await CL.publicView(b, { company: settings.company || {}, curator: me }) });
});

router.post('/trips/:id/client-link', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc } = found;
  if (!P.isBooked(doc) || doc.isCancelled) return res.status(409).json({ success: false, message: 'The client trip page exists once the trip is booked.' });
  const body = req.body || {};
  const state = CL.share(doc, { by: req.user.name || req.user.email, role: 'curator', showPrices: Boolean(body.showPrices), origin: body.origin });
  await doc.save();
  const clientEmail = doc.client && doc.client.email;
  let emailed = false;
  if (clientEmail && state.url) {
    try {
      const { sendEmail } = require('../services/emailService');
      const sent = await sendEmail({
        to: clientEmail,
        subject: `Your trip TRI-${g.token}`,
        html: `<p>Your trip page is ready: <a href="${state.url}">${state.url}</a></p><p>Flight times, where to be and when, passengers and documents, kept up to date until 7 days after your last flight.</p>`,
        text: `Your trip page: ${state.url}`
      });
      emailed = Boolean(sent && sent.success);
    } catch {
      emailed = false;
    }
  }
  notifyDesk({
    curatorEmail: myEmail(req),
    event: 'client_page_shared',
    entityId: `TRI-${g.token}`,
    title: `Client trip page shared · TRI-${g.token}`,
    message: `${req.user.name || req.user.email} authorised the client trip page${state.showPrices ? ' with prices' : ' without prices'}.`,
    link: `/trips/${g.token}/documents`,
    priority: 'low'
  }).catch(() => {});
  audit(req, 'client_link_shared', 'Booking', `TRI-${g.token}`, { showPrices: state.showPrices, emailed });
  res.json({ success: true, data: { ...state, emailed } });
});

router.delete('/trips/:id/client-link', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc } = found;
  const state = CL.revoke(doc, req.user.name || req.user.email);
  await doc.save();
  audit(req, 'client_link_revoked', 'Booking', `TRI-${g.token}`, {});
  res.json({ success: true, data: state });
});

router.get('/trips/:id/files/:kind', async (req, res) => {
  const { groups } = await loadMine(req);
  const g = findGroup(groups, req.params.id);
  if (!g) return res.status(404).json({ success: false, message: 'Not found' });
  const v = g.versions.find((x) => matchesId(x, req.params.id)) || g.booked || g.latest;
  const doc = await Booking.findById(v._id).select('signedDocuments wetSignature').lean();
  if (!doc) return res.status(404).json({ success: false, message: 'Not found' });
  const kind = String(req.params.kind);
  if (kind === 'signed_upload') {
    const w = doc.wetSignature || {};
    if (!w.file) return res.status(404).json({ success: false, message: 'No signed copy was uploaded.' });
    return res.json({ success: true, data: { fileName: w.fileName || 'signed-agreement.pdf', dataUrl: w.file } });
  }
  const f = (Array.isArray(doc.signedDocuments) ? doc.signedDocuments : []).find((x) => x.kind === kind);
  if (!f) return res.status(404).json({ success: false, message: 'This file is not ready yet.' });
  res.json({ success: true, data: { fileName: f.fileName, dataUrl: f.dataUrl } });
});

router.post('/trips/:id/proof', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc, request } = found;
  if (ensureLedger(doc)) await doc.save();
  const ledger = computeLedger(doc.toObject());
  const wanted = String((req.body && req.body.invoiceNumber) || '');
  const inv =
    ledger.invoices.find((i) => i.number === wanted && i.open > 0) ||
    ledger.invoices.find((i) => i.open > 0 && !['combined', 'void', 'proof_uploaded'].includes(i.status));
  if (!inv) return res.status(400).json({ success: false, message: 'Nothing is open on this trip.' });
  const proofUrl = typeof req.body.proofUrl === 'string' && req.body.proofUrl.length < 6 * 1024 * 1024 ? req.body.proofUrl : '';
  if (!proofUrl) return res.status(400).json({ success: false, message: 'Attach the transfer confirmation (PDF or image, up to 4 MB).' });
  doc.payments = [
    ...(doc.payments || []),
    {
      id: `pay-${crypto.randomUUID()}`,
      invoiceNumber: inv.number,
      amount: inv.open,
      method: 'bank_transfer',
      provider: '',
      reference: String(req.body.reference || '').slice(0, 120),
      proofName: String(req.body.proofName || 'proof').slice(0, 120),
      proofUrl,
      payerName: P.clientName(doc),
      uploadedBy: req.user.name || req.user.email,
      status: 'proof_uploaded',
      receivedAt: null,
      createdAt: new Date().toISOString()
    }
  ];
  doc.markModified('payments');
  await doc.save();
  await tellDesk(req, request, `Transfer proof uploaded for ${inv.number} (TRI-${g.token}). Please confirm when the money arrives.`);
  audit(req, 'curator_payment_proof', 'Booking', doc.id || doc._id, { invoice: inv.number });
  res.status(201).json({ success: true, data: { invoiceNumber: inv.number } });
});

// Passengers per leg: names, details and ticks. Saved on the current version and logged (no new version);
// seat counts change only through a revision by the desk.
router.put('/trips/:id/passengers', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc, request } = found;
  if (!P.isBooked(doc) || doc.isCancelled) return res.status(409).json({ success: false, message: 'Passengers are added once the trip is booked.' });
  const legCount = (doc.legs || []).filter((l) => l && !l.isCancelled).length;
  const people = LP.sanitise(req.body && req.body.people, legCount);
  LP.apply(doc, people);
  const what = String((req.body && req.body.what) || 'Passengers updated').slice(0, 200);
  const acts = Array.isArray(doc.itineraryActivity) ? doc.itineraryActivity : [];
  doc.itineraryActivity = [{ id: crypto.randomUUID(), at: new Date().toISOString(), by: `${req.user.name || req.user.email} (Curator)`, text: `${what} · logged, version stays` }, ...acts].slice(0, 200);
  doc.markModified('itineraryActivity');
  await doc.save();
  audit(req, 'curator_passengers_updated', 'Booking', doc.id || doc._id, { trip: `TRI-${g.token}`, what });
  const ids = [...new Set(P.liveLegs(doc.toObject()).flatMap((l) => (l.passengers || []).map((p) => String(p.contactId || ''))).filter(Boolean))];
  const contacts = ids.length ? await Contact.find({ $or: [{ id: { $in: ids } }, { _id: { $in: ids.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } }] }).lean().catch(() => []) : [];
  res.json({ success: true, data: LP.view(doc.toObject(), contacts) });
});

router.post('/trips/:id/passports', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc, request } = found;
  const updates = (Array.isArray(req.body && req.body.passengers) ? req.body.passengers : []).filter((p) => p && String(p.passportNumber || '').trim());
  if (!updates.length) return res.status(400).json({ success: false, message: 'Fill in at least one passport number.' });
  const apply = (p) => {
    const u = updates.find((x) => (x.id && String(x.id) === String(p.id || p.contactId)) || (x.name && String(x.name).trim() === String(p.fullName || '').trim()));
    if (!u) return p;
    return {
      ...p,
      passportNumber: String(u.passportNumber).trim().slice(0, 40),
      nationality: String(u.nationality || p.nationality || '').slice(0, 60),
      passportExpiry: String(u.passportExpiry || p.passportExpiry || '').slice(0, 20),
      dateOfBirth: String(u.dateOfBirth || p.dateOfBirth || '').slice(0, 20),
      documentType: 'Passport'
    };
  };
  const legs = (doc.legs || []).map((l) => {
    const leg = typeof l.toObject === 'function' ? l.toObject() : l;
    return { ...leg, passengers: (leg.passengers || []).map(apply) };
  });
  doc.legs = legs;
  if (Array.isArray(doc.passengers) && doc.passengers.length) doc.passengers = doc.passengers.map((p) => apply(typeof p.toObject === 'function' ? p.toObject() : p));
  doc.markModified('legs');
  doc.markModified('passengers');
  await doc.save();
  // Keep the saved contacts up to date too
  const firstLeg = (legs.find((l) => !l.isCancelled) || legs[0] || {}).passengers || [];
  for (const p of firstLeg) {
    if (!p.contactId || !p.passportNumber) continue;
    const q = /^[a-f0-9]{24}$/i.test(String(p.contactId)) ? { $or: [{ id: p.contactId }, { _id: p.contactId }] } : { id: p.contactId };
    await Contact.updateOne(q, {
      $set: {
        'passportDetails.passportNumber': p.passportNumber,
        'passportDetails.nationality': p.nationality || '',
        'passportDetails.expirationDate': p.passportExpiry || ''
      }
    }).catch(() => {});
  }
  await tellDesk(req, request, `Passport details sent for ${updates.length} passenger${updates.length === 1 ? '' : 's'} on TRI-${g.token}.`);
  audit(req, 'curator_passports_sent', 'Booking', doc.id || doc._id, { count: updates.length });
  res.json({ success: true });
});

/* ─────────────────────────── clients ─────────────────────────── */

router.get('/clients', async (req, res) => {
  const email = myEmail(req);
  const { requests, groups } = await loadMine(req);
  const requestEmails = [...new Set(requests.map((r) => String(r.clientEmail || '').toLowerCase()).filter(Boolean))];
  const clients = await Client.find({
    isActive: { $ne: false },
    $or: [{ curatorEmails: email }, ...(requestEmails.length ? [{ email: { $in: requestEmails } }] : [])]
  })
    .sort({ companyName: 1, fullName: 1 })
    .lean();

  // Passports: contacts of passengers on upcoming booked trips
  const contactIds = [];
  groups.forEach((g) => g.booked && ((P.liveLegs(g.booked)[0] || {}).passengers || []).forEach((p) => p.contactId && contactIds.push(String(p.contactId))));
  const contacts = contactIds.length ? await Contact.find({ $or: [{ id: { $in: contactIds } }, { _id: { $in: contactIds.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } }] }).lean() : [];
  const now = Date.now();
  const rows = clients.map((c) => {
    const ce = String(c.email || '').toLowerCase();
    const name = c.clientType === 'person' ? c.fullName : c.companyName || c.fullName;
    const mine = groups.filter((g) => {
      const b = g.booked || g.latest;
      const be = String((b.client && b.client.email) || '').toLowerCase();
      const bn = String((b.client && (b.client.companyName || b.client.fullName)) || '').toLowerCase();
      return (be && be === ce) || (bn && (bn === String(c.companyName || '').toLowerCase() || bn === String(c.fullName || '').toLowerCase()));
    });
    const booked = mine.filter((g) => g.booked);
    const lastDep = booked.map((g) => P.firstDeparture(g.booked)).filter(Boolean).sort((a, b) => b - a)[0];
    const upcoming = booked.filter((g) => {
      const b = g.booked;
      const d = P.firstDeparture(b);
      return d && d.getTime() > now - P.DAY && !b.isCancelled && !b.tripCancellation && String(b.status || '').toLowerCase() !== 'cancelled';
    });
    const missing = upcoming.reduce((s, g) => s + P.passengersOf(g.booked, contacts).filter((p) => !p.complete).length, 0);
    return {
      id: String(c._id),
      name,
      type: c.clientType === 'person' ? 'Person' : 'Company',
      authorisedPerson: c.authorisedPersonName || c.fullName,
      assistant: c.assistantName || '',
      email: c.email,
      whatsapp: c.whatsapp || c.phone || '',
      documentsTo: c.documentsTo || (c.assistantName ? 'owner and assistant' : 'owner'),
      trips: booked.length,
      requests: requests.filter((r) => String(r.clientEmail || '').toLowerCase() === ce || String(r.clientId || '') === String(c._id)).length,
      lastTrip: lastDep ? P.dayLabel(lastDep, true) : '—',
      missingPassports: missing,
      linked: (c.curatorEmails || []).includes(email),
      people: (c.authorisedPersons || []).filter((p) => p && !p.removedAt).length,
      followUps: (c.crmNotes || []).filter((n) => n && !n.removedAt && n.followUpAt && !n.doneAt && (n.visibility !== 'private' || n.byEmail === email)).length
    };
  });
  res.json({ success: true, data: rows });
});

router.post('/clients', async (req, res) => {
  const b = req.body || {};
  const type = b.type === 'person' ? 'person' : 'company';
  const owner = String(b.ownerName || '').trim();
  const company = String(b.companyName || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  if (type === 'company' && !company) return res.status(400).json({ success: false, message: 'Add the company name.' });
  if (!owner) return res.status(400).json({ success: false, message: 'Add the authorised owner.' });
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ success: false, message: 'Add a valid email address.' });
  const me = myEmail(req);
  const existing = await Client.findOne({ email }).lean();
  if (existing) {
    if ((existing.curatorEmails || []).includes(me)) {
      return res.status(409).json({ success: false, code: 'ALREADY_YOURS', message: 'This client is already in your list.', client: { id: String(existing._id) } });
    }
    return res.status(409).json({
      success: false,
      code: 'EXISTS',
      message: 'The desk already has this client. Link them to your list instead of creating a copy.',
      client: { id: String(existing._id), name: existing.companyName || existing.fullName }
    });
  }
  const assistant = String(b.assistantName || '').trim();
  const created = await Client.create({
    fullName: owner,
    companyName: type === 'company' ? company : '',
    email,
    phone: String(b.whatsapp || '').trim(),
    whatsapp: String(b.whatsapp || '').trim(),
    clientType: type,
    authorisedPersonName: owner,
    assistantName: assistant,
    assistantEmail: String(b.assistantEmail || '').trim().toLowerCase(),
    documentsTo: assistant ? 'owner and assistant' : 'owner',
    curatorEmails: [me],
    notes: `Added by Curator ${req.user.name || me}`
  });
  audit(req, 'curator_client_added', 'Client', created._id, { email });
  res.status(201).json({ success: true, data: { id: String(created._id) } });
});

router.post('/clients/:id/link', async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(String(req.params.id))) return res.status(404).json({ success: false, message: 'Client not found' });
  const r = await Client.updateOne({ _id: req.params.id }, { $addToSet: { curatorEmails: myEmail(req) } });
  if (!r.matchedCount && !r.n) return res.status(404).json({ success: false, message: 'Client not found' });
  audit(req, 'curator_client_linked', 'Client', req.params.id, {});
  res.json({ success: true, data: { id: req.params.id } });
});

/* ─────────────────────────── client CRM ─────────────────────────── */

const isOid = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const rid = (p) => `${p}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const clean = (v, max = 400) => String(v == null ? '' : v).trim().slice(0, max);
const PERSON_ROLES = ['Owner', 'Director', 'Assistant', 'Family office', 'Finance', 'Travel manager', 'Security', 'Family member', 'Other'];
const NOTE_KINDS = ['note', 'call', 'meeting', 'follow_up', 'preference', 'complaint'];

// The Curator may open a client they added or linked, or one their requests name
const loadMyClient = async (req) => {
  if (!isOid(req.params.id)) return null;
  const c = await Client.findById(req.params.id);
  if (!c || c.isActive === false) return null;
  const me = myEmail(req);
  if ((c.curatorEmails || []).includes(me)) return c;
  const { requests } = await loadMine(req);
  const ce = String(c.email || '').toLowerCase();
  return requests.some((r) => String(r.clientEmail || '').toLowerCase() === ce || String(r.clientId || '') === String(c._id)) ? c : null;
};

const clientCard = (c, req) => {
  const o = c.toObject ? c.toObject() : c;
  const me = myEmail(req);
  return {
    id: String(o._id),
    accountNumber: o.accountNumber || '',
    type: o.clientType === 'person' ? 'person' : 'company',
    companyName: o.companyName || '',
    ownerName: o.authorisedPersonName || o.fullName || '',
    email: o.email || '',
    phone: o.phone || '',
    whatsapp: o.whatsapp || o.phone || '',
    assistantName: o.assistantName || '',
    assistantEmail: o.assistantEmail || '',
    documentsTo: o.documentsTo || 'owner',
    streetAddress: o.streetAddress || '',
    cityPostalCountry: o.cityPostalCountry || '',
    vatNumber: o.vatNumber || '',
    preferredJetCategory: o.preferredJetCategory || 'any',
    tags: o.tags || [],
    preferences: o.preferences || {},
    keyDates: o.keyDates || [],
    authorisedPersons: (o.authorisedPersons || []).filter((p) => p && !p.removedAt),
    // Private notes are seen by their author only
    notes: (o.crmNotes || [])
      .filter((n) => n && !n.removedAt && (n.visibility !== 'private' || n.byEmail === me))
      .sort((a, b) => String(b.at).localeCompare(String(a.at))),
    linked: (o.curatorEmails || []).includes(me),
    personRoles: PERSON_ROLES,
    noteKinds: NOTE_KINDS
  };
};

const saveClient = async (c, req, action, details) => {
  c.markModified('authorisedPersons');
  c.markModified('crmNotes');
  c.markModified('preferences');
  c.markModified('keyDates');
  // Editing a client puts them on the Curator's list
  const me = myEmail(req);
  if (!(c.curatorEmails || []).includes(me)) c.curatorEmails = [...(c.curatorEmails || []), me];
  await c.save();
  audit(req, action, 'Client', c._id, details || {});
};

router.get('/clients/:id', async (req, res) => {
  const c = await loadMyClient(req);
  if (!c) return res.status(404).json({ success: false, message: 'Client not found' });
  res.json({ success: true, data: clientCard(c, req) });
});

router.patch('/clients/:id', async (req, res) => {
  const c = await loadMyClient(req);
  if (!c) return res.status(404).json({ success: false, message: 'Client not found' });
  const b = req.body || {};
  if (b.type === 'person' || b.type === 'company') c.clientType = b.type;
  if (b.companyName !== undefined) c.companyName = clean(b.companyName, 160);
  if (c.clientType === 'company' && !c.companyName) return res.status(400).json({ success: false, message: 'Add the company name.' });
  if (b.ownerName !== undefined) {
    const owner = clean(b.ownerName, 160);
    if (!owner) return res.status(400).json({ success: false, message: 'Add the authorised owner.' });
    c.authorisedPersonName = owner;
    c.fullName = owner;
  }
  if (b.email !== undefined) {
    const email = clean(b.email, 160).toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ success: false, message: 'Add a valid email address.' });
    if (email !== c.email) {
      const other = await Client.findOne({ email, _id: { $ne: c._id } }).lean();
      if (other) return res.status(409).json({ success: false, message: 'Another client account already uses this email. Ask the desk to merge them.' });
      c.email = email;
    }
  }
  ['phone', 'whatsapp', 'assistantName', 'streetAddress', 'cityPostalCountry', 'vatNumber', 'preferredJetCategory'].forEach((k) => {
    if (b[k] !== undefined) c[k] = clean(b[k], 200);
  });
  if (b.assistantEmail !== undefined) c.assistantEmail = clean(b.assistantEmail, 160).toLowerCase();
  if (b.documentsTo !== undefined) c.documentsTo = ['owner', 'assistant', 'owner and assistant'].includes(b.documentsTo) ? b.documentsTo : 'owner';
  if (Array.isArray(b.tags)) c.tags = [...new Set(b.tags.map((t) => clean(t, 40)).filter(Boolean))].slice(0, 20);
  if (b.preferences && typeof b.preferences === 'object') {
    const keys = ['catering', 'cabin', 'aircraft', 'airports', 'ground', 'pets', 'other'];
    const prefs = { ...(c.preferences || {}) };
    keys.forEach((k) => b.preferences[k] !== undefined && (prefs[k] = clean(b.preferences[k], 600)));
    c.preferences = prefs;
  }
  if (Array.isArray(b.keyDates)) {
    c.keyDates = b.keyDates
      .map((d) => ({ id: clean(d.id, 40) || rid('kd'), label: clean(d.label, 80), date: clean(d.date, 10) }))
      .filter((d) => d.label && /^\d{4}-\d{2}-\d{2}$/.test(d.date))
      .slice(0, 30);
  }
  await saveClient(c, req, 'curator_client_updated', { fields: Object.keys(b) });
  res.json({ success: true, data: clientCard(c, req) });
});

const personFrom = (b, prev = {}) => ({
  ...prev,
  name: clean(b.name !== undefined ? b.name : prev.name, 160),
  role: PERSON_ROLES.includes(b.role) ? b.role : prev.role || 'Other',
  email: clean(b.email !== undefined ? b.email : prev.email, 160).toLowerCase(),
  phone: clean(b.phone !== undefined ? b.phone : prev.phone, 60),
  canBook: b.canBook !== undefined ? !!b.canBook : !!prev.canBook,
  canApprove: b.canApprove !== undefined ? !!b.canApprove : !!prev.canApprove,
  receivesDocuments: b.receivesDocuments !== undefined ? !!b.receivesDocuments : !!prev.receivesDocuments,
  note: clean(b.note !== undefined ? b.note : prev.note, 400)
});
const personError = (p) =>
  !p.name ? 'Add the person’s name.' : p.email && !/^\S+@\S+\.\S+$/.test(p.email) ? 'The email address doesn’t look right.' : !p.email && !p.phone ? 'Add an email or a phone number.' : '';

router.post('/clients/:id/people', async (req, res) => {
  const c = await loadMyClient(req);
  if (!c) return res.status(404).json({ success: false, message: 'Client not found' });
  const p = { id: rid('ap'), ...personFrom(req.body || {}), addedAt: new Date().toISOString(), addedBy: req.user.name || myEmail(req), addedByEmail: myEmail(req) };
  const err = personError(p);
  if (err) return res.status(400).json({ success: false, message: err });
  c.authorisedPersons = [...(c.authorisedPersons || []), p];
  await saveClient(c, req, 'curator_client_person_added', { name: p.name, role: p.role });
  res.status(201).json({ success: true, data: clientCard(c, req) });
});

router.patch('/clients/:id/people/:pid', async (req, res) => {
  const c = await loadMyClient(req);
  if (!c) return res.status(404).json({ success: false, message: 'Client not found' });
  const list = [...(c.authorisedPersons || [])];
  const i = list.findIndex((p) => p && p.id === req.params.pid && !p.removedAt);
  if (i < 0) return res.status(404).json({ success: false, message: 'Person not found' });
  const p = { ...personFrom(req.body || {}, list[i]), updatedAt: new Date().toISOString() };
  const err = personError(p);
  if (err) return res.status(400).json({ success: false, message: err });
  list[i] = p;
  c.authorisedPersons = list;
  await saveClient(c, req, 'curator_client_person_updated', { name: p.name });
  res.json({ success: true, data: clientCard(c, req) });
});

router.delete('/clients/:id/people/:pid', async (req, res) => {
  const c = await loadMyClient(req);
  if (!c) return res.status(404).json({ success: false, message: 'Client not found' });
  const list = [...(c.authorisedPersons || [])];
  const i = list.findIndex((p) => p && p.id === req.params.pid && !p.removedAt);
  if (i < 0) return res.status(404).json({ success: false, message: 'Person not found' });
  // Kept for the record, hidden from the account
  list[i] = { ...list[i], removedAt: new Date().toISOString(), removedBy: req.user.name || myEmail(req) };
  c.authorisedPersons = list;
  await saveClient(c, req, 'curator_client_person_removed', { name: list[i].name });
  res.json({ success: true, data: clientCard(c, req) });
});

router.post('/clients/:id/notes', async (req, res) => {
  const c = await loadMyClient(req);
  if (!c) return res.status(404).json({ success: false, message: 'Client not found' });
  const b = req.body || {};
  const text = clean(b.text, 4000);
  if (!text) return res.status(400).json({ success: false, message: 'Write the note first.' });
  const n = {
    id: rid('cn'),
    kind: NOTE_KINDS.includes(b.kind) ? b.kind : 'note',
    text,
    followUpAt: /^\d{4}-\d{2}-\d{2}$/.test(String(b.followUpAt || '')) ? b.followUpAt : '',
    visibility: b.visibility === 'private' ? 'private' : 'shared',
    at: new Date().toISOString(),
    by: req.user.name || myEmail(req),
    byEmail: myEmail(req),
    byRole: 'curator'
  };
  c.crmNotes = [...(c.crmNotes || []), n];
  await saveClient(c, req, 'curator_client_note_added', { kind: n.kind });
  res.status(201).json({ success: true, data: clientCard(c, req) });
});

router.patch('/clients/:id/notes/:nid', async (req, res) => {
  const c = await loadMyClient(req);
  if (!c) return res.status(404).json({ success: false, message: 'Client not found' });
  const list = [...(c.crmNotes || [])];
  const i = list.findIndex((n) => n && n.id === req.params.nid && !n.removedAt);
  if (i < 0) return res.status(404).json({ success: false, message: 'Note not found' });
  const b = req.body || {};
  const n = { ...list[i] };
  if (b.done !== undefined) {
    n.doneAt = b.done ? new Date().toISOString() : '';
    n.doneBy = b.done ? req.user.name || myEmail(req) : '';
  }
  if (b.text !== undefined) {
    if (n.byEmail !== myEmail(req)) return res.status(403).json({ success: false, message: 'Only the author can edit this note.' });
    const text = clean(b.text, 4000);
    if (!text) return res.status(400).json({ success: false, message: 'The note is empty.' });
    n.text = text;
    n.editedAt = new Date().toISOString();
  }
  list[i] = n;
  c.crmNotes = list;
  await saveClient(c, req, 'curator_client_note_updated', { id: n.id });
  res.json({ success: true, data: clientCard(c, req) });
});

router.delete('/clients/:id/notes/:nid', async (req, res) => {
  const c = await loadMyClient(req);
  if (!c) return res.status(404).json({ success: false, message: 'Client not found' });
  const list = [...(c.crmNotes || [])];
  const i = list.findIndex((n) => n && n.id === req.params.nid && !n.removedAt);
  if (i < 0) return res.status(404).json({ success: false, message: 'Note not found' });
  if (list[i].byEmail !== myEmail(req)) return res.status(403).json({ success: false, message: 'Only the author can remove this note.' });
  list[i] = { ...list[i], removedAt: new Date().toISOString() };
  c.crmNotes = list;
  await saveClient(c, req, 'curator_client_note_removed', { id: list[i].id });
  res.json({ success: true, data: clientCard(c, req) });
});

/* ─────────────────────────── documents ─────────────────────────── */

const curatorAccess = (doc, tierName) => {
  const m = doc.accessMatrix || {};
  // Library access: Patrons read the Patron (old "Founding") column, Curators the standard one
  const v = String((['founding', 'patron'].includes(String(tierName).toLowerCase()) ? m.curatorFounding : m.curatorStandard) || m.curatorStandard || '—').trim();
  return v && v !== '—' && v !== '-' ? v : '';
};
const updatedDay = (d) => {
  const raw = String(d.updatedDate || '');
  const m = raw.match(/^(\d{1,2})\s+([A-Za-z]{3})/);
  if (m) return `${Number(m[1])} ${m[2]}`;
  return P.dayLabel(d.updatedAt);
};

router.get('/documents', async (req, res) => {
  const user = await User.findById(req.userId).lean();
  const config = await getConfig();
  const tier = P.tierOf(user || {}, config).tier;
  if (typeof library.ensureSeeded === 'function') await library.ensureSeeded().catch(() => {});
  const docs = await PolicyDocument.find().sort({ code: 1 }).lean();
  const shared = docs
    .map((d) => ({ d, access: curatorAccess(d, tier) }))
    .filter((x) => x.access)
    .map(({ d, access }) => {
      const isAgreement = /own signed/i.test(access) || /curator agreement/i.test(d.title);
      const isConduct = /conduct/i.test(d.title);
      const isKit = /sales kit/i.test(d.title);
      const isBrochure = /brochure/i.test(d.title);
      const ack = (d.acknowledgements || []).some((a) => (a.userEmail && a.userEmail === myEmail(req)) || (a.userName && user && a.userName === user.name));
      const signedAt = user && user.agreementSignedAt;
      return {
        code: d.code,
        title: isAgreement ? 'My Curator agreement' : d.title,
        note: isAgreement
          ? signedAt
            ? `(signed ${new Date(signedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })})`
            : '(not signed yet)'
          : isKit
            ? '(route cards, brochure, messages)'
            : '',
        noteBold: isAgreement,
        version: String(d.version || '').split(' ')[0],
        updated: isAgreement && signedAt ? P.dayLabel(signedAt) : updatedDay(d),
        kind: isAgreement ? 'agreement' : isConduct ? 'conduct' : isKit ? 'kit' : isBrochure ? 'brochure' : 'pdf',
        acknowledged: ack,
        signed: Boolean(signedAt),
        order: isAgreement ? 0 : isConduct ? 1 : isKit ? 2 : isBrochure ? 3 : 4
      };
    })
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

  // Every document the desk produced for this Curator's trips
  const { groups } = await loadMine(req);
  const desk = [];
  groups.forEach((g) => {
    g.versions.forEach((v) => {
      const ver = P.versionOf(v);
      const id = v.id || String(v._id);
      const title = P.cityRoute(v);
      const revised = g.versions.indexOf(v) > 0;
      desk.push({ key: `q-${v._id}`, label: revised ? 'Revised quote' : 'Quote', ref: docRef('QUO', g.token, ver), title, version: `-${ver}`, at: v.quoteSentAt || v.createdAt, bookingId: id, docType: 'quotation' });
      // The charter agreement goes out with every live quote (the client signs it online)
      if (!P.isBooked(v) && !v.isCancelled && !g.booked) {
        desk.push({
          key: `ca-${v._id}`,
          label: 'Charter agreement',
          ref: docRef('CA', g.token, ver),
          title: `${title} · awaiting signature`,
          version: `-${ver}`,
          at: v.quoteSentAt || v.updatedAt || v.createdAt,
          bookingId: id,
          docType: 'charter_agreement'
        });
      }
      if (P.isBooked(v)) {
        desk.push({ key: `ca-${v._id}`, label: 'Charter agreement', ref: docRef('CA', g.token, ver), title: `${title} · signed`, version: `-${ver}`, at: v.contractSignedAt || v.updatedAt || v.createdAt, bookingId: id, docType: 'charter_agreement' });
        const copy = JSON.parse(JSON.stringify(v));
        ensureLedger(copy);
        computeLedger(copy)
          .invoices.filter((i) => !['combined', 'void'].includes(i.status))
          .forEach((i) => {
            const m = String(i.number).match(/^INV-([A-Z0-9]+)-(\d{3}-\d+)$/i);
            desk.push({
              key: `inv-${i.number}`,
              label: 'Invoice',
              ref: m ? { prefix: 'INV', token: m[1], suffix: `-${m[2]}` } : { prefix: '', token: i.number, suffix: '' },
              title: i.kind === 'charter' ? title : String(i.line || i.purpose || title),
              version: `-${ver}`,
              at: i.issuedAt,
              bookingId: id,
              docType: 'invoice',
              invoice: { number: i.number, amount: i.amount, line: i.line || '' }
            });
          });
        (v.creditNotes || [])
          .filter((n) => curatorSeesCreditNote(n, v))
          .forEach((n) => {
            const m = String(n.number).match(/^CN-([A-Z0-9]+)-(\d{3}-\d+)$/i);
            desk.push({
              key: `cn-${n.number}`,
              label: 'Credit note',
              ref: m ? { prefix: 'CN', token: m[1], suffix: `-${m[2]}` } : { prefix: '', token: n.number, suffix: '' },
              title: n.reasonCategory || title,
              version: `-${ver}`,
              at: n.issuedAt,
              bookingId: id,
              docType: 'credit_note',
              creditNote: { number: n.number, amount: n.amount, against: n.against, reasonCategory: n.reasonCategory, issuedAt: n.issuedAt }
            });
          });
        if (v.creditNoteSummary && v.creditNoteSummary.sharedAt) {
          desk.push({ key: `cns-${v._id}`, label: 'Credit notes · consolidated', ref: docRef('CNS', g.token, ver), title, version: `-${ver}`, at: v.creditNoteSummary.sharedAt, bookingId: id, docType: 'credit_note_summary' });
        }
        if (v.lastBriefIssuedAt) {
          desk.push({ key: `fb-${v._id}`, label: 'Flight brief', ref: docRef('FB', g.token, ver), title, version: `-${ver}`, at: v.lastBriefIssuedAt, bookingId: id, docType: 'flight_brief' });
        }
      }
    });
  });
  // Invoices carried over from one version to the next appear once
  const seen = new Set();
  const deskRows = desk
    .filter((d) => {
      if (seen.has(d.key)) return false;
      seen.add(d.key);
      return true;
    })
    .sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0))
    .map((d) => ({ ...d, updated: P.dayLabel(d.at) }));

  res.json({ success: true, data: { shared, desk: deskRows, user: { name: (user && user.name) || '', email: (user && user.email) || '' } } });
});

router.get('/documents/library/:code', async (req, res) => {
  const user = await User.findById(req.userId).lean();
  const config = await getConfig();
  const d = await PolicyDocument.findOne({ code: req.params.code }).lean();
  if (!d || !curatorAccess(d, P.tierOf(user || {}, config).tier)) return res.status(404).json({ success: false, message: 'Document not found' });
  res.json({
    success: true,
    data: {
      code: d.code,
      title: d.title,
      version: d.version,
      updated: d.updatedDate || P.dayLabel(d.updatedAt),
      description: d.description || '',
      content: d.contentSummary || '',
      owner: d.ownerApprover || '',
      signedAt: /curator agreement/i.test(d.title) ? (user && user.agreementSignedAt) || null : null,
      downloadedBy: (user && user.name) || '',
      downloadedAt: new Date().toISOString()
    }
  });
});

router.post('/documents/library/:code/acknowledge', async (req, res) => {
  const d = await PolicyDocument.findOne({ code: req.params.code });
  if (!d) return res.status(404).json({ success: false, message: 'Document not found' });
  const email = myEmail(req);
  const already = (d.acknowledgements || []).some((a) => a.userEmail === email || a.userName === req.user.name);
  if (!already) {
    d.acknowledgements.push({ userName: req.user.name, userRole: 'Curator', acknowledgedAt: new Date(), version: d.version });
    // userEmail is not in the schema list: keep it via set on the last element
    await d.save();
    await PolicyDocument.updateOne({ _id: d._id, 'acknowledgements.userName': req.user.name }, { $set: { 'acknowledgements.$.userEmail': email } }, { strict: false }).catch(() => {});
  }
  audit(req, 'curator_document_acknowledged', 'PolicyDocument', d.code, { version: d.version });
  res.json({ success: true });
});

router.post('/agreement/sign', async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  if (!user.agreementSignedAt) {
    const d = await PolicyDocument.findOne({ title: /curator agreement/i }).lean();
    user.agreementSignedAt = new Date();
    user.agreementVersion = (d && d.version) || '';
    await user.save();
    audit(req, 'curator_agreement_signed', 'User', user._id, { version: user.agreementVersion });
  }
  res.json({ success: true, data: { signedAt: user.agreementSignedAt } });
});

/* ─────────────────────────── tokens ─────────────────────────── */

async function tokenSummary(req) {
  const user = await User.findById(req.userId);
  if (!user) return null;
  const config = await getConfig();
  const mine = await loadMine(req);
  if (P.syncTokens(user, config, mine)) await user.save();
  const s = user.tokenState || {};
  const tier = P.tierOf(user, config);
  const ledger = P.tokenLedgerRows(user);
  const year = new Date().getUTCFullYear();
  const earned = (user.tokenTransactions || [])
    .filter((t) => t.bucket === 'free' && /booking completed/i.test(t.movement || '') && new Date(t.createdAt).getUTCFullYear() === year)
    .reduce((n, t) => n + (Number(t.amount) || 0), 0);
  const returnedTx = (user.tokenTransactions || []).filter((t) => t.type === 'credit' && /returned/i.test(t.movement || '') && !/not saved/i.test(t.movement || ''));
  const returned = returnedTx.reduce((n, t) => n + (Number(t.amount) || 0), 0);
  const reasons = [...new Set(returnedTx.map((t) => (/no aircraft/i.test(t.movement) ? 'no aircraft' : 'operational cancellation')))];
  const rules = (config.tokenRules && (config.tokenRules.toObject ? config.tokenRules.toObject() : config.tokenRules)) || {};
  const { single, bundles } = P.parseBundles(rules);
  return {
    user,
    data: {
      balance: user.tokens || 0,
      buckets: { monthly: s.monthly || 0, free: s.free || 0, paid: s.paid || 0 },
      tier: tier.tier,
      monthlyAllowance: Number(tier.monthlyTokens) || 0,
      monthlyLeft: s.monthly || 0,
      monthlyExpires: P.dayLabel(P.monthEnd()),
      earnedThisYear: earned,
      returned,
      returnedReasons: reasons,
      ledger,
      single,
      bundles,
      rules: {
        perRequest: rules.perRequest || '1 token per leg',
        afterSignature: rules.afterSignature || '',
        orderOfUse: rules.orderOfUse || 'Monthly → free → paid',
        paidExpiry: rules.paidExpiry || 'Never',
        freeRevisions: rules.freeRevisions || '2 before contract signature'
      },
      cardPayments: Boolean(process.env.STRIPE_SECRET_KEY)
    }
  };
}

router.get('/tokens', async (req, res) => {
  const out = await tokenSummary(req);
  if (!out) return res.status(404).json({ success: false, message: 'User not found' });
  res.json({ success: true, data: out.data });
});

const frontendBase = (req) => {
  const fromBody = typeof req.body.origin === 'string' && /^https?:\/\/[^\s/]+$/i.test(req.body.origin) ? req.body.origin : '';
  const fromEnv = String(process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '');
  return fromBody || fromEnv || 'http://localhost:3000';
};

function creditPurchase(user, { tokens, price, currency }) {
  user.tokenState = user.tokenState || { monthly: 0, free: 0, paid: 0 };
  user.tokenState.paid = (user.tokenState.paid || 0) + tokens;
  user.tokens = (user.tokenState.monthly || 0) + (user.tokenState.free || 0) + (user.tokenState.paid || 0);
  P.pushTx(user, {
    type: 'credit',
    amount: tokens,
    bucket: 'paid',
    movement: tokens === 1 ? '1 token bought' : `Bundle of ${tokens} bought`,
    pricePaid: price,
    currency
  });
  user.markModified('tokenState');
  user.markModified('tokenTransactions');
}

router.post('/tokens/buy', async (req, res) => {
  const out = await tokenSummary(req);
  if (!out) return res.status(404).json({ success: false, message: 'User not found' });
  const { user, data } = out;
  const want = Number(req.body && req.body.tokens);
  const option = [data.single, ...data.bundles].find((b) => b.tokens === want);
  if (!option) return res.status(400).json({ success: false, message: 'Pick a bundle.' });

  if (process.env.STRIPE_SECRET_KEY) {
    const id = `tp-${crypto.randomUUID()}`;
    const base = frontendBase(req);
    try {
      const params = new URLSearchParams();
      params.append('mode', 'payment');
      params.append('success_url', `${base}/agent/tokens?purchase=${id}`);
      params.append('cancel_url', `${base}/agent/tokens`);
      params.append('line_items[0][quantity]', '1');
      params.append('line_items[0][price_data][currency]', String(option.currency || 'USD').toLowerCase());
      params.append('line_items[0][price_data][unit_amount]', String(Math.round(option.price * 100)));
      params.append('line_items[0][price_data][product_data][name]', `${option.tokens} Curator token${option.tokens === 1 ? '' : 's'}`);
      params.append('metadata[purchaseId]', id);
      const r = await axios.post('https://api.stripe.com/v1/checkout/sessions', params.toString(), {
        headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 15000
      });
      user.pendingTokenPurchases = [
        ...(user.pendingTokenPurchases || []),
        { id, sessionId: r.data.id, tokens: option.tokens, price: option.price, currency: option.currency, createdAt: new Date(), status: 'pending' }
      ];
      user.markModified('pendingTokenPurchases');
      await user.save();
      return res.json({ success: true, data: { checkoutUrl: r.data.url, purchaseId: id } });
    } catch (err) {
      return res.status(502).json({ success: false, message: 'The card payment page could not be opened. Try again in a moment.' });
    }
  }

  // No card processor set up: the bundle is added straight away and billed by the desk
  creditPurchase(user, option);
  await user.save();
  audit(req, 'curator_tokens_bought', 'tokens', user._id, { tokens: option.tokens, price: option.price, currency: option.currency, billed: 'desk' });
  res.json({ success: true, data: { tokens: user.tokens, added: option.tokens } });
});

router.post('/tokens/purchases/:id/check', async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  const list = user.pendingTokenPurchases || [];
  const p = list.find((x) => x && x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false, message: 'Purchase not found' });
  if (p.status === 'paid') return res.json({ success: true, data: { tokens: user.tokens, status: 'paid' } });
  if (!process.env.STRIPE_SECRET_KEY) return res.status(400).json({ success: false, message: 'Card payments are not set up.' });
  try {
    const r = await axios.get(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(p.sessionId)}`, {
      headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` },
      timeout: 15000
    });
    if (r.data.payment_status !== 'paid') return res.json({ success: true, data: { status: 'pending', tokens: user.tokens } });
  } catch {
    return res.status(502).json({ success: false, message: 'The payment could not be checked. Try again in a moment.' });
  }
  user.pendingTokenPurchases = list.map((x) => (x.id === p.id ? { ...x, status: 'paid', paidAt: new Date() } : x));
  user.markModified('pendingTokenPurchases');
  creditPurchase(user, p);
  await user.save();
  res.json({ success: true, data: { status: 'paid', tokens: user.tokens, added: p.tokens } });
});

/* ─────────────────────────── estimate ─────────────────────────── */

/**
 * Estimated cost of what the Curator adds to a request beyond the flight (desk cost, before any mark-up).
 * Defaults below; the desk can override them in Settings (estimateExtras: { petsPerLeg: [low, high], … }).
 */
const EXTRA_DEFAULTS = {
  petsPerLeg: [250, 450],
  weaponsPerLeg: [300, 600],
  cateringPerPaxLeg: [45, 90],
  groundPerLeg: [250, 500],
  helicopterPerLeg: [2500, 4500],
  deicingPerTrip: [0, 6000],
  meetAssistPerLeg: [150, 300]
};
function estimateExtras(q, legCount, pax, overrides) {
  const rates = { ...EXTRA_DEFAULTS, ...(overrides && typeof overrides === 'object' ? overrides : {}) };
  const pair = (k) => (Array.isArray(rates[k]) && rates[k].length === 2 ? rates[k].map((n) => Number(n) || 0) : EXTRA_DEFAULTS[k]);
  const legs = Math.max(1, Number(legCount) || 1);
  const people = Math.max(1, Number(pax) || 1);
  const services = String(q.services || '').split(',').map((x) => x.trim()).filter(Boolean);
  const items = [];
  const add = (label, [lo, hi], times) => items.push({ label, low: Math.round(lo * times), high: Math.round(hi * times) });
  if (String(q.pets || '') === '1' || q.pets === 'true') add('Pets on board', pair('petsPerLeg'), legs);
  if (String(q.weapons || '') === '1' || q.weapons === 'true') add('Weapons declaration', pair('weaponsPerLeg'), legs);
  if (services.includes('Catering')) add('Catering', pair('cateringPerPaxLeg'), legs * people);
  if (services.includes('Ground transport')) add('Ground transport', pair('groundPerLeg'), legs);
  if (services.includes('Helicopter transfer')) add('Helicopter transfer', pair('helicopterPerLeg'), legs);
  if (services.includes('De-icing')) add('De-icing (if needed)', pair('deicingPerTrip'), 1);
  if (services.includes('Meet and assist')) add('Meet and assist', pair('meetAssistPerLeg'), legs);
  const round = (n) => Math.round(n / 50) * 50;
  return { items, low: round(items.reduce((a, b) => a + b.low, 0)), high: round(items.reduce((a, b) => a + b.high, 0)) };
}

router.get('/estimate', async (req, res) => {
  const q = req.query || {};
  const point = (codeParam, lat, lng) => {
    const a = codeParam ? airports.getAirportByCode(String(codeParam).toUpperCase()) : null;
    if (a && Number.isFinite(Number(a.lat)) && Number.isFinite(Number(a.lng))) return { lat: Number(a.lat), lng: Number(a.lng) };
    if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== '' && lng !== '') return { lat: Number(lat), lng: Number(lng) };
    return null;
  };
  // Multi-leg: independent legs=[{"from":{"code":"LFMN",...},"to":{"code":"EDDM",...},"date":"2026-12-09","time":"12:00"},…]
  // or legacy chained stops=[{"code":"LSGG","lat":46.2,"lng":6.1},…]
  let stops = null;
  let legs = null;
  if (q.legs) {
    let list = [];
    try {
      list = JSON.parse(String(q.legs));
    } catch {
      return res.status(400).json({ success: false, message: 'The route could not be read.' });
    }
    if (!Array.isArray(list) || list.length < 2 || list.length > 12) {
      return res.status(400).json({ success: false, message: 'A multi-leg trip needs 2 to 12 legs.' });
    }
    legs = list.map((l) => ({
      from: point(l && l.from && l.from.code, l && l.from && l.from.lat, l && l.from && l.from.lng),
      to: point(l && l.to && l.to.code, l && l.to && l.to.lat, l && l.to && l.to.lng),
      date: l && l.date ? String(l.date).slice(0, 10) : '',
      time: l && l.time ? String(l.time).slice(0, 5) : ''
    }));
    const missingLeg = legs.findIndex((l) => !l.from || !l.to);
    if (missingLeg !== -1) return res.status(400).json({ success: false, message: `Pick both airports for leg ${missingLeg + 1}.` });
    const sameLeg = legs.findIndex((l) => l.from.lat === l.to.lat && l.from.lng === l.to.lng);
    if (sameLeg !== -1) {
      return res.status(400).json({ success: false, message: `Leg ${sameLeg + 1} cannot start and end at the same airport.` });
    }
  } else if (q.stops) {
    let list = [];
    try {
      list = JSON.parse(String(q.stops));
    } catch {
      return res.status(400).json({ success: false, message: 'The route could not be read.' });
    }
    if (!Array.isArray(list) || list.length < 3 || list.length > 13) {
      return res.status(400).json({ success: false, message: 'A multi-leg trip needs 2 to 12 legs.' });
    }
    stops = list.map((s) => point(s && s.code, s && s.lat, s && s.lng));
    const missing = stops.findIndex((s) => !s);
    if (missing !== -1) return res.status(400).json({ success: false, message: `Pick the airport for stop ${missing + 1}.` });
    if (stops.some((p, i) => i > 0 && p.lat === stops[i - 1].lat && p.lng === stops[i - 1].lng)) {
      return res.status(400).json({ success: false, message: 'A leg cannot start and end at the same airport.' });
    }
  }
  const from = legs ? legs[0].from : stops ? stops[0] : point(q.from, q.fromLat, q.fromLng);
  const to = legs ? legs[0].to : stops ? stops[1] : point(q.to, q.toLat, q.toLng);
  if (!from || !to) return res.status(400).json({ success: false, message: 'Pick both airports.' });
  const config = await getConfig();
  const rateTable = Array.isArray(config.rateTable) && config.rateTable.length ? config.rateTable : null;
  const marginPct = Number(config.directRoute && config.directRoute.standardMarkupPct) || 8;
  const data = P.estimate({
    from,
    to,
    pax: Number(q.pax) || 0,
    // One way unless a round trip is asked for (client change, Dec 2026)
    trip: legs || stops ? 'multi_leg' : q.trip === 'return' || q.trip === 'round_trip' ? 'return' : 'one_way',
    stops,
    legs,
    date: q.date,
    marginPct,
    rateTable,
    markupPct: Number((await getSettings().catch(() => ({}))).estimateMarkupPercent) || 15
  });
  // Everything else in the request moves the price too (OrbAero app step 4): pets, weapons and services.
  // Services carry no Curator mark-up, so they come back apart (extras) for the app to add after the mark-up.
  const extras = estimateExtras(q, data.legs, Number(q.pax) || 0, (await getSettings().catch(() => ({}))).estimateExtras);
  // Curators see only their own client price: the public market rate is not sent (client change, Dec 2026)
  const rows = (data.rows || []).map(({ publicRate, ...row }) => ({
    ...row,
    label: row.key === 'large' ? 'Large jet' : row.label,
    flightLow: row.low,
    flightHigh: row.high,
    low: row.low + extras.low,
    high: row.high + extras.high,
    extras: { low: extras.low, high: extras.high }
  }));
  res.json({ success: true, data: { ...data, rows, extras, placeholders: !rateTable } });
});

/**
 * Introductions (Founding Curators · prototype cIntro): the card and its code, the scan log with bookings left in
 * each 3-booking window, and "Introduce a client" (sent to the desk).
 */
const I = require('../services/introService');
const IntroductionModel = require('../models/Introduction');
// Patrons (the setting; older Founding accounts count until the desk sets it) have the card and introductions
const isFounding = async (user) => PS.isPatron(user, user.curatorTier);

router.get('/introductions', async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  if (!(await isFounding(user))) return res.status(403).json({ success: false, code: 'NOT_FOUNDING', message: 'Introductions are for Patrons.' });
  const code = await I.codeFor(user);
  const list = await IntroductionModel.find({ curatorId: user._id }).sort({ createdAt: -1 }).limit(200).lean();
  res.json({
    success: true,
    data: {
      code,
      scanPath: `/scan/${code}`,
      landingPath: `/c/${code}`,
      rule: (() => {
        const R = require('../services/introRules');
        const t = R.introRulesText(R.introRulesOf(user));
        return { window: t.window, rescan: t.rescanText, goesTo: t.goesToText, windowText: t.windowText };
      })(),
      scans: await I.viewAll(list)
    }
  });
});

router.post('/introductions', async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  if (!(await isFounding(user))) return res.status(403).json({ success: false, code: 'NOT_FOUNDING', message: 'Introductions are for Patrons.' });
  if (!user.agreementSignedAt) return res.status(409).json({ success: false, code: 'PRACTICE_ACCOUNT', message: 'Sign your Curator agreement first. Until then this is a practice account and nothing is sent.' });
  try {
    await I.codeFor(user);
    const intro = await I.create(user, req.body || {}, { source: 'curator' });
    createAuditEntry({ user: req.user, action: 'CLIENT_INTRODUCED', entityType: 'Introduction', entityId: String(intro._id), details: `${intro.clientName} introduced by ${user.name}`, req }).catch(() => {});
    res.json({ success: true, data: { id: String(intro._id) } });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.status ? err.message : 'Could not send. Try again.' });
  }
});

/* ─────────────────────────── OrbAero Curator app additions ───────────────────────────
 *   PATCH  /me/preferences                     { theme, defaultView } kept on the account
 *   POST   /push-token  DELETE /push-token     { token, platform } (Expo push token of this phone)
 *   GET    /patron                             Patron referral summary (code, fee, totals, introductions, flights)
 *   PUT    /patron/payout-preference           { preference: bank_transfer | flight_credit }
 *   GET    /trips/:id/document-links           secure links made for this trip
 *   POST   /trips/:id/document-links           { docType, ref, file } → { id, url, expiresAt }
 *   DELETE /trips/:id/document-links/:linkId   revoke
 *   POST   /trips/:id/passengers/scan          { personKey, image, fileName } passport photo for the desk
 */

router.patch('/me/preferences', async (req, res) => {
  const body = req.body || {};
  const set = {};
  if (body.theme !== undefined) {
    if (!['system', 'dark', 'light'].includes(body.theme)) return res.status(400).json({ success: false, message: 'Theme is system, dark or light.' });
    set.themePreference = body.theme;
  }
  if (body.defaultView !== undefined) {
    if (!['full', 'referral'].includes(body.defaultView)) return res.status(400).json({ success: false, message: 'Open the app in full or referral.' });
    set.defaultView = body.defaultView;
  }
  if (!Object.keys(set).length) return res.status(400).json({ success: false, message: 'Nothing to save.' });
  const user = await User.findByIdAndUpdate(req.userId, { $set: set }, { new: true }).lean();
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  res.json({ success: true, data: { theme: user.themePreference || 'system', defaultView: user.defaultView || 'full' } });
});

router.post('/push-token', async (req, res) => {
  const body = req.body || {};
  try {
    await require('../services/pushService').register(req.userId, body.token, body.platform);
    res.json({ success: true });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.status ? err.message : 'Could not register this phone.' });
  }
});

router.delete('/push-token', async (req, res) => {
  const token = (req.body && req.body.token) || req.query.token;
  await require('../services/pushService').unregister(req.userId, token);
  res.json({ success: true });
});

router.get('/patron', async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  if (!PS.isPatron(user, user.curatorTier)) return res.status(403).json({ success: false, code: 'NOT_PATRON', message: 'The referral view is for Patrons.' });
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await PS.summary(user) });
});

router.put('/patron/payout-preference', async (req, res) => {
  const preference = req.body && req.body.preference;
  if (!['bank_transfer', 'flight_credit'].includes(preference)) return res.status(400).json({ success: false, message: 'Choose bank transfer or flight credit.' });
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  if (!PS.isPatron(user, user.curatorTier)) return res.status(403).json({ success: false, code: 'NOT_PATRON', message: 'Only Patrons choose how their fee is paid.' });
  const before = user.payoutPreference || 'bank_transfer';
  user.payoutPreference = preference;
  await user.save();
  if (before !== preference) {
    audit(req, 'patron_payout_preference', 'Curator', user._id, { from: before, to: preference });
    notifyDesk({
      curatorEmail: myEmail(req),
      event: 'patron_payout_preference',
      entityId: `CUR-${String(user._id).slice(-6).toUpperCase()}`,
      title: `${user.name || user.email} · Patron fee as ${preference === 'flight_credit' ? 'flight credit' : 'bank transfer'}`,
      message: `From now on the Patron fee is ${preference === 'flight_credit' ? 'kept as flight credit' : 'paid by bank transfer'}.`,
      link: `/curators/${user._id}`,
      priority: 'low'
    }).catch(() => {});
  }
  res.json({ success: true, data: { payoutPreference: preference } });
});

/* Secure document links */
const DOC_FILES = ['agreement', 'certificate', 'signed_upload'];
const apiBase = (req) => String(process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '').replace(/\/api$/, '');
function tripEnd(b) {
  const dates = P.liveLegs(b)
    .map((l) => l && l.flightDate && new Date(`${String(l.flightDate).slice(0, 10)}T23:59:00Z`).getTime())
    .filter((t) => Number.isFinite(t));
  return dates.length ? new Date(Math.max(...dates) + 7 * P.DAY) : new Date(Date.now() + 30 * P.DAY);
}
const linkView = (l, req) => ({
  id: String(l._id),
  docType: l.docType,
  ref: l.ref,
  file: l.file,
  url: l.revokedAt ? '' : `${apiBase(req)}/api/public/doc/${l.token}`,
  expiresAt: l.expiresAt,
  revokedAt: l.revokedAt,
  views: l.views || 0,
  createdAt: l.createdAt
});

router.get('/trips/:id/document-links', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const list = await DocumentLink.find({ bookingId: { $in: found.g.versions.map((v) => v._id) } }).sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: list.map((l) => linkView(l, req)) });
});

router.post('/trips/:id/document-links', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc } = found;
  if (!P.isBooked(doc)) return res.status(409).json({ success: false, message: 'Secure links exist once the trip is booked.' });
  const body = req.body || {};
  const file = DOC_FILES.includes(body.file) ? body.file : '';
  const ref = String(body.ref || '').slice(0, 60);
  const docType = String(body.docType || (file ? 'charter_agreement' : '')).slice(0, 40);
  const b = doc.toObject();
  if (!file) {
    // Documents the desk renders (quote, invoice, brief…) travel inside the client trip page while it is shared
    const st = CL.linkState(b, body.origin);
    if (st.state === 'shared' && st.url) return res.json({ success: true, data: { kind: 'trip_page', url: st.url, expiresAt: st.expiresAt } });
    return res.status(409).json({
      success: false,
      code: 'NO_SECURE_FILE',
      message: 'This document goes as a PDF file, or share the client trip page first: it carries the documents.'
    });
  }
  // The version the reference names (CA-FE1234-002 → version 002), else the trip's main version
  const ver = (ref.match(/-(\d{3})$/) || [])[1];
  const version = (ver && g.versions.find((x) => P.versionOf(x) === ver)) || g.booked || g.latest;
  const src = await Booking.findById(version._id).select('signedDocuments wetSignature').lean();
  const has = file === 'signed_upload' ? Boolean(src && src.wetSignature && src.wetSignature.file) : Boolean(src && (src.signedDocuments || []).some((f) => f && f.kind === file));
  if (!has) return res.status(404).json({ success: false, message: 'This file is not ready yet.' });
  const link = await DocumentLink.create({
    token: crypto.randomBytes(24).toString('base64url'),
    bookingId: version._id,
    tripToken: g.token,
    docType,
    ref,
    file,
    createdBy: req.user.name || req.user.email,
    createdByEmail: myEmail(req),
    expiresAt: tripEnd(b)
  });
  audit(req, 'document_link_created', 'Booking', `TRI-${g.token}`, { ref, file });
  res.status(201).json({ success: true, data: { kind: 'file', ...linkView(link.toObject(), req) } });
});

router.delete('/trips/:id/document-links/:linkId', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const id = String(req.params.linkId);
  const q = /^[a-f0-9]{24}$/i.test(id) ? { _id: id } : { token: id };
  const link = await DocumentLink.findOne({ ...q, bookingId: { $in: found.g.versions.map((v) => v._id) } });
  if (!link) return res.status(404).json({ success: false, message: 'Link not found' });
  if (!link.revokedAt) {
    link.revokedAt = new Date();
    link.revokedBy = req.user.name || req.user.email;
    await link.save();
    audit(req, 'document_link_revoked', 'Booking', `TRI-${found.g.token}`, { ref: link.ref });
  }
  res.json({ success: true, data: linkView(link.toObject(), req) });
});

/* Passport scan: the photo goes to the passenger record; the desk reads and verifies it */
const IMAGE_HEAD = /^data:(image\/(?:jpeg|jpg|png|heic|heif|webp)|application\/pdf);base64,/;
const isImageData = (v) => {
  const m = String(v || '').match(IMAGE_HEAD);
  return Boolean(m) && v.length > m[0].length + 100 && /^[A-Za-z0-9+/=\r\n]+$/.test(v.slice(m[0].length));
};
/** A passport photo sent for this trip, so the Curator can look at what went to the desk. */
router.get('/trips/:id/passengers/scans/:scanId/image', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g } = found;
  if (!/^[a-f0-9]{24}$/i.test(String(req.params.scanId || ''))) return res.status(404).json({ success: false, message: 'Photo not found' });
  const versionIds = (g.versions || []).map((x) => String(x._id));
  const scan = await PassportScan.findById(req.params.scanId).select('+image').lean();
  if (!scan || (scan.tripToken !== g.token && !versionIds.includes(String(scan.bookingId)))) return res.status(404).json({ success: false, message: 'Photo not found' });
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { fileName: scan.fileName || 'passport.jpg', dataUrl: scan.image } });
});

router.post('/trips/:id/passengers/scan', async (req, res) => {
  const found = await tripDoc(req, res);
  if (!found) return;
  const { g, doc, request } = found;
  if (!P.isBooked(doc) || doc.isCancelled) return res.status(409).json({ success: false, message: 'Passports are added once the trip is booked.' });
  const body = req.body || {};
  const image = typeof body.image === 'string' ? body.image : '';
  if (!image || image.length > 9 * 1024 * 1024 || !isImageData(image)) {
    return res.status(400).json({ success: false, message: 'Take a clear photo of the passport page (JPEG, PNG or PDF, up to 6 MB).' });
  }
  const people = LP.view(doc.toObject(), []).people || [];
  const key = String(body.personKey || '').slice(0, 80);
  const person = key ? people.find((p) => p.key === key) : null;
  const scan = await PassportScan.create({
    bookingId: doc._id,
    tripToken: g.token,
    personKey: person ? person.key : key,
    personName: person ? person.name : '',
    fileName: String(body.fileName || 'passport.jpg').replace(/[^\w. -]/g, '').slice(0, 80) || 'passport.jpg',
    image,
    bytes: Math.round((image.length * 3) / 4),
    uploadedBy: req.user.name || req.user.email,
    uploadedByEmail: myEmail(req)
  });
  const who = person && person.name ? person.name : 'a passenger';
  await tellDesk(req, request, `Passport photo sent for ${who} on TRI-${g.token}. Please read and verify the details.`);
  notifyDesk({
    curatorEmail: myEmail(req),
    event: 'passport_scan',
    entityId: `TRI-${g.token}`,
    title: `Passport photo · ${who} · TRI-${g.token}`,
    message: `${req.user.name || req.user.email} sent a passport photo. Read it and fill in the passenger's details.`,
    link: `/trips/${g.token}/passengers`,
    priority: 'medium'
  }).catch(() => {});
  audit(req, 'curator_passport_scan', 'Booking', doc.id || doc._id, { trip: `TRI-${g.token}`, person: person ? person.key : '' });
  res.status(201).json({ success: true, data: { id: String(scan._id), status: 'new', person: person ? person.name : '' } });
});

module.exports = router;
