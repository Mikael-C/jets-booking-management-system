/**
 * Desk side of the client trip page (build pack §7 F12).
 *   GET    /:token    state (read-only for a Curator's trip: "Waiting for the Curator" until authorised)
 *   POST   /:token    share: direct clients only (a Curator authorises their own trips)
 *   DELETE /:token    revoke: Super admin (or the desk for a direct client)
 */
const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const CL = require('../services/clientLinkService');
const { canSee } = require('../services/scopeService');
const { createAuditEntry } = require('../services/auditService');
const User = require('../models/User');
const { getSettings } = require('../services/settingsService');

async function bookedVersion(token) {
  const t = String(token || '').replace(/^TRI-/i, '').toUpperCase();
  if (!/^[A-Z]{2}\d{3,6}$/.test(t)) return null;
  const versions = await Booking.find({ tripId: `TRI-${t}`, isDeleted: { $ne: true }, isBooked: true });
  return versions.filter((v) => !v.isCancelled).sort((a, b) => (Number(b.quoteVersion) || 1) - (Number(a.quoteVersion) || 1))[0] || null;
}

const DESK = ['super_admin', 'admin', 'operations', 'finance'];

router.get('/:token', async (req, res) => {
  if (!DESK.includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not available' });
  const doc = await bookedVersion(req.params.token);
  if (!doc) return res.json({ success: true, data: null });
  if (!(await canSee(req.user, doc))) return res.status(403).json({ success: false, message: 'Not your trip' });
  res.json({ success: true, data: { ...CL.linkState(doc, req.body && req.body.origin), hasCurator: Boolean(doc.agentEmail) } });
});

// Preview: the client trip page exactly as the client would see it, before or after sharing (signed-in desk only)
router.get('/:token/preview', async (req, res) => {
  if (!DESK.includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not available' });
  const doc = await bookedVersion(req.params.token);
  if (!doc) return res.status(404).json({ success: false, message: 'The client trip page exists once the trip is booked.' });
  if (!(await canSee(req.user, doc))) return res.status(403).json({ success: false, message: 'Not your trip' });
  const b = doc.toObject();
  if (req.query.prices !== undefined) b.clientLink = { ...(b.clientLink || {}), showPrices: req.query.prices === '1' };
  const settings = await getSettings().catch(() => ({}));
  const curator = b.agentEmail ? await User.findOne({ email: String(b.agentEmail).toLowerCase(), role: 'agent' }).select('name email phone').lean() : null;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await CL.publicView(b, { company: settings.company || {}, curator }) });
});

router.post('/:token', async (req, res) => {
  if (!['super_admin', 'admin'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not allowed' });
  const doc = await bookedVersion(req.params.token);
  if (!doc) return res.status(404).json({ success: false, message: 'Booked trip not found' });
  if (!(await canSee(req.user, doc))) return res.status(403).json({ success: false, message: 'Not your trip' });
  if (doc.agentEmail) return res.status(409).json({ success: false, message: 'The Curator authorises the client trip page for their trips.' });
  const state = CL.share(doc, { by: req.user.name || req.user.email, role: 'desk', showPrices: Boolean(req.body && req.body.showPrices), origin: req.body && req.body.origin });
  await doc.save();
  createAuditEntry({ user: req.user, action: 'CLIENT_LINK_SHARED', entityType: 'Booking', entityId: doc.tripId, details: `Client trip page shared${state.showPrices ? ' with prices' : ''}`, req }).catch(() => {});
  res.json({ success: true, data: { ...state, hasCurator: false } });
});

router.delete('/:token', async (req, res) => {
  const doc = await bookedVersion(req.params.token);
  if (!doc) return res.status(404).json({ success: false, message: 'Booked trip not found' });
  const allowed = req.user.role === 'super_admin' || (req.user.role === 'admin' && !doc.agentEmail && (await canSee(req.user, doc)));
  if (!allowed) return res.status(403).json({ success: false, message: 'Only the Curator or the Super admin can revoke this link.' });
  const state = CL.revoke(doc, req.user.name || req.user.email);
  await doc.save();
  createAuditEntry({ user: req.user, action: 'CLIENT_LINK_REVOKED', entityType: 'Booking', entityId: doc.tripId, details: 'Client trip page revoked', req }).catch(() => {});
  res.json({ success: true, data: { ...state, hasCurator: Boolean(doc.agentEmail) } });
});

module.exports = router;
