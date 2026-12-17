const express = require('express');
const router = express.Router();
const { scopeFilter } = require('../services/scopeService');
const mongoose = require('mongoose');
const { randomUUID } = require('crypto');
const Joi = require('joi');
const Booking = require('../models/Booking');
const AgentRequest = require('../models/AgentRequest');
const { authorize } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const { calculatePricing } = require('../services/pricingService');
const { generateInvoiceNumber } = require('../utils/generateId');
const { logBookingAction, logStatusChange, createAuditEntry } = require('../services/auditService');
const { createNotification } = require('../services/notificationService');
const { sendStatusUpdateEmail } = require('../services/emailService');
const { createBookingIdentifiers, createTripNumber } = require('../services/bookingIdentifiers');

// Helper to look up bookings by Mongo _id, custom id, or tripNumber
const getBookingFilter = (id) => {
  if (mongoose.Types.ObjectId.isValid(id)) {
    return { $or: [{ _id: id }, { id: id }, { tripId: id }, { bookingRevisionId: id }, { tripNumber: id }], isDeleted: false };
  }
  return { $or: [{ id: id }, { tripId: id }, { bookingRevisionId: id }, { tripNumber: id }], isDeleted: false };
};

const getTripFilter = (booking) => ({
  isDeleted: false,
  $or: [
    ...(booking.tripId ? [{ tripId: booking.tripId }] : []),
    ...(booking.tripNumber ? [{ tripNumber: booking.tripNumber }] : [])
  ]
});

const tripSuffix = (booking) =>
  (booking.tripId || booking.tripNumber || '').replace(/\D/g, '').slice(-3) || '001';

const createUniqueTripNumber = async (preferred) => {
  if (preferred && !(await Booking.exists({ tripNumber: preferred }))) return preferred;
  const { getNextFeSequence } = require('../services/bookingIdentifiers');
  const token = await getNextFeSequence();
  return `TRI-${token}-001`;
};

// Valid booking status transitions
const VALID_TRANSITIONS = {
  draft: ['submitted', 'cancelled'],
  submitted: ['in_sourcing', 'cancelled', 'draft'],
  in_sourcing: ['quoted', 'cancelled'],
  quoted: ['quote_sent', 'cancelled', 'in_sourcing'],
  quote_sent: ['client_review', 'cancelled', 'expired'],
  client_review: ['accepted', 'cancelled', 'quoted'],
  accepted: ['paid', 'cancelled'],
  paid: ['confirmed', 'cancelled'],
  confirmed: ['dispatched', 'cancelled'],
  dispatched: ['in_flight', 'cancelled'],
  in_flight: ['flown'],
  flown: ['completed'],
  completed: [],
  cancelled: [],
  expired: [],
};

const DEFAULT_CHECKLIST = [
  { id: 'cl-1', label: 'Client passport / ID verified', category: 'passenger', completed: false },
  { id: 'cl-2', label: 'Passenger manifest submitted', category: 'passenger', completed: false },
  { id: 'cl-3', label: 'Flight plan filed with ATC', category: 'pre_flight', completed: false },
  { id: 'cl-4', label: 'Handling agents confirmed at origin', category: 'pre_flight', completed: false },
  { id: 'cl-5', label: 'Handling agents confirmed at destination', category: 'pre_flight', completed: false },
  { id: 'cl-6', label: 'Catering confirmed', category: 'pre_flight', completed: false },
  { id: 'cl-7', label: 'Ground transport arranged', category: 'pre_flight', completed: false },
  { id: 'cl-8', label: 'Charter agreement signed', category: 'documentation', completed: false },
  { id: 'cl-9', label: 'Invoice sent to client', category: 'documentation', completed: false },
  { id: 'cl-10', label: 'Payment received in full', category: 'payment', completed: false },
  { id: 'cl-11', label: 'Crew briefing completed', category: 'crew', completed: false },
  { id: 'cl-12', label: 'Aircraft airworthiness verified', category: 'crew', completed: false },
  { id: 'cl-13', label: 'Operator AOC checked and valid', category: 'documentation', completed: false },
  { id: 'cl-14', label: 'Insurance certificates on file', category: 'documentation', completed: false },
  { id: 'cl-15', label: 'Post-flight feedback collected', category: 'post_flight', completed: false },
];

// GET /api/bookings
router.get('/', async (req, res) => {
  const {
    page = 1, limit = 20, status, tripType, agentEmail, search,
    dateFrom, dateTo, sort = 'createdAt', order = 'desc',
  } = req.query;

  const filter = { isDeleted: false };

  // Agents can only see their own bookings
  if (req.userRole === 'agent') {
    filter.agentEmail = req.user.email;
  } else if (agentEmail) {
    filter.agentEmail = agentEmail;
  }
  // Account managers see only their own Curators' work (build pack §2)
  {
    const sf = await scopeFilter(req.user);
    if (sf) filter.$and = [...(filter.$and || []), sf];
  }

  if (status) filter.status = status;
  if (tripType) filter.tripType = tripType;
  if (dateFrom || dateTo) {
    filter.createdAt = {};
    if (dateFrom) filter.createdAt.$gte = new Date(dateFrom);
    if (dateTo) filter.createdAt.$lte = new Date(dateTo);
  }

  if (search) {
    filter.$or = [
      { tripNumber: new RegExp(search, 'i') },
      { 'client.fullName': new RegExp(search, 'i') },
      { 'client.email': new RegExp(search, 'i') },
      { 'client.companyName': new RegExp(search, 'i') },
      { agentName: new RegExp(search, 'i') },
    ];
  }

  const sortObj = { [sort]: order === 'asc' ? 1 : -1 };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));

  const [bookings, total] = await Promise.all([
    Booking.find(filter).select('-signedDocuments -signOtp -wetSignature.file').sort(sortObj).skip((pageNum - 1) * limitNum).limit(limitNum).lean(),
    Booking.countDocuments(filter),
  ]);

  const mappedBookings = bookings.map((b) => ({
    ...b,
    id: b.id || (b._id ? b._id.toString() : ''),
  }));

  res.json({
    success: true,
    data: mappedBookings,
    pagination: { page: pageNum, limit: limitNum, total, totalPages: Math.ceil(total / limitNum) },
  });
});

