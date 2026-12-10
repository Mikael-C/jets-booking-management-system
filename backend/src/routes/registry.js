/**
 * Documents and money across trips:
 *   GET  /api/registry/invoices                 invoices + credit notes (Invoices & credit notes page)
 *   GET  /api/registry/payments                 payment rows + KPIs (Payments page)
 *   GET  /api/registry/contracts                charter agreements (Contracts page)
 *   GET  /api/registry/flight-briefs            flight briefs (Flight briefs page)
 *   GET  /api/registry/trips/:id/ledger         one trip's Accounting tab
 *   GET  /api/registry/trips/:id/revisions      one trip's Revisions tab (?from=&to= compares two versions)
 *   POST /api/registry/trips/:id/invoices       new invoice
 *   POST /api/registry/trips/:id/combine        combine open invoices into one
 *   POST /api/registry/trips/:id/revised-invoice one invoice for the booking's revised price (replaces the earlier ones)
 *   POST /api/registry/trips/:id/credit-notes   new credit note (optionally with an invoice for the remainder)
 *   POST /api/registry/trips/:id/payments       record a payment (or proof of a wire)
 *   POST /api/registry/trips/:id/payments/:paymentId/confirm
 *   POST /api/registry/trips/:id/invoices/:number/payment-link
 *   POST /api/registry/trips/:id/invoices/:number/remind
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const mongoose = require('mongoose');
const axios = require('axios');
const Booking = require('../models/Booking');
const Contact = require('../models/Contact');
const { createAuditEntry } = require('../services/auditService');
const ledger = require('../services/ledgerService');
const revisions = require('../services/revisionService');

let User = null;
try {
  User = require('../models/User');
} catch {
  User = null;
}

let sendEmail = null;
try {
  ({ sendEmail } = require('../services/emailService'));
} catch {
  sendEmail = null;
}

const { toIsoFromGerman, ensureLedger, computeLedger, syncSummary, tripToken, versionOf, isBooked, firstDeparture, routeLabel, clientName, nextNumber, round2, DAY } = ledger;

const audit = async (req, action, entityId, details) => {
  if (!req.user) return;
  try {
    await createAuditEntry({ user: req.user, action, entityType: 'Booking', entityId: String(entityId), details });
  } catch {
    // never block a money action on the audit log
  }
};

const findBooking = async (id) => {
  if (!id) return null;
  if (mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === String(id)) {
    const byId = await Booking.findOne({ _id: id, isDeleted: { $ne: true } });
    if (byId) return byId;
  }
  return Booking.findOne({
    isDeleted: { $ne: true },
    $or: [{ id }, { tripNumber: id }, { bookingRevisionId: id }, { invoiceNumber: id }, { quoteId: id }]
  });
};

const siblingsOf = async (b) => {
  const or = [];
  if (b.tripId) or.push({ tripId: b.tripId });
  if (b.quoteGroupId) or.push({ quoteGroupId: b.quoteGroupId });
  if (!or.length) return [];
  return Booking.find({ isDeleted: { $ne: true }, $or: or }).select('quoteVersion isBooked status isCancelled cancellationReason createdAt tripId').lean();
};

async function ledgerResponse(doc) {
  const siblings = await siblingsOf(doc);
  return computeLedger(doc.toObject ? doc.toObject() : doc, siblings);
}

/** Latest live version of each trip (for the cross-trip pages). */
function latestBooked(bookings) {
  const map = new Map();
  bookings.forEach((b) => {
    if (!isBooked(b) || b.isCancelled) return;
    const key = tripToken(b);
    const cur = map.get(key);
    if (!cur || (Number(b.quoteVersion) || 1) > (Number(cur.quoteVersion) || 1)) map.set(key, b);
  });
  return Array.from(map.values());
}

/** Loads booked trips and writes the ledger for older ones (once). */
async function loadBookedTrips() {
  const docs = await Booking.find({ isDeleted: { $ne: true }, isCancelled: { $ne: true } }).sort({ updatedAt: -1 }).limit(1000);
  const booked = docs.filter((d) => isBooked(d));
  for (const d of booked) {
    if (ensureLedger(d)) {
      try {
        await d.save();
      } catch {
        // a single bad record must not break the list
      }
    }
  }
  return latestBooked(booked.map((d) => d.toObject()));
}

// ---------------------------------------------------------------- lists

router.get('/invoices', async (req, res) => {
  const trips = await loadBookedTrips();
  const rows = [];
  trips.forEach((b) => {
    const l = computeLedger(b);
    const t = l.tripToken;
    l.invoices.forEach((inv) => {
      rows.push({
        id: `${l.bookingId}:${inv.number}`,
        bookingId: l.bookingId,
        number: inv.number,
        type: inv.kind === 'combined' ? 'Combined invoice' : inv.kind === 'revised_total' ? 'Revised total invoice' : 'Invoice',
        kind: 'invoice',
        trip: `TRI-${t}`,
        tripToken: t,
        client: l.clientName,
        date: inv.issuedAt,
        amount: inv.amount,
        open: inv.open,
        currency: l.currency,
        appliesTo: inv.purpose || 'Charter',
        status: inv.status,
        combined: inv.kind === 'combined' || inv.status === 'combined',
        replacedBy: inv.replacedBy || '',
        paymentLink: inv.paymentLink ? inv.paymentLink.url : ''
      });
    });
    l.creditNotes.forEach((n) => {
      rows.push({
        id: `${l.bookingId}:${n.number}`,
        bookingId: l.bookingId,
        number: n.number,
        type: n.direction === 'charge' ? 'Credit note · charge' : 'Credit note',
        kind: 'credit_note',
        trip: `TRI-${t}`,
        tripToken: t,
        client: l.clientName,
        date: n.issuedAt,
        amount: n.direction === 'credit' ? -n.amount : n.amount,
        open: 0,
        currency: l.currency,
        appliesTo: n.against || n.reasonCategory,
        status: 'issued',
        combined: false,
        internalNote: n.internalNote,
        reasonCategory: n.reasonCategory
      });
    });
  });
  rows.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  res.json({ success: true, data: rows });
});

