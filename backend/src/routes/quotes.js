const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { createHash } = require('crypto');
const Booking = require('../models/Booking');
const AgentRequest = require('../models/AgentRequest');
const Aircraft = require('../models/Aircraft');
const { authorize } = require('../middleware/auth');
const { createAuditEntry } = require('../services/auditService');
const { createNotification } = require('../services/notificationService');
const { sendQuoteEmail, sendEmail } = require('../services/emailService');
const { generateQuotePdf } = require('../services/pdfService');
const { calculatePricing } = require('../services/pricingService');
const { findAirportByCode } = require('../utils/airportData');
const { createBookingIdentifiers, createTripNumber } = require('../services/bookingIdentifiers');
const { agreementLinks } = require('../services/agreementLinks');
const { postToCurator, recordSent } = require('../services/curatorThread');
const { notify, curatorUser } = require('../services/notificationService');

const quoteEditableFields = [
  'accountNumber', 'contractDate', 'quoteExpirationDate', 'paymentDueDate',
  'tripType', 'aircraft', 'aircraftCustomImages', 'client', 'operator', 'legs',
  'pricing', 'services', 'checklist', 'agentName', 'agentEmail',
  'commissionPercentage', 'paymentStatus', 'paymentReason',
  'paymentMethodChoice', 'cardFeePercentage', 'cardFeeAmount',
  'totalWithCardFee', 'adminMarginType', 'adminMarginValue',
  'agentMarginType', 'agentMarginValue', 'manualServices', 'sourcingOptions',
  'avInodeTripId', 'notes', 'internalNotes', 'tripActionAudit',
  // Quote builder & trip page data that must survive booking the quote
  'pets', 'petDetails', 'tripServices', 'groundTransportation', 'helicopterTransfer',
  'authorisedOwnerId', 'authorisedOwnerName', 'assistantContactId', 'sendDocsTo', 'signsAgreement',
  'legOperators', 'operatorPendingApproval', 'passengerFeeItems', 'itineraryActivity',
  'lastBriefIssuedAt', 'lastBriefLegs', 'sameManifestAllLegs', 'creditNotes', 'revisionAdjustments'
];

const applyQuoteEdits = (booking, updates) => {
  for (const field of quoteEditableFields) {
    if (Object.prototype.hasOwnProperty.call(updates || {}, field)) {
      booking.set(field, updates[field]);
    }
  }
};

// Safe query helpers supporting ObjectId and custom ID strings
const findAgentRequest = async (id) => {
  if (!id) return null;
  const isObjectId = mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === String(id);
  if (isObjectId) {
    try {
      const doc = await AgentRequest.findById(id);
      if (doc) return doc;
    } catch {}
  }
  return await AgentRequest.findOne({
    $or: [{ id: id }, { requestNumber: id }],
    isDeleted: false,
  });
};

const findAircraft = async (id) => {
  if (!id) return null;
  const isObjectId = mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === String(id);
  if (isObjectId) {
    try {
      const doc = await Aircraft.findById(id);
      if (doc) return doc;
    } catch {}
  }
  return await Aircraft.findOne({
    $or: [{ id: id }, { registration: id }, { name: id }],
    isDeleted: false,
  });
};

const findBooking = async (id) => {
  if (!id) return null;
  const isObjectId = mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === String(id);
  if (isObjectId) {
    try {
      const doc = await Booking.findById(id);
      if (doc) return doc;
    } catch {}
  }
  const direct = await Booking.findOne({
    $or: [{ id: id }, { tripId: id }, { quoteId: id }, { bookingRevisionId: id }, { tripNumber: id }, { quoteReference: id }, { invoiceNumber: id }],
    isDeleted: false,
  });
  if (direct) return direct;
  // Support canonical document URLs like "quo-fe6460-003"
  const m = String(id).trim().match(/^(?:QUO|TRI|CA|FB)-([A-Z]{2}\d{3,6})(?:-(\d{1,3}))?$/i);
  if (m) {
    const token = m[1].toUpperCase();
    const q = { tripId: new RegExp(`^TRI-${token}$`, 'i'), isDeleted: false };
    if (m[2]) {
      const byVer = await Booking.findOne({ ...q, quoteVersion: Number(m[2]) });
      if (byVer) return byVer;
    }
    return await Booking.findOne(q).sort({ quoteVersion: -1, createdAt: -1 });
  }
  return null;
};

const getQuoteFamilyStem = (booking) => {
  const identifier = booking.quoteId || booking.quoteReference || '';
  return identifier.replace(/-(?:V)?\d+$/i, '');
};