// GET /api/bookings/:id
router.get('/trip/:tripId/invoices', async (req, res) => {
  const filter = {
    isDeleted: false,
    $and: [
      { $or: [{ tripId: req.params.tripId }, { tripNumber: req.params.tripId }] },
      { $or: [{ isBooked: true }, { status: { $in: ['confirmed', 'dispatched', 'in_flight', 'completed', 'flown'] } }] }
    ]
  };
  if (req.userRole === 'agent') filter.agentEmail = req.user.email;

  const bookings = await Booking.find(filter).sort({ bookingRevisionId: 1, createdAt: 1 }).lean();
  if (!bookings.length) return res.status(404).json({ success: false, message: 'Trip invoices not found' });

  const latest = [...bookings].reverse().find((item) => item.isBooked && !item.isCancelled) || bookings[bookings.length - 1];
  const invoiceEntries = bookings.map((item) => ({
    type: 'invoice',
    invoiceNumber: item.invoiceNumber,
    bookingRevisionId: item.bookingRevisionId,
    amount: item.pricing?.totalFlightPrice || 0,
    bookingId: item.id || item._id
  }));
  const creditNoteEntries = new Map();
  for (const item of bookings) {
    for (const creditNote of item.creditNotes || []) {
      const key = creditNote.creditNoteNumber || creditNote.number || creditNote.id;
      if (key && !creditNoteEntries.has(key)) {
        creditNoteEntries.set(key, { type: 'credit_note', ...creditNote, bookingRevisionId: item.bookingRevisionId });
      }
    }
  }
  const ledger = [...invoiceEntries, ...creditNoteEntries.values()];
  return res.json({
    success: true,
    data: bookings,
    ledger,
    consolidated: {
      tripId: latest.tripId || req.params.tripId,
      currency: latest.pricing?.currency || 'EUR',
      finalBalance: latest.pricing?.totalFlightPrice || 0,
      latestBookingRevisionId: latest.bookingRevisionId || '',
      invoiceCount: bookings.filter((item) => item.invoiceNumber).length,
      creditNotes: bookings.flatMap((item) => item.creditNotes || [])
    }
  });
});

router.get('/:id', async (req, res) => {
  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

  // Agent can only see own bookings
  if (req.userRole === 'agent') {
    const me = String(req.user.email || '').toLowerCase();
    const owner = String(booking.agentEmail || '').toLowerCase();
    let mine = Boolean(owner) && owner === me;
    // A revision saved without the Curator's email belongs to the Curator of the same trip
    if (!mine && !owner && booking.tripId && me) {
      const escaped = me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const sibling = await Booking.findOne({ tripId: booking.tripId, isDeleted: { $ne: true }, agentEmail: { $regex: `^${escaped}$`, $options: 'i' } })
        .select('_id')
        .lean();
      mine = Boolean(sibling);
    }
    if (!mine) return res.status(403).json({ success: false, message: 'Access denied' });
  }

  res.json({ success: true, data: booking });
});

/**
 * Margin overrides typed on a quote (builder step 6) go to the activity log with the person's name and time.
 * Only overrides that are new or changed against `before` are logged, so re-saving a quote does not repeat them.
 */
