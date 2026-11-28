const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { getSettings, saveSettings } = require('../services/settingsService');
const { createAuditEntry } = require('../services/auditService');

// Public: company details and document wording, for public pages (signing, client trip page, card scan)
router.get('/public', async (req, res) => {
  const s = await getSettings();
  res.json({ success: true, data: { company: s.company || {}, documents: s.documents || {} } });
});

// Any signed-in user reads Settings (Curators get only the public part)
router.get('/', authenticate, async (req, res) => {
  const s = await getSettings();
  if (req.user && req.user.role === 'agent') {
    return res.json({ success: true, data: { company: s.company || {}, documents: s.documents || {}, tokenPriceUsd: s.tokenPriceUsd } });
  }
  res.json({ success: true, data: s });
});

// Only the Super admin changes Settings; every save is logged
router.put('/', authenticate, authorize('super_admin'), async (req, res) => {
  const body = req.body || {};
  const saved = await saveSettings(body, req.user && req.user.email);
  createAuditEntry({
    user: req.user,
    action: 'SETTINGS_SAVED',
    entityType: 'Settings',
    entityId: 'app',
    details: `Settings saved (${Object.keys(body).join(', ') || 'no sections'})`,
    req,
  }).catch(() => {});
  res.json({ success: true, data: saved });
});

module.exports = router;