router.get('/payments', async (req, res) => {
  const trips = await loadBookedTrips();
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = [];
  let receivedMonth = 0;
  let receivedCount = 0;
  let awaiting = 0;
  const awaitingTrips = new Set();
  let overdue = 0;
  const soonUnpaid = [];

  trips.forEach((b) => {
    const l = computeLedger(b);
    const dep = l.departure ? new Date(l.departure) : null;
    const base = {
      bookingId: l.bookingId,
      trip: `TRI-${l.tripToken}`,
      tripToken: l.tripToken,
      departure: l.departure,
      client: l.clientName,
      clientEmail: l.clientEmail,
      currency: l.currency
    };
    l.payments.forEach((p) => {
      if (p.status === 'received' && p.receivedAt && new Date(p.receivedAt) >= monthStart) {
        receivedMonth += p.amount;
        receivedCount += 1;
      }
      const inv = l.invoices.find((i) => i.number === p.invoiceNumber);
      rows.push({
        ...base,
        id: `p:${l.bookingId}:${p.id}`,
        kind: 'payment',
        paymentId: p.id,
        status: p.status === 'received' ? 'paid' : 'proof_uploaded',
        invoice: p.invoiceNumber,
        purpose: inv ? inv.purpose : 'Charter',
        amount: p.amount,
        due: inv ? inv.dueDate : null,
        method: p.method === 'card' ? `Card${p.provider ? ` · ${p.provider}` : ''}` : 'Bank transfer',
        methodKey: p.method,
        proofName: p.proofName || (p.method === 'card' ? 'auto' : ''),
        proofUrl: p.proofUrl || '',
        date: p.receivedAt || p.createdAt
      });
    });
    l.invoices
      .filter((i) => ['unpaid', 'overdue', 'part_paid'].includes(i.status) && i.open > 0)
      .forEach((inv) => {
        awaiting += inv.open;
        awaitingTrips.add(l.tripToken);
        if (inv.status === 'overdue') overdue += inv.open;
        if (dep && dep.getTime() - now.getTime() < 3 * DAY && dep.getTime() > now.getTime() - DAY) {
          soonUnpaid.push({ trip: `TRI-${l.tripToken}`, amount: inv.open, currency: l.currency });
        }
        rows.push({
          ...base,
          id: `i:${l.bookingId}:${inv.number}`,
          kind: 'invoice',
          status: inv.status === 'overdue' ? 'overdue' : 'awaiting',
          invoice: inv.number,
          purpose: inv.purpose || 'Charter',
          amount: inv.open,
          due: inv.dueDate,
          method: inv.paymentLink && inv.paymentLink.provider === 'Stripe' ? 'Card · Stripe' : 'Bank transfer',
          methodKey: inv.paymentLink && inv.paymentLink.provider === 'Stripe' ? 'card' : 'bank_transfer',
          proofName: '',
          proofUrl: '',
          paymentLink: inv.paymentLink ? inv.paymentLink.url : '',
          date: inv.issuedAt
        });
      });
  });
  rows.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  res.json({
    success: true,
    data: {
      rows,
      kpis: {
        received: round2(receivedMonth),
        receivedCount,
        month: monthStart.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
        awaiting: round2(awaiting),
        awaitingTrips: awaitingTrips.size,
        overdue: round2(overdue),
        soonUnpaidCount: soonUnpaid.length,
        soonUnpaidFirst: soonUnpaid[0] || null
      }
    }
  });
});

router.get('/contracts', async (req, res) => {
  const docs = await Booking.find({ isDeleted: { $ne: true } }).sort({ updatedAt: -1 }).limit(1000).lean();
  const now = Date.now();
  const rows = [];
  docs.forEach((b) => {
    const s = String(b.status || '').toLowerCase();
    const qs = String(b.quoteStatus || '').toLowerCase();
    const booked = isBooked(b);
    const signed = Boolean(
      b.isContractSigned ||
      (b.contractSignature && b.contractSignature.signedAt) ||
      (b.wetSignature && b.wetSignature.confirmedAt)
    );
    const sent = signed || booked || ['sent', 'accepted', 'viewed'].includes(qs) || ['quote_sent', 'contract_sent', 'client_review'].includes(s);
    if (!sent) return;
    if (b.isCancelled && !booked) return;
    const t = tripToken(b);
    const v = versionOf(b);
    const exp = b.quoteExpirationDate ? new Date(b.quoteExpirationDate) : null;
    const expired = !signed && !booked && exp && !isNaN(exp.getTime()) && exp.getTime() < now;
    const sentAt = b.quoteSentAt || b.contractSentAt || b.agreementSentAt || b.createdAt;
    rows.push({
      id: b.id || String(b._id),
      bookingId: b.id || String(b._id),
      contract: `CA-${t}-${v}`,
      tripVersion: `${booked ? 'TRI' : 'QUO'}-${t}-${v}`,
      tripToken: t,
      client: clientName(b),
      value: round2(b.pricing && b.pricing.totalFlightPrice),
      currency: (b.pricing && b.pricing.currency) || 'EUR',
      sentAt: sentAt ? new Date(sentAt).toISOString() : null,
      sentVia: b.agentName ? 'Curator' : 'Client',
      signedAt: signed
        ? (b.contractSignature && b.contractSignature.signedAt) ||
          (b.wetSignature && b.wetSignature.confirmedAt) ||
          toIsoFromGerman(b.contractSignedDate || b.contractDate) ||
          (b.updatedAt ? new Date(b.updatedAt).toISOString() : null)
        : null,
      signedVia: signed ? (b.contractSignedBy ? `${b.contractSignedBy}` : 'e-sign') : '',
      termsVersion: b.termsVersion || 'T&C v1.0',
      status: signed ? 'signed' : expired ? 'expired' : 'awaiting'
    });
  });
  res.json({ success: true, data: rows });
});