const getQuoteVersion = (booking) => {
  const explicitVersion = Number(booking.quoteVersion);
  if (Number.isFinite(explicitVersion) && explicitVersion > 0) return explicitVersion;
  const match = (booking.quoteId || booking.quoteReference || '').match(/-(?:V)?(\d+)$/i);
  return match ? Number(match[1]) : 1;
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const getQuoteFamilyFilter = (booking) => {
  if (booking.quoteGroupId) {
    return { isDeleted: false, quoteGroupId: booking.quoteGroupId };
  }

  const stem = getQuoteFamilyStem(booking);
  if (stem) {
    const filter = {
      isDeleted: false,
      quoteGroupId: { $in: ['', null] },
      $or: [
        { quoteId: { $regex: `^${escapeRegex(stem)}-(?:V)?\\d+$`, $options: 'i' } },
        { quoteReference: { $regex: `^${escapeRegex(stem)}-(?:V)?\\d+$`, $options: 'i' } }
      ]
    };
    if (booking.client?.email) filter['client.email'] = booking.client.email;
    else if (booking.client?.fullName) filter['client.fullName'] = booking.client.fullName;
    return filter;
  }

  return { isDeleted: false, _id: booking._id };
};

const isBookedStatus = (booking) =>
  booking.isBooked || ['confirmed', 'dispatched', 'in_flight', 'completed', 'flown'].includes(booking.status);

/**
 * The next version of a quote (R-053): copies the latest version, applies `patch`, supersedes every earlier
 * version. Used by "Revise quote" and by a Curator choosing an option (build pack §6 F6).
 * Returns { booking } or { error, status }.
 */
async function createNextVersion(original, patch = {}, { user = null, bookImmediately = false, action = 'QUOTE_NEW_VERSION', details = null } = {}) {
  if (original.isCancelled || isBookedStatus(original)) {
    return { status: 409, error: 'Cancelled or booked quote iterations cannot be revised' };
  }
  const siblings = await Booking.find(getQuoteFamilyFilter(original)).sort({ quoteVersion: -1 });
  const quoteGroupId = original.quoteGroupId || original.id || original._id.toString();
  if (siblings.some((quote) => isBookedStatus(quote) && !quote.isCancelled)) {
    return { status: 409, error: 'A booked trip cannot be revised as a quote' };
  }
  const latestVersion = Math.max(0, ...siblings.map(getQuoteVersion));
  if (getQuoteVersion(original) < latestVersion) {
    return { status: 409, error: 'Only the latest quote iteration can be revised' };
  }
  const nextVersion = latestVersion + 1;
  const identifiers = await createBookingIdentifiers({
    quoteGroupId,
    tripId: original.tripId || undefined,
    quoteVersion: nextVersion,
    isQuote: true,
    isBooked: bookImmediately,
  });
  const tripId = identifiers.tripId;
  const revised = original.toObject();
  delete revised._id;
  delete revised.__v;
  delete revised.createdAt;
  delete revised.updatedAt;
  Object.assign(revised, patch || {});
  Object.assign(revised, identifiers);
  revised.isCancelled = false;
  revised.cancellationReason = '';
  revised.supersededBy = '';
  revised.isBooked = bookImmediately;
  revised.quoteStatus = bookImmediately ? 'accepted' : ((patch && patch.quoteStatus) || 'draft');
  revised.status = bookImmediately ? 'confirmed' : ((patch && patch.status) || 'quoted');
  revised.createdAt = new Date();
  revised.updatedAt = new Date();

  for (const quote of siblings) {
    quote.quoteGroupId = quoteGroupId;
    quote.tripId = tripId;
    quote.isBooked = false;
    quote.isCancelled = true;
    quote.cancellationReason = `Superseded by ${bookImmediately ? 'booked ' : ''}revision ${identifiers.quoteId}`;
    quote.supersededBy = revised.id;
    quote.quoteStatus = 'expired';
    quote.status = 'cancelled';
    await quote.save();
  }

  const booking = await Booking.create(revised);
  await createAuditEntry({
    user,
    action,
    entityType: 'Quote',
    entityId: identifiers.quoteId,
    details: details || `${bookImmediately ? 'Booked' : 'Created'} quote revision ${identifiers.quoteId} for trip ${identifiers.tripId}`
  });
  return { booking, siblings };
}

const reviseQuote = async (req, res) => {
  const original = await findBooking(req.params.id);
  if (!original) return res.status(404).json({ message: 'Quote not found' });
  const out = await createNextVersion(original, req.body || {}, { user: req.user, bookImmediately: req.body?.isBooked === true });
  if (out.error) return res.status(out.status).json({ message: out.error });
  return res.status(201).json(out.booking);
};

router.post('/:id/revise', authorize('super_admin', 'admin', 'operations'), reviseQuote);

router.post('/:id/advance-to-contract', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const booking = await findBooking(req.params.id);
  if (!booking) return res.status(404).json({ message: 'Quote not found' });
  if (booking.isCancelled || isBookedStatus(booking)) {
    return res.status(409).json({ message: 'Cancelled or booked quotes cannot be advanced to contract' });
  }

  const siblings = await Booking.find(getQuoteFamilyFilter(booking));
  const latestVersion = Math.max(0, ...siblings.map(getQuoteVersion));
  if (getQuoteVersion(booking) < latestVersion) {
    return res.status(409).json({ message: 'Only the latest quote iteration can be advanced to contract' });
  }

  applyQuoteEdits(booking, req.body);
  booking.status = 'contract_sent';
  booking.quoteStatus = 'accepted';
  await booking.save();
  await createAuditEntry({
    user: req.user,
    action: 'QUOTE_ADVANCED_TO_CONTRACT',
    entityType: 'Quote',
    entityId: booking.quoteId || booking.id,
    details: `Quote ${booking.quoteId || booking.id} advanced to contract stage`
  });
  return res.json({ success: true, data: booking });
});