const marginOverridesOf = (b) => {
  const out = {};
  const s = (b && b.builderState) || {};
  if (s.companyMarginOverride) out['A:company'] = Number(s.companyMarginOverrideAmount) || 0;
  if (s.agentMarginOverride) out['A:curator'] = Number(s.agentMarginOverrideAmount) || 0;
  // Fee and service lines (§11): overrides typed in % or €, stored in €
  const lo = s.lineOverrides && typeof s.lineOverrides === 'object' ? s.lineOverrides : {};
  Object.entries(lo).forEach(([key, v]) => {
    if (v && v.cm !== null && v.cm !== undefined && v.cm !== '') out[`${key}:company`] = Number(v.cm) || 0;
    if (v && v.mk !== null && v.mk !== undefined && v.mk !== '') out[`${key}:curator`] = Number(v.mk) || 0;
  });
  (Array.isArray(b && b.options) ? b.options : []).forEach((o) => {
    if (!o || o.letter === 'A') return;
    if (o.companyMarginOverride !== null && o.companyMarginOverride !== undefined && o.companyMarginOverride !== '') out[`${o.letter}:company`] = Number(o.companyMarginOverride) || 0;
    if (o.curatorMarkupOverride !== null && o.curatorMarkupOverride !== undefined && o.curatorMarkupOverride !== '') out[`${o.letter}:curator`] = Number(o.curatorMarkupOverride) || 0;
  });
  return out;
};
const logMarginOverrides = async (req, booking, before) => {
  try {
    const now = marginOverridesOf(booking);
    const was = before ? marginOverridesOf(before) : {};
    const ref = booking.quoteId || booking.bookingRevisionId || booking.tripNumber || booking.id || '';
    const cur = booking.currency || 'EUR';
    for (const [key, amount] of Object.entries(now)) {
      if (was[key] === amount) continue;
      const [letter, kind] = key.split(':');
      const what = kind === 'company' ? 'Company margin' : 'Curator mark-up';
      const isLine = letter.length > 1;
      const opt = isLine ? ` on ${letter.startsWith('paxfee-') ? `passenger fees leg ${letter.slice(7)}` : `service ${letter}`}` : Array.isArray(booking.options) && booking.options.length > 1 ? ` on option ${letter}` : '';
      await createAuditEntry({
        user: req.user,
        action: 'MARGIN_OVERRIDE',
        entityType: 'Quote',
        entityId: ref,
        details: `${what} override${opt}: ${cur} ${amount.toFixed(2)} on ${ref}`,
        req,
      });
    }
    // Passengers per leg changed from the request (client change 8): logged; the Curator sees "changed by the desk"
    if (!before && booking.sourceAgentRequestId) {
      const AR = require('../models/AgentRequest');
      const id = String(booking.sourceAgentRequestId);
      const r = await AR.findOne({ $or: [{ id }, { requestNumber: id }, ...(/^[a-f0-9]{24}$/i.test(id) ? [{ _id: id }] : [])] }).select('legs paxCount').lean().catch(() => null);
      if (r) {
        const rl = Array.isArray(r.legs) ? r.legs : [];
        const diffs = (booking.legs || [])
          .filter((l) => l && !l.isCancelled)
          .map((l, i) => {
            const want = rl[i] ? Number(rl[i].paxCount || rl[i].pax) || 0 : i === 0 ? Number(r.paxCount) || 0 : 0;
            const got = Number(l.paxCount) || 0;
            return want && got && want !== got ? `leg ${i + 1} ${want} → ${got}` : '';
          })
          .filter(Boolean);
        if (diffs.length) {
          await createAuditEntry({ user: req.user, action: 'PAX_CHANGED_BY_DESK', entityType: 'Quote', entityId: ref, details: `Passengers changed from the request: ${diffs.join(', ')}`, req });
        }
      }
    }
    // Tax exemption and the services switch: logged when they change
    const exNow = Boolean(booking.pricing && booking.pricing.taxExempt);
    const exWas = Boolean(before && before.pricing && before.pricing.taxExempt);
    if (exNow !== exWas || (exNow && !before)) {
      await createAuditEntry({
        user: req.user,
        action: exNow ? 'TAX_EXEMPT_ON' : 'TAX_EXEMPT_OFF',
        entityType: 'Quote',
        entityId: ref,
        details: exNow ? `Quote exempt from all taxes · "${(booking.pricing && booking.pricing.taxExemptWording) || ''}"` : 'Tax exemption switched off',
        req,
      });
    }
    const svNow = Boolean(booking.pricing && booking.pricing.servicesApplyMargins);
    const svWas = Boolean(before && before.pricing && before.pricing.servicesApplyMargins);
    if (svNow !== svWas && (before || svNow)) {
      await createAuditEntry({ user: req.user, action: 'SERVICES_MARGINS', entityType: 'Quote', entityId: ref, details: `Apply trip margins to services: ${svNow ? 'on' : 'off'}`, req });
    }
    const ov = booking.curatorRateOverride;
    const prevOv = before && before.curatorRateOverride;
    if (ov && ov.reason && (!prevOv || prevOv.reason !== ov.reason || Number(prevOv.pct) !== Number(ov.pct))) {
      await createAuditEntry({
        user: req.user,
        action: 'CURATOR_RATE_OVERRIDE',
        entityType: 'Quote',
        entityId: ref,
        details: `Curator mark-up ${ov.pct} % (cap ${ov.cap || 12} %) · ${ov.reason}`,
        req,
      });
    }
  } catch (_) {
    // logging never blocks a save
  }
};

const CURATOR_RATE_CAP = 12;

/** Curator mark-up above 12 % may only be set by a super_admin with a reason (logged). */
function curatorCapAllowed(req, body) {
  if (!body || !body.pricing) return true;
  const hasCurator = Boolean(body.agentName || body.agentEmail || body.sourceAgentRequestId);
  if (!hasCurator) return true;
  const p = body.pricing;
  const buying = Number(p.operatorCost ?? p.flightPrice) || 0;
  const cm = Number(p.companyMargin) || 0;
  const mk = Number(p.agentCommission) || 0;
  const base = buying + cm;
  const effectivePct = base > 0 && mk > 0 ? (mk / base) * 100 : Number(body.commissionPercentage) || 0;
  if (effectivePct <= CURATOR_RATE_CAP + 0.01) return true;
  const role = String((req.user && req.user.role) || '');
  const reason = String((body.curatorRateOverride && body.curatorRateOverride.reason) || (body.builderState && body.builderState.curatorCapReason) || '').trim();
  return role === 'super_admin' && reason.length >= 5;
}

/** "Exempt this quote from all taxes" may be switched on only by Super admin, Account manager or Finance
 *  (a revision of a quote already exempt keeps it). */
async function exemptionAllowed(req, body, before) {
  const on = Boolean(body && body.pricing && body.pricing.taxExempt);
  if (!on || ['super_admin', 'admin', 'finance'].includes(req.user && req.user.role)) return true;
  if (before && before.pricing && before.pricing.taxExempt) return true;
  const trip = body && body.tripId;
  if (!trip) return false;
  const prev = await Booking.findOne({ tripId: trip, 'pricing.taxExempt': true, isDeleted: { $ne: true } }).select('_id').lean().catch(() => null);
  return Boolean(prev);
}