router.get('/flight-briefs', async (req, res) => {
  const docs = await Booking.find({ isDeleted: { $ne: true } }).sort({ updatedAt: -1 }).limit(1000).lean();
  const booked = docs.filter((b) => isBooked(b) || (b.isCancelled && b.lastBriefIssuedAt));
  // Contacts for passport checks
  const ids = new Set();
  const names = new Set();
  booked.forEach((b) =>
    ((b.legs || [])[0]?.passengers || []).forEach((p) => {
      if (p.contactId) ids.add(String(p.contactId));
      if (p.fullName) names.add(String(p.fullName).trim());
    })
  );
  const contacts = ids.size || names.size
    ? await Contact.find({ $or: [{ id: { $in: Array.from(ids) } }, { fullName: { $in: Array.from(names) } }] })
        .select('id fullName passportDetails idDetails')
        .lean()
        .catch(() => [])
    : [];
  const hasDoc = (p) => {
    if (p.passportNumber && String(p.passportNumber).length >= 5) return true;
    const c = contacts.find((x) => (p.contactId && String(x.id) === String(p.contactId)) || x.fullName === p.fullName);
    const num = c?.passportDetails?.passportNumber || c?.idDetails?.idNumber;
    return Boolean(num && String(num).length >= 5);
  };
  const now = Date.now();
  const rows = booked.map((b) => {
    const t = tripToken(b);
    const v = versionOf(b);
    const legs = (b.legs || []).filter((l) => !l.isCancelled);
    const leg = legs[0] || {};
    const dep = firstDeparture(b);
    const isCancelled = Boolean(b.isCancelled || b.status === 'cancelled' || b.tripCancellation);
    const missingPassports = isCancelled ? 0 : (leg.passengers || []).filter((p) => !hasDoc(p)).length;
    const missingReg = isCancelled ? false : legs.some((l) => !l.aircraftRegistration || !l.flightNumber);
    const weaponPending = isCancelled ? false : legs.some((l) => l.weapons && l.weapons.onBoard && (l.weapons.clearances || []).some((c) => c.status !== 'cleared'));
    const readiness = [];
    if (missingPassports) readiness.push(`${missingPassports} passport${missingPassports === 1 ? '' : 's'}`);
    if (missingReg) readiness.push('Reg / flight no.');
    if (weaponPending) readiness.push('Weapon clearance');
    const sentToCurator = (b.itineraryActivity || []).some((a) => a.group === 'brief' && /curator/i.test(a.text || ''));
    let status = 'draft';
    if (b.isCancelled) status = 'cancelled';
    else if (dep && dep.getTime() < now - DAY && b.lastBriefIssuedAt) status = 'final';
    else if (b.lastBriefIssuedAt) status = 'sent';
    return {
      id: b.id || String(b._id),
      bookingId: b.id || String(b._id),
      brief: `FB-${t}-${v}`,
      trip: `TRI-${t}`,
      tripToken: t,
      departure: dep ? dep.toISOString() : null,
      departureLocal: leg.flightDate ? `${leg.flightDate} ${leg.departureTimeLocal || ''}`.trim() : '',
      route: routeLabel(b).split(' → ').slice(0, 2).join(' → ') + (legs.length > 1 ? ` +${legs.length - 1}` : ''),
      aircraft: leg.aircraftType || (b.aircraft && b.aircraft.name) || '—',
      tail: leg.aircraftRegistration || 'TBA',
      pax: (leg.passengers || []).length || leg.paxCount || 0,
      readiness,
      sentTo: b.lastBriefIssuedAt ? (sentToCurator ? 'Client + Curator' : 'Client') : '',
      sentAt: b.lastBriefIssuedAt || null,
      status
    };
  });
  rows.sort((a, b) => new Date(b.departure || 0) - new Date(a.departure || 0));
  res.json({ success: true, data: rows });
});

// ---------------------------------------------------------------- one trip

async function loadTrip(req, res) {
  const doc = await findBooking(req.params.id);
  if (!doc) {
    res.status(404).json({ success: false, message: 'Trip not found' });
    return null;
  }
  // A Curator reaches only their own trips here
  if (req.user && req.user.role === 'agent') {
    const mine = String(doc.agentEmail || '').toLowerCase() === String(req.user.email || '').toLowerCase();
    if (!mine) {
      res.status(404).json({ success: false, message: 'Trip not found' });
      return null;
    }
  }
  if (ensureLedger(doc)) await doc.save();
  res.locals.tripToken = String(doc.tripId || doc.tripNumber || doc.quoteReference || '');
  return doc;
}

/**
 * Tells the trip's Curator about a money document: a message on the trip thread and a bell notice.
 * Invoices go to the Curator's trip page as soon as they are made; credit notes only when the desk sends them.
 */