/**
 * QUO → TRI: the quote version becomes the booking; the other open versions of the trip are superseded.
 * Used by "Convert to booking" and by the client's online signature (routes/signing.js).
 * Returns { booking } or { error: { status, message } }.
 */
async function convertQuoteToBooking(booking, { user = null, body = null, via = 'desk' } = {}) {
  if (booking.isCancelled) return { error: { status: 409, message: 'Cancelled quote iterations cannot be booked' } };
  if (isBookedStatus(booking)) return { booking };
  const quoteGroupId = booking.quoteGroupId || booking.id || booking._id.toString();
  const existingTripId = booking.tripId;
  const siblings = await Booking.find(getQuoteFamilyFilter(booking));
  if (siblings.some((sibling) => isBookedStatus(sibling) && !sibling.isCancelled && !sibling._id.equals(booking._id))) {
    return { error: { status: 409, message: 'A quote from this trip has already been booked' } };
  }
  const latestVersion = Math.max(0, ...siblings.map(getQuoteVersion));
  if (getQuoteVersion(booking) < latestVersion) {
    return { error: { status: 409, message: 'Only the latest quote iteration can be booked' } };
  }
  if (body) applyQuoteEdits(booking, body);
  const identifiers = await createBookingIdentifiers({
    quoteGroupId,
    tripId: existingTripId || undefined,
    quoteVersion: getQuoteVersion(booking),
    isQuote: false,
    isBooked: true,
  });
  const tripId = existingTripId || identifiers.tripId;
  booking.id = booking.id || identifiers.id;
  booking.quoteGroupId = quoteGroupId;
  booking.tripId = tripId;
  booking.tripNumber = identifiers.tripNumber;
  booking.quoteId = booking.quoteId || identifiers.quoteId;
  booking.quoteReference = booking.quoteReference || booking.quoteId;
  booking.isBooked = true;
  booking.set('isDraft', false);
  booking.quoteStatus = 'accepted';
  booking.status = 'confirmed';
  booking.bookingRevisionId = booking.bookingRevisionId || identifiers.bookingRevisionId;
  booking.invoiceNumber = booking.invoiceNumber || identifiers.invoiceNumber;
  booking.contractDate = booking.contractDate || new Date().toISOString().slice(0, 10);
  await booking.save();

  for (const sibling of siblings) {
    sibling.quoteGroupId = quoteGroupId;
    sibling.tripId = tripId;
    if (!sibling._id.equals(booking._id) && !sibling.isCancelled && !isBookedStatus(sibling)) {
      sibling.isBooked = false;
      sibling.isCancelled = true;
      sibling.cancellationReason = `Superseded by booked revision ${booking.bookingRevisionId}`;
      sibling.supersededBy = booking.id || booking._id.toString();
      sibling.quoteStatus = 'expired';
      sibling.status = 'cancelled';
    }
    if (!sibling._id.equals(booking._id)) await sibling.save();
  }

  await createAuditEntry({
    user,
    userName: via === 'client' ? 'Client (online signature)' : '',
    action: 'QUOTE_CONVERTED_TO_BOOKING',
    entityType: 'Booking',
    entityId: booking.tripId,
    details: `Quote ${booking.quoteId} converted to booking ${booking.bookingRevisionId}${via === 'client' ? ' (signed online)' : ''}`
  });
  return { booking };
}

// A trip is never created by a button: only a signed charter agreement books it (online signing, or a
// wet-signed copy confirmed by the MD, both in routes/signing.js). This endpoint stays so old screens get a
// clear answer instead of booking a quote without recheck or signature.
router.post('/:id/convert-to-booking', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  return res.status(409).json({
    success: false,
    message: 'A trip is created only when the client signs the charter agreement. Send the agreement from the quote page.'
  });
});

