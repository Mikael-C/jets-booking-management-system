const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const { payoutOf, STATUS_LABEL } = require('../services/payoutService');
const { scopeFilter } = require('../services/scopeService');
const { notify, curatorUser } = require('../services/notificationService');
const { createAuditEntry } = require('../services/auditService');

/**
 * Payments → Curator payouts (build pack §7 F13).
 *   GET  /                    every payout with basis (agreement and rate), condition and amount (scoped)
 *   POST /:token/authorise    MD (Super admin) only, when ready
 *   POST /:token/paid         Finance or Super admin, after authorisation: bank transfer reference
 */

const HEAVY = '-signedDocuments -wetSignature.file -signOtp -contractSignature.signatureImage -documentSnapshot -builderState';

/** The current booked version of every trip with a Curator. */
async function bookedTrips(user) {
  const scope = user ? await scopeFilter(user) : null;
  const q = { isDeleted: { $ne: true }, isBooked: true, agentEmail: { $nin: ['', null] } };
  const list = await Booking.find(scope ? { $and: [q, scope] } : q).select(HEAVY).lean();
  const byTrip = new Map();
  list.forEach((b) => {
    const k = String(b.tripId || b._id);
    const cur = byTrip.get(k);
    const better = !cur || (cur.isCancelled && !b.isCancelled) || (Boolean(cur.isCancelled) === Boolean(b.isCancelled) && (Number(b.quoteVersion) || 1) > (Number(cur.quoteVersion) || 1));
    if (better) byTrip.set(k, b);
  });
  return Array.from(byTrip.values());
}

async function findTrip(token) {
  const t = String(token || '').replace(/^TRI-/i, '').toUpperCase();
  if (!/^[A-Z]{2}\d{3,6}$/.test(t)) return null;
  const versions = await Booking.find({ tripId: `TRI-${t}`, isDeleted: { $ne: true }, isBooked: true });
  return versions.filter((v) => !v.isCancelled).sort((a, b) => (Number(b.quoteVersion) || 1) - (Number(a.quoteVersion) || 1))[0] || null;
}

router.get('/', async (req, res) => {
  if (!['super_admin', 'admin', 'finance'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Not available' });
  const now = Date.now();
  const rows = (await bookedTrips(req.user))
    .map((b) => payoutOf(b, now))
    .filter(Boolean)
    .map((p) => ({ ...p, statusLabel: STATUS_LABEL[p.status] || p.status }))
    .sort((a, b) => {
      const order = { ready: 0, authorised: 1, blocked: 2, not_due: 3, paid: 4, cancelled: 5 };
      return (order[a.status] ?? 9) - (order[b.status] ?? 9) || new Date(b.lastFlight || 0) - new Date(a.lastFlight || 0);
    });
  const sum = (s) => Math.round(rows.filter((r) => r.status === s).reduce((n, r) => n + r.amount, 0) * 100) / 100;
  res.json({
    success: true,
    data: { rows, totals: { ready: sum('ready'), authorised: sum('authorised'), blocked: sum('blocked'), notDue: sum('not_due'), paid: sum('paid') }, canAuthorise: req.user.role === 'super_admin' }
  });
});

router.post('/:token/authorise', async (req, res) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ success: false, message: 'Only the MD (Super admin) authorises payouts.' });
  const b = await findTrip(req.params.token);
  if (!b) return res.status(404).json({ success: false, message: 'Trip not found' });
  const p = payoutOf(b);
  if (!p) return res.status(400).json({ success: false, message: 'This trip has no Curator payout.' });
  if (p.status !== 'ready') return res.status(409).json({ success: false, message: `Not ready to authorise: ${p.reason || STATUS_LABEL[p.status]}.` });
  b.payout = { ...(b.payout || {}), authorisedAt: new Date(), authorisedBy: req.user.name || req.user.email, amount: p.amount };
  b.markModified('payout');
  await b.save();
  const who = await curatorUser(b.agentEmail).catch(() => null);
  if (who) {
    notify(who, {
      event: 'payout_authorised',
      ref: p.id,
      title: `Payout authorised by MD · ${p.trip}`,
      text: `Your mark-up of ${p.currency} ${p.amount.toLocaleString('en-GB', { minimumFractionDigits: 2 })} for ${p.trip} is authorised and will be paid by bank transfer.`,
      link: '/agent/earnings',
      email: true
    }).catch(() => {});
  }
  createAuditEntry({ user: req.user, action: 'PAYOUT_AUTHORISED', entityType: 'Payout', entityId: p.id, details: `${p.id} · ${p.currency} ${p.amount} to ${p.curatorName || p.curatorEmail}`, req }).catch(() => {});
  res.json({ success: true, data: payoutOf(b) });
});

router.post('/:token/paid', async (req, res) => {
  if (!['super_admin', 'finance'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Finance records paid payouts.' });
  const bankRef = String((req.body && req.body.bankRef) || '').trim().slice(0, 80);
  if (!bankRef) return res.status(400).json({ success: false, message: 'Enter the bank transfer reference.' });
  const b = await findTrip(req.params.token);
  if (!b) return res.status(404).json({ success: false, message: 'Trip not found' });
  const p = payoutOf(b);
  if (!p) return res.status(400).json({ success: false, message: 'This trip has no Curator payout.' });
  if (p.status !== 'authorised') return res.status(409).json({ success: false, message: 'The MD authorises the payout first.' });
  b.payout = { ...(b.payout || {}), paidAt: new Date(), paidBy: req.user.name || req.user.email, bankRef };
  b.markModified('payout');
  b.curatorPayoutPaid = true;
  await b.save();
  const who = await curatorUser(b.agentEmail).catch(() => null);
  if (who) {
    notify(who, { event: 'payout_paid', ref: p.id, title: `Payout paid · ${p.trip}`, text: `Bank reference ${bankRef}.`, link: '/agent/earnings' }).catch(() => {});
  }
  createAuditEntry({ user: req.user, action: 'PAYOUT_PAID', entityType: 'Payout', entityId: p.id, details: `${p.id} paid · ref ${bankRef}`, req }).catch(() => {});
  res.json({ success: true, data: payoutOf(b) });
});

module.exports = router;
module.exports.bookedTrips = bookedTrips;