async function tellCurator(doc, req, { title, text }) {
  if (!doc || !doc.agentEmail) return;
  try {
    const { postToCurator } = require('../services/curatorThread');
    const { notify, curatorUser } = require('../services/notificationService');
    await postToCurator(doc, { text, user: req.user }).catch(() => {});
    const who = await curatorUser(doc.agentEmail).catch(() => null);
    if (who) await notify(who, { event: 'document_shared', ref: String(doc.tripId || ''), title, text, link: '/agent/trips', priority: 'medium' }).catch(() => {});
  } catch {
    // the notice is best effort; the document itself is saved
  }
}
const moneyText = (n, cur) => `${cur === 'EUR' ? '€' : cur === 'USD' ? '$' : cur === 'GBP' ? '£' : `${cur || ''} `}${Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function saveAndRespond(doc, res) {
  const l = await ledgerResponse(doc);
  syncSummary(doc, l);
  doc.markModified('invoices');
  doc.markModified('payments');
  doc.markModified('creditNotes');
  await doc.save();
  res.json({ success: true, data: await ledgerResponse(doc) });
}

router.get('/trips/:id/revisions', async (req, res) => {
  const doc = await findBooking(req.params.id);
  if (!doc) return res.status(404).json({ success: false, message: 'Trip not found' });
  const or = [];
  if (doc.tripId) or.push({ tripId: doc.tripId });
  if (doc.quoteGroupId) or.push({ quoteGroupId: doc.quoteGroupId });
  const versions = or.length
    ? await Booking.find({ isDeleted: { $ne: true }, $or: or }).lean()
    : [doc.toObject()];
  if (!versions.some((v) => String(v._id) === String(doc._id))) versions.push(doc.toObject());

  // Who made each version: names from the user list
  const names = new Map();
  const emails = [...new Set(versions.map((v) => v.revisedByEmail || v.createdByEmail).filter(Boolean))];
  if (User && emails.length) {
    try {
      const users = await User.find({ email: { $in: emails } }).select('email name firstName lastName').lean();
      users.forEach((u) => names.set(u.email, u.name || [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email));
    } catch {
      // names are a nicety
    }
  }

  const result = revisions.buildRevisions(versions, names);
  const rowsAsc = [...result.rows].reverse();
  const from = req.query.from ? Number(req.query.from) : rowsAsc.length > 1 ? rowsAsc[rowsAsc.length - 2].version : rowsAsc[0] && rowsAsc[0].version;
  const to = req.query.to ? Number(req.query.to) : result.latestVersion;
  const compare = from && to ? revisions.compareVersions(versions, from, to) : { from, to, lines: [] };
  // Operators are internal: Curators never see their names in version notes (build pack §15 #4)
  if (req.user && req.user.role === 'agent') {
    const clean = (t) => String(t || '').split(' · ').filter((x) => !/^Operator:/i.test(x.trim())).join(' · ');
    result.rows = result.rows.map((r) => ({ ...r, whatChanged: clean(r.whatChanged) }));
    compare.lines = (compare.lines || []).filter((l) => !/operator/i.test(typeof l === 'string' ? l : l && (l.label || l.field || l.text || '')));
  }
  res.json({ success: true, data: { ...result, count: result.rows.length, compare } });
});

router.get('/trips/:id/ledger', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  res.json({ success: true, data: await ledgerResponse(doc) });
});

router.post('/trips/:id/invoices', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  const amount = round2(req.body.amount);
  if (!(amount > 0)) return res.status(400).json({ success: false, message: 'Amount must be more than zero' });
  const l = await ledgerResponse(doc);
  const dep = firstDeparture(doc);
  const inv = {
    number: l.nextInvoiceNumber,
    kind: req.body.kind || 'additional',
    purpose: req.body.purpose || 'Additional service',
    line: req.body.line || req.body.purpose || 'Additional service',
    amount,
    currency: l.currency,
    versionLabel: l.versionLabel,
    issuedAt: new Date().toISOString(),
    // Later invoices are due on issue (Obi: 100 % on signature); never a date before the issue day
    dueDate: req.body.dueDate && new Date(req.body.dueDate).getTime() >= new Date(new Date().toISOString().slice(0, 10)).getTime() ? req.body.dueDate : new Date().toISOString(),
    status: 'open',
    reminders: []
  };
  doc.invoices = [...(doc.invoices || []), inv];
  await audit(req, 'INVOICE_CREATED', doc.id || doc._id, `Invoice ${inv.number} · ${inv.line} · ${amount}`);
  await saveAndRespond(doc, res);
  // The invoice is on the Curator's trip page right away: tell them which one
  tellCurator(doc, req, {
    title: `New invoice ${inv.number}`,
    text: `Invoice ${inv.number} · ${inv.line} · ${moneyText(amount, inv.currency)} is on ${String(doc.tripId || 'the trip').toUpperCase()} under Documents${inv.dueDate ? `, due ${new Date(inv.dueDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}.`
  });
});

// POST /api/registry/trips/:id/invoices/:number/reissue · one clean invoice for what is still open on an invoice
// that was partly credited: the open part is credited (credit note) and a new invoice is issued for it.
// The net due does not change; the client gets one invoice with the balance to pay.
router.post('/trips/:id/invoices/:number/reissue', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  if (req.user && req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Only the desk can reissue invoices' });
  const l = await ledgerResponse(doc);
  const inv = l.invoices.find((i) => i.number === req.params.number);
  if (!inv || ['combined', 'void', 'credited', 'paid'].includes(inv.status)) {
    return res.status(400).json({ success: false, message: 'Only an open invoice can be reissued for its balance' });
  }
  const balance = round2(inv.open);
  if (!(balance > 0)) return res.status(400).json({ success: false, message: 'Nothing is open on this invoice' });
  const now = new Date().toISOString();
  const note = {
    id: `cn-${crypto.randomUUID()}`,
    number: l.nextCreditNoteNumber,
    against: inv.number,
    direction: 'credit',
    reasonCategory: 'Reissue',
    internalNote: `Open balance moved to a new invoice`,
    amount: balance,
    issuedAt: now,
    // Issued documents go to the Curator's trip page with a message (P1-7)
    sharedWithCurator: true,
    sharedAt: now
  };
  doc.creditNotes = [note, ...(doc.creditNotes || [])];
  const tmp = computeLedger(doc.toObject());
  const fresh = {
    number: tmp.nextInvoiceNumber,
    kind: 'remainder',
    purpose: 'Balance',
    line: `Balance of ${inv.number}${inv.credited > 0 ? ` after credit` : ''}`,
    amount: balance,
    currency: l.currency,
    versionLabel: l.versionLabel,
    issuedAt: now,
    dueDate: new Date().toISOString(),
    status: 'open',
    reissuedFrom: inv.number,
    reminders: []
  };
  doc.invoices = [...(doc.invoices || []), fresh];
  await audit(req, 'INVOICE_REISSUED', doc.id || doc._id, `${inv.number}: balance ${balance} credited (${note.number}) and reissued as ${fresh.number}`);
  await saveAndRespond(doc, res);
  tellCurator(doc, req, {
    title: `New invoice ${fresh.number}`,
    text: `Invoice ${fresh.number} · ${moneyText(balance, fresh.currency)} is the balance still to pay on ${String(doc.tripId || 'the trip').toUpperCase()}; it replaces the open amount on ${inv.number}.`
  });
});

// POST /api/registry/trips/:id/revised-invoice · after a booking revision, one invoice for the booking's new price.
// The invoices it replaces are closed with credit notes for what is left on them and their payments move to the new
// invoice, so the net due does not change; the client and the Curator get one invoice that matches the price.
router.post('/trips/:id/revised-invoice', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  if (req.user && !['super_admin', 'admin', 'finance', 'operations'].includes(req.user.role)) {
    return res.status(403).json({ success: false, message: 'Only the desk can issue invoices' });
  }
  const out = ledger.issueRevisedInvoice(doc, { by: (req.user && (req.user.name || req.user.email)) || '' });
  if (out.error) return res.status(400).json({ success: false, message: out.error });
  const inv = out.invoice;
  await audit(req, 'INVOICE_REVISED_TOTAL', doc.id || doc._id, `Revised total invoice ${inv.number} · ${inv.amount} replaces ${out.replaced.join(', ')} (closed by ${out.creditNotes.join(', ')})`);
  await saveAndRespond(doc, res);
  tellCurator(doc, req, {
    title: `Revised invoice ${inv.number}`,
    text: `Invoice ${inv.number} · ${moneyText(inv.amount, inv.currency)} is the invoice for the revised price of ${String(doc.tripId || 'the trip').toUpperCase()}. It replaces ${out.replaced.join(', ')}, closed by credit note ${out.creditNotes.join(', ')}. It is under Documents.`
  });
});