// POST /api/quotes/generate — generate a quote from an agent request
router.post('/generate', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const {
    agentRequestId, aircraftId, adminMarginType, adminMarginValue,
    agentMarginType, agentMarginValue, currency = 'EUR',
    quoteExpirationDate, paymentDueDate, manualServices = []
  } = req.body;

  if (!agentRequestId || !aircraftId) {
    return res.status(400).json({ message: 'agentRequestId and aircraftId are required' });
  }

  const agentRequest = await findAgentRequest(agentRequestId);
  if (!agentRequest) return res.status(404).json({ message: 'Curator request not found' });

  const aircraft = await findAircraft(aircraftId);
  if (!aircraft) return res.status(404).json({ message: 'Aircraft not found' });

  const originAirport = findAirportByCode(agentRequest.originIcao);
  const destAirport = findAirportByCode(agentRequest.destIcao);

  // Build a minimal leg for pricing calculation
  const legs = [{
    legNumber: 1,
    flightDate: agentRequest.flightDate,
    origin: originAirport,
    destination: destAirport,
    paxCount: agentRequest.paxCount,
    distanceNm: (() => {
      const oLat = originAirport?.lat ?? originAirport?.coordinates?.lat;
      const oLng = originAirport?.lng ?? originAirport?.coordinates?.lng;
      const dLat = destAirport?.lat ?? destAirport?.coordinates?.lat;
      const dLng = destAirport?.lng ?? destAirport?.coordinates?.lng;
      if (oLat != null && oLng != null && dLat != null && dLng != null) {
        return require('../services/pricingService').calculateDistanceNm(oLat, oLng, dLat, dLng);
      }
      return 500;
    })()
  }];

  if (agentRequest.tripType === 'round_trip' && agentRequest.returnFlightDate) {
    legs.push({
      legNumber: 2,
      flightDate: agentRequest.returnFlightDate,
      origin: destAirport,
      destination: originAirport,
      paxCount: agentRequest.paxCount,
      distanceNm: legs[0].distanceNm
    });
  }

  // Calculate pricing
  const pricing = calculatePricing({
    legs,
    aircraft: aircraft.toObject(),
    currency,
    adminMargin: { type: adminMarginType, value: adminMarginValue },
    agentMargin: { type: agentMarginType, value: agentMarginValue },
    manualServices
  });

  // Trip & Quote identifiers linked to agent request
  const { extractFeToken } = require('../services/bookingIdentifiers');
  const token = extractFeToken(agentRequest.requestNumber) || extractFeToken(agentRequest.tripId) || extractFeToken(agentRequest.id);
  const identifiers = await createBookingIdentifiers({
    token,
    quoteGroupId: agentRequest.quoteGroupId || undefined,
    tripId: agentRequest.tripId || undefined,
  });

  const booking = new Booking({
    ...identifiers,
    quoteVersion: 1,
    contractDate: new Date().toISOString().split('T')[0],
    quoteExpirationDate: quoteExpirationDate || new Date(Date.now() + 48 * 3600 * 1000).toISOString().split('T')[0],
    paymentDueDate: paymentDueDate || new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().split('T')[0],
    status: 'quoted',
    quoteStatus: 'draft',
    tripType: agentRequest.tripType || 'one_way',
    client: {
      fullName: agentRequest.clientName,
      email: agentRequest.clientEmail,
      phone: agentRequest.clientPhone,
      companyName: agentRequest.companyName
    },
    agentName: agentRequest.agentName || '',
    agentEmail: agentRequest.agentEmail || '',
    aircraft: aircraft.toObject(),
    legs,
    pricing,
    notes: agentRequest.specialRequests,
    specialRequests: agentRequest.specialRequests,
    petDetails: agentRequest.petDetails,
    groundTransportation: agentRequest.groundTransportation,
    helicopterTransfer: agentRequest.helicopterTransfer,
    source: 'agent_request',
    sourceAgentRequestId: agentRequest._id
  });

  await booking.save();

  // Update agent request status
  agentRequest.status = 'processing';
  agentRequest.fulfilledBookingId = booking._id;
  agentRequest.tripId = identifiers.tripId;
  agentRequest.quoteGroupId = identifiers.quoteGroupId;
  await agentRequest.save();

  await createAuditEntry({ user: req.user,
    action: 'QUOTE_GENERATED', entityType: 'Quote', entityId: booking.tripNumber,
    details: `Generated quote ${booking.tripNumber} for Curator request ${agentRequest.requestNumber}`
  });

  res.status(201).json(booking);
});

// GET /api/quotes — list all quotes
router.get('/', authorize('super_admin', 'admin', 'finance', 'operations', 'agent'), async (req, res) => {
  const { quoteStatus, agentEmail, clientEmail, page = 1, limit = 20 } = req.query;
  const filter = { isDeleted: false, quoteStatus: { $exists: true } };

  if (quoteStatus) filter.quoteStatus = quoteStatus;
  if (clientEmail) filter['client.email'] = clientEmail;

  if (req.userRole === 'agent') {
    filter.agentEmail = req.user.email;
  } else if (agentEmail) {
    filter.agentEmail = agentEmail;
  }

  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, parseInt(limit));

  const [quotes, total] = await Promise.all([
    Booking.find(filter).select('-signedDocuments -signOtp -wetSignature.file')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean(),
    Booking.countDocuments(filter)
  ]);

  res.json({ quotes, total, page: pageNum, pages: Math.ceil(total / limitNum) });
});

// GET /api/quotes/:id
router.get('/:id', authorize('super_admin', 'admin', 'finance', 'operations', 'agent'), async (req, res) => {
  const booking = await findBooking(req.params.id);
  if (!booking) return res.status(404).json({ message: 'Quote not found' });
  res.json(booking);
});

// POST /api/quotes/:id/send — email quote to client
/**
 * POST /api/quotes/:id/send-to-curator   { document: 'quotation' | 'charter_agreement', origin }
 * The quote or the charter agreement goes to the Curator: a message in their conversation, the document on
 * their request / trip page, and an email with the links. The desk stays on the page (no redirect).
 */
