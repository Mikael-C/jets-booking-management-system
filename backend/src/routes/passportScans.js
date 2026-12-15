/**
 * Passport photos sent from the OrbAero Curator app (Scan passport), for the desk to read and verify.
 * Mounted at /api/passport-scans (desk roles).
 *   GET /?trip=FE1234&status=new     list (no images)
 *   GET /:id/image                   the photo as { fileName, dataUrl }
 *   PUT /:id                         { status: verified | rejected, note }
 */
const express = require('express');
const router = express.Router();
const PassportScan = require('../models/PassportScan');
const Booking = require('../models/Booking');
const { canSee } = require('../services/scopeService');
const { createAuditEntry } = require('../services/auditService');
const { postToCurator } = require('../services/curatorThread');

async function visible(req, scan) {
  const b = await Booking.findById(scan.bookingId).select('agentEmail tripId').lean();
  return b ? canSee(req.user, b).catch(() => false) : false;
}

router.get('/', async (req, res) => {
  const q = {};
  const trip = String(req.query.trip || '').toUpperCase().replace(/^TRI-/, '');
  if (trip) q.tripToken = trip;
  if (['new', 'verified', 'rejected'].includes(req.query.status)) q.status = req.query.status;
  const list = await PassportScan.find(q).sort({ createdAt: -1 }).limit(200).lean();
  const out = [];
  for (const s of list) {
    // eslint-disable-next-line no-await-in-loop
    if (await visible(req, s)) out.push({ id: String(s._id), trip: `TRI-${s.tripToken}`, personKey: s.personKey, personName: s.personName, fileName: s.fileName, bytes: s.bytes, uploadedBy: s.uploadedBy, status: s.status, verifiedBy: s.verifiedBy, verifiedAt: s.verifiedAt, note: s.note, createdAt: s.createdAt });
  }
  res.json({ success: true, data: out });
});

router.get('/:id/image', async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).json({ success: false, message: 'Not found' });
  const s = await PassportScan.findById(req.params.id).select('+image').lean();
  if (!s || !(await visible(req, s))) return res.status(404).json({ success: false, message: 'Not found' });
  createAuditEntry({ user: req.user, action: 'PASSPORT_SCAN_VIEWED', entityType: 'PassportScan', entityId: String(s._id), details: `TRI-${s.tripToken} ${s.personName || ''}`.trim(), req }).catch(() => {});
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { fileName: s.fileName, dataUrl: s.image } });
});

router.put('/:id', async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).json({ success: false, message: 'Not found' });
  const status = ['verified', 'rejected', 'new'].includes(req.body && req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ success: false, message: 'Choose verified or rejected.' });
  const s = await PassportScan.findById(req.params.id);
  if (!s || !(await visible(req, s))) return res.status(404).json({ success: false, message: 'Not found' });
  const before = s.status;
  s.status = status;
  s.note = String((req.body && req.body.note) || '').slice(0, 300);
  s.verifiedBy = req.user.name || req.user.email;
  s.verifiedAt = new Date();
  await s.save();
  // The Curator sees the outcome in the trip's conversation (and on the passenger in the app)
  if (before !== status && status !== 'new') {
    try {
      const booking = await Booking.findById(s.bookingId);
      if (booking) {
        const who = s.personName || 'the new passenger';
        const text =
          status === 'verified'
            ? `Passport photo for ${who} on TRI-${s.tripToken} checked: the details are now on the passenger.`
            : `Passport photo for ${who} on TRI-${s.tripToken} could not be used${s.note ? `: ${s.note}` : ''}. Please scan it again or type the details.`;
        await postToCurator(booking, { text, user: req.user });
      }
    } catch {
      // the check is saved; the message is best effort
    }
  }
  createAuditEntry({ user: req.user, action: 'PASSPORT_SCAN_CHECKED', entityType: 'PassportScan', entityId: String(s._id), details: `TRI-${s.tripToken}: ${status}`, req }).catch(() => {});
  res.json({ success: true, data: { id: String(s._id), status } });
});

module.exports = router;