router.post('/trips/:id/combine', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  const l = await ledgerResponse(doc);
  const open = l.invoices.filter((i) => ['unpaid', 'overdue', 'part_paid'].includes(i.status) && i.open > 0);
  if (open.length < 2) {
    return res.status(400).json({ success: false, message: 'Combining needs at least two open invoices on this trip' });
  }
  const number = l.nextInvoiceNumber;
  const oldNumbers = open.map((o) => o.number);
  // The combined invoice carries the full amounts; payments and credits move with it, so nothing counts twice
  const total = round2(open.reduce((s, i) => s + i.amount, 0));
  const dueDates = open.map((i) => i.dueDate).filter(Boolean).sort();
  doc.invoices = (doc.invoices || []).map((i) => (oldNumbers.includes(i.number) ? { ...i, status: 'combined', combinedInto: number } : i));
  doc.payments = (doc.payments || []).map((p) => (oldNumbers.includes(p.invoiceNumber) ? { ...p, invoiceNumber: number } : p));
  doc.creditNotes = (doc.creditNotes || []).map((n) => (oldNumbers.includes(n.against) ? { ...n, against: number } : n));
  doc.invoices.push({
    number,
    kind: 'combined',
    purpose: 'Combined',
    line: `Combined · ${oldNumbers.join(', ')}`,
    amount: total,
    currency: l.currency,
    versionLabel: l.versionLabel,
    issuedAt: new Date().toISOString(),
    dueDate: dueDates[0] || null,
    status: 'open',
    combinedFrom: oldNumbers,
    reminders: []
  });
  await audit(req, 'INVOICES_COMBINED', doc.id || doc._id, `Combined ${open.map((o) => o.number).join(', ')} into ${number}`);
  await saveAndRespond(doc, res);
});

router.post('/trips/:id/credit-notes', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  const l = await ledgerResponse(doc);
  const against = l.invoices.find((i) => i.number === req.body.against);
  if (!against) return res.status(400).json({ success: false, message: 'Pick the invoice the credit note is against' });
  const creditAmount = round2(req.body.amount);
  const output = ['credit_only', 'invoice_remainder', 'both'].includes(req.body.output) ? req.body.output : 'credit_only';
  const maxCredit = round2(against.amount - against.credited);
  if (!(creditAmount > 0)) return res.status(400).json({ success: false, message: 'Credit amount must be more than zero' });
  if (creditAmount > maxCredit + 0.005) {
    return res.status(400).json({ success: false, message: `Credit can't be more than what is left on ${against.number} (${maxCredit})` });
  }
  const now = new Date().toISOString();
  const notes = [];
  const fullCredit = output !== 'credit_only' ? maxCredit : creditAmount;
  notes.push({
    id: `cn-${crypto.randomUUID()}`,
    number: l.nextCreditNoteNumber,
    against: against.number,
    direction: 'credit',
    reasonCategory: req.body.reasonCategory || 'Credit',
    internalNote: req.body.internalNote || '',
    cancellationFeePct: Number(req.body.cancellationFeePct) || 0,
    amount: fullCredit,
    issuedAt: now,
    // Issued documents go to the Curator's trip page with a message, as invoices do (P1-7)
    sharedWithCurator: true,
    sharedAt: now
  });
  doc.creditNotes = [...notes, ...(doc.creditNotes || [])];
  let remainderInvoice = null;
  if (output !== 'credit_only') {
    const remainder = round2(maxCredit - creditAmount);
    if (remainder > 0) {
      const tmp = computeLedger(doc.toObject());
      remainderInvoice = {
        number: tmp.nextInvoiceNumber,
        kind: 'remainder',
        purpose: req.body.reasonCategory === 'Cancellation' ? 'Cancellation fee' : 'Remainder',
        line: `${req.body.reasonCategory === 'Cancellation' ? `Cancellation fee ${Number(req.body.cancellationFeePct) || 0} %` : 'Remainder'} · after ${notes[0].number}`,
        amount: remainder,
        currency: l.currency,
        versionLabel: l.versionLabel,
        issuedAt: now,
        dueDate: new Date().toISOString(),
        status: 'open',
        reminders: []
      };
      doc.invoices = [...(doc.invoices || []), remainderInvoice];
    }
  }
  if (req.body.reasonCategory === 'Cancellation' && req.body.cancelTrip) {
    // A cancelled trip keeps its version live (isCancelled means "replaced by a newer version" and would hide it)
    doc.status = 'cancelled';
    doc.cancellationReason = req.body.internalNote || 'Cancelled by client';
    if (!doc.tripCancellation) {
      doc.set('tripCancellation', {
        at: now,
        by: (req.user && (req.user.name || req.user.email)) || 'Desk',
        reason: 'Cancelled by client',
        note: req.body.internalNote || '',
        feePct: Number(req.body.cancellationFeePct) || 0,
        creditNotes: notes.map((n) => n.number)
      });
    }
  }
  await audit(req, 'CREDIT_NOTE_ISSUED', doc.id || doc._id, `Credit note ${notes[0].number} · ${fullCredit} against ${against.number}${remainderInvoice ? ` · invoice ${remainderInvoice.number} for ${remainderInvoice.amount}` : ''}`);
  await saveAndRespond(doc, res);
  tellCurator(doc, req, {
    title: `New credit note ${notes[0].number}`,
    text: `Credit note ${notes[0].number} · ${moneyText(fullCredit, l.currency)} against ${against.number}${req.body.reasonCategory ? ` (${req.body.reasonCategory})` : ''} is on ${String(doc.tripId || 'the trip').toUpperCase()} under Documents.`
  });
  if (remainderInvoice) {
    tellCurator(doc, req, {
      title: `New invoice ${remainderInvoice.number}`,
      text: `Invoice ${remainderInvoice.number} · ${remainderInvoice.line} · ${moneyText(remainderInvoice.amount, remainderInvoice.currency)} is on ${String(doc.tripId || 'the trip').toUpperCase()} under Documents.`
    });
  }
});

