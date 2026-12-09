const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const { createAuditEntry } = require('../services/auditService');
const { createBookingIdentifiers, createTripNumber } = require('../services/bookingIdentifiers');

// Safe Booking finder supporting ObjectId and custom ID strings
const findBooking = async (id) => {
  if (!id) return null;
  const isObjectId = mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === String(id);
  if (isObjectId) {
    try {
      const doc = await Booking.findById(id);
      if (doc) return doc;
    } catch {}
  }
  return await Booking.findOne({
    $or: [{ id: id }, { tripNumber: id }, { quoteReference: id }, { invoiceNumber: id }],
    isDeleted: false,
  });
};

// GET /api/contracts — list charter agreements
router.get('/', async (req, res) => {
  try {
    const { status, search, page = 1, limit = 50 } = req.query;

    const filter = {
      isDeleted: false,
      $or: [
        { tripNumber: { $exists: true, $ne: '' } },
        { isContractSigned: { $exists: true } },
      ],
    };

    if (status && status !== 'all') {
      if (status === 'signed') filter.isContractSigned = true;
      else if (status === 'pending') filter.isContractSigned = { $ne: true };
    }

    if (req.userRole === 'agent') {
      filter.agentEmail = req.user.email;
    }

    if (search) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$and = [
        {
          $or: [
            { tripNumber: regex },
            { 'client.fullName': regex },
            { 'client.email': regex },
            { 'aircraft.name': regex },
            { accountNumber: regex },
            { quoteReference: regex },
          ],
        },
      ];
    }

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const skip = (pageNum - 1) * limitNum;

    const [contracts, total] = await Promise.all([
      Booking.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Booking.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: contracts,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to retrieve contracts',
    });
  }
});

// GET /api/contracts/:id — single contract
router.get('/:id', async (req, res) => {
  try {
    const booking = await findBooking(req.params.id);
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Contract not found' });
    }
    res.json({ success: true, data: booking });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Error fetching contract' });
  }
});

// POST /api/contracts — upsert charter agreement
router.post('/', async (req, res) => {
  try {
    const body = req.body || {};

    let booking = await findBooking(body.id || body.tripNumber);

    if (booking) {
      if (!booking.tripId || !booking.bookingRevisionId || !booking.tripNumber) {
        const identifiers = await createBookingIdentifiers({
          quoteGroupId: booking.quoteGroupId || booking.id || booking._id.toString(),
          tripId: booking.tripId || undefined,
          quoteVersion: Number(booking.quoteVersion) || 1,
          isQuote: Boolean(booking.quoteId),
          isBooked: Boolean(booking.isBooked),
        });
        booking.id = booking.id || identifiers.id;
        booking.tripId = booking.tripId || identifiers.tripId;
        booking.quoteGroupId = booking.quoteGroupId || identifiers.quoteGroupId;
        booking.quoteId = booking.quoteId || identifiers.quoteId;
        booking.quoteReference = booking.quoteReference || booking.quoteId;
        booking.bookingRevisionId = booking.bookingRevisionId || identifiers.bookingRevisionId;
        booking.tripNumber = booking.tripNumber || await createTripNumber(identifiers.tripNumber);
        booking.invoiceNumber = booking.invoiceNumber || identifiers.invoiceNumber;
      }
      if (body.contractDate) booking.contractDate = body.contractDate;
      if (body.quoteExpirationDate) booking.quoteExpirationDate = body.quoteExpirationDate;
      if (body.paymentDueDate) booking.paymentDueDate = body.paymentDueDate;
      if (body.aircraft) booking.aircraft = { ...booking.aircraft, ...body.aircraft };
      if (body.client) booking.client = { ...booking.client, ...body.client };
      if (body.operator) booking.operator = { ...booking.operator, ...body.operator };
      if (body.legs && body.legs.length > 0) booking.legs = body.legs;
      if (body.pricing) booking.pricing = { ...booking.pricing, ...body.pricing };
      if (body.services) booking.services = { ...booking.services, ...body.services };
      // The signature is never set here: only the signing page or the desk confirming a signed copy sets it
      // Preparing an agreement never books the trip: that happens only when it is signed (routes/signing.js)
      if (!booking.isBooked && !['contract_sent', 'accepted'].includes(booking.quoteStatus)) booking.quoteStatus = 'contract_sent';
      if (body.tripActionAudit) {
        booking.tripActionAudit = [
          ...(body.tripActionAudit || []),
          ...(booking.tripActionAudit || []),
        ];
      }
      booking.updatedAt = new Date();
      await booking.save();
    } else {
      const identifiers = await createBookingIdentifiers({
        quoteGroupId: body.quoteGroupId || undefined,
        tripId: body.tripId || undefined,
        isQuote: true,
        isBooked: false,
      });
      const tripNumber = await createTripNumber(identifiers.tripNumber);
      const { isContractSigned: _s, contractSignature: _cs, contractSignedDate: _sd, contractSignedBy: _sb, wetSignature: _w, signedDocuments: _d, countersignature: _c, ...fields } = body;
      booking = new Booking({
        ...fields,
        ...identifiers,
        id: identifiers.id,
        tripNumber,
        isBooked: false,
        quoteStatus: 'contract_sent',
        contractDate: body.contractDate || new Date().toLocaleDateString('de-DE'),
        status: 'quote',
        isDeleted: false,
      });
      await booking.save();
    }

    await createAuditEntry({
      user: req.user,
      action: 'CONTRACT_GENERATED',
      entityType: 'Contract',
      entityId: booking.tripNumber,
      details: `Generated charter agreement for trip ${booking.tripNumber} (${booking.client?.fullName || 'Client'})`,
      req,
    }).catch(() => {});

    res.status(201).json({
      success: true,
      message: `Master Charter Agreement for Trip #${booking.tripNumber} successfully prepared and recorded.`,
      data: booking,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to process contract',
    });
  }
});

// POST /api/contracts/:id/sign — execute & sign charter contract
router.post('/:id/sign', async (req, res) => {
  // Signing happens on the client signing page (online) or by the MD confirming a wet-signed upload;
  // both book the trip in one step. Marking a contract signed by hand is not possible any more.
  return res.status(409).json({
    success: false,
    message: 'Charter agreements are signed online by the client, or a wet-signed copy is uploaded and confirmed by the MD.'
  });
});


module.exports = router;
