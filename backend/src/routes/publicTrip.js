/**
 * Client trip page, public (no login): the link carries a long random token (build pack §7 F12).
 *   GET  /api/public/trip/:token            the trip as the client sees it
 *   POST /api/public/trip/:token/passport   add passport details for one passenger (HTTPS only)
 *   POST /api/public/trip/:token/passengers add a passenger by first, middle and last name
 */
const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const User = require('../models/User');
const { linkState, publicView, savePassport, addPassenger } = require('../services/clientLinkService');
const { getSettings } = require('../services/settingsService');
const { notifyDesk } = require('../services/curatorThread');
const { createAuditEntry } = require('../services/auditService');

async function findShared(token) {
  const t = String(token || '');
  if (t.length < 20 || t.length > 80 || !/^[A-Za-z0-9_-]+$/.test(t)) return null;
  const versions = await Booking.find({ 'clientLink.token': t, isDeleted: { $ne: true }, isBooked: true });
  const doc = versions.filter((v) => !v.isCancelled).sort((a, b) => (Number(b.quoteVersion) || 1) - (Number(a.quoteVersion) || 1))[0] || versions[0];
  if (!doc) return null;
  return linkState(doc).state === 'shared' ? doc : { closed: linkState(doc).state };
}

router.get('/:token', async (req, res) => {
  const doc = await findShared(req.params.token);
  if (!doc) return res.status(404).json({ success: false, message: 'This link is not valid.' });
  if (doc.closed) return res.status(410).json({ success: false, message: doc.closed === 'expired' ? 'This trip page has expired.' : 'This trip page is no longer shared.' });
  const settings = await getSettings().catch(() => ({}));
  const curator = doc.agentEmail ? await User.findOne({ email: String(doc.agentEmail).toLowerCase(), role: 'agent' }).select('name email phone').lean() : null;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await publicView(doc.toObject(), { company: settings.company || {}, curator }) });
});

router.post('/:token/passport', async (req, res) => {
  const doc = await findShared(req.params.token);
  if (!doc) return res.status(404).json({ success: false, message: 'This link is not valid.' });
  if (doc.closed) return res.status(410).json({ success: false, message: 'This trip page is no longer shared.' });
  const out = await savePassport(doc, req.body || {});
  if (out.error) return res.status(400).json({ success: false, message: out.error });
  const token = String(doc.tripId || '').replace(/^TRI-/i, '');
  notifyDesk({
    curatorEmail: doc.agentEmail || '',
    event: 'client_passport',
    entityId: `TRI-${token}`,
    title: `Passport details added · TRI-${token}`,
    message: `${out.name || 'A passenger'} added passport details on the client trip page.`,
    link: `/trips/${token}/passengers`,
    priority: 'medium'
  }).catch(() => {});
  createAuditEntry({ user: null, userName: out.name || 'Client', userRole: 'client', action: 'CLIENT_PASSPORT_ADDED', entityType: 'Booking', entityId: `TRI-${token}`, details: `Passport details for ${out.name || 'a passenger'} (client trip page)`, req }).catch(() => {});
  res.json({ success: true });
});

// A passenger the client adds (takes a seat with no name yet); the desk and the Curator are told
const recentAdds = new Map();
router.post('/:token/passengers', async (req, res) => {
  const doc = await findShared(req.params.token);
  if (!doc) return res.status(404).json({ success: false, message: 'This link is not valid.' });
  if (doc.closed) return res.status(410).json({ success: false, message: 'This trip page is no longer shared.' });
  // At most 20 names per link per hour
  const key = String(req.params.token);
  const now = Date.now();
  const hits = (recentAdds.get(key) || []).filter((t) => now - t < 3600 * 1000);
  if (hits.length >= 20) return res.status(429).json({ success: false, message: 'Too many names at once. Please try again later or contact the desk.' });
  const out = await addPassenger(doc, req.body || {});
  if (out.error) return res.status(400).json({ success: false, message: out.error });
  recentAdds.set(key, [...hits, now]);
  const token = String(doc.tripId || '').replace(/^TRI-/i, '');
  notifyDesk({
    curatorEmail: doc.agentEmail || '',
    event: 'client_passport',
    entityId: `TRI-${token}`,
    title: `Passenger added · TRI-${token}`,
    message: `${out.name} was added on the client trip page (leg${out.legs.length === 1 ? '' : 's'} ${out.legs.join(', ')}). Passport details follow.`,
    link: `/trips/${token}/passengers`,
    priority: 'medium'
  }).catch(() => {});
  createAuditEntry({ user: null, userName: 'Client', userRole: 'client', action: 'CLIENT_PASSENGER_ADDED', entityType: 'Booking', entityId: `TRI-${token}`, details: `${out.name} added on the client trip page (legs ${out.legs.join(', ')})`, req }).catch(() => {});
  res.json({ success: true, data: out });
});

module.exports = router;