// ---------------------------------------------------------------- cancelling a booked trip
// The Curator (or the desk) asks with a reason; the desk confirms, applying the cancellation terms (fee can be
// overridden). Confirming makes the credit notes and marks the trip cancelled.
const CX = require('../services/cancellationService');
const DESK_ROLES_CX = ['super_admin', 'admin', 'operations', 'finance'];
const isDesk = (req) => DESK_ROLES_CX.includes(req.user && req.user.role);
const cleanText = (v, max = 500) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);

router.get('/trips/:id/cancellation', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  const { getSettings } = require('../services/settingsService');
  const settings = await getSettings().catch(() => ({}));
  const feePct = req.query.feePct !== undefined && req.query.feePct !== '' ? Number(req.query.feePct) : undefined;
  const b = doc.toObject();
  res.json({
    success: true,
    data: {
      ...CX.preview(b, settings, { feePct }),
      request: b.cancellationRequest || null,
      cancelled: b.tripCancellation || null
    }
  });
});

router.post('/trips/:id/cancellation/request', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  if (doc.tripCancellation || String(doc.status || '').toLowerCase() === 'cancelled') return res.status(409).json({ success: false, message: 'This trip is already cancelled.' });
  const reason = cleanText(req.body && req.body.reason, 80);
  if (!reason) return res.status(400).json({ success: false, message: 'Choose the reason for the cancellation.' });
  const note = cleanText(req.body && req.body.note);
  const by = (req.user && (req.user.name || req.user.email)) || 'Curator';
  doc.cancellationRequest = { status: 'requested', reason, note, by, byRole: req.user && req.user.role, at: new Date().toISOString() };
  doc.markModified('cancellationRequest');
  await doc.save();
  const trip = String(doc.tripId || '').toUpperCase();
  await audit(req, 'TRIP_CANCELLATION_REQUESTED', doc.id || doc._id, `${trip}: cancellation requested by ${by} · ${reason}${note ? ` · ${note}` : ''}`);
  if (req.user && req.user.role === 'agent') {
    const { notifyDesk, postToCurator } = require('../services/curatorThread');
    await postToCurator(doc, { text: `Please cancel ${trip}. Reason: ${reason}${note ? ` (${note})` : ''}.`, user: req.user, fromCurator: true }).catch(() => {});
    await postToCurator(doc, { text: `Thank you. The desk is reviewing the cancellation of ${trip} under the cancellation terms and will confirm the fee.` }).catch(() => {});
    notifyDesk({
      curatorEmail: doc.agentEmail || '',
      event: 'cancellation_requested',
      entityId: trip,
      title: `Cancellation requested · ${trip}`,
      message: `${by} asks to cancel ${trip} · ${reason}. Review the fee and confirm.`,
      link: `/trips/${trip}/accounting`,
      email: true,
      priority: 'high'
    }).catch(() => {});
  }
  res.json({ success: true, data: doc.cancellationRequest });
});

router.post('/trips/:id/cancellation/confirm', async (req, res) => {
  res.on('finish', () => {
    // Handled: the "Cancellation requested" bell entries are done for everyone (P2-15)
    if (res.statusCode < 400) require('../services/notificationService').resolveNotifications(res.locals.tripToken, { events: ['cancellation_requested'] }).catch(() => {});
  });
  if (!isDesk(req)) return res.status(403).json({ success: false, message: 'Only the desk confirms a cancellation' });
  const doc = await loadTrip(req, res);
  if (!doc) return;
  if (doc.tripCancellation || String(doc.status || '').toLowerCase() === 'cancelled') return res.status(409).json({ success: false, message: 'This trip is already cancelled.' });
  const reason = cleanText((req.body && req.body.reason) || (doc.cancellationRequest && doc.cancellationRequest.reason), 80);
  if (!reason) return res.status(400).json({ success: false, message: 'Choose the reason for the cancellation.' });
  const note = cleanText((req.body && req.body.note) || (doc.cancellationRequest && doc.cancellationRequest.note));
  const { getSettings } = require('../services/settingsService');
  const settings = await getSettings().catch(() => ({}));
  const feeIn = req.body && req.body.feePct !== undefined && req.body.feePct !== null && req.body.feePct !== '' ? Number(req.body.feePct) : undefined;
  if (feeIn !== undefined && !(feeIn >= 0 && feeIn <= 100)) return res.status(400).json({ success: false, message: 'The fee must be between 0 and 100 %.' });
  const by = (req.user && (req.user.name || req.user.email)) || 'Desk';
  const out = CX.apply(doc, settings, { feePct: feeIn, reason, note, by, requestedBy: doc.cancellationRequest && doc.cancellationRequest.by });
  const p = out.preview;
  const trip = String(doc.tripId || '').toUpperCase();
  await audit(
    req,
    'TRIP_CANCELLED',
    doc.id || doc._id,
    `${trip} cancelled · ${reason} · fee ${p.feePct} %${p.overridden ? ` (terms ${p.termsPct} %, overridden)` : ''} = ${p.fee} · credit ${p.credit}${out.creditNotes.length ? ` (${out.creditNotes.map((n) => n.number).join(', ')})` : ''} · refund owed ${p.refund}`
  );
  await saveAndRespond(doc, res);
  tellCurator(doc, req, {
    title: `${trip} cancelled`,
    text: `${trip} is cancelled (${reason}). Cancellation fee ${p.feePct} %: ${moneyText(p.fee, p.currency)}.${
      p.refund > 0.005 ? ` ${moneyText(p.refund, p.currency)} will be refunded to the client.` : p.stillOwed > 0.005 ? ` ${moneyText(p.stillOwed, p.currency)} of the fee is still to be paid.` : ''
    } The credit note follows on the trip page.`
  });
});