router.post('/:id/send-to-curator', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const booking = await findBooking(req.params.id);
  if (!booking) return res.status(404).json({ message: 'Quote not found' });
  const kind = (req.body && req.body.document) === 'charter_agreement' ? 'charter_agreement' : 'quotation';
  if (kind === 'charter_agreement' && isBookedStatus(booking)) {
    return res.status(409).json({ message: 'This trip is already booked; the agreement is signed.' });
  }
  if (!booking.agentEmail && !booking.sourceAgentRequestId) {
    return res.status(400).json({ message: 'This quote has no Curator. Send it to the client instead.' });
  }
  // The agreement follows a choice and the desk's recheck (build pack §5): never straight from a sent quote
  if (kind === 'charter_agreement') {
    if (booking.quoteKind === 'options' && Array.isArray(booking.options) && booking.options.length > 1) {
      return res.status(409).json({ message: 'The Curator chooses an option first. The agreement follows the chosen version.' });
    }
    if (!booking.clientConfirmedAt) {
      return res.status(409).json({ message: 'The Curator has not confirmed this quote yet. The agreement follows their confirmation and your recheck.' });
    }
    if (booking.recheck && booking.recheck.status === 'not_available') {
      return res.status(409).json({ message: 'This version was marked not available. Send a new version with a replacement aircraft.' });
    }
  }
  const links = agreementLinks(booking, req.body && req.body.origin);
  const ref = kind === 'charter_agreement' ? links.number : links.quote;
  const by = (req.user && (req.user.name || req.user.email)) || 'Desk';
  const text =
    kind === 'charter_agreement'
      ? `Charter agreement ${ref} is ready. Download it from the request page, have the client sign it, then upload the signed copy there (or the client can sign online: ${links.sign}).`
      : `Quote ${ref} is ready for your client. Open it from the request page to review and confirm.`;

  recordSent(booking, { kind, ref, by, bookingId: booking.id || String(booking._id) });
  if (kind === 'charter_agreement') {
    // Sending the agreement is the desk's "Available" after the recheck
    booking.recheck = { ...(booking.recheck || {}), status: 'available', at: new Date(), by };
    booking.markModified('recheck');
    booking.agreementSentAt = new Date();
    booking.agreementSentBy = by;
    booking.quoteStatus = 'contract_sent';
  } else if (!booking.quoteSentAt) {
    booking.quoteSentAt = new Date();
  }
  await booking.save();
  await postToCurator(booking, { text, user: req.user });

  // Email the Curator as well (the message above is what counts if email is not set up)
  let emailed = false;
  if (booking.agentEmail) {
    const result = await sendEmail({
      to: booking.agentEmail,
      subject: kind === 'charter_agreement' ? `Charter agreement ${ref} ready` : `Quote ${ref} ready`,
      html: `<p>${text.replace(links.sign, `<a href="${links.sign}">${links.signLabel}</a>`)}</p>`,
      text
    }).catch(() => ({ success: false }));
    emailed = Boolean(result && result.success);
  }
  // The Curator's bell (the email above is the copy)
  curatorUser(booking.agentEmail)
    .then((who) =>
      who &&
      notify(who, {
        event: kind === 'charter_agreement' ? 'agreement_sent' : 'quote_sent',
        ref,
        title: kind === 'charter_agreement' ? `Agreement ${ref} ready · send your client the signing link` : `Quote ${ref} ready`,
        text,
        link: '/agent/messages',
        priority: kind === 'charter_agreement' ? 'high' : 'medium'
      })
    )
    .catch(() => {});
  await createAuditEntry({
    user: req.user,
    action: kind === 'charter_agreement' ? 'AGREEMENT_SENT_TO_CURATOR' : 'QUOTE_SENT_TO_CURATOR',
    entityType: 'Booking',
    entityId: ref,
    details: `${ref} sent to ${booking.agentName || booking.agentEmail || 'the Curator'}`
  });
  res.json({ success: true, data: { ref, sentAt: new Date().toISOString(), emailed, curator: booking.agentName || booking.agentEmail || '' } });
});

/**
 * POST /api/quotes/:id/share-with-curator   { document, ref }
 * A document of a booked trip goes to the Curator (prototype "→ Curator"): it shows on their trip page, a message
 * tagged with the trip lands in their conversation, and their bell rings. Nothing about the trip changes.
 */
