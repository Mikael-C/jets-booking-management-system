/**
 * Curator verify page data, public (no login): the QR on the back of the Curator card opens /v/{verifyCode} on the
 * OrbAero site, which asks this. Shows only the first name and that the Curator is verified and active.
 *   GET /api/public/verify/:code
 */
const express = require('express');
const router = express.Router();
const User = require('../models/User');

router.get('/:code', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const code = String(req.params.code || '').toUpperCase().trim();
  if (!/^[A-Z0-9]{6,16}$/.test(code)) return res.status(404).json({ success: false, message: 'This card could not be verified.' });
  const u = await User.findOne({ verifyCode: code, role: 'agent' }).select('name isActive agreementSignedAt').lean();
  if (!u || u.isActive === false) return res.status(404).json({ success: false, message: 'This card could not be verified.' });
  res.json({
    success: true,
    data: { firstName: String(u.name || '').trim().split(/\s+/)[0] || 'Curator', verified: Boolean(u.agreementSignedAt), status: u.agreementSignedAt ? 'Verified OrbAero Curator' : 'Curator account being set up' }
  });
});

module.exports = router;