router.post('/trips/:id/cancellation/decline', async (req, res) => {
  res.on('finish', () => {
    if (res.statusCode < 400) require('../services/notificationService').resolveNotifications(res.locals.tripToken, { events: ['cancellation_requested'] }).catch(() => {});
  });
  if (!isDesk(req)) return res.status(403).json({ success: false, message: 'Only the desk answers a cancellation request' });
  const doc = await loadTrip(req, res);
  if (!doc) return;
  if (!doc.cancellationRequest || doc.cancellationRequest.status !== 'requested') return res.status(400).json({ success: false, message: 'There is no open cancellation request.' });
  const note = cleanText(req.body && req.body.note);
  const by = (req.user && (req.user.name || req.user.email)) || 'Desk';
  doc.cancellationRequest = { ...(doc.toObject().cancellationRequest || {}), status: 'declined', closedAt: new Date().toISOString(), closedBy: by, answer: note };
  doc.markModified('cancellationRequest');
  await doc.save();
  const trip = String(doc.tripId || '').toUpperCase();
  await audit(req, 'TRIP_CANCELLATION_DECLINED', doc.id || doc._id, `${trip}: cancellation request not taken${note ? ` · ${note}` : ''}`);
  tellCurator(doc, req, { title: `${trip} stays booked`, text: `The cancellation request for ${trip} was not taken; the trip stays booked.${note ? ` ${note}` : ''}` });
  res.json({ success: true, data: doc.cancellationRequest });
});

router.post('/trips/:id/payments', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  const l = await ledgerResponse(doc);
  const inv = l.invoices.find((i) => i.number === req.body.invoiceNumber) || l.invoices.find((i) => i.open > 0);
  const amount = round2(req.body.amount ?? (inv ? inv.open : 0));
  if (!(amount > 0)) return res.status(400).json({ success: false, message: 'Amount must be more than zero' });
  const method = req.body.method === 'card' ? 'card' : 'bank_transfer';
  const status = req.body.status === 'proof_uploaded' ? 'proof_uploaded' : 'received';
  const p = {
    id: `pay-${crypto.randomUUID()}`,
    invoiceNumber: inv ? inv.number : '',
    amount,
    method,
    provider: method === 'card' ? req.body.provider || 'Stripe' : '',
    reference: req.body.reference || '',
    proofName: req.body.proofName || '',
    proofUrl: typeof req.body.proofUrl === 'string' && req.body.proofUrl.length < 6 * 1024 * 1024 ? req.body.proofUrl : '',
    status,
    receivedAt: status === 'received' ? req.body.receivedAt || new Date().toISOString() : null,
    createdAt: new Date().toISOString(),
    confirmedBy: status === 'received' ? req.user?.email || '' : ''
  };
  doc.payments = [...(doc.payments || []), p];
  await audit(req, 'PAYMENT_RECORDED', doc.id || doc._id, `Payment ${amount} (${method}) on ${p.invoiceNumber || 'trip'} · ${status}`);
  await saveAndRespond(doc, res);
});

router.post('/trips/:id/payments/:paymentId/confirm', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  let found = false;
  doc.payments = (doc.payments || []).map((p) => {
    if (p.id !== req.params.paymentId) return p;
    found = true;
    return { ...p, status: 'received', receivedAt: new Date().toISOString(), confirmedBy: req.user?.email || '' };
  });
  if (!found) return res.status(404).json({ success: false, message: 'Payment not found' });
  await audit(req, 'PAYMENT_CONFIRMED', doc.id || doc._id, `Payment ${req.params.paymentId} confirmed as received`);
  await saveAndRespond(doc, res);
});

async function createStripeCheckout({ amount, currency, description, successUrl, cancelUrl, metadata }) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const params = new URLSearchParams();
  params.append('mode', 'payment');
  params.append('success_url', successUrl);
  params.append('cancel_url', cancelUrl);
  params.append('line_items[0][quantity]', '1');
  params.append('line_items[0][price_data][currency]', String(currency || 'EUR').toLowerCase());
  params.append('line_items[0][price_data][unit_amount]', String(Math.round(amount * 100)));
  params.append('line_items[0][price_data][product_data][name]', description);
  Object.entries(metadata || {}).forEach(([k, v]) => params.append(`metadata[${k}]`, String(v)));
  const r = await axios.post('https://api.stripe.com/v1/checkout/sessions', params.toString(), {
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 15000
  });
  return { id: r.data.id, url: r.data.url };
}

const frontendBase = (req) => {
  const fromBody = typeof req.body.origin === 'string' && /^https?:\/\/[^\s/]+$/i.test(req.body.origin) ? req.body.origin : '';
  const fromEnv = String(process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '');
  return fromBody || fromEnv || 'http://localhost:3000';
};

router.post('/trips/:id/late-transfer-invoice', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  if (req.user && req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Only the desk can issue invoices' });
  const l = await ledgerResponse(doc);
  const ts = l.transferSettlement || {};
  if (ts.cardSurchargeMode) {
    return res.status(400).json({ success: false, message: 'Card surcharge mode is active; no late-transfer difference invoice applies.' });
  }
  if (ts.hasDifferenceInvoice) {
    return res.status(409).json({ success: false, message: 'The supplementary invoice for the Charter price difference is already issued.' });
  }
  const diff = round2(ts.difference || 0);
  if (!(diff > 0.005)) {
    return res.status(400).json({ success: false, message: 'There is no Charter vs bank transfer price difference on this trip.' });
  }
  const now = new Date().toISOString();
  const inv = {
    number: l.nextInvoiceNumber,
    kind: 'late_transfer',
    purpose: 'Charter price adjustment (after 48 h)',
    line: 'Charter price difference · funds not received within 48 hours of signature (company only)',
    amount: diff,
    currency: l.currency,
    versionLabel: l.versionLabel,
    issuedAt: now,
    dueDate: now,
    status: 'open',
    reminders: []
  };
  doc.invoices = [...(doc.invoices || []), inv];
  await audit(req, 'LATE_TRANSFER_INVOICE_CREATED', doc.id || doc._id, `Supplementary invoice ${inv.number} · ${diff} ${l.currency}`);
  await saveAndRespond(doc, res);
  tellCurator(doc, req, {
    title: `Supplementary invoice ${inv.number}`,
    text: `Supplementary invoice ${inv.number} (${moneyText(diff, inv.currency)}) issued for ${String(doc.tripId || 'the trip').toUpperCase()} because full transfer funds did not arrive within 48 hours of signature.`
  });
});

