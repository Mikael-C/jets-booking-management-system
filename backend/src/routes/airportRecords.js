const express = require('express');
const router = express.Router();
const AirportRecord = require('../models/AirportRecord');
const { authorize } = require('../middleware/auth');

const DESK = ['super_admin', 'admin', 'operations'];
const str = (v, max = 500) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
const codeOf = (v) => str(v, 12).toUpperCase().replace(/[^A-Z0-9-]/g, '');
const who = (req) => req.user?.name || req.user?.email || 'Desk';

function cleanFbo(f, icao, i) {
  if (!f || typeof f !== 'object') return null;
  const name = str(f.name, 160);
  if (!name) return null;
  const list = (v) => (Array.isArray(v) ? v.map((x) => str(x, 80)).filter(Boolean).slice(0, 20) : undefined);
  return {
    id: str(f.id, 80) || `${icao.toLowerCase()}-fbo-${Date.now().toString(36)}-${i}`,
    name,
    phone: str(f.phone, 60),
    email: str(f.email, 160),
    vhfFrequency: str(f.vhfFrequency, 40) || undefined,
    address: str(f.address, 300) || undefined,
    operatingHours: str(f.operatingHours, 80) || undefined,
    languages: list(f.languages),
    amenities: list(f.amenities),
    notes: str(f.notes, 1000) || undefined,
    verifiedAt: f.verifiedAt ? new Date(f.verifiedAt) : undefined,
  };
}

// GET /api/airport-records · every airport the desk has added to (merged into the airport directory by the app)
router.get('/', async (req, res) => {
  const items = await AirportRecord.find().sort({ updatedAt: -1 }).limit(20000).lean();
  res.json({ success: true, data: items.map((r) => ({ ...r, log: (r.log || []).slice(-30) })) });
});

// GET /api/airport-records/:icao
router.get('/:icao', async (req, res) => {
  const item = await AirportRecord.findOne({ icao: codeOf(req.params.icao) }).lean();
  if (!item) return res.status(404).json({ success: false, message: 'Nothing saved for this airport yet' });
  res.json({ success: true, data: item });
});

// PUT /api/airport-records/:icao · save FBOs, hours, customs, slots, restrictions or notes
router.put('/:icao', authorize(...DESK), async (req, res) => {
  const icao = codeOf(req.params.icao);
  if (icao.length < 2) return res.status(400).json({ success: false, message: 'Airport code missing' });
  const b = req.body || {};
  const set = { icao, updatedBy: who(req) };
  const changed = [];

  if (b.fbos !== undefined) {
    if (!Array.isArray(b.fbos)) return res.status(400).json({ success: false, message: 'FBOs must be a list' });
    const fbos = b.fbos.slice(0, 40).map((f, i) => cleanFbo(f, icao, i)).filter(Boolean);
    if (fbos.length !== b.fbos.filter(Boolean).length) return res.status(400).json({ success: false, message: 'Every FBO needs a name' });
    set.fbos = fbos;
    changed.push('FBOs');
  }
  for (const k of ['operatingHours', 'customsHours', 'extensionPossibilities']) {
    if (b[k] !== undefined) {
      set[k] = str(b[k], 200);
      changed.push(k === 'operatingHours' ? 'hours' : k === 'customsHours' ? 'customs' : 'extension');
    }
  }
  if (b.notes !== undefined) {
    set.notes = str(b.notes, 4000);
    changed.push('notes');
  }
  if (b.slotsRequired !== undefined) {
    set.slotsRequired = Boolean(b.slotsRequired);
    changed.push('slots');
  }
  if (b.restrictions !== undefined) {
    if (!Array.isArray(b.restrictions)) return res.status(400).json({ success: false, message: 'Restrictions must be a list' });
    set.restrictions = b.restrictions.map((r) => str(r, 500)).filter(Boolean).slice(0, 50);
    changed.push('restrictions');
  }
  if (!changed.length) return res.status(400).json({ success: false, message: 'Nothing to save' });

  const text = str(b.logText, 300) || `${changed.join(', ')} updated`;
  const item = await AirportRecord.findOneAndUpdate(
    { icao },
    { $set: set, $push: { log: { $each: [{ at: new Date(), by: who(req), text, kind: b.fbos !== undefined ? 'fbo' : 'update' }], $slice: -200 } } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean();
  res.json({ success: true, data: item });
});

// POST /api/airport-records/:icao/verify · "Update after call": logs a verification call
router.post('/:icao/verify', authorize(...DESK), async (req, res) => {
  const icao = codeOf(req.params.icao);
  if (icao.length < 2) return res.status(400).json({ success: false, message: 'Airport code missing' });
  const text = str(req.body?.text, 300) || 'Details confirmed by phone';
  const item = await AirportRecord.findOneAndUpdate(
    { icao },
    {
      $set: { icao, lastVerifiedAt: new Date(), lastVerifiedBy: who(req), updatedBy: who(req) },
      $push: { log: { $each: [{ at: new Date(), by: who(req), text, kind: 'verified' }], $slice: -200 } },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean();
  res.json({ success: true, data: item });
});

module.exports = router;