const SHARE_LABEL = { quotation: 'Quote', charter_agreement: 'Charter agreement', invoice: 'Invoice', credit_note: 'Credit note', credit_note_summary: 'Consolidated credit note', flight_brief: 'Flight brief' };
router.post('/:id/share-with-curator', authorize('super_admin', 'admin', 'operations', 'finance'), async (req, res) => {
  const booking = await findBooking(req.params.id);
  if (!booking) return res.status(404).json({ message: 'Trip not found' });
  const kind = SHARE_LABEL[req.body && req.body.document] ? req.body.document : null;
  if (!kind) return res.status(400).json({ message: 'Choose the document to send.' });
  if (!booking.agentEmail && !booking.sourceAgentRequestId) return res.status(400).json({ message: 'This trip has no Curator.' });
  const ref = String((req.body && req.body.ref) || '').trim().slice(0, 60) || SHARE_LABEL[kind];
  const by = (req.user && (req.user.name || req.user.email)) || 'Desk';
  recordSent(booking, { kind, ref, by, bookingId: booking.id || String(booking._id) });
  // A credit note shows on the Curator's trip page once it is sent
  if (kind === 'credit_note' && Array.isArray(booking.creditNotes)) {
    booking.creditNotes = booking.creditNotes.map((n) => {
      const v = n && typeof n.toObject === 'function' ? n.toObject() : n;
      return v && (v.number === ref || v.creditNoteNumber === ref) ? { ...v, sharedWithCurator: true, sharedAt: new Date().toISOString() } : v;
    });
    booking.markModified('creditNotes');
  }
  // The consolidated credit note lists every credit note: sending it shows them all to the Curator
  if (kind === 'credit_note_summary') {
    const at = new Date().toISOString();
    booking.creditNotes = (booking.creditNotes || []).map((n) => {
      const v = n && typeof n.toObject === 'function' ? n.toObject() : n;
      return v && v.direction !== 'charge' && v.sharedWithCurator === false ? { ...v, sharedWithCurator: true, sharedAt: at } : v;
    });
    booking.markModified('creditNotes');
    booking.set('creditNoteSummary', { ref, sharedAt: at, sharedBy: by });
  }
  await booking.save();
  // Which document exactly: its reference, and for an invoice or credit note the amount (and due date)
  const detail = String((req.body && req.body.detail) || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const tripRef = String(booking.tripId || '').toUpperCase() || 'your trip';
  const text = `${SHARE_LABEL[kind]} ${ref}${detail ? ` (${detail})` : ''} is on ${tripRef} under Documents.`;
  await postToCurator(booking, { text, user: req.user });
  curatorUser(booking.agentEmail)
    .then((who) => who && notify(who, { event: 'document_shared', ref, title: `${SHARE_LABEL[kind]} ${ref}`, text, link: '/agent/trips', priority: 'medium' }))
    .catch(() => {});
  createAuditEntry({ user: req.user, action: 'DOCUMENT_SENT_TO_CURATOR', entityType: 'Booking', entityId: ref, details: `${SHARE_LABEL[kind]} ${ref} sent to ${booking.agentName || booking.agentEmail || 'the Curator'}` }).catch(() => {});
  res.json({ success: true, data: { kind, ref, sentAt: new Date().toISOString() } });
});

/**
 * Recheck after the Curator's choice (build pack §6 F7): "Not available" closes this version for signing and tells
 * the Curator; the desk then sends a new version with a replacement. "Available" is recorded when the agreement
 * is sent (send-to-curator), or here for a direct client.
 */
// POST /api/quotes/:id/choose-option · the desk confirms the option the client chose (by phone, email or in person).
// Same result as the client's own choice on the quote link: the next version holds that option only, and the quote
// and agreement are made from it. The other options close as "not chosen".
router.post('/:id/choose-option', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const O = require('../services/optionsService');
  const { expiryOf } = require('../services/curatorPortalService');
  const doc = await findBooking(req.params.id);
  if (!doc) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (doc.isCancelled) {
    return res.status(409).json({ success: false, message: doc.chosenOption ? `Option ${doc.chosenOption} is already confirmed on a newer version.` : 'This version has been replaced by a newer one.' });
  }
  if (isBookedStatus(doc)) return res.status(409).json({ success: false, message: 'This trip is already booked.' });
  if (!O.isOptionsQuote(doc)) return res.status(400).json({ success: false, message: 'This quote has no options to confirm.' });
  const letter = String((req.body && req.body.option) || '').trim().toUpperCase();
  const opt = O.optionOf(doc, letter);
  if (!opt || opt.closed) return res.status(400).json({ success: false, message: 'Choose one of the open options.' });
  const exp = expiryOf(doc.toObject());
  const renew = Boolean(req.body && req.body.evenIfExpired);
  if (exp && exp.getTime() < Date.now() && !renew) {
    return res.status(409).json({ success: false, code: 'expired', message: 'This quote has expired. Confirm anyway only if the operator still holds the price.' });
  }
  const how = String((req.body && req.body.how) || '').trim().slice(0, 60) || 'by the client';
  const note = String((req.body && req.body.note) || '').trim().slice(0, 500);
  const by = (req.user && (req.user.name || req.user.email)) || 'Desk';
  const token = String(doc.tripId || '').replace(/^TRI-/i, '');
  const out = await createNextVersion(doc, O.chosenVersionPatch(doc, letter, { by }), {
    user: req.user,
    action: 'QUOTE_OPTION_CHOSEN',
    details: `Option ${letter} confirmed by ${by} (${how})${note ? ` · ${note}` : ''}`
  });
  if (out.error) return res.status(out.status).json({ success: false, message: out.error });
  await Booking.updateOne(
    { _id: doc._id },
    {
      $set: {
        options: (doc.options || []).map((o) => ({ ...(o && o.toObject ? o.toObject() : o), closed: o.letter !== letter, chosen: o.letter === letter })),
        chosenOption: letter
      }
    }
  ).catch(() => {});
  const nb = out.booking;
  const ref = `QUO-${token}-${String(Number(nb.quoteVersion) || 2).padStart(3, '0')}`;
  if (doc.agentEmail) {
    // A Curator's quote: tell the Curator what the desk confirmed
    const text = `The desk confirmed option ${letter}${opt.aircraftName ? ` (${opt.aircraftName})` : ''} for your client. ${ref} holds this option only; the charter agreement follows once the operator confirms availability.`;
    await postToCurator(nb, { text, user: req.user }).catch(() => {});
    curatorUser(doc.agentEmail)
      .then((who) => who && notify(who, { event: 'option_chosen', ref, title: `Option ${letter} confirmed · ${ref}`, text, link: '/agent/quotes' }))
      .catch(() => {});
  }
  await createAuditEntry({
    user: req.user,
    action: 'QUOTE_OPTION_CHOSEN',
    entityType: 'Quote',
    entityId: ref,
    details: `Option ${letter} confirmed by the desk (${how})${note ? ` · ${note}` : ''}`
  });
  res.json({ success: true, data: { option: letter, ref, id: nb.id || String(nb._id) } });
});