// POST /api/bookings
router.post('/', async (req, res) => {
  if (!(await exemptionAllowed(req, req.body, null))) {
    return res.status(403).json({ success: false, message: 'Only a Super admin, Account manager or Finance can exempt a quote from taxes.' });
  }
  if (!curatorCapAllowed(req, req.body)) {
    return res.status(403).json({ success: false, message: `Curator mark-up above ${CURATOR_RATE_CAP} % requires a super admin override with a reason.` });
  }
  let isBooked = Boolean(req.body.isBooked || ['confirmed', 'dispatched', 'in_flight', 'completed', 'flown'].includes(req.body.status));
  // Nothing is booked from a form: a trip is booked only when the desk confirms the signed charter agreement
  // (routes/signing.js). A new version of a trip that is already signed and booked (booking revision) stays booked.
  if (isBooked) {
    let revisionOfSignedTrip = false;
    if (Number(req.body.quoteVersion) > 1 && req.body.tripId) {
      const prior = await Booking.find({ isDeleted: { $ne: true }, tripId: req.body.tripId, quoteVersion: { $lt: Number(req.body.quoteVersion) } })
        .lean()
        .catch(() => []);
      revisionOfSignedTrip = prior.some((x) => Boolean(x && (x.isContractSigned || (x.contractSignature && x.contractSignature.signedAt) || (x.wetSignature && x.wetSignature.confirmedAt))));
    }
    if (!revisionOfSignedTrip) {
      isBooked = false;
      req.body.isBooked = false;
      if (['confirmed', 'dispatched', 'in_flight', 'completed', 'flown', 'accepted', 'paid', 'booked', 'contract_signed'].includes(String(req.body.status || ''))) req.body.status = 'quoted';
      if (req.body.quoteStatus === 'accepted') req.body.quoteStatus = 'sent';
    }
  }
  const isQuote = Boolean(
    req.body.quoteId ||
    req.body.quoteReference ||
    req.body.quoteStatus ||
    ['draft', 'quoted', 'quote_sent', 'client_review', 'contract_sent'].includes(req.body.status)
  );
  const identifiers = await createBookingIdentifiers({
    isQuote,
    isBooked,
    tripId: req.body.tripId || undefined,
    quoteVersion: req.body.quoteVersion || 1,
  });
  const bookingData = {
    ...identifiers,
    ...req.body,
    tripId: req.body.tripId || identifiers.tripId,
    tripNumber: req.body.tripNumber || identifiers.tripNumber,
    id: req.body.id || identifiers.id,
    isBooked,
    legs: (req.body.legs || []).map((leg) => ({
      ...leg,
      flightNumber: isBooked ? (leg.flightNumber || req.body.tripNumber || identifiers.tripNumber) : (leg.flightNumber || ''),
    })),
    checklist: req.body.checklist?.length ? req.body.checklist : [...DEFAULT_CHECKLIST],
    // Used for "Mine" on the Overview and the board
    createdByEmail: req.body.createdByEmail || req.user?.email || '',
  };

  // Auto-generate invoice number if not provided
  if (!bookingData.invoiceNumber && bookingData.status !== 'draft') {
    // We'll set it after save when we have the tripNumber
  }

  // A new version of a booked trip (booking revision): the trip's invoices, credit notes and payments come
  // over exactly as issued and the difference becomes its own supplementary invoice or credit note (P1-4)
  let revisionAdjustment = null;
  let bookingRevised = false;
  if (isBooked && Number(bookingData.quoteVersion) > 1 && bookingData.tripId) {
    const prevList = await Booking.find({
      isDeleted: { $ne: true },
      tripId: bookingData.tripId,
      quoteVersion: { $lt: Number(bookingData.quoteVersion) },
      $or: [{ isBooked: true }, { status: { $in: ['booked', 'paid', 'accepted', 'contract_signed', 'confirmed', 'dispatched', 'in_flight', 'completed', 'flown'] } }]
    })
      .sort({ quoteVersion: -1 })
      .lean()
      .catch(() => []);
    const prev = prevList[0] || null;
    const signedOf = (x) => Boolean(x && (x.isContractSigned || (x.contractSignature && x.contractSignature.signedAt) || (x.wetSignature && x.wetSignature.confirmedAt)));
    const anySigned = prevList.some(signedOf);
    // A booking revision needs a new charter agreement only when the desk asks for one (newAgreement: true).
    // Otherwise the signed agreement stays in force and the change is settled by the revision invoice or credit note.
    const wantsAgreement = req.body.newAgreement === true;
    delete bookingData.newAgreement;
    const signedSrc = prevList.find(signedOf) || null;
    // Never carry a contract signature onto a new version; and if no version has signed a contract yet,
    // keep the revision unbooked so it goes through the normal contract signing flow.
    bookingData.signToken = require('crypto').randomBytes(12).toString('hex');
    bookingData.isContractSigned = false;
    bookingData.contractSignature = null;
    bookingData.contractSignedDate = '';
    bookingData.contractSignedBy = '';
    bookingData.signOtp = null;
    bookingData.wetSignature = null;
    bookingData.wetSignatureHistory = [];
    bookingData.signedDocuments = [];
    bookingData.signLinkSentAt = null;
    bookingData.signLinkSentTo = '';
    if (!anySigned) {
      bookingData.isBooked = false;
      bookingData.status = 'quoted';
      bookingData.quoteStatus = 'sent';
    } else if (prev) {
      const { carryLedgerToRevision } = require('../services/ledgerService');
      const carried = carryLedgerToRevision(prev, bookingData, { by: (req.user && (req.user.name || req.user.email)) || '' });
      bookingData.invoices = carried.invoices;
      bookingData.payments = carried.payments;
      bookingData.creditNotes = carried.creditNotes;
      // Documents already sent to the Curator stay recorded
      if (Array.isArray(prev.sentDocuments) && !Array.isArray(bookingData.sentDocuments)) bookingData.sentDocuments = prev.sentDocuments;
      bookingData.invoiceNumber = ((carried.invoices.find((i) => i && !i.replacedBy && !['combined', 'void'].includes(i.status)) || carried.invoices[0] || {}).number) || bookingData.invoiceNumber;
      bookingData.revisedFromId = bookingData.revisedFromId || prev.id || String(prev._id);
      revisionAdjustment = carried.adjustment;
      bookingRevised = true;
      if (revisionAdjustment) bookingData.revisionAdjustment = { ...revisionAdjustment, at: new Date().toISOString(), fromTotal: carried.oldTotal, toTotal: carried.newTotal };
      if (wantsAgreement || !signedSrc) {
        bookingData.agreementRequired = true;
        bookingData.agreementCarriedFrom = '';
        bookingData.agreementSentAt = new Date();
      } else {
        // No new agreement: the version carries the signature of the agreement the client signed, which stays in force
        const { agreementNumber } = require('../services/agreementLinks');
        bookingData.agreementRequired = false;
        bookingData.agreementCarriedFrom = signedSrc.agreementCarriedFrom || agreementNumber(signedSrc);
        bookingData.isContractSigned = true;
        bookingData.contractSignature = signedSrc.contractSignature || null;
        bookingData.contractSignedDate = signedSrc.contractSignedDate || '';
        bookingData.contractSignedBy = signedSrc.contractSignedBy || '';
        bookingData.wetSignature = signedSrc.wetSignature || null;
        bookingData.signedDocuments = Array.isArray(signedSrc.signedDocuments) ? signedSrc.signedDocuments : [];
      }
    }
  } else {
    // A signature is never typed in: it comes from the signing page or a signed copy the desk confirms
    bookingData.isContractSigned = false;
    bookingData.contractSignature = null;
    bookingData.contractSignedDate = '';
    bookingData.contractSignedBy = '';
    bookingData.wetSignature = null;
    bookingData.signedDocuments = [];
  }

  const booking = await Booking.create(bookingData);

  if (!booking.invoiceNumber) {
    booking.invoiceNumber = generateInvoiceNumber(booking.tripNumber);
    await booking.save();
  }

  await logBookingAction(req.user, 'booking_created', booking, req);
  await logMarginOverrides(req, booking, null);

  // A quote (or revised quote) sent for a request: the "new request" and "change requested" entries are done (P2-15)
  if (!booking.isDraft && booking.status !== 'draft' && booking.tripId) {
    require('../services/notificationService').resolveNotifications(booking.tripId, { events: ['new_request', 'change_requested', 'trip_change_requested', 'recheck_failed'] }).catch(() => {});
  }

  // Booking revision: the difference document goes to the Curator's trip page with a message (P1-4, P1-7)
  if (bookingRevised && booking.agentEmail) {
    try {
      const { postToCurator } = require('../services/curatorThread');
      const { notify, curatorUser } = require('../services/notificationService');
      const cur = (booking.pricing && booking.pricing.currency) || 'EUR';
      const money = (n) => `${cur === 'EUR' ? '€' : cur === 'USD' ? '$' : cur === 'GBP' ? '£' : `${cur} `}${Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const tri = String(booking.tripNumber || booking.tripId || '').toUpperCase();
      const what = !revisionAdjustment
        ? 'The price does not change.'
        : revisionAdjustment.kind === 'invoice'
          ? `Invoice ${revisionAdjustment.number} for the difference, + ${money(revisionAdjustment.amount)}, is under Documents; the earlier invoices stay as issued.`
          : `Credit note ${revisionAdjustment.number} for the difference, − ${money(revisionAdjustment.amount)}, is under Documents; the earlier invoices stay as issued.`;
      const { agreementLinks } = require('../services/agreementLinks');
      const origin = String((req.body && req.body.origin) || req.headers.origin || process.env.FRONTEND_URL || '').replace(/\/$/, '');
      const links = agreementLinks(booking, /^https?:\/\//.test(origin) ? origin : '');
      const ca = links.number;
      const agreementLine = booking.agreementRequired
        ? `Your client must sign the revised charter agreement ${ca}: signing link ${links.sign} (or upload a copy signed by hand on the quote page). The signed agreement before it stays valid until then.`
        : `No new charter agreement is needed: ${booking.agreementCarriedFrom || 'the signed agreement'} stays in force.`;
      const text = `Revised booking ${tri}${booking.revisionReason ? ` · ${booking.revisionReason}` : ''}. New total ${money(booking.pricing && booking.pricing.totalFlightPrice)}. ${what} ${agreementLine}`;
      await postToCurator(booking, { text, user: req.user }).catch(() => {});
      const who = await curatorUser(booking.agentEmail).catch(() => null);
      if (who) await notify(who, { event: 'booking_revised', ref: tri, title: `Revised booking ${tri}`, text, link: '/agent/trips', priority: 'high' }).catch(() => {});
    } catch {
      /* best effort: the documents are saved */
    }
  }

  // A quote saved (not a draft) from a Curator's request moves that request to "Quoted"
  if (booking.sourceAgentRequestId && !booking.isDraft && booking.status !== 'draft') {
    const rid = String(booking.sourceAgentRequestId);
    const or = [{ id: rid }, { requestNumber: rid }];
    if (mongoose.Types.ObjectId.isValid(rid) && String(new mongoose.Types.ObjectId(rid)) === rid) or.push({ _id: rid });
    await AgentRequest.updateOne(
      { $or: or, status: { $in: ['pending', 'in_sourcing', 'processing'] } },
      { $set: { status: 'completed', generatedBookingId: booking.id || String(booking._id) } }
    ).catch(() => {});
  }

  res.status(201).json({ success: true, data: booking });
});

// PUT /api/bookings/:id
router.put('/:id', async (req, res) => {
  if (['finance'].includes(req.userRole)) {
    return res.status(403).json({ success: false, message: 'Finance role cannot update bookings' });
  }

  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

  if (req.userRole === 'agent' && booking.agentEmail !== req.user.email) {
    return res.status(403).json({ success: false, message: 'Access denied' });
  }
  if (req.body && req.body.pricing && !(await exemptionAllowed(req, req.body, booking.toObject()))) {
    return res.status(403).json({ success: false, message: 'Only a Super admin, Account manager or Finance can exempt a quote from taxes.' });
  }
  if (req.body && req.body.pricing && !curatorCapAllowed(req, { ...booking.toObject(), ...req.body })) {
    return res.status(403).json({ success: false, message: `Curator mark-up above ${CURATOR_RATE_CAP} % requires a super admin override with a reason.` });
  }

  // Don't allow changing certain fields via PUT. Booking and signature fields are written only by the signing
  // flow (the desk confirming the signed charter agreement), never by an edit screen.
  const {
    status,
    tripNumber,
    isDeleted,
    isBooked: _isBooked,
    isContractSigned: _isContractSigned,
    contractSignature: _contractSignature,
    contractSignedDate: _contractSignedDate,
    contractSignedBy: _contractSignedBy,
    countersignature: _countersignature,
    wetSignature: _wetSignature,
    signedDocuments: _signedDocuments,
    ...updateData
  } = req.body;
  if (updateData.quoteStatus === 'accepted' && !booking.isBooked) delete updateData.quoteStatus;

  const before = booking.toObject();
  Object.assign(booking, updateData);
  await booking.save();

  await logBookingAction(req.user, 'booking_updated', booking, req);
  await logMarginOverrides(req, booking, before);

  res.json({ success: true, data: booking });
});

// DELETE /api/bookings/:id (soft delete, super_admin only)
router.delete('/:id', authorize('super_admin'), async (req, res) => {
  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

  booking.isDeleted = true;
  booking.deletedAt = new Date();
  booking.deletedBy = req.user.email;
  await booking.save();

  await logBookingAction(req.user, 'booking_deleted', booking, req);

  res.json({ success: true, message: 'Booking deleted successfully' });
});

// PATCH /api/bookings/:id/status
router.patch('/:id/status', async (req, res) => {
  if (req.userRole === 'agent') {
    return res.status(403).json({ success: false, message: 'Curators cannot change booking status' });
  }

  const { status } = req.body;
  if (!status) return res.status(400).json({ success: false, message: 'status is required' });

  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

  // Accepted, paid or confirmed means booked: only after the signed charter agreement is confirmed by the desk
  const signed = Boolean(
    booking.isContractSigned || (booking.contractSignature && booking.contractSignature.signedAt) || (booking.wetSignature && booking.wetSignature.confirmedAt)
  );
  if (['accepted', 'paid', 'confirmed'].includes(status) && !booking.isBooked && !signed) {
    return res.status(409).json({
      success: false,
      message: 'This quote is not booked yet. It is booked when the signed charter agreement is uploaded and confirmed on the quote page.',
    });
  }

  const allowedTransitions = VALID_TRANSITIONS[booking.status] || [];
  if (!allowedTransitions.includes(status)) {
    return res.status(400).json({
      success: false,
      message: `Cannot transition from '${booking.status}' to '${status}'. Valid transitions: ${allowedTransitions.join(', ')}`,
    });
  }

  const oldStatus = booking.status;
  booking.status = status;
  await booking.save();

  await logStatusChange(req.user, 'booking', booking._id, oldStatus, status, req);

  // Send email notification for key transitions
  if (['confirmed', 'cancelled', 'quoted', 'paid'].includes(status) && booking.client?.email) {
    sendStatusUpdateEmail(booking.client.email, booking, oldStatus, status).catch(() => {});
  }

  res.json({ success: true, data: booking, message: `Status updated to ${status}` });
});

// PATCH /api/bookings/:id/payment-status
router.patch('/:id/payment-status', authorize('super_admin', 'admin', 'finance'), async (req, res) => {
  const { paymentStatus, paymentMethodChoice } = req.body;
  if (!paymentStatus) return res.status(400).json({ success: false, message: 'paymentStatus is required' });

  const validPaymentStatuses = ['unpaid', 'partial', 'paid', 'refunded', 'credited', 'deposit_paid', 'fully_paid', 'overdue'];
  if (!validPaymentStatuses.includes(paymentStatus)) {
    return res.status(400).json({ success: false, message: `Invalid paymentStatus. Valid: ${validPaymentStatuses.join(', ')}` });
  }

  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

  booking.paymentStatus = paymentStatus;
  if (paymentMethodChoice) booking.paymentMethodChoice = paymentMethodChoice;

  // Auto-advance status to 'paid' if payment is complete
  if (['paid', 'fully_paid'].includes(paymentStatus) && booking.status === 'accepted') {
    booking.status = 'paid';
  }

  await booking.save();
  await logBookingAction(req.user, 'payment_status_updated', booking, req);

  res.json({ success: true, data: booking });
});

// POST /api/bookings/:id/convert-to-confirmed
router.post('/:id/convert-to-confirmed', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

  if (!['accepted', 'paid'].includes(booking.status)) {
    return res.status(400).json({
      success: false,
      message: 'Booking must be in accepted or paid status to confirm',
    });
  }
  if (!booking.isBooked && !(booking.isContractSigned || (booking.contractSignature && booking.contractSignature.signedAt) || (booking.wetSignature && booking.wetSignature.confirmedAt))) {
    return res.status(409).json({
      success: false,
      message: 'This quote is not booked yet. It is booked when the signed charter agreement is uploaded and confirmed on the quote page.',
    });
  }

  booking.status = 'confirmed';
  booking.isBooked = true;
  if (!booking.invoiceNumber) {
    booking.invoiceNumber = generateInvoiceNumber(booking.tripNumber);
  }
  await booking.save();

  await logBookingAction(req.user, 'booking_confirmed', booking, req);

  res.json({ success: true, data: booking, message: 'Booking confirmed successfully' });
});

// POST /api/bookings/:id/revise
// POST /api/bookings/:id/request-agreement · a booking revision saved without a new charter agreement: the desk
// decides later that the client signs one after all. The version's signature is cleared and the Curator gets the link.
router.post('/:id/request-agreement', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });
  if (!booking.agreementCarriedFrom) return res.status(400).json({ success: false, message: 'This version already has its own charter agreement.' });
  const carried = booking.agreementCarriedFrom;
  booking.set('agreementRequired', true);
  booking.set('agreementCarriedFrom', '');
  booking.set('signToken', require('crypto').randomBytes(12).toString('hex'));
  booking.set('isContractSigned', false);
  booking.set('contractSignature', null);
  booking.set('contractSignedDate', '');
  booking.set('contractSignedBy', '');
  booking.set('wetSignature', null);
  booking.set('signedDocuments', []);
  booking.set('agreementSentAt', new Date());
  await booking.save();
  try {
    const { agreementLinks } = require('../services/agreementLinks');
    const origin = String((req.body && req.body.origin) || req.headers.origin || process.env.FRONTEND_URL || '').replace(/\/$/, '');
    const links = agreementLinks(booking, /^https?:\/\//.test(origin) ? origin : '');
    if (booking.agentEmail) {
      const { postToCurator } = require('../services/curatorThread');
      const tri = String(booking.tripNumber || booking.tripId || '').toUpperCase();
      await postToCurator(booking, {
        text: `Revised booking ${tri}: your client signs the revised charter agreement ${links.number}: signing link ${links.sign} (or upload a copy signed by hand on the quote page). ${carried} stays valid until then.`,
        user: req.user
      }).catch(() => {});
    }
    await Promise.resolve(logBookingAction(req.user, 'agreement_requested', booking, req)).catch(() => {});
    res.json({ success: true, data: { number: links.number, sign: links.sign } });
  } catch (err) {
    res.json({ success: true, data: {} });
  }
});

router.post('/:id/revise', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const original = await Booking.findOne(getBookingFilter(req.params.id));
  if (!original) return res.status(404).json({ success: false, message: 'Booking not found' });
  const isBooked = original.isBooked || ['confirmed', 'dispatched', 'in_flight', 'completed', 'flown'].includes(original.status);
  if (original.isCancelled || !isBooked) {
    return res.status(409).json({ success: false, message: 'Only an active booked iteration can be revised' });
  }

  const siblings = await Booking.find(getTripFilter(original));
  const activeBookedSiblings = siblings.filter((item) =>
    (item.isBooked || ['confirmed', 'dispatched', 'in_flight', 'completed', 'flown'].includes(item.status)) &&
    !item.isCancelled
  );
  const currentRevision = Number((original.bookingRevisionId || '').split('-').pop()) || 1;
  const latestRevision = Math.max(
    0,
    ...activeBookedSiblings.map((item) =>
      Number((item.bookingRevisionId || '').split('-').pop()) || 1
    )
  );
  if (currentRevision < latestRevision) {
    return res.status(409).json({ success: false, message: 'Only the latest booking iteration can be revised' });
  }

  // Quote and booking versions share one sequence (-001, -002, …)
  const nextRevision = Math.max(
    0,
    ...siblings.map((item) => Math.max(
      Number(item.quoteVersion) || 0,
      Number((item.bookingRevisionId || '').split('-').pop()) || 0
    ))
  ) + 1;
  const suffix = tripSuffix(original);
  const hasSignedContract = siblings.some((x) =>
    Boolean(x && (x.isContractSigned || (x.contractSignature && x.contractSignature.signedAt) || (x.wetSignature && x.wetSignature.confirmedAt)))
  );
  const identifiers = await createBookingIdentifiers({
    quoteGroupId: original.quoteGroupId || original.tripId || original.id || original._id.toString(),
    tripId: original.tripId || undefined,
    quoteVersion: nextRevision,
    isQuote: !hasSignedContract,
    isBooked: hasSignedContract,
  });
  const revisedData = original.toObject();
  delete revisedData._id;
  delete revisedData.__v;
  delete revisedData.createdAt;
  delete revisedData.updatedAt;
  Object.assign(revisedData, req.body || {});
  Object.assign(revisedData, identifiers);
  revisedData.id = identifiers.id;
  revisedData.tripId = original.tripId || identifiers.tripId;
  revisedData.tripNumber = await createTripNumber(identifiers.tripNumber);
  revisedData.quoteGroupId = original.quoteGroupId || identifiers.quoteGroupId;
  revisedData.quoteId = original.quoteId;
  revisedData.quoteReference = original.quoteReference;
  revisedData.quoteVersion = nextRevision;
  revisedData.bookingRevisionId = identifiers.bookingRevisionId;
  revisedData.revisedFromId = original.id || original._id.toString();
  revisedData.revisionReason = req.body?.revisionReason || '';
  revisedData.revisedByEmail = (req.user && req.user.email) || '';
  revisedData.revisedByName = (req.user && (req.user.name || req.user.email)) || '';
  revisedData.revisedAt = new Date().toISOString();
  revisedData.isCancelled = false;
  revisedData.cancellationReason = '';
  revisedData.supersededBy = '';
  // Never auto-sign a revised contract; and if no version has signed yet, do not book until signed.
  revisedData.signToken = require('crypto').randomBytes(12).toString('hex');
  revisedData.isContractSigned = false;
  revisedData.contractSignature = null;
  revisedData.contractSignedDate = '';
  revisedData.contractSignedBy = '';
  revisedData.signOtp = null;
  revisedData.wetSignature = null;
  revisedData.wetSignatureHistory = [];
  revisedData.signedDocuments = [];
  revisedData.signLinkSentAt = null;
  revisedData.signLinkSentTo = '';
  if (hasSignedContract) {
    revisedData.isBooked = true;
    revisedData.status = req.body?.status || original.status;
    revisedData.quoteStatus = 'accepted';
    revisedData.agreementSentAt = new Date();
  } else {
    revisedData.isBooked = false;
    revisedData.status = 'quoted';
    revisedData.quoteStatus = 'sent';
  }
  revisedData.invoiceNumber = identifiers.invoiceNumber;

  const oldTotal = Number(original.pricing?.totalFlightPrice || 0);
  const newTotal = Number(revisedData.pricing?.totalFlightPrice || 0);
  const isSupplementalRevision = req.body?.isSupplementalRevision === true;
  const delta = isSupplementalRevision ? newTotal : newTotal - oldTotal;
  const hasLineAdjustments = Array.isArray(revisedData.revisionAdjustments) &&
    revisedData.revisionAdjustments.length > 0;
  revisedData.isSupplementalRevision = isSupplementalRevision;

  // Preserve original primary invoice number
  revisedData.originalInvoiceNumber = original.originalInvoiceNumber || original.invoiceNumber || `INV-${identifiers.token}-001-1`;

  // Money records come over exactly as issued; the difference is its own invoice or credit note (P1-4)
  {
    const { carryLedgerToRevision } = require('../services/ledgerService');
    const carried = carryLedgerToRevision(original, { ...revisedData, quoteVersion: nextRevision, tripId: revisedData.tripId }, { by: (req.user && (req.user.name || req.user.email)) || '' });
    revisedData.invoices = carried.invoices;
    revisedData.payments = carried.payments;
    revisedData.creditNotes = carried.creditNotes;
    revisedData.supplementaryInvoices = [...(original.supplementaryInvoices || [])];
    revisedData.invoiceNumber = ((carried.invoices.find((i) => i && !i.replacedBy && !['combined', 'void'].includes(i.status)) || carried.invoices[0] || {}).number) || revisedData.originalInvoiceNumber;
    if (carried.adjustment) revisedData.revisionAdjustment = { ...carried.adjustment, at: new Date().toISOString(), fromTotal: carried.oldTotal, toTotal: carried.newTotal };
    void delta;
    void hasLineAdjustments;
  }

  const revised = await Booking.create(revisedData);
  try {
    original.supersededBy = revised.id || revised._id.toString();
    await original.save();
  } catch {
    // the new version is saved; marking the old one is best effort
  }
  await logBookingAction(req.user, 'booking_revised', revised, req);

  return res.status(201).json({ success: true, data: revised });
});

// GET /api/bookings/:id/checklist
/* ── Passenger manifest (client change 12): operator only, sent by a desk user once every leg is complete ── */
const MF = require('../services/manifestService');

// GET /api/bookings/:id/manifest · Waiting / Ready / Sent / Changed, per-leg issues and the sends so far
router.get('/:id/manifest', async (req, res) => {
  const booking = await Booking.findOne(getBookingFilter(req.params.id)).select('tripId tripNumber legs legOperators operatorId manifestSends').lean();
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });
  const st = MF.stateOf(booking, await MF.contactsFor(booking));
  const to = await MF.operatorEmails(booking);
  const { content, hash, ...rest } = st;
  res.json({ success: true, data: { ...rest, operatorEmails: to } });
});

// POST /api/bookings/:id/manifest/send { to?: string[] } · emails the manifest to the operator(s)
router.post('/:id/manifest/send', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });
  const lean = booking.toObject();
  const st = MF.stateOf(lean, await MF.contactsFor(lean));
  if (st.state === 'waiting') return res.status(409).json({ success: false, message: 'Every leg must be complete before the manifest can be sent', data: { legs: st.legs } });
  if (st.state === 'sent') return res.status(409).json({ success: false, message: `${st.number} was already sent and nothing has changed since` });
  const asked = (Array.isArray(req.body && req.body.to) ? req.body.to : [])
    .map((x) => String(x || '').trim().toLowerCase())
    .filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  const to = asked.length ? asked : await MF.operatorEmails(lean);
  if (!to.length) return res.status(400).json({ success: false, message: 'No operator email on file. Add the operator\'s operations email or type one in.' });
  let brand = 'ORBAERO';
  try {
    const { getSettings } = require('../services/settingsService');
    const s = await getSettings();
    brand = String((s && s.company && (s.company.clientName || s.company.name)) || brand).toUpperCase();
  } catch (_) {}
  const tripRef = `TRI-${MF.tokenOf(lean)}`;
  const { sendEmail } = require('../services/emailService');
  const mail = await sendEmail({ to: to.join(','), subject: `Passenger manifest ${st.number} · ${tripRef}`, html: MF.htmlOf(st.number, tripRef, st.content, brand) }).catch((e) => ({ success: false, error: e.message }));
  if (!mail || !mail.success) {
    return res.status(502).json({ success: false, message: `The email could not be sent (${(mail && (mail.message || mail.error)) || 'unknown error'}). Nothing was marked as sent.` });
  }
  const entry = { number: st.number, hash: st.hash, at: new Date().toISOString(), by: req.user.name || req.user.email, byEmail: req.user.email, to };
  booking.manifestSends = [...(Array.isArray(booking.manifestSends) ? booking.manifestSends : []), entry];
  booking.markModified('manifestSends');
  await booking.save();
  createAuditEntry({
    user: req.user,
    action: st.state === 'changed' ? 'MANIFEST_RESENT' : 'MANIFEST_SENT',
    entityType: 'booking',
    entityId: String(booking._id),
    details: { number: st.number, to },
    req
  }).catch(() => {});
  res.json({ success: true, data: { number: st.number, at: entry.at, to } });
});

router.get('/:id/checklist', async (req, res) => {
  const booking = await Booking.findOne(getBookingFilter(req.params.id)).select('checklist tripNumber');
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

  const completed = (booking.checklist || []).filter((s) => s.completed || s.isCompleted).length;
  const total = (booking.checklist || []).length;

  res.json({
    success: true,
    data: {
      checklist: booking.checklist,
      progress: { completed, total, percentage: total > 0 ? Math.round((completed / total) * 100) : 0 },
    },
  });
});

// PATCH /api/bookings/:id/checklist/:stepId
router.patch('/:id/checklist/:stepId', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const { completed } = req.body;
  if (completed === undefined) return res.status(400).json({ success: false, message: 'completed field is required' });

  const booking = await Booking.findOne(getBookingFilter(req.params.id));
  if (!booking) return res.status(404).json({ success: false, message: 'Booking not found' });

  const step = (booking.checklist || []).find((s) => s.id === req.params.stepId);
  if (!step) return res.status(404).json({ success: false, message: 'Checklist step not found' });

  step.completed = Boolean(completed);
  step.isCompleted = Boolean(completed);
  step.completedAt = completed ? new Date() : null;
  step.completedBy = completed ? req.user.name : '';
  await booking.save();

  res.json({ success: true, data: step });
});

// POST /api/bookings/calculate-pricing
router.post('/calculate-pricing', async (req, res) => {
  const { aircraft, legs, services, options } = req.body;
  if (!aircraft || !legs) {
    return res.status(400).json({ success: false, message: 'aircraft and legs are required' });
  }

  const pricing = calculatePricing(aircraft, legs, services || {}, options || {});
  res.json({ success: true, data: pricing });
});

module.exports = router;