router.post('/trips/:id/invoices/:number/payment-link', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  const l = await ledgerResponse(doc);
  const inv = l.invoices.find((i) => i.number === req.params.number);
  if (!inv) return res.status(404).json({ success: false, message: 'Invoice not found' });
  if (!(inv.open > 0)) return res.status(400).json({ success: false, message: 'This invoice has nothing left to pay' });
  // Bank transfer or card (6 Dec 2026): by default (cardSurchargeMode off) there is no card surcharge;
  // card pays the Charter price (bank transfer price + 3 % rounded up to next 100), bank transfer within 48h pays the lower transfer price.
  const st = await require('../services/settingsService').getSettings();
  const method = req.body && req.body.method === 'card' ? 'card' : 'bank';
  const cardSurchargeMode = Boolean(st.pricing && st.pricing.cardSurchargeMode);
  const cardFeePct = cardSurchargeMode ? (Number(st.pricing && st.pricing.cardFeePercent != null ? st.pricing.cardFeePercent : 3.5) || 0) : 0;
  const ts = l.transferSettlement || {};
  const charterDiff = !cardSurchargeMode && inv.kind === 'charter' && !ts.hasDifferenceInvoice ? round2(ts.difference || 0) : 0;
  const banks = Array.isArray(st.bankAccounts) ? st.bankAccounts : [];
  const bankOk = banks.some((a) => a && String(a.iban || a.accountNumber || '').trim() && (!a.currency || a.currency === l.currency || a.isDefault));
  if (method === 'bank' && !bankOk) {
    return res.status(400).json({
      success: false,
      message: `Add the company bank account (${l.currency}) in Settings → Company before creating a pay link. The client pays ${((st.company || {}).legalEntity || (st.company || {}).name || 'the company')}, never the operator.`,
    });
  }
  if (method === 'card' && !process.env.STRIPE_SECRET_KEY) {
    return res.status(400).json({ success: false, message: 'Card payments are not set up yet (the Stripe key is missing on the server). Send a bank transfer link instead.' });
  }
  const existing = (doc.invoices || []).find((i) => i.number === inv.number);
  const token = (existing && existing.paymentLink && existing.paymentLink.token) || crypto.randomBytes(18).toString('base64url');
  const base = frontendBase(req);
  const payPage = `${base}/pay/${token}`;
  let provider = 'Bank transfer';
  let checkout = null;
  const cardAmount = cardSurchargeMode ? round2(inv.open * (1 + cardFeePct / 100)) : round2(inv.open + charterDiff);
  if (method === 'card') {
    try {
      checkout = await createStripeCheckout({
        amount: cardAmount,
        currency: l.currency,
        description: `${inv.number} · ${inv.purpose || 'Charter'} · TRI-${l.tripToken}${cardSurchargeMode && cardFeePct ? ` · incl. card fee ${cardFeePct} %` : ''}`,
        successUrl: `${payPage}?paid=1`,
        cancelUrl: payPage,
        metadata: {
          bookingId: l.bookingId,
          invoiceNumber: inv.number,
          token,
          baseAmount: String(inv.open),
          cardFeePct: String(cardFeePct),
          charterDiff: String(charterDiff),
          cardSurchargeMode: cardSurchargeMode ? '1' : '0'
        }
      });
      if (checkout) provider = 'Stripe';
    } catch (err) {
      return res.status(502).json({ success: false, message: 'The card checkout could not be created at Stripe. Try again, or send a bank transfer link.' });
    }
  }
  const link = {
    token,
    url: payPage,
    method,
    provider,
    checkoutUrl: checkout ? checkout.url : '',
    checkoutId: checkout ? checkout.id : '',
    amount: inv.open,
    cardSurchargeMode,
    charterDiff: method === 'card' ? charterDiff : 0,
    cardFeePct: method === 'card' ? cardFeePct : 0,
    cardAmount: method === 'card' ? cardAmount : 0,
    bankReady: bankOk,
    currency: l.currency,
    createdAt: new Date().toISOString(),
    createdBy: req.user?.email || ''
  };
  doc.invoices = (doc.invoices || []).map((i) => (i.number === inv.number ? { ...i, paymentLink: link } : i));
  await audit(req, 'PAYMENT_LINK_CREATED', doc.id || doc._id, `Payment link for ${inv.number} · ${method === 'card' ? cardAmount : inv.open}`);
  doc.markModified('invoices');
  await doc.save();
  res.json({
    success: true,
    data: {
      url: payPage,
      provider,
      method,
      checkoutUrl: link.checkoutUrl,
      amount: inv.open,
      cardAmount: link.cardAmount,
      cardFeePct: link.cardFeePct,
      cardSurchargeMode,
      charterDiff: link.charterDiff,
      currency: l.currency,
      invoiceNumber: inv.number
    }
  });
});

router.post('/trips/:id/invoices/:number/remind', async (req, res) => {
  const doc = await loadTrip(req, res);
  if (!doc) return;
  const l = await ledgerResponse(doc);
  const inv = l.invoices.find((i) => i.number === req.params.number);
  if (!inv) return res.status(404).json({ success: false, message: 'Invoice not found' });
  const to = l.clientEmail;
  let emailed = false;
  if (to && sendEmail) {
    try {
      const link = inv.paymentLink && inv.paymentLink.url ? `<p><a href="${inv.paymentLink.url}">Pay online</a></p>` : '';
      await sendEmail({
        to,
        subject: `Payment reminder · ${inv.number}`,
        html: `<p>Dear ${l.clientName},</p><p>This is a kind reminder that invoice <strong>${inv.number}</strong> (${l.currency} ${inv.open.toFixed(2)}) for trip TRI-${l.tripToken} is open.</p>${link}<p>Thank you.</p>`
      });
      emailed = true;
    } catch {
      emailed = false;
    }
  }
  doc.invoices = (doc.invoices || []).map((i) =>
    i.number === inv.number ? { ...i, reminders: [...(i.reminders || []), { at: new Date().toISOString(), by: req.user?.email || '', emailed }] } : i
  );
  doc.markModified('invoices');
  await doc.save();
  await audit(req, 'PAYMENT_REMINDER_SENT', doc.id || doc._id, `Reminder for ${inv.number}${emailed ? ` emailed to ${to}` : ' logged (email not sent)'}`);
  res.json({ success: true, data: { emailed, to } });
});

module.exports = router;
module.exports.findBooking = findBooking;
module.exports.createStripeCheckout = createStripeCheckout;