// POST /api/quotes/:id/decline · the client declined the quote (the desk records it, with a reason)
router.post('/:id/decline', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const doc = await findBooking(req.params.id);
  if (!doc) return res.status(404).json({ success: false, message: 'Quote not found' });
  if (isBookedStatus(doc)) return res.status(409).json({ success: false, message: 'This trip is booked; cancel the trip instead.' });
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 80);
  if (!reason) return res.status(400).json({ success: false, message: 'Choose the reason.' });
  const note = String((req.body && req.body.note) || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  const by = (req.user && (req.user.name || req.user.email)) || 'Desk';
  doc.declinedAt = new Date();
  doc.declineReason = reason;
  doc.declineNote = note;
  doc.declinedBy = by;
  doc.quoteStatus = 'declined';
  await doc.save();
  const token = String(doc.tripId || '').replace(/^TRI-/i, '');
  const ref = `QUO-${token}-${String(Number(doc.quoteVersion) || 1).padStart(3, '0')}`;
  if (doc.agentEmail) {
    const text = `${ref} is closed as declined by the client (${reason})${note ? `: ${note}` : ''}.`;
    await postToCurator(doc, { text, user: req.user }).catch(() => {});
    curatorUser(doc.agentEmail)
      .then((who) => who && notify(who, { event: 'quote_declined', ref, title: `Declined · ${ref}`, text, link: '/agent/quotes' }))
      .catch(() => {});
  }
  await createAuditEntry({ user: req.user, action: 'QUOTE_DECLINED', entityType: 'Quote', entityId: ref, details: `${ref} declined · ${reason}${note ? ` · ${note}` : ''}` });
  res.json({ success: true, data: { declinedAt: doc.declinedAt, reason } });
});

router.post('/:id/recheck', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  res.on('finish', () => {
    // The recheck is done: "option chosen / confirmed" entries are handled (P2-15)
    if (res.statusCode < 400 && res.locals.tripToken) require('../services/notificationService').resolveNotifications(res.locals.tripToken, { events: ['option_chosen', 'quote_confirmed'] }).catch(() => {});
  });
  const booking = await findBooking(req.params.id);
  if (booking) res.locals.tripToken = String(booking.tripId || booking.tripNumber || booking.quoteReference || '');
  if (!booking) return res.status(404).json({ message: 'Quote not found' });
  if (booking.isCancelled || isBookedStatus(booking)) return res.status(409).json({ message: 'This version is closed.' });
  const result = (req.body && req.body.result) === 'available' ? 'available' : 'not_available';
  const note = String((req.body && req.body.note) || '').trim().slice(0, 500);
  const by = (req.user && (req.user.name || req.user.email)) || 'Desk';
  booking.recheck = { status: result, at: new Date(), by, note };
  booking.markModified('recheck');
  if (result === 'not_available') booking.quoteStatus = 'recheck_failed';
  await booking.save();
  const token = String(booking.tripId || '').replace(/^TRI-/i, '');
  const ref = `QUO-${token}-${String(Number(booking.quoteVersion) || 1).padStart(3, '0')}`;
  if (result === 'not_available' && (booking.agentEmail || booking.sourceAgentRequestId)) {
    const text = `The aircraft on ${ref} is no longer available${note ? ` (${note})` : ''}. The desk is preparing a replacement and will send a new version.`;
    await postToCurator(booking, { text, user: req.user }).catch(() => {});
    curatorUser(booking.agentEmail)
      .then((who) => who && notify(who, { event: 'recheck_failed', ref, title: `Not available · ${ref}`, text, link: '/agent/messages', priority: 'high' }))
      .catch(() => {});
  }
  await createAuditEntry({ user: req.user, action: result === 'available' ? 'QUOTE_RECHECK_AVAILABLE' : 'QUOTE_RECHECK_NOT_AVAILABLE', entityType: 'Quote', entityId: ref, details: `${ref}: ${result.replace('_', ' ')}${note ? ` · ${note}` : ''}` });
  res.json({ success: true, data: { recheck: booking.recheck, ref } });
});

