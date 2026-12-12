/**
 * Card scan, public (no login) · prototype scanPage: a person scans a Founding Curator's card, sees who introduced
 * them, and asks the desk to get in touch. The code changes after every scan.
 *   GET  /api/public/scan/:code     who the card belongs to (name, tier) or 404
 *   POST /api/public/scan/:code     { name, phone, email?, need? } → the desk is told; the Curator is credited
 */
const express = require('express');
const router = express.Router();
const I = require('../services/introService');
const { createAuditEntry } = require('../services/auditService');

// A few sends per address per 10 minutes is plenty for a person; more is a script
const hits = new Map();
const tooMany = (ip) => {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 5;
};

router.get('/:code', async (req, res) => {
  const curator = await I.findByCode(req.params.code);
  res.set('Cache-Control', 'no-store');
  if (!curator || curator.isActive === false) return res.status(404).json({ success: false, message: 'This card code is not valid any more. Ask for a fresh scan.' });
  res.json({ success: true, data: { curator: { name: curator.name, firstName: String(curator.name || '').trim().split(/\s+/)[0], tier: curator.curatorTier || 'Founding', patron: true }, code: curator.introCode } });
});

router.post('/:code', async (req, res) => {
  if (tooMany(req.ip || 'x')) return res.status(429).json({ success: false, message: 'Too many tries. Wait a few minutes.' });
  const curator = await I.findByCode(req.params.code);
  if (!curator || curator.isActive === false) return res.status(404).json({ success: false, message: 'This card code is not valid any more. Ask for a fresh scan.' });
  try {
    const intro = await I.create(curator, req.body || {}, { source: 'scan' });
    createAuditEntry({ user: null, action: 'CARD_SCAN', entityType: 'Introduction', entityId: String(intro._id), details: `${intro.clientName} via ${curator.name}`, req }).catch(() => {});
    res.json({ success: true, data: { curator: curator.name } });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.status ? err.message : 'Could not send. Try again.' });
  }
});

module.exports = router;