router.post('/:id/send', authorize('super_admin', 'admin', 'operations'), async (req, res) => {
  const booking = await findBooking(req.params.id);
  if (!booking) return res.status(404).json({ message: 'Quote/Booking not found' });
  if (booking.isCancelled || booking.isBooked) {
    return res.status(409).json({ message: 'Cancelled or booked quote iterations cannot be sent' });
  }
  const to = req.body && req.body.to;
  const recipientEmail =
    to === 'client' ? booking.client?.email : to === 'curator' ? booking.agentEmail : booking.agentEmail || booking.client?.email;
  if (!recipientEmail) {
    return res.status(400).json({ message: to === 'client' ? 'The client has no email address' : 'Quote has no Curator or client email address' });
  }

  let sent;
  // Options quote to a direct client: the email carries the options and the quote link to choose one
  // (build pack §6 F3/F6). There is nothing to sign until the desk has rechecked the chosen option.
  const opts = Array.isArray(booking.options) ? booking.options : [];
  if (booking.quoteKind === 'options' && opts.length > 1 && to === 'client') {
    const { ensureSignToken } = require('../services/agreementLinks');
    const key = ensureSignToken(booking);
    const origin = String((req.body && req.body.origin) || process.env.FRONTEND_URL || process.env.APP_URL || '').replace(/\/$/, '');
    const url = `${origin}/q/${key}`;
    const ref = `QUO-${String(booking.tripId || '').replace(/^TRI-/i, '')}-${String(Number(booking.quoteVersion) || 1).padStart(3, '0')}`;
    const fmt = (n, cur) => `${{ EUR: '€', USD: '$', GBP: '£' }[cur] || cur} ${(Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const rows = opts
      .map((o) => `<tr><td style="padding:6px 10px;"><b>Option ${o.letter}</b></td><td style="padding:6px 10px;">${String(o.aircraftName || (o.legs || []).map((l) => l.aircraftName).join(' / ')).replace(/[<>&]/g, '')}</td><td style="padding:6px 10px;text-align:right;"><b>${fmt(o.clientTotal, (booking.pricing && booking.pricing.currency) || 'EUR')}</b></td></tr>`)
      .join('');
    sent = await sendEmail({
      to: recipientEmail,
      subject: `Charter quotation ${ref} · your options`,
      html: `<p>Dear ${String(booking.authorisedOwnerName || (booking.client && booking.client.fullName) || 'client').replace(/[<>&]/g, '')},</p><p>Here are your options for ${ref}:</p><table style="border-collapse:collapse;">${rows}</table><p style="margin-top:16px;"><a href="${url}">Choose your option</a></p><p>Once you choose, we recheck the aircraft and send the charter agreement for your signature.</p>`,
      text: `Your options for ${ref}: ${url}`
    }).catch((err) => ({ success: false, message: err && err.message }));
    if (sent && sent.success === false) {
      return res.status(422).json({ message: `Email could not be sent: ${sent.message || sent.error || 'mail service error'}` });
    }
    booking.quoteStatus = 'sent';
    booking.status = 'quote_sent';
    booking.set('isDraft', false);
    booking.quoteSentAt = booking.quoteSentAt || new Date();
    await booking.save();
    await createAuditEntry({ user: req.user, action: 'QUOTE_SENT', entityType: 'Quote', entityId: ref, details: `Options quote ${ref} sent to ${recipientEmail} with the quote link` });
    return res.json({ message: 'Quote sent successfully', quoteStatus: 'sent', to: recipientEmail, quoteLink: url });
  }
  try {
    const pdfBuffer = await generateQuotePdf(booking.toObject());
    const links = to === 'client' ? agreementLinks(booking, req.body && req.body.origin) : null;
    sent = await sendQuoteEmail(recipientEmail, booking.toObject(), pdfBuffer, links);
  } catch (err) {
    return res.status(422).json({ message: `Email could not be sent: ${err && err.message ? err.message : 'mail service error'}` });
  }
  if (sent && sent.success === false) {
    return res.status(422).json({ message: `Email could not be sent: ${sent.message || sent.error || 'mail service error'}` });
  }

  booking.quoteStatus = 'sent';
  booking.status = 'quote_sent';
  booking.set('isDraft', false);
  await booking.save();

  await createAuditEntry({ user: req.user,
    action: 'QUOTE_SENT', entityType: 'Quote', entityId: booking.tripNumber,
    details: `Quote ${booking.quoteId || booking.tripNumber} sent to ${recipientEmail}`
  });

  await createNotification({
    type: 'info',
    title: 'Quote Sent',
    message: `Quote ${booking.quoteId || booking.tripNumber} has been sent to ${recipientEmail}`
  });

  res.json({ message: 'Quote sent successfully', quoteStatus: 'sent', to: recipientEmail });
});

// PATCH /api/quotes/:id/status
router.patch('/:id/status', authorize('super_admin', 'admin', 'finance', 'operations'), async (req, res) => {
  const { quoteStatus } = req.body;
  const validStatuses = ['draft', 'sent', 'pending', 'undecided', 'accepted', 'declined', 'expired'];
  if (!validStatuses.includes(quoteStatus)) return res.status(400).json({ message: 'Invalid quote status' });

  const booking = await findBooking(req.params.id);
  if (!booking) return res.status(404).json({ message: 'Quote not found' });
  if (booking.isCancelled) return res.status(409).json({ message: 'Cancelled quote iterations are locked' });

  // "Accepted" on a quote is the client's yes only: the trip is booked when the desk confirms the signed
  // charter agreement (routes/signing.js), so the quote stays a quote here
  booking.quoteStatus = quoteStatus;
  if (quoteStatus === 'accepted') {
    // status unchanged
  } else if (quoteStatus === 'declined' || quoteStatus === 'expired') {
    booking.status = quoteStatus === 'expired' ? 'expired' : 'cancelled';
  }
  await booking.save();

  await createAuditEntry({ user: req.user,
    action: 'QUOTE_STATUS_UPDATE', entityType: 'Quote', entityId: booking.tripNumber,
    details: `Quote ${booking.tripNumber} status updated to '${quoteStatus}'`
  });

  res.json(booking);
});

// Keep the legacy endpoint compatible while enforcing the same revision rules.
router.post('/:id/version', authorize('super_admin', 'admin', 'operations'), reviseQuote);

module.exports = router;
module.exports.convertQuoteToBooking = convertQuoteToBooking;
module.exports.createNextVersion = createNextVersion;
module.exports.findBooking = findBooking;
